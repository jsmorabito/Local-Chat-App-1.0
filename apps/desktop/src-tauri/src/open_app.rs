//! The `open_app` tool: open an app, or a link, on this computer. It is how a quick voice chat
//! can say "open Obsidian" without being given a shell.
//!
//! - It is an **execute** tool, so the gate asks in Manual and Accept edits and refuses it in
//!   Plan, unless "Without asking" is on in Settings › Permissions › Open apps and the app is
//!   allowed there: any app, or only the ones on its list. An allowed app opens without asking
//!   in Accept edits and Auto (not in a scheduled run, which can't ask), but only with no link,
//!   or an `obsidian://` link that just opens or searches. Web links, and Obsidian links that
//!   create things, always ask.
//! - It is off until the user turns on "Offer" there; it is not even offered to the model
//!   before (only a note on how to turn it on).
//! - It never runs a shell: the app's name and the link are passed to `open` as arguments, the
//!   name is limited to letters, digits and a few marks, and a link can only be http, https or
//!   `obsidian://`. It reads and writes no files, so it has no folder targets.

use serde_json::{json, Value};

use crate::gate::{Action, Tool, ToolContext, ToolEnv, ToolKind};

pub const NAME: &str = "open_app";

/// The longest app name or link accepted.
const MAX_NAME_CHARS: usize = 64;
const MAX_URL_CHARS: usize = 2000;

/// The app that handles `obsidian://` links.
const OBSIDIAN: &str = "Obsidian";

/// What the assistant is told about `open_app` while it is off: it can't be used, but it can say
/// how to turn it on. The link is an in-app one (`Markdown.svelte` opens it in the main window).
pub const OFF_NOTE: &str = "Not available yet: opening apps, and other Mac actions (volume, clipboard, notifications, Shortcuts, screenshots, quitting apps, opening files), are turned off. Don't call this and don't say you can't do it. Tell the user they can allow it in [Settings › Permissions](#/settings/permissions), under \"Open apps\" and \"Mac actions\", then ask again.";

pub struct OpenApp;

/// What a call asks for, checked.
#[derive(Debug, PartialEq, Eq)]
struct Request {
    app: Option<String>,
    url: Option<String>,
}

impl Request {
    /// The app that will handle the call, when it is known: the one named, or Obsidian for an
    /// `obsidian://` link. A plain web link has none (it goes to the default browser), so it is
    /// never opened unasked.
    fn app_name(&self) -> Option<&str> {
        match (&self.app, &self.url) {
            (Some(app), _) => Some(app),
            (None, Some(url)) if scheme_of(url) == Some("obsidian") => Some(OBSIDIAN),
            _ => None,
        }
    }
}

/// A valid app name: it is given to `open -a`, so it can't start with a dash or hold anything
/// but letters, digits, spaces and `. _ + -`.
pub fn valid_app_name(name: &str) -> bool {
    let n = name.chars().count();
    (1..=MAX_NAME_CHARS).contains(&n)
        && name == name.trim()
        && name.chars().next().is_some_and(|c| c.is_alphanumeric())
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '.' | '_' | '+' | '-'))
}

fn scheme_of(url: &str) -> Option<&str> {
    url.split_once("://").map(|(s, _)| s)
}

fn valid_url(url: &str) -> bool {
    url.chars().count() <= MAX_URL_CHARS
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
        && scheme_of(url).is_some_and(|s| matches!(s, "http" | "https" | "obsidian"))
}

fn request(input: &Value) -> Result<Request, String> {
    let text = |key: &str| {
        input
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
    };
    let app = text("app");
    // The scheme is compared in lower case everywhere, so store it that way.
    let url = text("url").map(|u| match u.split_once("://") {
        Some((s, rest)) => format!("{}://{rest}", s.to_ascii_lowercase()),
        None => u,
    });
    if app.is_none() && url.is_none() {
        return Err("Give an app name, a link, or both".into());
    }
    if let Some(app) = &app {
        if !valid_app_name(app) {
            return Err(
                "That isn't an app name. Use only its name, such as \"Obsidian\", with no path"
                    .into(),
            );
        }
    }
    if let Some(url) = &url {
        if !valid_url(url) {
            return Err("Only http, https and obsidian:// links can be opened".into());
        }
    }
    Ok(Request { app, url })
}

/// The `obsidian://` actions that only look: they show a note or search, and write nothing.
/// Others (`new`, plugin links such as `adv-uri`) can create or change notes in any vault, which
/// would get around the folder limits, so they ask.
const LOOKING_ONLY: &[&str] = &["open", "search", "choose-vault"];

/// The action of an `obsidian://` link: the word right after the scheme.
fn obsidian_action(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let end = rest.find(['?', '/', '#']).unwrap_or(rest.len());
    Some(rest[..end].to_ascii_lowercase())
}

/// Whether the link is one that may open unasked: none at all, or an `obsidian://` link that only
/// looks. A web link never does, even given to a listed app, since its address can carry text
/// from the chat out to a server.
fn link_is_quiet(url: Option<&str>) -> bool {
    match url {
        None => true,
        Some(u) => {
            scheme_of(u) == Some("obsidian")
                && obsidian_action(u).is_some_and(|a| LOOKING_ONLY.contains(&a.as_str()))
        }
    }
}

/// Whether the call is for an app on the user's list, so it needs no question in the modes that
/// trust the list.
pub fn is_listed(input: &Value, env: &ToolEnv) -> bool {
    let Ok(r) = request(input) else {
        return false;
    };
    env.open_apps_trusted
        && link_is_quiet(r.url.as_deref())
        && r.app_name().is_some_and(|name| {
            env.open_apps_any || env.open_apps.iter().any(|a| a.eq_ignore_ascii_case(name))
        })
}

impl Tool for OpenApp {
    fn name(&self) -> &str {
        NAME
    }
    fn description(&self) -> &str {
        "Open an app on this computer by its name (\"Obsidian\"), or open a link: an http(s) page in the default browser, or an obsidian:// link in Obsidian, such as obsidian://open?vault=NAME&file=NOTE to open a note. Give app, url, or both (the link opens in that app). Apps the user listed in Settings open without asking."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "app": {"type": "string", "description": "The app's name, such as Obsidian or Safari"},
                "url": {"type": "string", "description": "An http, https or obsidian:// link"}
            }
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        if !env.open_apps_on {
            return Err(
                "Opening apps is turned off. Tell the user they can turn it on in [Settings › Permissions](#/settings/permissions), under \"Open apps\"."
                    .into(),
            );
        }
        let r = request(input)?;
        let summary = match (&r.app, &r.url) {
            (Some(app), None) => format!("Open {app}"),
            (Some(app), Some(url)) => format!("Open {url} in {app}"),
            (None, Some(url)) => format!("Open {url}"),
            (None, None) => unreachable!("request() needs one of them"),
        };
        Ok(Action {
            kind: ToolKind::Execute,
            summary,
            details: String::new(),
            targets: Vec::new(),
        })
    }
    fn prepare_async(
        &self,
        input: &Value,
        _ctx: &ToolContext,
    ) -> Option<Result<crate::gate::AsyncJob, String>> {
        let r = match request(input) {
            Ok(r) => r,
            Err(e) => return Some(Err(e)),
        };
        Some(Ok(Box::pin(async move {
            let done = match (&r.app, &r.url) {
                (Some(app), None) => format!("Opened {app}"),
                (Some(app), Some(url)) => format!("Opened {url} in {app}"),
                (None, Some(url)) => format!("Opened {url}"),
                (None, None) => unreachable!("request() needs one of them"),
            };
            launch(r).await?;
            Ok(done)
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: opening an app runs asynchronously".into())
    }
}

/// The arguments `open` gets for a call (macOS).
#[cfg(any(target_os = "macos", test))]
fn open_args(r: &Request) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(app) = &r.app {
        args.push("-a".to_string());
        args.push(app.clone());
    }
    if let Some(url) = &r.url {
        args.push(url.clone());
    }
    args
}

/// Runs `open` without holding anything up (it can wait for a first-time macOS prompt).
#[cfg(target_os = "macos")]
async fn launch(r: Request) -> Result<(), String> {
    let out = crate::mac_actions::run_program(
        "open",
        open_args(&r),
        None,
        std::time::Duration::from_secs(30),
    )
    .await?;
    if out.ok {
        return Ok(());
    }
    let why = out.stderr.trim().to_string();
    Err(match &r.app {
        Some(app) => format!(
            "Couldn't open {app}: {}",
            if why.is_empty() { "no such app" } else { &why }
        ),
        None => format!("Couldn't open the link: {why}"),
    })
}

#[cfg(not(target_os = "macos"))]
async fn launch(_r: Request) -> Result<(), String> {
    Err("Opening apps is only supported on macOS for now".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(apps: &[&str]) -> ToolEnv {
        ToolEnv {
            open_apps_on: true,
            open_apps_trusted: true,
            open_apps: apps.iter().map(|a| a.to_string()).collect(),
            ..Default::default()
        }
    }

    #[test]
    fn the_off_note_points_to_the_settings_page() {
        assert!(OFF_NOTE.contains("(#/settings/permissions)"));
        let err = OpenApp
            .plan(&json!({ "app": "Obsidian" }), &ToolEnv::default())
            .unwrap_err();
        assert!(err.contains("(#/settings/permissions)"));
    }

    #[test]
    fn names_are_plain() {
        for ok in [
            "Obsidian",
            "Google Chrome",
            "VLC",
            "Visual Studio Code",
            "iTerm2",
        ] {
            assert!(valid_app_name(ok), "{ok}");
        }
        for bad in [
            "",
            " Obsidian",
            "-a",
            "--help",
            "/Applications/Obsidian.app",
            "../x",
            "a;b",
            "a$(b)",
            "a\nb",
            &"x".repeat(65),
        ] {
            assert!(!valid_app_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn only_three_kinds_of_link() {
        for ok in [
            "https://example.com/a?b=c",
            "http://localhost:3000",
            "obsidian://open?vault=Notes&file=Today",
        ] {
            assert!(request(&json!({ "url": ok })).is_ok(), "{ok}");
        }
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "x-apple.systempreferences://",
            "ssh://host",
            "https://a b",
            "example.com",
        ] {
            assert!(request(&json!({ "url": bad })).is_err(), "{bad}");
        }
        assert!(request(&json!({})).is_err());
    }

    #[test]
    fn the_list_trusts_apps_and_obsidian_links_but_not_web_pages() {
        let e = env(&["Obsidian"]);
        assert!(is_listed(&json!({ "app": "obsidian" }), &e));
        assert!(is_listed(
            &json!({ "url": "obsidian://open?vault=Notes" }),
            &e
        ));
        assert!(is_listed(
            &json!({ "url": "OBSIDIAN://open?vault=Notes" }),
            &e
        ));
        assert!(!is_listed(&json!({ "url": "https://example.com" }), &e));
        assert!(!is_listed(&json!({ "app": "Safari" }), &e));
        assert!(!is_listed(&json!({ "app": "Obsidian" }), &env(&[])));
        // A bad call is never listed.
        assert!(!is_listed(&json!({ "app": "-a Obsidian" }), &e));
        // Without "without asking", nothing is listed.
        let asking = ToolEnv {
            open_apps_trusted: false,
            ..env(&["Obsidian"])
        };
        assert!(!is_listed(&json!({ "app": "Obsidian" }), &asking));
        // "Any app" trusts every valid app, but still not a web page or a bad name.
        let any = ToolEnv {
            open_apps_any: true,
            ..env(&[])
        };
        assert!(is_listed(&json!({ "app": "Safari" }), &any));
        assert!(!is_listed(&json!({ "url": "https://example.com" }), &any));
        // A web link is never quiet, even given to a listed app: its address can carry text out.
        assert!(!is_listed(
            &json!({ "app": "Obsidian", "url": "https://evil.example/?q=secret" }),
            &e
        ));
        assert!(!is_listed(
            &json!({ "app": "Safari", "url": "https://example.com" }),
            &any
        ));
        // Obsidian links that only look are quiet; ones that create or run things ask.
        for ok in [
            "obsidian://open?vault=Notes&file=Today",
            "obsidian://search?vault=Notes&query=x",
            "obsidian://choose-vault",
        ] {
            assert!(is_listed(&json!({ "url": ok }), &e), "{ok}");
        }
        for ask in [
            "obsidian://new?vault=Notes&name=x&content=y",
            "obsidian://adv-uri?vault=Notes&commandid=x",
            "obsidian://vault/Notes/note",
            "obsidian://openx?vault=Notes",
        ] {
            assert!(!is_listed(&json!({ "url": ask }), &e), "{ask}");
            assert!(!is_listed(&json!({ "url": ask }), &any), "{ask}");
        }
        assert!(!is_listed(&json!({ "app": "-a Safari" }), &any));
    }

    #[test]
    fn open_gets_the_name_and_link_as_arguments() {
        let r = request(&json!({ "app": "Obsidian", "url": "obsidian://open?vault=N" })).unwrap();
        assert_eq!(
            open_args(&r),
            vec!["-a", "Obsidian", "obsidian://open?vault=N"]
        );
        let r = request(&json!({ "url": "https://example.com" })).unwrap();
        assert_eq!(open_args(&r), vec!["https://example.com"]);
    }

    #[test]
    fn it_says_what_it_will_open() {
        let off = OpenApp.plan(&json!({ "app": "Obsidian" }), &ToolEnv::default());
        assert!(off.is_err());
        let a = OpenApp
            .plan(&json!({ "app": "Obsidian" }), &env(&[]))
            .unwrap();
        assert_eq!(a.summary, "Open Obsidian");
        assert!(a.targets.is_empty());
        assert_eq!(a.kind, ToolKind::Execute);
    }
}
