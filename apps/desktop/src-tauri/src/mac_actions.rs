//! Mac actions: small tools that let the assistant do things on this computer, so a quick voice
//! chat can say "mute", "quit Slack", "copy that" or "run my Focus shortcut" without being given
//! a shell. They need macOS and are off until turned on in Settings › Permissions › Mac actions.
//!
//! - Each action belongs to a **group** with two switches: *offered* (the tools exist for the
//!   assistant at all) and *without asking* (they run unasked in Accept edits and Auto, but not
//!   in Manual, and never in a scheduled run). Plan refuses them like any execute tool.
//! - They are all execute tools. None runs a shell: every value goes to the program as an
//!   argument (or, for AppleScript, through `argv`), never into script text.
//! - They run as async jobs, outside the path guard's lock, with a time limit. Dropping a job
//!   (Stop) kills its program. A macOS permission prompt can keep a program waiting, and must not
//!   hold up the rest of the app.
//! - A tool that names a file (`open_path`, `screenshot`) names it as a library path, so the path
//!   guard's hard limits apply.

use serde_json::{json, Value};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncWriteExt;

use crate::gate::{Action, AsyncJob, Target, Tool, ToolContext, ToolEnv, ToolKind};

/// A group of actions with its own two switches in Settings.
#[derive(serde::Serialize)]
pub struct Group {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
}

pub const GROUPS: &[Group] = &[
    Group {
        id: "files",
        label: "Open files and folders",
        description: "Open a note or file in its app, or show it in Finder. Only inside your library folders.",
    },
    Group {
        id: "apps",
        label: "Quit, hide or switch to an app",
        description: "Quitting can lose unsaved work, so you may want this one to ask.",
    },
    Group {
        id: "volume",
        label: "Volume and mute",
        description: "Read or set the output volume, or mute.",
    },
    Group {
        id: "clipboard",
        label: "Clipboard",
        description: "Read and write the clipboard. Reading can reveal something you copied, such as a password.",
    },
    Group {
        id: "notify",
        label: "Notifications",
        description: "Show a notification, for example when something finishes.",
    },
    Group {
        id: "shortcuts",
        label: "Run Shortcuts",
        description: "List and run shortcuts from the Shortcuts app by name. A shortcut can do almost anything, so use ones you made and trust.",
    },
    Group {
        id: "screenshot",
        label: "Screenshots",
        description: "Save a picture of the screen into a library folder. Needs Screen Recording permission.",
    },
];

pub fn group_ids() -> impl Iterator<Item = &'static str> {
    GROUPS.iter().map(|g| g.id)
}

/// The group a tool belongs to.
pub fn group_of(tool: &str) -> Option<&'static str> {
    Some(match tool {
        "open_path" => "files",
        "app_control" => "apps",
        "set_volume" => "volume",
        "clipboard_read" | "clipboard_write" => "clipboard",
        "notify" => "notify",
        "list_shortcuts" | "run_shortcut" => "shortcuts",
        "screenshot" => "screenshot",
        _ => return None,
    })
}

/// The tools, for the gate's registry.
pub fn tools() -> Vec<Box<dyn Tool>> {
    vec![
        Box::new(OpenPath),
        Box::new(AppControl),
        Box::new(SetVolume),
        Box::new(ClipboardRead),
        Box::new(ClipboardWrite),
        Box::new(Notify),
        Box::new(ListShortcuts),
        Box::new(RunShortcut),
        Box::new(Screenshot),
    ]
}

/// Whether a call to `tool` is for a group the user trusts to run unasked.
pub fn is_trusted(tool: &str, env: &ToolEnv) -> bool {
    group_of(tool).is_some_and(|g| env.mac_trusted.iter().any(|t| t == g))
}

const MAX_TEXT_BYTES: usize = 64 * 1024;
const TIMEOUT: Duration = Duration::from_secs(60);

fn check_on(tool: &str, env: &ToolEnv) -> Result<(), String> {
    let group = group_of(tool).unwrap_or_default();
    if !cfg!(target_os = "macos") {
        return Err("Mac actions only work on macOS".into());
    }
    if env.mac_on.iter().any(|g| g == group) {
        Ok(())
    } else {
        let label = GROUPS
            .iter()
            .find(|g| g.id == group)
            .map_or(group, |g| g.label);
        Err(format!(
            "\"{label}\" is turned off. Tell the user they can turn it on in [Settings › Permissions](#/settings/permissions), under \"Mac actions\"."
        ))
    }
}

fn text<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

/// What a tool says if the gate ever calls `run`: these tools only run as async jobs.
const ASYNC_ONLY: &str = "internal: Mac actions run asynchronously";

/// The output of a finished program.
#[derive(Debug)]
pub(crate) struct Ran {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

fn capped(bytes: &[u8]) -> String {
    let end = bytes.len().min(MAX_TEXT_BYTES);
    String::from_utf8_lossy(&bytes[..end]).into_owned()
}

/// Runs a program with arguments (no shell), an optional standard input, and a time limit. If the
/// future is dropped (the user pressed Stop), the program is killed.
pub(crate) async fn run_program(
    program: &str,
    args: Vec<String>,
    stdin: Option<Vec<u8>>,
    limit: Duration,
) -> Result<Ran, String> {
    let mut child = tokio::process::Command::new(program)
        .args(&args)
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Couldn't start {program}: {e}"))?;
    if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
        // On its own task, so a program that writes before it reads can't stall us.
        tokio::spawn(async move {
            let _ = pipe.write_all(&bytes).await;
        });
    }
    match tokio::time::timeout(limit, child.wait_with_output()).await {
        Ok(Ok(out)) => Ok(Ran {
            ok: out.status.success(),
            stdout: capped(&out.stdout),
            stderr: capped(&out.stderr),
        }),
        Ok(Err(e)) => Err(format!("Couldn't wait for {program}: {e}")),
        // The child was moved into `wait_with_output` and is killed as that future drops.
        Err(_) => Err(format!("{program} took longer than {} s", limit.as_secs())),
    }
}

/// Runs AppleScript with values passed as `argv`, so none of them can become script text.
async fn osascript(script: &[&str], argv: &[String]) -> Result<String, String> {
    let mut args = vec!["-e".to_string(), "on run argv".to_string()];
    for line in script {
        args.push("-e".into());
        args.push((*line).to_string());
    }
    args.push("-e".into());
    args.push("end run".into());
    args.push("--".into());
    args.extend(argv.iter().cloned());
    let r = run_program("osascript", args, None, TIMEOUT).await?;
    if r.ok {
        Ok(r.stdout.trim().to_string())
    } else {
        Err(explain(&r.stderr))
    }
}

/// Turns a program's error text into a line the assistant can pass on. macOS asks the user for
/// permission the first time an app is controlled, and says so with these numbers.
fn explain(stderr: &str) -> String {
    let s = stderr.trim();
    if s.contains("-1743") || s.contains("not authorized") || s.contains("-25211") {
        "macOS hasn't allowed this. The user can allow it in System Settings › Privacy & Security (Automation or Accessibility) for Local Chat.".into()
    } else if s.is_empty() {
        "It didn't work".into()
    } else {
        s.chars().take(300).collect()
    }
}

/// An app name is passed to `open` or AppleScript as one argument; this keeps it plain.
fn app_name(input: &Value) -> Result<String, String> {
    let name = text(input, "app").ok_or("Say which app")?;
    if crate::open_app::valid_app_name(name) {
        Ok(name.to_string())
    } else {
        Err("That isn't an app name. Use only its name, such as \"Slack\"".into())
    }
}

fn plain(summary: impl Into<String>) -> Action {
    Action {
        kind: ToolKind::Execute,
        summary: summary.into(),
        details: String::new(),
        targets: Vec::new(),
    }
}

/// The library and path of a call that names a file.
fn file_target(input: &Value, env: &ToolEnv) -> Result<(String, String), String> {
    let library = env.library(input.get("library").and_then(Value::as_str))?;
    let path = text(input, "path").ok_or("A path is required")?;
    Ok((library.id.clone(), path.trim_end_matches('/').to_string()))
}

// ---- open_path ------------------------------------------------------------------------------

pub struct OpenPath;

/// File types that run code or install something when opened. `open` would start them, so they
/// can be shown in Finder (`reveal`) but never opened here, however the group is set.
const CODE_TYPES: &[&str] = &[
    "command",
    "tool",
    "app",
    "action",
    "workflow",
    "terminal",
    "term",
    "scpt",
    "scptd",
    "applescript",
    "shortcut",
    "sh",
    "zsh",
    "bash",
    "csh",
    "ksh",
    "pkg",
    "mpkg",
    "dmg",
    "jar",
    "prefpane",
    "saver",
    "plugin",
    "kext",
    "mobileconfig",
    "webloc",
    "inetloc",
    "fileloc",
];

/// Why a file can't be opened, when opening it could run code.
fn opens_code(given: &str, resolved: &std::path::Path) -> Option<&'static str> {
    let has_code_type = |p: &std::path::Path| {
        p.extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| CODE_TYPES.iter().any(|t| e.eq_ignore_ascii_case(t)))
    };
    #[cfg(unix)]
    let executable = {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(resolved)
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    };
    #[cfg(not(unix))]
    let executable = false;
    (has_code_type(std::path::Path::new(given)) || has_code_type(resolved) || executable).then_some(
        "That file can run code when opened, so it isn't opened here. Use reveal to show it in Finder",
    )
}

impl OpenPath {
    fn job(&self, input: &Value, ctx: &ToolContext) -> Result<AsyncJob, String> {
        let (library_id, path) = file_target(input, ctx.env)?;
        let p = ctx
            .guard
            .resolve(Some(&library_id), &path)
            .map_err(|e| e.to_string())?;
        if !p.absolute.exists() {
            return Err(format!("There is nothing at {path}"));
        }
        let reveal = input.get("reveal").and_then(Value::as_bool) == Some(true);
        if !reveal {
            if let Some(why) = opens_code(&path, &p.absolute) {
                return Err(why.into());
            }
        }
        let mut args = Vec::new();
        if reveal {
            args.push("-R".to_string());
        }
        args.push(p.absolute.display().to_string());
        Ok(Box::pin(async move {
            let r = run_program("open", args, None, TIMEOUT).await?;
            if r.ok {
                Ok(format!(
                    "{} {path}",
                    if reveal { "Showed" } else { "Opened" }
                ))
            } else {
                Err(explain(&r.stderr))
            }
        }))
    }
}

impl Tool for OpenPath {
    fn name(&self) -> &str {
        "open_path"
    }
    fn description(&self) -> &str {
        "Open a file or folder from a library in its default app, or show it in Finder (reveal: true). Scripts, apps and installers can only be shown, not opened."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {
            "path": {"type": "string", "description": "Path inside the library"},
            "library": {"type": "string"},
            "reveal": {"type": "boolean", "description": "Show it in Finder instead of opening it"}
        }, "required": ["path"]})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        let (library_id, path) = file_target(input, env)?;
        let reveal = input.get("reveal").and_then(Value::as_bool) == Some(true);
        Ok(Action {
            kind: ToolKind::Execute,
            summary: format!("{} {path}", if reveal { "Show in Finder:" } else { "Open" }),
            details: String::new(),
            targets: vec![Target {
                library_id: Some(library_id),
                path,
            }],
        })
    }
    // Checked before the question, so a file that can't be opened never asks to be.
    fn preview(&self, input: &Value, ctx: &ToolContext, _a: &mut Action) -> Result<(), String> {
        self.job(input, ctx).map(|_| ())
    }
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        Some(self.job(input, ctx))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

// ---- app_control ----------------------------------------------------------------------------

pub struct AppControl;

#[derive(Clone, Copy)]
enum AppVerb {
    Quit,
    Hide,
    Activate,
}

fn app_verb(input: &Value) -> Result<AppVerb, String> {
    match text(input, "action") {
        Some("quit") => Ok(AppVerb::Quit),
        Some("hide") => Ok(AppVerb::Hide),
        Some("activate") => Ok(AppVerb::Activate),
        _ => Err("action must be quit, hide or activate".into()),
    }
}

/// The script for quit and hide. It finds the running app through System Events, which never
/// shows a "where is this app?" window for a name it doesn't know (naming an unknown app to
/// `tell application` does), and says "not running" when there is no such process.
fn running_app_script(quit: bool) -> Vec<&'static str> {
    let mut lines = vec![
        "tell application \"System Events\"",
        "set ps to every process whose name is (item 1 of argv) and background only is false",
        "if (count of ps) is 0 then return \"not running\"",
    ];
    if quit {
        lines.extend([
            "set bid to bundle identifier of item 1 of ps",
            "end tell",
            "tell application id bid to quit",
        ]);
    } else {
        lines.extend(["set visible of item 1 of ps to false", "end tell"]);
    }
    lines.push("return \"done\"");
    lines
}

impl Tool for AppControl {
    fn name(&self) -> &str {
        "app_control"
    }
    fn description(&self) -> &str {
        "Quit, hide or bring to the front an app, by its name. Quit and hide only act on a running app. To start an app, use open_app."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {
            "app": {"type": "string"},
            "action": {"type": "string", "enum": ["quit", "hide", "activate"]}
        }, "required": ["app", "action"]})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        let app = app_name(input)?;
        let verb = match app_verb(input)? {
            AppVerb::Quit => "Quit",
            AppVerb::Hide => "Hide",
            AppVerb::Activate => "Switch to",
        };
        Ok(plain(format!("{verb} {app}")))
    }
    fn prepare_async(&self, input: &Value, _ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let (app, verb) = match (app_name(input), app_verb(input)) {
            (Ok(a), Ok(v)) => (a, v),
            (Err(e), _) | (_, Err(e)) => return Some(Err(e)),
        };
        Some(Ok(Box::pin(async move {
            if let AppVerb::Activate = verb {
                // `open -a` says so plainly when there is no such app.
                let r = run_program("open", vec!["-a".into(), app.clone()], None, TIMEOUT).await?;
                return if r.ok {
                    Ok(format!("Switched to {app}"))
                } else {
                    Err(explain(&r.stderr))
                };
            }
            let script = running_app_script(matches!(verb, AppVerb::Quit));
            let out = osascript(&script, std::slice::from_ref(&app)).await?;
            Ok(match (out.as_str(), verb) {
                ("not running", _) => format!("{app} isn't running"),
                (_, AppVerb::Quit) => format!("Asked {app} to quit"),
                _ => format!("Hid {app}"),
            })
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

// ---- set_volume -----------------------------------------------------------------------------

pub struct SetVolume;

fn volume_change(input: &Value) -> Result<(Option<u8>, Option<bool>), String> {
    let level = match input.get("level") {
        None | Some(Value::Null) => None,
        Some(v) => {
            let n = v.as_f64().ok_or("level must be a number from 0 to 100")?;
            if !(0.0..=100.0).contains(&n) {
                return Err("level must be from 0 to 100".into());
            }
            Some(n.round() as u8)
        }
    };
    let muted = input.get("muted").and_then(Value::as_bool);
    Ok((level, muted))
}

impl Tool for SetVolume {
    fn name(&self) -> &str {
        "set_volume"
    }
    fn description(&self) -> &str {
        "Set the output volume (level 0 to 100) and/or mute or unmute it. With neither, it reads the current volume."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {
            "level": {"type": "integer", "minimum": 0, "maximum": 100},
            "muted": {"type": "boolean"}
        }})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        Ok(plain(match volume_change(input)? {
            (None, None) => "Read the volume".to_string(),
            (Some(l), None) => format!("Set the volume to {l}"),
            (None, Some(true)) => "Mute".to_string(),
            (None, Some(false)) => "Unmute".to_string(),
            (Some(l), Some(m)) => format!(
                "Set the volume to {l} and {}",
                if m { "mute" } else { "unmute" }
            ),
        }))
    }
    fn prepare_async(&self, input: &Value, _ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let (level, muted) = match volume_change(input) {
            Ok(c) => c,
            Err(e) => return Some(Err(e)),
        };
        Some(Ok(Box::pin(async move {
            if let Some(l) = level {
                osascript(&[&format!("set volume output volume {l}")], &[]).await?;
            }
            if let Some(m) = muted {
                osascript(&[&format!("set volume output muted {m}")], &[]).await?;
            }
            let now = osascript(
                &[
                    "set s to get volume settings",
                    "return (output volume of s as text) & \",\" & (output muted of s as text)",
                ],
                &[],
            )
            .await?;
            let (vol, mute) = now.split_once(',').unwrap_or((&now, "false"));
            Ok(format!(
                "Volume {vol}{}",
                if mute.trim() == "true" { ", muted" } else { "" }
            ))
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

// ---- clipboard ------------------------------------------------------------------------------

pub struct ClipboardRead;

impl Tool for ClipboardRead {
    fn name(&self) -> &str {
        "clipboard_read"
    }
    fn description(&self) -> &str {
        "Read the text on the clipboard (up to 64 KB)."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {}})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, _input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        Ok(plain("Read the clipboard"))
    }
    fn prepare_async(
        &self,
        _input: &Value,
        _ctx: &ToolContext,
    ) -> Option<Result<AsyncJob, String>> {
        Some(Ok(Box::pin(async {
            let r = run_program("pbpaste", Vec::new(), None, TIMEOUT).await?;
            if !r.ok {
                return Err(explain(&r.stderr));
            }
            Ok(if r.stdout.is_empty() {
                "The clipboard has no text".into()
            } else {
                r.stdout
            })
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

pub struct ClipboardWrite;

impl Tool for ClipboardWrite {
    fn name(&self) -> &str {
        "clipboard_write"
    }
    fn description(&self) -> &str {
        "Put text on the clipboard, replacing what was there."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        let t = clip_text(input)?;
        Ok(Action {
            details: t.to_string(),
            ..plain("Replace the clipboard with this text")
        })
    }
    fn prepare_async(&self, input: &Value, _ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let bytes = match clip_text(input) {
            Ok(t) => t.as_bytes().to_vec(),
            Err(e) => return Some(Err(e)),
        };
        Some(Ok(Box::pin(async move {
            let r = run_program("pbcopy", Vec::new(), Some(bytes), TIMEOUT).await?;
            if r.ok {
                Ok("Copied to the clipboard".into())
            } else {
                Err(explain(&r.stderr))
            }
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

fn clip_text(input: &Value) -> Result<&str, String> {
    let t = input
        .get("text")
        .and_then(Value::as_str)
        .ok_or("text is required")?;
    if t.len() > MAX_TEXT_BYTES || t.contains('\0') {
        return Err("That text is too long for the clipboard".into());
    }
    Ok(t)
}

// ---- notify ---------------------------------------------------------------------------------

pub struct Notify;

impl Tool for Notify {
    fn name(&self) -> &str {
        "notify"
    }
    fn description(&self) -> &str {
        "Show a macOS notification with a message and an optional title."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {
            "message": {"type": "string"}, "title": {"type": "string"}
        }, "required": ["message"]})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        let m = text(input, "message").ok_or("message is required")?;
        Ok(Action {
            details: m.to_string(),
            ..plain("Show a notification")
        })
    }
    fn prepare_async(&self, input: &Value, _ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let Some(m) = text(input, "message") else {
            return Some(Err("message is required".into()));
        };
        let cap = |s: &str| s.chars().take(500).collect::<String>();
        let argv = vec![cap(m), cap(text(input, "title").unwrap_or("Local Chat"))];
        Some(Ok(Box::pin(async move {
            osascript(
                &["display notification (item 1 of argv) with title (item 2 of argv)"],
                &argv,
            )
            .await?;
            Ok("Showed the notification".into())
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

// ---- shortcuts ------------------------------------------------------------------------------

pub struct ListShortcuts;

impl Tool for ListShortcuts {
    fn name(&self) -> &str {
        "list_shortcuts"
    }
    fn description(&self) -> &str {
        "List the names of the shortcuts in the Shortcuts app."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {}})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, _input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        Ok(plain("List your shortcuts"))
    }
    fn prepare_async(
        &self,
        _input: &Value,
        _ctx: &ToolContext,
    ) -> Option<Result<AsyncJob, String>> {
        Some(Ok(Box::pin(async {
            let r = run_program("shortcuts", vec!["list".into()], None, TIMEOUT).await?;
            if r.ok {
                Ok(if r.stdout.trim().is_empty() {
                    "There are no shortcuts".into()
                } else {
                    r.stdout
                })
            } else {
                Err(explain(&r.stderr))
            }
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

pub struct RunShortcut;

fn shortcut_name(input: &Value) -> Result<&str, String> {
    let n = text(input, "name").ok_or("name is required")?;
    if n.chars().count() > 120 || n.chars().any(char::is_control) || n.starts_with('-') {
        return Err("That isn't a shortcut name".into());
    }
    Ok(n)
}

impl Tool for RunShortcut {
    fn name(&self) -> &str {
        "run_shortcut"
    }
    fn description(&self) -> &str {
        "Run a shortcut from the Shortcuts app by its exact name (see list_shortcuts) and return what it outputs."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        let n = shortcut_name(input)?;
        Ok(plain(format!("Run the shortcut \"{n}\"")))
    }
    fn prepare_async(&self, input: &Value, _ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let n = match shortcut_name(input) {
            Ok(n) => n.to_string(),
            Err(e) => return Some(Err(e)),
        };
        Some(Ok(Box::pin(async move {
            let r = run_program("shortcuts", vec!["run".into(), n.clone()], None, TIMEOUT).await?;
            if r.ok {
                Ok(if r.stdout.trim().is_empty() {
                    format!("Ran \"{n}\"")
                } else {
                    r.stdout
                })
            } else {
                Err(explain(&r.stderr))
            }
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

// ---- screenshot -----------------------------------------------------------------------------

pub struct Screenshot;

fn png_path(input: &Value, env: &ToolEnv) -> Result<(String, String), String> {
    let (library, path) = file_target(input, env)?;
    if !path.to_ascii_lowercase().ends_with(".png") {
        return Err("The path must end in .png".into());
    }
    Ok((library, path))
}

impl Screenshot {
    fn job(&self, input: &Value, ctx: &ToolContext) -> Result<AsyncJob, String> {
        let (library_id, path) = png_path(input, ctx.env)?;
        let p = ctx
            .guard
            .resolve(Some(&library_id), &path)
            .map_err(|e| e.to_string())?;
        if p.absolute.exists() {
            return Err(format!("{path} already exists. Pick a new name"));
        }
        if !p.absolute.parent().is_some_and(|d| d.is_dir()) {
            return Err("The folder for that path doesn't exist".into());
        }
        let file = p.absolute;
        Ok(Box::pin(async move {
            // -x: no sound.
            let args = vec!["-x".to_string(), file.display().to_string()];
            let r = run_program("screencapture", args, None, TIMEOUT).await?;
            let size = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
            // A refused Screen Recording permission gives an empty or missing file.
            if r.ok && size > 0 {
                Ok(format!("Saved a screenshot to {path}"))
            } else {
                let _ = std::fs::remove_file(&file);
                Err("The screenshot didn't save. The user may need to allow Screen Recording for Local Chat in System Settings › Privacy & Security.".into())
            }
        }))
    }
}

impl Tool for Screenshot {
    fn name(&self) -> &str {
        "screenshot"
    }
    fn description(&self) -> &str {
        "Save a screenshot of the whole screen as a PNG at a path in a library. It doesn't show the picture to anyone."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {
            "path": {"type": "string", "description": "Where to save it, ending in .png"},
            "library": {"type": "string"}
        }, "required": ["path"]})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        check_on(self.name(), env)?;
        let (library_id, path) = png_path(input, env)?;
        Ok(Action {
            kind: ToolKind::Execute,
            summary: format!("Save a screenshot to {path}"),
            details: String::new(),
            targets: vec![Target {
                library_id: Some(library_id),
                path,
            }],
        })
    }
    fn preview(&self, input: &Value, ctx: &ToolContext, _a: &mut Action) -> Result<(), String> {
        self.job(input, ctx).map(|_| ())
    }
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        Some(self.job(input, ctx))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err(ASYNC_ONLY.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    fn env(on: &[&str]) -> ToolEnv {
        ToolEnv {
            mac_on: on.iter().map(|g| g.to_string()).collect(),
            ..Default::default()
        }
    }

    #[test]
    fn every_tool_belongs_to_a_listed_group() {
        for t in tools() {
            let g = group_of(t.name()).unwrap_or_else(|| panic!("{} has no group", t.name()));
            assert!(group_ids().any(|id| id == g), "{g}");
            assert_eq!(t.kind(), ToolKind::Execute);
        }
        assert_eq!(group_of("read_note"), None);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn a_tool_is_refused_until_its_group_is_on() {
        let off = SetVolume.plan(&json!({ "level": 30 }), &env(&[]));
        assert!(off.unwrap_err().contains("turned off"));
        let on = SetVolume
            .plan(&json!({ "level": 30 }), &env(&["volume"]))
            .unwrap();
        assert_eq!(on.summary, "Set the volume to 30");
        // Another group's switch doesn't turn it on.
        assert!(SetVolume.plan(&json!({}), &env(&["clipboard"])).is_err());
    }

    #[test]
    fn trust_follows_the_group() {
        let e = ToolEnv {
            mac_trusted: vec!["volume".into()],
            ..Default::default()
        };
        assert!(is_trusted("set_volume", &e));
        assert!(!is_trusted("clipboard_read", &e));
        assert!(!is_trusted("run_command", &e));
    }

    #[test]
    fn volume_is_checked() {
        assert_eq!(
            volume_change(&json!({ "level": 42.4 })),
            Ok((Some(42), None))
        );
        assert_eq!(
            volume_change(&json!({ "muted": true })),
            Ok((None, Some(true)))
        );
        assert!(volume_change(&json!({ "level": 101 })).is_err());
        assert!(volume_change(&json!({ "level": -1 })).is_err());
        assert!(volume_change(&json!({ "level": "loud" })).is_err());
    }

    #[test]
    fn names_stay_plain() {
        assert!(app_name(&json!({ "app": "Slack" })).is_ok());
        assert!(app_name(&json!({ "app": "Slack\" to quit" })).is_err());
        assert!(app_name(&json!({})).is_err());
        assert!(shortcut_name(&json!({ "name": "Focus: Work" })).is_ok());
        assert!(shortcut_name(&json!({ "name": "--help" })).is_err());
        assert!(shortcut_name(&json!({ "name": "a\nb" })).is_err());
    }

    #[test]
    fn a_screenshot_must_be_a_png() {
        let e = ToolEnv {
            libraries: vec![crate::gate::LibraryRef {
                id: "l".into(),
                label: "Lib".into(),
            }],
            ..Default::default()
        };
        assert!(png_path(&json!({ "path": "Shots/a.PNG" }), &e).is_ok());
        assert!(png_path(&json!({ "path": "Shots/a.txt" }), &e).is_err());
    }

    fn block_on<T>(f: impl std::future::Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(f)
    }

    #[test]
    fn programs_run_without_a_shell_and_time_out() {
        let limit = Duration::from_secs(5);
        let r = block_on(run_program("echo", vec!["a; echo b".into()], None, limit)).unwrap();
        assert_eq!(r.stdout.trim(), "a; echo b");
        let r = block_on(run_program(
            "cat",
            Vec::new(),
            Some(b"hello".to_vec()),
            limit,
        ))
        .unwrap();
        assert_eq!(r.stdout, "hello");
        let slow = block_on(run_program(
            "sleep",
            vec!["5".into()],
            None,
            Duration::from_millis(100),
        ));
        assert!(slow.unwrap_err().contains("took longer"));
    }

    #[test]
    fn a_big_stdin_to_a_program_that_writes_first_does_not_stall() {
        // `cat` writes as it reads: with the input written on the same task as the reading, a
        // large one fills both pipes.
        let big = vec![b'x'; 1_000_000];
        let r = block_on(run_program(
            "cat",
            Vec::new(),
            Some(big),
            Duration::from_secs(10),
        ))
        .unwrap();
        assert_eq!(r.stdout.len(), MAX_TEXT_BYTES);
    }

    #[test]
    fn files_that_run_code_are_shown_but_not_opened() {
        use std::path::Path;
        for name in [
            "x.command",
            "X.COMMAND",
            "Some.app",
            "i.pkg",
            "s.sh",
            "w.workflow",
            "a.scpt",
            "l.webloc",
        ] {
            assert!(
                opens_code(name, Path::new("/nope/other")).is_some(),
                "{name}"
            );
        }
        // A link whose real file is a script counts too.
        assert!(opens_code("link.txt", Path::new("/nope/real.command")).is_some());
        for name in ["note.md", "a.pdf", "pic.png", "folder", "sh"] {
            assert!(
                opens_code(name, Path::new("/nope/other")).is_none(),
                "{name}"
            );
        }
    }

    #[test]
    #[cfg(unix)]
    fn an_executable_file_is_not_opened_whatever_it_is_called() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("mac-actions-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("notes.txt");
        std::fs::write(&f, "echo hi").unwrap();
        assert!(opens_code("notes.txt", &f).is_none());
        std::fs::set_permissions(&f, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(opens_code("notes.txt", &f).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn quit_and_hide_look_for_a_running_app_first() {
        for quit in [true, false] {
            let script = running_app_script(quit).join("\n");
            assert!(script.contains("System Events"));
            assert!(script.contains("then return \"not running\""));
            // Naming an app to `tell application` is only done by id, after finding it running.
            assert_eq!(script.contains("tell application id bid to quit"), quit);
            assert!(!script.contains("tell application (item"));
        }
    }
}
