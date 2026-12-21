//! The environment programs this app starts should get. An AppImage sets its own library paths
//! (`LD_LIBRARY_PATH`, `GIO_MODULE_DIR`, `PYTHONHOME`, …) and puts its own folders first in `PATH`
//! and `XDG_DATA_DIRS`. A program the app starts inherits them, and a system program such as `gio`
//! then loads the AppImage's older libraries and stops (`undefined symbol: …`). So programs the
//! app starts for you (an app from the launcher, System Settings, Claude Code) get the
//! environment without what the AppImage added. Outside an AppImage nothing changes.
//!
//! The app's own environment is left alone: its web view looks for its helper programs and
//! libraries there.

use std::ffi::OsString;

/// Variables the AppImage sets to a single path inside itself.
const SINGLE: &[&str] = &[
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
    "GIO_MODULE_DIR",
    "GDK_PIXBUF_MODULE_FILE",
    "GTK_PATH",
    "GTK_EXE_PREFIX",
    "GTK_DATA_PREFIX",
    "GTK_IM_MODULE_FILE",
    "PYTHONHOME",
    "PYTHONDONTWRITEBYTECODE",
    "GST_PLUGIN_SYSTEM_PATH",
    "GST_PLUGIN_SYSTEM_PATH_1_0",
];

/// Variables that hold a list of folders, which the AppImage adds its own to.
const LISTS: &[&str] = &[
    "LD_LIBRARY_PATH",
    "PATH",
    "XDG_DATA_DIRS",
    "QT_PLUGIN_PATH",
    "PYTHONPATH",
    "PERLLIB",
];

/// What to change in the environment of a program: a variable's new value, or none to remove it.
/// Empty when `appdir` isn't set (not running from an AppImage).
fn edits(get: impl Fn(&str) -> Option<String>) -> Vec<(&'static str, Option<String>)> {
    let Some(appdir) = get("APPDIR").filter(|d| !d.is_empty()) else {
        return Vec::new();
    };
    let mut out: Vec<(&'static str, Option<String>)> = SINGLE
        .iter()
        .filter(|name| get(name).is_some())
        .map(|name| (*name, None))
        .collect();
    for name in LISTS {
        let Some(value) = get(name) else { continue };
        let kept: Vec<&str> = value
            .split(':')
            .filter(|dir| !dir.is_empty() && !dir.starts_with(appdir.as_str()))
            .collect();
        out.push((name, (!kept.is_empty()).then(|| kept.join(":"))));
    }
    out
}

fn current_edits() -> Vec<(&'static str, Option<String>)> {
    edits(|name| std::env::var(name).ok())
}

/// The value of an environment variable as programs this app starts should see it.
pub fn var(name: &str) -> Option<OsString> {
    match current_edits().into_iter().find(|(n, _)| *n == name) {
        Some((_, value)) => value.map(OsString::from),
        None => std::env::var_os(name),
    }
}

/// Gives `cmd` the environment without what the AppImage added.
pub fn apply(cmd: &mut std::process::Command) {
    for (name, value) in current_edits() {
        match value {
            Some(v) => cmd.env(name, v),
            None => cmd.env_remove(name),
        };
    }
}

/// The same for a command run with Tokio.
pub fn apply_tokio(cmd: &mut tokio::process::Command) {
    for (name, value) in current_edits() {
        match value {
            Some(v) => cmd.env(name, v),
            None => cmd.env_remove(name),
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |name| map.get(name).cloned()
    }

    #[test]
    fn outside_an_appimage_nothing_changes() {
        assert!(edits(env(&[
            ("PATH", "/usr/bin"),
            ("LD_LIBRARY_PATH", "/opt/lib")
        ]))
        .is_empty());
    }

    #[test]
    fn the_appimages_folders_and_variables_are_taken_out() {
        let e = edits(env(&[
            ("APPDIR", "/tmp/.mount_x"),
            (
                "LD_LIBRARY_PATH",
                "/tmp/.mount_x/usr/lib/:/tmp/.mount_x/lib/",
            ),
            (
                "PATH",
                "/tmp/.mount_x/usr/bin/:/home/me/.local/bin:/usr/bin",
            ),
            ("XDG_DATA_DIRS", "/tmp/.mount_x/usr/share/:/usr/share:"),
            ("GIO_MODULE_DIR", "/tmp/.mount_x/usr/lib/gio/modules"),
        ]));
        let get = |n: &str| e.iter().find(|(k, _)| *k == n).map(|(_, v)| v.clone());
        // All of it was the AppImage's, so the variable goes.
        assert_eq!(get("LD_LIBRARY_PATH"), Some(None));
        assert_eq!(get("GIO_MODULE_DIR"), Some(None));
        assert_eq!(get("APPDIR"), Some(None));
        // The user's own folders stay, in order.
        assert_eq!(
            get("PATH"),
            Some(Some("/home/me/.local/bin:/usr/bin".into()))
        );
        assert_eq!(get("XDG_DATA_DIRS"), Some(Some("/usr/share".into())));
        // A variable that isn't set isn't touched.
        assert_eq!(get("PYTHONPATH"), None);
    }
}
