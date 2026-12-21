//! System actions for the launcher (Linux): shut down, restart, log out, lock, sleep, and the
//! pages of the desktop's settings app (wallpaper, sound, network, …). They are found by typing,
//! like apps. The list is fixed here: the window sends back only an id, and only an id in the list
//! runs, so it can't ask for an arbitrary program. Every command is started with its own
//! arguments, never through a shell.

use std::path::PathBuf;
use std::process::{Command, Stdio};

/// What the launcher shows for one action.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct SystemAction {
    pub id: &'static str,
    pub name: &'static str,
    /// The Lucide icon to draw.
    pub icon: &'static str,
    /// Whether the launcher should ask for a second Enter first (it ends your session).
    pub confirm: bool,
}

/// How an action is run: the first command whose program is installed.
enum Run {
    /// Commands to try in order, each a program and its arguments.
    Try(&'static [(&'static str, &'static [&'static str])]),
    /// A page of KDE's System Settings (`systemsettings <module>`), if the module is installed.
    Settings(&'static str),
}

struct Def {
    id: &'static str,
    name: &'static str,
    /// Other words that should find it.
    words: &'static str,
    icon: &'static str,
    confirm: bool,
    run: Run,
}

const fn power(
    id: &'static str,
    name: &'static str,
    words: &'static str,
    icon: &'static str,
    run: Run,
) -> Def {
    Def {
        id,
        name,
        words,
        icon,
        confirm: true,
        run,
    }
}

/// A quick action that runs a command and asks first only if `confirm`.
const fn quick(
    id: &'static str,
    name: &'static str,
    words: &'static str,
    icon: &'static str,
    confirm: bool,
    commands: &'static [(&'static str, &'static [&'static str])],
) -> Def {
    Def {
        id,
        name,
        words,
        icon,
        confirm,
        run: Run::Try(commands),
    }
}

const fn page(
    id: &'static str,
    name: &'static str,
    words: &'static str,
    icon: &'static str,
    module: &'static str,
) -> Def {
    Def {
        id,
        name,
        words,
        icon,
        confirm: false,
        run: Run::Settings(module),
    }
}

const DEFS: &[Def] = &[
    power(
        "shutdown",
        "Shut down",
        "power off poweroff turn off",
        "power",
        Run::Try(&[("systemctl", &["poweroff"])]),
    ),
    power(
        "reboot",
        "Restart",
        "reboot",
        "rotate-cw",
        Run::Try(&[("systemctl", &["reboot"])]),
    ),
    power(
        "logout",
        "Log out",
        "sign out logoff",
        "log-out",
        Run::Try(&[
            ("qdbus6", &["org.kde.Shutdown", "/Shutdown", "logout"]),
            ("qdbus", &["org.kde.Shutdown", "/Shutdown", "logout"]),
            ("gnome-session-quit", &["--logout", "--no-prompt"]),
        ]),
    ),
    Def {
        id: "lock",
        name: "Lock screen",
        words: "lock session",
        icon: "lock",
        confirm: false,
        run: Run::Try(&[("loginctl", &["lock-session"])]),
    },
    Def {
        id: "sleep",
        name: "Sleep",
        words: "suspend",
        icon: "moon",
        confirm: false,
        run: Run::Try(&[("systemctl", &["suspend"])]),
    },
    quick(
        "wifi-on",
        "Turn Wi-Fi on",
        "wireless network enable",
        "globe",
        false,
        &[("nmcli", &["radio", "wifi", "on"])],
    ),
    quick(
        "wifi-off",
        "Turn Wi-Fi off",
        "wireless network disable",
        "globe",
        false,
        &[("nmcli", &["radio", "wifi", "off"])],
    ),
    quick(
        "bluetooth-on",
        "Turn Bluetooth on",
        "enable",
        "settings",
        false,
        &[("rfkill", &["unblock", "bluetooth"])],
    ),
    quick(
        "bluetooth-off",
        "Turn Bluetooth off",
        "disable",
        "settings",
        false,
        &[("rfkill", &["block", "bluetooth"])],
    ),
    quick(
        "mute",
        "Mute or unmute sound",
        "volume audio toggle silence",
        "volume-x",
        false,
        &[("wpctl", &["set-mute", "@DEFAULT_AUDIO_SINK@", "toggle"])],
    ),
    quick(
        "dark-mode",
        "Dark mode",
        "dark theme night appearance",
        "moon",
        false,
        &[("plasma-apply-colorscheme", &["BreezeDark"])],
    ),
    quick(
        "light-mode",
        "Light mode",
        "light theme day appearance",
        "sun",
        false,
        &[("plasma-apply-colorscheme", &["BreezeLight"])],
    ),
    quick(
        "screenshot",
        "Take a screenshot",
        "capture screen region snip",
        "image",
        false,
        &[("spectacle", &["--background", "--region"])],
    ),
    quick(
        "empty-trash",
        "Empty trash",
        "bin delete recycle",
        "trash-2",
        true,
        &[("gio", &["trash", "--empty"])],
    ),
    page("settings", "System Settings", "preferences", "settings", ""),
    page(
        "wallpaper",
        "Change wallpaper",
        "background desktop picture",
        "image",
        "kcm_wallpaper",
    ),
    page(
        "display",
        "Display settings",
        "screen monitor resolution scale",
        "settings",
        "kcm_kscreen",
    ),
    page(
        "night-light",
        "Night Light",
        "night color blue light",
        "moon",
        "kcm_nighttime",
    ),
    page(
        "sound",
        "Sound settings",
        "audio volume speakers microphone",
        "settings",
        "kcm_pulseaudio",
    ),
    page(
        "network",
        "Network settings",
        "wifi wi-fi internet ethernet",
        "globe",
        "kcm_networkmanagement",
    ),
    page(
        "bluetooth",
        "Bluetooth settings",
        "devices",
        "settings",
        "kcm_bluetooth",
    ),
    page(
        "power-settings",
        "Power settings",
        "battery energy saving",
        "settings",
        "kcm_powerdevilprofilesconfig",
    ),
    page(
        "keyboard",
        "Keyboard settings",
        "layout typing",
        "settings",
        "kcm_keyboard",
    ),
    page(
        "shortcuts",
        "Keyboard shortcuts",
        "hotkeys keys",
        "settings",
        "kcm_keys",
    ),
    page(
        "mouse",
        "Mouse settings",
        "pointer cursor speed",
        "settings",
        "kcm_mouse",
    ),
    page(
        "touchpad",
        "Touchpad settings",
        "trackpad scrolling",
        "settings",
        "kcm_touchpad",
    ),
    page(
        "notifications",
        "Notification settings",
        "alerts do not disturb",
        "settings",
        "kcm_notifications",
    ),
    page(
        "theme",
        "Global theme",
        "look and feel appearance",
        "palette",
        "kcm_lookandfeel",
    ),
    page(
        "colors",
        "Colors",
        "dark mode light mode accent",
        "palette",
        "kcm_colors",
    ),
    page("fonts", "Fonts", "text typeface", "settings", "kcm_fonts"),
    page("icons", "Icon theme", "icons", "palette", "kcm_icons"),
    page(
        "cursor",
        "Cursor theme",
        "mouse pointer",
        "settings",
        "kcm_cursortheme",
    ),
    page(
        "window-effects",
        "Desktop effects",
        "animations compositor",
        "sliders-horizontal",
        "kcm_kwin_effects",
    ),
    page(
        "default-apps",
        "Default applications",
        "default browser file manager",
        "settings",
        "kcm_componentchooser",
    ),
    page(
        "autostart",
        "Autostart",
        "startup login apps",
        "settings",
        "kcm_autostart",
    ),
    page(
        "screen-locking",
        "Screen locking",
        "lock timeout",
        "lock",
        "kcm_screenlocker",
    ),
    page(
        "date-time",
        "Date and time",
        "clock timezone",
        "clock",
        "kcm_clock",
    ),
    page(
        "region",
        "Region and language",
        "locale format",
        "globe",
        "kcm_regionandlang",
    ),
    page("users", "Users", "accounts password", "users", "kcm_users"),
];

/// The folders desktop entries are read from.
fn application_dirs() -> Vec<PathBuf> {
    let home = std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")));
    let system = std::env::var("XDG_DATA_DIRS")
        .ok()
        .filter(|d| !d.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    home.into_iter()
        .chain(system.split(':').map(PathBuf::from))
        .map(|d| d.join("applications"))
        .collect()
}

/// Whether `program` is on the PATH.
fn has_program(program: &str) -> bool {
    crate::child_env::var("PATH")
        .is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()))
}

/// Whether this desktop can run the action.
fn available(def: &Def) -> bool {
    match &def.run {
        Run::Try(commands) => commands.iter().any(|(program, _)| has_program(program)),
        Run::Settings(module) => {
            has_program("systemsettings")
                && (module.is_empty()
                    || application_dirs()
                        .iter()
                        .any(|d| d.join(format!("{module}.desktop")).is_file()))
        }
    }
}

/// The actions that match `query`, best first. A blank query matches nothing.
pub fn search(query: &str) -> Vec<SystemAction> {
    if !cfg!(target_os = "linux") {
        return Vec::new();
    }
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<(u32, &Def)> = DEFS
        .iter()
        .filter_map(|def| {
            let name = def.name.to_lowercase();
            // A match on the name beats one on its other words.
            let by_name = crate::apps::score(&name, &query);
            let by_word = def
                .words
                .split_whitespace()
                .chain(std::iter::once(def.words))
                .filter_map(|w| crate::apps::score(w, &query))
                .min()
                .map(|s| s + 10);
            by_name.into_iter().chain(by_word).min().map(|s| (s, def))
        })
        .filter(|(_, def)| available(def))
        .collect();
    // Prefix and word matches only: the loose "letters in order" match would offer a shutdown
    // for almost anything typed.
    hits.retain(|(s, _)| *s <= 4 || (10..=14).contains(s));
    hits.sort_by_key(|(s, def)| (*s, def.name.len()));
    hits.into_iter()
        .take(4)
        .map(|(_, d)| SystemAction {
            id: d.id,
            name: d.name,
            icon: d.icon,
            confirm: d.confirm,
        })
        .collect()
}

/// Runs the action named `id`, if it is in the list and this desktop can run it.
pub fn run(id: &str) -> Result<(), String> {
    let def = DEFS
        .iter()
        .find(|d| d.id == id)
        .ok_or("That isn't a system action")?;
    if !available(def) {
        return Err(format!("{} isn't available on this desktop", def.name));
    }
    match &def.run {
        Run::Try(commands) => {
            let (program, args) = commands
                .iter()
                .find(|(program, _)| has_program(program))
                .ok_or("No program to do that was found")?;
            let mut command = Command::new(program);
            // Without the AppImage's library paths, which would make a system program fail.
            crate::child_env::apply(&mut command);
            let status = command
                .args(*args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map_err(|e| format!("Couldn't run {program}: {e}"))?;
            if status.success() {
                Ok(())
            } else {
                Err(format!("{} didn't work", def.name))
            }
        }
        Run::Settings(module) => {
            let mut command = Command::new("systemsettings");
            crate::child_env::apply(&mut command);
            if !module.is_empty() {
                command.arg(module);
            }
            // It stays open after this returns, so it is started, not waited for.
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map(|_| ())
                .map_err(|e| format!("Couldn't open System Settings: {e}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_unique() {
        let mut ids: Vec<_> = DEFS.iter().map(|d| d.id).collect();
        ids.sort_unstable();
        let before = ids.len();
        ids.dedup();
        assert_eq!(before, ids.len());
    }

    #[test]
    fn only_actions_that_cannot_be_undone_ask_first() {
        for def in DEFS {
            // Anything that ends the session or deletes files asks first.
            let ends = matches!(def.id, "shutdown" | "reboot" | "logout" | "empty-trash");
            assert_eq!(def.confirm, ends, "{}", def.id);
        }
    }

    #[test]
    fn blank_and_unknown_ids_do_nothing() {
        assert!(search("  ").is_empty());
        assert!(run("rm -rf").is_err());
    }
}
