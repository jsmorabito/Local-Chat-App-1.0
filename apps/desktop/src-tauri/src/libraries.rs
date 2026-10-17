//! Chat libraries (build plan task 3.1): folders the user approves for chats. Adding one also
//! approves it in the path guard; removing one revokes access but never touches the files.
//! Listing scans every library through the path guard and returns each chat's raw frontmatter,
//! which the frontend parses with the shared `chat-format` package (one parser, not two).

use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::pathguard::{GuardError, PathGuard};
use crate::settings::{Library, Settings};

/// Only this much of each file is read when listing; frontmatter is near the top.
const PREFIX_BYTES: usize = 16 * 1024;
const MAX_DEPTH: usize = 8;
const MAX_CHATS_PER_LIBRARY: usize = 20_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatListing {
    pub library_id: String,
    pub library_label: String,
    /// Path relative to the library root, with `/` separators.
    pub path: String,
    /// Frontmatter text between the `---` lines.
    pub frontmatter: String,
    pub modified_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryProblem {
    pub library_id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ChatList {
    pub chats: Vec<ChatListing>,
    /// Libraries that couldn't be read (missing folder, permission denied), shown in the UI.
    pub problems: Vec<LibraryProblem>,
}

/// A new library id: random enough to be unique, short enough to read.
pub fn new_library_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("lib-{:x}{:04x}", nanos, std::process::id() & 0xffff)
}

/// A default label: the folder's name.
pub fn default_label(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "Library".into())
}

/// Approve `path` as a library: register it with the guard first (which rejects `.obsidian`,
/// the config folder and missing folders), then record it in settings.
pub fn add_library(
    settings: &mut Settings,
    guard: &mut PathGuard,
    path: &Path,
    label: Option<&str>,
) -> Result<Library, String> {
    let canonical =
        std::fs::canonicalize(path).map_err(|e| format!("Can't use that folder: {e}"))?;
    if settings
        .libraries
        .iter()
        .any(|l| Path::new(&l.path) == canonical)
    {
        return Err("That folder is already a library".into());
    }
    let id = new_library_id();
    guard.add_root(&id, &canonical).map_err(|e| e.to_string())?;
    let label = label
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| default_label(&canonical));
    let library = Library {
        id,
        label,
        path: canonical.to_string_lossy().into_owned(),
    };
    settings.libraries.push(library.clone());
    Ok(library)
}

pub fn remove_library(
    settings: &mut Settings,
    guard: &mut PathGuard,
    id: &str,
) -> Result<(), String> {
    let before = settings.libraries.len();
    settings.libraries.retain(|l| l.id != id);
    if settings.libraries.len() == before {
        return Err(format!("There is no library with id \"{id}\""));
    }
    guard.remove_root(id);
    Ok(())
}

pub fn relabel_library(settings: &mut Settings, id: &str, label: &str) -> Result<(), String> {
    let label = label.trim();
    if label.is_empty() || label.chars().count() > 80 {
        return Err("A library label must be 1 to 80 characters".into());
    }
    let lib = settings
        .libraries
        .iter_mut()
        .find(|l| l.id == id)
        .ok_or_else(|| format!("There is no library with id \"{id}\""))?;
    lib.label = label.to_string();
    Ok(())
}

/// Register every library from settings with the guard; returns the ones that failed.
pub fn register_all(settings: &Settings, guard: &mut PathGuard) -> Vec<LibraryProblem> {
    settings
        .libraries
        .iter()
        .filter_map(|lib| {
            guard
                .add_root(&lib.id, Path::new(&lib.path))
                .err()
                .map(|e| LibraryProblem {
                    library_id: lib.id.clone(),
                    message: e.to_string(),
                })
        })
        .collect()
}

/// The frontmatter of a chat file, if it is one (`type: Chat`, chat-format.md §1).
pub fn chat_frontmatter(prefix: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(prefix);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let text = text.replace("\r\n", "\n");
    let rest = text.strip_prefix("---\n")?;
    let end = if rest.starts_with("---\n") || rest == "---" {
        0
    } else {
        rest.find("\n---\n")
            .map(|i| i + 1)
            .or_else(|| rest.strip_suffix("\n---").map(|r| r.len() + 1))?
    };
    let fm = &rest[..end];
    let is_chat = fm.lines().any(|line| {
        let line = line.trim_end();
        matches!(line, "type: Chat" | "type: \"Chat\"" | "type: 'Chat'")
    });
    is_chat.then(|| fm.to_string())
}

fn skip_dir(name: &str) -> bool {
    name.starts_with('.') || name == "attachments" || name == "node_modules"
}

/// List chats in every library.
pub fn list_chats(settings: &Settings, guard: &PathGuard) -> ChatList {
    let mut out = ChatList::default();
    for lib in &settings.libraries {
        let mut found = Vec::new();
        if let Err(e) = scan(guard, lib, PathBuf::new(), 0, &mut found) {
            out.problems.push(LibraryProblem {
                library_id: lib.id.clone(),
                message: e.to_string(),
            });
            continue;
        }
        out.chats.extend(found);
    }
    out
}

fn scan(
    guard: &PathGuard,
    lib: &Library,
    rel: PathBuf,
    depth: usize,
    found: &mut Vec<ChatListing>,
) -> Result<(), GuardError> {
    let dir = guard.resolve(
        Some(&lib.id),
        if rel.as_os_str().is_empty() {
            "."
        } else {
            rel.to_str().unwrap_or(".")
        },
    )?;
    for entry in guard.read_dir(&dir)? {
        if found.len() >= MAX_CHATS_PER_LIBRARY {
            return Ok(());
        }
        let child = rel.join(&entry.name);
        if entry.is_dir {
            if depth < MAX_DEPTH && !skip_dir(&entry.name) {
                // A subfolder the guard refuses (for example a link leading outside) is skipped.
                let _ = scan(guard, lib, child, depth + 1, found);
            }
            continue;
        }
        if !entry.name.to_ascii_lowercase().ends_with(".md") || entry.name.starts_with('.') {
            continue;
        }
        let Some(child_str) = child.to_str() else {
            continue;
        };
        let Ok(file) = guard.resolve(Some(&lib.id), child_str) else {
            continue;
        };
        let Ok(prefix) = guard.read_prefix(&file, PREFIX_BYTES) else {
            continue;
        };
        if let Some(frontmatter) = chat_frontmatter(&prefix) {
            found.push(ChatListing {
                library_id: lib.id.clone(),
                library_label: lib.label.clone(),
                path: child_str.replace(std::path::MAIN_SEPARATOR, "/"),
                frontmatter,
                modified_ms: guard.modified_ms(&file).ok().flatten(),
            });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn copy_dir(from: &Path, to: &Path) {
        fs::create_dir_all(to).unwrap();
        for entry in fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let target = to.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy_dir(&entry.path(), &target);
            } else {
                fs::copy(entry.path(), target).unwrap();
            }
        }
    }

    fn fixture_vault(into: &Path) -> PathBuf {
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/vault");
        let vault = into.join("Vault");
        copy_dir(&fixture, &vault);
        vault
    }

    #[test]
    fn adds_relabels_and_removes_libraries() {
        let tmp = tempfile::tempdir().unwrap();
        let chats = tmp.path().join("My Chats");
        fs::create_dir_all(&chats).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);

        let lib = add_library(&mut settings, &mut guard, &chats, None).unwrap();
        assert_eq!(lib.label, "My Chats");
        assert!(Path::new(&lib.path).is_absolute());
        assert!(guard.resolve(Some(&lib.id), "x.md").is_ok());
        assert!(
            add_library(&mut settings, &mut guard, &chats, Some("again"))
                .unwrap_err()
                .contains("already")
        );

        relabel_library(&mut settings, &lib.id, "  Work  ").unwrap();
        assert_eq!(settings.libraries[0].label, "Work");
        assert!(relabel_library(&mut settings, &lib.id, " ").is_err());

        fs::write(chats.join("keep.md"), "kept").unwrap();
        remove_library(&mut settings, &mut guard, &lib.id).unwrap();
        assert!(settings.libraries.is_empty());
        assert!(guard.resolve(Some(&lib.id), "keep.md").is_err());
        assert_eq!(
            fs::read_to_string(chats.join("keep.md")).unwrap(),
            "kept",
            "files are never touched"
        );
        assert!(remove_library(&mut settings, &mut guard, &lib.id).is_err());
    }

    #[test]
    fn refuses_folders_the_guard_refuses() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = fixture_vault(tmp.path());
        let config = tmp.path().join("config");
        fs::create_dir_all(&config).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![config.clone()]);
        assert!(add_library(&mut settings, &mut guard, &vault.join(".obsidian"), None).is_err());
        assert!(add_library(&mut settings, &mut guard, &config, None).is_err());
        assert!(add_library(&mut settings, &mut guard, &tmp.path().join("missing"), None).is_err());
        assert!(settings.libraries.is_empty());
    }

    #[test]
    fn lists_chats_from_every_library_with_labels() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = fixture_vault(tmp.path());
        let own = tmp.path().join("App Chats");
        fs::create_dir_all(own.join("attachments/x")).unwrap();
        fs::write(
            own.join("hello.md"),
            "---\ntype: Chat\ntitle: \"Hello\"\n---\n\n## User\n\nhi",
        )
        .unwrap();
        fs::write(
            own.join("crlf.md"),
            "\u{feff}---\r\ntype: \"Chat\"\r\ntitle: \"CRLF\"\r\n---\r\n",
        )
        .unwrap();
        fs::write(own.join("note.md"), "# Not a chat").unwrap();
        fs::write(own.join("attachments/x/fake.md"), "---\ntype: Chat\n---\n").unwrap();
        fs::write(own.join("readme.txt"), "---\ntype: Chat\n---\n").unwrap();

        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        add_library(&mut settings, &mut guard, &vault, Some("Dev Vault")).unwrap();
        add_library(&mut settings, &mut guard, &own, None).unwrap();

        let list = list_chats(&settings, &guard);
        assert!(list.problems.is_empty());
        let mut paths: Vec<_> = list
            .chats
            .iter()
            .map(|c| format!("{}: {}", c.library_label, c.path))
            .collect();
        paths.sort();
        assert_eq!(
            paths,
            vec![
                "App Chats: crlf.md",
                "App Chats: hello.md",
                "Dev Vault: AI/Projects/apollo-research/chats/mission-list.md",
                "Dev Vault: AI/Projects/apollo-research/chats/summarise-apollo-notes.md",
                "Dev Vault: LLM Chats/agent-search.md",
                "Dev Vault: LLM Chats/saturn-v-question.md",
                "Dev Vault: LLM Chats/saturn-v-stages-branch-2.md",
                "Dev Vault: LLM Chats/saturn-v-stages.md",
            ]
        );
        let hello = list.chats.iter().find(|c| c.path == "hello.md").unwrap();
        assert_eq!(hello.frontmatter, "type: Chat\ntitle: \"Hello\"\n");
        assert!(hello.modified_ms.is_some());
        assert!(list
            .chats
            .iter()
            .all(|c| !c.path.contains(".obsidian") && !c.path.contains(".trash")));
    }

    #[test]
    fn reports_a_library_whose_folder_disappeared() {
        let tmp = tempfile::tempdir().unwrap();
        let gone = tmp.path().join("Gone");
        fs::create_dir_all(&gone).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        let lib = add_library(&mut settings, &mut guard, &gone, None).unwrap();
        fs::remove_dir_all(&gone).unwrap();
        let list = list_chats(&settings, &guard);
        assert_eq!(list.problems.len(), 1);
        assert_eq!(list.problems[0].library_id, lib.id);

        assert!(list.problems[0].message.contains("no longer exists"));

        let mut fresh = PathGuard::new(vec![]);
        let problems = register_all(&settings, &mut fresh);
        assert_eq!(problems.len(), 1);
    }

    #[test]
    fn recognises_chat_frontmatter_only() {
        assert_eq!(
            chat_frontmatter(b"---\ntype: Chat\n---\n"),
            Some("type: Chat\n".into())
        );
        assert_eq!(
            chat_frontmatter(b"---\ntype: Chat\ntitle: x\n---"),
            Some("type: Chat\ntitle: x\n".into())
        );
        assert_eq!(chat_frontmatter(b"---\ntype: Note\n---\n"), None);
        assert_eq!(chat_frontmatter(b"---\ntitle: type: Chat\n---\n"), None);
        assert_eq!(chat_frontmatter(b"## User\n\ntype: Chat"), None);
        assert_eq!(
            chat_frontmatter(b"---\ntype: Chat\n"),
            None,
            "unterminated frontmatter"
        );
        assert_eq!(chat_frontmatter(b"---\n---\n"), None);
    }

    #[cfg(unix)]
    #[test]
    fn skips_links_that_lead_outside_a_library() {
        let tmp = tempfile::tempdir().unwrap();
        let lib_dir = tmp.path().join("lib");
        let outside = tmp.path().join("outside");
        fs::create_dir_all(&lib_dir).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("leak.md"), "---\ntype: Chat\n---\n").unwrap();
        std::os::unix::fs::symlink(&outside, lib_dir.join("link")).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        add_library(&mut settings, &mut guard, &lib_dir, None).unwrap();
        let list = list_chats(&settings, &guard);
        assert!(list.chats.is_empty());
    }
}
