//! The two floating windows, both small macOS windows that sit above everything, on every Space
//! and over full-screen apps, and are created once at startup (hidden) so they appear instantly:
//!
//! - **Chat**: the floating chat, for browsing and continuing chats. Shown and hidden with a
//!   shortcut, remembers where you put it, and goes away when you click elsewhere.
//! - **Action**: the quick action window the talk key opens. Shows one request, its reply and any
//!   approval, then goes away. It stays until you end it, so a pending approval isn't lost.

use crate::AppState;
use std::path::PathBuf;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

/// The floating chat window's label.
pub const LABEL: &str = "quick";
/// The quick action window's label.
pub const ACTION_LABEL: &str = "action";
/// Space kept free around the windows, in logical pixels.
const EDGE_GAP: f64 = 20.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Chat,
    Action,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Kind::Chat => LABEL,
            Kind::Action => ACTION_LABEL,
        }
    }
    pub fn from_label(label: &str) -> Option<Kind> {
        match label {
            LABEL => Some(Kind::Chat),
            ACTION_LABEL => Some(Kind::Action),
            _ => None,
        }
    }
    fn url(self) -> &'static str {
        match self {
            Kind::Chat => "index.html#/quick",
            Kind::Action => "index.html#/action",
        }
    }
    fn title(self) -> &'static str {
        match self {
            Kind::Chat => "Chat",
            Kind::Action => "Quick action",
        }
    }
    fn width(self) -> f64 {
        match self {
            Kind::Chat => 400.0,
            Kind::Action => 400.0,
        }
    }
    fn start_height(self) -> f64 {
        132.0
    }
}

/// Creates the (hidden) window.
pub fn create(app: &AppHandle, kind: Kind) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(kind.label()) {
        return Ok(existing);
    }
    // A real macOS window with the traffic lights, like Raycast's notes window: the title bar
    // sits over the page (the page draws its own bar), and only Close is active.
    let builder = WebviewWindowBuilder::new(app, kind.label(), WebviewUrl::App(kind.url().into()))
        .title(kind.title())
        .inner_size(kind.width(), kind.start_height())
        .decorations(true)
        .minimizable(false)
        .transparent(true)
        .shadow(true)
        .resizable(false)
        .maximizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false);
    // macOS only: the title bar sits over the page, with the traffic lights in their own spot.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 22.0));
    // Frosted glass behind the page, as macOS popovers have.
    let builder = if cfg!(target_os = "macos") {
        builder.effects(EffectsBuilder::new().effect(Effect::Popover).build())
    } else {
        builder
    };
    let window = builder
        .build()
        .map_err(|e| format!("Couldn't create the {} window: {e}", kind.title()))?;
    raise_above_everything(&window);
    show_lights(app, kind.label(), false);
    Ok(window)
}

/// Shows the window's traffic lights only while it has focus, as Raycast's notes window does
/// (otherwise they sit there greyed out).
#[cfg(target_os = "macos")]
pub fn show_lights(app: &AppHandle, label: &str, visible: bool) {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let Some(window) = app.get_webview_window(label) else {
        return;
    };
    let Ok(ptr) = window.ns_window() else { return };
    let ptr = ptr as usize;
    let _ = window.run_on_main_thread(move || {
        // SAFETY: Tauri hands out the window's own NSWindow, used here on the main thread.
        let ns = unsafe { &*(ptr as *const NSWindow) };
        for which in [
            NSWindowButton::CloseButton,
            NSWindowButton::MiniaturizeButton,
            NSWindowButton::ZoomButton,
        ] {
            if let Some(button) = ns.standardWindowButton(which) {
                button.setHidden(!visible);
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn show_lights(_app: &AppHandle, _label: &str, _visible: bool) {}

/// Window level and Space behaviour that "always on top" alone doesn't give: above full-screen
/// apps, on every Space, and not part of window cycling.
#[cfg(target_os = "macos")]
fn raise_above_everything(window: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
    let Ok(ptr) = window.ns_window() else { return };
    let ptr = ptr as usize;
    let _ = window.run_on_main_thread(move || {
        // SAFETY: Tauri hands out the window's own NSWindow, and this runs on the main thread,
        // where AppKit calls belong. The window outlives the closure's use of it.
        let ns = unsafe { &*(ptr as *const NSWindow) };
        // NSStatusWindowLevel: above ordinary floating windows and the Dock.
        ns.setLevel(25);
        ns.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
    });
}

#[cfg(not(target_os = "macos"))]
fn raise_above_everything(_window: &WebviewWindow) {}

/// Where the user last dragged the panel (physical pixels), kept across launches.
fn position_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("quick-panel.json"))
}

/// The saved position, if it is still on a connected screen (a monitor may have been unplugged).
pub fn load_position(app: &AppHandle) -> Option<(i32, i32)> {
    let text = std::fs::read_to_string(position_file(app)?).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let spot = (
        i32::try_from(v.get("x")?.as_i64()?).ok()?,
        i32::try_from(v.get("y")?.as_i64()?).ok()?,
    );
    let window = app.get_webview_window(LABEL)?;
    let on_screen = window.available_monitors().ok()?.iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        // At least the title bar's worth of the panel must be inside this screen.
        spot.0 + 200 > p.x
            && spot.0 + 100 < p.x + s.width as i32
            && spot.1 >= p.y - 10
            && spot.1 + 40 < p.y + s.height as i32
    });
    on_screen.then_some(spot)
}

fn save_position(app: &AppHandle, spot: (i32, i32)) {
    if let Some(file) = position_file(app) {
        let _ = std::fs::write(
            file,
            serde_json::json!({ "x": spot.0, "y": spot.1 }).to_string(),
        );
    }
}

/// The user moved the panel (the window's move event). Moves the app itself made don't count.
pub fn on_moved(app: &AppHandle, x: i32, y: i32) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let ours = state
        .voice
        .placed
        .lock()
        .is_ok_and(|placed| is_ours(&placed, (x, y)));
    if ours {
        return;
    }
    // Only a visible panel is moved by the user; the position is written to disk when it hides.
    let visible = app
        .get_webview_window(LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    if !visible {
        return;
    }
    let guard = state.voice.moved.lock();
    if let Ok(mut moved) = guard {
        *moved = Some((x, y));
    }
}

/// Forgets where the user put the floating chat, so it goes back to the lower right. (The quick
/// action window always opens in the lower right.)
pub fn reset_position(app: &AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut moved) = state.voice.moved.lock() {
            *moved = None;
        }
    }
    if let Some(file) = position_file(app) {
        let _ = std::fs::remove_file(file);
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        place(&window, app, Kind::Chat);
    }
}

/// Puts the window where the user left it, or else the lower right of the screen the
/// pointer is on.
fn place(window: &WebviewWindow, app: &AppHandle, kind: Kind) {
    let state = app.try_state::<AppState>();
    let remembered = state
        .as_ref()
        .filter(|_| kind == Kind::Chat)
        .and_then(|s| s.voice.moved.lock().ok().and_then(|m| *m));
    if let Some((x, y)) = remembered {
        set_spot(window, app, kind, x, y);
        return;
    }
    let monitor = window
        .cursor_position()
        .ok()
        .and_then(|p| window.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let scale = monitor.scale_factor();
    let height = window
        .outer_size()
        .map_or(kind.start_height() * scale, |s| f64::from(s.height));
    let (x, y) = bottom_right_spot(&monitor, kind, height);
    set_spot(window, app, kind, x, y);
}

/// The default spot for both windows: the lower right of the screen's usable area (clear of the
/// Dock and menu bar). `height` is in physical pixels.
fn bottom_right_spot(monitor: &tauri::Monitor, kind: Kind, height: f64) -> (i32, i32) {
    const MARGIN: f64 = 20.0;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    lower_right_origin(
        (
            area.position.x,
            area.position.y,
            area.size.width,
            area.size.height,
        ),
        kind.width() * scale,
        height,
        MARGIN * scale,
    )
}

/// The top-left corner that puts a window of `width` by `height` in the lower right of `area`
/// (x, y, width, height), `margin` in from its edges. All physical pixels; `area` may sit at a
/// negative origin on a secondary screen.
fn lower_right_origin(
    area: (i32, i32, u32, u32),
    width: f64,
    height: f64,
    margin: f64,
) -> (i32, i32) {
    let right = f64::from(area.0) + f64::from(area.2);
    let bottom = f64::from(area.1) + f64::from(area.3);
    (
        (right - width - margin).round() as i32,
        (bottom - height - margin).round() as i32,
    )
}

/// How many of the app's own recent moves to remember.
const PLACED_HISTORY: usize = 16;

/// Whether a move to `at` is one the app made (within a couple of pixels of a recent spot).
fn is_ours(placed: &[(i32, i32)], at: (i32, i32)) -> bool {
    placed
        .iter()
        .any(|&(px, py)| (px - at.0).abs() <= 2 && (py - at.1).abs() <= 2)
}

/// Remembers a spot the app moved the window to, forgetting the oldest past the limit.
fn note_placed(placed: &mut Vec<(i32, i32)>, spot: (i32, i32)) {
    placed.push(spot);
    if placed.len() > PLACED_HISTORY {
        placed.remove(0);
    }
}

/// Moves the window and notes that this move was ours, not the user's.
fn set_spot(window: &WebviewWindow, app: &AppHandle, kind: Kind, x: i32, y: i32) {
    // Only the floating chat's position is tracked and remembered.
    if kind == Kind::Chat {
        if let Some(state) = app.try_state::<AppState>() {
            if let Ok(mut placed) = state.voice.placed.lock() {
                note_placed(&mut placed, (x, y));
            }
        }
    }
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

pub fn show(app: &AppHandle, kind: Kind) -> Result<(), String> {
    let window = create(app, kind)?;
    if !window.is_visible().unwrap_or(false) {
        place(&window, app, kind);
    }
    raise_above_everything(&window);
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn hide(app: &AppHandle, kind: Kind) {
    // Keep where the user left the floating chat for next time.
    if kind == Kind::Chat {
        let spot = app
            .try_state::<AppState>()
            .and_then(|s| s.voice.moved.lock().ok().and_then(|m| *m));
        if let Some(spot) = spot {
            save_position(app, spot);
        }
    }
    if let Some(window) = app.get_webview_window(kind.label()) {
        let _ = window.hide();
    }
}

pub fn toggle(app: &AppHandle, kind: Kind) -> Result<(), String> {
    match app.get_webview_window(kind.label()) {
        Some(w) if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) => {
            hide(app, kind);
            Ok(())
        }
        _ => show(app, kind),
    }
}

/// Resizes the window's height to fit its content (the width stays fixed).
pub fn set_height(app: &AppHandle, kind: Kind, height: f64) {
    if let Some(window) = app.get_webview_window(kind.label()) {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten());
        // As tall as the screen's usable area allows (the page scrolls past that), so a long
        // approval prompt isn't cut off.
        let most = monitor.as_ref().map_or(640.0, |m| {
            (f64::from(m.work_area().size.height) / m.scale_factor() - EDGE_GAP * 2.0).max(200.0)
        });
        let h = height.clamp(80.0, most);
        // The page reports its height on every change (each streamed line); when the window
        // is already that tall there is nothing to resize or move.
        let scale = window.scale_factor().unwrap_or(1.0);
        let unchanged = window
            .outer_size()
            .is_ok_and(|size| (f64::from(size.height) - h * scale).abs() < 1.0);
        if unchanged && window.is_visible().unwrap_or(false) {
            return;
        }
        let _ = window.set_size(tauri::LogicalSize::new(kind.width(), h));
        // In its default corner, keep the bottom edge put so the window grows upwards.
        let moved = app
            .try_state::<AppState>()
            .is_some_and(|s| s.voice.moved.lock().ok().and_then(|m| *m).is_some());
        if (kind == Kind::Action || !moved) && window.is_visible().unwrap_or(false) {
            if let Some(monitor) = monitor {
                let (x, y) = bottom_right_spot(&monitor, kind, h * monitor.scale_factor());
                set_spot(&window, app, kind, x, y);
            }
        }
    }
}

/// Shows the window without taking focus, so dictating doesn't pull the keyboard away from the
/// app being typed into.
pub fn show_inactive(app: &AppHandle, kind: Kind) -> Result<(), String> {
    let window = create(app, kind)?;
    if !window.is_visible().unwrap_or(false) {
        place(&window, app, kind);
    }
    raise_above_everything(&window);
    window.show().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_map_to_their_windows_and_back() {
        for kind in [Kind::Chat, Kind::Action] {
            assert_eq!(Kind::from_label(kind.label()), Some(kind));
        }
        assert_eq!(Kind::from_label("main"), None);
        assert_ne!(Kind::Chat.label(), Kind::Action.label());
    }

    #[test]
    fn the_lower_right_spot_keeps_a_margin_from_the_usable_area() {
        // A 1000x800 usable area at the origin; a 400x300 window with a 20px margin.
        assert_eq!(
            lower_right_origin((0, 0, 1000, 800), 400.0, 300.0, 20.0),
            (580, 480)
        );
        // A secondary screen to the left of the main one has a negative origin.
        assert_eq!(
            lower_right_origin((-1000, 25, 1000, 775), 400.0, 300.0, 20.0),
            (-420, 480)
        );
        // Retina: the same logical window is twice the pixels, margin included.
        assert_eq!(
            lower_right_origin((0, 50, 2000, 1550), 800.0, 600.0, 40.0),
            (1160, 960)
        );
    }

    #[test]
    fn the_apps_own_recent_moves_are_not_mistaken_for_a_drag() {
        let mut placed = Vec::new();
        note_placed(&mut placed, (100, 500));
        note_placed(&mut placed, (100, 470));
        // A move event for the earlier spot arriving late is still ours.
        assert!(is_ours(&placed, (100, 500)));
        assert!(is_ours(&placed, (101, 471)));
        // Somewhere the app never put it is the user's.
        assert!(!is_ours(&placed, (300, 200)));
    }

    #[test]
    fn only_the_most_recent_spots_are_remembered() {
        let mut placed = Vec::new();
        for i in 0..(PLACED_HISTORY as i32 + 5) {
            note_placed(&mut placed, (i * 10, 0));
        }
        assert_eq!(placed.len(), PLACED_HISTORY);
        assert!(!is_ours(&placed, (0, 0)));
        assert!(is_ours(&placed, ((PLACED_HISTORY as i32 + 4) * 10, 0)));
    }

    #[test]
    fn each_window_loads_its_own_page() {
        assert!(Kind::Chat.url().ends_with("#/quick"));
        assert!(Kind::Action.url().ends_with("#/action"));
    }
}
