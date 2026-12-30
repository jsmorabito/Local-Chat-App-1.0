//! Chat libraries (build plan task 3.1): folders the user approves for chats. Adding one also
//! approves it in the path guard; removing one revokes access but never touches the files.
//! Listing scans every library through the path guard and returns each chat's raw frontmatter,
//! which the frontend parses with the shared `chat-format` package (one parser, not two).

use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::pathguard::{GuardError, PathGuard};
use crate::settings::{Library, LibraryRole, Settings};

/// Only this much of each file is read when listing; frontmatter is near the top.
const PREFIX_BYTES: usize = 16 * 1024;
/// How much of a chat file is read to find its `folders` list: enough for the longest system
/// prompt (100,000 characters, up to four bytes each) and the rest of the frontmatter.
const FRONTMATTER_BYTES: usize = 512 * 1024;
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
    role: LibraryRole,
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
        role,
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

/// The ids of the chat folders (not vaults): the libraries chats are listed and watched in.
pub fn chat_library_ids(settings: &Settings) -> Vec<String> {
    settings
        .libraries
        .iter()
        .filter(|l| l.role == LibraryRole::Chats)
        .map(|l| l.id.clone())
        .collect()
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

/// What follows `key:` when a frontmatter line is that key. It is found however YAML and the window
/// allow it to be written: plain or quoted, with or without spaces before the colon. Missing one
/// would lift the limit the key sets.
fn after_key<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let rest = if line.starts_with('"') {
        // A double-quoted key may hold escapes, so it is decoded as the window does.
        let mut words = serde_json::Deserializer::from_str(line).into_iter::<String>();
        let name = words.next()?.ok()?;
        (name == key).then(|| &line[words.byte_offset()..])?
    } else if let Some(quoted) = line.strip_prefix('\'') {
        quoted.strip_prefix(key)?.strip_prefix('\'')?
    } else {
        line.strip_prefix(key)?
    };
    rest.trim_start().strip_prefix(':')
}

/// A chat's `folders` list (chat-format.md §2.6): the library ids its tools may use, or None when
/// the chat doesn't limit them. A `folders` key that can't be read limits the chat to nothing,
/// so a mistake never widens what it can reach.
pub fn chat_folders(frontmatter: &str) -> Option<Vec<String>> {
    let mut lines = frontmatter.lines();
    let rest = lines.by_ref().find_map(|l| after_key(l, "folders"))?.trim();
    let unquote = |s: &str| -> Option<String> {
        let s = s.trim();
        if s.starts_with('"') {
            serde_json::from_str::<String>(s).ok()
        } else if let Some(inner) = s.strip_prefix('\'').and_then(|r| r.strip_suffix('\'')) {
            Some(inner.replace("''", "'"))
        } else {
            (!s.is_empty()).then(|| s.to_string())
        }
    };
    if let Some(inner) = rest.strip_prefix('[').and_then(|r| r.strip_suffix(']')) {
        if inner.trim().is_empty() {
            return Some(Vec::new());
        }
        return inner
            .split(',')
            .map(unquote)
            .collect::<Option<Vec<_>>>()
            .or(Some(Vec::new()));
    }
    if !rest.is_empty() {
        return Some(Vec::new());
    }
    let mut out = Vec::new();
    for line in lines {
        let Some(item) = line.trim_start().strip_prefix("- ") else {
            break;
        };
        if !line.starts_with(' ') && !line.starts_with('-') {
            break;
        }
        match unquote(item) {
            Some(id) => out.push(id),
            None => return Some(Vec::new()),
        }
    }
    Some(out)
}

/// A chat's `code-folder` (chat-format.md §2.8): None for an ordinary chat. A key that can't be
/// read is a coding chat with no folder, so a mistake never gives it your other folders.
pub fn chat_code_folder(frontmatter: &str) -> Option<String> {
    let rest = frontmatter
        .lines()
        .find_map(|l| after_key(l, "code-folder"))?;
    let rest = rest.trim();
    Some(if rest.starts_with('"') {
        serde_json::from_str(rest).unwrap_or_default()
    } else {
        rest.trim_matches('\'').to_string()
    })
}

/// A chat file that couldn't be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unreadable;

/// The `code-folder` of the chat at `chat_key`, read from its file through the guard.
/// `Err` when the file can't be read, which says nothing about what kind of chat it is.
pub fn chat_code_folder_of(
    guard: &PathGuard,
    chat_key: &str,
) -> Result<Option<String>, Unreadable> {
    let (library, path) = chat_key.split_once('/').ok_or(Unreadable)?;
    let file = guard.resolve(Some(library), path).map_err(|_| Unreadable)?;
    let prefix = guard
        .read_prefix(&file, FRONTMATTER_BYTES)
        .map_err(|_| Unreadable)?;
    match chat_frontmatter(&prefix) {
        Some(frontmatter) => Ok(chat_code_folder(&frontmatter)),
        None if prefix.len() >= FRONTMATTER_BYTES && opens_frontmatter(&prefix) => Err(Unreadable),
        None => Ok(None),
    }
}

/// The `folders` list of the chat at `chat_key` ("<library id>/<path>"), read from its file
/// through the guard. None when the chat doesn't limit its folders or its file can't be read.
/// Frontmatter too long to read whole limits the chat to nothing, so it can't hide a list.
pub fn chat_folders_of(guard: &PathGuard, chat_key: &str) -> Option<Vec<String>> {
    let (library, path) = chat_key.split_once('/')?;
    let file = guard.resolve(Some(library), path).ok()?;
    let prefix = guard.read_prefix(&file, FRONTMATTER_BYTES).ok()?;
    match chat_frontmatter(&prefix) {
        Some(frontmatter) => chat_folders(&frontmatter),
        None if prefix.len() >= FRONTMATTER_BYTES && opens_frontmatter(&prefix) => Some(Vec::new()),
        None => None,
    }
}

/// Whether `to` is a helper's chat (tagged `subagent`) saved next to `from`, in the same library.
/// Read from the files, never taken from the webview.
pub fn is_helper_of(guard: &PathGuard, from: &str, to: &str) -> bool {
    let (Some((lib_a, path_a)), Some((lib_b, path_b))) = (from.split_once('/'), to.split_once('/'))
    else {
        return false;
    };
    let dir = |p: &str| p.rsplit_once('/').map_or("", |(d, _)| d).to_string();
    if lib_a != lib_b || dir(path_a) != dir(path_b) {
        return false;
    }
    let Ok(file) = guard.resolve(Some(lib_b), path_b) else {
        return false;
    };
    let Ok(prefix) = guard.read_prefix(&file, FRONTMATTER_BYTES) else {
        return false;
    };
    chat_frontmatter(&prefix).is_some_and(|fm| crate::search::has_tag(&fm, "subagent"))
}

/// Whether a file starts a frontmatter block (`---` on its first line).
fn opens_frontmatter(prefix: &[u8]) -> bool {
    let text = prefix.strip_prefix("\u{feff}".as_bytes()).unwrap_or(prefix);
    text.starts_with(b"---\n") || text.starts_with(b"---\r\n")
}

fn skip_dir(name: &str) -> bool {
    name.starts_with('.') || name == "attachments" || name == "node_modules"
}

/// List chats in every chat library. Vaults aren't searched for chats.
pub fn list_chats(settings: &Settings, guard: &PathGuard) -> ChatList {
    let mut out = ChatList::default();
    for lib in settings
        .libraries
        .iter()
        .filter(|l| l.role == LibraryRole::Chats)
    {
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

        let lib = add_library(&mut settings, &mut guard, &chats, None, LibraryRole::Chats).unwrap();
        assert_eq!(lib.label, "My Chats");
        assert!(Path::new(&lib.path).is_absolute());
        assert!(guard.resolve(Some(&lib.id), "x.md").is_ok());
        assert!(add_library(
            &mut settings,
            &mut guard,
            &chats,
            Some("again"),
            LibraryRole::Chats
        )
        .unwrap_err()
        .contains("already"));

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
        assert!(add_library(
            &mut settings,
            &mut guard,
            &vault.join(".obsidian"),
            None,
            LibraryRole::Chats
        )
        .is_err());
        assert!(add_library(&mut settings, &mut guard, &config, None, LibraryRole::Chats).is_err());
        assert!(add_library(
            &mut settings,
            &mut guard,
            &tmp.path().join("missing"),
            None,
            LibraryRole::Chats
        )
        .is_err());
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
        add_library(
            &mut settings,
            &mut guard,
            &vault,
            Some("Dev Vault"),
            LibraryRole::Chats,
        )
        .unwrap();
        add_library(&mut settings, &mut guard, &own, None, LibraryRole::Chats).unwrap();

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
    fn vaults_are_not_searched_for_chats_but_stay_approved() {
        let tmp = tempfile::tempdir().unwrap();
        let chats = tmp.path().join("Chats");
        let vault = tmp.path().join("Notes");
        fs::create_dir_all(&chats).unwrap();
        fs::create_dir_all(&vault).unwrap();
        fs::write(chats.join("a.md"), "---\ntype: Chat\ntitle: \"A\"\n---\n").unwrap();
        fs::write(vault.join("b.md"), "---\ntype: Chat\ntitle: \"B\"\n---\n").unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        add_library(&mut settings, &mut guard, &chats, None, LibraryRole::Chats).unwrap();
        let notes =
            add_library(&mut settings, &mut guard, &vault, None, LibraryRole::Vault).unwrap();
        assert_eq!(notes.role, LibraryRole::Vault);

        let paths = |s: &Settings| -> Vec<String> {
            list_chats(s, &guard)
                .chats
                .into_iter()
                .map(|c| c.path)
                .collect()
        };
        assert_eq!(paths(&settings), vec!["a.md"]);
        // The assistant can still reach the vault.
        assert!(guard.resolve(Some(&notes.id), "b.md").is_ok());
    }

    #[test]
    fn reads_a_chats_folders() {
        assert_eq!(chat_folders("type: Chat\ntitle: \"A\"\n"), None);
        assert_eq!(
            chat_folders(
                "type: Chat\nfolders:\n  - \"lib-1\"\n  - vault-2\nbranch:\n  root: \"x\"\n"
            ),
            Some(vec!["lib-1".to_string(), "vault-2".to_string()])
        );
        assert_eq!(chat_folders("folders: []\n"), Some(vec![]));
        assert_eq!(
            chat_folders("folders: [\"a\", 'b']\n"),
            Some(vec!["a".to_string(), "b".to_string()])
        );
        // Unreadable lists limit the chat to nothing rather than to everything.
        assert_eq!(chat_folders("folders: lib-1\n"), Some(vec![]));
        assert_eq!(chat_folders("folders:\n  - \"broken\n"), Some(vec![]));
    }

    #[test]
    fn only_a_tagged_chat_next_to_its_parent_is_a_helper() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Chats");
        fs::create_dir_all(dir.join("Sub")).unwrap();
        let chat = |tags: &str| format!("---\ntype: Chat\ntags:\n{tags}---\n");
        fs::write(dir.join("main.md"), chat("  - llm-chats\n")).unwrap();
        fs::write(dir.join("helper.md"), chat("  - llm-chats\n  - subagent\n")).unwrap();
        fs::write(dir.join("other.md"), chat("  - llm-chats\n")).unwrap();
        fs::write(dir.join("Sub/helper.md"), chat("  - subagent\n")).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        let lib = add_library(&mut settings, &mut guard, &dir, None, LibraryRole::Chats).unwrap();
        let key = |p: &str| format!("{}/{p}", lib.id);
        assert!(is_helper_of(&guard, &key("main.md"), &key("helper.md")));
        // Not tagged, not next to its parent, or not a chat key at all.
        assert!(!is_helper_of(&guard, &key("main.md"), &key("other.md")));
        assert!(!is_helper_of(
            &guard,
            &key("main.md"),
            &key("Sub/helper.md")
        ));
        assert!(!is_helper_of(&guard, &key("main.md"), &key("missing.md")));
        assert!(!is_helper_of(&guard, &key("main.md"), "no-slash"));
    }

    #[test]
    fn reads_a_chats_folders_from_its_file() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Chats");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("research.md"),
            "---\ntype: Chat\nfolders:\n  - \"v1\"\n---\n\n## User\n\nhi\n",
        )
        .unwrap();
        fs::write(dir.join("plain.md"), "---\ntype: Chat\n---\n").unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        let lib = add_library(&mut settings, &mut guard, &dir, None, LibraryRole::Chats).unwrap();
        let key = |p: &str| format!("{}/{p}", lib.id);
        assert_eq!(
            chat_folders_of(&guard, &key("research.md")),
            Some(vec!["v1".to_string()])
        );
        assert_eq!(chat_folders_of(&guard, &key("plain.md")), None);
        assert_eq!(chat_folders_of(&guard, &key("missing.md")), None);
        assert_eq!(chat_folders_of(&guard, "no-slash"), None);
    }

    #[test]
    fn finds_folders_after_a_long_system_prompt_and_fails_closed_past_the_limit() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Chats");
        fs::create_dir_all(&dir).unwrap();
        let prompt = format!("system-prompt: |\n  {}\n", "x".repeat(30_000));
        fs::write(
            dir.join("long.md"),
            format!("---\ntype: Chat\n{prompt}folders:\n  - \"v1\"\n---\n"),
        )
        .unwrap();
        let huge = format!("system-prompt: |\n  {}\n", "x".repeat(FRONTMATTER_BYTES));
        fs::write(
            dir.join("huge.md"),
            format!("---\ntype: Chat\n{huge}folders:\n  - \"v1\"\n---\n"),
        )
        .unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        let lib = add_library(&mut settings, &mut guard, &dir, None, LibraryRole::Chats).unwrap();
        assert_eq!(
            chat_folders_of(&guard, &format!("{}/long.md", lib.id)),
            Some(vec!["v1".to_string()])
        );
        assert_eq!(
            chat_folders_of(&guard, &format!("{}/huge.md", lib.id)),
            Some(vec![])
        );
    }

    #[test]
    fn reads_a_quoted_folders_key() {
        assert_eq!(
            chat_folders("\"folders\": [\"v1\"]\n"),
            Some(vec!["v1".to_string()])
        );
        assert_eq!(
            chat_folders("'folders':\n  - v1\n"),
            Some(vec!["v1".to_string()])
        );
    }

    #[test]
    fn finds_the_folder_keys_however_they_are_written() {
        for key in [
            "code-folder:",
            "code-folder :",
            "code-folder\t :",
            "\"code-folder\":",
            "\"code-folder\" :",
            "\"code\\u002dfolder\":",
            "'code-folder' :",
        ] {
            let text = format!("type: Chat\n{key} \"code-1\"\n");
            assert_eq!(chat_code_folder(&text), Some("code-1".into()), "{key}");
            let text = text.replace("\"code-1\"", "[1");
            assert!(chat_code_folder(&text).is_some(), "{key}");
        }
        assert_eq!(
            chat_folders("folders : [\"v1\"]\n"),
            Some(vec!["v1".to_string()])
        );
        assert_eq!(
            chat_folders("folders :\n  - v1\n"),
            Some(vec!["v1".to_string()])
        );
        // Other keys, and text inside a value, are neither.
        for text in [
            "code-folders: \"a\"\n",
            "code-folder-x: \"a\"\n",
            "\"code-folder-x\": \"a\"\n",
            "summary: |-\n  code-folder: \"a\"\n",
        ] {
            assert_eq!(chat_code_folder(text), None, "{text}");
            assert_eq!(chat_folders(text), None, "{text}");
        }
    }

    #[test]
    fn only_chat_folders_are_watched() {
        let mut settings = Settings::default();
        for (id, role) in [("c", LibraryRole::Chats), ("v", LibraryRole::Vault)] {
            settings.libraries.push(Library {
                id: id.into(),
                label: id.into(),
                path: format!("/{id}"),
                role,
            });
        }
        assert_eq!(chat_library_ids(&settings), vec!["c"]);
    }

    #[test]
    fn libraries_saved_before_roles_are_chat_folders() {
        let lib: Library =
            serde_json::from_str(r#"{"id":"lib-1","label":"Chats","path":"/x"}"#).unwrap();
        assert_eq!(lib.role, LibraryRole::Chats);
        let vault: Library =
            serde_json::from_str(r#"{"id":"v","label":"V","path":"/v","role":"vault"}"#).unwrap();
        assert_eq!(vault.role, LibraryRole::Vault);
    }

    #[test]
    fn reports_a_library_whose_folder_disappeared() {
        let tmp = tempfile::tempdir().unwrap();
        let gone = tmp.path().join("Gone");
        fs::create_dir_all(&gone).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        let lib = add_library(&mut settings, &mut guard, &gone, None, LibraryRole::Chats).unwrap();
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
        add_library(
            &mut settings,
            &mut guard,
            &lib_dir,
            None,
            LibraryRole::Chats,
        )
        .unwrap();
        let list = list_chats(&settings, &guard);
        assert!(list.chats.is_empty());
    }
}
