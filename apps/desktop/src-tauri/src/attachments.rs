//! Attachments (build plan task 4.3, chat-format.md §5). Files are copied into
//! `attachments/<chat id>/` next to the chat, inside the same library, so the chat folder holds
//! everything it links to. Sources come from the native file picker or from bytes the user
//! pasted; the webview never names a path to read. Reading back for sending only works inside a
//! chat's own attachments folder, through the path guard.

use base64::Engine;
use serde::Serialize;
use std::io::Read;
use std::path::{Component, Path};

use crate::chats::{
    attachments_dir, check_chat_id, check_chat_path, err, join, rel_string, unique_path, TRASH,
};
use crate::pathguard::GuardedPath;
use crate::pathguard::PathGuard;

/// Largest single attachment.
pub const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
/// Largest total added to one message at once.
pub const MAX_MESSAGE_BYTES: u64 = 50 * 1024 * 1024;
pub const MAX_FILES_PER_MESSAGE: usize = 20;
const MAX_NAME_CHARS: usize = 120;

/// One stored attachment, as the `[!attachment]` callout records it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInfo {
    pub name: String,
    /// MIME type.
    #[serde(rename = "type")]
    pub mime: String,
    pub size: u64,
    /// Relative to the chat file's folder and URL-encoded: `attachments/<id>/<name>`.
    pub link: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentData {
    #[serde(rename = "type")]
    pub mime: String,
    pub size: u64,
    pub base64: String,
}

/// A file name that is safe on every platform and in a markdown link.
pub fn safe_name(raw: &str) -> String {
    let last = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = last
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let name = if trimmed.is_empty() {
        "attachment".to_string()
    } else {
        trimmed.to_string()
    };
    if name.chars().count() <= MAX_NAME_CHARS {
        return name;
    }
    let (stem, ext) = split_ext(&name);
    let keep = MAX_NAME_CHARS.saturating_sub(ext.chars().count());
    format!("{}{ext}", stem.chars().take(keep).collect::<String>())
}

/// `("photo", ".png")`; a name without a dot (or only a leading one) has no extension.
pub(crate) fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 && i < name.len() - 1 && name.len() - i <= 12 => (&name[..i], &name[i..]),
        _ => (name, ""),
    }
}

fn mime_from_extension(name: &str) -> &'static str {
    let ext = split_ext(name)
        .1
        .trim_start_matches('.')
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "xml" => "application/xml",
        "svg" => "image/svg+xml",
        "txt" | "log" | "yaml" | "yml" | "toml" | "ini" | "js" | "mjs" | "ts" | "tsx" | "jsx"
        | "py" | "rs" | "go" | "java" | "kt" | "c" | "h" | "cpp" | "hpp" | "cs" | "rb" | "php"
        | "swift" | "sh" | "zsh" | "sql" | "css" | "svelte" | "vue" => "text/plain",
        _ => "application/octet-stream",
    }
}

fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// The MIME type to record. Image types come from the bytes, so a renamed file can't pass as an
/// image (it would be sent to a model as one); everything else follows the extension.
pub fn detect_mime(name: &str, bytes: &[u8]) -> String {
    if let Some(sniffed) = sniff_image(bytes) {
        return sniffed.into();
    }
    let by_ext = mime_from_extension(name);
    if matches!(
        by_ext,
        "image/png" | "image/jpeg" | "image/gif" | "image/webp"
    ) {
        return "application/octet-stream".into();
    }
    by_ext.into()
}

/// Percent-encode a link segment (RFC 3986 unreserved characters stay as they are).
pub fn encode_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode_segment(s: &str) -> Result<String, String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = s.get(i + 1..i + 3).ok_or("A bad attachment link")?;
            out.push(u8::from_str_radix(hex, 16).map_err(|_| "A bad attachment link")?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "A bad attachment link".into())
}

/// One file to store: its name and contents.
#[derive(Debug)]
pub struct NewAttachment {
    pub name: String,
    pub bytes: Vec<u8>,
}

fn check_batch(files: &[NewAttachment]) -> Result<(), String> {
    if files.len() > MAX_FILES_PER_MESSAGE {
        return Err(format!(
            "At most {MAX_FILES_PER_MESSAGE} attachments can be added at once"
        ));
    }
    let mut total = 0u64;
    for f in files {
        let size = f.bytes.len() as u64;
        if size > MAX_FILE_BYTES {
            return Err(format!(
                "“{}” is larger than {} MB",
                safe_name(&f.name),
                MAX_FILE_BYTES / 1024 / 1024
            ));
        }
        total += size;
    }
    if total > MAX_MESSAGE_BYTES {
        return Err(format!(
            "These attachments add up to more than {} MB",
            MAX_MESSAGE_BYTES / 1024 / 1024
        ));
    }
    Ok(())
}

/// Copy files into the chat's attachments folder. All are checked before any is written.
pub fn store(
    guard: &PathGuard,
    library: &str,
    chat_path: &str,
    chat_id: &str,
    files: Vec<NewAttachment>,
) -> Result<Vec<AttachmentInfo>, String> {
    check_chat_path(chat_path)?;
    check_chat_id(chat_id)?;
    check_batch(&files)?;
    let dir = attachments_dir(guard, library, chat_path, chat_id)?;
    let mut stored = Vec::new();
    for f in files {
        let name = safe_name(&f.name);
        let (stem, ext) = split_ext(&name);
        let target = unique_path(guard, library, &dir.relative, stem, ext)?;
        guard.write_new(&target, &f.bytes).map_err(err)?;
        let final_name = target
            .relative
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or(name);
        stored.push(AttachmentInfo {
            mime: detect_mime(&final_name, &f.bytes),
            size: f.bytes.len() as u64,
            link: format!("attachments/{chat_id}/{}", encode_segment(&final_name)),
            name: final_name,
        });
    }
    Ok(stored)
}

/// Read a file the user picked in the native dialog. Refuses folders, `.obsidian` and files
/// over the size limit (checked before reading, and again while reading).
pub fn read_picked(path: &Path) -> Result<NewAttachment, String> {
    let canonical =
        std::fs::canonicalize(path).map_err(|e| format!("Can't read that file: {e}"))?;
    if canonical
        .components()
        .any(|c| matches!(c, Component::Normal(n) if n.eq_ignore_ascii_case(".obsidian")))
    {
        return Err("Files inside .obsidian can't be attached".into());
    }
    let meta = std::fs::metadata(&canonical).map_err(|e| format!("Can't read that file: {e}"))?;
    if !meta.is_file() {
        return Err("Only files can be attached".into());
    }
    let name = canonical
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if meta.len() > MAX_FILE_BYTES {
        return Err(format!(
            "“{}” is larger than {} MB",
            safe_name(&name),
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&canonical)
        .and_then(|f| f.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("Can't read that file: {e}"))?;
    Ok(NewAttachment { name, bytes })
}

/// Read an attachment back for sending. `link` must point into this chat's own
/// `attachments/<chat id>/` folder, one file deep.
fn resolve_link(
    guard: &PathGuard,
    library: &str,
    chat_path: &str,
    chat_id: &str,
    link: &str,
) -> Result<(GuardedPath, String), String> {
    check_chat_path(chat_path)?;
    check_chat_id(chat_id)?;
    let prefix = format!("attachments/{chat_id}/");
    let encoded = link
        .strip_prefix(&prefix)
        .ok_or("That attachment isn't in this chat's attachments folder")?;
    let name = decode_segment(encoded)?;
    if name.is_empty()
        || name.contains(['/', '\\', '\0'])
        || name == "."
        || name == ".."
        || name.starts_with('.')
    {
        return Err("That isn't a valid attachment name".into());
    }
    let dir = attachments_dir(guard, library, chat_path, chat_id)?;
    let path = guard
        .resolve(Some(library), &join(&dir.relative, &name))
        .map_err(err)?;
    Ok((path, name))
}

pub fn read(
    guard: &PathGuard,
    library: &str,
    chat_path: &str,
    chat_id: &str,
    link: &str,
) -> Result<AttachmentData, String> {
    let (path, name) = resolve_link(guard, library, chat_path, chat_id, link)?;
    let bytes = guard.read_bytes(&path).map_err(err)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(format!(
            "“{name}” is larger than {} MB",
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    Ok(AttachmentData {
        mime: detect_mime(&name, &bytes),
        size: bytes.len() as u64,
        base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
    })
}

/// Take back an attachment that was added but not sent: it moves to the library's
/// `.trash/attachments/<chat id>/` (nothing is deleted). Returns the trash path.
pub fn remove(
    guard: &PathGuard,
    library: &str,
    chat_path: &str,
    chat_id: &str,
    link: &str,
) -> Result<String, String> {
    let (path, name) = resolve_link(guard, library, chat_path, chat_id, link)?;
    if !guard.exists(&path).map_err(err)? {
        return Err(format!("“{name}” isn't there any more"));
    }
    let folder = Path::new(TRASH).join("attachments").join(chat_id);
    let parent = guard
        .resolve(Some(library), &folder.to_string_lossy())
        .map_err(err)?;
    guard.create_dir_all(&parent).map_err(err)?;
    let (stem, ext) = split_ext(&name);
    let to = unique_path(guard, library, &folder, stem, ext)?;
    guard.rename(&path, &to).map_err(err)?;
    Ok(rel_string(&to))
}

/// Bytes the webview sends for a pasted file, base64-encoded.
pub fn decode_pasted(name: &str, base64_data: &str) -> Result<NewAttachment, String> {
    // Reject oversized input before decoding it.
    if base64_data.len() as u64 > MAX_FILE_BYTES / 3 * 4 + 8 {
        return Err(format!(
            "“{}” is larger than {} MB",
            safe_name(name),
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|_| "The pasted file couldn't be read".to_string())?;
    Ok(NewAttachment {
        name: name.to_string(),
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    struct Lib {
        _tmp: tempfile::TempDir,
        root: std::path::PathBuf,
        outside: std::path::PathBuf,
        guard: PathGuard,
    }

    fn lib() -> Lib {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Lib");
        let outside = tmp.path().join("Outside");
        fs::create_dir_all(root.join("LLM Chats")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(root.join("LLM Chats/chat.md"), "---\ntype: Chat\n---\n").unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("l", &root).unwrap();
        Lib {
            _tmp: tmp,
            root,
            outside,
            guard,
        }
    }

    fn file(name: &str, bytes: &[u8]) -> NewAttachment {
        NewAttachment {
            name: name.into(),
            bytes: bytes.to_vec(),
        }
    }

    #[test]
    fn copies_next_to_the_chat_with_numbered_clashes() {
        let l = lib();
        let a = store(
            &l.guard,
            "l",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("my photo.png", PNG)],
        )
        .unwrap();
        assert_eq!(
            a[0],
            AttachmentInfo {
                name: "my photo.png".into(),
                mime: "image/png".into(),
                size: PNG.len() as u64,
                link: "attachments/id-1/my%20photo.png".into(),
            }
        );
        assert!(l
            .root
            .join("LLM Chats/attachments/id-1/my photo.png")
            .is_file());
        let b = store(
            &l.guard,
            "l",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("my photo.png", PNG), file("notes", b"hi")],
        )
        .unwrap();
        assert_eq!(b[0].name, "my photo-2.png");
        assert_eq!(b[1].name, "notes");
        assert_eq!(b[1].mime, "application/octet-stream");
        // The first file is untouched.
        assert_eq!(
            fs::read(l.root.join("LLM Chats/attachments/id-1/my photo.png")).unwrap(),
            PNG
        );
    }

    #[test]
    fn cleans_file_names() {
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name("C:\\Users\\x\\a<b>.txt"), "ab.txt");
        assert_eq!(safe_name("..."), "attachment");
        assert_eq!(safe_name(".hidden"), "hidden");
        assert_eq!(safe_name("a\u{0}\nb.md"), "ab.md");
        let long = format!("{}.png", "x".repeat(300));
        let cleaned = safe_name(&long);
        assert_eq!(cleaned.chars().count(), MAX_NAME_CHARS);
        assert!(cleaned.ends_with(".png"));
    }

    #[test]
    fn image_types_come_from_the_bytes() {
        assert_eq!(detect_mime("x.png", PNG), "image/png");
        assert_eq!(detect_mime("x.txt", PNG), "image/png");
        assert_eq!(
            detect_mime("fake.png", b"<script>"),
            "application/octet-stream"
        );
        assert_eq!(
            detect_mime("x.jpg", &[0xff, 0xd8, 0xff, 0xe0]),
            "image/jpeg"
        );
        assert_eq!(detect_mime("notes.md", b"# hi"), "text/markdown");
        assert_eq!(detect_mime("main.rs", b"fn main"), "text/plain");
    }

    #[test]
    fn enforces_limits_before_writing_anything() {
        let l = lib();
        let big = vec![0u8; (MAX_FILE_BYTES + 1) as usize];
        let r = store(
            &l.guard,
            "l",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("ok.txt", b"a"), file("big.bin", &big)],
        );
        assert!(r.unwrap_err().contains("larger than 20 MB"));
        assert!(!l.root.join("LLM Chats/attachments").exists());
        let many: Vec<_> = (0..=MAX_FILES_PER_MESSAGE)
            .map(|i| file(&format!("{i}.txt"), b"a"))
            .collect();
        assert!(store(&l.guard, "l", "LLM Chats/chat.md", "id-1", many).is_err());
        let chunk = vec![0u8; (MAX_FILE_BYTES - 1) as usize];
        let total: Vec<_> = (0..3).map(|i| file(&format!("{i}.bin"), &chunk)).collect();
        assert!(store(&l.guard, "l", "LLM Chats/chat.md", "id-1", total)
            .unwrap_err()
            .contains("add up"));
    }

    #[test]
    fn refuses_bad_chat_paths_and_ids() {
        let l = lib();
        for (path, id) in [
            ("../x.md", "id-1"),
            ("LLM Chats/chat.md", "../evil"),
            ("LLM Chats/chat.md", "a/b"),
            (".obsidian/chat.md", "id-1"),
            ("/etc/chat.md", "id-1"),
        ] {
            assert!(
                store(&l.guard, "l", path, id, vec![file("a.txt", b"a")]).is_err(),
                "{path} {id}"
            );
        }
        assert!(store(
            &l.guard,
            "missing",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("a.txt", b"a")]
        )
        .is_err());
    }

    #[test]
    fn reads_back_only_from_the_chats_own_folder() {
        let l = lib();
        let a = store(
            &l.guard,
            "l",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("my photo.png", PNG)],
        )
        .unwrap();
        let data = read(&l.guard, "l", "LLM Chats/chat.md", "id-1", &a[0].link).unwrap();
        assert_eq!(data.mime, "image/png");
        assert_eq!(
            base64::engine::general_purpose::STANDARD
                .decode(data.base64)
                .unwrap(),
            PNG
        );
        fs::create_dir_all(l.root.join("LLM Chats/attachments/id-2")).unwrap();
        fs::write(l.root.join("LLM Chats/attachments/id-2/secret.txt"), "s").unwrap();
        fs::write(l.root.join("LLM Chats/attachments/id-1/.hidden"), "s").unwrap();
        for link in [
            "attachments/id-2/secret.txt",
            "attachments/id-1/..%2F..%2Fchat.md",
            "attachments/id-1/%2E%2E",
            "attachments/id-1/.hidden",
            "attachments/id-1/sub/x.txt",
            "../chat.md",
            "attachments/id-1/missing.txt",
            "attachments/id-1/%ZZ",
        ] {
            assert!(
                read(&l.guard, "l", "LLM Chats/chat.md", "id-1", link).is_err(),
                "{link}"
            );
        }
    }

    #[test]
    fn removing_moves_to_the_trash_and_only_inside_the_chats_folder() {
        let l = lib();
        let a = store(
            &l.guard,
            "l",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("a.txt", b"one")],
        )
        .unwrap();
        let trashed = remove(&l.guard, "l", "LLM Chats/chat.md", "id-1", &a[0].link).unwrap();
        assert_eq!(trashed, ".trash/attachments/id-1/a.txt");
        assert!(!l.root.join("LLM Chats/attachments/id-1/a.txt").exists());
        assert_eq!(
            fs::read(l.root.join(".trash/attachments/id-1/a.txt")).unwrap(),
            b"one"
        );
        // A second one with the same name doesn't overwrite the first in the trash.
        let b = store(
            &l.guard,
            "l",
            "LLM Chats/chat.md",
            "id-1",
            vec![file("a.txt", b"two")],
        )
        .unwrap();
        assert_eq!(
            remove(&l.guard, "l", "LLM Chats/chat.md", "id-1", &b[0].link).unwrap(),
            ".trash/attachments/id-1/a-2.txt"
        );
        assert!(remove(&l.guard, "l", "LLM Chats/chat.md", "id-1", &b[0].link).is_err());
        assert!(remove(&l.guard, "l", "LLM Chats/chat.md", "id-1", "../chat.md").is_err());
        assert!(l.root.join("LLM Chats/chat.md").exists());
    }

    #[test]
    fn picked_files_are_checked() {
        let l = lib();
        let ok = l.outside.join("report.txt");
        fs::write(&ok, "hello").unwrap();
        let picked = read_picked(&ok).unwrap();
        assert_eq!(
            (picked.name.as_str(), picked.bytes.as_slice()),
            ("report.txt", &b"hello"[..])
        );
        assert!(read_picked(&l.outside).is_err());
        fs::create_dir_all(l.outside.join("vault/.obsidian")).unwrap();
        let secret = l.outside.join("vault/.obsidian/data.json");
        fs::write(&secret, "{}").unwrap();
        assert!(read_picked(&secret).unwrap_err().contains(".obsidian"));
        let big = l.outside.join("big.bin");
        fs::File::create(&big)
            .unwrap()
            .set_len(MAX_FILE_BYTES + 1)
            .unwrap();
        assert!(read_picked(&big).is_err());
    }

    #[test]
    fn decodes_pasted_bytes() {
        let encoded = base64::engine::general_purpose::STANDARD.encode(PNG);
        assert_eq!(decode_pasted("p.png", &encoded).unwrap().bytes, PNG);
        assert!(decode_pasted("p.png", "not base64!").is_err());
        let huge = "A".repeat((MAX_FILE_BYTES / 3 * 4 + 100) as usize);
        assert!(decode_pasted("p.png", &huge).is_err());
    }
}
