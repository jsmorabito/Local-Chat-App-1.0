//! Finding and opening installed apps for the floating window's search. The list comes from the
//! standard application folders and is kept for a minute, so each keystroke ranks a list in
//! memory instead of reading the disk. Only a path that is in that list can be opened, so the
//! window can't ask for an arbitrary program. The same goes for icons: one is made only for an app
//! in that list, and kept as a small PNG so it is made once.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// An installed app.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct AppEntry {
    pub name: String,
    pub path: String,
}

/// How many matches a search returns.
pub const MAX_RESULTS: usize = 8;

/// How long the list is kept before the folders are read again.
const KEEP: Duration = Duration::from_secs(60);

/// The soonest the folders are read again when something asks for a fresh list (an app that isn't
/// in the kept one), so a path that never matches can't make every call scan the disk.
const MIN_RESCAN: Duration = Duration::from_secs(5);

/// Whether a list read `age` ago can be used: for a search for the whole `KEEP`, and for a fresh
/// list only for `MIN_RESCAN`.
fn current(age: Duration, fresh: bool) -> bool {
    age < if fresh { MIN_RESCAN } else { KEEP }
}

/// How deep to look inside a folder that is not itself an app (say, a vendor's folder).
const DEPTH: usize = 2;

/// The folders apps are installed in.
#[cfg_attr(target_os = "linux", allow(dead_code))]
fn roots() -> Vec<PathBuf> {
    let mut roots = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/System/Applications"),
        PathBuf::from("/System/Applications/Utilities"),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(Path::new(&home).join("Applications"));
    }
    roots
}

/// The folders that hold `.desktop` files, the one that wins first (the XDG order).
#[cfg(target_os = "linux")]
fn desktop_roots() -> Vec<PathBuf> {
    let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty());
    let home = var("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| var("HOME").map(|h| Path::new(&h).join(".local/share")));
    let shared = var("XDG_DATA_DIRS").unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    home.into_iter()
        .chain(std::env::split_paths(&shared))
        .map(|dir| dir.join("applications"))
        .collect()
}

/// The name a `.desktop` file shows, or none if it isn't an app that belongs in a list.
#[cfg(any(target_os = "linux", test))]
fn desktop_name(text: &str) -> Option<String> {
    let (mut name, mut kind, mut inside) = (None, None, false);
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line == "[Desktop Entry]";
            continue;
        }
        let Some((key, value)) = line.split_once('=').filter(|_| inside) else {
            continue;
        };
        match (key.trim_end(), value.trim_start()) {
            ("Name", v) => name = Some(v.to_string()),
            ("Type", v) => kind = Some(v),
            ("NoDisplay" | "Hidden", "true") => return None,
            _ => {}
        }
    }
    name.filter(|n| !n.is_empty() && kind == Some("Application"))
}

/// Every app described by a `.desktop` file in `roots`, by name. A file in an earlier folder
/// replaces one with the same file name in a later folder, including to hide it.
#[cfg(any(target_os = "linux", test))]
fn scan_desktop(roots: &[PathBuf]) -> Vec<AppEntry> {
    let mut seen = std::collections::HashSet::new();
    let mut found = Vec::new();
    for root in roots {
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().is_none_or(|e| e != "desktop") || !seen.insert(entry.file_name()) {
                continue;
            }
            let name = std::fs::read_to_string(&path)
                .ok()
                .and_then(|text| desktop_name(&text));
            if let (Some(name), Some(path)) = (name, path.to_str()) {
                found.push(AppEntry {
                    name,
                    path: path.to_string(),
                });
            }
        }
    }
    found.sort_by_key(|a| a.name.to_lowercase());
    found
}

/// The apps installed on this computer.
fn scan_installed() -> Vec<AppEntry> {
    #[cfg(target_os = "linux")]
    return scan_desktop(&desktop_roots());
    #[cfg(not(target_os = "linux"))]
    scan(&roots())
}

/// What an installed app's path ends with.
const APP_SUFFIX: &str = if cfg!(target_os = "linux") {
    ".desktop"
} else {
    ".app"
};

/// Every app in `roots`, by name. An app is a folder ending in `.app`; other folders are searched
/// `DEPTH` levels down, and the inside of an app is never searched.
pub fn scan(roots: &[PathBuf]) -> Vec<AppEntry> {
    let mut found = Vec::new();
    for root in roots {
        walk(root, DEPTH, &mut found);
    }
    found.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.path.cmp(&b.path))
    });
    // The same app can be in two folders; keep each path once.
    found.dedup_by(|a, b| a.path == b.path);
    found
}

fn walk(dir: &Path, depth: usize, found: &mut Vec<AppEntry>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(file) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if file.starts_with('.') {
            continue;
        }
        if let Some(name) = file.strip_suffix(".app") {
            if let Some(p) = path.to_str() {
                found.push(AppEntry {
                    name: name.to_string(),
                    path: p.to_string(),
                });
            }
        } else if depth > 1 && path.is_dir() {
            walk(&path, depth - 1, found);
        }
    }
}

/// How well `name` matches `query` (both lower case): lower is better, `None` is no match.
pub(crate) fn score(name: &str, query: &str) -> Option<u32> {
    if name == query {
        return Some(0);
    }
    if name.starts_with(query) {
        return Some(1);
    }
    // The start of any word: "code" finds "Visual Studio Code".
    let word_start = name
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .any(|w| w.starts_with(query));
    if word_start {
        return Some(2);
    }
    // The first letters of the words: "vsc" finds "Visual Studio Code".
    let initials: String = name
        .split(|c: char| !c.is_alphanumeric())
        .filter_map(|w| w.chars().next())
        .collect();
    if initials.starts_with(query) {
        return Some(3);
    }
    if name.contains(query) {
        return Some(4);
    }
    // The letters in order, with others between: "sfri" finds "Safari".
    let mut rest = query.chars().peekable();
    for c in name.chars() {
        if rest.peek() == Some(&c) {
            rest.next();
        }
    }
    if rest.peek().is_none() {
        return Some(5);
    }
    None
}

/// The apps that match `query`, best first, at most `MAX_RESULTS`. A blank query matches nothing.
pub fn rank(apps: &[AppEntry], query: &str) -> Vec<AppEntry> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<(u32, usize, &AppEntry)> = apps
        .iter()
        .filter_map(|app| {
            let name = app.name.to_lowercase();
            score(&name, &query).map(|s| (s, name.chars().count(), app))
        })
        .collect();
    // Better match first, then the shorter name (closer to what was typed), then alphabetical.
    hits.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then(a.1.cmp(&b.1))
            .then_with(|| a.2.name.to_lowercase().cmp(&b.2.name.to_lowercase()))
    });
    hits.into_iter()
        .take(MAX_RESULTS)
        .map(|(_, _, app)| app.clone())
        .collect()
}

static CACHE: Mutex<Option<(Instant, Vec<AppEntry>)>> = Mutex::new(None);

/// The installed apps, read from disk at most once a minute (every few seconds if `fresh`).
fn installed(fresh: bool) -> Vec<AppEntry> {
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, apps)) = cache.as_ref() {
        if current(at.elapsed(), fresh) {
            return apps.clone();
        }
    }
    let apps = scan_installed();
    *cache = Some((Instant::now(), apps.clone()));
    apps
}

/// Searches the installed apps.
pub fn search(query: &str) -> Vec<AppEntry> {
    rank(&installed(false), query)
}

/// Every installed app, from the kept list.
pub fn all() -> Vec<AppEntry> {
    installed(false)
}

/// Refuses a path that isn't one of the installed apps.
pub(crate) fn ensure_installed(path: &str) -> Result<(), String> {
    // Only an app counts; anything else is refused without reading the disk.
    if !path.ends_with(APP_SUFFIX) {
        return Err("That app isn't installed".into());
    }
    // An app installed a moment ago isn't in the kept list yet, so look again before refusing.
    let known = |apps: &[AppEntry]| apps.iter().any(|a| a.path == path);
    if !known(&installed(false)) && !known(&installed(true)) {
        return Err("That app isn't installed".into());
    }
    Ok(())
}

/// Opens an app, if `path` is one of the installed apps.
pub fn open(path: &str) -> Result<(), String> {
    ensure_installed(path)?;
    launch(path)
}

/// How big the icon files are, in pixels. The launcher shows them at 20, so this is sharp on a
/// 2x screen and still a few KB each.
const ICON_PIXELS: u32 = 64;

/// The icon file inside an app's Resources folder: the one its Info.plist names (with or without
/// `.icns`), else `AppIcon.icns`, else the first `.icns` by name.
fn icon_file(resources: &Path, named: Option<&str>) -> Option<PathBuf> {
    if let Some(name) = named.map(str::trim).filter(|n| !n.is_empty()) {
        for candidate in [name.to_string(), format!("{name}.icns")] {
            let path = resources.join(&candidate);
            if candidate.ends_with(".icns") && path.is_file() {
                return Some(path);
            }
        }
    }
    let mut found: Vec<PathBuf> = std::fs::read_dir(resources)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("icns"))
        })
        .collect();
    found.sort();
    let preferred = found
        .iter()
        .find(|p| p.file_name().is_some_and(|n| n == "AppIcon.icns"))
        .cloned();
    preferred.or_else(|| found.into_iter().next())
}

/// The name of the cached PNG for an app: the same one until the app changes.
fn icon_cache_name(app_path: &str, modified_secs: u64) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(format!("{ICON_PIXELS}\0{app_path}\0{modified_secs}").as_bytes());
    let hex: String = digest.iter().take(16).map(|b| format!("{b:02x}")).collect();
    format!("{hex}.png")
}

/// An app's icon as a PNG data URL for the page, or `None` when it has no icon file to read.
/// `cache` is a folder to keep the PNGs in. Only an installed app gets one.
pub fn icon(cache: &Path, path: &str) -> Result<Option<String>, String> {
    ensure_installed(path)?;
    let app = Path::new(path);
    let modified = std::fs::metadata(app)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    let kept = cache.join(icon_cache_name(path, modified));
    if let Ok(bytes) = std::fs::read(&kept) {
        return Ok(Some(data_url(&bytes)));
    }
    let resources = app.join("Contents/Resources");
    let named = bundle_icon_name(&app.join("Contents/Info.plist"));
    let Some(source) = icon_file(&resources, named.as_deref()) else {
        return Ok(None);
    };
    std::fs::create_dir_all(cache).map_err(|e| format!("Couldn't keep the icon: {e}"))?;
    // Written under another name first, so a half-written file is never read as the icon.
    let part = kept.with_extension("part");
    let made = convert_icon(&source, &part);
    let bytes = made.and_then(|()| std::fs::read(&part).map_err(|e| e.to_string()));
    match bytes {
        Ok(bytes) => {
            let _ = std::fs::rename(&part, &kept);
            Ok(Some(data_url(&bytes)))
        }
        // An icon that can't be made isn't worth an error in the list; the page shows a plain one.
        Err(_) => {
            let _ = std::fs::remove_file(&part);
            Ok(None)
        }
    }
}

fn data_url(png: &[u8]) -> String {
    use base64::Engine;
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )
}

/// The icon file name an app's Info.plist asks for (`CFBundleIconFile`).
#[cfg(target_os = "macos")]
fn bundle_icon_name(plist: &Path) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/plutil")
        .args(["-extract", "CFBundleIconFile", "raw", "-o", "-"])
        .arg(plist)
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn bundle_icon_name(_plist: &Path) -> Option<String> {
    None
}

/// Makes a small PNG from an `.icns` file with macOS's own `sips`.
#[cfg(target_os = "macos")]
fn convert_icon(source: &Path, png: &Path) -> Result<(), String> {
    let size = ICON_PIXELS.to_string();
    let status = std::process::Command::new("/usr/bin/sips")
        .args(["-s", "format", "png", "-z", &size, &size])
        .arg(source)
        .arg("--out")
        .arg(png)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() && png.is_file() {
        Ok(())
    } else {
        Err("sips couldn't read the icon".into())
    }
}

#[cfg(not(target_os = "macos"))]
fn convert_icon(_source: &Path, _png: &Path) -> Result<(), String> {
    Err("Icons are read on macOS only".into())
}

#[cfg(target_os = "macos")]
fn launch(path: &str) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        // `--` so a path can't be read as an option.
        .arg("--")
        .arg(path)
        .status()
        .map_err(|e| format!("Couldn't open the app: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Couldn't open the app".into())
    }
}

#[cfg(target_os = "linux")]
fn launch(path: &str) -> Result<(), String> {
    // `gio` reads the file's Exec line, so its arguments and quoting are handled as the desktop does.
    let mut command = std::process::Command::new("gio");
    // Without the AppImage's library paths, which would make the system `gio` fail.
    crate::child_env::apply(&mut command);
    let status = command
        .arg("launch")
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("Couldn't open the app: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Couldn't open the app".into())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn launch(_path: &str) -> Result<(), String> {
    Err("Opening apps works on macOS and Linux only".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_files_list_visible_apps_and_earlier_folders_win() {
        let dir = tempfile::tempdir().unwrap();
        let (user, system) = (dir.path().join("user"), dir.path().join("system"));
        std::fs::create_dir_all(&user).unwrap();
        std::fs::create_dir_all(&system).unwrap();
        let entry = |name: &str, extra: &str| {
            format!("[Desktop Entry]\nType=Application\nName={name}\n{extra}\n[Desktop Action new]\nName=Other\n")
        };
        std::fs::write(system.join("a.desktop"), entry("Zed", "")).unwrap();
        std::fs::write(system.join("b.desktop"), entry("Brave", "")).unwrap();
        std::fs::write(
            system.join("c.desktop"),
            entry("Hidden away", "NoDisplay=true"),
        )
        .unwrap();
        std::fs::write(system.join("d.desktop"), entry("Removed", "")).unwrap();
        std::fs::write(user.join("d.desktop"), entry("Removed", "Hidden=true")).unwrap();
        std::fs::write(system.join("notes.txt"), "Name=No").unwrap();
        let names: Vec<_> = scan_desktop(&[user, system])
            .into_iter()
            .map(|a| a.name)
            .collect();
        assert_eq!(names, ["Brave", "Zed"]);
    }

    fn app(name: &str) -> AppEntry {
        AppEntry {
            name: name.into(),
            path: format!("/Applications/{name}.app"),
        }
    }

    fn names(apps: &[AppEntry]) -> Vec<&str> {
        apps.iter().map(|a| a.name.as_str()).collect()
    }

    #[test]
    fn ranks_exact_then_prefix_then_word_start_then_the_rest() {
        let apps = [
            app("Notes"),
            app("Note Taker Pro"),
            app("My Notes"),
            app("Keynote"),
            app("Nautilus Terminal"),
        ];
        assert_eq!(names(&rank(&apps, "notes")), vec!["Notes", "My Notes"]);
        assert_eq!(
            names(&rank(&apps, "note")),
            vec!["Notes", "Note Taker Pro", "My Notes", "Keynote"]
        );
    }

    #[test]
    fn a_fresh_list_is_asked_for_at_most_every_few_seconds() {
        let few = MIN_RESCAN - Duration::from_secs(1);
        let many = MIN_RESCAN + Duration::from_secs(1);
        // A search uses the kept list for a minute; asking for a fresh one reads again after a
        // few seconds.
        assert!(current(few, false) && current(many, false));
        assert!(current(few, true));
        assert!(!current(many, true));
        assert!(!current(KEEP + Duration::from_secs(1), false));
    }

    #[test]
    fn matches_initials_and_scattered_letters() {
        let apps = [app("Visual Studio Code"), app("Safari"), app("Slack")];
        assert_eq!(names(&rank(&apps, "vsc")), vec!["Visual Studio Code"]);
        // Two letters are enough, as the first letters of the words.
        assert_eq!(names(&rank(&apps, "vs")), vec!["Visual Studio Code"]);
        assert_eq!(names(&rank(&apps, "sfri")), vec!["Safari"]);
        assert_eq!(names(&rank(&apps, "SLK")), vec!["Slack"]);
        assert!(rank(&apps, "zzz").is_empty());
    }

    #[test]
    fn a_blank_query_matches_nothing_and_results_are_capped() {
        let apps: Vec<AppEntry> = (0..20).map(|n| app(&format!("App {n:02}"))).collect();
        assert!(rank(&apps, "").is_empty());
        assert!(rank(&apps, "   ").is_empty());
        assert_eq!(rank(&apps, "app").len(), MAX_RESULTS);
    }

    #[test]
    fn scan_finds_apps_in_nested_folders_and_skips_inside_apps_and_hidden_ones() {
        let dir = std::env::temp_dir().join(format!("lc-apps-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Vendor/Tool.app/Contents/Helper.app")).unwrap();
        std::fs::create_dir_all(dir.join("Top.app")).unwrap();
        std::fs::create_dir_all(dir.join(".Hidden.app")).unwrap();
        std::fs::create_dir_all(dir.join("A/B/C/TooDeep.app")).unwrap();
        std::fs::write(dir.join("readme.txt"), "x").unwrap();

        let found = scan(std::slice::from_ref(&dir));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(names(&found), vec!["Tool", "Top"]);
    }

    fn resources_with(files: &[&str]) -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("lc-icons-{}-{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for f in files {
            std::fs::write(dir.join(f), "x").unwrap();
        }
        dir
    }

    #[test]
    fn the_icon_file_is_the_one_the_app_names_with_or_without_the_extension() {
        let dir = resources_with(&["Other.icns", "App.icns", "App.png"]);
        let named = |n| icon_file(&dir, Some(n)).map(|p| p.file_name().unwrap().to_owned());
        assert_eq!(named("App"), Some("App.icns".into()));
        assert_eq!(named("App.icns"), Some("App.icns".into()));
        // A name that isn't an .icns file (a PNG, say) isn't taken as the icon.
        assert_eq!(named("App.png"), Some("App.icns".into()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn without_a_usable_name_it_prefers_app_icon_then_the_first_by_name() {
        let dir = resources_with(&["Zed.icns", "AppIcon.icns", "Alpha.icns"]);
        let pick = |n| icon_file(&dir, n).map(|p| p.file_name().unwrap().to_owned());
        assert_eq!(pick(None), Some("AppIcon.icns".into()));
        assert_eq!(pick(Some("Missing")), Some("AppIcon.icns".into()));
        assert_eq!(pick(Some("  ")), Some("AppIcon.icns".into()));
        let _ = std::fs::remove_dir_all(&dir);
        let dir = resources_with(&["Zed.icns", "Alpha.icns"]);
        assert_eq!(
            icon_file(&dir, None).map(|p| p.file_name().unwrap().to_owned()),
            Some("Alpha.icns".into())
        );
        let _ = std::fs::remove_dir_all(&dir);
        let dir = resources_with(&["readme.txt"]);
        assert_eq!(icon_file(&dir, None), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_cached_icon_keeps_its_name_until_the_app_changes() {
        let a = icon_cache_name("/Applications/A.app", 100);
        assert_eq!(a, icon_cache_name("/Applications/A.app", 100));
        assert_ne!(a, icon_cache_name("/Applications/A.app", 101));
        assert_ne!(a, icon_cache_name("/Applications/B.app", 100));
        assert!(a.ends_with(".png") && a.len() == 32 + 4);
    }

    #[test]
    fn only_installed_apps_get_an_icon() {
        let cache = std::env::temp_dir().join("lc-icons-refused");
        assert!(icon(&cache, "/bin/ls").is_err());
        assert!(icon(&cache, "/Applications/Nonexistent.app").is_err());
        // Nothing was made for a refused path.
        assert!(!cache.exists());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn makes_a_png_for_a_system_app_and_keeps_it() {
        let notes = "/System/Applications/Notes.app";
        if !Path::new(notes).is_dir() {
            return;
        }
        let cache = std::env::temp_dir().join(format!("lc-icons-real-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&cache);
        let first = icon(&cache, notes).unwrap().expect("Notes has an icon");
        assert!(first.starts_with("data:image/png;base64,iVBOR"));
        // It was kept, and the kept file gives the same answer.
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1);
        assert_eq!(icon(&cache, notes).unwrap(), Some(first));
        let _ = std::fs::remove_dir_all(&cache);
    }

    #[test]
    fn only_installed_apps_can_be_opened() {
        assert_eq!(
            open("/bin/ls").unwrap_err(),
            "That app isn't installed".to_string()
        );
        assert!(open("/Applications/Nonexistent.app").is_err());
        // Not an app folder at all: refused before anything is read.
        assert!(open("/Applications").is_err());
    }
}
