//! Watches every library for chat-file changes made outside the app (Obsidian, the plugin, a
//! sync tool) and reports them (build plan task 3.3). Events are debounced, mapped back to a
//! library and a relative path, and filtered to visible `.md` files: hidden paths (which include
//! `.obsidian`, `.trash` and the app's own temporary files) are never reported.

use notify::RecommendedWatcher;
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

const DEBOUNCE: Duration = Duration::from_millis(300);

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeEvent {
    pub library_id: String,
    /// Relative to the library, with `/` separators.
    pub path: String,
    /// `changed` (created or modified) or `removed` (deleted or renamed away).
    pub kind: &'static str,
}

/// Map an absolute event path to (library id, relative path), or None if it isn't a visible
/// chat-like file inside a watched library.
pub fn map_path(roots: &[(String, PathBuf)], path: &Path) -> Option<(String, String)> {
    let (id, root) = roots
        .iter()
        .filter(|(_, root)| path.starts_with(root))
        .max_by_key(|(_, root)| root.as_os_str().len())?;
    let rel = path.strip_prefix(root).ok()?;
    let mut parts = Vec::new();
    for c in rel.components() {
        let Component::Normal(name) = c else {
            return None;
        };
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            return None;
        }
        parts.push(name.into_owned());
    }
    let last = parts.last()?;
    if !last.to_ascii_lowercase().ends_with(".md") {
        return None;
    }
    Some((id.clone(), parts.join("/")))
}

/// Turn a batch of debounced paths into deduplicated change events.
pub fn events_for(
    roots: &[(String, PathBuf)],
    paths: impl IntoIterator<Item = PathBuf>,
) -> Vec<ChangeEvent> {
    let mut out = BTreeSet::new();
    for path in paths {
        if let Some((library_id, rel)) = map_path(roots, &path) {
            let kind = if path.exists() { "changed" } else { "removed" };
            out.insert(ChangeEvent {
                library_id,
                path: rel,
                kind,
            });
        }
    }
    out.into_iter().collect()
}

/// A running watcher; dropping it stops watching.
pub struct LibraryWatcher {
    _debouncer: Debouncer<RecommendedWatcher, RecommendedCache>,
}

/// Watch `roots` (library id, canonical folder) and call `on_change` for each chat-file change.
/// Folders that can't be watched are skipped; their ids are returned.
pub fn watch(
    roots: Vec<(String, PathBuf)>,
    on_change: impl Fn(ChangeEvent) + Send + 'static,
) -> Result<(LibraryWatcher, Vec<String>), String> {
    let mapping = roots.clone();
    let mut debouncer = new_debouncer(DEBOUNCE, None, move |result: DebounceEventResult| {
        if let Ok(events) = result {
            let paths = events.into_iter().flat_map(|e| e.event.paths);
            for change in events_for(&mapping, paths) {
                on_change(change);
            }
        }
    })
    .map_err(|e| format!("Couldn't start watching files: {e}"))?;
    let mut failed = Vec::new();
    for (id, root) in &roots {
        if debouncer
            .watch(root, notify::RecursiveMode::Recursive)
            .is_err()
        {
            failed.push(id.clone());
        }
    }
    Ok((
        LibraryWatcher {
            _debouncer: debouncer,
        },
        failed,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::mpsc;

    fn roots(dir: &Path) -> Vec<(String, PathBuf)> {
        vec![
            ("lib".into(), dir.join("lib")),
            ("nested".into(), dir.join("lib/Inner Library")),
        ]
    }

    #[test]
    fn maps_paths_to_the_most_specific_library() {
        let r = roots(Path::new("/x"));
        assert_eq!(
            map_path(&r, Path::new("/x/lib/a.md")),
            Some(("lib".into(), "a.md".into()))
        );
        assert_eq!(
            map_path(&r, Path::new("/x/lib/LLM Chats/b.MD")),
            Some(("lib".into(), "LLM Chats/b.MD".into()))
        );
        assert_eq!(
            map_path(&r, Path::new("/x/lib/Inner Library/c.md")),
            Some(("nested".into(), "c.md".into()))
        );
    }

    #[test]
    fn ignores_hidden_paths_other_files_and_other_folders() {
        let r = roots(Path::new("/x"));
        for p in [
            "/x/lib/.obsidian/workspace.md",
            "/x/lib/.trash/old.md",
            "/x/lib/.chat.md.tmp-123",
            "/x/lib/notes.txt",
            "/x/lib",
            "/y/lib/a.md",
            "/x/library-sibling/a.md",
        ] {
            assert_eq!(map_path(&r, Path::new(p)), None, "{p}");
        }
    }

    #[test]
    fn reports_changed_or_removed_once_per_file() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = tmp.path().join("lib");
        fs::create_dir_all(&lib).unwrap();
        fs::write(lib.join("here.md"), "x").unwrap();
        let r = vec![("lib".to_string(), lib.clone())];
        let events = events_for(
            &r,
            vec![
                lib.join("here.md"),
                lib.join("here.md"),
                lib.join("gone.md"),
            ],
        );
        assert_eq!(
            events,
            vec![
                ChangeEvent {
                    library_id: "lib".into(),
                    path: "gone.md".into(),
                    kind: "removed"
                },
                ChangeEvent {
                    library_id: "lib".into(),
                    path: "here.md".into(),
                    kind: "changed"
                },
            ]
        );
    }

    /// Uses the real OS watcher (FSEvents / inotify) on a temp folder.
    #[test]
    fn sees_real_external_edits() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = fs::canonicalize(tmp.path()).unwrap().join("lib");
        fs::create_dir_all(&lib).unwrap();
        let (tx, rx) = mpsc::channel();
        let (_watcher, failed) = watch(vec![("lib".into(), lib.clone())], move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        assert!(failed.is_empty());
        std::thread::sleep(Duration::from_millis(200));

        fs::write(lib.join("chat.md"), "---\ntype: Chat\n---\n").unwrap();
        fs::create_dir_all(lib.join(".obsidian")).unwrap();
        fs::write(lib.join(".obsidian/ignored.md"), "x").unwrap();
        let first = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("no event for a new file");
        assert_eq!((first.path.as_str(), first.kind), ("chat.md", "changed"));

        fs::remove_file(lib.join("chat.md")).unwrap();
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        let mut saw_removed = false;
        while std::time::Instant::now() < deadline {
            if let Ok(e) = rx.recv_timeout(Duration::from_millis(500)) {
                assert_ne!(e.path, ".obsidian/ignored.md");
                if e.path == "chat.md" && e.kind == "removed" {
                    saw_removed = true;
                    break;
                }
            }
        }
        assert!(saw_removed, "no removed event");
    }
}
