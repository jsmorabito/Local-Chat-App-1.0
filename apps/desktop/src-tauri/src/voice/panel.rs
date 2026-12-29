//! The two floating windows, both small macOS windows that sit above everything, on every Space
//! and over full-screen apps, and are created once at startup (hidden) so they appear instantly:
//!
//! - **Chat**: the floating chat, for browsing and continuing chats. Shown and hidden with a
//!   shortcut, remembers where you put it, and stays put when you click elsewhere unless you
//!   unpin it.
//! - **Action**: the quick action window the talk key opens. Shows one request, its reply and any
//!   approval, then goes away. It stays until you end it, so a pending approval isn't lost.

use crate::AppState;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::window::{Effect, EffectState, EffectsBuilder};
#[cfg(any(target_os = "macos", target_os = "linux"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, Window};

/// The floating chat window's label.
pub const LABEL: &str = "quick";
/// The quick action window's label.
pub const ACTION_LABEL: &str = "action";
/// Space kept free around the windows, in logical pixels.
const EDGE_GAP: f64 = 20.0;
/// The floating chat's height until you resize it (logical pixels): room for a few exchanges
/// under the header and above the composer without covering most of a laptop screen.
pub const CHAT_DEFAULT_HEIGHT: f64 = 560.0;
/// The quick action window's height once a request is made, until you resize it: one request and
/// its reply, so a little shorter than the floating chat.
pub const ACTION_DEFAULT_HEIGHT: f64 = 480.0;
/// The shortest either window can be dragged: the header, a couple of messages and the composer
/// still fit.
pub const MIN_HEIGHT: f64 = 360.0;
/// No cap of our own on how tall they can be dragged; macOS keeps them on the screen.
const MAX_HEIGHT: f64 = 10_000.0;
/// How narrow and wide either window can be dragged. Linear's chat panel goes from about 1 to
/// 1.67 times its narrowest; the same span from just under the 400pt default.
pub const MIN_WIDTH: f64 = 360.0;
pub const MAX_WIDTH: f64 = 600.0;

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
    /// The width each window opens at until you resize it (and the listening card's width).
    fn width(self) -> f64 {
        match self {
            Kind::Chat => 400.0,
            Kind::Action => 400.0,
        }
    }
    fn start_height(self) -> f64 {
        match self {
            Kind::Chat => CHAT_DEFAULT_HEIGHT,
            // The listening card fits its content; the chat phase gets its own height.
            Kind::Action => 132.0,
        }
    }
    /// The height the window is resizable from, until the user drags it to another.
    fn default_height(self) -> f64 {
        match self {
            Kind::Chat => CHAT_DEFAULT_HEIGHT,
            Kind::Action => ACTION_DEFAULT_HEIGHT,
        }
    }
}

/// Creates the (hidden) window.
pub fn create(app: &AppHandle, kind: Kind) -> Result<Window, String> {
    if let Some(existing) = app.get_window(kind.label()) {
        return Ok(existing);
    }
    // A real macOS window with the traffic lights, like Raycast's notes window: the title bar
    // sits over the page (the page draws its own bar), and only Close is active.
    let builder = WebviewWindowBuilder::new(app, kind.label(), WebviewUrl::App(kind.url().into()))
        .title(kind.title())
        .inner_size(kind.width(), kind.start_height())
        // Linux has no overlay title bar: the page draws its own Close button and rounded corners.
        .decorations(!cfg!(target_os = "linux"))
        .minimizable(false)
        .transparent(true)
        .shadow(true)
        .maximizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false);
    // The floating chat keeps the size you drag it to (any edge, within limits), like Linear's
    // chat panel. The quick action window starts as a listening card that fits its
    // content, and becomes resizable the same way once a request is made (see `set_expanded`).
    let builder = match kind {
        // The webview handles drops itself, so images can be dropped on the canvas.
        Kind::Chat => builder
            .resizable(true)
            .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
            .max_inner_size(MAX_WIDTH, MAX_HEIGHT)
            .disable_drag_drop_handler(),
        Kind::Action => builder.resizable(false),
    };
    // macOS only: the title bar sits over the page, with the traffic lights in their own spot.
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 22.0));
    // Frosted glass behind the page, as macOS popovers have. It stays frosted when the window
    // isn't the active one; by default macOS turns an inactive window's glass pale and flat.
    let builder = if cfg!(target_os = "macos") {
        builder.effects(
            EffectsBuilder::new()
                .effect(Effect::Popover)
                .state(EffectState::Active)
                .build(),
        )
    } else {
        builder
    };
    builder
        .build()
        .map_err(|e| format!("Couldn't create the {} window: {e}", kind.title()))?;
    // Held as a plain window, not a webview window: the floating window can hold a second web
    // view (its browser), and Tauri stops calling a window with two web views a webview window.
    let window = app
        .get_window(kind.label())
        .ok_or_else(|| format!("Couldn't find the {} window", kind.title()))?;
    raise_panel(&window);
    show_lights(app, kind.label(), false);
    // Only macOS stops sending hover to an inactive window.
    #[cfg(target_os = "macos")]
    watch_pointer(app.clone(), kind.label());
    Ok(window)
}

/// The windows a pointer watcher runs for, so recreating one doesn't start a second watcher.
#[cfg(target_os = "macos")]
static WATCHING: std::sync::Mutex<Vec<&'static str>> = std::sync::Mutex::new(Vec::new());

/// Notes that a watcher runs for `label`; false when one already does.
#[cfg(target_os = "macos")]
fn start_watching(label: &'static str) -> bool {
    let mut watching = WATCHING.lock().unwrap_or_else(|e| e.into_inner());
    if watching.contains(&label) {
        return false;
    }
    watching.push(label);
    true
}

#[cfg(target_os = "macos")]
fn stop_watching(label: &'static str) {
    WATCHING
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .retain(|l| *l != label);
}

/// Tells the page whether the pointer is over its window, and shows the window's traffic lights
/// only then, active or not (like Raycast's note). An inactive window gets no hover from the
/// system, so the page can't tell on its own: it is also told where the pointer is, in the
/// page's own coordinates, as it moves. It checks often while the window is showing and rarely
/// while it is hidden.
#[cfg(target_os = "macos")]
fn watch_pointer(app: AppHandle, label: &'static str) {
    if !start_watching(label) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let mut over = false;
        let mut last_at: Option<(i64, i64)> = None;
        loop {
            let Some(window) = app.get_window(label) else {
                stop_watching(label);
                return;
            };
            let visible = window.is_visible().unwrap_or(false);
            let wait = match (visible, over) {
                (false, _) => 500,
                (true, false) => 100,
                (true, true) => 50,
            };
            tokio::time::sleep(std::time::Duration::from_millis(wait)).await;
            let at = if visible {
                pointer_in_page(&window)
            } else {
                None
            };
            let now = at.is_some();
            if now != over {
                over = now;
                let _ = window.emit("quick-pointer", over);
                show_lights(&app, label, over);
            }
            // Every panel's watcher emits to the whole app, so each position says whose it is.
            match at {
                Some((x, y)) => {
                    // Whole pixels are enough, and an unmoved pointer sends nothing.
                    let rounded = (x.round() as i64, y.round() as i64);
                    if last_at != Some(rounded) {
                        last_at = Some(rounded);
                        let _ = window.emit(
                            "quick-pointer-at",
                            serde_json::json!({ "label": label, "x": x, "y": y }),
                        );
                    }
                }
                None if last_at.take().is_some() => {
                    let _ = window.emit(
                        "quick-pointer-at",
                        serde_json::json!({ "label": label, "x": null, "y": null }),
                    );
                }
                None => {}
            }
        }
    });
}

/// Whether a point is inside a window's rectangle (all in physical pixels).
#[cfg(any(target_os = "macos", test))]
fn inside(point: (f64, f64), origin: (f64, f64), size: (f64, f64)) -> bool {
    point.0 >= origin.0
        && point.1 >= origin.1
        && point.0 < origin.0 + size.0
        && point.1 < origin.1 + size.1
}

#[cfg(target_os = "macos")]
fn pointer_over(window: &Window) -> bool {
    let (Ok(cursor), Ok(at), Ok(size)) = (
        window.cursor_position(),
        window.outer_position(),
        window.outer_size(),
    ) else {
        return false;
    };
    inside(
        (cursor.x, cursor.y),
        (f64::from(at.x), f64::from(at.y)),
        (f64::from(size.width), f64::from(size.height)),
    )
}

/// Where the pointer is in the page (CSS pixels from its top left corner), or None when it is
/// outside the window.
#[cfg(target_os = "macos")]
fn pointer_in_page(window: &Window) -> Option<(f64, f64)> {
    if !pointer_over(window) {
        return None;
    }
    let cursor = window.cursor_position().ok()?;
    let page = window.inner_position().ok()?;
    let scale = window.scale_factor().ok()?.max(1.0);
    Some((
        (cursor.x - f64::from(page.x)) / scale,
        (cursor.y - f64::from(page.y)) / scale,
    ))
}

/// Shows the window's traffic lights only while it has focus, as Raycast's notes window does
/// (otherwise they sit there greyed out).
#[cfg(target_os = "macos")]
pub fn show_lights(app: &AppHandle, label: &str, visible: bool) {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let Some(window) = app.get_window(label) else {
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

/// NSStatusWindowLevel: above ordinary floating windows, the menu bar and the Dock.
#[cfg(target_os = "macos")]
const ABOVE_EVERYTHING: isize = 25;
/// One higher, for the floating and quick action windows: they stay over Home, which covers the
/// screen at the level above, even after you click in it.
#[cfg(target_os = "macos")]
const OVER_HOME: isize = ABOVE_EVERYTHING + 1;

/// Window level and Space behaviour that "always on top" alone doesn't give: above full-screen
/// apps, on every Space, and not part of window cycling.
#[cfg(target_os = "macos")]
fn raise_to(window: &Window, level: isize) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
    let Ok(ptr) = window.ns_window() else { return };
    let ptr = ptr as usize;
    let _ = window.run_on_main_thread(move || {
        // SAFETY: Tauri hands out the window's own NSWindow, and this runs on the main thread,
        // where AppKit calls belong. The window outlives the closure's use of it.
        let ns = unsafe { &*(ptr as *const NSWindow) };
        ns.setLevel(level);
        ns.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
    });
}

#[cfg(target_os = "macos")]
pub(crate) fn raise_above_everything(window: &Window) {
    raise_to(window, ABOVE_EVERYTHING);
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn raise_above_everything(_window: &Window) {}

#[cfg(target_os = "macos")]
fn raise_panel(window: &Window) {
    raise_to(window, OVER_HOME);
}

#[cfg(not(target_os = "macos"))]
fn raise_panel(_window: &Window) {}

/// Where the user last dragged the panel (physical pixels), kept across launches.
fn position_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("quick-panel.json"))
}

/// The sizes the user last gave the two windows, kept across launches (apart from the floating
/// chat's position, which has its own file).
fn size_file(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("quick-panel-size.json"))
}

impl Kind {
    /// The key a window's size is saved under.
    fn size_key(self) -> &'static str {
        match self {
            Kind::Chat => "chat",
            Kind::Action => "action",
        }
    }
    /// The size the window is resizable from, until the user drags it to another.
    fn default_size(self) -> PanelSize {
        PanelSize {
            width: self.width(),
            height: self.default_height(),
        }
    }
}

/// A resizable window's size, in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PanelSize {
    pub width: f64,
    pub height: f64,
}

/// Where the app keeps the size the user gave this window, while it runs.
fn size_slot(state: &AppState, kind: Kind) -> &std::sync::Mutex<Option<PanelSize>> {
    match kind {
        Kind::Chat => &state.voice.chat_size,
        Kind::Action => &state.voice.action_size,
    }
}

fn saved_size(app: &AppHandle, kind: Kind) -> Option<PanelSize> {
    let state = app.try_state::<AppState>()?;
    let size = size_slot(&state, kind).lock().ok().and_then(|s| *s);
    size
}

/// The saved size of a window, if there is a sensible one.
pub fn load_size(app: &AppHandle, kind: Kind) -> Option<PanelSize> {
    let text = std::fs::read_to_string(size_file(app)?).ok()?;
    parse_size(&serde_json::from_str(&text).ok()?, kind)
}

/// A window's size from the size file: `{"chat": {"width", "height"}, "action": {...}}`. Early
/// builds saved only a height, as `{"chat": 560}` or (the floating chat alone) `{"height": 560}`;
/// those keep their height at the default width. Out-of-range values are brought within limits.
fn parse_size(v: &serde_json::Value, kind: Kind) -> Option<PanelSize> {
    let entry = v.get(kind.size_key());
    let (width, height) = match entry {
        Some(e) if e.is_object() => (e.get("width")?.as_f64()?, e.get("height")?.as_f64()?),
        Some(e) => (kind.width(), e.as_f64()?),
        None if kind == Kind::Chat => (kind.width(), v.get("height")?.as_f64()?),
        None => return None,
    };
    (width.is_finite() && height.is_finite()).then_some(PanelSize {
        width: width.clamp(MIN_WIDTH, MAX_WIDTH),
        height: height.max(MIN_HEIGHT),
    })
}

/// The size file's contents with these windows' sizes written in. Anything else already there
/// (the other window's size) is kept; a file in an older shape, or unreadable, is replaced.
fn merge_sizes(
    existing: Option<serde_json::Value>,
    sizes: &[(Kind, PanelSize)],
) -> serde_json::Value {
    let mut v = existing
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(map) = v.as_object_mut() {
        // The first build's top-level height is now kept under "chat".
        map.remove("height");
        for (kind, size) in sizes {
            map.insert(
                kind.size_key().into(),
                serde_json::json!({ "width": size.width.round(), "height": size.height.round() }),
            );
        }
        // An entry left in an older shape would hide the other window's real one.
        map.retain(|_, entry| entry.is_object());
    }
    v
}

/// Writes both windows' sizes, keeping whichever hasn't been resized as it was on disk.
fn save_sizes(app: &AppHandle) {
    let Some(file) = size_file(app) else { return };
    let existing = std::fs::read_to_string(&file)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
    let sizes: Vec<(Kind, PanelSize)> = [Kind::Chat, Kind::Action]
        .into_iter()
        .filter_map(|kind| saved_size(app, kind).map(|size| (kind, size)))
        .collect();
    let _ = std::fs::write(file, merge_sizes(existing, &sizes).to_string());
}

/// The sizes the app recently gave this window itself (physical pixels), to tell them from the
/// user's drags: resize events arrive late, so several recent ones count.
fn sized_slot(state: &AppState, kind: Kind) -> &std::sync::Mutex<Vec<(i32, i32)>> {
    match kind {
        Kind::Chat => &state.voice.chat_sized,
        Kind::Action => &state.voice.action_sized,
    }
}

/// Resizes the window (logical pixels) and notes that this size was the app's, not the user's.
/// `target_scale` is the scale of the screen it is about to be moved to, if that differs.
fn resize(
    window: &Window,
    app: &AppHandle,
    kind: Kind,
    width: f64,
    height: f64,
    target_scale: Option<f64>,
) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut sized) = sized_slot(&state, kind).lock() {
            let current = window.scale_factor().unwrap_or(1.0);
            for scale in std::iter::once(current).chain(target_scale) {
                let physical = (
                    (width * scale).round() as i32,
                    (height * scale).round() as i32,
                );
                note_placed(&mut sized, physical);
            }
        };
    }
    let _ = window.set_size(tauri::LogicalSize::new(width, height));
}

/// Remembers the size a window was loaded with at startup.
pub fn remember_size(app: &AppHandle, kind: Kind, size: PanelSize) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut slot) = size_slot(&state, kind).lock() {
            *slot = Some(size);
        };
    }
}

/// The user resized a window (its resize event). Sizes the app set itself (fitting a window to a
/// smaller screen, the listening card fitting its content) don't count, even when their events
/// arrive after the window is shown or has switched to its chat.
pub fn on_resized(app: &AppHandle, kind: Kind, width: u32, height: u32) {
    let Some(window) = app.get_window(kind.label()) else {
        return;
    };
    if !window.is_visible().unwrap_or(false) {
        return;
    }
    blur_behind(&window);
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if kind == Kind::Action && !state.voice.action_expanded.load(Ordering::SeqCst) {
        return;
    }
    let ours = sized_slot(&state, kind)
        .lock()
        .is_ok_and(|sized| is_ours(&sized, (width as i32, height as i32)));
    let scale = window.scale_factor().unwrap_or(1.0);
    // Nothing the user can drag to is shorter than the minimum: a smaller size is the card's.
    if ours || f64::from(height) / scale < MIN_HEIGHT - 1.0 {
        return;
    }
    if let Ok(mut slot) = size_slot(&state, kind).lock() {
        *slot = Some(PanelSize {
            width: f64::from(width) / scale,
            height: f64::from(height) / scale,
        });
    };
}

/// Switches the quick action window between its listening card, which fits its content, and its
/// chat, which keeps the size you drag it to (the user's last, or the default) like the floating
/// chat. The window stays in the lower right.
pub fn set_expanded(app: &AppHandle, expanded: bool) {
    let Some(window) = app.get_window(ACTION_LABEL) else {
        return;
    };
    if let Some(state) = app.try_state::<AppState>() {
        state
            .voice
            .action_expanded
            .store(expanded, Ordering::SeqCst);
    }
    let kind = Kind::Action;
    if !expanded {
        // Back to fitting the card at its own width: the page reports its height next.
        let _ = window.set_min_size(None::<tauri::Size>);
        let _ = window.set_max_size(None::<tauri::Size>);
        let _ = window.set_resizable(false);
        if let Ok(h) = window.inner_size() {
            let scale = window.scale_factor().unwrap_or(1.0);
            let height = f64::from(h.height) / scale;
            resize(&window, app, kind, kind.width(), height, None);
            // Back in the lower right, as the card always is (set_size keeps the top-left put).
            if window.is_visible().unwrap_or(false) {
                if let Some(monitor) = window.current_monitor().ok().flatten() {
                    let scale = monitor.scale_factor();
                    let (x, y) = bottom_right_spot(&monitor, kind.width() * scale, height * scale);
                    set_spot(&window, app, kind, x, y);
                }
            }
        }
        return;
    }
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let size = monitor
        .as_ref()
        .map_or(kind.default_size(), |m| size_on(app, kind, m));
    let _ = window.set_resizable(true);
    resize(&window, app, kind, size.width, size.height, None);
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(MIN_WIDTH, MIN_HEIGHT)));
    let _ = window.set_max_size(Some(tauri::LogicalSize::new(MAX_WIDTH, MAX_HEIGHT)));
    if let (Some(monitor), true) = (monitor, window.is_visible().unwrap_or(false)) {
        let scale = monitor.scale_factor();
        let (x, y) = bottom_right_spot(&monitor, size.width * scale, size.height * scale);
        set_spot(&window, app, kind, x, y);
    }
}

/// The tallest a window can be on `monitor` (logical pixels), leaving a gap above and below.
fn usable_height(monitor: &tauri::Monitor) -> f64 {
    (f64::from(monitor.work_area().size.height) / monitor.scale_factor() - EDGE_GAP * 2.0)
        .max(200.0)
}

/// The widest a window can be on `monitor` (logical pixels), leaving a gap at each side.
fn usable_width(monitor: &tauri::Monitor) -> f64 {
    (f64::from(monitor.work_area().size.width) / monitor.scale_factor() - EDGE_GAP * 2.0).max(200.0)
}

/// The size a resizable window opens at on `monitor`: the user's, or the default, never bigger
/// than the screen allows.
fn size_on(app: &AppHandle, kind: Kind, monitor: &tauri::Monitor) -> PanelSize {
    let wanted = saved_size(app, kind).unwrap_or(kind.default_size());
    PanelSize {
        width: fit_width(wanted.width, usable_width(monitor)),
        height: fit_height(wanted.height, usable_height(monitor)),
    }
}

/// `wanted`, kept between the width limits and `most` (`most` wins on a very narrow screen).
fn fit_width(wanted: f64, most: f64) -> f64 {
    wanted.clamp(MIN_WIDTH, MAX_WIDTH).min(most)
}

/// `wanted`, kept between the minimum and `most` (`most` wins on a screen too short for both).
fn fit_height(wanted: f64, most: f64) -> f64 {
    wanted.max(MIN_HEIGHT).min(most)
}

/// The saved position, if it is still on a connected screen (a monitor may have been unplugged).
pub fn load_position(app: &AppHandle) -> Option<(i32, i32)> {
    let text = std::fs::read_to_string(position_file(app)?).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let spot = (
        i32::try_from(v.get("x")?.as_i64()?).ok()?,
        i32::try_from(v.get("y")?.as_i64()?).ok()?,
    );
    let window = app.get_window(LABEL)?;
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
        .get_window(LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    if !visible {
        return;
    }
    let guard = state.voice.moved.lock();
    if let Ok(mut moved) = guard {
        *moved = Some((x, y));
    }
}

/// Puts the window where the user left it, or else the lower right of the screen the
/// pointer is on.
fn place(window: &Window, app: &AppHandle, kind: Kind) {
    let state = app.try_state::<AppState>();
    let remembered = state
        .as_ref()
        .filter(|_| kind == Kind::Chat)
        .and_then(|s| s.voice.moved.lock().ok().and_then(|m| *m));
    let monitor = match remembered {
        Some((x, y)) => window
            .monitor_from_point(f64::from(x), f64::from(y))
            .ok()
            .flatten(),
        None => window
            .cursor_position()
            .ok()
            .and_then(|p| window.monitor_from_point(p.x, p.y).ok().flatten()),
    }
    .or_else(|| window.current_monitor().ok().flatten())
    .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        if let Some((x, y)) = remembered {
            set_spot(window, app, kind, x, y);
        }
        return;
    };
    let scale = monitor.scale_factor();
    // The floating chat opens at the size you left it, fitted to this screen.
    let (width, height) = if kind == Kind::Chat {
        let size = size_on(app, kind, &monitor);
        resize(window, app, kind, size.width, size.height, Some(scale));
        (size.width * scale, size.height * scale)
    } else {
        window
            .outer_size()
            .map_or((kind.width() * scale, kind.start_height() * scale), |s| {
                (f64::from(s.width), f64::from(s.height))
            })
    };
    let (x, y) = match remembered {
        // Where you left it, nudged in if it would now hang off the screen's right or bottom.
        Some(spot) => {
            let area = monitor.work_area();
            keep_on_screen(
                spot,
                (
                    area.position.x,
                    area.position.y,
                    area.size.width,
                    area.size.height,
                ),
                width,
                height,
                EDGE_GAP * scale,
            )
        }
        None => bottom_right_spot(&monitor, width, height),
    };
    set_spot(window, app, kind, x, y);
}

/// The default spot for both windows: the lower right of the screen's usable area (clear of the
/// Dock and menu bar). `width` and `height` are in physical pixels.
fn bottom_right_spot(monitor: &tauri::Monitor, width: f64, height: f64) -> (i32, i32) {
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
        width,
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

/// `spot` (a window's top-left) moved just enough that a window of `width` by `height` stays inside
/// `area` (x, y, width, height), `margin` in from its right and bottom edges. All physical pixels.
/// The top-left corner wins on a screen too small for the window.
fn keep_on_screen(
    spot: (i32, i32),
    area: (i32, i32, u32, u32),
    width: f64,
    height: f64,
    margin: f64,
) -> (i32, i32) {
    let (furthest_x, lowest_y) = lower_right_origin(area, width, height, margin);
    (
        spot.0.min(furthest_x).max(area.0),
        spot.1.min(lowest_y).max(area.1),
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
fn set_spot(window: &Window, app: &AppHandle, kind: Kind, x: i32, y: i32) {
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
    raise_panel(&window);
    window.show().map_err(|e| e.to_string())?;
    blur_behind(&window);
    window.set_focus().map_err(|e| e.to_string())
}

/// Asks the desktop to blur what is behind the window (Linux, KDE), and tells the page whether it
/// is, so it can drop its opaque background. The region follows the window's size.
#[cfg(target_os = "linux")]
fn blur_behind(window: &Window) {
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let on = crate::blur::apply(
        window,
        f64::from(size.width) / scale,
        f64::from(size.height) / scale,
        crate::blur::CORNER_RADIUS,
    );
    let _ = window.emit("window-blur", on);
}

#[cfg(not(target_os = "linux"))]
fn blur_behind(_window: &Window) {}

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
    // And the height you gave it.
    save_sizes(app);
    if let Some(window) = app.get_window(kind.label()) {
        let had_keyboard = window.is_focused().unwrap_or(false);
        let _ = window.hide();
        if had_keyboard {
            crate::home::take_back_focus(app);
        }
    }
}

pub fn toggle(app: &AppHandle, kind: Kind) -> Result<(), String> {
    match app.get_window(kind.label()) {
        Some(w) if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) => {
            hide(app, kind);
            Ok(())
        }
        _ => show(app, kind),
    }
}

/// Resizes the quick action window's listening card to fit its content (at the card's own width).
/// The floating chat, and the quick action window once it shows its chat, keep the size the user
/// gives them, so they ignore this.
pub fn set_height(app: &AppHandle, kind: Kind, height: f64) {
    let expanded = app
        .try_state::<AppState>()
        .is_some_and(|s| s.voice.action_expanded.load(Ordering::SeqCst));
    if kind == Kind::Chat || expanded {
        return;
    }
    if let Some(window) = app.get_window(kind.label()) {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten());
        // As tall as the screen's usable area allows (the page scrolls past that), so a long
        // approval prompt isn't cut off.
        let most = monitor.as_ref().map_or(640.0, usable_height);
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
        resize(&window, app, kind, kind.width(), h, None);
        // In its default corner, keep the bottom edge put so the window grows upwards.
        let moved = app
            .try_state::<AppState>()
            .is_some_and(|s| s.voice.moved.lock().ok().and_then(|m| *m).is_some());
        if (kind == Kind::Action || !moved) && window.is_visible().unwrap_or(false) {
            if let Some(monitor) = monitor {
                let scale = monitor.scale_factor();
                let (x, y) = bottom_right_spot(&monitor, kind.width() * scale, h * scale);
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
    raise_panel(&window);
    window.show().map_err(|e| e.to_string())?;
    blur_behind(&window);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[cfg(target_os = "macos")]
    #[test]
    fn each_window_gets_its_own_pointer_watcher() {
        // Both small windows show their traffic lights under the pointer, so one watching must
        // not stop the other from watching, and a window already watched isn't watched twice.
        assert!(start_watching("test-chat"));
        assert!(start_watching("test-action"));
        assert!(!start_watching("test-chat"));
        stop_watching("test-chat");
        assert!(start_watching("test-chat"));
        stop_watching("test-chat");
        stop_watching("test-action");
    }

    #[test]
    fn a_point_is_inside_a_window_only_within_its_rectangle() {
        let (o, z) = ((100.0, 200.0), (300.0, 400.0));
        assert!(inside((100.0, 200.0), o, z));
        assert!(inside((399.0, 599.0), o, z));
        assert!(!inside((400.0, 300.0), o, z));
        assert!(!inside((200.0, 600.0), o, z));
        assert!(!inside((99.0, 300.0), o, z));
    }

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
    fn the_chat_height_stays_between_the_minimum_and_the_screen() {
        assert_eq!(fit_height(560.0, 900.0), 560.0);
        assert_eq!(fit_height(100.0, 900.0), MIN_HEIGHT);
        assert_eq!(fit_height(2000.0, 900.0), 900.0);
        // A screen too short for the minimum still gets a window that fits on it.
        assert_eq!(fit_height(560.0, 300.0), 300.0);
    }

    #[test]
    fn the_width_stays_between_its_limits_and_the_screen() {
        assert_eq!(fit_width(480.0, 1400.0), 480.0);
        assert_eq!(fit_width(200.0, 1400.0), MIN_WIDTH);
        assert_eq!(fit_width(900.0, 1400.0), MAX_WIDTH);
        assert_eq!(fit_width(500.0, 400.0), 400.0);
    }

    #[test]
    fn a_remembered_spot_is_kept_on_the_screen() {
        let area = (0, 25, 1440, 875);
        // Fits: left where it was.
        assert_eq!(
            keep_on_screen((600, 200), area, 400.0, 500.0, 20.0),
            (600, 200)
        );
        // Too far right for a wider window, and too low for a taller one: nudged in.
        assert_eq!(
            keep_on_screen((1200, 600), area, 600.0, 400.0, 20.0),
            (820, 480)
        );
        // Off the top-left of a secondary screen at a negative origin: pulled onto it.
        let left = (-1920, 0, 1920, 1080);
        assert_eq!(
            keep_on_screen((-2000, -50), left, 400.0, 500.0, 20.0),
            (-1920, 0)
        );
    }

    #[test]
    fn sizes_are_read_from_the_current_and_older_files() {
        let v = serde_json::json!({
            "chat": { "width": 520, "height": 700 },
            "action": { "width": 900, "height": 100 },
        });
        assert_eq!(
            parse_size(&v, Kind::Chat),
            Some(PanelSize {
                width: 520.0,
                height: 700.0
            })
        );
        // Out of range: brought within the limits.
        assert_eq!(
            parse_size(&v, Kind::Action),
            Some(PanelSize {
                width: MAX_WIDTH,
                height: MIN_HEIGHT
            })
        );
        // Height-only files from earlier builds keep their height at the default width.
        let first = serde_json::json!({ "height": 640 });
        assert_eq!(
            parse_size(&first, Kind::Chat),
            Some(PanelSize {
                width: 400.0,
                height: 640.0
            })
        );
        assert_eq!(parse_size(&first, Kind::Action), None);
        let second = serde_json::json!({ "chat": 610, "action": 500 });
        assert_eq!(
            parse_size(&second, Kind::Action),
            Some(PanelSize {
                width: 400.0,
                height: 500.0
            })
        );
        assert_eq!(
            parse_size(&serde_json::json!({ "chat": "tall" }), Kind::Chat),
            None
        );
    }

    #[test]
    fn saving_one_window_keeps_the_others_size() {
        let existing = serde_json::json!({ "action": { "width": 450, "height": 520 } });
        let chat = PanelSize {
            width: 500.4,
            height: 600.6,
        };
        let v = merge_sizes(Some(existing), &[(Kind::Chat, chat)]);
        assert_eq!(
            v,
            serde_json::json!({
                "chat": { "width": 500.0, "height": 601.0 },
                "action": { "width": 450, "height": 520 },
            })
        );
        // Older shapes and unreadable files are replaced.
        let old = serde_json::json!({ "height": 640, "action": 500 });
        assert_eq!(
            merge_sizes(Some(old), &[(Kind::Chat, chat)]),
            serde_json::json!({ "chat": { "width": 500.0, "height": 601.0 } })
        );
        assert_eq!(
            merge_sizes(Some(serde_json::json!([1])), &[]),
            serde_json::json!({})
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
