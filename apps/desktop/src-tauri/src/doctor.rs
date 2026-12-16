//! The parts of "Check setup" (docs/decisions.md) that need the file system or the operating
//! system. The rest of the checks are made in the webview from data it already has. Everything
//! here only looks: it creates, changes and removes nothing, and sends nothing anywhere.

use serde::Serialize;
use std::fs;
use std::path::Path;

/// What can be read about one library's folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryProbe {
    pub id: String,
    pub exists: bool,
    pub is_dir: bool,
    pub readable: bool,
    /// The folder's permissions allow writing. Nothing is written to find out.
    pub writable: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub app_version: String,
    /// "macOS 15.2", or the operating system's name where that isn't known.
    pub os: String,
    pub libraries: Vec<LibraryProbe>,
    /// The size of the usage log, 0 when there is none.
    pub usage_log_bytes: u64,
}

pub fn probe_library(id: &str, path: &Path) -> LibraryProbe {
    let meta = fs::metadata(path);
    let exists = meta.is_ok();
    let is_dir = meta.as_ref().is_ok_and(|m| m.is_dir());
    LibraryProbe {
        id: id.to_string(),
        exists,
        is_dir,
        readable: is_dir && fs::read_dir(path).is_ok(),
        writable: meta.is_ok() && can_write(path),
    }
}

/// Whether this process may write in `path`, as the system answers it (owner, group, ACLs),
/// without creating anything.
#[cfg(unix)]
fn can_write(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(c) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    // SAFETY: `c` is a valid NUL-terminated path that outlives the call.
    unsafe { libc::access(c.as_ptr(), libc::W_OK) == 0 }
}

#[cfg(not(unix))]
fn can_write(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|m| !m.permissions().readonly())
}

/// The operating system's name and version, for a bug report.
pub fn os_name() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("sw_vers")
            .arg("-productVersion")
            .output()
        {
            let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !v.is_empty() && v.len() < 20 {
                return format!("macOS {v}");
            }
        }
        "macOS".to_string()
    }
    #[cfg(not(target_os = "macos"))]
    {
        std::env::consts::OS.to_string()
    }
}

pub fn usage_log_bytes(config_dir: &Path) -> u64 {
    fs::metadata(config_dir.join("usage.jsonl"))
        .map(|m| m.len())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_is_looked_at_without_being_changed() {
        let tmp = tempfile::tempdir().unwrap();
        let p = probe_library("a", tmp.path());
        assert!(p.exists && p.is_dir && p.readable && p.writable);
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_missing_folder_or_a_file_is_not_a_library() {
        let tmp = tempfile::tempdir().unwrap();
        let missing = probe_library("a", &tmp.path().join("nope"));
        assert!(!missing.exists && !missing.readable && !missing.writable);
        let file = tmp.path().join("f.txt");
        fs::write(&file, "x").unwrap();
        let p = probe_library("b", &file);
        assert!(p.exists && !p.is_dir && !p.readable);
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_folder_is_reported() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("ro");
        fs::create_dir(&dir).unwrap();
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
        let p = probe_library("a", &dir);
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(p.readable && !p.writable);
    }

    #[test]
    fn the_usage_log_size_is_zero_without_a_log() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(usage_log_bytes(tmp.path()), 0);
        fs::write(tmp.path().join("usage.jsonl"), "12345").unwrap();
        assert_eq!(usage_log_bytes(tmp.path()), 5);
    }
}
