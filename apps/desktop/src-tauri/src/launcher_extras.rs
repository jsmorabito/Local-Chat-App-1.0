//! What the launcher finds besides apps and system actions: notes in your libraries, files in
//! your home folder (off until you turn it on), saved quicklinks, and currency rates.

use std::collections::{BTreeMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// How many files or notes one search returns.
const MAX_RESULTS: usize = 5;
/// The most files remembered, so a huge home folder can't use unbounded memory.
const MAX_FILES: usize = 100_000;
/// How deep below the starting folder to look.
const MAX_DEPTH: usize = 8;
/// How old the file list can be before it is read again (in the background).
const KEEP: Duration = Duration::from_secs(10 * 60);
/// The same for notes, which are fewer and change more often.
const KEEP_NOTES: Duration = Duration::from_secs(60);
/// Folders that hold build output or downloaded packages, not your files.
const SKIP: [&str; 6] = [
    "node_modules",
    "target",
    "__pycache__",
    "venv",
    "dist",
    "Library",
];
/// Where currency rates come from (European Central Bank rates, no key). Nothing you typed is
/// sent: the request asks for every rate.
const RATES_URL: &str = "https://api.frankfurter.app/latest";
const KEEP_RATES: Duration = Duration::from_secs(12 * 60 * 60);

/// A saved search: type the keyword, a space and some words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Quicklink {
    pub keyword: String,
    pub name: String,
    /// A web address with `{query}` where the words go.
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LauncherSettings {
    /// Search file names in your home folder.
    pub file_search: bool,
    pub quicklinks: Vec<Quicklink>,
}

impl Default for LauncherSettings {
    fn default() -> Self {
        let link = |keyword: &str, name: &str, url: &str| Quicklink {
            keyword: keyword.into(),
            name: name.into(),
            url: url.into(),
        };
        Self {
            file_search: false,
            quicklinks: vec![
                link("gh", "GitHub", "https://github.com/search?q={query}"),
                link("lin", "Linear", "https://linear.app/search?q={query}"),
            ],
        }
    }
}

/// Checks the settings from the page before they are saved.
pub fn validate(settings: &LauncherSettings) -> Result<(), String> {
    if settings.quicklinks.len() > 50 {
        return Err("Keep to 50 quicklinks or fewer".into());
    }
    let mut seen = HashSet::new();
    for link in &settings.quicklinks {
        let keyword = link.keyword.as_str();
        if keyword.is_empty() || keyword.len() > 20 || keyword.chars().any(char::is_whitespace) {
            return Err("A keyword is one word of up to 20 characters".into());
        }
        if !seen.insert(keyword.to_lowercase()) {
            return Err(format!("The keyword “{keyword}” is used twice"));
        }
        if link.name.trim().is_empty() || link.name.chars().count() > 60 {
            return Err("A quicklink name is 1 to 60 characters".into());
        }
        crate::web::check_template(&link.url)?;
    }
    Ok(())
}

/// A file or note found by name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FileHit {
    pub name: String,
    pub path: String,
}

/// Every file under `root` that isn't hidden or build output, the shallowest first, so a huge
/// folder deep down can't crowd out the files near the top.
fn walk(root: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut folders = VecDeque::from([(root.to_path_buf(), 0)]);
    while let Some((folder, depth)) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') || SKIP.contains(&name.as_ref()) {
                continue;
            }
            // `file_type` doesn't follow links, so a link can't lead round in a circle.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    folders.push_back((entry.path(), depth + 1));
                }
            } else {
                if found.len() >= MAX_FILES {
                    return found;
                }
                found.push(entry.path());
            }
        }
    }
    found
}

/// The paths whose file name holds every word of `query`: names that start with it first, then
/// the shallowest, then the shortest.
fn rank<'a>(paths: impl Iterator<Item = &'a PathBuf>, query: &str) -> Vec<FileHit> {
    let query = query.trim().to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<(bool, usize, usize, &PathBuf, String)> = paths
        .filter_map(|path| {
            let name = path.file_name()?.to_string_lossy().into_owned();
            let lower = name.to_lowercase();
            words.iter().all(|w| lower.contains(w)).then(|| {
                (
                    !lower.starts_with(&query),
                    path.components().count(),
                    name.len(),
                    path,
                    name,
                )
            })
        })
        .collect();
    hits.sort_by(|a, b| (a.0, a.1, a.2, a.3).cmp(&(b.0, b.1, b.2, b.3)));
    hits.into_iter()
        .take(MAX_RESULTS)
        .map(|(_, _, _, path, name)| FileHit {
            name,
            path: path.to_string_lossy().into_owned(),
        })
        .collect()
}

type Listed = Option<(Instant, Arc<Vec<PathBuf>>)>;

/// A list of paths read on its own thread and kept, so a search never waits for the disk.
struct PathList {
    kept: Mutex<Listed>,
    reading: AtomicBool,
    /// Goes up when the list is forgotten, so a read already under way isn't kept.
    generation: AtomicU64,
}

impl PathList {
    const fn new() -> Self {
        Self {
            kept: Mutex::new(None),
            reading: AtomicBool::new(false),
            generation: AtomicU64::new(0),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Listed> {
        self.kept.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The list as it is, starting a new read if it is older than `keep`.
    fn get(
        &'static self,
        keep: Duration,
        read: impl FnOnce() -> Vec<PathBuf> + Send + 'static,
    ) -> Option<Arc<Vec<PathBuf>>> {
        let list = self.lock().clone();
        let stale = list.as_ref().is_none_or(|(at, _)| at.elapsed() >= keep);
        if stale && !self.reading.swap(true, Ordering::SeqCst) {
            let generation = self.generation.load(Ordering::SeqCst);
            std::thread::spawn(move || {
                let paths = Arc::new(read());
                let mut kept = self.lock();
                if self.generation.load(Ordering::SeqCst) == generation {
                    *kept = Some((Instant::now(), paths));
                }
                self.reading.store(false, Ordering::SeqCst);
            });
        }
        list.map(|(_, paths)| paths)
    }

    fn contains(&self, path: &str) -> bool {
        self.lock()
            .as_ref()
            .is_some_and(|(_, paths)| paths.iter().any(|p| p.to_str() == Some(path)))
    }

    fn forget(&self) {
        let mut kept = self.lock();
        self.generation.fetch_add(1, Ordering::SeqCst);
        *kept = None;
    }
}

static FILES: PathList = PathList::new();
static NOTES: PathList = PathList::new();

/// Whether `path` is a Markdown file in a library: those are listed as notes or chats.
fn in_library(path: &Path, roots: &[PathBuf]) -> bool {
    path.extension().is_some_and(|e| e == "md") && roots.iter().any(|r| path.starts_with(r))
}

/// Files in your home folder matching `query`, leaving out the libraries' notes and chats. It
/// never waits for the folder to be read: the first search starts that and finds nothing.
pub fn search_files(roots: &[PathBuf], query: &str) -> Vec<FileHit> {
    let home = std::env::var_os("HOME");
    let list = FILES.get(KEEP, move || {
        home.map_or_else(Vec::new, |home| walk(Path::new(&home)))
    });
    list.map_or_else(Vec::new, |files| {
        rank(files.iter().filter(|p| !in_library(p, roots)), query)
    })
}

/// Forgets the file list (file search was turned off).
pub fn forget_files() {
    FILES.forget();
}

/// Opens a file from `search_files` with the app your system uses for it. Any other path is
/// refused.
pub fn open_found_file(path: &str) -> Result<(), String> {
    if !FILES.contains(path) {
        return Err("That file isn't in the search results".into());
    }
    open_path(Path::new(path))
}

/// Whether the Markdown file is a chat, from its first few kilobytes.
fn is_chat(path: &Path) -> bool {
    use std::io::Read;
    let mut head = Vec::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(8 * 1024).read_to_end(&mut head))
        .is_ok()
        && crate::libraries::chat_frontmatter(&head).is_some()
}

/// The Markdown files under the library folders that aren't chats.
fn notes(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut notes: Vec<PathBuf> = roots
        .iter()
        .flat_map(|root| walk(root))
        .filter(|p| p.extension().is_some_and(|e| e == "md") && !is_chat(p))
        .collect();
    notes.sort();
    notes.dedup();
    notes
}

/// Notes matching `query` by name. Like the file search, it never waits for the folders.
pub fn search_notes(roots: Vec<PathBuf>, query: &str) -> Vec<FileHit> {
    NOTES
        .get(KEEP_NOTES, move || notes(&roots))
        .map_or_else(Vec::new, |list| rank(list.iter(), query))
}

/// Opens a note: only a Markdown file that is really inside one of the library folders.
pub fn open_note(roots: &[PathBuf], path: &str) -> Result<(), String> {
    let refused = || "That note isn't in one of your libraries".to_string();
    let real = std::fs::canonicalize(path).map_err(|_| refused())?;
    let inside = roots
        .iter()
        .filter_map(|r| std::fs::canonicalize(r).ok())
        .any(|r| real.starts_with(r));
    if !inside || real.extension().is_none_or(|e| e != "md") {
        return Err(refused());
    }
    open_path(&real)
}

/// Opens a file with the app your system uses for it. The caller checks the path first.
pub fn open_path(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let mut command = {
        let mut command = std::process::Command::new("gio");
        // Without the AppImage's library paths, which would make the system `gio` fail.
        crate::child_env::apply(&mut command);
        command.arg("open");
        command
    };
    #[cfg(not(target_os = "linux"))]
    let mut command = std::process::Command::new("/usr/bin/open");
    let status = command
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Couldn't open the file: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Couldn't open the file".into())
    }
}

/// How much of each currency one euro buys.
pub type Rates = BTreeMap<String, f64>;

#[derive(Deserialize)]
struct RatesReply {
    rates: Rates,
}

/// Today's rates, kept for half a day.
pub async fn currency_rates() -> Result<Rates, String> {
    static KEPT: Mutex<Option<(Instant, Rates)>> = Mutex::new(None);
    if let Some((at, rates)) = KEPT.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        if at.elapsed() < KEEP_RATES {
            return Ok(rates.clone());
        }
    }
    let failed = |e: reqwest::Error| format!("Couldn't get currency rates: {e}");
    let body = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(failed)?
        .get(RATES_URL)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(failed)?
        .text()
        .await
        .map_err(failed)?;
    let mut rates = serde_json::from_str::<RatesReply>(&body)
        .map_err(|e| format!("Couldn't read the currency rates: {e}"))?
        .rates;
    rates.insert("EUR".into(), 1.0);
    *KEPT.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), rates.clone()));
    Ok(rates)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        for path in [
            "Tax return.pdf",
            "docs/old/tax notes.md",
            "docs/chat.md",
            ".secret/tax.txt",
            "node_modules/tax.js",
        ] {
            let path = tmp.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "x").unwrap();
        }
        tmp
    }

    fn names(hits: &[FileHit]) -> Vec<&str> {
        hits.iter().map(|h| h.name.as_str()).collect()
    }

    #[test]
    fn finds_files_by_name_and_skips_hidden_and_package_folders() {
        let tmp = tree();
        let files = walk(tmp.path());
        assert_eq!(
            names(&rank(files.iter(), "tax")),
            ["Tax return.pdf", "tax notes.md"]
        );
        assert_eq!(names(&rank(files.iter(), "notes tax")), ["tax notes.md"]);
        assert!(rank(files.iter(), "  ").is_empty());
    }

    #[test]
    fn notes_leave_out_chats() {
        let tmp = tree();
        std::fs::write(tmp.path().join("docs/chat.md"), "---\ntype: Chat\n---\n").unwrap();
        let found = notes(&[tmp.path().to_path_buf()]);
        assert_eq!(names(&rank(found.iter(), "tax")), ["tax notes.md"]);
        assert!(rank(found.iter(), "chat").is_empty());
    }

    #[test]
    fn a_library_note_is_not_also_a_file_and_folders_are_left_out() {
        let tmp = tree();
        let files = walk(tmp.path());
        assert!(files.iter().all(|p| p.is_file()));
        let roots = [tmp.path().join("docs")];
        let outside = files.iter().filter(|p| !in_library(p, &roots));
        assert_eq!(names(&rank(outside, "tax")), ["Tax return.pdf"]);
    }

    #[test]
    fn only_a_note_inside_a_library_is_opened() {
        let tmp = tree();
        let roots = [tmp.path().join("docs")];
        let outside = tmp.path().join("Tax return.pdf");
        assert!(open_note(&roots, outside.to_str().unwrap()).is_err());
        let climbing = tmp.path().join("docs/../.secret/tax.txt");
        assert!(open_note(&roots, climbing.to_str().unwrap()).is_err());
    }

    #[test]
    fn quicklinks_are_checked() {
        let mut settings = LauncherSettings::default();
        assert!(validate(&settings).is_ok());
        settings.quicklinks[1].keyword = "GH".into();
        assert!(validate(&settings).is_err());
        settings.quicklinks[1].keyword = "two words".into();
        assert!(validate(&settings).is_err());
        settings.quicklinks[1].keyword = "x".into();
        settings.quicklinks[1].url = "file:///etc/passwd?{query}".into();
        assert!(validate(&settings).is_err());
    }
}
