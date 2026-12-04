//! The built-in browser: a pane of the system webview (WebKit on macOS) inside the app window.
//!
//! The browser tools (`browser.rs`) talk W3C WebDriver to Ladybird. Rather than write them twice,
//! this module answers the few WebDriver calls they use itself, on a loopback port, and carries
//! them out in a Tauri webview laid over the main window. The tools pick it when Settings › Integrations › Browser
//! is set to the built-in browser.
//!
//! - Only the calls the tools make are answered: new session, timeouts, url, title, one script,
//!   find element, click, clear and send keys. The model never supplies a script.
//! - The webview is incognito (no cookies or storage of the user's) and refuses to navigate to
//!   an address on the user's own computer or network, in any redirect too.
//! - The port is on 127.0.0.1 and every path starts with a random token, so a page loaded in the
//!   window (or any other program) can't drive the browser by guessing.
//! - Closing the pane in the app only hides it: the page stays, and the next page the assistant opens shows it again.

use async_trait::async_trait;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// The `program` the tools are given when the built-in browser is chosen. It is not a file.
pub const PROGRAM: &str = "builtin:webkit";

const SESSION: &str = "builtin";
const ELEMENT_KEY: &str = "element-6066-11e4-a52e-4f735466cecf";
const LOAD_TIMEOUT: Duration = Duration::from_secs(20);
const SCRIPT_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_REQUEST: usize = 256 * 1024;

/// What the shim needs from a browser window. A real one is [`WindowPane`]; tests use a fake.
#[async_trait]
pub trait Pane: Send + Sync + 'static {
    /// Go to `url` and wait for the page to finish loading (or give up after a while).
    async fn navigate(&self, url: &str) -> Result<(), String>;
    /// The address of the page now.
    async fn url(&self) -> Result<String, String>;
    /// Run `body` as a function body in the page and return what it returns, as JSON.
    async fn eval(&self, body: &str) -> Result<Value, String>;
    /// Close the window.
    async fn close(&self);
}

/// A WebDriver error the tools understand: `{"value": {"error": ..., "message": ...}}`.
fn failure(code: &str, message: &str) -> Value {
    json!({"value": {"error": code, "message": message}})
}

fn success(value: Value) -> Value {
    json!({"value": value})
}

/// What a page script is wrapped in, so a thrown error comes back as an answer, not a hang.
fn wrap(body: &str) -> String {
    format!(
        "(function(){{try{{return JSON.stringify({{ok:(function(){{{body}}})()}});}}catch(e){{return JSON.stringify({{err:String(e)}});}}}})()"
    )
}

/// Reads what `eval_with_callback` gave back: the script's own JSON, itself encoded as a string.
fn unwrap_answer(raw: &str) -> Result<Value, String> {
    let outer: Value =
        serde_json::from_str(raw).map_err(|_| "The page sent something unreadable")?;
    let inner = match outer {
        Value::String(s) => serde_json::from_str::<Value>(&s)
            .map_err(|_| "The page sent something unreadable".to_string())?,
        other => other,
    };
    if let Some(e) = inner.get("err").and_then(Value::as_str) {
        return Err(e.to_string());
    }
    Ok(inner.get("ok").cloned().unwrap_or(Value::Null))
}

/// The script that finds one element by CSS selector, or says why it can't.
fn find_script(selector: &str) -> String {
    let sel = serde_json::to_string(selector).unwrap_or_default();
    format!(
        "try{{return document.querySelector({sel})!==null?'found':'missing';}}catch(e){{return 'invalid';}}"
    )
}

fn click_script(selector: &str) -> String {
    let sel = serde_json::to_string(selector).unwrap_or_default();
    format!(
        "const el=document.querySelector({sel});if(!el)return 'missing';el.scrollIntoView({{block:'center'}});el.click();return 'ok';"
    )
}

fn clear_script(selector: &str) -> String {
    let sel = serde_json::to_string(selector).unwrap_or_default();
    format!(
        "const el=document.querySelector({sel});if(!el)return 'missing';el.focus();{SET_VALUE}set(el,'');return 'ok';"
    )
}

fn keys_script(selector: &str, text: &str) -> String {
    let sel = serde_json::to_string(selector).unwrap_or_default();
    let text = serde_json::to_string(text).unwrap_or_default();
    format!(
        "const el=document.querySelector({sel});if(!el)return 'missing';el.focus();{SET_VALUE}if(el.isContentEditable){{document.execCommand('insertText',false,{text});}}else{{set(el,(el.value||'')+{text});}}return 'ok';"
    )
}

/// Sets a field's value the way a user's typing would, so frameworks that watch for input events
/// (React, Vue) see it.
const SET_VALUE: &str = "const set=(el,v)=>{if(el.isContentEditable){el.textContent=v;}else{const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const d=Object.getOwnPropertyDescriptor(proto,'value');if(d&&d.set)d.set.call(el,v);else el.value=v;}el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};";

struct Shim {
    pane: Arc<dyn Pane>,
    token: String,
    /// Element ids handed out, by the selector each stands for.
    elements: Mutex<HashMap<String, String>>,
}

impl Shim {
    fn element(&self, id: &str) -> Option<String> {
        self.elements.lock().ok()?.get(id).cloned()
    }

    fn remember(&self, selector: &str) -> String {
        let Ok(mut map) = self.elements.lock() else {
            return String::new();
        };
        let id = format!("e{}", map.len() + 1);
        map.insert(id.clone(), selector.to_string());
        id
    }

    async fn answer(&self, method: &str, path: &str, body: &Value) -> Value {
        let Some(rest) = path.strip_prefix(&format!("/{}", self.token)) else {
            return failure("unknown command", "No such address");
        };
        match (method, rest) {
            ("GET", "/status") => return success(json!({"ready": true, "message": ""})),
            ("POST", "/session") => {
                return success(json!({"sessionId": SESSION, "capabilities": {}}));
            }
            _ => {}
        }
        let Some(rest) = rest.strip_prefix(&format!("/session/{SESSION}")) else {
            return failure("invalid session id", "Unknown session");
        };
        match (method, rest) {
            ("DELETE", "") => {
                self.pane.close().await;
                if let Ok(mut m) = self.elements.lock() {
                    m.clear();
                }
                success(Value::Null)
            }
            ("POST", "/timeouts") => success(Value::Null),
            ("GET", "/url") => match self.pane.url().await {
                Ok(u) => success(json!(u)),
                Err(e) => failure("unknown error", &e),
            },
            ("POST", "/url") => {
                let url = body.get("url").and_then(Value::as_str).unwrap_or("");
                match self.pane.navigate(url).await {
                    Ok(()) => success(Value::Null),
                    Err(e) => failure("unknown error", &e),
                }
            }
            ("GET", "/title") => match self.pane.eval("return document.title;").await {
                Ok(t) => success(t),
                Err(e) => failure("unknown error", &e),
            },
            ("POST", "/execute/sync") => {
                let script = body.get("script").and_then(Value::as_str).unwrap_or("");
                match self.pane.eval(script).await {
                    Ok(v) => success(v),
                    Err(e) => failure("javascript error", &e),
                }
            }
            ("POST", "/element") => {
                let selector = body.get("value").and_then(Value::as_str).unwrap_or("");
                match self.pane.eval(&find_script(selector)).await {
                    Ok(Value::String(s)) if s == "found" => {
                        success(json!({ELEMENT_KEY: self.remember(selector)}))
                    }
                    Ok(Value::String(s)) if s == "invalid" => {
                        failure("invalid selector", "The selector isn't valid")
                    }
                    Ok(_) => failure("no such element", "Nothing matches"),
                    Err(e) => failure("unknown error", &e),
                }
            }
            (m, r) if r.starts_with("/element/") => {
                let mut parts = r.trim_start_matches("/element/").splitn(2, '/');
                let id = parts.next().unwrap_or("");
                let action = parts.next().unwrap_or("");
                let Some(selector) = self.element(id) else {
                    return failure("stale element reference", "Unknown element");
                };
                let script = match (m, action) {
                    ("POST", "click") => click_script(&selector),
                    ("POST", "clear") => clear_script(&selector),
                    ("POST", "value") => keys_script(
                        &selector,
                        body.get("text").and_then(Value::as_str).unwrap_or(""),
                    ),
                    ("GET", "property/value") => {
                        let sel = serde_json::to_string(&selector).unwrap_or_default();
                        format!("const el=document.querySelector({sel});return el?el.value:null;")
                    }
                    _ => return failure("unknown command", "Not supported"),
                };
                match self.pane.eval(&script).await {
                    Ok(Value::String(s)) if s == "missing" => {
                        failure("stale element reference", "The element is gone")
                    }
                    Ok(Value::String(s)) if s == "ok" => success(Value::Null),
                    Ok(other) => success(other),
                    Err(e) => failure("unknown error", &e),
                }
            }
            _ => failure("unknown command", "Not supported"),
        }
    }
}

/// Reads one HTTP request: its method, path and JSON body.
async fn read_request(stream: &mut TcpStream) -> Option<(String, String, Value)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let (head_end, length) = loop {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.len() > MAX_REQUEST {
            return None;
        }
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
            let length = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length:"))
                .and_then(|v| v.trim().parse::<usize>().ok())
                .unwrap_or(0);
            break (end + 4, length);
        }
    };
    while buf.len() < head_end + length {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.len() > MAX_REQUEST {
            return None;
        }
    }
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut first = head.lines().next()?.split(' ');
    let method = first.next()?.to_string();
    let path = first.next()?.to_string();
    let body = serde_json::from_slice(&buf[head_end..head_end + length]).unwrap_or(Value::Null);
    Some((method, path, body))
}

async fn handle(shim: Arc<Shim>, mut stream: TcpStream) {
    let Some((method, path, body)) = read_request(&mut stream).await else {
        return;
    };
    let answer = shim.answer(&method, &path, &body).await.to_string();
    let reply = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}",
        answer.len()
    );
    let _ = stream.write_all(reply.as_bytes()).await;
    let _ = stream.shutdown().await;
}

/// Bind a loopback port now and return the base address the tools attach to. The server runs on
/// the async runtime once [`Bound::serve`] is called.
pub struct Bound {
    listener: std::net::TcpListener,
    pub base: String,
    token: String,
}

pub fn bind() -> Result<Bound, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = crate::mcp_bridge::random_token().map_err(|e| e.to_string())?;
    Ok(Bound {
        listener,
        base: format!("http://127.0.0.1:{port}/{token}"),
        token,
    })
}

impl Bound {
    /// Answer WebDriver calls with `pane` until the app quits. Call from the async runtime.
    pub fn serve(self, pane: Arc<dyn Pane>) {
        let shim = Arc::new(Shim {
            pane,
            token: self.token,
            elements: Mutex::new(HashMap::new()),
        });
        tauri::async_runtime::spawn(async move {
            let Ok(listener) = TcpListener::from_std(self.listener) else {
                return;
            };
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    continue;
                };
                tokio::spawn(handle(shim.clone(), stream));
            }
        });
    }
}

// ---- the pane --------------------------------------------------------------------------

/// The browser pane: a webview inside the main window, laid over the empty space the app keeps
/// for it (`BrowserPane.svelte` reports where that is).
pub struct WindowPane<R: tauri::Runtime> {
    app: tauri::AppHandle<R>,
    /// Counts finished page loads, so a navigation can wait for the next one.
    loads: tokio::sync::watch::Sender<u64>,
    /// Where the app's pane space was last reported, in the window's logical pixels.
    bounds: Mutex<Option<(f64, f64, f64, f64)>>,
    /// Whether to ask sites for their phone layouts (a setting, read each time a page opens).
    mobile: Box<dyn Fn() -> bool + Send + Sync>,
    /// Whether the web view that exists was made asking for phone layouts.
    made_mobile: Mutex<bool>,
}

/// What the web view calls itself when phone layouts are wanted.
const MOBILE_AGENT: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const LABEL: &str = "browser";
const MAIN: &str = "main";
/// Told to the main window when the assistant opens a page (or the browser is closed).
const EVENT: &str = "browser-pane";

impl<R: tauri::Runtime> WindowPane<R> {
    pub fn new(
        app: tauri::AppHandle<R>,
        mobile: impl Fn() -> bool + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Self {
            app,
            loads: tokio::sync::watch::channel(0).0,
            bounds: Mutex::new(None),
            mobile: Box::new(mobile),
            made_mobile: Mutex::new(false),
        })
    }

    fn webview(&self) -> Result<tauri::Webview<R>, String> {
        use tauri::Manager;
        let mobile = (self.mobile)();
        if let Some(w) = self.app.get_webview(LABEL) {
            // The setting was changed since this web view was made: make a new one.
            if self.made_mobile.lock().is_ok_and(|m| *m == mobile) {
                return Ok(w);
            }
            let _ = w.close();
        }
        if let Ok(mut m) = self.made_mobile.lock() {
            *m = mobile;
        }
        let window = self
            .app
            .get_window(MAIN)
            .ok_or("The main window isn't open, so the browser has nowhere to show")?;
        let loads = self.loads.clone();
        let blank = "about:blank".parse().map_err(|_| "internal: blank url")?;
        let (x, y, w, h) = self
            .bounds
            .lock()
            .ok()
            .and_then(|b| *b)
            .unwrap_or((0.0, 0.0, 1.0, 1.0));
        let mut builder =
            tauri::webview::WebviewBuilder::new(LABEL, tauri::WebviewUrl::External(blank))
                .incognito(true);
        if mobile {
            builder = builder.user_agent(MOBILE_AGENT);
        }
        let builder = builder
            .on_navigation(|url| allowed(url.as_str()))
            .on_page_load(move |_, payload| {
                if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                    loads.send_modify(|n| *n += 1);
                }
            });
        let webview = window
            .add_child(
                builder,
                tauri::LogicalPosition::new(x, y),
                tauri::LogicalSize::new(w.max(1.0), h.max(1.0)),
            )
            .map_err(|e| format!("Couldn't open the browser: {e}"))?;
        // Hidden until the app says where it goes, so it never covers something else.
        let _ = webview.hide();
        Ok(webview)
    }

    /// The app reports where the pane space is: put the browser there and show it.
    pub fn set_bounds(&self, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
        use tauri::Manager;
        if let Ok(mut b) = self.bounds.lock() {
            *b = Some((x, y, width, height));
        }
        let Some(webview) = self.app.get_webview(LABEL) else {
            return Ok(());
        };
        webview
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
        webview
            .set_size(tauri::LogicalSize::new(width.max(1.0), height.max(1.0)))
            .map_err(|e| e.to_string())?;
        webview.show().map_err(|e| e.to_string())
    }

    /// The pane was closed in the app (or the app left the screen it lives on): hide the browser.
    /// It keeps its page, and shows again the next time the assistant opens one.
    pub fn hide(&self) {
        use tauri::Manager;
        if let Some(w) = self.app.get_webview(LABEL) {
            let _ = w.hide();
        }
    }

    fn tell(&self, open: bool) {
        use tauri::Emitter;
        let _ = self.app.emit_to(MAIN, EVENT, json!({"open": open}));
    }
}

/// Whether the browser may go to `url`: a blank page, or a public http(s) page.
fn allowed(url: &str) -> bool {
    url == "about:blank" || crate::browser::check_page_url(url).is_ok()
}

#[async_trait]
impl<R: tauri::Runtime> Pane for WindowPane<R> {
    async fn navigate(&self, url: &str) -> Result<(), String> {
        if !allowed(url) {
            return Err("That address can't be opened".into());
        }
        let parsed = url
            .parse()
            .map_err(|_| "That isn't a valid URL".to_string())?;
        let webview = self.webview()?;
        let mut seen = self.loads.subscribe();
        seen.borrow_and_update();
        webview.navigate(parsed).map_err(|e| e.to_string())?;
        // Make room for it: the app shows the pane and reports where, and that shows the browser.
        self.tell(true);
        // A page that never finishes loading still answers after a while; the tools read what is there.
        let _ = tokio::time::timeout(LOAD_TIMEOUT, seen.changed()).await;
        Ok(())
    }

    async fn url(&self) -> Result<String, String> {
        Ok(self
            .webview()?
            .url()
            .map_err(|e| e.to_string())?
            .to_string())
    }

    async fn eval(&self, body: &str) -> Result<Value, String> {
        let webview = self.webview()?;
        let (tx, rx) = tokio::sync::oneshot::channel::<String>();
        let tx = Mutex::new(Some(tx));
        webview
            .eval_with_callback(wrap(body), move |answer| {
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(answer);
                }
            })
            .map_err(|e| e.to_string())?;
        let raw = tokio::time::timeout(SCRIPT_TIMEOUT, rx)
            .await
            .map_err(|_| "The page didn't answer in time".to_string())?
            .map_err(|_| "The page didn't answer".to_string())?;
        unwrap_answer(&raw)
    }

    async fn close(&self) {
        use tauri::Manager;
        if let Some(w) = self.app.get_webview(LABEL) {
            let _ = w.close();
        }
        self.tell(false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pane that records what it is asked and answers from a script.
    struct Fake {
        asked: Mutex<Vec<String>>,
        answer: Mutex<Value>,
        url: Mutex<String>,
        closed: Mutex<bool>,
    }

    impl Fake {
        fn new(answer: Value) -> Arc<Self> {
            Arc::new(Self {
                asked: Mutex::new(vec![]),
                answer: Mutex::new(answer),
                url: Mutex::new("about:blank".into()),
                closed: Mutex::new(false),
            })
        }
    }

    #[async_trait]
    impl Pane for Fake {
        async fn navigate(&self, url: &str) -> Result<(), String> {
            *self.url.lock().unwrap() = url.to_string();
            Ok(())
        }
        async fn url(&self) -> Result<String, String> {
            Ok(self.url.lock().unwrap().clone())
        }
        async fn eval(&self, body: &str) -> Result<Value, String> {
            self.asked.lock().unwrap().push(body.to_string());
            Ok(self.answer.lock().unwrap().clone())
        }
        async fn close(&self) {
            *self.closed.lock().unwrap() = true;
        }
    }

    fn shim(pane: Arc<Fake>) -> Shim {
        Shim {
            pane,
            token: "tok".into(),
            elements: Mutex::new(HashMap::new()),
        }
    }

    #[tokio::test]
    async fn a_wrong_token_is_refused() {
        let s = shim(Fake::new(Value::Null));
        let a = s.answer("GET", "/nope/status", &Value::Null).await;
        assert_eq!(a["value"]["error"], "unknown command");
        let a = s.answer("GET", "/tok/status", &Value::Null).await;
        assert_eq!(a["value"]["ready"], true);
    }

    #[tokio::test]
    async fn a_session_opens_navigates_and_closes() {
        let pane = Fake::new(json!("A title"));
        let s = shim(pane.clone());
        let made = s.answer("POST", "/tok/session", &json!({})).await;
        assert_eq!(made["value"]["sessionId"], SESSION);
        s.answer(
            "POST",
            "/tok/session/builtin/url",
            &json!({"url": "https://example.com/"}),
        )
        .await;
        let now = s
            .answer("GET", "/tok/session/builtin/url", &Value::Null)
            .await;
        assert_eq!(now["value"], "https://example.com/");
        let title = s
            .answer("GET", "/tok/session/builtin/title", &Value::Null)
            .await;
        assert_eq!(title["value"], "A title");
        s.answer("DELETE", "/tok/session/builtin", &Value::Null)
            .await;
        assert!(*pane.closed.lock().unwrap());
    }

    #[tokio::test]
    async fn an_element_is_found_by_selector_and_clicked() {
        let pane = Fake::new(json!("found"));
        let s = shim(pane.clone());
        let found = s
            .answer(
                "POST",
                "/tok/session/builtin/element",
                &json!({"using": "css selector", "value": "#go"}),
            )
            .await;
        let id = found["value"][ELEMENT_KEY].as_str().unwrap().to_string();
        *pane.answer.lock().unwrap() = json!("ok");
        let clicked = s
            .answer(
                "POST",
                &format!("/tok/session/builtin/element/{id}/click"),
                &json!({}),
            )
            .await;
        assert_eq!(clicked["value"], Value::Null);
        let asked = pane.asked.lock().unwrap().clone();
        assert!(asked.last().unwrap().contains("\"#go\""));
        assert!(asked.last().unwrap().contains(".click()"));
    }

    #[tokio::test]
    async fn a_missing_or_invalid_selector_is_told_apart() {
        let pane = Fake::new(json!("missing"));
        let s = shim(pane.clone());
        let a = s
            .answer(
                "POST",
                "/tok/session/builtin/element",
                &json!({"value": "#x"}),
            )
            .await;
        assert_eq!(a["value"]["error"], "no such element");
        *pane.answer.lock().unwrap() = json!("invalid");
        let a = s
            .answer(
                "POST",
                "/tok/session/builtin/element",
                &json!({"value": "##"}),
            )
            .await;
        assert_eq!(a["value"]["error"], "invalid selector");
    }

    #[tokio::test]
    async fn a_selector_with_quotes_stays_inside_its_string() {
        let pane = Fake::new(json!("found"));
        let s = shim(pane.clone());
        s.answer(
            "POST",
            "/tok/session/builtin/element",
            &json!({"value": "a[title=\"x\"]');alert(1);('"}),
        )
        .await;
        let asked = pane.asked.lock().unwrap().clone();
        assert!(asked[0].contains(r#"querySelector("a[title=\"x\"]');alert(1);('")"#));
    }

    #[test]
    fn an_answer_is_unwrapped_from_its_double_encoding() {
        let inner = json!({"ok": {"title": "T"}}).to_string();
        let raw = serde_json::to_string(&inner).unwrap();
        assert_eq!(unwrap_answer(&raw).unwrap()["title"], "T");
        let thrown = serde_json::to_string(&json!({"err": "boom"}).to_string()).unwrap();
        assert_eq!(unwrap_answer(&thrown).unwrap_err(), "boom");
        assert!(unwrap_answer("not json").is_err());
    }

    #[test]
    fn only_public_pages_are_allowed() {
        assert!(allowed("about:blank"));
        assert!(allowed("https://example.com/a"));
        assert!(!allowed("http://localhost:8080/"));
        assert!(!allowed("http://192.168.1.2/"));
        assert!(!allowed("file:///etc/passwd"));
    }

    #[tokio::test]
    async fn the_server_answers_over_a_socket() {
        let bound = bind().unwrap();
        let base = bound.base.clone();
        bound.serve(Fake::new(Value::Null));
        let client = reqwest::Client::new();
        let body = client
            .get(format!("{base}/status"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["value"]["ready"], true);
        let denied = client
            .get(base.rsplit_once('/').unwrap().0.to_string() + "/wrong/status")
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(denied.contains("unknown command"));
    }
}
