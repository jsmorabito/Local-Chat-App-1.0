//! The floating window's canvas: a JSON Canvas file (`Canvas/Clipboard.canvas`) in a chat
//! folder, with the images you put on it next to it in `Canvas/attachments/`. Obsidian opens the
//! same file. The webview never names a path to read: the canvas file is fixed, and an image
//! path must be one file deep inside the attachments folder.

use base64::Engine;

use crate::attachments::{
    decode_pasted, detect_mime, safe_name, split_ext, AttachmentData, MAX_FILE_BYTES,
};
use crate::chats::{err, rel_string, unique_path, version_of, ChatFile, WriteOutcome, TRASH};
use crate::pathguard::PathGuard;

pub const FOLDER: &str = "Canvas";
pub const FILE: &str = "Canvas/Clipboard.canvas";
const IMAGES: &str = "Canvas/attachments";
/// Largest canvas file; a canvas is a list of boxes, so this is far more than it needs.
const MAX_CANVAS_BYTES: usize = 4 * 1024 * 1024;

/// Read the canvas, or `None` when nothing has been put on it yet.
pub fn read(guard: &PathGuard, library: &str) -> Result<Option<ChatFile>, String> {
    let p = guard.resolve(Some(library), FILE).map_err(err)?;
    if !guard.exists(&p).map_err(err)? {
        return Ok(None);
    }
    let text = guard.read_to_string(&p).map_err(err)?;
    Ok(Some(ChatFile {
        version: version_of(text.as_bytes()),
        text,
        modified_ms: guard.modified_ms(&p).map_err(err)?,
    }))
}

/// Replace the canvas atomically. With `expected`, the write only happens if the file still has
/// that version. Without it, the file must not exist yet. Otherwise the current contents come
/// back for the frontend to merge, so a canvas made elsewhere is never overwritten blind.
pub fn write(
    guard: &PathGuard,
    library: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<WriteOutcome, String> {
    if text.len() > MAX_CANVAS_BYTES {
        return Err("The canvas is too large to save".into());
    }
    let p = guard.resolve(Some(library), FILE).map_err(err)?;
    let exists = guard.exists(&p).map_err(err)?;
    if expected.is_none() && exists {
        return Ok(WriteOutcome::Conflict {
            current: read(guard, library)?,
        });
    }
    if let Some(expected) = expected {
        if !exists {
            return Ok(WriteOutcome::Conflict { current: None });
        }
        if let Some(current) = read(guard, library)? {
            if current.version != expected {
                return Ok(WriteOutcome::Conflict {
                    current: Some(current),
                });
            }
        }
    }
    let folder = guard.resolve(Some(library), FOLDER).map_err(err)?;
    guard.create_dir_all(&folder).map_err(err)?;
    guard.write_atomic(&p, text.as_bytes()).map_err(err)?;
    Ok(WriteOutcome::Written {
        version: version_of(text.as_bytes()),
        modified_ms: guard.modified_ms(&p).map_err(err)?,
    })
}

/// What `add_image` stored.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct StoredImage {
    /// Relative to the chat folder, as a canvas file node records it: `Canvas/attachments/<name>`.
    pub path: String,
    #[serde(rename = "type")]
    pub mime: String,
    pub size: u64,
}

/// Store an image (its bytes base64-encoded). Anything that isn't a PNG, JPEG, GIF or WebP by
/// its bytes is refused, so the canvas only ever holds pictures.
pub fn add_image(
    guard: &PathGuard,
    library: &str,
    name: &str,
    base64: &str,
) -> Result<StoredImage, String> {
    let file = decode_pasted(name, base64)?;
    let mime = detect_mime(name, &file.bytes);
    if !mime.starts_with("image/") || mime == "image/svg+xml" {
        return Err("Only PNG, JPEG, GIF and WebP images can go on the canvas".into());
    }
    let name = with_image_extension(&safe_name(name), &mime);
    let (stem, ext) = split_ext(&name);
    let dir = guard.resolve(Some(library), IMAGES).map_err(err)?;
    guard.create_dir_all(&dir).map_err(err)?;
    let target = unique_path(guard, library, &dir.relative, stem, ext)?;
    guard.write_new(&target, &file.bytes).map_err(err)?;
    Ok(StoredImage {
        path: rel_string(&target),
        mime,
        size: file.bytes.len() as u64,
    })
}

/// The name with an extension that matches the image's type, so the canvas file can tell it is
/// a picture: `photo` becomes `photo.png`, and `scan.jpg` that holds a PNG becomes `scan.png`.
fn with_image_extension(name: &str, mime: &str) -> String {
    let (stem, ext) = split_ext(name);
    let (canonical, accepted): (&str, &[&str]) = match mime {
        "image/png" => ("png", &["png"]),
        "image/jpeg" => ("jpg", &["jpg", "jpeg"]),
        "image/gif" => ("gif", &["gif"]),
        _ => ("webp", &["webp"]),
    };
    let current = ext.trim_start_matches('.').to_ascii_lowercase();
    if accepted.contains(&current.as_str()) {
        name.to_string()
    } else {
        format!("{stem}.{canonical}")
    }
}

/// An image path from a canvas node: one file deep in the attachments folder, nothing hidden.
fn image_path(path: &str) -> Result<&str, String> {
    let name = path
        .strip_prefix(IMAGES)
        .and_then(|rest| rest.strip_prefix('/'))
        .ok_or("That image isn't in the canvas folder")?;
    if name.is_empty() || name.contains(['/', '\\', '\0']) || name.starts_with('.') {
        return Err("That isn't a valid image name".into());
    }
    Ok(name)
}

/// Read an image back, base64-encoded, to draw it.
pub fn read_image(guard: &PathGuard, library: &str, path: &str) -> Result<AttachmentData, String> {
    let name = image_path(path)?;
    let p = guard.resolve(Some(library), path).map_err(err)?;
    let bytes = guard.read_bytes(&p).map_err(err)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(format!(
            "“{name}” is larger than {} MB",
            MAX_FILE_BYTES / 1024 / 1024
        ));
    }
    Ok(AttachmentData {
        mime: detect_mime(name, &bytes),
        size: bytes.len() as u64,
        base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
    })
}

/// Take an image off the canvas: it moves to the library's `.trash` (nothing is deleted).
pub fn remove_image(guard: &PathGuard, library: &str, path: &str) -> Result<String, String> {
    let name = image_path(path)?;
    let from = guard.resolve(Some(library), path).map_err(err)?;
    if !guard.exists(&from).map_err(err)? {
        return Err(format!("“{name}” isn't there any more"));
    }
    let folder = std::path::Path::new(TRASH).join(IMAGES);
    let parent = guard
        .resolve(Some(library), &folder.to_string_lossy())
        .map_err(err)?;
    guard.create_dir_all(&parent).map_err(err)?;
    let (stem, ext) = split_ext(name);
    let to = unique_path(guard, library, &folder, stem, ext)?;
    guard.rename(&from, &to).map_err(err)?;
    Ok(rel_string(&to))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    fn lib() -> (tempfile::TempDir, std::path::PathBuf, PathGuard) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Lib");
        fs::create_dir_all(&root).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("l", &root).unwrap();
        (tmp, root, guard)
    }

    fn b64(bytes: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    #[test]
    fn a_new_canvas_reads_as_nothing_and_saves_with_version_checks() {
        let (_t, root, guard) = lib();
        assert_eq!(read(&guard, "l").unwrap(), None);
        let WriteOutcome::Written { version, .. } = write(&guard, "l", "{}", None).unwrap() else {
            panic!("expected a write");
        };
        assert!(root.join("Canvas/Clipboard.canvas").is_file());
        assert_eq!(read(&guard, "l").unwrap().unwrap().version, version);
        // A save made from an old version is refused and hands back what is on disk.
        fs::write(root.join("Canvas/Clipboard.canvas"), "{\"nodes\":[]}").unwrap();
        let WriteOutcome::Conflict { current } = write(&guard, "l", "{}", Some(&version)).unwrap()
        else {
            panic!("expected a conflict");
        };
        assert_eq!(current.unwrap().text, "{\"nodes\":[]}");
        // A canvas deleted underneath the app is a conflict with nothing current.
        fs::remove_file(root.join("Canvas/Clipboard.canvas")).unwrap();
        assert!(matches!(
            write(&guard, "l", "{}", Some(&version)).unwrap(),
            WriteOutcome::Conflict { current: None }
        ));
    }

    #[test]
    fn images_are_stored_read_back_and_trashed() {
        let (_t, root, guard) = lib();
        let a = add_image(&guard, "l", "shot.png", &b64(PNG)).unwrap();
        assert_eq!(a.path, "Canvas/attachments/shot.png");
        assert_eq!(a.mime, "image/png");
        // The same name twice is numbered, not overwritten.
        let b = add_image(&guard, "l", "shot.png", &b64(PNG)).unwrap();
        assert_eq!(b.path, "Canvas/attachments/shot-2.png");
        let data = read_image(&guard, "l", &a.path).unwrap();
        assert_eq!(data.base64, b64(PNG));
        let trashed = remove_image(&guard, "l", &a.path).unwrap();
        assert_eq!(trashed, ".trash/Canvas/attachments/shot.png");
        assert!(!root.join(&a.path).exists());
        assert!(root.join(trashed).is_file());
        assert!(remove_image(&guard, "l", &a.path).is_err());
    }

    #[test]
    fn a_first_save_never_overwrites_a_canvas_made_elsewhere() {
        let (_t, root, guard) = lib();
        fs::create_dir_all(root.join("Canvas")).unwrap();
        fs::write(root.join("Canvas/Clipboard.canvas"), "{\"nodes\":[]}").unwrap();
        let WriteOutcome::Conflict { current } = write(&guard, "l", "{}", None).unwrap() else {
            panic!("expected a conflict");
        };
        assert_eq!(current.unwrap().text, "{\"nodes\":[]}");
        assert_eq!(
            fs::read_to_string(root.join("Canvas/Clipboard.canvas")).unwrap(),
            "{\"nodes\":[]}"
        );
    }

    #[test]
    fn stored_names_end_in_the_image_type() {
        let (_t, _r, guard) = lib();
        assert_eq!(
            add_image(&guard, "l", "photo", &b64(PNG)).unwrap().path,
            "Canvas/attachments/photo.png"
        );
        assert_eq!(
            add_image(&guard, "l", "scan.jpg", &b64(PNG)).unwrap().path,
            "Canvas/attachments/scan.png"
        );
        assert_eq!(
            add_image(&guard, "l", "Fine.PNG", &b64(PNG)).unwrap().path,
            "Canvas/attachments/Fine.PNG"
        );
    }

    #[test]
    fn a_huge_image_is_not_read_back() {
        let (_t, root, guard) = lib();
        fs::create_dir_all(root.join("Canvas/attachments")).unwrap();
        fs::write(
            root.join("Canvas/attachments/big.png"),
            vec![0u8; MAX_FILE_BYTES as usize + 1],
        )
        .unwrap();
        assert!(read_image(&guard, "l", "Canvas/attachments/big.png").is_err());
    }

    #[test]
    fn only_images_go_on_the_canvas() {
        let (_t, _r, guard) = lib();
        assert!(add_image(&guard, "l", "notes.txt", &b64(b"hello")).is_err());
        // A renamed file doesn't pass as an image.
        assert!(add_image(&guard, "l", "fake.png", &b64(b"hello")).is_err());
        assert!(add_image(&guard, "l", "x.png", "not base64!").is_err());
    }

    #[test]
    fn image_paths_stay_inside_the_attachments_folder() {
        let (_t, root, guard) = lib();
        fs::write(root.join("secret.png"), PNG).unwrap();
        for bad in [
            "secret.png",
            "Canvas/attachments/../../secret.png",
            "Canvas/attachments/sub/x.png",
            "Canvas/attachments/.hidden.png",
            "Canvas/attachments/",
            "Canvas/Clipboard.canvas",
        ] {
            assert!(read_image(&guard, "l", bad).is_err(), "{bad}");
            assert!(remove_image(&guard, "l", bad).is_err(), "{bad}");
        }
    }
}
