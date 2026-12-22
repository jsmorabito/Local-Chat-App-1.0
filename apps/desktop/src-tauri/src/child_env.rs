//! The environment programs this app starts should get. An AppImage sets its own library paths
//! (`LD_LIBRARY_PATH`, `GIO_MODULE_DIR`, `PYTHONHOME`, …) and puts its own folders first in `PATH`
//! and `XDG_DATA_DIRS`. A program the app starts inherits them, and a system program such as `gio`
//! then loads the AppImage's older libraries and stops (`undefined symbol: …`). So programs the
//! app starts for you (an app from the launcher, System Settings, Claude Code) get the
//! environment without what the AppImage added. Outside an AppImage nothing changes.
//!
//! The app's own environment is left alone, because its web view looks for its helper programs
//! and libraries there. The one exception is just before it restarts itself after an update
//! (`clean_own`): the new copy mounts itself and sets all this again, and starting it with the old
//! copy's values left both mounts' folders in its environment.

use std::ffi::OsString;

/// Whether `dir` is a folder of an AppImage: inside `appdir`, or inside any AppImage mount (a
/// folder named `.mount_…`, which an old copy of the app left behind in the environment when it
/// restarted itself).
fn is_appimage_dir(dir: &str, appdir: &str) -> bool {
    dir.starts_with(appdir) || dir.split('/').any(|part| part.starts_with(".mount_"))
}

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
            .filter(|dir| !dir.is_empty() && !is_appimage_dir(dir, &appdir))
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

/// Takes the AppImage's variables out of this app's own environment. Only for the moment before
/// it restarts itself, when nothing else is running that needs them.
pub fn clean_own() {
    for (name, value) in current_edits() {
        // SAFETY: called from the update command just before `restart`, which replaces this
        // process; nothing else is reading the environment meanwhile.
        unsafe {
            match value {
                Some(v) => std::env::set_var(name, v),
                None => std::env::remove_var(name),
            }
        }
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

    #[test]
    fn folders_of_an_older_copys_mount_go_too() {
        // After an update the new copy's environment holds the old copy's mount as well.
        let e = edits(env(&[
            ("APPDIR", "/tmp/.mount_new"),
            (
                "PATH",
                "/tmp/.mount_new/usr/bin:/tmp/.mount_old/usr/bin:/usr/bin",
            ),
            (
                "LD_LIBRARY_PATH",
                "/tmp/.mount_new/usr/lib:/tmp/.mount_old/usr/lib",
            ),
        ]));
        let get = |n: &str| e.iter().find(|(k, _)| *k == n).map(|(_, v)| v.clone());
        assert_eq!(get("PATH"), Some(Some("/usr/bin".into())));
        assert_eq!(get("LD_LIBRARY_PATH"), Some(None));
        // Only mounts: a folder that merely has "mount" in its name stays.
        assert!(!is_appimage_dir("/mnt/mount_point/bin", "/tmp/.mount_x"));
        assert!(is_appimage_dir(
            "/run/user/1000/.mount_abc/usr/lib",
            "/tmp/.mount_x"
        ));
    }
}
