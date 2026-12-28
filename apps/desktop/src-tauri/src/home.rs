//! Home: your Dashboard widgets full screen, over whatever app you're in. A tap of the Fn / Globe
//! key opens and closes it (`voice/mod.rs`). The window is made each time it opens, so widgets
//! load fresh and none run while it is closed. The page inside it is `#/home`.

use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

/// The Home window's label.
pub const LABEL: &str = "home";
/// How long after it opens that the window ignores losing the keyboard. Opening it from another
/// app can report the other app giving up focus a moment after the window appears.
const GRACE: std::time::Duration = std::time::Duration::from_millis(300);

/// How many things in Home, such as a sign-in waiting on your browser, need it to stay open.
static HOLDS: Mutex<usize> = Mutex::new(0);

fn holds() -> MutexGuard<'static, usize> {
    HOLDS.lock().unwrap_or_else(PoisonError::into_inner)
}

fn held() -> bool {
    *holds() > 0
}

/// Keeps Home open while you have to be somewhere else, and lets go again. While held it sits
/// with the other windows, so your browser can come in front of it; afterwards it comes back.
pub fn hold(app: &AppHandle, on: bool) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    let before = {
        let mut count = holds();
        let before = *count;
        *count = if on {
            before + 1
        } else {
            before.saturating_sub(1)
        };
        before
    };
    if on && before == 0 {
        let _ = window.set_always_on_top(false);
    } else if !on && before == 1 {
        let _ = window.set_always_on_top(true);
        crate::voice::panel::raise_above_everything(&window.as_ref().window());
        let _ = window.set_focus();
    }
}

/// Opens Home on the screen the pointer is on, or closes it if it is open.
pub fn toggle(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        // Behind your browser during a sign-in, a tap brings it back instead of closing it.
        if held() && !window.is_focused().unwrap_or(true) {
            return window.set_focus().map_err(|e| e.to_string());
        }
        close(app);
        return Ok(());
    }
    *holds() = 0;
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#/home".into()))
        .title("Home")
        .decorations(false)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .build()
        .map_err(|e| format!("Couldn't open Home: {e}"))?;
    // Over the menu bar and full screen apps too.
    crate::voice::panel::raise_above_everything(&window.as_ref().window());
    cover_screen(&window);
    // It goes away when you switch to something else, so it never stays in the way.
    let handle = app.clone();
    let opened = std::time::Instant::now();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Focused(false)) && opened.elapsed() >= GRACE && !held() {
            close(&handle);
        }
    });
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.close();
    }
}

/// Gives the window the frame of the whole screen the pointer is on, menu bar included. It is set
/// in one step, in AppKit's own coordinates: moving and then resizing left most of the window off
/// the top of the screen.
#[cfg(target_os = "macos")]
fn cover_screen(window: &WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSScreen, NSWindow};
    let Ok(ptr) = window.ns_window() else { return };
    let ptr = ptr as usize;
    let _ = window.run_on_main_thread(move || {
        let Some(main_thread) = MainThreadMarker::new() else {
            return;
        };
        let pointer = NSEvent::mouseLocation();
        let screen = NSScreen::screens(main_thread)
            .iter()
            .find(|screen| {
                let f = screen.frame();
                (f.origin.x..f.origin.x + f.size.width).contains(&pointer.x)
                    && (f.origin.y..=f.origin.y + f.size.height).contains(&pointer.y)
            })
            .or_else(|| NSScreen::mainScreen(main_thread));
        let Some(screen) = screen else { return };
        // SAFETY: Tauri hands out the window's own NSWindow, and this runs on the main thread.
        let ns = unsafe { &*(ptr as *const NSWindow) };
        ns.setFrame_display(screen.frame(), true);
    });
}

/// Home is only opened by the Fn key, which only macOS watches.
#[cfg(not(target_os = "macos"))]
fn cover_screen(_window: &WebviewWindow) {}
