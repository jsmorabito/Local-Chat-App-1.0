//! The menu bar icon: it shows that Interfacer is running when its windows are closed (the
//! shortcuts and the floating windows keep working), and its menu opens the parts of the app and
//! quits it.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::AppHandle;

/// The hexagon from the app icon (the 16 px version in `docs/brand`), black on a clear
/// background. macOS draws it in the menu bar's own color.
const ICON: &[u8] = include_bytes!("../icons/tray.png");

/// The same hexagon in white. Linux panels show the picture as it is, so a dark desktop needs it.
#[cfg(target_os = "linux")]
const ICON_WHITE: &[u8] = include_bytes!("../icons/tray-white.png");

/// How long to wait after a menu choice before showing a window that hides when it loses focus.
const MENU_CLOSE: std::time::Duration = std::time::Duration::from_millis(150);

const OPEN: &str = "tray-open";
const LAUNCHER: &str = "tray-launcher";
const FLOATING: &str = "tray-floating";
const SETTINGS: &str = "tray-settings";
const QUIT: &str = "tray-quit";

/// What a menu item does. Kept apart from the menu so it can be tested.
#[derive(Debug, PartialEq, Eq)]
enum Action {
    OpenApp,
    Launcher,
    FloatingWindow,
    Settings,
    Quit,
}

fn action(id: &str) -> Option<Action> {
    match id {
        OPEN => Some(Action::OpenApp),
        LAUNCHER => Some(Action::Launcher),
        FLOATING => Some(Action::FloatingWindow),
        SETTINGS => Some(Action::Settings),
        QUIT => Some(Action::Quit),
        _ => None,
    }
}

fn run(app: &AppHandle, action: Action) {
    match action {
        Action::OpenApp => {
            let _ = crate::voice::show_main(app, None);
        }
        // These two hide when they lose focus. The menu is still closing and handing focus back
        // to the app you were in, so they wait a moment instead of being hidden by that.
        Action::Launcher => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(MENU_CLOSE).await;
                let _ = crate::launcher::show(&app);
            });
        }
        Action::FloatingWindow => {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(MENU_CLOSE).await;
                let _ = crate::voice::panel::show(&app, crate::voice::panel::Kind::Chat);
            });
        }
        Action::Settings => {
            let _ = crate::voice::show_main_at(app, "#/settings");
        }
        Action::Quit => app.exit(0),
    }
}

/// The tray icon's id, so it can be found again to remove it.
const ID: &str = "local-chat";

/// Shows or hides the icon to match the setting. Does nothing if it already matches.
pub fn sync(app: &AppHandle, show: bool) {
    match plan(app.tray_by_id(ID).is_some(), show) {
        Plan::Add => {
            // A failure only means there is no icon.
            let _ = create(app);
        }
        Plan::Remove => {
            let _ = app.remove_tray_by_id(ID);
        }
        Plan::Keep => {}
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Plan {
    Add,
    Remove,
    Keep,
}

/// What to do so the icon matches the setting. Kept apart so it can be tested.
fn plan(showing: bool, want: bool) -> Plan {
    match (showing, want) {
        (false, true) => Plan::Add,
        (true, false) => Plan::Remove,
        _ => Plan::Keep,
    }
}

/// Puts the icon in the menu bar. A failure only means there is no icon, so it is not fatal.
fn create(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, OPEN, "Open Interfacer", true, None::<&str>)?,
            &MenuItem::with_id(app, LAUNCHER, "Launcher", true, None::<&str>)?,
            &MenuItem::with_id(app, FLOATING, "Floating window", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, SETTINGS, "Settings…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, QUIT, "Quit Interfacer", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id(ID)
        .tooltip("Interfacer")
        .menu(&menu)
        .on_menu_event(|app, event| {
            if let Some(a) = action(event.id().as_ref()) {
                run(app, a);
            }
        });
    if let Ok(icon) = tauri::image::Image::from_bytes(picture()) {
        builder = builder.icon(icon).icon_as_template(true);
    } else if let Some(icon) = app.default_window_icon() {
        // The colored app icon, which must not be drawn as a one-color template.
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    #[cfg(target_os = "linux")]
    linux::follow_theme(app);
    Ok(())
}

/// The picture to show now.
fn picture() -> &'static [u8] {
    #[cfg(target_os = "linux")]
    return linux::picture(linux::color_scheme());
    #[cfg(not(target_os = "linux"))]
    ICON
}

/// Keeps the icon readable on Linux, where nothing recolors it for you.
#[cfg(target_os = "linux")]
mod linux {
    use super::{AppHandle, ICON, ICON_WHITE, ID};
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::OwnedValue;

    const NAMESPACE: &str = "org.freedesktop.appearance";
    const KEY: &str = "color-scheme";
    /// The desktop portal's value for "prefer dark".
    const DARK: u32 = 1;

    /// White on a dark desktop. Black when it is light or doesn't say.
    pub fn picture(scheme: Option<u32>) -> &'static [u8] {
        if scheme == Some(DARK) {
            ICON_WHITE
        } else {
            ICON
        }
    }

    fn portal(bus: &Connection) -> zbus::Result<Proxy<'static>> {
        Proxy::new(
            bus,
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Settings",
        )
    }

    /// The desktop's light or dark preference, if it has a portal to ask.
    pub fn color_scheme() -> Option<u32> {
        let bus = Connection::session().ok()?;
        let value: OwnedValue = portal(&bus).ok()?.call("ReadOne", &(NAMESPACE, KEY)).ok()?;
        u32::try_from(value).ok()
    }

    /// Changes the icon when the desktop switches between light and dark. Listens once, however
    /// often the icon is hidden and shown again.
    pub fn follow_theme(app: &AppHandle) {
        static STARTED: std::sync::Once = std::sync::Once::new();
        STARTED.call_once(|| {
            let app = app.clone();
            // Its own thread: waiting for signals blocks.
            std::thread::spawn(move || {
                let _ = listen(&app);
            });
        });
    }

    fn listen(app: &AppHandle) -> zbus::Result<()> {
        let bus = Connection::session()?;
        for signal in portal(&bus)?.receive_signal("SettingChanged")? {
            let (namespace, key, value): (String, String, OwnedValue) =
                signal.body().deserialize()?;
            if namespace != NAMESPACE || key != KEY {
                continue;
            }
            let icon = picture(u32::try_from(value).ok());
            if let (Some(tray), Ok(image)) =
                (app.tray_by_id(ID), tauri::image::Image::from_bytes(icon))
            {
                let _ = tray.set_icon(Some(image));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_menu_item_has_an_action_and_others_have_none() {
        assert_eq!(action(OPEN), Some(Action::OpenApp));
        assert_eq!(action(LAUNCHER), Some(Action::Launcher));
        assert_eq!(action(FLOATING), Some(Action::FloatingWindow));
        assert_eq!(action(SETTINGS), Some(Action::Settings));
        assert_eq!(action(QUIT), Some(Action::Quit));
        assert_eq!(action("something-else"), None);
    }

    #[test]
    fn the_icon_is_added_or_removed_only_when_it_differs_from_the_setting() {
        assert_eq!(plan(false, true), Plan::Add);
        assert_eq!(plan(true, false), Plan::Remove);
        assert_eq!(plan(true, true), Plan::Keep);
        assert_eq!(plan(false, false), Plan::Keep);
    }

    #[test]
    fn the_icon_is_a_small_png() {
        assert!(ICON.starts_with(b"\x89PNG"));
        assert!(tauri::image::Image::from_bytes(ICON).is_ok());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_dark_desktop_gets_the_white_icon() {
        assert_eq!(linux::picture(Some(1)), ICON_WHITE);
        assert_eq!(linux::picture(Some(2)), ICON);
        assert_eq!(linux::picture(Some(0)), ICON);
        assert_eq!(linux::picture(None), ICON);
        assert!(tauri::image::Image::from_bytes(ICON_WHITE).is_ok());
    }
}
