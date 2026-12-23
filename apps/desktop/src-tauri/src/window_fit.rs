//! The main window: kept within the screen it is on, and on Linux, if you ask for it, without
//! the desktop's title bar (the page then draws the window buttons in its own top row).

#[cfg(any(target_os = "linux", test))]
use std::path::Path;

use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, LogicalSize, Manager, Monitor, Window};

/// Room left for panels and docks when the window first opens. Wayland reports the whole screen
/// as the work area, so their height can't be asked for.
#[cfg(target_os = "linux")]
const PANEL_ROOM: f64 = 120.0;
#[cfg(not(target_os = "linux"))]
const PANEL_ROOM: f64 = 0.0;

/// The size from tauri.conf.json's `minWidth` and `minHeight`.
const MIN: (f64, f64) = (640.0, 480.0);

/// Whether the merged title bar was on when the app started (a change applies on the next one).
pub struct TitleBar(pub bool);

/// A monitor's usable size in logical pixels.
fn area(monitor: &Monitor) -> (f64, f64) {
    let size = monitor
        .work_area()
        .size
        .to_logical::<f64>(monitor.scale_factor());
    (size.width, size.height)
}

/// `size` cut down to fit in `area`, less `room` at the bottom.
fn fitted(size: (f64, f64), area: (f64, f64), room: f64) -> (f64, f64) {
    (size.0.min(area.0), size.1.min((area.1 - room).max(1.0)))
}

/// The screen to assume when a window can't say which one it is on.
fn smallest(monitors: Vec<Monitor>) -> Option<Monitor> {
    monitors
        .into_iter()
        .min_by(|a, b| area(a).1.total_cmp(&area(b).1))
}

/// Cuts a window's settings down to the screen, before it is made.
fn fit_config(config: &mut WindowConfig, screen: (f64, f64)) {
    let min = fitted(MIN, screen, PANEL_ROOM);
    (config.min_width, config.min_height) = (Some(min.0), Some(min.1));
    (config.width, config.height) = fitted((config.width, config.height), screen, PANEL_ROOM);
}

/// The same for a main window that is being made again after it was closed.
pub fn fit_new(app: &AppHandle, config: &mut WindowConfig) {
    if let Some(monitor) = smallest(app.available_monitors().unwrap_or_default()) {
        fit_config(config, area(&monitor));
    }
}

/// Shrinks the main window if it is bigger than its screen. With `opening`, room is also left for
/// panels, and a screen that can't be told (a hidden Wayland window) counts as the smallest one.
/// Later calls leave a window you sized yourself alone unless it no longer fits at all.
pub fn fit(window: &Window, opening: bool) {
    if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let mut monitor = window.current_monitor().ok().flatten();
    if monitor.is_none() && opening {
        monitor = smallest(window.available_monitors().unwrap_or_default());
    }
    let Some(monitor) = monitor else { return };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let size = size.to_logical::<f64>(scale);
    let size = (size.width, size.height);
    let screen = area(&monitor);
    let room = if opening { PANEL_ROOM } else { 0.0 };
    // The smallest size you can drag to must fit too, or the resize below would be refused.
    let min = fitted(MIN, screen, PANEL_ROOM);
    let _ = window.set_min_size(Some(LogicalSize::new(min.0, min.1)));
    let to = fitted(size, screen, room);
    if to != size {
        let _ = window.set_size(LogicalSize::new(to.0, to.1));
    }
}

/// Takes the desktop's title bar off the main window if you asked for that. This has to happen
/// before the window is made: GTK on Wayland ignores it afterwards.
#[cfg(target_os = "linux")]
pub fn prepare<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    // Where Tauri's `app_config_dir` is, which can't be asked for without a running app.
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| Path::new(&h).join(".config")));
    let Some(dir) = base.map(|b| b.join(&context.config().identifier)) else {
        return;
    };
    if wanted(&dir) {
        if let Some(main) = context.config_mut().app.windows.first_mut() {
            main.decorations = false;
        }
    }
}

/// The saved setting. Only reads: a damaged file is left for the app's own start to deal with.
#[cfg(any(target_os = "linux", test))]
fn wanted(config_dir: &Path) -> bool {
    std::fs::read_to_string(config_dir.join("settings.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|v| v.get("mergeTitleBar")?.as_bool())
        .unwrap_or(false)
}

/// Sets up the main window once the app has started.
pub fn open(app: &AppHandle) {
    let merged = cfg!(target_os = "linux")
        && app
            .config()
            .app
            .windows
            .first()
            .is_some_and(|w| !w.decorations);
    app.manage(TitleBar(merged));
    if let Some(main) = app.get_window("main") {
        fit(&main, true);
    }
}

#[tauri::command]
pub fn title_bar_merged(state: tauri::State<'_, TitleBar>) -> bool {
    state.0
}

/// The window buttons the page draws in place of the desktop's.
#[tauri::command]
pub fn window_control(window: Window, action: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Only the main window has these buttons.".into());
    }
    match action.as_str() {
        "close" => window.close(),
        "minimize" => window.minimize(),
        "toggle-maximize" => match window.is_maximized() {
            Ok(true) => window.unmaximize(),
            _ => window.maximize(),
        },
        _ => return Err("Unknown window action.".into()),
    }
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_title_bar_is_merged_only_when_saved_that_way() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!wanted(dir.path()));
        let file = dir.path().join("settings.json");
        for (text, expected) in [
            ("not json", false),
            ("{}", false),
            (r#"{"mergeTitleBar":false}"#, false),
            (r#"{"mergeTitleBar":true}"#, true),
        ] {
            std::fs::write(&file, text).unwrap();
            assert_eq!(wanted(dir.path()), expected, "{text}");
        }
    }

    #[test]
    fn a_new_windows_settings_are_cut_down_before_it_is_made() {
        let mut config = WindowConfig {
            width: 1100.0,
            height: 760.0,
            ..Default::default()
        };
        // Shorter than the minimum height, whether or not room is left for panels.
        fit_config(&mut config, (600.0, 400.0));
        assert_eq!(config.width, 600.0);
        assert_eq!(config.height, 400.0 - PANEL_ROOM);
        assert_eq!(config.min_width, Some(600.0));
        assert_eq!(config.min_height, Some(400.0 - PANEL_ROOM));
    }

    #[test]
    fn a_window_is_cut_down_to_its_screen() {
        assert_eq!(
            fitted((1100.0, 760.0), (1366.0, 768.0), 120.0),
            (1100.0, 648.0)
        );
        assert_eq!(fitted((1100.0, 760.0), (800.0, 600.0), 0.0), (800.0, 600.0));
        assert_eq!(
            fitted((1100.0, 760.0), (1920.0, 1080.0), 120.0),
            (1100.0, 760.0)
        );
    }
}
