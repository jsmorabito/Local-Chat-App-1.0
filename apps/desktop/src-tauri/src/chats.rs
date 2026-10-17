//! Chat files (build plan task 3.2): read, write, create, rename, move and delete chats in
//! libraries. Every path goes through the path guard. The frontend parses and serializes the
//! markdown with the shared `chat-format` package; this module only moves bytes safely.
//!
//! - Writes are atomic (temporary file, then rename), as chat-format.md §8 requires.
//! - Creating never overwrites: names get `-2`, `-3`, … like the plugin (chat-format.md §1).
//! - Deleting moves the chat into the library's `.trash` folder (Obsidian's convention), so it
//!   can be recovered; the sidebar never lists dot folders.
//! - A chat's attachments live in `attachments/<chat id>/` next to it (chat-format.md §5) and
//!   move with it.

use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::pathguard::{GuardError, GuardedPath, PathGuard};

pub(crate) const TRASH: &str = ".trash";
const MAX_UNIQUE_TRIES: usize = 1000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatFile {
    pub text: String,
    pub modified_ms: Option<u64>,
    /// Content version token: a save that expects this token is refused if the file changed.
    pub version: String,
}

/// Result of a conditional write.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum WriteOutcome {
    #[serde(rename_all = "camelCase")]
    Written {
        version: String,
        modified_ms: Option<u64>,
    },
    /// The file changed since the expected version (`current` is what's there now), or was
    /// deleted or moved away (`current` is null). Nothing was written.
    #[serde(rename_all = "camelCase")]
    Conflict { current: Option<ChatFile> },
}

/// A stable content version: FNV-1a 64 of the bytes plus their length, as hex. Stable across
/// runs, so a token from one session still means the same content in the next.
pub fn version_of(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}-{:x}", bytes.len())
}

pub(crate) fn err(e: GuardError) -> String {
    e.to_string()
}

/// A chat path: relative, a `.md` file, not hidden.
pub(crate) fn check_chat_path(path: &str) -> Result<(), String> {
    let name = Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or("A chat path needs a file name")?;
    if !name.to_ascii_lowercase().ends_with(".md") {
        return Err("A chat file must end in .md".into());
    }
    if name.starts_with('.') {
        return Err("A chat file can't be hidden".into());
    }
    Ok(())
}

/// A file-name stem from the frontend (already slugified there): no separators, not hidden.
fn check_slug(slug: &str) -> Result<(), String> {
    let ok = !slug.is_empty()
        && slug.chars().count() <= 100
        && !slug.starts_with('.')
        && !slug.contains(['/', '\\', '\0'])
        && slug != "..";
    if ok {
        Ok(())
    } else {
        Err("That isn't a valid chat file name".into())
    }
}

/// Chat ids name attachment folders, so they must be plain.
pub(crate) fn check_chat_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if ok {
        Ok(())
    } else {
        Err("That isn't a valid chat id".into())
    }
}

pub(crate) fn join(folder: &Path, name: &str) -> String {
    let p = folder.join(name);
    p.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/")
}

/// `folder/slug.md`, or `folder/slug-2.md`, … — the first that doesn't exist.
pub(crate) fn unique_path(
    guard: &PathGuard,
    library: &str,
    folder: &Path,
    slug: &str,
    ext: &str,
) -> Result<GuardedPath, String> {
    for n in 1..=MAX_UNIQUE_TRIES {
        let name = if n == 1 {
            format!("{slug}{ext}")
        } else {
            format!("{slug}-{n}{ext}")
        };
        let candidate = guard
            .resolve(Some(library), &join(folder, &name))
            .map_err(err)?;
        if !guard.exists(&candidate).map_err(err)? {
            return Ok(candidate);
        }
    }
    Err("Couldn't find a free file name".into())
}

pub(crate) fn rel_string(p: &GuardedPath) -> String {
    p.relative
        .to_string_lossy()
        .replace(std::path::MAIN_SEPARATOR, "/")
}

pub(crate) fn folder_of(path: &str) -> PathBuf {
    Path::new(path)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default()
}

pub fn read_chat(guard: &PathGuard, library: &str, path: &str) -> Result<ChatFile, String> {
    check_chat_path(path)?;
    let p = guard.resolve(Some(library), path).map_err(err)?;
    let text = guard.read_to_string(&p).map_err(err)?;
    Ok(ChatFile {
        version: version_of(text.as_bytes()),
        text,
        modified_ms: guard.modified_ms(&p).map_err(err)?,
    })
}

/// Replace a chat file's contents atomically. With `expected`, the write only happens if the
/// file still has that version (re-read right before writing, chat-format.md §8); otherwise the
/// current contents come back as a conflict for the frontend to merge.
pub fn write_chat(
    guard: &PathGuard,
    library: &str,
    path: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<WriteOutcome, String> {
    check_chat_path(path)?;
    let p = guard.resolve(Some(library), path).map_err(err)?;
    if let Some(expected) = expected {
        if !guard.exists(&p).map_err(err)? {
            return Ok(WriteOutcome::Conflict { current: None });
        }
        let current = read_chat(guard, library, path)?;
        if current.version != expected {
            return Ok(WriteOutcome::Conflict {
                current: Some(current),
            });
        }
    }
    guard.write_atomic(&p, text.as_bytes()).map_err(err)?;
    Ok(WriteOutcome::Written {
        version: version_of(text.as_bytes()),
        modified_ms: guard.modified_ms(&p).map_err(err)?,
    })
}

/// Create a new chat file in `folder` (relative to the library; "" for its root).
pub fn create_chat(
    guard: &PathGuard,
    library: &str,
    folder: &str,
    slug: &str,
    text: &str,
) -> Result<String, String> {
    check_slug(slug)?;
    let folder = PathBuf::from(folder);
    for _ in 0..3 {
        let p = unique_path(guard, library, &folder, slug, ".md")?;
        match guard.write_new(&p, text.as_bytes()) {
            Ok(()) => return Ok(rel_string(&p)),
            // Someone created the same name in between: pick the next one.
            Err(GuardError::Io(e)) if e.contains("exists") => continue,
            Err(e) => return Err(err(e)),
        }
    }
    Err("Couldn't create the chat file".into())
}

/// Rename a chat file within its folder. Returns the new path (unchanged if the name is the same).
pub fn rename_chat(
    guard: &PathGuard,
    library: &str,
    path: &str,
    slug: &str,
) -> Result<String, String> {
    check_chat_path(path)?;
    check_slug(slug)?;
    let from = guard.resolve(Some(library), path).map_err(err)?;
    let folder = folder_of(path);
    let wanted = join(&folder, &format!("{slug}.md"));
    if wanted == path {
        return Ok(path.to_string());
    }
    let to = unique_path(guard, library, &folder, slug, ".md")?;
    guard.rename(&from, &to).map_err(err)?;
    Ok(rel_string(&to))
}

pub(crate) fn attachments_dir(
    guard: &PathGuard,
    library: &str,
    chat_path: &str,
    chat_id: &str,
) -> Result<GuardedPath, String> {
    check_chat_id(chat_id)?;
    guard
        .resolve(
            Some(library),
            &join(&folder_of(chat_path), &format!("attachments/{chat_id}")),
        )
        .map_err(err)
}

fn copy_tree(guard: &PathGuard, from: &GuardedPath, to: &GuardedPath) -> Result<(), String> {
    guard.create_dir_all(to).map_err(err)?;
    for entry in guard.read_dir(from).map_err(err)? {
        let src = guard
            .resolve(Some(&from.root_id), &join(&from.relative, &entry.name))
            .map_err(err)?;
        let dst = guard
            .resolve(Some(&to.root_id), &join(&to.relative, &entry.name))
            .map_err(err)?;
        if entry.is_dir {
            copy_tree(guard, &src, &dst)?;
        } else if !guard.exists(&dst).map_err(err)? {
            guard
                .write_new(&dst, &guard.read_bytes(&src).map_err(err)?)
                .map_err(err)?;
        }
    }
    Ok(())
}

/// Move a chat (and its attachments folder) to `to_folder` in another library, or another
/// folder in the same one. Returns the new path. The source is removed only after the copy.
pub fn move_chat(
    guard: &PathGuard,
    from_library: &str,
    path: &str,
    to_library: &str,
    to_folder: &str,
    chat_id: Option<&str>,
) -> Result<String, String> {
    check_chat_path(path)?;
    let from = guard.resolve(Some(from_library), path).map_err(err)?;
    let stem = Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .ok_or("A chat path needs a file name")?;
    let to_folder = PathBuf::from(to_folder);
    let to = unique_path(guard, to_library, &to_folder, &stem, ".md")?;
    let new_path = rel_string(&to);

    let attachments = match chat_id {
        Some(id) => {
            let src = attachments_dir(guard, from_library, path, id)?;
            if guard.exists(&src).map_err(err)? {
                Some((src, attachments_dir(guard, to_library, &new_path, id)?))
            } else {
                None
            }
        }
        None => None,
    };

    if from_library == to_library {
        guard.rename(&from, &to).map_err(err)?;
        if let Some((src, dst)) = attachments {
            if guard.exists(&dst).map_err(err)? {
                copy_tree(guard, &src, &dst)?;
                guard.remove_dir_all(&src).map_err(err)?;
            } else {
                guard.rename(&src, &dst).map_err(err)?;
            }
        }
        return Ok(new_path);
    }

    guard
        .write_new(&to, &guard.read_bytes(&from).map_err(err)?)
        .map_err(err)?;
    if let Some((src, dst)) = &attachments {
        copy_tree(guard, src, dst)?;
    }
    guard.remove_file(&from).map_err(err)?;
    if let Some((src, _)) = attachments {
        guard.remove_dir_all(&src).map_err(err)?;
    }
    Ok(new_path)
}

/// Move a chat into the library's `.trash` folder. Its attachments go too, unless another chat
/// in the thread still uses them (`include_attachments: false`). Returns the trash path.
pub fn trash_chat(
    guard: &PathGuard,
    library: &str,
    path: &str,
    chat_id: Option<&str>,
    include_attachments: bool,
) -> Result<String, String> {
    check_chat_path(path)?;
    let from = guard.resolve(Some(library), path).map_err(err)?;
    let stem = Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .ok_or("A chat path needs a file name")?;
    let to = unique_path(guard, library, Path::new(TRASH), &stem, ".md")?;
    guard.rename(&from, &to).map_err(err)?;
    if let (Some(id), true) = (chat_id, include_attachments) {
        let src = attachments_dir(guard, library, path, id)?;
        if guard.exists(&src).map_err(err)? {
            let dst = unique_path(
                guard,
                library,
                Path::new(&format!("{TRASH}/attachments")),
                id,
                "",
            )?;
            guard.rename(&src, &dst).map_err(err)?;
        }
    }
    Ok(rel_string(&to))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Libs {
        _tmp: tempfile::TempDir,
        a: PathBuf,
        b: PathBuf,
        guard: PathGuard,
    }

    fn libs() -> Libs {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("A");
        let b = tmp.path().join("B");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("a", &a).unwrap();
        guard.add_root("b", &b).unwrap();
        Libs {
            _tmp: tmp,
            a,
            b,
            guard,
        }
    }

    const TEXT: &str = "---\ntype: Chat\ntitle: \"T\"\n---\n\n## User\n\nhi\n";

    #[test]
    fn creates_unique_files_and_never_overwrites() {
        let l = libs();
        assert_eq!(
            create_chat(&l.guard, "a", "", "hello", TEXT).unwrap(),
            "hello.md"
        );
        assert_eq!(
            create_chat(&l.guard, "a", "", "hello", "second").unwrap(),
            "hello-2.md"
        );
        assert_eq!(
            create_chat(&l.guard, "a", "LLM Chats", "hello", TEXT).unwrap(),
            "LLM Chats/hello.md"
        );
        assert_eq!(fs::read_to_string(l.a.join("hello.md")).unwrap(), TEXT);
        assert_eq!(
            fs::read_to_string(l.a.join("hello-2.md")).unwrap(),
            "second"
        );
    }

    #[test]
    fn reads_and_writes_atomically() {
        let l = libs();
        let path = create_chat(&l.guard, "a", "", "chat", TEXT).unwrap();
        let file = read_chat(&l.guard, "a", &path).unwrap();
        assert_eq!(file.text, TEXT);
        assert!(file.modified_ms.is_some());
        write_chat(&l.guard, "a", &path, "updated", None).unwrap();
        assert_eq!(read_chat(&l.guard, "a", &path).unwrap().text, "updated");
        let leftovers = fs::read_dir(&l.a)
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .contains(".tmp-")
            })
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn refuses_to_overwrite_a_file_changed_or_deleted_elsewhere() {
        let l = libs();
        let path = create_chat(&l.guard, "a", "", "shared", TEXT).unwrap();
        let mine = read_chat(&l.guard, "a", &path).unwrap();
        assert_eq!(mine.version, version_of(TEXT.as_bytes()));

        // Obsidian (or the plugin) edits the file in the meantime.
        let theirs = format!("{TEXT}\n## Assistant\n\nfrom elsewhere\n");
        fs::write(l.a.join(&path), &theirs).unwrap();
        let outcome = write_chat(&l.guard, "a", &path, "my edit", Some(&mine.version)).unwrap();
        let WriteOutcome::Conflict {
            current: Some(current),
        } = outcome
        else {
            panic!("expected a conflict, got {outcome:?}");
        };
        assert_eq!(current.text, theirs);
        assert_eq!(
            fs::read_to_string(l.a.join(&path)).unwrap(),
            theirs,
            "nothing written"
        );

        // Writing against the version we were just given succeeds.
        let outcome = write_chat(&l.guard, "a", &path, "merged", Some(&current.version)).unwrap();
        assert!(matches!(outcome, WriteOutcome::Written { .. }));
        assert_eq!(fs::read_to_string(l.a.join(&path)).unwrap(), "merged");

        // Deleted elsewhere: a conflict with nothing current, and no file is recreated.
        fs::remove_file(l.a.join(&path)).unwrap();
        let outcome =
            write_chat(&l.guard, "a", &path, "mine", Some(&version_of(b"merged"))).unwrap();
        assert_eq!(outcome, WriteOutcome::Conflict { current: None });
        assert!(!l.a.join(&path).exists());
    }

    #[test]
    fn version_tokens_are_stable_and_content_based() {
        assert_eq!(version_of(b""), "cbf29ce484222325-0");
        assert_eq!(version_of(b"abc"), version_of(b"abc"));
        assert_ne!(version_of(b"abc"), version_of(b"abd"));
        assert_ne!(version_of(b"ab"), version_of(b"abc"));
    }

    #[test]
    fn renames_within_the_folder_avoiding_collisions() {
        let l = libs();
        let p = create_chat(&l.guard, "a", "LLM Chats", "old", TEXT).unwrap();
        create_chat(&l.guard, "a", "LLM Chats", "taken", TEXT).unwrap();
        assert_eq!(rename_chat(&l.guard, "a", &p, "old").unwrap(), p);
        let renamed = rename_chat(&l.guard, "a", &p, "taken").unwrap();
        assert_eq!(renamed, "LLM Chats/taken-2.md");
        assert!(!l.a.join("LLM Chats/old.md").exists());
        assert!(l.a.join("LLM Chats/taken-2.md").exists());
    }

    #[test]
    fn moves_between_libraries_with_attachments() {
        let l = libs();
        let p = create_chat(&l.guard, "a", "LLM Chats", "trip", TEXT).unwrap();
        fs::create_dir_all(l.a.join("LLM Chats/attachments/id-1/sub")).unwrap();
        fs::write(
            l.a.join("LLM Chats/attachments/id-1/photo.png"),
            [1u8, 2, 3],
        )
        .unwrap();
        fs::write(l.a.join("LLM Chats/attachments/id-1/sub/notes.txt"), "n").unwrap();
        create_chat(&l.guard, "b", "", "trip", "already here").unwrap();

        let moved = move_chat(&l.guard, "a", &p, "b", "", Some("id-1")).unwrap();
        assert_eq!(moved, "trip-2.md");
        assert_eq!(fs::read_to_string(l.b.join("trip-2.md")).unwrap(), TEXT);
        assert_eq!(
            fs::read(l.b.join("attachments/id-1/photo.png")).unwrap(),
            vec![1, 2, 3]
        );
        assert_eq!(
            fs::read_to_string(l.b.join("attachments/id-1/sub/notes.txt")).unwrap(),
            "n"
        );
        assert!(!l.a.join("LLM Chats/trip.md").exists());
        assert!(!l.a.join("LLM Chats/attachments/id-1").exists());
        assert_eq!(
            fs::read_to_string(l.b.join("trip.md")).unwrap(),
            "already here"
        );
    }

    #[test]
    fn moves_within_a_library() {
        let l = libs();
        let p = create_chat(&l.guard, "a", "", "chat", TEXT).unwrap();
        fs::create_dir_all(l.a.join("attachments/id-2")).unwrap();
        fs::write(l.a.join("attachments/id-2/a.txt"), "a").unwrap();
        let moved = move_chat(&l.guard, "a", &p, "a", "Archive", Some("id-2")).unwrap();
        assert_eq!(moved, "Archive/chat.md");
        assert!(l.a.join("Archive/attachments/id-2/a.txt").exists());
        assert!(!l.a.join("attachments/id-2").exists());
    }

    #[test]
    fn deletes_into_the_library_trash() {
        let l = libs();
        let p = create_chat(&l.guard, "a", "LLM Chats", "gone", TEXT).unwrap();
        fs::create_dir_all(l.a.join("LLM Chats/attachments/id-3")).unwrap();
        fs::write(l.a.join("LLM Chats/attachments/id-3/x.png"), "x").unwrap();
        let trashed = trash_chat(&l.guard, "a", &p, Some("id-3"), true).unwrap();
        assert_eq!(trashed, ".trash/gone.md");
        assert_eq!(
            fs::read_to_string(l.a.join(".trash/gone.md")).unwrap(),
            TEXT
        );
        assert!(l.a.join(".trash/attachments/id-3/x.png").exists());
        assert!(!l.a.join("LLM Chats/gone.md").exists());

        // A second chat with the same name, attachments shared with a branch: kept in place.
        let p2 = create_chat(&l.guard, "a", "LLM Chats", "gone", TEXT).unwrap();
        fs::create_dir_all(l.a.join("LLM Chats/attachments/id-4")).unwrap();
        let trashed2 = trash_chat(&l.guard, "a", &p2, Some("id-4"), false).unwrap();
        assert_eq!(trashed2, ".trash/gone-2.md");
        assert!(l.a.join("LLM Chats/attachments/id-4").exists());
    }

    #[test]
    fn refuses_unsafe_names_and_paths() {
        let l = libs();
        for slug in ["", "../x", "a/b", ".hidden", "..", "a\\b"] {
            assert!(
                create_chat(&l.guard, "a", "", slug, TEXT).is_err(),
                "{slug:?}"
            );
        }
        assert!(create_chat(&l.guard, "a", "../B", "x", TEXT).is_err());
        assert!(create_chat(&l.guard, "a", ".obsidian", "x", TEXT).is_err());
        assert!(read_chat(&l.guard, "a", "notes.txt").is_err());
        assert!(read_chat(&l.guard, "a", ".obsidian/app.md").is_err());
        assert!(write_chat(&l.guard, "a", "/etc/passwd.md", "x", None).is_err());
        assert!(move_chat(&l.guard, "a", "x.md", "nope", "", None).is_err());
        assert!(trash_chat(&l.guard, "a", "x.md", Some("../../etc"), true).is_err());
    }
}
