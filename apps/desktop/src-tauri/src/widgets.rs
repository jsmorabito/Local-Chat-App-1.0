//! Widgets (docs/decisions.md D18): folders under `<config dir>/widgets/<id>/` with a
//! `widget.json` and a web page. A widget shows in a sandboxed iframe whose files this module
//! serves over the `widget://` scheme with a CSP that gives it no network. It reads data only
//! through MCP tools the user granted it, and every check is here or in the gate, not in the page.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

pub const SCHEME: &str = "widget";
const MANIFEST: &str = "widget.json";
const GRANTS_FILE: &str = "grants.json";
const HIDDEN_FILE: &str = "hidden-prompts.json";
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// One MCP tool a widget uses: the connector it comes from (its name in Settings › Integrations,
/// or its id; any case) and the server's own name for the tool.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ToolRef {
    pub connection: String,
    pub tool: String,
}

/// How big a widget would like to be on the Dashboard, in grid columns (of 12) and rows. The
/// Dashboard keeps it within bounds, and the user can resize it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Size {
    pub cols: u32,
    pub rows: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub version: String,
    /// The page to show, relative to the widget's folder.
    pub entry: String,
    #[serde(default)]
    pub tools: Vec<ToolRef>,
    /// The size to start at on the Dashboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<Size>,
}

/// Lowercase letters, digits and `-`, so an id is safe as a folder name and in a URL.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-')
}

macro_rules! example {
    ($widget:literal, $file:literal) => {
        (
            $file,
            include_str!(concat!(
                "../../../../examples/widgets/",
                $widget,
                "/",
                $file
            )),
        )
    };
}

/// The widgets the app can add for you, from `examples/widgets/`.
const STARTERS: [(&str, &[(&str, &str)]); 2] = [
    (
        "calendar",
        &[
            example!("calendar", "widget.json"),
            example!("calendar", "index.html"),
            example!("calendar", "widget.js"),
            example!("calendar", "events.js"),
            example!("calendar", "host.js"),
            example!("calendar", "widget.css"),
        ],
    ),
    (
        "active-projects",
        &[
            example!("active-projects", "widget.json"),
            example!("active-projects", "index.html"),
            example!("active-projects", "widget.js"),
            example!("active-projects", "host.js"),
            example!("active-projects", "widget.css"),
        ],
    ),
];

/// Adds the starter widgets to `dir` (all of them, or `only` the one named), leaving alone any folder already there. They get no access:
/// each one still waits for you to allow its tools. A second workspace of a service, such as
/// "Linear (Work)", is only listed if you have a connector by that name (`connectors`).
pub fn add_starters(dir: &Path, connectors: &[String], only: Option<&str>) -> Result<(), String> {
    for (id, files) in STARTERS {
        if only.is_some_and(|name| name != id) {
            continue;
        }
        let folder = dir.join(id);
        if folder.exists() {
            continue;
        }
        let failed = |e: std::io::Error| format!("Couldn't add {id}: {e}");
        fs::create_dir_all(&folder).map_err(failed)?;
        for (name, text) in files {
            let text = if *name == MANIFEST {
                let mut manifest: Manifest =
                    serde_json::from_str(text).map_err(|e| format!("Couldn't add {id}: {e}"))?;
                manifest.tools.retain(|t| {
                    !t.connection.contains('(')
                        || connectors
                            .iter()
                            .any(|c| c.eq_ignore_ascii_case(&t.connection))
                });
                serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?
            } else {
                (*text).to_string()
            };
            fs::write(folder.join(name), text).map_err(failed)?;
        }
    }
    Ok(())
}

/// A connector's answer as a view can read it. Some servers put a line of plain text before their
/// JSON (Apple Calendar's starts "Read calendar events."), and a view that parses the whole answer
/// then finds nothing. When the lines after such text are JSON, this is those lines; anything
/// else is left as it is. Only widgets and the floating window get this, not the model.
pub fn data_only(text: String) -> String {
    let is_json = |s: &str| {
        s.starts_with(['{', '[']) && serde_json::from_str::<serde::de::IgnoredAny>(s).is_ok()
    };
    if is_json(text.trim_start()) {
        return text;
    }
    let start = text
        .match_indices('\n')
        .map(|(at, _)| at + 1)
        .find(|&at| is_json(&text[at..]));
    match start {
        Some(at) => text[at..].to_string(),
        None => text,
    }
}

/// The calendars you chose not to show in views (the `calendarsHidden` setting), by name.
pub fn hidden_calendars(settings: &crate::settings::Settings) -> Vec<String> {
    settings
        .extra
        .get("calendarsHidden")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Events with those of a hidden calendar left out, for what views read. Apple Calendar answers
/// with `{ "records": [{ "calendar": "Work", ... }] }`; anything else is left as it is.
pub fn without_calendars(tool: &str, text: String, hidden: &[String]) -> String {
    if tool != "calendar_events" || hidden.is_empty() {
        return text;
    }
    let Ok(mut answer) = serde_json::from_str::<serde_json::Value>(&text) else {
        return text;
    };
    let Some(records) = answer.get_mut("records").and_then(|r| r.as_array_mut()) else {
        return text;
    };
    records.retain(|event| {
        event
            .get("calendar")
            .and_then(|c| c.as_str())
            .is_none_or(|name| !hidden.iter().any(|h| h == name))
    });
    answer.to_string()
}

pub fn widgets_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("widgets")
}

/// The path inside a widget's folder, or `None` for anything that could leave it.
fn relative(rel: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for part in Path::new(rel).components() {
        match part {
            Component::Normal(p) if !p.to_string_lossy().starts_with('.') => out.push(p),
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

fn read_manifest(dir: &Path, folder: &str) -> Result<Manifest, String> {
    let text = fs::read_to_string(dir.join(folder).join(MANIFEST))
        .map_err(|e| format!("{folder}: can't read {MANIFEST}: {e}"))?;
    let m: Manifest = serde_json::from_str(&text)
        .map_err(|e| format!("{folder}: {MANIFEST} isn't valid: {e}"))?;
    if !valid_id(&m.id) || m.id != folder {
        return Err(format!(
            "{folder}: the id must be the folder's name, in lowercase letters, digits and dashes"
        ));
    }
    if relative(&m.entry).is_none() {
        return Err(format!(
            "{folder}: \"entry\" must be a file inside the folder"
        ));
    }
    Ok(m)
}

/// Every widget in the folder, and a line for each one that couldn't be loaded.
pub fn load_all(dir: &Path) -> (Vec<Manifest>, Vec<String>) {
    let mut found = Vec::new();
    let mut problems = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return (found, problems);
    };
    let mut folders: Vec<String> = entries
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .collect();
    folders.sort();
    for folder in folders {
        match read_manifest(dir, &folder) {
            Ok(m) => found.push(m),
            Err(e) => problems.push(e),
        }
    }
    (found, problems)
}

pub fn load_one(dir: &Path, id: &str) -> Result<Manifest, String> {
    if !valid_id(id) {
        return Err("That isn't a widget id".into());
    }
    read_manifest(dir, id)
}

pub struct Served {
    pub status: u16,
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "woff2" => "font/woff2",
        _ => "text/plain; charset=utf-8",
    }
}

fn failure(status: u16) -> Served {
    Served {
        status,
        content_type: "text/plain; charset=utf-8",
        body: Vec::new(),
    }
}

/// The origin a request came from, such as `widget://localhost`, if it is a plain one. It names
/// the widget's own files in the CSP: `'self'` isn't reliable for a custom scheme in every
/// webview, and an origin is easy to check.
pub fn origin_of(scheme: Option<&str>, authority: Option<&str>) -> Option<String> {
    let plain = |s: &str| {
        !s.is_empty()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b':'))
    };
    let (scheme, authority) = (scheme?, authority?);
    (plain(scheme) && plain(authority)).then(|| format!("{scheme}://{authority}"))
}

/// The response headers every widget file gets. The CSP gives the page its own folder and
/// nothing else: no network, no other origins.
pub fn headers(origin: &str) -> Vec<(&'static str, String)> {
    let csp = format!(
        "default-src 'none'; script-src {origin}; style-src {origin} 'unsafe-inline'; \
         img-src {origin} data:; font-src {origin}; frame-ancestors *"
    );
    vec![
        ("Content-Security-Policy", csp),
        ("X-Content-Type-Options", "nosniff".into()),
        // A widget's files are edited in place, and a webview that keeps an old copy would run an
        // old page against the new manifest and grants.
        ("Cache-Control", "no-store".into()),
        // Needed for module scripts: the sandboxed page has an opaque origin.
        ("Access-Control-Allow-Origin", "*".into()),
    ]
}

/// `%XX` escapes turned back into text, or `None` for a broken escape or bytes that aren't UTF-8.
pub(crate) fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The file for a request path like `/<id>/index.html`. Only files inside an installed
/// widget's folder are served: no `..`, no hidden files, no links that lead outside it.
pub fn serve(dir: &Path, request_path: &str) -> Served {
    // Decoded once, then checked like any other path, so `%2e%2e` is `..` and is refused, and
    // `%252e` is just a file name with a percent sign in it.
    let Some(decoded) = percent_decode(request_path) else {
        return failure(400);
    };
    if decoded.contains('\\') || decoded.contains('\0') {
        return failure(400);
    }
    let trimmed = decoded.trim_start_matches('/');
    let Some((id, rel)) = trimmed.split_once('/') else {
        return failure(404);
    };
    if load_one(dir, id).is_err() {
        return failure(404);
    }
    let Some(rel) = relative(rel) else {
        return failure(400);
    };
    let root = match dir.join(id).canonicalize() {
        Ok(r) => r,
        Err(_) => return failure(404),
    };
    let Ok(file) = root.join(&rel).canonicalize() else {
        return failure(404);
    };
    if !file.starts_with(&root) || !file.is_file() {
        return failure(404);
    }
    match fs::metadata(&file) {
        Ok(m) if m.len() <= MAX_FILE => {}
        _ => return failure(413),
    }
    match fs::read(&file) {
        Ok(body) => Served {
            status: 200,
            content_type: content_type(&file),
            body,
        },
        Err(_) => failure(404),
    }
}

/// The tools the user has approved, by widget id. Kept in the app's config folder, not in the
/// widget's own folder, so a widget (or a copy of it) can't grant itself anything.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Grants(BTreeMap<String, Vec<ToolRef>>);

impl Grants {
    pub fn load(dir: &Path) -> Grants {
        fs::read_to_string(dir.join(GRANTS_FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn of(&self, id: &str) -> &[ToolRef] {
        self.0.get(id).map(Vec::as_slice).unwrap_or(&[])
    }

    /// Replaces a widget's grants with `tools`, keeping only ones its manifest declares.
    pub fn set(&mut self, manifest: &Manifest, tools: Vec<ToolRef>) {
        let mut allowed: Vec<ToolRef> = tools
            .into_iter()
            .filter(|t| manifest.tools.contains(t))
            .collect();
        allowed.sort();
        allowed.dedup();
        if allowed.is_empty() {
            self.0.remove(&manifest.id);
        } else {
            self.0.insert(manifest.id.clone(), allowed);
        }
    }

    pub fn save(&self, dir: &Path) -> Result<(), String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        crate::fsutil::write_private_atomic(&dir.join(GRANTS_FILE), text.as_bytes())
            .map_err(|e| e.to_string())
    }
}

/// Whether the call is one the widget declared and the user granted.
pub fn may_call(manifest: &Manifest, grants: &Grants, call: &ToolRef) -> Result<(), String> {
    if !manifest.tools.contains(call) {
        return Err(format!(
            "{} doesn't declare the tool {} on {}",
            manifest.name, call.tool, call.connection
        ));
    }
    if !grants.of(&manifest.id).contains(call) {
        return Err(format!(
            "You haven't allowed {} to use {} on {}",
            manifest.name, call.tool, call.connection
        ));
    }
    Ok(())
}

/// The gate's name for a widget's tool. The connection is a saved connector's name or id, in any
/// case (the app refuses two names that differ only by case), and MCP tool names are built from
/// the connector's *name* (`mcp.rs`), so an id has to be turned into it.
pub fn qualified_for(
    servers: &[crate::settings::McpServerConfig],
    call: &ToolRef,
) -> Option<String> {
    let server = servers
        .iter()
        .find(|s| s.id == call.connection || s.name.eq_ignore_ascii_case(&call.connection))?;
    Some(crate::mcp::qualified_name(&server.name, &call.tool))
}

/// Grants are read, changed and written back as a whole; two changes at once would lose one.
pub static GRANTS_LOCK: Mutex<()> = Mutex::new(());

/// The connect prompts the user has hidden: for each widget, the connectors whose "Connect" card it
/// no longer shows. Only the card is hidden; the widget still lists the connector and can be used
/// with the others, and Settings › Widgets turns the card back on.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct HiddenPrompts(BTreeMap<String, Vec<String>>);

impl HiddenPrompts {
    pub fn load(dir: &Path) -> HiddenPrompts {
        fs::read_to_string(dir.join(HIDDEN_FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn is_hidden(&self, widget_id: &str, connection: &str) -> bool {
        self.0
            .get(widget_id)
            .is_some_and(|list| list.iter().any(|c| c == connection))
    }

    /// Hides or shows the card for one of the connectors the widget declares; anything else is
    /// ignored, so the file can't grow with names that mean nothing.
    pub fn set(&mut self, manifest: &Manifest, connection: &str, hidden: bool) {
        if !manifest.tools.iter().any(|t| t.connection == connection) {
            return;
        }
        let list = self.0.entry(manifest.id.clone()).or_default();
        list.retain(|c| c != connection);
        if hidden {
            list.push(connection.to_string());
            list.sort();
        }
        if list.is_empty() {
            self.0.remove(&manifest.id);
        }
    }

    pub fn save(&self, dir: &Path) -> Result<(), String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let text = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        crate::fsutil::write_private_atomic(&dir.join(HIDDEN_FILE), text.as_bytes())
            .map_err(|e| e.to_string())
    }
}

/// Changes to the hidden prompts are read, changed and written back as a whole too.
pub static HIDDEN_LOCK: Mutex<()> = Mutex::new(());

/// Most calls a widget may have running at once, and most it may start in a second. A loop in a
/// widget can't hammer a connector with calls you never saw.
const MAX_IN_FLIGHT: usize = 4;
const MAX_PER_SECOND: usize = 20;

#[derive(Default)]
struct Usage {
    in_flight: usize,
    started: VecDeque<Instant>,
}

#[derive(Default)]
pub struct Limiter {
    usage: Mutex<HashMap<String, Usage>>,
}

pub static LIMITER: LazyLock<Limiter> = LazyLock::new(Limiter::default);

/// Held while a call runs; dropping it frees the slot.
pub struct Permit {
    limiter: &'static Limiter,
    id: String,
}

impl Drop for Permit {
    fn drop(&mut self) {
        if let Ok(mut all) = self.limiter.usage.lock() {
            if let Some(u) = all.get_mut(&self.id) {
                u.in_flight = u.in_flight.saturating_sub(1);
            }
        }
    }
}

impl Limiter {
    /// Takes a slot for a call by widget `id` at time `now`, or says to wait.
    pub fn start(&'static self, id: &str, now: Instant) -> Result<Permit, String> {
        let mut all = self
            .usage
            .lock()
            .map_err(|_| "internal lock poisoned".to_string())?;
        let u = all.entry(id.to_string()).or_default();
        while u
            .started
            .front()
            .is_some_and(|t| now.duration_since(*t) >= Duration::from_secs(1))
        {
            u.started.pop_front();
        }
        if u.in_flight >= MAX_IN_FLIGHT || u.started.len() >= MAX_PER_SECOND {
            return Err("This widget is asking for data too fast. Wait a moment.".into());
        }
        u.in_flight += 1;
        u.started.push_back(now);
        Ok(Permit {
            limiter: self,
            id: id.to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hidden_calendars_events_are_left_out() {
        let answer = r#"{"records":[{"title":"A","calendar":"Work"},{"title":"B","calendar":"Home"},{"title":"C"}]}"#;
        let hidden = vec!["Work".to_string()];
        let shown = without_calendars("calendar_events", answer.into(), &hidden);
        assert!(!shown.contains("\"A\""), "{shown}");
        assert!(
            shown.contains("\"B\"") && shown.contains("\"C\""),
            "{shown}"
        );
        // Other tools, and answers in another shape, are untouched.
        assert_eq!(
            without_calendars("list_events", answer.into(), &hidden),
            answer
        );
        assert_eq!(
            without_calendars("calendar_events", "no".into(), &hidden),
            "no"
        );
    }

    fn tool(connection: &str, name: &str) -> ToolRef {
        ToolRef {
            connection: connection.into(),
            tool: name.into(),
        }
    }

    /// A config folder with one widget, `runway`, and a secret next to it.
    fn setup() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = widgets_dir(tmp.path());
        fs::create_dir_all(dir.join("runway/sub")).unwrap();
        fs::write(
            dir.join("runway/widget.json"),
            r#"{"id":"runway","name":"Runway","entry":"index.html",
                "tools":[{"connection":"sheets","tool":"get_values"}]}"#,
        )
        .unwrap();
        fs::write(dir.join("runway/index.html"), "<p>hi</p>").unwrap();
        fs::write(dir.join("runway/sub/app.js"), "1").unwrap();
        fs::write(dir.join("runway/.hidden"), "x").unwrap();
        fs::write(tmp.path().join("settings.json"), "SECRET").unwrap();
        (tmp, dir)
    }

    #[test]
    fn a_line_of_text_before_the_data_is_dropped() {
        let data = r#"{"records":[{"title":"Dentist"}]}"#;
        assert_eq!(data_only(format!("Read calendar events.\n{data}")), data);
        assert_eq!(data_only(data.to_string()), data);
        for plain in ["No events.", "Two lines\nof text", "Count:\n3"] {
            assert_eq!(data_only(plain.to_string()), plain);
        }
    }

    #[test]
    fn starter_widgets_load_and_keep_what_is_there() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        add_starters(dir, &[], Some("calendar")).unwrap();
        assert_eq!(load_all(dir).0.len(), 1);
        fs::remove_dir_all(dir.join("calendar")).unwrap();
        add_starters(dir, &["linear (fielder)".to_string()], None).unwrap();
        let (found, problems) = load_all(dir);
        assert!(problems.is_empty(), "{problems:?}");
        assert_eq!(found.len(), 2);
        let calendar = load_one(dir, "calendar").unwrap();
        let named: Vec<_> = calendar
            .tools
            .iter()
            .map(|t| t.connection.as_str())
            .filter(|c| c.contains('('))
            .collect();
        assert_eq!(named, ["Linear (Fielder)"]);

        // Adding again doesn't undo your own changes.
        fs::write(dir.join("calendar/widget.css"), "mine").unwrap();
        add_starters(dir, &[], None).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("calendar/widget.css")).unwrap(),
            "mine"
        );
    }

    #[test]
    fn the_csp_names_the_requests_own_origin_and_nothing_else() {
        let origin = origin_of(Some("widget"), Some("localhost")).unwrap();
        assert_eq!(origin, "widget://localhost");
        let csp = headers(&origin)
            .into_iter()
            .find(|(n, _)| *n == "Content-Security-Policy")
            .unwrap()
            .1;
        assert!(csp.contains("default-src 'none'"));
        assert!(csp.contains("script-src widget://localhost;"));
        // No way to reach the network or another site.
        assert!(!csp.contains("connect-src") && !csp.contains("http"));
        assert!(!csp.contains("'unsafe-eval'") && !csp.contains("*."));
        // Never kept by the webview, so an edited widget runs as it is on disk.
        let kept = headers(&origin)
            .into_iter()
            .find(|(n, _)| *n == "Cache-Control")
            .map(|(_, v)| v);
        assert_eq!(kept.as_deref(), Some("no-store"));
    }

    #[test]
    fn an_odd_origin_is_not_put_in_a_header() {
        assert!(origin_of(Some("widget"), Some("a; script-src *")).is_none());
        assert!(origin_of(Some("wid get"), Some("localhost")).is_none());
        assert!(origin_of(None, Some("localhost")).is_none());
        assert!(origin_of(Some("http"), Some("widget.localhost")).is_some());
    }

    #[test]
    fn ids_are_safe_folder_names() {
        for ok in ["runway", "a", "my-crm-2"] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["", "-a", "A", "a b", "a/b", "..", "a.b", &"x".repeat(41)] {
            assert!(!valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn loads_widgets_and_reports_broken_ones() {
        let (_tmp, dir) = setup();
        fs::create_dir_all(dir.join("broken")).unwrap();
        fs::write(dir.join("broken/widget.json"), "{ nope").unwrap();
        fs::create_dir_all(dir.join("wrong")).unwrap();
        fs::write(
            dir.join("wrong/widget.json"),
            r#"{"id":"other","name":"x","entry":"i.html"}"#,
        )
        .unwrap();
        fs::create_dir_all(dir.join("escape")).unwrap();
        fs::write(
            dir.join("escape/widget.json"),
            r#"{"id":"escape","name":"x","entry":"../runway/index.html"}"#,
        )
        .unwrap();
        let (found, problems) = load_all(&dir);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, "runway");
        assert_eq!(problems.len(), 3);
    }

    #[test]
    fn serves_files_inside_the_widget() {
        let (_tmp, dir) = setup();
        let page = serve(&dir, "/runway/index.html");
        assert_eq!(page.status, 200);
        assert_eq!(page.body, b"<p>hi</p>");
        assert!(page.content_type.starts_with("text/html"));
        assert_eq!(serve(&dir, "/runway/sub/app.js").status, 200);
    }

    #[test]
    fn refuses_anything_outside_the_widget() {
        let (tmp, dir) = setup();
        for path in [
            "/runway/../../settings.json",
            "/runway/..%2f..%2fsettings.json",
            "/runway/%2e%2e/%2e%2e/settings.json",
            "/runway/sub/../../../settings.json",
            "/runway/.hidden",
            "/runway/widget.json/../../settings.json",
            "/../settings.json",
            "/runway//etc/passwd",
            "/runway/..\\..\\settings.json",
            "/missing/index.html",
            "/runway",
            "/",
        ] {
            let out = serve(&dir, path);
            assert_ne!(out.status, 200, "{path}");
            assert!(out.body.is_empty(), "{path}");
        }
        // The secret sits where a successful escape would have found it.
        assert!(tmp.path().join("settings.json").exists());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_link_that_leads_outside() {
        let (tmp, dir) = setup();
        std::os::unix::fs::symlink(
            tmp.path().join("settings.json"),
            dir.join("runway/link.txt"),
        )
        .unwrap();
        assert_eq!(serve(&dir, "/runway/link.txt").status, 404);
    }

    #[test]
    fn grants_keep_only_declared_tools_and_survive_a_reload() {
        let (tmp, dir) = setup();
        let manifest = load_one(&dir, "runway").unwrap();
        let mut grants = Grants::default();
        grants.set(
            &manifest,
            vec![
                tool("sheets", "get_values"),
                tool("sheets", "update_values"),
            ],
        );
        assert_eq!(grants.of("runway"), [tool("sheets", "get_values")]);
        grants.save(&dir).unwrap();
        let again = Grants::load(&dir);
        assert_eq!(again.of("runway"), [tool("sheets", "get_values")]);
        // Not in the widget's own folder.
        assert!(!dir.join("runway/grants.json").exists());
        assert!(tmp.path().join("widgets/grants.json").exists());
    }

    #[test]
    fn a_call_needs_both_the_declaration_and_the_grant() {
        let (_tmp, dir) = setup();
        let manifest = load_one(&dir, "runway").unwrap();
        let mut grants = Grants::default();
        let declared = tool("sheets", "get_values");
        assert!(may_call(&manifest, &grants, &declared)
            .unwrap_err()
            .contains("haven't allowed"));
        grants.set(&manifest, vec![declared.clone()]);
        assert!(may_call(&manifest, &grants, &declared).is_ok());
        assert!(
            may_call(&manifest, &grants, &tool("sheets", "update_values"))
                .unwrap_err()
                .contains("doesn't declare")
        );
        // Another widget's grants don't help this one.
        let other = Grants::default();
        assert!(may_call(&manifest, &other, &declared).is_err());
    }

    #[test]
    fn removing_all_grants_forgets_the_widget() {
        let (_tmp, dir) = setup();
        let manifest = load_one(&dir, "runway").unwrap();
        let mut grants = Grants::default();
        grants.set(&manifest, vec![tool("sheets", "get_values")]);
        grants.set(&manifest, vec![]);
        assert!(grants.of("runway").is_empty());
    }
    fn connector(id: &str, name: &str) -> crate::settings::McpServerConfig {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": name, "url": "https://example.com/mcp"
        }))
        .unwrap()
    }

    #[test]
    fn a_connection_is_found_by_name_or_id_in_any_case() {
        let servers = [connector("m-7f3a", "Task App"), connector("m-2", "GitHub")];
        let want = Some("mcp__Task_App__list_projects".to_string());
        for connection in ["Task App", "task app", "TASK APP", "m-7f3a"] {
            assert_eq!(
                qualified_for(&servers, &tool(connection, "list_projects")),
                want,
                "{connection}"
            );
        }
        // The name the gate really uses, as `mcp.rs` builds it.
        assert_eq!(
            want.as_deref(),
            Some(crate::mcp::qualified_name("Task App", "list_projects").as_str())
        );
        assert_eq!(qualified_for(&servers, &tool("Linear", "x")), None);
        assert_eq!(qualified_for(&[], &tool("Task App", "x")), None);
    }

    #[test]
    fn files_with_spaces_and_accents_are_served() {
        let (_tmp, dir) = setup();
        fs::write(dir.join("runway/my page.html"), "spaced").unwrap();
        fs::write(dir.join("runway/caf\u{e9}.js"), "accent").unwrap();
        assert_eq!(serve(&dir, "/runway/my%20page.html").body, b"spaced");
        assert_eq!(serve(&dir, "/runway/caf%C3%A9.js").body, b"accent");
        // A raw space or letter works too.
        assert_eq!(serve(&dir, "/runway/my page.html").status, 200);
    }

    #[test]
    fn an_escape_is_decoded_once_and_then_checked() {
        let (_tmp, dir) = setup();
        for path in [
            "/runway/%2e%2e/%2e%2e/settings.json",
            "/runway/%2E%2E%2Fsettings.json",
            "/runway/sub%2f..%2f..%2f..%2fsettings.json",
            "/runway/%5c..%5csettings.json",
            "/runway/index.html%00.png",
            "/runway/%2e%68idden",
            "/runway/%zz",
            "/runway/%e9",
            "/runway/%",
        ] {
            let out = serve(&dir, path);
            assert_ne!(out.status, 200, "{path}");
            assert!(out.body.is_empty(), "{path}");
        }
        // `%252e` is the text `%2e`, a file name that isn't there, not `.`.
        assert_eq!(serve(&dir, "/runway/%252e%252e/settings.json").status, 404);
    }

    #[test]
    fn a_hidden_prompt_is_remembered_per_widget_and_can_be_shown_again() {
        let (tmp, dir) = setup();
        let manifest = load_one(&dir, "runway").unwrap();
        let mut hidden = HiddenPrompts::default();
        assert!(!hidden.is_hidden("runway", "sheets"));
        hidden.set(&manifest, "sheets", true);
        assert!(hidden.is_hidden("runway", "sheets"));
        // Another widget's prompt for the same connector is its own.
        assert!(!hidden.is_hidden("calendar", "sheets"));
        hidden.save(&dir).unwrap();
        assert!(HiddenPrompts::load(&dir).is_hidden("runway", "sheets"));
        // Kept with the app's files, not the widget's folder.
        assert!(tmp.path().join("widgets/hidden-prompts.json").exists());
        assert!(!dir.join("runway/hidden-prompts.json").exists());
        let mut again = HiddenPrompts::load(&dir);
        again.set(&manifest, "sheets", false);
        assert!(!again.is_hidden("runway", "sheets"));
        // Nothing left to remember, nothing kept.
        assert!(again.0.is_empty());
    }

    #[test]
    fn only_a_connector_the_widget_declares_can_be_hidden() {
        let (_tmp, dir) = setup();
        let manifest = load_one(&dir, "runway").unwrap();
        let mut hidden = HiddenPrompts::default();
        hidden.set(&manifest, "not-declared", true);
        assert!(hidden.0.is_empty());
        hidden.set(&manifest, "sheets", true);
        hidden.set(&manifest, "sheets", true);
        assert_eq!(hidden.0["runway"], vec!["sheets".to_string()]);
    }

    #[test]
    fn a_damaged_hidden_file_means_nothing_is_hidden() {
        let (_tmp, dir) = setup();
        fs::write(dir.join(HIDDEN_FILE), "{ not json").unwrap();
        assert!(!HiddenPrompts::load(&dir).is_hidden("runway", "sheets"));
    }

    #[test]
    fn a_widget_is_held_to_a_few_calls_at_once_and_a_few_per_second() {
        static L: LazyLock<Limiter> = LazyLock::new(Limiter::default);
        let t0 = Instant::now();
        let held: Vec<_> = (0..MAX_IN_FLIGHT)
            .map(|_| L.start("a", t0).unwrap())
            .collect();
        assert!(L.start("a", t0).is_err(), "too many at once");
        // Another widget has its own allowance.
        assert!(L.start("b", t0).is_ok());
        drop(held);
        // Slots are free again, but the second's budget is what's left.
        let mut taken = MAX_IN_FLIGHT;
        while taken < MAX_PER_SECOND {
            drop(L.start("a", t0).unwrap());
            taken += 1;
        }
        assert!(L.start("a", t0).is_err(), "too many in a second");
        let later = t0 + Duration::from_millis(1100);
        assert!(L.start("a", later).is_ok(), "a second later it may go on");
    }
}
