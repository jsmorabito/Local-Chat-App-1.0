//! The pill: a tiny window shown while you dictate into a text field in another app, so you can
//! see it is listening without the quick action window covering what you are writing. It sits
//! where Settings › Voice says (the lower right of the screen the pointer is on, by default) or
//! where you dragged it, above everything on every Space, and never takes the keyboard. The page
//! inside it (`#/pill`) draws the waveform and is the handle you drag.

use crate::settings::{PillPosition, PillSpot};
use crate::AppState;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

/// The pill window's label.
pub const LABEL: &str = "pill";
/// Its size in logical pixels (`--size-pill-width` and `--size-pill-height` in tokens.css).
const WIDTH: f64 = 104.0;
const HEIGHT: f64 = 36.0;
/// Space kept free between the pill and the screen's edge, in logical pixels.
const MARGIN: f64 = 20.0;
/// How long the tick stays after the words are typed.
const LINGER: Duration = Duration::from_millis(700);

/// Counts each time the pill is shown, so a hide that was waiting for the tick can tell that a
/// newer recording has shown it again and leave it alone.
static SHOWN: AtomicU64 = AtomicU64::new(0);
/// The spot the app last put the pill at, to tell its own moves from yours.
static PLACED: Mutex<Option<(i32, i32)>> = Mutex::new(None);
/// Where you dragged it since it was shown, saved when it hides.
static DRAGGED: Mutex<Option<(i32, i32)>> = Mutex::new(None);

/// Creates the (hidden) window.
pub fn create(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(existing) = app.get_webview_window(LABEL) {
        return Ok(existing);
    }
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#/pill".into()))
        .title("Dictation")
        .inner_size(WIDTH, HEIGHT)
        .decorations(false)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focusable(false)
        .visible(false)
        .focused(false)
        .build()
        .map_err(|e| format!("Couldn't create the dictation pill: {e}"))?;
    super::panel::raise_above_everything(&window.as_ref().window());
    Ok(window)
}

/// Shows the pill without taking the keyboard from the app being typed into.
pub fn show(app: &AppHandle) {
    let Ok(window) = create(app) else { return };
    SHOWN.fetch_add(1, Ordering::SeqCst);
    if !window.is_visible().unwrap_or(false) {
        place(app, &window);
    }
    super::panel::raise_above_everything(&window.as_ref().window());
    let _ = window.show();
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
    save_dragged(app);
}

/// Hides the pill after the tick has been seen, unless it has been shown again since.
pub fn hide_soon(app: &AppHandle) {
    let seen = SHOWN.load(Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(LINGER);
        if SHOWN.load(Ordering::SeqCst) == seen {
            hide(&app);
        }
    });
}

pub fn is_visible(app: &AppHandle) -> bool {
    app.get_webview_window(LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false))
}

/// The window moved: if it wasn't the app that moved it, you dragged it.
pub fn on_moved(x: i32, y: i32) {
    let ours = PLACED
        .lock()
        .ok()
        .and_then(|p| *p)
        .is_some_and(|(px, py)| (px - x).abs() <= 2 && (py - y).abs() <= 2);
    if !ours {
        if let Ok(mut dragged) = DRAGGED.lock() {
            *dragged = Some((x, y));
        }
    }
}

/// Remembers where you dragged the pill, so it comes back there.
fn save_dragged(app: &AppHandle) {
    let Some((x, y)) = DRAGGED.lock().ok().and_then(|mut d| d.take()) else {
        return;
    };
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(store) = state.settings.lock() else {
        return;
    };
    let Ok(mut loaded) = store.load() else { return };
    loaded.settings.voice.pill_position = PillPosition::Custom;
    loaded.settings.voice.pill_spot = Some(PillSpot { x, y });
    let _ = store.save(&loaded.settings);
}

/// The top left corner that puts a pill of `width` by `height` at `position` in `area` (x, y,
/// width, height), `margin` in from the edges. All physical pixels.
fn origin(
    position: PillPosition,
    area: (i32, i32, u32, u32),
    width: f64,
    height: f64,
    margin: f64,
) -> (i32, i32) {
    let (left, top) = (f64::from(area.0), f64::from(area.1));
    let (right, bottom) = (left + f64::from(area.2), top + f64::from(area.3));
    let x = match position {
        PillPosition::BottomLeft | PillPosition::TopLeft => left + margin,
        PillPosition::BottomCenter | PillPosition::TopCenter => (left + right - width) / 2.0,
        _ => right - width - margin,
    };
    let y = match position {
        PillPosition::TopRight | PillPosition::TopLeft | PillPosition::TopCenter => top + margin,
        _ => bottom - height - margin,
    };
    (x.round() as i32, y.round() as i32)
}

/// Puts the pill where you chose, or where you dragged it if a screen is still there.
fn place(app: &AppHandle, window: &WebviewWindow) {
    let voice = app
        .try_state::<AppState>()
        .and_then(|s| s.settings.lock().ok()?.load().ok())
        .map(|l| l.settings.voice);
    let position = voice
        .as_ref()
        .map_or(PillPosition::default(), |v| v.pill_position);
    let dragged = voice
        .as_ref()
        .and_then(|v| v.pill_spot)
        .filter(|_| position == PillPosition::Custom);
    // A dragged spot needs a screen under it (the one it was on may be unplugged).
    let on_screen = dragged.filter(|spot| {
        window
            .monitor_from_point(f64::from(spot.x) + 1.0, f64::from(spot.y) + 1.0)
            .ok()
            .flatten()
            .is_some()
    });
    let spot = match on_screen {
        Some(spot) => Some((spot.x, spot.y)),
        None => {
            let monitor = window
                .cursor_position()
                .ok()
                .and_then(|p| window.monitor_from_point(p.x, p.y).ok().flatten())
                .or_else(|| window.current_monitor().ok().flatten())
                .or_else(|| window.primary_monitor().ok().flatten());
            monitor.map(|monitor| {
                let scale = monitor.scale_factor();
                let area = monitor.work_area();
                let preset = if position == PillPosition::Custom {
                    PillPosition::default()
                } else {
                    position
                };
                origin(
                    preset,
                    (
                        area.position.x,
                        area.position.y,
                        area.size.width,
                        area.size.height,
                    ),
                    WIDTH * scale,
                    HEIGHT * scale,
                    MARGIN * scale,
                )
            })
        }
    };
    let Some((x, y)) = spot else { return };
    if let Ok(mut placed) = PLACED.lock() {
        *placed = Some((x, y));
    }
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

#[cfg(test)]
mod tests {
    use super::*;

    const AREA: (i32, i32, u32, u32) = (0, 25, 1000, 700);

    #[test]
    fn each_position_sits_in_its_corner_or_middle() {
        let at = |p| origin(p, AREA, 100.0, 40.0, 20.0);
        assert_eq!(at(PillPosition::BottomRight), (880, 665));
        assert_eq!(at(PillPosition::BottomLeft), (20, 665));
        assert_eq!(at(PillPosition::BottomCenter), (450, 665));
        assert_eq!(at(PillPosition::TopRight), (880, 45));
        assert_eq!(at(PillPosition::TopLeft), (20, 45));
        assert_eq!(at(PillPosition::TopCenter), (450, 45));
    }

    #[test]
    fn a_screen_at_a_negative_origin_is_handled() {
        let area = (-1000, 0, 1000, 700);
        assert_eq!(
            origin(PillPosition::BottomRight, area, 100.0, 40.0, 20.0),
            (-120, 640)
        );
    }

    #[test]
    fn moves_the_app_made_are_not_drags() {
        *PLACED.lock().unwrap() = Some((100, 200));
        *DRAGGED.lock().unwrap() = None;
        on_moved(101, 199);
        assert_eq!(*DRAGGED.lock().unwrap(), None);
        on_moved(300, 400);
        assert_eq!(*DRAGGED.lock().unwrap(), Some((300, 400)));
        *DRAGGED.lock().unwrap() = None;
    }
}
