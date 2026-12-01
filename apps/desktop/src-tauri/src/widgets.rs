//! Widgets (docs/decisions.md D18): folders under `<config dir>/widgets/<id>/` with a
//! `widget.json` and a web page. A widget shows in a sandboxed iframe whose files this module
//! serves over the `widget://` scheme with a CSP that gives it no network. It reads data only
//! through MCP tools the user granted it, and every check is here or in the gate, not in the page.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const SCHEME: &str = "widget";
const MANIFEST: &str = "widget.json";
const GRANTS_FILE: &str = "grants.json";
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// One MCP tool a widget uses: the server's id (as in Settings › MCP servers) and its own tool name.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ToolRef {
    pub connection: String,
    pub tool: String,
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
        // Needed for module scripts: the sandboxed page has an opaque origin.
        ("Access-Control-Allow-Origin", "*".into()),
    ]
}

/// The file for a request path like `/<id>/index.html`. Only files inside an installed
/// widget's folder are served: no `..`, no hidden files, no links that lead outside it.
pub fn serve(dir: &Path, request_path: &str) -> Served {
    // Percent-escapes could hide a `..`; widget files don't need them.
    if request_path.contains('%') || request_path.contains('\\') {
        return failure(400);
    }
    let trimmed = request_path.trim_start_matches('/');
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
