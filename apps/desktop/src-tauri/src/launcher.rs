//! The launcher: a small search window a shortcut opens over any app. It is made once at startup
//! (hidden) so it appears at once, sits above everything on every Space, opens near the top of
//! the screen the pointer is on, and goes away when it loses the keyboard or you press Esc. The
//! page inside it (`#/launcher`) does the searching.

use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

/// The launcher window's label.
pub const LABEL: &str = "launcher";
/// How wide it is, in logical pixels.
const WIDTH: f64 = 640.0;
/// How tall it is with only the search box showing.
const START_HEIGHT: f64 = 64.0;
/// How tall it can grow to for a list of results; the page scrolls past that.
const MAX_HEIGHT: f64 = 480.0;
/// How long after it opens that the window ignores losing the keyboard. Opening it from another
/// app can report the other app giving up focus a moment after the window appears.
const GRACE: std::time::Duration = std::time::Duration::from_millis(300);

/// When the window was last shown.
static SHOWN_AT: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);

/// Whether losing the keyboard should close the window, `since_shown` after it opened.
fn should_hide(since_shown: Option<std::time::Duration>) -> bool {
    since_shown.is_none_or(|age| age >= GRACE)
}

/// How far down the screen its top edge sits, as a fraction of the screen's height.
const TOP_FRACTION: f64 = 0.2;

/// Where the window's top left corner goes (physical pixels): centred across the screen, a
/// fifth of the way down.
fn spot(origin: (i32, i32), screen: (u32, u32), width: f64) -> (i32, i32) {
    let x = f64::from(origin.0) + (f64::from(screen.0) - width) / 2.0;
    let y = f64::from(origin.1) + f64::from(screen.1) * TOP_FRACTION;
    (x.round() as i32, y.round() as i32)
}

/// The height to give the window for a page that reports `height` (logical pixels).
fn fit(height: f64) -> f64 {
    if height.is_finite() {
        height.clamp(START_HEIGHT, MAX_HEIGHT)
    } else {
        START_HEIGHT
    }
}

/// The corner radius of the glass, the same as `--radius-card` for quick windows (tokens.css).
const CORNER_RADIUS: f64 = 14.0;

/// Creates the (hidden) window.
pub fn create(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(LABEL) {
        return Ok(existing);
    }
    let builder =
        WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#/launcher".into()))
            .title("Launcher")
            .inner_size(WIDTH, START_HEIGHT)
            .decorations(false)
            .resizable(false)
            .minimizable(false)
            .maximizable(false)
            .transparent(true)
            .shadow(true)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false);
    // Frosted glass behind the page, as macOS popovers have, even when the window isn't active.
    let builder = if cfg!(target_os = "macos") {
        builder.effects(
            EffectsBuilder::new()
                .effect(Effect::Popover)
                .state(EffectState::Active)
                // The window has no frame, so the glass is square unless it is told to match the
                // page's rounded card (`--radius-card` in the quick window theme).
                .radius(CORNER_RADIUS)
                .build(),
        )
    } else {
        builder
    };
    let window = builder
        .build()
        .map_err(|e| format!("Couldn't create the launcher window: {e}"))?;
    crate::voice::panel::raise_above_everything(&window.as_ref().window());
    // It goes away as soon as you click elsewhere or switch apps.
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Focused(false)) {
            let since = SHOWN_AT
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .map(|at| at.elapsed());
            if should_hide(since) {
                hide(&handle);
            }
        }
    });
    Ok(window)
}

/// Opens the launcher, empty, with the keyboard in its search box.
pub fn show(app: &AppHandle) -> Result<(), String> {
    let window = create(app)?;
    if !window.is_visible().unwrap_or(false) {
        place(&window);
        // The page forgets the last search and focuses its box.
        let _ = window.emit("launcher-shown", ());
    }
    crate::voice::panel::raise_above_everything(&window.as_ref().window());
    *SHOWN_AT.lock().unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
    window.show().map_err(|e| e.to_string())?;
    blur_behind(&window, None);
    window.set_focus().map_err(|e| e.to_string())
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
}

/// Opens the launcher, or closes it if it is open.
pub fn toggle(app: &AppHandle) -> Result<(), String> {
    match app.get_webview_window(LABEL) {
        Some(w) if w.is_visible().unwrap_or(false) => {
            hide(app);
            Ok(())
        }
        _ => show(app),
    }
}

/// Fits the window's height to the page: the search box alone, or with its results.
pub fn set_height(app: &AppHandle, height: f64) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.set_size(tauri::LogicalSize::new(WIDTH, fit(height)));
        blur_behind(&window, Some(fit(height)));
    }
}

/// Asks the desktop to blur what is behind the card (Linux, KDE) and tells the page whether it
/// is. The window is taller than the card, so the blur covers the card's height only: `height`,
/// or the last one the page asked for.
#[cfg(target_os = "linux")]
fn blur_behind(window: &WebviewWindow, height: Option<f64>) {
    static CARD_HEIGHT: std::sync::Mutex<f64> = std::sync::Mutex::new(START_HEIGHT);
    let mut kept = CARD_HEIGHT.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(h) = height {
        *kept = h;
    }
    let on = crate::blur::apply(
        &window.as_ref().window(),
        WIDTH,
        *kept,
        crate::blur::CORNER_RADIUS,
    );
    let _ = window.emit("window-blur", on);
}

#[cfg(not(target_os = "linux"))]
fn blur_behind(_window: &WebviewWindow, _height: Option<f64>) {}

/// Puts the window on the screen the pointer is on.
fn place(window: &WebviewWindow) {
    let monitor = window
        .cursor_position()
        .ok()
        .and_then(|p| window.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else { return };
    let size = monitor.size();
    let at = monitor.position();
    let width = WIDTH * monitor.scale_factor();
    let (x, y) = spot((at.x, at.y), (size.width, size.height), width);
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_glass_matches_the_page_card_radius() {
        // The page rounds its card with `--radius-card` in the quick window theme; the window's
        // glass must use the same radius or square corners show behind the card.
        let css = include_str!("../../src/styles/tokens.css");
        let block = css
            .split(":root.quick-window {")
            .nth(1)
            .and_then(|rest| rest.split('}').next())
            .expect("the quick window theme block");
        assert!(block.contains(&format!("--radius-card: {CORNER_RADIUS}px;")));
    }

    #[test]
    fn opens_centred_a_fifth_of_the_way_down() {
        // A 2000 × 1000 screen at the origin, with a 640-wide window.
        assert_eq!(spot((0, 0), (2000, 1000), 640.0), (680, 200));
    }

    #[test]
    fn follows_a_screen_that_is_not_at_the_origin() {
        // A second screen to the left and above the main one.
        assert_eq!(spot((-1920, -300), (1920, 1080), 640.0), (-1280, -84));
    }

    #[test]
    fn losing_the_keyboard_is_ignored_only_just_after_opening() {
        assert!(should_hide(None));
        assert!(!should_hide(Some(std::time::Duration::from_millis(50))));
        assert!(should_hide(Some(GRACE)));
        assert!(should_hide(Some(std::time::Duration::from_secs(5))));
    }

    #[test]
    fn height_stays_between_the_search_box_and_the_cap() {
        assert_eq!(fit(10.0), START_HEIGHT);
        assert_eq!(fit(200.0), 200.0);
        assert_eq!(fit(5000.0), MAX_HEIGHT);
        assert_eq!(fit(f64::NAN), START_HEIGHT);
        assert_eq!(fit(f64::INFINITY), START_HEIGHT);
    }
}
