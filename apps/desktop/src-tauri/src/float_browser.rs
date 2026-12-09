//! The browser view of the floating window: a native web view laid over the view's empty box.
//!
//! This is your own browser, apart from the one the assistant drives in the main window
//! (`webkit_browser.rs`). The page can't go in an iframe, because many sites refuse to be framed,
//! so the app reports where the view's box is and Rust keeps the web view there.
//!
//! - The web view is incognito and opens only public http(s) pages (`check_page_url`), in any
//!   redirect too.
//! - **Layers (macOS).** The page's web view fills the whole window *under* the window's own web
//!   view. While a page is open, the window's own web view shrinks to the header and address
//!   bar, so everything below it goes to the page, and the page scrolls under the bar through a
//!   top inset (`obscuredContentInsets`), as under Safari's toolbar. While a menu or panel is
//!   open it grows back to the whole window and covers the page.
//! - It keeps its page while hidden, so coming back to the view shows the page you left.
//! - The page's top colour is read by running a script in it and taking the answer natively, so
//!   the page has no way to call the app.

use crate::voice::panel::LABEL as WINDOW;
use crate::AppState;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const WEBVIEW: &str = "float-browser";
/// Told to the floating window each time the page's address changes.
const EVENT: &str = "float-browser-url";

/// What the web view calls itself otherwise. Without Safari's name in it, sites such as Google
/// don't recognise the browser and send an old fixed-width layout that doesn't fit a narrow
/// window; with it they send the same responsive page Safari gets.
const DESKTOP_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

/// What the web view calls itself when phone layouts are wanted.
const MOBILE_AGENT: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/// Run in the page to find its colour at the top edge: the `theme-color` tag if it has one, else
/// the background of what is at the top. Gives six hex digits, then "/1" if the page has been
/// scrolled and "/0" if not, since Safari's bar is the page's colour at the top and a translucent
/// tint of it once you scroll.
#[cfg(target_os = "macos")]
const TINT_SCRIPT: &str = r#"(function () {
  function parse(css) {
    var m = /^rgba?\(([^)]*)\)$/.exec(css || "");
    if (!m) return null;
    var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || isNaN(p[0]) || isNaN(p[1]) || isNaN(p[2])) return null;
    if (p.length > 3 && p[3] < 0.5) return null;
    return [Math.round(p[0]), Math.round(p[1]), Math.round(p[2])];
  }
  function named(value) {
    var d = document.createElement("div");
    d.style.color = value;
    if (!d.style.color || !document.body) return null;
    d.style.display = "none";
    document.body.appendChild(d);
    var c = getComputedStyle(d).color;
    d.remove();
    return parse(c);
  }
  function theme() {
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      var media = metas[i].getAttribute("media");
      if (!media || matchMedia(media).matches) return named(metas[i].getAttribute("content"));
    }
    return null;
  }
  function topEdge() {
    var el = document.elementFromPoint(Math.max(1, innerWidth / 2), 2);
    for (; el; el = el.parentElement) {
      var c = parse(getComputedStyle(el).backgroundColor);
      if (c) return c;
    }
    return [255, 255, 255];
  }
  try {
    var rgb = theme() || topEdge();
    var hex = rgb.map(function (n) { return ("0" + n.toString(16)).slice(-2); }).join("");
    var top = window.scrollY || (document.scrollingElement && document.scrollingElement.scrollTop) || 0;
    return hex + (top > 0 ? "/1" : "/0");
  } catch (e) {
    return "";
  }
})()"#;

/// Run in the page to find out whether it is wider than the window, so it spills past the edge.
/// Gives "1" when it is and "0" when it isn't.
#[cfg(target_os = "macos")]
const WIDE_SCRIPT: &str = r#"(function () {
  try {
    var root = document.documentElement;
    return root.scrollWidth > innerWidth + 2 ? "1" : "0";
  } catch (e) {
    return "";
  }
})()"#;

/// Where the layers go, as the view last asked.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Layout {
    /// The height of the header and address bar, in logical pixels.
    bar: f64,
    /// A menu or panel is open (or there is no page yet): the window's own web view fills the window.
    expanded: bool,
    /// A page is open, so its web view is shown.
    page: bool,
}

#[derive(Default)]
pub struct FloatBrowser {
    /// Whether the web view that exists was made asking for phone layouts.
    made_mobile: Mutex<bool>,
    /// What the page in front asks for, chosen per site in the view: Some(true) for phone layouts,
    /// Some(false) for desktop ones, None to follow the setting.
    phone: Mutex<Option<bool>>,
    /// The layout in use, or None when the view isn't open (the window's own web view is whole).
    layout: Mutex<Option<Layout>>,
}

/// Whether the browser may go to `url`: a blank page, a public http(s) page, or the inline
/// content (`about:srcdoc`, `blob:`) that pages build their own frames from. The check also
/// runs for frames inside a page, which would otherwise come up empty.
fn allowed(url: &str) -> bool {
    url == "about:blank"
        || url == "about:srcdoc"
        || url.starts_with("blob:http")
        || crate::browser::check_page_url(url).is_ok()
}

/// Six hex digits, nothing else.
#[cfg(any(target_os = "macos", test))]
fn is_hex_colour(text: &str) -> bool {
    text.len() == 6 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The page's top colour, and whether the page has been scrolled.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Tint {
    hex: String,
    scrolled: bool,
}

/// Reads what `TINT_SCRIPT` answers: six hex digits, "/", then 0 or 1.
#[cfg(any(target_os = "macos", test))]
fn parse_tint(answer: &str) -> Option<Tint> {
    let (hex, scrolled) = answer.split_once('/')?;
    if !is_hex_colour(hex) || !matches!(scrolled, "0" | "1") {
        return None;
    }
    Some(Tint {
        hex: hex.to_ascii_lowercase(),
        scrolled: scrolled == "1",
    })
}

/// Whether to ask sites for their phone layouts (the same setting the built-in browser uses).
fn wants_mobile(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let settings = state.settings.lock().ok().and_then(|s| s.load().ok());
    settings.is_some_and(|l| l.settings.tools.browser_mobile)
}

impl FloatBrowser {
    /// Whether to ask for phone layouts now: the view's choice for this site, else the setting.
    fn mobile(&self, app: &AppHandle) -> bool {
        let chosen = self.phone.lock().ok().and_then(|p| *p);
        chosen.unwrap_or_else(|| wants_mobile(app))
    }

    /// The web view, made on first use. `recheck` also looks at the phone-layout setting, which
    /// changes what the view calls itself (the next page it loads sees it); layout reports skip
    /// that, as they come often.
    fn webview(&self, app: &AppHandle, recheck: bool) -> Result<tauri::Webview, String> {
        if let Some(w) = app.get_webview(WEBVIEW) {
            if !recheck {
                return Ok(w);
            }
            let mobile = self.mobile(app);
            let Ok(mut made) = self.made_mobile.lock() else {
                return Ok(w);
            };
            if *made != mobile {
                *made = mobile;
                #[cfg(target_os = "macos")]
                {
                    let agent = if mobile { MOBILE_AGENT } else { DESKTOP_AGENT };
                    let _ =
                        w.with_webview(move |p| unsafe { mac::set_agent(p.inner().cast(), agent) });
                }
            }
            return Ok(w);
        }
        let mobile = self.mobile(app);
        if let Ok(mut m) = self.made_mobile.lock() {
            *m = mobile;
        }
        let window = app
            .get_window(WINDOW)
            .ok_or("The floating window isn't open, so the browser has nowhere to show")?;
        let blank = "about:blank".parse().map_err(|_| "internal: blank url")?;
        let loaded = app.clone();
        let builder =
            tauri::webview::WebviewBuilder::new(WEBVIEW, tauri::WebviewUrl::External(blank))
                .incognito(true)
                .user_agent(if mobile { MOBILE_AGENT } else { DESKTOP_AGENT })
                .on_navigation(|url| allowed(url.as_str()))
                // Page loads are the main frame's only, so a frame inside a page (an ad, say)
                // never changes the address bar.
                .on_page_load(move |_, payload| {
                    // The blank page it starts on isn't a page you opened.
                    if payload.url().as_str() != "about:blank" {
                        let _ = loaded.emit_to(WINDOW, EVENT, payload.url().as_str());
                    }
                });
        let webview = window
            .add_child(
                builder,
                tauri::LogicalPosition::new(0.0, 0.0),
                tauri::LogicalSize::new(1.0, 1.0),
            )
            .map_err(|e| format!("Couldn't open the browser: {e}"))?;
        // Hidden until the app says where it goes, so it never covers something else.
        let _ = webview.hide();
        // The window's own web view goes above it, so the bar can draw over the page.
        #[cfg(target_os = "macos")]
        if let Some(main) = app.get_webview(WINDOW) {
            let _ = main.with_webview(|p| unsafe { mac::raise(p.inner().cast()) });
        }
        Ok(webview)
    }
}

/// The view says how tall its bar is and whether a menu or panel is open. This puts the layers in
/// place and shows the page.
#[tauri::command]
pub fn float_browser_layout(
    app: AppHandle,
    state: tauri::State<'_, FloatBrowser>,
    bar: f64,
    expanded: bool,
    page: bool,
) -> Result<(), String> {
    if !bar.is_finite() {
        return Err("The bar's height isn't a number".into());
    }
    state.webview(&app, false)?;
    let layout = Layout {
        bar: bar.clamp(0.0, 2000.0),
        expanded,
        page,
    };
    if let Ok(mut current) = state.layout.lock() {
        *current = Some(layout);
    }
    apply(&app, Some(layout))
}

/// The view was left: hide the page (it keeps its page) and give the window's own web view the
/// whole window again.
#[tauri::command]
pub fn float_browser_hide(app: AppHandle, state: tauri::State<'_, FloatBrowser>) {
    if let Ok(mut current) = state.layout.lock() {
        *current = None;
    }
    if let Some(w) = app.get_webview(WEBVIEW) {
        let _ = w.hide();
    }
    let _ = apply(&app, None);
}

/// The window was resized, which stretches its web views: lay them out again.
pub fn on_resized(app: &AppHandle) {
    let Some(state) = app.try_state::<FloatBrowser>() else {
        return;
    };
    let layout = state.layout.lock().ok().and_then(|l| *l);
    if layout.is_some() {
        let _ = apply(app, layout);
    }
}

#[cfg(target_os = "macos")]
fn apply(app: &AppHandle, layout: Option<Layout>) -> Result<(), String> {
    if let Some(page) = app.get_webview(WEBVIEW) {
        page.with_webview(move |p| unsafe {
            let view = p.inner().cast();
            if let Some(l) = layout {
                mac::place_page(view, l);
            }
            mac::place_blur(view, layout);
        })
        .map_err(|e| e.to_string())?;
        if layout.is_some_and(|l| l.page) {
            page.show().map_err(|e| e.to_string())?;
        } else {
            page.hide().map_err(|e| e.to_string())?;
        }
    }
    if let Some(main) = app.get_webview(WINDOW) {
        main.with_webview(move |p| unsafe { mac::place_main(p.inner().cast(), layout) })
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Elsewhere the web view sits under the bar, and the window's own web view stays whole.
#[cfg(not(target_os = "macos"))]
fn apply(app: &AppHandle, layout: Option<Layout>) -> Result<(), String> {
    let (Some(page), Some(l), Some(window)) =
        (app.get_webview(WEBVIEW), layout, app.get_window(WINDOW))
    else {
        return Ok(());
    };
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let (w, h) = (
        f64::from(size.width) / scale,
        f64::from(size.height) / scale,
    );
    page.set_position(tauri::LogicalPosition::new(0.0, l.bar))
        .map_err(|e| e.to_string())?;
    page.set_size(tauri::LogicalSize::new(w.max(1.0), (h - l.bar).max(1.0)))
        .map_err(|e| e.to_string())?;
    if l.page && !l.expanded {
        page.show().map_err(|e| e.to_string())
    } else {
        page.hide().map_err(|e| e.to_string())
    }
}

/// The AppKit side of the layout. Everything here runs on the main thread, inside `with_webview`.
#[cfg(target_os = "macos")]
mod mac {
    use super::Layout;
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_app_kit::{
        NSUserInterfaceItemIdentification, NSView, NSVisualEffectBlendingMode,
        NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView, NSWindowOrderingMode,
    };
    use objc2_foundation::{MainThreadMarker, NSEdgeInsets, NSPoint, NSRect, NSSize, NSString};

    const BLUR_ID: &str = "lc-float-blur";

    /// A frame inside the view's parent that starts `top` points from its top edge. `height` of
    /// None runs to the bottom. The parent may or may not be flipped.
    unsafe fn frame(view: *mut AnyObject, top: f64, height: Option<f64>) -> Option<NSRect> {
        let parent: *mut AnyObject = msg_send![view, superview];
        if parent.is_null() {
            return None;
        }
        let bounds: NSRect = msg_send![parent, bounds];
        let flipped: bool = msg_send![parent, isFlipped];
        let whole = bounds.size.height;
        let top = top.clamp(0.0, whole);
        let room = (whole - top).max(1.0);
        let height = height.unwrap_or(room).clamp(1.0, room);
        let y = if flipped { top } else { whole - top - height };
        Some(NSRect::new(
            NSPoint::new(0.0, y),
            NSSize::new(bounds.size.width, height),
        ))
    }

    /// Whether web views here can let a page scroll under a bar (`obscuredContentInsets`).
    fn can_inset() -> bool {
        AnyClass::get(c"WKWebView").is_some_and(|class| {
            class
                .instance_method(objc2::sel!(setObscuredContentInsets:))
                .is_some()
        })
    }

    /// The page fills the window and scrolls under the bar; without the inset it starts below it.
    pub unsafe fn place_page(view: *mut AnyObject, l: Layout) {
        let inset = can_inset();
        let top = if inset { 0.0 } else { l.bar };
        if let Some(rect) = frame(view, top, None) {
            let _: () = msg_send![view, setFrame: rect];
        }
        if inset {
            let insets = NSEdgeInsets {
                top: l.bar,
                left: 0.0,
                bottom: 0.0,
                right: 0.0,
            };
            let _: () = msg_send![view, setObscuredContentInsets: insets];
        }
    }

    /// A blur of what is behind it inside the window, over the page and under the bar, so the page
    /// scrolling beneath the bar is blurred as it is under Safari's toolbar. A web view can't blur
    /// another view beneath it, but a native visual effect view can. It covers the bar's strip
    /// while a page shows, and is hidden otherwise.
    pub unsafe fn place_blur(page: *mut AnyObject, layout: Option<Layout>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let page_view = &*page.cast::<NSView>();
        let Some(parent) = page_view.superview() else {
            return;
        };
        let id = NSString::from_str(BLUR_ID);
        let existing = parent
            .subviews()
            .iter()
            .find(|v| v.identifier().is_some_and(|i| i.isEqualToString(&id)));
        let wanted = layout.filter(|l| l.page && !l.expanded);
        let Some(l) = wanted else {
            if let Some(v) = existing {
                v.setHidden(true);
            }
            return;
        };
        let blur = match existing {
            Some(v) => v,
            None => {
                let v = NSVisualEffectView::new(mtm);
                v.setIdentifier(Some(&id));
                v.setBlendingMode(NSVisualEffectBlendingMode::WithinWindow);
                v.setMaterial(NSVisualEffectMaterial::Popover);
                v.setState(NSVisualEffectState::Active);
                let v: Retained<NSView> = Retained::into_super(v);
                parent.addSubview_positioned_relativeTo(
                    &v,
                    NSWindowOrderingMode::Above,
                    Some(page_view),
                );
                v
            }
        };
        if let Some(rect) = frame(page, 0.0, Some(l.bar)) {
            blur.setFrame(rect);
        }
        blur.setHidden(false);
    }

    /// The window's own web view: the bar's strip while a page shows, otherwise the whole window.
    pub unsafe fn place_main(view: *mut AnyObject, layout: Option<Layout>) {
        let strip = layout.filter(|l| l.page && !l.expanded).map(|l| l.bar);
        if let Some(rect) = frame(view, 0.0, strip) {
            let _: () = msg_send![view, setFrame: rect];
        }
    }

    /// Sets what the web view calls itself, for the pages it loads from now on.
    pub unsafe fn set_agent(view: *mut AnyObject, agent: &str) {
        let agent = NSString::from_str(agent);
        let _: () = msg_send![view, setCustomUserAgent: &*agent];
    }

    /// Back, forward or reload.
    pub unsafe fn navigate(view: *mut AnyObject, action: &str) {
        match action {
            "back" => {
                let _: *mut AnyObject = msg_send![view, goBack];
            }
            "forward" => {
                let _: *mut AnyObject = msg_send![view, goForward];
            }
            _ => {
                let _: *mut AnyObject = msg_send![view, reload];
            }
        }
    }

    /// Moves a view above its siblings.
    pub unsafe fn raise(view: *mut AnyObject) {
        let parent: *mut AnyObject = msg_send![view, superview];
        // Held while it is taken out and put back, so it can't be freed in between.
        let keep = Retained::retain(view);
        if parent.is_null() || keep.is_none() {
            return;
        }
        let _: () = msg_send![
            parent,
            addSubview: view,
            positioned: NSWindowOrderingMode::Above,
            relativeTo: std::ptr::null_mut::<AnyObject>()
        ];
    }
}

/// Open a public http(s) page.
#[tauri::command]
pub fn float_browser_go(
    app: AppHandle,
    state: tauri::State<'_, FloatBrowser>,
    url: String,
) -> Result<(), String> {
    let checked = crate::browser::check_page_url(&url)?;
    let parsed: url::Url = checked
        .as_str()
        .parse()
        .map_err(|_| "That isn't a valid URL".to_string())?;
    state
        .webview(&app, true)?
        .navigate(parsed)
        .map_err(|e| e.to_string())
}

/// The address that searches for `query` with the engine chosen for this browser's address bar.
#[tauri::command]
pub fn float_browser_search(
    state: tauri::State<'_, AppState>,
    query: String,
) -> Result<String, String> {
    let web = state
        .settings
        .lock()
        .map_err(|_| "Couldn't read settings".to_string())?
        .load()
        .map_err(|e| format!("Couldn't read settings: {e}"))?
        .settings
        .web;
    crate::web::page_search_url(&web, &query)
}

/// Sets whether the browser asks sites for their phone layouts (`Some`), or goes back to the
/// setting (`None`), for the pages it loads from now on. Answers with what it will ask for.
#[tauri::command]
pub fn float_browser_agent(
    app: AppHandle,
    state: tauri::State<'_, FloatBrowser>,
    phone: Option<bool>,
) -> Result<bool, String> {
    if let Ok(mut chosen) = state.phone.lock() {
        *chosen = phone;
    }
    state.webview(&app, true)?;
    Ok(state.mobile(&app))
}

/// Back, forward or reload, on the page that is open.
#[tauri::command]
pub fn float_browser_nav(app: AppHandle, action: String) -> Result<(), String> {
    if !matches!(action.as_str(), "back" | "forward" | "reload") {
        return Err("Unknown browser action".into());
    }
    let Some(w) = app.get_webview(WEBVIEW) else {
        return Ok(());
    };
    // The web view does it itself, so a page can't get in the way by replacing `history`.
    #[cfg(target_os = "macos")]
    {
        w.with_webview(move |p| unsafe { mac::navigate(p.inner().cast(), &action) })
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let script = match action.as_str() {
            "back" => "history.back()",
            "forward" => "history.forward()",
            _ => "location.reload()",
        };
        w.eval(script).map_err(|e| e.to_string())
    }
}

/// The address of the page that is open, or None when nothing is (so the view can show it again).
#[tauri::command]
pub fn float_browser_url(app: AppHandle) -> Option<String> {
    let url = app.get_webview(WEBVIEW)?.url().ok()?;
    (url.as_str() != "about:blank").then(|| url.to_string())
}

/// The page's top colour and whether it has scrolled, or None when they can't be read (no page,
/// or not macOS).
#[tauri::command]
pub async fn float_browser_tint(app: AppHandle) -> Option<Tint> {
    #[cfg(target_os = "macos")]
    {
        let webview = app.get_webview(WEBVIEW)?;
        parse_tint(&evaluate(&webview, TINT_SCRIPT).await?)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}

/// Whether the page that is open is wider than the window, or None when that can't be read (no
/// page, or not macOS).
#[tauri::command]
pub async fn float_browser_wide(app: AppHandle) -> Option<bool> {
    #[cfg(target_os = "macos")]
    {
        let webview = app.get_webview(WEBVIEW)?;
        parse_wide(&evaluate(&webview, WIDE_SCRIPT).await?)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}

/// Reads what `WIDE_SCRIPT` answers.
#[cfg(any(target_os = "macos", test))]
fn parse_wide(answer: &str) -> Option<bool> {
    match answer {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    }
}

/// Runs a script in the page and gives back the string it answers with (None for anything else).
#[cfg(target_os = "macos")]
async fn evaluate(webview: &tauri::Webview, script: &'static str) -> Option<String> {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use objc2_foundation::NSString;
    use std::sync::Arc;

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    webview
        .with_webview(move |platform| {
            // SAFETY: this runs on the main thread with the web view's own WKWebView, which
            // outlives the call. The completion block copies what it needs before it returns.
            unsafe {
                let wk = platform.inner().cast::<AnyObject>();
                let source = NSString::from_str(script);
                let done =
                    block2::RcBlock::new(move |result: *mut AnyObject, _err: *mut AnyObject| {
                        let text = if result.is_null() {
                            None
                        } else {
                            // The page could change what its own functions return, so check
                            // that this really is a string before reading it as one.
                            let is_string: bool =
                                msg_send![result, isKindOfClass: objc2::class!(NSString)];
                            is_string.then(|| (*result.cast::<NSString>()).to_string())
                        };
                        if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                            let _ = tx.send(text);
                        }
                    });
                let _: () = msg_send![wk, evaluateJavaScript: &*source, completionHandler: &*done];
            }
        })
        .ok()?;
    tokio::time::timeout(std::time::Duration::from_secs(2), rx)
        .await
        .ok()?
        .ok()?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_blank_and_public_pages_are_allowed() {
        assert!(allowed("about:blank"));
        assert!(allowed("about:srcdoc"));
        assert!(allowed("blob:https://example.com/1234"));
        assert!(!allowed("blob:null/1234"));
        assert!(!allowed("data:text/html,hi"));
        assert!(allowed("https://example.com/a"));
        assert!(!allowed("http://localhost:1420"));
        assert!(!allowed("http://192.168.1.2"));
        assert!(!allowed("file:///etc/passwd"));
        assert!(!allowed("javascript:alert(1)"));
    }

    #[test]
    fn reads_the_colour_and_whether_the_page_scrolled() {
        let tint = |hex: &str, scrolled| {
            Some(Tint {
                hex: hex.into(),
                scrolled,
            })
        };
        assert_eq!(parse_tint("1F2021/0"), tint("1f2021", false));
        assert_eq!(parse_tint("5865f2/1"), tint("5865f2", true));
        assert_eq!(parse_tint("5865f2"), None);
        assert_eq!(parse_tint("5865f2/2"), None);
        assert_eq!(parse_tint("zzzzzz/0"), None);
        assert_eq!(parse_tint(""), None);
    }

    #[test]
    fn reads_whether_the_page_is_wider_than_the_window() {
        assert_eq!(parse_wide("1"), Some(true));
        assert_eq!(parse_wide("0"), Some(false));
        assert_eq!(parse_wide(""), None);
        assert_eq!(parse_wide("true"), None);
    }

    #[test]
    fn a_tint_is_six_hex_digits() {
        assert!(is_hex_colour("1f2021"));
        assert!(is_hex_colour("FFFFFF"));
        assert!(!is_hex_colour("fff"));
        assert!(!is_hex_colour("1f2021/../x"));
        assert!(!is_hex_colour("gggggg"));
    }
}
