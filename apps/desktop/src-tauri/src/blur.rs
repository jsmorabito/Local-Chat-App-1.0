//! Blurs what is behind a small window, on a Wayland desktop that offers the
//! `ext-background-effect-v1` protocol (KDE Plasma 6.8 does). The compositor only blurs a window
//! that asks, and Tauri's windows don't, so this asks for them. Anywhere else (X11, older
//! desktops) there is no such protocol, so the window stays opaque.
//!
//! The blurred area is a region the page's card fills: the window's whole size for the floating
//! windows, and the card's height for the launcher (whose window is taller than its card). The
//! corners are cut away so the blur matches the card's rounded edge.

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, OnceLock};

use raw_window_handle::{HasDisplayHandle, HasWindowHandle, RawDisplayHandle, RawWindowHandle};
use wayland_backend::client::{Backend, ObjectId};
use wayland_client::globals::{registry_queue_init, GlobalListContents};
use wayland_client::protocol::{
    wl_compositor::WlCompositor, wl_region::WlRegion, wl_registry::WlRegistry,
    wl_surface::WlSurface,
};
use wayland_client::{Connection, Dispatch, Proxy, QueueHandle};
use wayland_protocols::ext::background_effect::v1::client::{
    ext_background_effect_manager_v1::{self, Capability, ExtBackgroundEffectManagerV1},
    ext_background_effect_surface_v1::ExtBackgroundEffectSurfaceV1,
};

/// The corner radius of the page's card (`--radius-card` for quick windows in tokens.css).
pub const CORNER_RADIUS: f64 = 14.0;

/// Says why blur isn't on, once for each reason (it is called on every resize).
fn why_not(reason: &str) -> bool {
    static SAID: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let mut said = SAID.lock().unwrap_or_else(|e| e.into_inner());
    if !said.iter().any(|r| r == reason) {
        eprintln!("blur: not blurring ({reason})");
        said.push(reason.to_string());
    }
    false
}

/// What the app keeps after asking the compositor for blur: the connection, and the two things
/// regions and blurs are made from. `None` when the compositor can't blur.
struct Session {
    conn: Connection,
    qh: QueueHandle<State>,
    compositor: WlCompositor,
    manager: ExtBackgroundEffectManagerV1,
}

/// What the compositor said about itself while connecting.
#[derive(Default)]
struct State {
    /// It can blur (the manager's `capabilities`).
    can_blur: bool,
}

macro_rules! ignore_events {
    ($($proxy:ty),*) => {$(
        impl Dispatch<$proxy, ()> for State {
            fn event(
                _: &mut Self,
                _: &$proxy,
                _: <$proxy as Proxy>::Event,
                _: &(),
                _: &Connection,
                _: &QueueHandle<Self>,
            ) {
            }
        }
    )*};
}
ignore_events!(WlCompositor, WlRegion, ExtBackgroundEffectSurfaceV1);

impl Dispatch<ExtBackgroundEffectManagerV1, ()> for State {
    fn event(
        state: &mut Self,
        _: &ExtBackgroundEffectManagerV1,
        event: ext_background_effect_manager_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let ext_background_effect_manager_v1::Event::Capabilities { flags } = event {
            state.can_blur = flags
                .into_result()
                .is_ok_and(|caps| caps.contains(Capability::Blur));
        }
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for State {
    fn event(
        _: &mut Self,
        _: &WlRegistry,
        _: <WlRegistry as Proxy>::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

/// A window that has asked for blur, with the blur object that has to stay alive.
struct Blurred {
    blur: ExtBackgroundEffectSurfaceV1,
}

static SESSION: OnceLock<Option<Session>> = OnceLock::new();
static BLURRED: Mutex<Option<HashMap<String, Blurred>>> = Mutex::new(None);

/// Connects to the compositor the window is shown on, once.
fn session(display: *mut c_void) -> Option<&'static Session> {
    SESSION
        .get_or_init(|| {
            // SAFETY: `display` is the window system's live `wl_display`, which outlives the app.
            let backend = unsafe { Backend::from_foreign_display(display.cast()) };
            let conn = Connection::from_backend(backend);
            let (globals, mut queue) = registry_queue_init::<State>(&conn).ok()?;
            let qh = queue.handle();
            let compositor = globals.bind::<WlCompositor, _, _>(&qh, 1..=6, ()).ok()?;
            // Only a compositor that offers the protocol gets this far.
            let manager = globals
                .bind::<ExtBackgroundEffectManagerV1, _, _>(&qh, 1..=1, ())
                .ok()?;
            let mut state = State::default();
            queue.roundtrip(&mut state).ok()?;
            if !state.can_blur {
                return None;
            }
            Some(Session {
                conn,
                qh,
                compositor,
                manager,
            })
        })
        .as_ref()
}

/// The rows of a rounded rectangle as `(x, y, width, height)` rectangles, in logical pixels.
fn rounded_rects(width: i32, height: i32, radius: i32) -> Vec<(i32, i32, i32, i32)> {
    let r = radius.clamp(0, width.min(height) / 2);
    let mut rects = Vec::new();
    for y in 0..r {
        // How far in from the side this row starts: the circle's edge at the row's middle.
        let dy = f64::from(r - y) - 0.5;
        let inset = f64::from(r) - (f64::from(r).powi(2) - dy.powi(2)).sqrt();
        let inset = inset.ceil() as i32;
        let w = width - 2 * inset;
        if w > 0 {
            rects.push((inset, y, w, 1));
            rects.push((inset, height - 1 - y, w, 1));
        }
    }
    if height - 2 * r > 0 {
        rects.push((0, r, width, height - 2 * r));
    }
    rects
}

/// Asks the compositor to blur behind `window`, over a rounded rectangle `width` by `height`
/// (logical pixels) from its top left corner. Safe to call again when the size changes. Returns
/// whether the window is being blurred.
pub fn apply(window: &tauri::Window, width: f64, height: f64, radius: f64) -> bool {
    if std::env::var_os("LOCAL_CHAT_NO_BLUR").is_some() {
        return false;
    }
    let display = match window.display_handle() {
        Ok(d) => d,
        Err(e) => return why_not(&format!("no display handle: {e}")),
    };
    let handle = match window.window_handle() {
        Ok(h) => h,
        Err(e) => return why_not(&format!("no window handle: {e}")),
    };
    let (RawDisplayHandle::Wayland(display), RawWindowHandle::Wayland(surface)) =
        (display.as_raw(), handle.as_raw())
    else {
        return why_not("not a Wayland window");
    };
    let Some(session) = session(display.display.as_ptr()) else {
        return why_not("the compositor can't blur behind windows");
    };
    let mut blurred = BLURRED.lock().unwrap_or_else(|e| e.into_inner());
    let blurred = blurred.get_or_insert_with(HashMap::new);
    // SAFETY: `surface` is the window's live `wl_surface`; this only wraps it to send requests.
    let surface =
        unsafe { ObjectId::from_ptr(WlSurface::interface(), surface.surface.as_ptr().cast()) }
            .ok()
            .and_then(|id| WlSurface::from_id(&session.conn, id).ok());
    let Some(surface) = surface else {
        return why_not("couldn't wrap the window's surface");
    };
    let entry = blurred
        .entry(window.label().to_string())
        .or_insert_with(|| Blurred {
            blur: session
                .manager
                .get_background_effect(&surface, &session.qh, ()),
        });
    let region = session.compositor.create_region(&session.qh, ());
    for (x, y, w, h) in rounded_rects(
        width.round() as i32,
        height.round() as i32,
        radius.round() as i32,
    ) {
        region.add(x, y, w, h);
    }
    entry.blur.set_blur_region(Some(&region));
    region.destroy();
    // The region applies on the surface's next commit, which GTK makes when it next draws; this
    // makes it apply now, so the window isn't first shown without it.
    surface.commit();
    let _ = session.conn.flush();
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn covered(rects: &[(i32, i32, i32, i32)], x: i32, y: i32) -> bool {
        rects
            .iter()
            .any(|&(rx, ry, w, h)| x >= rx && x < rx + w && y >= ry && y < ry + h)
    }

    #[test]
    fn the_corners_are_cut_and_the_middle_is_covered() {
        let rects = rounded_rects(100, 60, 14);
        assert!(!covered(&rects, 0, 0));
        assert!(!covered(&rects, 99, 59));
        assert!(!covered(&rects, 0, 59));
        assert!(covered(&rects, 50, 0));
        assert!(covered(&rects, 0, 30));
        assert!(covered(&rects, 99, 30));
        assert!(covered(&rects, 14, 14));
    }

    #[test]
    fn a_small_window_keeps_a_valid_shape() {
        let rects = rounded_rects(20, 10, 14);
        assert!(rects.iter().all(|&(_, _, w, h)| w > 0 && h > 0));
        assert!(covered(&rects, 10, 5));
    }
}
