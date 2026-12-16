//! Artifacts: self-contained HTML pages the assistant makes for you, such as a chart, a mock-up
//! or a page that shows your design system. An artifact is a plain `.html` file in an
//! `Artifacts` folder: inside a project's folder when it belongs to a project, otherwise in the
//! agent folder. The Artifacts page lists them and shows each one in a sandboxed frame, served
//! over the `artifact://` scheme with a content policy that gives the page no network. The
//! webview never names a path to read except through `serve`, which only reads `.html` files
//! directly inside an `Artifacts` folder.

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex};

use crate::chats::{err, rel_string, unique_path, TRASH};
use crate::gate::{Action, LibraryRef, ProjectRef, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::pathguard::PathGuard;
use crate::settings::Library;
use crate::widgets::Served;

pub const SCHEME: &str = "artifact";
pub const FOLDER: &str = "Artifacts";
/// The tool that needs the list of projects in its `ToolEnv`.
pub const CREATE_TOOL: &str = "create_artifact";
const UPDATE_TOOL: &str = "update_artifact";
/// Largest page, in bytes. A page with its styles and scripts inline is far smaller than this.
const MAX_BYTES: usize = 2 * 1024 * 1024;
/// How much of a page is read to find its title.
const TITLE_BYTES: usize = 16 * 1024;
/// How much of the page the approval prompt shows.
const PREVIEW_CHARS: usize = 3000;

/// The event that tells the window an artifact was just made or changed, so it can show it.
pub const CREATED_EVENT: &str = "artifact-created";

/// An artifact a tool call just saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Created {
    pub chat_key: String,
    pub library_id: String,
    pub path: String,
    pub title: String,
}

/// What each chat's last tool call saved, until the caller of the gate announces it. A tool has no
/// window to talk to, so it leaves a note here and `run_tool_call` takes it.
static CREATED: LazyLock<Mutex<HashMap<String, Created>>> = LazyLock::new(Default::default);

fn remember(env: &ToolEnv, library_id: &str, path: &str, title: &str) {
    if let Ok(mut map) = CREATED.lock() {
        map.insert(
            env.chat_key.clone(),
            Created {
                chat_key: env.chat_key.clone(),
                library_id: library_id.into(),
                path: path.into(),
                title: title.into(),
            },
        );
    }
}

/// The artifact this chat's tool call just saved, once.
pub fn take_created(chat_key: &str) -> Option<Created> {
    CREATED.lock().ok()?.remove(chat_key)
}

/// The last line of a result: which artifact it was, so the chat can list it again when it is
/// reopened (`lib/sidePanel.svelte.ts` reads it back).
fn marker(library_id: &str, path: &str) -> String {
    format!("(artifact: {library_id}/{path})")
}

fn str_field<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

/// A file name for a title: lowercase letters, digits and `-`.
pub fn slug_of(title: &str) -> String {
    let mut out = String::new();
    for c in title.chars() {
        if c.is_alphanumeric() && c.is_ascii() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-');
    let out: String = out.chars().take(60).collect();
    let out = out.trim_matches('-');
    if out.is_empty() {
        "artifact".into()
    } else {
        out.into()
    }
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// The page to save: a fragment is wrapped into a whole document, and a page with no `<title>`
/// gets one, so the Artifacts page can show the name the assistant chose.
fn finished(title: &str, html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let tag = format!("<title>{}</title>", escape_html(title));
    if !lower.contains("<html") && !lower.contains("<!doctype") {
        return format!(
            "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n{tag}\n</head>\n<body>\n{html}\n</body>\n</html>\n"
        );
    }
    if lower.contains("<title") {
        return html.to_string();
    }
    for open in ["<head", "<html"] {
        if let Some(at) = lower.find(open) {
            if let Some(end) = lower[at..].find('>') {
                let cut = at + end + 1;
                return format!("{}\n{tag}{}", &html[..cut], &html[cut..]);
            }
        }
    }
    html.to_string()
}

/// The text inside the first `<title>`, if there is one.
fn title_of(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title>")?;
    let text = html[start..end]
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then_some(text)
}

/// `design-system` → `Design system`: a name for a page that has no title.
fn name_of_file(file: &str) -> String {
    let stem = file.trim_end_matches(".html").replace(['-', '_'], " ");
    let mut chars = stem.chars();
    match chars.next() {
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
        None => stem,
    }
}

/// A key's value in the frontmatter at the top of a note.
fn frontmatter_value(text: &str, key: &str) -> Option<String> {
    let rest = text.strip_prefix('\u{feff}').unwrap_or(text);
    let body = rest
        .strip_prefix("---\n")
        .or_else(|| rest.strip_prefix("---\r\n"))?;
    for line in body.lines() {
        if line.trim_end() == "---" {
            break;
        }
        if let Some(v) = line.strip_prefix(key).and_then(|r| r.strip_prefix(':')) {
            let v = v.trim().trim_matches(|c| c == '"' || c == '\'').trim();
            return (!v.is_empty()).then(|| v.to_string());
        }
    }
    None
}

/// The projects in these libraries, as the tool looks them up by name.
pub fn project_refs(libraries: &[Library], guard: &PathGuard) -> Vec<ProjectRef> {
    crate::projects::list_in(libraries, guard)
        .projects
        .into_iter()
        .map(|p| ProjectRef {
            name: frontmatter_value(&p.text, "name").unwrap_or_else(|| p.slug.clone()),
            id: frontmatter_value(&p.text, "id").unwrap_or_default(),
            slug: p.slug,
            library_id: p.library_id,
            folder: p.folder,
        })
        .collect()
}

/// An artifact path: `…/Artifacts/<name>.html`, nothing hidden in it.
pub fn check_path(path: &str) -> Result<(), String> {
    let parts: Vec<&str> = path.split('/').collect();
    let ok = !path.contains('\\')
        && parts.len() >= 2
        && parts[parts.len() - 2] == FOLDER
        && parts[parts.len() - 1]
            .to_ascii_lowercase()
            .ends_with(".html")
        && parts
            .iter()
            .all(|p| !p.is_empty() && !p.starts_with('.') && *p != "..");
    if ok {
        Ok(())
    } else {
        Err("That isn't an artifact (…/Artifacts/<name>.html)".into())
    }
}

// ── The tools ────────────────────────────────────────────────────────────────────────────

struct Dest {
    lib: LibraryRef,
    /// The folder the page goes in, relative to the library.
    folder: String,
    project: Option<String>,
}

fn matches(p: &ProjectRef, wanted: &str) -> bool {
    let w = wanted.to_lowercase();
    p.name.to_lowercase() == w || p.slug.to_lowercase() == w || (!p.id.is_empty() && p.id == wanted)
}

/// Where a new page goes: the project's `Artifacts` folder, or the agent folder's.
fn destination(env: &ToolEnv, input: &Value) -> Result<Dest, String> {
    let named = str_field(input, "project")
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let Some(wanted) = named else {
        let lib = match env.agent_library.as_deref() {
            Some(id) => env
                .libraries
                .iter()
                .find(|l| l.id == id)
                .ok_or("This chat can't use the agent folder, where artifacts are kept")?
                .clone(),
            None => env.library(str_field(input, "library"))?.clone(),
        };
        return Ok(Dest {
            lib,
            folder: FOLDER.into(),
            project: None,
        });
    };
    let only = str_field(input, "library")
        .map(|l| env.library(Some(l)).map(|l| l.id.clone()))
        .transpose()?;
    let hits: Vec<&ProjectRef> = env
        .projects
        .iter()
        .filter(|p| matches(p, wanted))
        .filter(|p| only.as_ref().is_none_or(|id| *id == p.library_id))
        .collect();
    let project = match hits.as_slice() {
        [one] => *one,
        [] => {
            let names: Vec<&str> = env.projects.iter().map(|p| p.name.as_str()).collect();
            return Err(if names.is_empty() {
                format!("There is no project called \"{wanted}\", and no projects were found")
            } else {
                format!(
                    "There is no project called \"{wanted}\". Projects: {}",
                    names.join(", ")
                )
            });
        }
        _ => {
            return Err(format!(
                "Several projects are called \"{wanted}\". Say which library with \"library\""
            ))
        }
    };
    let lib = env
        .libraries
        .iter()
        .find(|l| l.id == project.library_id)
        .ok_or("This chat can't use the library that project is in")?
        .clone();
    Ok(Dest {
        lib,
        folder: format!("{}/{FOLDER}", project.folder.trim_matches('/')),
        project: Some(project.name.clone()),
    })
}

fn page_of(input: &Value) -> Result<&str, String> {
    let html = str_field(input, "html").ok_or("\"html\" is required")?;
    if html.trim().is_empty() {
        return Err("The page is empty".into());
    }
    if html.len() > MAX_BYTES {
        return Err("That page is more than 2 MB".into());
    }
    Ok(html)
}

fn preview_of(html: &str) -> String {
    let head: String = html.chars().take(PREVIEW_CHARS).collect();
    if head.len() < html.len() {
        format!("{head}\n… {} more characters", html.len() - head.len())
    } else {
        head
    }
}

pub struct CreateArtifact;

impl Tool for CreateArtifact {
    fn name(&self) -> &str {
        CREATE_TOOL
    }
    fn description(&self) -> &str {
        "Make an artifact: a web page, chart, diagram, mock-up or interactive tool the user can open on the Artifacts page. Use it when the user asks for something to look at or use rather than read as text. It is saved as an .html file: in the project's Artifacts folder when you pass \"project\" (the project's name), otherwise in the agent folder's Artifacts folder. Never overwrites: a name that is taken gets a number. To change an artifact you made, use update_artifact. Write one self-contained HTML page: all CSS and JavaScript inline, no external scripts, fonts, stylesheets or images (the page is shown in a sandbox with no network, so anything that needs the internet won't load). Use data: URIs or inline SVG for images. Make it responsive, and give it light and dark colors with prefers-color-scheme."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "A short name, such as \"Interfacer design system\""},
                "html": {"type": "string", "description": "The whole page, as HTML"},
                "project": {"type": "string", "description": "The project this belongs to, by name. Leave it out for an artifact that isn't about a project."},
                "library": {"type": "string", "description": "Only to tell apart two projects with the same name"}
            },
            "required": ["title", "html"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let title = str_field(input, "title")
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or("\"title\" is required")?;
        let html = page_of(input)?;
        let dest = destination(env, input)?;
        let path = format!("{}/{}.html", dest.folder, slug_of(title));
        let place = dest
            .project
            .as_ref()
            .map_or(dest.lib.label.clone(), |p| format!("the project {p}"));
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Make the artifact \"{title}\" in {place}"),
            details: preview_of(html),
            targets: vec![Target {
                library_id: Some(dest.lib.id),
                path,
            }],
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let title = str_field(input, "title").map_or("", str::trim);
        let html = finished(title, page_of(input)?);
        let dest = destination(ctx.env, input)?;
        let folder = ctx
            .guard
            .resolve(Some(&dest.lib.id), &dest.folder)
            .map_err(err)?;
        ctx.guard.create_dir_all(&folder).map_err(err)?;
        let slug = slug_of(title);
        // `write_new` never replaces a file, even one made since the name was chosen.
        for n in 1..=999 {
            let name = if n == 1 {
                format!("{slug}.html")
            } else {
                format!("{slug}-{n}.html")
            };
            let path = format!("{}/{name}", dest.folder);
            let file = ctx.guard.resolve(Some(&dest.lib.id), &path).map_err(err)?;
            if ctx.guard.exists(&file).map_err(err)? {
                continue;
            }
            ctx.guard
                .write_new(&file, html.as_bytes())
                .map_err(|e| format!("Couldn't save {path}: {e}"))?;
            remember(ctx.env, &dest.lib.id, &path, title);
            return Ok(format!(
                "Saved the artifact \"{title}\" as {path} in {}. The user can open it on the Artifacts page, and it opens beside the chat.\n{}",
                dest.lib.label,
                marker(&dest.lib.id, &path)
            ));
        }
        Err("Couldn't find a free file name".into())
    }
}

pub struct UpdateArtifact;

fn update_target(env: &ToolEnv, input: &Value) -> Result<(LibraryRef, String), String> {
    let lib = match str_field(input, "library") {
        Some(l) => env.library(Some(l))?.clone(),
        None => match env.agent_library.as_deref() {
            Some(id) => env
                .library(Some(id))
                .or_else(|_| env.library(None))?
                .clone(),
            None => env.library(None)?.clone(),
        },
    };
    let path = str_field(input, "path")
        .ok_or("\"path\" is required")?
        .trim()
        .trim_matches('/')
        .to_string();
    check_path(&path)?;
    Ok((lib, path))
}

impl Tool for UpdateArtifact {
    fn name(&self) -> &str {
        UPDATE_TOOL
    }
    fn description(&self) -> &str {
        "Replace the page of an artifact you made, by its path (the one create_artifact gave back, for example \"Artifacts/design-system.html\"). Send the whole new page. The same rules apply as for create_artifact: one self-contained HTML page with no external resources."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "The library the artifact is in"},
                "path": {"type": "string", "description": "For example \"Artifacts/design-system.html\""},
                "html": {"type": "string", "description": "The whole new page, as HTML"}
            },
            "required": ["path", "html"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let (lib, path) = update_target(env, input)?;
        let html = page_of(input)?;
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Replace the artifact {path} in {}", lib.label),
            details: preview_of(html),
            targets: vec![Target {
                library_id: Some(lib.id),
                path,
            }],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let (lib, path) = update_target(ctx.env, input)?;
        let file = ctx.guard.resolve(Some(&lib.id), &path).map_err(err)?;
        if ctx.guard.exists(&file).map_err(err)? {
            Ok(())
        } else {
            Err(format!(
                "There is no artifact at {path}; use create_artifact to make one"
            ))
        }
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let (lib, path) = update_target(ctx.env, input)?;
        let file = ctx.guard.resolve(Some(&lib.id), &path).map_err(err)?;
        if !ctx.guard.exists(&file).map_err(err)? {
            return Err(format!("There is no artifact at {path}"));
        }
        let old = ctx.guard.read_prefix(&file, TITLE_BYTES).map_err(err)?;
        let title = title_of(&String::from_utf8_lossy(&old))
            .unwrap_or_else(|| name_of_file(path.rsplit('/').next().unwrap_or(&path)));
        let html = finished(&title, page_of(input)?);
        ctx.guard
            .write_atomic(&file, html.as_bytes())
            .map_err(|e| format!("Couldn't save {path}: {e}"))?;
        remember(ctx.env, &lib.id, &path, &title);
        Ok(format!(
            "Replaced the artifact {path} in {}\n{}",
            lib.label,
            marker(&lib.id, &path)
        ))
    }
}

/// The artifact tools, for registering with the gate.
pub fn artifact_tools() -> Vec<Box<dyn Tool>> {
    vec![Box::new(CreateArtifact), Box::new(UpdateArtifact)]
}

// ── The Artifacts page ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactListing {
    pub library_id: String,
    pub library_label: String,
    /// Relative to the library: `AI/Projects/apollo/Artifacts/plan.html`.
    pub path: String,
    pub title: String,
    /// The project it belongs to, or none for one in the agent folder's own `Artifacts`.
    pub project: Option<String>,
    pub modified_ms: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactList {
    pub artifacts: Vec<ArtifactListing>,
}

fn scan_folder(
    guard: &PathGuard,
    lib: &Library,
    folder: &str,
    project: Option<&str>,
    out: &mut Vec<ArtifactListing>,
) {
    let Ok(dir) = guard.resolve(Some(&lib.id), folder) else {
        return;
    };
    if !guard.exists(&dir).unwrap_or(false) {
        return;
    }
    let Ok(entries) = guard.read_dir(&dir) else {
        return;
    };
    for e in entries {
        let path = format!("{folder}/{}", e.name);
        if e.is_dir || check_path(&path).is_err() {
            continue;
        }
        let Ok(file) = guard.resolve(Some(&lib.id), &path) else {
            continue;
        };
        let head = guard.read_prefix(&file, TITLE_BYTES).unwrap_or_default();
        out.push(ArtifactListing {
            library_id: lib.id.clone(),
            library_label: lib.label.clone(),
            title: title_of(&String::from_utf8_lossy(&head))
                .unwrap_or_else(|| name_of_file(&e.name)),
            path,
            project: project.map(str::to_string),
            modified_ms: guard.modified_ms(&file).ok().flatten(),
        });
    }
}

/// Every artifact: each library's own `Artifacts` folder and each project's. Newest first.
pub fn list(guard: &PathGuard, libraries: &[Library]) -> ArtifactList {
    let mut found = Vec::new();
    for lib in libraries {
        scan_folder(guard, lib, FOLDER, None, &mut found);
    }
    for p in project_refs(libraries, guard) {
        if let Some(lib) = libraries.iter().find(|l| l.id == p.library_id) {
            let folder = format!("{}/{FOLDER}", p.folder.trim_matches('/'));
            scan_folder(guard, lib, &folder, Some(&p.name), &mut found);
        }
    }
    found.sort_by(|a, b| {
        b.modified_ms
            .cmp(&a.modified_ms)
            .then_with(|| a.title.cmp(&b.title))
    });
    ArtifactList { artifacts: found }
}

/// Take an artifact off the page: it moves to the library's `.trash`. Returns its new path.
pub fn trash(guard: &PathGuard, library: &str, path: &str) -> Result<String, String> {
    check_path(path)?;
    let from = guard.resolve(Some(library), path).map_err(err)?;
    if !guard.exists(&from).map_err(err)? {
        return Err("That artifact isn't there any more".into());
    }
    let folder = Path::new(TRASH).join(FOLDER);
    let parent = guard
        .resolve(Some(library), &folder.to_string_lossy())
        .map_err(err)?;
    guard.create_dir_all(&parent).map_err(err)?;
    let name = path.rsplit('/').next().unwrap_or(path);
    let stem = name.trim_end_matches(".html").trim_end_matches(".HTML");
    let to = unique_path(guard, library, &folder, stem, ".html")?;
    guard.rename(&from, &to).map_err(err)?;
    Ok(rel_string(&to))
}

// ── Showing a page ───────────────────────────────────────────────────────────────────────

fn failure(status: u16) -> Served {
    Served {
        status,
        content_type: "text/plain; charset=utf-8",
        body: Vec::new(),
    }
}

/// The page for a request path like `/<library id>/<path inside it>`. Only an `.html` file
/// directly inside an `Artifacts` folder is served.
pub fn serve(guard: &PathGuard, request_path: &str) -> Served {
    let Some(decoded) = crate::widgets::percent_decode(request_path) else {
        return failure(400);
    };
    let Some((library, path)) = decoded.trim_start_matches('/').split_once('/') else {
        return failure(404);
    };
    if check_path(path).is_err() {
        return failure(400);
    }
    let Ok(file) = guard.resolve(Some(library), path) else {
        return failure(404);
    };
    if !guard.exists(&file).unwrap_or(false) {
        return failure(404);
    }
    match guard.read_prefix(&file, MAX_BYTES + 1) {
        Ok(body) if body.len() <= MAX_BYTES => Served {
            status: 200,
            content_type: "text/html; charset=utf-8",
            body,
        },
        Ok(_) => failure(413),
        Err(_) => failure(404),
    }
}

/// The headers every page gets. The page may run its own inline script and style and use images
/// and fonts that are part of it (`data:`), and nothing else: no network, no other origins.
pub fn headers() -> Vec<(&'static str, String)> {
    vec![
        (
            "Content-Security-Policy",
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
             img-src data: blob:; font-src data:; media-src data: blob:; frame-ancestors *"
                .into(),
        ),
        ("X-Content-Type-Options", "nosniff".into()),
        // A page is replaced in place by update_artifact.
        ("Cache-Control", "no-store".into()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Fx {
        _tmp: tempfile::TempDir,
        guard: PathGuard,
        libs: Vec<Library>,
        env: ToolEnv,
    }

    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        fs::create_dir_all(root.join("AI/Projects/Interfacer")).unwrap();
        fs::write(
            root.join("AI/Projects/Interfacer/PROJECT.md"),
            "---\nname: Interfacer\nid: p-1\n---\nA chat app.\n",
        )
        .unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("v", &root).unwrap();
        let libs = vec![Library {
            id: "v".into(),
            label: "Agent".into(),
            path: root.to_string_lossy().into(),
            role: Default::default(),
        }];
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "v".into(),
                label: "Agent".into(),
            }],
            agent_library: Some("v".into()),
            projects: project_refs(&libs, &guard),
            ..Default::default()
        };
        Fx {
            _tmp: tmp,
            guard,
            libs,
            env,
        }
    }

    fn run(f: &Fx, tool: &dyn Tool, input: Value) -> Result<String, String> {
        let ctx = ToolContext {
            guard: &f.guard,
            env: &f.env,
        };
        tool.plan(&input, &f.env)?;
        tool.run(&input, &ctx)
    }

    fn exists(f: &Fx, p: &str) -> bool {
        let file = f.guard.resolve(Some("v"), p).unwrap();
        f.guard.exists(&file).unwrap()
    }

    #[test]
    fn names_a_file_from_a_title() {
        assert_eq!(
            slug_of("Interfacer design system!"),
            "interfacer-design-system"
        );
        assert_eq!(slug_of("  --  "), "artifact");
        assert_eq!(slug_of("Ünï"), "n");
        assert_eq!(name_of_file("design-system.html"), "Design system");
    }

    #[test]
    fn wraps_a_fragment_and_adds_a_missing_title() {
        let page = finished("Tom & Jerry", "<h1>Hi</h1>");
        assert!(page.starts_with("<!DOCTYPE html>"));
        assert_eq!(title_of(&page).as_deref(), Some("Tom & Jerry"));
        assert!(page.contains("<h1>Hi</h1>"));
        let whole = finished(
            "Plan",
            "<html><head><meta charset=utf-8></head><body>x</body></html>",
        );
        assert_eq!(title_of(&whole).as_deref(), Some("Plan"));
        assert!(whole.contains("<body>x</body>"));
        let titled = "<html><head><title>Mine</title></head></html>";
        assert_eq!(finished("Other", titled), titled);
    }

    #[test]
    fn an_artifact_with_no_project_goes_in_the_agent_folder_and_never_overwrites() {
        let f = fx();
        let input = json!({"title": "Design system", "html": "<h1>One</h1>"});
        let out = run(&f, &CreateArtifact, input.clone()).unwrap();
        assert!(out.contains("Artifacts/design-system.html"), "{out}");
        assert!(exists(&f, "Artifacts/design-system.html"));
        let again = run(&f, &CreateArtifact, input).unwrap();
        assert!(again.contains("Artifacts/design-system-2.html"), "{again}");
        let first = f
            .guard
            .resolve(Some("v"), "Artifacts/design-system.html")
            .unwrap();
        assert!(f.guard.read_to_string(&first).unwrap().contains("One"));
    }

    #[test]
    fn a_saved_artifact_is_remembered_for_the_chat_once() {
        let mut f = fx();
        f.env.chat_key = "v/chat.md".into();
        run(
            &f,
            &CreateArtifact,
            json!({"title": "Plan", "html": "<p>x</p>"}),
        )
        .unwrap();
        let made = take_created("v/chat.md").unwrap();
        assert_eq!(made.path, "Artifacts/plan.html");
        assert_eq!(made.library_id, "v");
        assert_eq!(made.title, "Plan");
        assert!(take_created("v/chat.md").is_none());
        assert!(take_created("other").is_none());
    }

    #[test]
    fn an_artifact_for_a_project_goes_in_that_projects_folder() {
        let f = fx();
        let out = run(
            &f,
            &CreateArtifact,
            json!({"title": "Tokens", "html": "<p>x</p>", "project": "interfacer"}),
        )
        .unwrap();
        assert!(
            out.contains("AI/Projects/Interfacer/Artifacts/tokens.html"),
            "{out}"
        );
        assert!(exists(&f, "AI/Projects/Interfacer/Artifacts/tokens.html"));
        assert!(!exists(&f, "Artifacts/tokens.html"));
        // By id too.
        run(
            &f,
            &CreateArtifact,
            json!({"title": "More", "html": "<p>y</p>", "project": "p-1"}),
        )
        .unwrap();
        assert!(exists(&f, "AI/Projects/Interfacer/Artifacts/more.html"));
    }

    #[test]
    fn an_unknown_project_is_refused_with_the_names_there_are() {
        let f = fx();
        let e = run(
            &f,
            &CreateArtifact,
            json!({"title": "T", "html": "<p>x</p>", "project": "Nope"}),
        )
        .unwrap_err();
        assert!(e.contains("Interfacer"), "{e}");
    }

    #[test]
    fn without_an_agent_folder_the_only_library_is_used() {
        let mut f = fx();
        f.env.agent_library = None;
        run(
            &f,
            &CreateArtifact,
            json!({"title": "A", "html": "<p>x</p>"}),
        )
        .unwrap();
        assert!(exists(&f, "Artifacts/a.html"));
    }

    #[test]
    fn refuses_an_empty_or_huge_page_and_a_missing_title() {
        let f = fx();
        for input in [
            json!({"title": "T", "html": "  "}),
            json!({"title": "T", "html": "x".repeat(MAX_BYTES + 1)}),
            json!({"html": "<p>x</p>"}),
        ] {
            assert!(CreateArtifact.plan(&input, &f.env).is_err());
        }
    }

    #[test]
    fn update_replaces_a_page_but_only_inside_an_artifacts_folder() {
        let f = fx();
        run(
            &f,
            &CreateArtifact,
            json!({"title": "Plan", "html": "<p>old</p>"}),
        )
        .unwrap();
        run(
            &f,
            &UpdateArtifact,
            json!({"path": "Artifacts/plan.html", "html": "<p>new</p>"}),
        )
        .unwrap();
        let file = f.guard.resolve(Some("v"), "Artifacts/plan.html").unwrap();
        let text = f.guard.read_to_string(&file).unwrap();
        assert!(text.contains("new") && !text.contains("old"));
        // The title it had is kept.
        assert_eq!(title_of(&text).as_deref(), Some("Plan"));
        for bad in [
            "Notes/plan.html",
            "Artifacts/plan.md",
            "Artifacts/../x.html",
            ".git/Artifacts/a.html",
        ] {
            assert!(
                UpdateArtifact
                    .plan(&json!({"path": bad, "html": "<p>x</p>"}), &f.env)
                    .is_err(),
                "{bad}"
            );
        }
        let missing = UpdateArtifact.preview(
            &json!({"path": "Artifacts/none.html", "html": "<p>x</p>"}),
            &ToolContext {
                guard: &f.guard,
                env: &f.env,
            },
            &mut Action {
                kind: ToolKind::Write,
                summary: String::new(),
                details: String::new(),
                targets: vec![],
            },
        );
        assert!(missing.is_err());
    }

    #[test]
    fn lists_both_kinds_newest_first_and_trashes_one() {
        let f = fx();
        run(
            &f,
            &CreateArtifact,
            json!({"title": "General", "html": "<p>x</p>"}),
        )
        .unwrap();
        run(
            &f,
            &CreateArtifact,
            json!({"title": "Tokens", "html": "<p>y</p>", "project": "Interfacer"}),
        )
        .unwrap();
        let list = list(&f.guard, &f.libs);
        assert_eq!(list.artifacts.len(), 2);
        let by = |t: &str| list.artifacts.iter().find(|a| a.title == t).unwrap();
        assert_eq!(by("General").project, None);
        assert_eq!(by("Tokens").project.as_deref(), Some("Interfacer"));
        assert_eq!(
            by("Tokens").path,
            "AI/Projects/Interfacer/Artifacts/tokens.html"
        );

        let moved = trash(&f.guard, "v", "Artifacts/general.html").unwrap();
        assert!(moved.starts_with(".trash/Artifacts/"), "{moved}");
        assert!(!exists(&f, "Artifacts/general.html"));
        assert_eq!(super::list(&f.guard, &f.libs).artifacts.len(), 1);
        assert!(trash(&f.guard, "v", "AI/Projects/Interfacer/PROJECT.md").is_err());
    }

    #[test]
    fn serves_only_html_in_an_artifacts_folder() {
        let f = fx();
        run(
            &f,
            &CreateArtifact,
            json!({"title": "Page", "html": "<p>hi</p>"}),
        )
        .unwrap();
        let ok = serve(&f.guard, "/v/Artifacts/page.html");
        assert_eq!(ok.status, 200);
        assert!(String::from_utf8(ok.body).unwrap().contains("<p>hi</p>"));
        assert_eq!(ok.content_type, "text/html; charset=utf-8");
        assert_eq!(serve(&f.guard, "/v/Artifacts/page%20x.html").status, 404);
        assert_eq!(
            serve(&f.guard, "/v/AI/Projects/Interfacer/PROJECT.md").status,
            400
        );
        assert_eq!(serve(&f.guard, "/v/Artifacts/%2e%2e/page.html").status, 400);
        assert_eq!(serve(&f.guard, "/v/.trash/Artifacts/page.html").status, 400);
        assert_eq!(serve(&f.guard, "/nope/Artifacts/page.html").status, 404);
        assert_eq!(serve(&f.guard, "/v").status, 404);
    }

    #[test]
    fn pages_get_no_network() {
        let csp = headers()
            .into_iter()
            .find(|(n, _)| *n == "Content-Security-Policy")
            .unwrap()
            .1;
        assert!(csp.starts_with("default-src 'none'"));
        assert!(!csp.contains("connect-src") && !csp.contains("http"));
    }
}
