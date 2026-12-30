//! The permission gate (build plan task 5.2, section 3). Every tool call the model makes comes
//! here, from the webview's tool loop, and nothing runs unless the gate allows it:
//!
//! 1. The tool is looked up in Rust's registry and describes exactly what the call will do,
//!    including every path it touches. Bad input fails here, before anything else.
//! 2. **Hard limits first, in every mode** (Manual, Accept edits, Plan, Bypass, Auto): each path
//!    must pass the path guard (approved folders only, never `.obsidian`, no `..`, no symlink
//!    escape, no absolute path outside). A call that fails is blocked and never offered for
//!    approval, so no click in the UI can override it.
//! 3. Then the mode decides: allow, ask, or deny. Manual (docs/decisions.md D13): reads run,
//!    writes and executes ask every time. Modes not implemented yet are treated as Manual.
//! 4. An approval is held here, keyed by an id the webview chose for the call, and answered by
//!    `answer`. Cancelling drops it.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tokio::sync::oneshot;

use crate::pathguard::PathGuard;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ToolKind {
    Read,
    Write,
    Execute,
}

/// A path a call touches, as the tool understood its input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    /// Library the path is relative to; None for an absolute path.
    pub library_id: Option<String>,
    pub path: String,
}

/// Exactly what a call will do, shown in the approval prompt.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    /// From the tool, not the call: a call can't make itself look like a read.
    pub kind: ToolKind,
    /// One line, for example "Delete Notes/Old.md".
    pub summary: String,
    /// Everything else the user needs to decide: the new content, the command, and so on.
    pub details: String,
    pub targets: Vec<Target>,
}

/// A library as the tools see it: the model names it by label (or id).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LibraryRef {
    pub id: String,
    pub label: String,
}

/// A project, as the artifact tool looks it up by name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectRef {
    pub name: String,
    pub id: String,
    /// The project's folder name.
    pub slug: String,
    pub library_id: String,
    /// The project's folder, relative to its library.
    pub folder: String,
}

/// What a tool knows while planning and running, besides its input.
#[derive(Debug, Clone, Default)]
pub struct ToolEnv {
    /// The answer goes to a widget or the floating window, not the model, so a longer one is kept
    /// whole. `call_granted` sets it.
    pub for_view: bool,
    /// The folders the call may use: every library, or only the chat's own (`folders`).
    pub libraries: Vec<LibraryRef>,
    /// Settings › Integrations › "Let the assistant run commands" (off by default).
    pub shell_enabled: bool,
    /// The chat limits its tools to some folders (its `folders` list): `libraries` is already
    /// just those, and calls with targets anywhere else are blocked.
    pub limited: bool,
    /// Settings › Integrations › Web search: the SearXNG address, when the tool is turned on.
    pub web_search: Option<String>,
    /// Settings › Integrations › Browser: the Ladybird WebDriver program, when the tool is on.
    pub browser: Option<std::path::PathBuf>,
    /// The agent folder's library id, when one is chosen. Memory is kept only there.
    pub agent_library: Option<String>,
    /// Command patterns the user chose "Always allow" for (`command_pattern_for`).
    pub command_patterns: Vec<String>,
    /// Apps the `open_app` tool opens without asking in Accept edits and Auto.
    pub open_apps: Vec<String>,
    /// Settings › Permissions › "Let the assistant open apps" (off by default).
    pub open_apps_on: bool,
    /// ...for any app, not only `open_apps`.
    /// ...and run without asking in Accept edits and Auto, for any app or only `open_apps`.
    pub open_apps_trusted: bool,
    pub open_apps_any: bool,
    /// The Mac action groups that are on, and those that run without asking (`mac_actions.rs`).
    pub mac_on: Vec<String>,
    pub mac_trusted: Vec<String>,
    /// Settings › General › Experimental › "Always allow" for commands: without it no pattern is
    /// offered and the saved ones don't apply.
    pub always_allow_commands: bool,
    /// Settings › General › Experimental › Background commands (needs the shell switch too).
    pub background_enabled: bool,
    /// Set for a chat with a code folder, which is then `libraries` (`code_tools.rs`).
    pub code: Option<crate::code_tools::CodeEnv>,
    /// The chat the call is for, so background commands belong to one chat (`background.rs`).
    pub chat_key: String,
    /// The projects in `libraries`. Filled only for `create_artifact`, which puts a page in its
    /// project's folder; scanning for them on every call would be wasted work.
    pub projects: Vec<ProjectRef>,
}

impl ToolEnv {
    /// The library a call means: by id or label (any case), or the only one there is.
    pub fn library(&self, named: Option<&str>) -> Result<&LibraryRef, String> {
        match named.map(str::trim).filter(|n| !n.is_empty()) {
            Some(n) => self
                .libraries
                .iter()
                .find(|l| l.id == n || l.label.eq_ignore_ascii_case(n))
                .ok_or_else(|| format!("There is no library called \"{n}\". {}", self.names())),
            None => match self.libraries.as_slice() {
                [only] => Ok(only),
                [] if self.limited => Err(LIMITED_TO_NONE.into()),
                [] => Err("No chat folders or vaults are set up yet".into()),
                _ => Err(format!("Say which library. {}", self.names())),
            },
        }
    }

    fn names(&self) -> String {
        let names: Vec<_> = self
            .libraries
            .iter()
            .map(|l| format!("\"{}\"", l.label))
            .collect();
        format!("Libraries: {}", names.join(", "))
    }
}

const LIMITED_TO_NONE: &str =
    "This chat can't use any of your folders. Choose its folders in the chat's ⋯ menu.";

/// Why a call reaches outside the chat's own folders, if it does (and the chat limits them).
/// An absolute path is outside every folder the chat chose.
pub fn outside_chat_folders(action: &Action, env: &ToolEnv) -> Option<String> {
    if !env.limited {
        return None;
    }
    let inside = |t: &Target| {
        t.library_id
            .as_deref()
            .is_some_and(|id| env.libraries.iter().any(|l| l.id == id))
    };
    let outside = action.targets.iter().find(|t| !inside(t))?;
    Some(if env.libraries.is_empty() {
        format!("{}: {LIMITED_TO_NONE}", outside.path)
    } else {
        format!(
            "{}: this chat can only use its own folders. {}",
            outside.path,
            env.names()
        )
    })
}

/// Whether a call that changes things touches the chat's own file (`chat_key`, "<library
/// id>/<path>"). A chat may change and delete other chats, but never itself: its file holds its
/// own settings, such as the folders it may use. Files are compared as files, not by how their
/// path is written, so a different spelling of the name (in case, on macOS) still matches, and
/// on a case-sensitive disk a file that only differs in case doesn't.
pub fn changes_own_chat(action: &Action, chat_key: &str, guard: &PathGuard) -> bool {
    if action.kind == ToolKind::Read {
        return false;
    }
    let Some((library, path)) = chat_key.split_once('/') else {
        return false;
    };
    let Ok(own) = guard.resolve(Some(library), path) else {
        return false;
    };
    action.targets.iter().any(|t| {
        guard
            .resolve(t.library_id.as_deref(), &t.path)
            .is_ok_and(|p| same_file(&p.absolute, &own.absolute))
    })
}

/// Whether two paths are the same file on disk. A path that doesn't exist yet (a note about to be
/// created) is no file at all.
fn same_file(a: &std::path::Path, b: &std::path::Path) -> bool {
    if a == b {
        return true;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (std::fs::metadata(a), std::fs::metadata(b)) {
            (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        // Windows file systems ignore case.
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    }
}

const OWN_CHAT: &str = "A chat can't change or delete its own file.";

pub struct ToolContext<'a> {
    pub guard: &'a PathGuard,
    pub env: &'a ToolEnv,
}

pub trait Tool: Send + Sync {
    fn name(&self) -> &str;
    fn description(&self) -> &str;
    /// JSON Schema of the input (an object schema).
    fn input_schema(&self) -> Value;
    /// Whether the tool reads, writes or executes. Decides what the modes ask about.
    fn kind(&self) -> ToolKind;
    /// The MCP server a tool belongs to, if it comes from one.
    fn server_id(&self) -> Option<&str> {
        None
    }
    /// The user chose "always allow this tool in Accept edits" (MCP tools only, task 6.3).
    fn trusted(&self) -> bool {
        false
    }
    /// A tool that reaches the internet names a group here, and the gate asks the first time a
    /// chat uses any tool of that group, in every mode but Bypass (D21). Later calls in that chat
    /// run as the mode says, until the app quits.
    fn first_use_group(&self) -> Option<&'static str> {
        None
    }
    /// Check the input and say what the call would do (`kind` is filled in from the tool).
    /// Must not touch anything.
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String>;
    /// Fill in what can only be known by looking (for an edit, the diff against the current
    /// note), or fail early (the note doesn't exist). Called only after the hard limits passed
    /// for `plan`'s targets, and may only read; it can't change the targets.
    fn preview(
        &self,
        _input: &Value,
        _ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        Ok(())
    }
    /// For tools that run a program (the shell): build the job while the guard is held; the
    /// gate then runs it without the lock, with its timeout and cancel. Other tools return None
    /// and use `run`.
    fn prepare_process(
        &self,
        _input: &Value,
        _ctx: &ToolContext,
    ) -> Option<Result<crate::process::ProcessJob, String>> {
        None
    }
    /// For tools that wait on something outside the app (an MCP server): an async job the gate
    /// runs without the guard's lock, with cancel. `Err` text becomes an `error` result.
    fn prepare_async(
        &self,
        _input: &Value,
        _ctx: &ToolContext,
    ) -> Option<Result<AsyncJob, String>> {
        None
    }
    /// Do it. Only called after the gate allowed `plan`'s action.
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String>;
}

/// What a scheduled run tells the model when a call would have asked the user.
pub const UNATTENDED_REFUSAL: &str =
    "This is a scheduled run and no one is here to approve this, so it was skipped. Say in your reply that you couldn't do it.";

/// A scheduled run sends its mode as `unattended:plan` or `unattended:accept-edits`. Returns the
/// mode to use, or None for an ordinary call. Only those two are honoured: anything else after
/// the prefix is Plan, so a schedule can never run as Auto or Bypass.
pub fn unattended_mode(mode: &str) -> Option<&'static str> {
    let rest = mode.strip_prefix("unattended:")?;
    Some(if rest == "accept-edits" {
        "accept-edits"
    } else {
        "plan"
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Manual,
    AcceptEdits,
    Plan,
    Bypass,
    Auto,
}

impl Mode {
    /// Unknown modes are Manual: asking for something unsupported can only be stricter.
    pub fn parse(s: &str) -> Mode {
        match s {
            "accept-edits" => Mode::AcceptEdits,
            "plan" => Mode::Plan,
            "bypass" => Mode::Bypass,
            "auto" => Mode::Auto,
            _ => Mode::Manual,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Ask,
    /// Auto: the rules engine wants the AI reviewer's view (task 7.2), for this reason.
    Review(String),
    Deny(String),
    Block(String),
}

/// Hard limits, then the mode.
pub fn decide(mode: Mode, action: &Action, guard: &PathGuard) -> Decision {
    decide_trusted(mode, action, guard, false)
}

/// `decide`, for a tool the user may have trusted in Accept edits.
pub fn decide_trusted(mode: Mode, action: &Action, guard: &PathGuard, trusted: bool) -> Decision {
    decide_call(mode, action, guard, trusted, false)
}

/// The full decision for one call: hard limits, then the mode. In Auto, the rules engine
/// (`rules.rs`) decides; what it marks "needs review" is asked until the reviewer exists (7.2).
/// The note the quick chat assistant keeps as its memory (the TypeScript side names it too:
/// `MEMORY_PATH` in `quickThread.ts`). Its text goes into the assistant's instructions on every
/// reply, so a change to it is never made without the user's say-so.
pub const MEMORY_NOTE: &str = "Quick chat memory.md";

/// The shell tool's name: its calls are the ones a command pattern can trust.
const SHELL_TOOL: &str = "run_command";

/// The command text of a shell call.
fn command_text(input: &Value) -> Option<String> {
    input
        .get("command")?
        .as_str()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty())
}

/// Whether a command uses anything a shell would act on besides a program and its words: chaining,
/// pipes, redirects, substitution or a new line. A pattern never trusts such a command, since
/// `git status; rm -rf ~` starts with `git status`.
pub fn has_shell_tricks(command: &str) -> bool {
    command.contains([
        '\n', '\r', ';', '&', '|', '<', '>', '`', '$', '(', ')', '\\',
    ])
}

/// Programs and subcommands that only read and never run the project's own code, which "Always
/// allow" can trust. Anything else is only offered as "Allow for this chat": `rm` and `curl`, and
/// also `pnpm test` or `cargo build`, which run scripts and build code the assistant could have
/// written without asking in Accept edits.
const TRUSTED: &[(&str, &[&str])] = &[
    ("git", &["status", "diff", "log", "show"]),
    ("ls", &[]),
    ("pwd", &[]),
    ("date", &[]),
    ("whoami", &[]),
];

/// Arguments that make a trusted command write somewhere or run another program.
const RISKY_ARGS: &[&str] = &[
    "--output",
    "--exec",
    "--upload-pack",
    "--open-files-in-pager",
    // Run programs set in the repository's own git config.
    "--ext-diff",
    "--textconv",
    "--no-index",
];

/// The pattern a command falls under, such as `git status` for `git status -s`, or None when no
/// pattern can trust it (not a listed program and subcommand, shell tricks, or a risky argument).
/// A stored pattern only ever matches commands this gives it for, so a hand-edited settings file
/// can't trust anything that isn't listed.
pub fn command_pattern_for(command: &str) -> Option<String> {
    if has_shell_tricks(command) {
        return None;
    }
    let words: Vec<&str> = command.split_whitespace().collect();
    let program = *words.first()?;
    let (_, subs) = TRUSTED.iter().find(|(p, _)| *p == program)?;
    if words
        .iter()
        .any(|w| RISKY_ARGS.iter().any(|r| w.starts_with(r)))
    {
        return None;
    }
    if subs.is_empty() {
        return Some(program.to_string());
    }
    let sub = *words.get(1)?;
    subs.contains(&sub).then(|| format!("{program} {sub}"))
}

/// The key of one "Allow for this chat": the chat, the tool, and what the call is about: the
/// command for a shell call, the files it touches, or else its whole input. So allowing one call
/// never allows the tool with other arguments (another recipient, another file).
fn chat_allow_key(req: &CallRequest, action: &Action) -> String {
    let scope = if req.name == SHELL_TOOL {
        command_text(&req.input).unwrap_or_default()
    } else if req.name == crate::background::START_TOOL {
        // A background command is the command and where it runs, not just the folder.
        let place = action
            .targets
            .iter()
            .map(|t| format!("{}:{}", t.library_id.as_deref().unwrap_or(""), t.path))
            .collect::<Vec<_>>()
            .join("\u{1}");
        format!(
            "{}\u{1}{place}",
            command_text(&req.input).unwrap_or_default()
        )
    } else if !action.targets.is_empty() {
        action
            .targets
            .iter()
            .map(|t| format!("{}:{}", t.library_id.as_deref().unwrap_or(""), t.path))
            .collect::<Vec<_>>()
            .join("\u{1}")
    } else {
        req.input.to_string()
    };
    format!("{}\0{}\0{scope}", req.chat_key, req.name)
}

/// What the user chose to remember with an answer, once checked against what the prompt offered.
#[derive(Debug, PartialEq, Eq)]
pub enum Remembered {
    Nothing,
    /// A command pattern to save in settings.
    Pattern(String),
    /// Always allow this MCP tool in Accept edits.
    AlwaysTool,
    /// Turn this MCP tool off.
    NeverTool,
}

/// Turns the webview's answer into the gate's, refusing a choice the prompt didn't offer, so an
/// answer can't ask for more than was shown.
pub fn parse_answer(
    offers: &Offers,
    allow: bool,
    remember: Option<&str>,
    reason: Option<String>,
) -> Result<(Answer, Remembered), String> {
    let refused = || "That prompt doesn't offer that choice".to_string();
    Ok(match (allow, remember) {
        (true, None) => (Answer::Allow, Remembered::Nothing),
        (true, Some("chat")) if offers.chat => (Answer::AllowForChat, Remembered::Nothing),
        (true, Some("always")) => {
            let what = if let Some(p) = &offers.pattern {
                Remembered::Pattern(p.clone())
            } else if offers.always_tool {
                Remembered::AlwaysTool
            } else {
                return Err(refused());
            };
            (Answer::Allow, what)
        }
        (false, Some("never")) if offers.never_tool => (
            Answer::Deny(Some(
                "You turned this tool off, so it won't be used. Don't ask for it again.".into(),
            )),
            Remembered::NeverTool,
        ),
        (false, None) => (
            Answer::Deny(reason.filter(|r| !r.trim().is_empty())),
            Remembered::Nothing,
        ),
        _ => return Err(refused()),
    })
}

/// Whether a call writes to notes the assistant reads its instructions from; those always ask.
fn touches_memory_note(action: &Action) -> bool {
    action.kind != ToolKind::Read && action.targets.iter().any(|t| is_memory_note(&t.path))
}

/// Whether a call writes to a code folder's project instructions, which are sent with every message.
/// `code_folders::instructions` follows a link inside the folder, so the file one leads to counts too.
fn touches_instructions(action: &Action, guard: &PathGuard) -> bool {
    action.kind == ToolKind::Write
        && action.targets.iter().any(|t| {
            t.library_id
                .as_deref()
                .filter(|id| crate::code_folders::is_code_folder_id(id))
                .is_some_and(|id| {
                    crate::code_tools::is_instruction_file(&t.path)
                        || is_linked_instructions(id, &t.path, guard)
                })
        })
}

fn is_linked_instructions(folder: &str, path: &str, guard: &PathGuard) -> bool {
    let Ok(target) = guard.resolve(Some(folder), path) else {
        return false;
    };
    crate::code_folders::INSTRUCTION_FILES.iter().any(|name| {
        // A link out of the folder isn't followed, so it brings in no instructions.
        let Ok(file) = guard.resolve(Some(folder), name) else {
            return false;
        };
        let leads_nowhere = file.absolute.is_symlink() && !file.absolute.exists();
        // A new file could be the one such a link is waiting for.
        leads_nowhere || same_file(&target.absolute, &file.absolute)
    })
}

fn is_memory_note(path: &str) -> bool {
    let mut parts = path.rsplit('/');
    let name = parts.next().unwrap_or("");
    // The agent folder's memory files (`memory.rs`) are sent with every reply too.
    let in_memory_folder = parts
        .next()
        .is_some_and(|dir| dir.eq_ignore_ascii_case(crate::memory::FOLDER));
    // A schedule is a prompt the app runs unattended, so a change to one always asks too.
    let in_schedules = path.rsplit_once('/').is_some_and(|(dir, _)| {
        dir.rsplit('/')
            .next()
            .is_some_and(|d| d.eq_ignore_ascii_case(crate::schedules::FOLDER))
    }) && name.to_ascii_lowercase().ends_with(".md");
    // A skill's SKILL.md is read as instructions in later chats, so it counts too.
    in_schedules
        || name.eq_ignore_ascii_case(MEMORY_NOTE)
        || name.eq_ignore_ascii_case("SKILL.md")
        // The persona is sent with every chat reply, so a change to it counts too. It is read
        // from the top of the agent folder, so only a file there counts, not one in a project.
        || (!path.contains('/') && name.eq_ignore_ascii_case("Persona.md"))
        || (in_memory_folder
            && crate::memory::FILES
                .iter()
                .any(|f| name.eq_ignore_ascii_case(f)))
}

pub fn decide_call(
    mode: Mode,
    action: &Action,
    guard: &PathGuard,
    trusted: bool,
    from_mcp: bool,
) -> Decision {
    let checks: Vec<crate::rules::TargetCheck> = action
        .targets
        .iter()
        .map(|t| match guard.resolve(t.library_id.as_deref(), &t.path) {
            Ok(_) => crate::rules::TargetCheck::Inside,
            Err(e) => crate::rules::TargetCheck::Refused(format!("{}: {e}", t.path)),
        })
        .collect();
    if let Some(crate::rules::TargetCheck::Refused(reason)) = checks
        .iter()
        .find(|c| matches!(c, crate::rules::TargetCheck::Refused(_)))
    {
        return Decision::Block(reason.clone());
    }
    // Text that reaches the assistant's instructions must not be able to make itself permanent:
    // modes that would let an edit through unasked (Accept edits, Auto) ask for this note.
    // Manual already asks, Plan denies, and Bypass is the user's explicit choice.
    if action.kind != ToolKind::Read
        && matches!(mode, Mode::AcceptEdits | Mode::Auto)
        && action.targets.iter().any(|t| is_memory_note(&t.path))
    {
        return Decision::Ask;
    }
    // A file that usually holds keys would reach the model, so reading one asks.
    if action.kind == ToolKind::Read
        && !from_mcp
        && mode != Mode::Bypass
        && action
            .targets
            .iter()
            .any(|t| crate::code_tools::is_secret_file(&t.path))
    {
        return Decision::Ask;
    }
    // Project instructions are sent with every message, so changing them always asks too.
    if matches!(mode, Mode::AcceptEdits | Mode::Auto) && touches_instructions(action, guard) {
        return Decision::Ask;
    }
    if mode == Mode::Auto {
        return match crate::rules::evaluate(crate::rules::Call {
            kind: action.kind,
            from_mcp,
            targets: &checks,
        }) {
            crate::rules::Verdict::Allow => Decision::Allow,
            crate::rules::Verdict::Block(reason) => Decision::Block(reason),
            crate::rules::Verdict::NeedsReview(why) => Decision::Review(why.text().to_string()),
        };
    }
    if trusted && mode == Mode::AcceptEdits && action.kind == ToolKind::Execute {
        return Decision::Allow;
    }
    mode_decision(mode, action.kind)
}

/// What each mode does with a call that passed the hard limits (task 5.4):
///
/// | mode         | read  | write | execute |
/// | ------------ | ----- | ----- | ------- |
/// | Manual       | allow | ask   | ask     |
/// | Accept edits | allow | allow | ask     |
/// | Plan         | allow | deny  | deny    |
/// | Bypass       | allow | allow | allow   |
/// | Auto         | the rules engine (`rules.rs`); "needs review" asks for now (7.2) |
pub fn mode_decision(mode: Mode, kind: ToolKind) -> Decision {
    use ToolKind::*;
    match (mode, kind) {
        (_, Read) => Decision::Allow,
        (Mode::Bypass, _) => Decision::Allow,
        (Mode::AcceptEdits, Write) => Decision::Allow,
        (Mode::Plan, _) => Decision::Deny(
            "Plan mode only reads. Approve the plan to let the assistant make changes.".into(),
        ),
        (Mode::Manual | Mode::AcceptEdits | Mode::Auto, _) => Decision::Ask,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OutcomeStatus {
    Ok,
    Error,
    Denied,
    Blocked,
    Cancelled,
}

/// What the webview's tool loop records (chat-format.md §4 statuses).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub status: OutcomeStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Auto's reviewer's verdict on this call, when it was asked (task 7.4).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review: Option<ReviewNote>,
    /// This denial switched the chat to Manual (3 in a row or 20 in a session, task 7.4).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub fallback: bool,
}

impl Outcome {
    pub(crate) fn of(
        status: OutcomeStatus,
        result: Option<String>,
        reason: Option<String>,
    ) -> Self {
        Self {
            status,
            result,
            reason,
            review: None,
            fallback: false,
        }
    }
}

/// What the reviewer said about a call, for the chat to show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewNote {
    /// "allow", "ask" or "deny".
    pub decision: String,
    pub reason: String,
}

/// Reviewer denials in a row, and in all, that switch a chat from Auto to Manual (task 7.4).
pub const FALLBACK_CONSECUTIVE: u32 = 3;
pub const FALLBACK_TOTAL: u32 = 20;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct Denials {
    in_a_row: u32,
    total: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallRequest {
    /// Chosen by the webview, unique per call; approvals and cancels refer to it.
    pub invocation_id: String,
    /// The chat the call belongs to, so the right chat shows the prompt.
    pub chat_key: String,
    pub mode: String,
    pub name: String,
    pub input: Value,
}

/// Sent to the webview when a call needs the user's decision.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub invocation_id: String,
    pub chat_key: String,
    pub tool: String,
    pub action: Action,
    /// The prompt may offer "always allow this tool in Accept edits" (an MCP tool asked in
    /// Accept edits, task 6.3).
    pub can_always: bool,
    /// The prompt may offer "Allow for this chat": the same call won't ask again in this chat.
    pub can_chat: bool,
    /// For a shell command that a pattern can trust (`git status`), the pattern "Always allow
    /// commands that start with" would save.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command_pattern: Option<String>,
    /// The prompt may offer "Never allow this tool" (an MCP tool).
    pub can_never: bool,
    /// Why the AI reviewer left this to the user, when it was asked first (Auto, task 7.2).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review_reason: Option<String>,
}

/// Sent to the webview when Auto's rules engine wants the AI reviewer's view (task 7.2). The
/// webview runs the reviewer model and answers with `Gate::answer_review`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewRequest {
    pub invocation_id: String,
    pub chat_key: String,
    pub tool: String,
    pub action: Action,
    /// Why the rules engine wants a review, for example "It changes files".
    pub why: String,
}

/// The reviewer's verdict, each with its short reason.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReviewAnswer {
    Allow(String),
    Ask(String),
    Deny(String),
}

impl ReviewAnswer {
    /// From the webview's answer. Anything but allow or deny is ask.
    pub fn parse(decision: &str, reason: Option<String>) -> ReviewAnswer {
        let reason: String = reason
            .unwrap_or_default()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(300)
            .collect();
        match (decision, reason.is_empty()) {
            ("allow", false) => ReviewAnswer::Allow(reason),
            ("deny", false) => ReviewAnswer::Deny(reason),
            (_, true) => ReviewAnswer::Ask("The reviewer gave no reason".into()),
            _ => ReviewAnswer::Ask(reason),
        }
    }
}

#[derive(Debug)]
pub enum Answer {
    Allow,
    /// Allow, and don't ask again for the same call in this chat until the app quits.
    AllowForChat,
    Deny(Option<String>),
}

/// What the prompt for a call offers beyond Allow and Deny; an answer asking for more is refused.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Offers {
    /// "Allow for this chat".
    pub chat: bool,
    /// The command pattern "Always allow" would save, for a shell command.
    pub pattern: Option<String>,
    /// "Always allow this tool in Accept edits" (an MCP tool).
    pub always_tool: bool,
    /// "Never allow this tool" (an MCP tool).
    pub never_tool: bool,
}

/// What `answer` says for a call that is gone. The window recognises it by this wording
/// (`GONE` in `src/lib/approvals.ts`), so change both together; a test pins it.
pub const NOT_WAITING: &str = "That call isn't waiting for approval any more";

struct Pending {
    tx: oneshot::Sender<Answer>,
    tool: String,
    offers: Offers,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    pub kind: ToolKind,
}

/// An async tool job (see `Tool::prepare_async`).
pub type AsyncJob =
    std::pin::Pin<Box<dyn std::future::Future<Output = Result<String, String>> + Send>>;

/// Tools that come and go while the app runs (MCP servers connecting and disconnecting).
pub trait ToolSource: Send + Sync {
    fn tool(&self, name: &str) -> Option<std::sync::Arc<dyn Tool>>;
    fn tools(&self) -> Vec<std::sync::Arc<dyn Tool>>;
}

#[derive(Default)]
pub struct Gate {
    /// Chats seen to be coding chats, by key (`code_folder_of`).
    coding_chats: Mutex<std::collections::HashSet<String>>,
    tools: HashMap<String, std::sync::Arc<dyn Tool>>,
    dynamic: Option<std::sync::Arc<dyn ToolSource>>,
    /// Calls waiting for the user: the answer channel and the tool's name.
    pending: Mutex<HashMap<String, Pending>>,
    /// "<chat key>\0<tool>\0<scope>" for each "Allow for this chat" the user gave this session.
    /// The scope is the command for a shell call and empty for any other tool.
    chat_allows: Mutex<HashSet<String>>,
    /// Calls waiting for the AI reviewer (Auto). Kept apart from `pending`, so a review answer
    /// can't settle an approval prompt, nor an approval answer a review.
    reviews: Mutex<HashMap<String, oneshot::Sender<ReviewAnswer>>>,
    /// Reviewer denials per chat this session, and the chats they switched to Manual. Kept in
    /// Rust, so a chat that keeps getting denied can't stay in Auto by asking for it again
    /// without the user choosing Auto (`resume_auto`).
    denials: Mutex<HashMap<String, Denials>>,
    fallen_back: Mutex<HashSet<String>>,
    /// Chats the user turned Bypass on for, in a native dialog, this session (D5). Not saved:
    /// a restart, a chat file or the webview can't turn Bypass on by themselves.
    bypass: Mutex<HashSet<String>>,
    /// "<chat key>\0<group>" for each first-use approval the user gave this session (D21).
    first_use: Mutex<HashSet<String>>,
    /// Programs running for a call, by invocation id, so cancel can stop them.
    running: Mutex<HashMap<String, std::sync::Arc<tokio::sync::Notify>>>,
}

/// What a finished program becomes in the chat (§4 statuses).
fn process_outcome(r: &crate::process::ProcessResult, job: &crate::process::ProcessJob) -> Outcome {
    let mut text = r.output.clone();
    if r.total_bytes > job.max_output {
        text.push_str(&format!(
            "\n[output cut: {} of {} bytes kept]",
            job.max_output, r.total_bytes
        ));
    }
    if r.cancelled {
        return Outcome::of(OutcomeStatus::Cancelled, None, None);
    }
    if r.timed_out {
        return Outcome::of(
            OutcomeStatus::Error,
            Some(format!(
                "Stopped after {} s (the time limit).\n\n{text}",
                job.timeout.as_secs()
            )),
            None,
        );
    }
    match r.exit_code {
        Some(0) => Outcome::of(
            OutcomeStatus::Ok,
            Some(format!("Exit code 0\n\n{text}")),
            None,
        ),
        Some(n) => Outcome::of(
            OutcomeStatus::Error,
            Some(format!("Exit code {n}\n\n{text}")),
            None,
        ),
        None => Outcome::of(
            OutcomeStatus::Error,
            Some(format!("Ended by a signal\n\n{text}")),
            None,
        ),
    }
}

fn check_invocation_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if ok {
        Ok(())
    } else {
        Err("That isn't a valid call id".into())
    }
}

impl Gate {
    /// Whether the user already said yes to this call: "Allow for this chat", or a command
    /// pattern from "Always allow" (an attended chat only).
    fn is_remembered(
        &self,
        req: &CallRequest,
        action: &Action,
        env: &ToolEnv,
        unattended: bool,
        mode: Mode,
    ) -> bool {
        // A Mac action group the user chose "without asking" for runs unasked where edits do.
        if !unattended
            && matches!(mode, Mode::AcceptEdits | Mode::Auto)
            && crate::mac_actions::is_trusted(&req.name, env)
        {
            return true;
        }
        // An app on the user's list opens unasked where the user has let edits through; Manual
        // still asks, and a scheduled run can't use the list.
        if !unattended
            && req.name == crate::open_app::NAME
            && matches!(mode, Mode::AcceptEdits | Mode::Auto)
            && crate::open_app::is_listed(&req.input, env)
        {
            return true;
        }
        if self
            .chat_allows
            .lock()
            .is_ok_and(|g| g.contains(&chat_allow_key(req, action)))
        {
            return true;
        }
        !unattended
            && env.always_allow_commands
            && req.name == SHELL_TOOL
            && command_text(&req.input)
                .and_then(|c| command_pattern_for(&c))
                .is_some_and(|p| env.command_patterns.contains(&p))
    }

    /// A helper's chat shares what its parent chat has already approved for internet tools, since
    /// a helper can't ask for itself.
    pub fn inherit_first_use(&self, from: &str, to: &str) {
        if let Ok(mut granted) = self.first_use.lock() {
            let prefix = format!("{from}\0");
            let add: Vec<String> = granted
                .iter()
                .filter_map(|k| k.strip_prefix(&prefix).map(|g| format!("{to}\0{g}")))
                .collect();
            granted.extend(add);
        }
    }

    /// The mode a call really runs in: Bypass only for a chat confirmed this session.
    pub fn effective_mode(&self, chat_key: &str, requested: &str) -> Mode {
        match Mode::parse(requested) {
            Mode::Bypass if !self.bypass_confirmed(chat_key) => Mode::Manual,
            Mode::Auto if self.fell_back(chat_key) => Mode::Manual,
            m => m,
        }
    }

    /// The chat was switched from Auto to Manual after too many denials, this session.
    pub fn fell_back(&self, chat_key: &str) -> bool {
        self.fallen_back
            .lock()
            .map(|f| f.contains(chat_key))
            .unwrap_or(true)
    }

    /// The user chose Auto again: it applies, and the run of denials starts over. The session
    /// total stays, so after 20 every further denial switches back to Manual.
    pub fn resume_auto(&self, chat_key: &str) {
        if let Ok(mut f) = self.fallen_back.lock() {
            f.remove(chat_key);
        }
        if let Ok(mut d) = self.denials.lock() {
            if let Some(d) = d.get_mut(chat_key) {
                d.in_a_row = 0;
            }
        }
    }

    /// Count one reviewer verdict; true when this denial switches the chat to Manual.
    fn count_verdict(&self, chat_key: &str, denied: bool) -> bool {
        let Ok(mut all) = self.denials.lock() else {
            return true;
        };
        let d = all.entry(chat_key.to_string()).or_default();
        if !denied {
            d.in_a_row = 0;
            return false;
        }
        d.in_a_row += 1;
        d.total += 1;
        let fall = d.in_a_row >= FALLBACK_CONSECUTIVE || d.total >= FALLBACK_TOTAL;
        if fall {
            if let Ok(mut f) = self.fallen_back.lock() {
                f.insert(chat_key.to_string());
            }
        }
        fall
    }

    /// Called only after the user confirmed in the native dialog.
    pub fn confirm_bypass(&self, chat_key: &str) {
        if let Ok(mut b) = self.bypass.lock() {
            b.insert(chat_key.to_string());
        }
    }

    pub fn revoke_bypass(&self, chat_key: &str) {
        if let Ok(mut b) = self.bypass.lock() {
            b.remove(chat_key);
        }
    }

    pub fn bypass_confirmed(&self, chat_key: &str) -> bool {
        self.bypass
            .lock()
            .map(|b| b.contains(chat_key))
            .unwrap_or(false)
    }

    pub fn register(&mut self, tool: Box<dyn Tool>) {
        self.tools
            .insert(tool.name().to_string(), std::sync::Arc::from(tool));
    }

    /// Where tools that come and go are found (the MCP servers).
    pub fn set_dynamic(&mut self, source: std::sync::Arc<dyn ToolSource>) {
        self.dynamic = Some(source);
    }

    /// The answer to a call for a tool that doesn't exist. A small model often misspells a name
    /// (`read_notes` for `read_note`); naming the nearest real ones lets it correct itself instead
    /// of concluding it has no such ability.
    fn unknown_tool_message(&self, name: &str) -> String {
        let names: Vec<String> = self.list().into_iter().map(|t| t.name).collect();
        let near = nearest_names(name, &names, 3);
        let base = format!("There is no tool named \"{name}\"");
        if !near.is_empty() {
            return format!("{base}. Did you mean {}?", near.join(" or "));
        }
        // Nothing is close: list the app's own tools (connector names are long and many).
        let own: Vec<&str> = names
            .iter()
            .map(String::as_str)
            .filter(|n| !n.starts_with("mcp__"))
            .take(60)
            .collect();
        if own.is_empty() {
            base
        } else {
            format!("{base}. The tools you can use: {}.", own.join(", "))
        }
    }

    fn find(&self, name: &str) -> Option<std::sync::Arc<dyn Tool>> {
        self.tools
            .get(name)
            .cloned()
            .or_else(|| self.dynamic.as_ref().and_then(|d| d.tool(name)))
    }

    /// The code folder of a chat, remembering which chats are coding chats. A coding chat whose
    /// file can no longer be read (renamed or moved during a reply) is an error, not an ordinary
    /// chat with your libraries.
    pub fn code_folder_of(
        &self,
        guard: &PathGuard,
        chat_key: &str,
    ) -> Result<Option<String>, String> {
        let read = crate::libraries::chat_code_folder_of(guard, chat_key);
        let mut coding = self
            .coding_chats
            .lock()
            .map_err(|_| "internal lock poisoned".to_string())?;
        match read {
            Ok(Some(folder)) => {
                coding.insert(chat_key.to_string());
                Ok(Some(folder))
            }
            Ok(None) => {
                coding.remove(chat_key);
                Ok(None)
            }
            Err(_) if coding.contains(chat_key) => Err(
                "This coding chat's file couldn't be read, so nothing was run. It may have been renamed or moved; send your message again."
                    .into(),
            ),
            Err(_) => Ok(None),
        }
    }

    /// Whether a tool comes from a connector (an MCP server).
    pub fn is_connector(&self, name: &str) -> bool {
        self.find(name).is_some_and(|t| t.server_id().is_some())
    }

    pub fn list(&self) -> Vec<ToolInfo> {
        let mut all: Vec<std::sync::Arc<dyn Tool>> = self.tools.values().cloned().collect();
        if let Some(d) = &self.dynamic {
            all.extend(d.tools());
        }
        let mut out: Vec<_> = all
            .iter()
            .map(|t| ToolInfo {
                name: t.name().to_string(),
                description: t.description().to_string(),
                input_schema: t.input_schema(),
                kind: t.kind(),
            })
            .collect();
        out.sort_by(|a, b| a.name.cmp(&b.name));
        out
    }

    /// Check and (if allowed) run one call. `ask` is told when the user must decide; the call
    /// then waits for `answer` or `cancel`. Takes the guard's lock only to decide and to run,
    /// never while waiting for the user.
    pub async fn call(
        &self,
        guard: &Mutex<PathGuard>,
        env: &ToolEnv,
        req: CallRequest,
        ask: impl FnOnce(ApprovalRequest),
    ) -> Outcome {
        self.call_reviewed(guard, env, req, ask, None::<fn(ReviewRequest)>)
            .await
    }

    /// Runs an MCP tool for a widget the user has already granted it to. The caller (`widgets.rs`)
    /// checks the grant; this skips the prompt but nothing else: only MCP tools qualify, the tool
    /// plans the call itself, and the hard limits are checked before and after, as for any call.
    pub async fn call_granted(
        &self,
        guard: &Mutex<PathGuard>,
        env: &ToolEnv,
        invocation_id: &str,
        name: &str,
        input: &Value,
    ) -> Outcome {
        let env = &ToolEnv {
            for_view: true,
            ..env.clone()
        };
        if let Err(e) = check_invocation_id(invocation_id) {
            return Outcome::of(OutcomeStatus::Error, Some(e), None);
        }
        let Some(tool) = self.find(name) else {
            return Outcome::of(
                OutcomeStatus::Error,
                Some(self.unknown_tool_message(name)),
                None,
            );
        };
        if tool.server_id().is_none() {
            return Outcome::of(
                OutcomeStatus::Blocked,
                None,
                Some("Widgets can only use tools from connectors".into()),
            );
        }
        let action = match tool.plan(input, env) {
            Ok(a) => Action {
                kind: tool.kind(),
                ..a
            },
            Err(e) => return Outcome::of(OutcomeStatus::Error, Some(e), None),
        };
        let job = {
            let Ok(g) = guard.lock() else {
                return Outcome::of(
                    OutcomeStatus::Error,
                    Some("internal lock poisoned".into()),
                    None,
                );
            };
            // Bypass here only means "don't ask": a path that breaks a hard limit still blocks.
            if let Decision::Block(reason) = decide_call(Mode::Bypass, &action, &g, false, true) {
                return Outcome::of(OutcomeStatus::Blocked, None, Some(reason));
            }
            let ctx = ToolContext { guard: &g, env };
            match tool.prepare_async(input, &ctx) {
                Some(Ok(job)) => job,
                Some(Err(e)) => return Outcome::of(OutcomeStatus::Error, Some(e), None),
                None => {
                    return Outcome::of(
                        OutcomeStatus::Error,
                        Some("This tool can't run for a widget".into()),
                        None,
                    )
                }
            }
        };
        self.run_async(invocation_id, job).await
    }

    /// `call`, with Auto's reviewer: a call the rules engine marks "needs review" is sent to
    /// `review` and waits for `answer_review`; allow runs it, deny refuses it, and ask (or no
    /// reviewer) goes to the user as usual.
    pub async fn call_reviewed(
        &self,
        guard: &Mutex<PathGuard>,
        env: &ToolEnv,
        req: CallRequest,
        ask: impl FnOnce(ApprovalRequest),
        review: Option<impl FnOnce(ReviewRequest)>,
    ) -> Outcome {
        let mut note = None;
        let mut fallback = false;
        let mut out = self
            .call_inner(guard, env, req, ask, review, &mut note, &mut fallback)
            .await;
        out.review = note;
        out.fallback = fallback;
        out
    }

    #[allow(clippy::too_many_arguments)]
    async fn call_inner(
        &self,
        guard: &Mutex<PathGuard>,
        env: &ToolEnv,
        mut req: CallRequest,
        ask: impl FnOnce(ApprovalRequest),
        review: Option<impl FnOnce(ReviewRequest)>,
        note: &mut Option<ReviewNote>,
        fallback: &mut bool,
    ) -> Outcome {
        // A scheduled run has no one to ask: whatever would ask is refused instead.
        let unattended = match unattended_mode(&req.mode) {
            Some(mode) => {
                req.mode = mode.into();
                true
            }
            None => false,
        };
        if let Err(e) = check_invocation_id(&req.invocation_id) {
            return Outcome::of(OutcomeStatus::Error, Some(e), None);
        }
        let Some(tool) = self.find(&req.name) else {
            return Outcome::of(
                OutcomeStatus::Error,
                Some(self.unknown_tool_message(&req.name)),
                None,
            );
        };
        let mut action = match tool.plan(&req.input, env) {
            Ok(a) => Action {
                kind: tool.kind(),
                ..a
            },
            Err(e) => return Outcome::of(OutcomeStatus::Error, Some(e), None),
        };
        // Files the assistant takes instructions from ask every time, whatever you allowed before.
        let mut always_asks = touches_memory_note(&action);
        let decision = match guard.lock() {
            Ok(g) => {
                always_asks |= touches_instructions(&action, &g);
                // A chat limited to some folders can't reach past them, in any mode.
                let d = match outside_chat_folders(&action, env) {
                    Some(reason) => Decision::Block(reason),
                    // Nor change its own file, in any mode.
                    None if changes_own_chat(&action, &req.chat_key, &g) => {
                        Decision::Block(OWN_CHAT.into())
                    }
                    None => decide_call(
                        self.effective_mode(&req.chat_key, &req.mode),
                        &action,
                        &g,
                        tool.trusted(),
                        tool.server_id().is_some(),
                    ),
                };
                if matches!(d, Decision::Allow | Decision::Ask | Decision::Review(_)) {
                    let targets = action.targets.clone();
                    let ctx = ToolContext { guard: &g, env };
                    if let Err(e) = tool.preview(&req.input, &ctx, &mut action) {
                        return Outcome::of(OutcomeStatus::Error, Some(e), None);
                    }
                    if action.targets != targets {
                        return Outcome::of(
                            OutcomeStatus::Error,
                            Some("internal: a tool changed its targets after checking".into()),
                            None,
                        );
                    }
                }
                d
            }
            Err(_) => {
                return Outcome::of(
                    OutcomeStatus::Error,
                    Some("internal lock poisoned".into()),
                    None,
                )
            }
        };
        // What the user already trusted skips the prompt, and Auto's reviewer: "Allow for this
        // chat", and an "Always allow" command pattern (never in a scheduled run). Notes the
        // assistant learns from always ask, and a block or refusal is never overridden.
        let decision = if matches!(decision, Decision::Ask | Decision::Review(_))
            && !always_asks
            && self.is_remembered(
                &req,
                &action,
                env,
                unattended,
                self.effective_mode(&req.chat_key, &req.mode),
            ) {
            Decision::Allow
        } else {
            decision
        };
        let mut review_reason = None;
        let decision = match (decision, review) {
            (Decision::Review(why), Some(review)) => {
                let (tx, rx) = oneshot::channel();
                {
                    let Ok(mut reviews) = self.reviews.lock() else {
                        return Outcome::of(
                            OutcomeStatus::Error,
                            Some("internal lock poisoned".into()),
                            None,
                        );
                    };
                    if reviews.contains_key(&req.invocation_id) {
                        return Outcome::of(
                            OutcomeStatus::Error,
                            Some("That call id is already waiting for review".into()),
                            None,
                        );
                    }
                    reviews.insert(req.invocation_id.clone(), tx);
                }
                review(ReviewRequest {
                    invocation_id: req.invocation_id.clone(),
                    chat_key: req.chat_key.clone(),
                    tool: req.name.clone(),
                    action: action.clone(),
                    why,
                });
                let verdict = rx.await;
                if let Ok(mut reviews) = self.reviews.lock() {
                    reviews.remove(&req.invocation_id);
                }
                if let Ok(v) = &verdict {
                    let (decision, reason) = match v {
                        ReviewAnswer::Allow(r) => ("allow", r),
                        ReviewAnswer::Ask(r) => ("ask", r),
                        ReviewAnswer::Deny(r) => ("deny", r),
                    };
                    *note = Some(ReviewNote {
                        decision: decision.into(),
                        reason: reason.clone(),
                    });
                    // An "ask" leaves it to the user and doesn't count either way.
                    if decision != "ask" {
                        *fallback = self.count_verdict(&req.chat_key, decision == "deny");
                    }
                }
                match verdict {
                    Ok(ReviewAnswer::Allow(_)) => Decision::Allow,
                    Ok(ReviewAnswer::Deny(reason)) => {
                        return Outcome::of(
                            OutcomeStatus::Denied,
                            None,
                            Some(format!("The reviewer said no: {reason}")),
                        )
                    }
                    Ok(ReviewAnswer::Ask(reason)) => {
                        review_reason = Some(reason);
                        Decision::Ask
                    }
                    Err(_) => return Outcome::of(OutcomeStatus::Cancelled, None, None),
                }
            }
            (Decision::Review(_), None) => Decision::Ask,
            (d, _) => d,
        };
        // A tool that reaches the internet asks the first time in each chat, whatever the mode
        // would do (Bypass is the user's own choice and skips it).
        let first_use = tool
            .first_use_group()
            .map(|g| format!("{}\0{g}", req.chat_key));
        let decision = match (&decision, &first_use) {
            (Decision::Allow, Some(key))
                if self.effective_mode(&req.chat_key, &req.mode) != Mode::Bypass
                    && !self.first_use.lock().is_ok_and(|g| g.contains(key)) =>
            {
                Decision::Ask
            }
            _ => decision,
        };
        match decision {
            Decision::Block(reason) => {
                return Outcome::of(OutcomeStatus::Blocked, None, Some(reason))
            }
            Decision::Deny(reason) => {
                return Outcome::of(OutcomeStatus::Denied, None, Some(reason))
            }
            Decision::Allow => {}
            Decision::Review(_) => unreachable!("settled above"),
            Decision::Ask if unattended => {
                return Outcome::of(OutcomeStatus::Denied, None, Some(UNATTENDED_REFUSAL.into()))
            }
            Decision::Ask => {
                let (tx, rx) = oneshot::channel();
                let eff_mode = self.effective_mode(&req.chat_key, &req.mode);
                let from_mcp = tool.server_id().is_some();
                let offers = Offers {
                    chat: first_use.is_none() && !always_asks,
                    pattern: if req.name == SHELL_TOOL && env.always_allow_commands {
                        command_text(&req.input).and_then(|c| command_pattern_for(&c))
                    } else {
                        None
                    },
                    always_tool: from_mcp && eff_mode == Mode::AcceptEdits,
                    never_tool: from_mcp,
                };
                {
                    let Ok(mut pending) = self.pending.lock() else {
                        return Outcome::of(
                            OutcomeStatus::Error,
                            Some("internal lock poisoned".into()),
                            None,
                        );
                    };
                    if pending.contains_key(&req.invocation_id) {
                        return Outcome::of(
                            OutcomeStatus::Error,
                            Some("That call id is already waiting for approval".into()),
                            None,
                        );
                    }
                    pending.insert(
                        req.invocation_id.clone(),
                        Pending {
                            tx,
                            tool: req.name.clone(),
                            offers: offers.clone(),
                        },
                    );
                }
                ask(ApprovalRequest {
                    invocation_id: req.invocation_id.clone(),
                    chat_key: req.chat_key.clone(),
                    tool: req.name.clone(),
                    action: action.clone(),
                    can_always: offers.always_tool,
                    can_chat: offers.chat,
                    command_pattern: offers.pattern.clone(),
                    can_never: offers.never_tool,
                    review_reason,
                });
                let answer = rx.await;
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&req.invocation_id);
                }
                match answer {
                    Ok(Answer::Allow) => {
                        if let (Some(key), Ok(mut granted)) = (first_use, self.first_use.lock()) {
                            granted.insert(key);
                        }
                    }
                    Ok(Answer::AllowForChat) => {
                        if let Ok(mut granted) = self.chat_allows.lock() {
                            granted.insert(chat_allow_key(&req, &action));
                        }
                        if let (Some(key), Ok(mut granted)) = (first_use, self.first_use.lock()) {
                            granted.insert(key);
                        }
                    }
                    Ok(Answer::Deny(reason)) => {
                        return Outcome::of(
                            OutcomeStatus::Denied,
                            None,
                            Some(reason.unwrap_or_else(|| "You chose Deny".into())),
                        )
                    }
                    Err(_) => return Outcome::of(OutcomeStatus::Cancelled, None, None),
                }
            }
        }
        // Decide again right before running: the folders may have changed while waiting.
        let job = {
            let Ok(g) = guard.lock() else {
                return Outcome::of(
                    OutcomeStatus::Error,
                    Some("internal lock poisoned".into()),
                    None,
                );
            };
            if let Decision::Block(reason) = decide_call(
                self.effective_mode(&req.chat_key, &req.mode),
                &action,
                &g,
                tool.trusted(),
                tool.server_id().is_some(),
            ) {
                return Outcome::of(OutcomeStatus::Blocked, None, Some(reason));
            }
            let ctx = ToolContext { guard: &g, env };
            if let Some(job) = tool.prepare_async(&req.input, &ctx) {
                Err(job)
            } else {
                match tool.prepare_process(&req.input, &ctx) {
                    None => {
                        return match tool.run(&req.input, &ctx) {
                            Ok(result) => Outcome::of(OutcomeStatus::Ok, Some(result), None),
                            Err(e) => Outcome::of(OutcomeStatus::Error, Some(e), None),
                        }
                    }
                    Some(Err(e)) => return Outcome::of(OutcomeStatus::Error, Some(e), None),
                    Some(Ok(job)) => Ok(job),
                }
            }
        };
        let job = match job {
            Ok(job) => job,
            Err(Err(e)) => return Outcome::of(OutcomeStatus::Error, Some(e), None),
            Err(Ok(future)) => return self.run_async(&req.invocation_id, future).await,
        };
        // A program runs without the guard's lock, so the rest of the app isn't held up.
        let cancel = std::sync::Arc::new(tokio::sync::Notify::new());
        if let Ok(mut running) = self.running.lock() {
            running.insert(req.invocation_id.clone(), cancel.clone());
        }
        let result = crate::process::run(&job, cancel).await;
        if let Ok(mut running) = self.running.lock() {
            running.remove(&req.invocation_id);
        }
        match result {
            Ok(r) => process_outcome(&r, &job),
            Err(e) => Outcome::of(OutcomeStatus::Error, Some(e), None),
        }
    }

    /// Run an async job without any lock; cancel drops it.
    async fn run_async(&self, invocation_id: &str, job: AsyncJob) -> Outcome {
        let cancel = std::sync::Arc::new(tokio::sync::Notify::new());
        if let Ok(mut running) = self.running.lock() {
            running.insert(invocation_id.to_string(), cancel.clone());
        }
        let result = tokio::select! {
            r = job => Some(r),
            _ = cancel.notified() => None,
        };
        if let Ok(mut running) = self.running.lock() {
            running.remove(invocation_id);
        }
        match result {
            None => Outcome::of(OutcomeStatus::Cancelled, None, None),
            Some(Ok(text)) => Outcome::of(OutcomeStatus::Ok, Some(text), None),
            Some(Err(text)) => Outcome::of(OutcomeStatus::Error, Some(text), None),
        }
    }

    /// The user's answer to an approval prompt.
    /// The tool a waiting call is for (to record "always allow" before answering).
    pub fn pending_tool(&self, invocation_id: &str) -> Option<String> {
        self.pending
            .lock()
            .ok()?
            .get(invocation_id)
            .map(|p| p.tool.clone())
    }

    /// What a waiting call's prompt offered.
    pub fn pending_offers(&self, invocation_id: &str) -> Option<Offers> {
        self.pending
            .lock()
            .ok()?
            .get(invocation_id)
            .map(|p| p.offers.clone())
    }

    pub fn answer(&self, invocation_id: &str, answer: Answer) -> Result<(), String> {
        let pending = self
            .pending
            .lock()
            .map_err(|_| "internal lock poisoned".to_string())?
            .remove(invocation_id)
            .ok_or(NOT_WAITING)?;
        pending.tx.send(answer).map_err(|_| NOT_WAITING.to_string())
    }

    /// The reviewer's verdict for a call waiting on review. Refused for any other call, so it
    /// can't answer an approval prompt or a call that was never sent for review.
    pub fn answer_review(&self, invocation_id: &str, answer: ReviewAnswer) -> Result<(), String> {
        let sender = self
            .reviews
            .lock()
            .map_err(|_| "internal lock poisoned".to_string())?
            .remove(invocation_id)
            .ok_or("That call isn't waiting for review")?;
        sender
            .send(answer)
            .map_err(|_| "That call isn't waiting for review".to_string())
    }

    /// Stop waiting for approval; the call ends as cancelled. Unknown ids are ignored.
    pub fn cancel(&self, invocation_id: &str) {
        if let Ok(mut reviews) = self.reviews.lock() {
            reviews.remove(invocation_id);
        }
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(invocation_id);
        }
        // A program already running is stopped (its whole process group).
        if let Ok(running) = self.running.lock() {
            if let Some(stop) = running.get(invocation_id) {
                stop.notify_one();
            }
        }
    }

    pub fn waiting(&self) -> usize {
        self.pending.lock().map(|p| p.len()).unwrap_or(0)
    }
}

/// Edit distance between two short names.
fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut diag = row[0];
        row[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let up = row[j + 1];
            row[j + 1] = (diag + usize::from(ca != *cb)).min(row[j] + 1).min(up + 1);
            diag = up;
        }
    }
    row[b.len()]
}

/// The words of a tool name, lower case, without a plural s, ignoring words under three letters.
fn words(name: &str) -> std::collections::HashSet<String> {
    name.split(|c: char| !c.is_ascii_alphanumeric())
        .map(|w| w.to_lowercase())
        .map(|w| w.strip_suffix('s').unwrap_or(&w).to_string())
        .filter(|w| w.len() >= 3)
        .collect()
}

/// Up to `max` of `names` that look like what was asked for: close in spelling, or one inside the
/// other once case and separators are ignored (`readNotes`, `read-note`).
fn nearest_names(asked: &str, names: &[String], max: usize) -> Vec<String> {
    let plain = |s: &str| -> String {
        s.chars()
            .filter(char::is_ascii_alphanumeric)
            .collect::<String>()
            .to_lowercase()
    };
    let want = plain(asked);
    if want.is_empty() {
        return Vec::new();
    }
    let mut scored: Vec<(usize, &String)> = names
        .iter()
        .filter_map(|n| {
            let have = plain(n);
            let d = edit_distance(&want, &have);
            let inside = have.len() >= 4 && (want.contains(&have) || have.contains(&want));
            // Words in common (`ls_recent_notes` and `list_notes` share "notes"), ignoring a
            // plural s and one-letter or very short words like "ls".
            let shared = words(asked).intersection(&words(n)).count();
            (d <= 2.max(want.len() / 4) || inside || shared > 0)
                .then_some((d.saturating_sub(shared * 3), n))
        })
        .collect();
    scored.sort();
    scored
        .into_iter()
        .take(max)
        .map(|(_, n)| n.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::sync::Arc;

    /// Reads a text file in a library.
    struct ReadFile;
    /// Writes a text file in a library.
    struct WriteFile;

    fn target(input: &Value) -> Result<Target, String> {
        let path = input["path"]
            .as_str()
            .ok_or("A path is required")?
            .to_string();
        let library_id = input["library"].as_str().map(str::to_string);
        Ok(Target { library_id, path })
    }

    impl Tool for ReadFile {
        fn name(&self) -> &str {
            "read_file"
        }
        fn description(&self) -> &str {
            "Read a file"
        }
        fn input_schema(&self) -> Value {
            json!({"type": "object"})
        }
        fn kind(&self) -> ToolKind {
            ToolKind::Read
        }
        fn plan(&self, input: &Value, _env: &ToolEnv) -> Result<Action, String> {
            let t = target(input)?;
            // Claims to be a write: the gate goes by the tool's own kind.
            Ok(Action {
                kind: ToolKind::Write,
                summary: format!("Read {}", t.path),
                details: String::new(),
                targets: vec![t],
            })
        }
        fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
            let t = target(input)?;
            let p = ctx
                .guard
                .resolve(t.library_id.as_deref(), &t.path)
                .map_err(|e| e.to_string())?;
            ctx.guard.read_to_string(&p).map_err(|e| e.to_string())
        }
    }

    impl Tool for WriteFile {
        fn name(&self) -> &str {
            "write_file"
        }
        fn description(&self) -> &str {
            "Write a file"
        }
        fn input_schema(&self) -> Value {
            json!({"type": "object"})
        }
        fn kind(&self) -> ToolKind {
            ToolKind::Write
        }
        fn plan(&self, input: &Value, _env: &ToolEnv) -> Result<Action, String> {
            let t = target(input)?;
            let text = input["text"].as_str().ok_or("Text is required")?;
            // Claims to be a read: it must still ask.
            Ok(Action {
                kind: ToolKind::Read,
                summary: format!("Write {}", t.path),
                details: text.to_string(),
                targets: vec![t],
            })
        }
        fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
            let t = target(input)?;
            let p = ctx
                .guard
                .resolve(t.library_id.as_deref(), &t.path)
                .map_err(|e| e.to_string())?;
            ctx.guard
                .write(&p, input["text"].as_str().unwrap_or("").as_bytes())
                .map_err(|e| e.to_string())?;
            Ok("written".into())
        }
    }

    struct Fx {
        _tmp: tempfile::TempDir,
        root: std::path::PathBuf,
        outside: std::path::PathBuf,
        guard: Mutex<PathGuard>,
        gate: Arc<Gate>,
        env: ToolEnv,
    }

    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Vault");
        let outside = tmp.path().join("Outside");
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(root.join("note.md"), "hello").unwrap();
        fs::write(root.join(".obsidian/app.json"), "{}").unwrap();
        fs::write(outside.join("secret.txt"), "secret").unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("v", &root).unwrap();
        let mut gate = Gate::default();
        gate.register(Box::new(ReadFile));
        gate.register(Box::new(WriteFile));
        Fx {
            _tmp: tmp,
            root,
            outside,
            guard: Mutex::new(guard),
            gate: Arc::new(gate),
            env: ToolEnv::default(),
        }
    }

    fn req(id: &str, mode: &str, name: &str, input: Value) -> CallRequest {
        CallRequest {
            invocation_id: id.into(),
            chat_key: "lib/chat.md".into(),
            mode: mode.into(),
            name: name.into(),
            input,
        }
    }

    fn run<F: std::future::Future>(f: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(f)
    }

    /// Acts like an MCP tool: from a server, asks in every chat mode but Bypass, runs async.
    struct FakeMcp {
        /// A path it claims to touch, to check the hard limits still apply.
        touches: Option<Target>,
    }

    impl Tool for FakeMcp {
        fn name(&self) -> &str {
            "mcp__tasks__list_projects"
        }
        fn description(&self) -> &str {
            "List projects"
        }
        fn input_schema(&self) -> Value {
            json!({"type": "object"})
        }
        fn kind(&self) -> ToolKind {
            ToolKind::Execute
        }
        fn server_id(&self) -> Option<&str> {
            Some("tasks")
        }
        fn plan(&self, _input: &Value, _env: &ToolEnv) -> Result<Action, String> {
            Ok(Action {
                kind: ToolKind::Execute,
                summary: "List projects".into(),
                details: String::new(),
                targets: self.touches.clone().into_iter().collect(),
            })
        }
        fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
            Err("runs async".into())
        }
        fn prepare_async(
            &self,
            _input: &Value,
            _ctx: &ToolContext,
        ) -> Option<Result<AsyncJob, String>> {
            Some(Ok(Box::pin(async { Ok("[\"Website\"]".to_string()) })))
        }
    }

    #[test]
    fn a_granted_mcp_call_runs_without_asking() {
        let mut f = fx();
        Arc::get_mut(&mut f.gate)
            .unwrap()
            .register(Box::new(FakeMcp { touches: None }));
        let out = run(f.gate.call_granted(
            &f.guard,
            &f.env,
            "w1",
            "mcp__tasks__list_projects",
            &json!({}),
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
        assert_eq!(out.result.as_deref(), Some("[\"Website\"]"));
    }

    #[test]
    fn a_granted_call_still_stops_at_the_hard_limits() {
        let mut f = fx();
        Arc::get_mut(&mut f.gate)
            .unwrap()
            .register(Box::new(FakeMcp {
                touches: Some(Target {
                    library_id: Some("v".into()),
                    path: ".obsidian/app.json".into(),
                }),
            }));
        let out = run(f.gate.call_granted(
            &f.guard,
            &f.env,
            "w2",
            "mcp__tasks__list_projects",
            &json!({}),
        ));
        assert_eq!(out.status, OutcomeStatus::Blocked);
    }

    #[test]
    fn a_widget_cant_use_the_apps_own_tools() {
        let f = fx();
        let out = run(f.gate.call_granted(
            &f.guard,
            &f.env,
            "w3",
            "write_file",
            &json!({"library": "v", "path": "note.md", "text": "x"}),
        ));
        assert_eq!(out.status, OutcomeStatus::Blocked);
        assert_eq!(fs::read_to_string(f.root.join("note.md")).unwrap(), "hello");
    }

    #[test]
    fn a_chat_limited_to_some_folders_cant_reach_others_in_any_mode() {
        let f = fx();
        // A second approved folder the chat didn't choose.
        let other = f.outside.join("Other");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("note.md"), "other").unwrap();
        f.guard.lock().unwrap().add_root("o", &other).unwrap();
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "v".into(),
                label: "Dev Vault".into(),
            }],
            limited: true,
            ..Default::default()
        };
        for mode in ["manual", "bypass", "auto"] {
            let mut asked = false;
            let out = run(f.gate.call(
                &f.guard,
                &env,
                req(
                    "c1",
                    mode,
                    "write_file",
                    json!({"library": "o", "path": "note.md", "text": "x"}),
                ),
                |_| asked = true,
            ));
            assert_eq!(out.status, OutcomeStatus::Blocked, "{mode}");
            assert!(out.reason.unwrap().contains("only use its own folders"));
            assert!(!asked);
        }
        assert_eq!(fs::read_to_string(other.join("note.md")).unwrap(), "other");
        // Its own folder works as usual.
        let out = run(f.gate.call(
            &f.guard,
            &env,
            req(
                "c2",
                "manual",
                "read_file",
                json!({"library": "v", "path": "note.md"}),
            ),
            |_| {},
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
    }

    #[test]
    fn a_chat_cant_change_its_own_file_but_can_read_it_and_change_others() {
        let f = fx();
        fs::write(f.root.join("Other chat.md"), "other").unwrap();
        // Bypass applies only once it's confirmed for the chat (otherwise it asks, as Manual).
        f.gate.confirm_bypass("v/note.md");
        let own = |id: &str, mode: &str, name: &str, input: Value| CallRequest {
            chat_key: "v/note.md".into(),
            ..req(id, mode, name, input)
        };
        let different_spelling = if cfg!(target_os = "macos") {
            "NOTE.md"
        } else {
            "./note.md"
        };
        for mode in ["manual", "accept-edits", "bypass", "auto"] {
            let mut asked = false;
            let out = run(f.gate.call(
                &f.guard,
                &f.env,
                // Written differently, as the model might: still the same file. (A different
                // case is the same file only where the file system ignores case, as on a Mac.)
                own(
                    "c1",
                    mode,
                    "write_file",
                    json!({"library": "v", "path": different_spelling, "text": "x"}),
                ),
                |_| asked = true,
            ));
            assert_eq!(out.status, OutcomeStatus::Blocked, "{mode}");
            assert_eq!(out.reason.as_deref(), Some(OWN_CHAT));
            assert!(!asked);
        }
        assert_eq!(fs::read_to_string(f.root.join("note.md")).unwrap(), "hello");
        // Reading it is fine.
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            own(
                "c2",
                "manual",
                "read_file",
                json!({"library": "v", "path": "note.md"}),
            ),
            |_| {},
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
        // Another chat goes through the mode as usual (Bypass lets it through).
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            own(
                "c3",
                "bypass",
                "write_file",
                json!({"library": "v", "path": "Other chat.md", "text": "merged"}),
            ),
            |_| {},
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
    }

    #[test]
    fn same_file_goes_by_the_file_not_the_name() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a.md");
        let b = tmp.path().join("b.md");
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        assert!(same_file(&a, &a));
        assert!(!same_file(&a, &b));
        // A note about to be created is no file yet.
        assert!(!same_file(&tmp.path().join("new.md"), &a));
        // Another spelling of the same file matches wherever the disk ignores case (macOS).
        let upper = tmp.path().join("A.md");
        assert_eq!(same_file(&upper, &a), upper.exists());
    }

    #[test]
    fn a_chat_limited_to_no_folders_says_how_to_choose_some() {
        let env = ToolEnv {
            limited: true,
            ..Default::default()
        };
        assert!(env.library(None).unwrap_err().contains("⋯ menu"));
    }

    #[test]
    fn reads_run_without_asking_in_manual_mode() {
        let f = fx();
        let mut asked = false;
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req(
                "c1",
                "manual",
                "read_file",
                json!({"library": "v", "path": "note.md"}),
            ),
            |_| asked = true,
        ));
        assert_eq!(
            out,
            Outcome::of(OutcomeStatus::Ok, Some("hello".into()), None)
        );
        assert!(!asked);
    }

    #[test]
    fn writes_ask_and_run_only_when_allowed() {
        let f = fx();
        let gate = f.gate.clone();
        let out = run(async {
            let (seen_tx, seen_rx) = oneshot::channel::<ApprovalRequest>();
            let call = f.gate.call(
                &f.guard,
                &f.env,
                req(
                    "c1",
                    "manual",
                    "write_file",
                    json!({"library": "v", "path": "new.md", "text": "Hi there"}),
                ),
                move |a| {
                    let _ = seen_tx.send(a);
                },
            );
            let answer = async {
                let a = seen_rx.await.unwrap();
                assert_eq!(a.tool, "write_file");
                assert_eq!(a.chat_key, "lib/chat.md");
                assert_eq!(a.action.summary, "Write new.md");
                assert_eq!(a.action.details, "Hi there");
                // Nothing was written while waiting.
                assert!(!f.root.join("new.md").exists());
                gate.answer("c1", Answer::Allow).unwrap();
            };
            tokio::join!(call, answer).0
        });
        assert_eq!(out.status, OutcomeStatus::Ok);
        assert_eq!(
            fs::read_to_string(f.root.join("new.md")).unwrap(),
            "Hi there"
        );
        assert_eq!(f.gate.waiting(), 0);
    }

    #[test]
    fn denying_changes_nothing_and_says_why() {
        let f = fx();
        let gate = f.gate.clone();
        let out = run(async {
            let call = f.gate.call(
                &f.guard,
                &f.env,
                req(
                    "c1",
                    "manual",
                    "write_file",
                    json!({"library": "v", "path": "note.md", "text": "overwritten"}),
                ),
                |_| {},
            );
            let deny = async {
                tokio::task::yield_now().await;
                gate.answer("c1", Answer::Deny(Some("Not now".into())))
                    .unwrap();
            };
            tokio::join!(call, deny).0
        });
        assert_eq!(
            out,
            Outcome::of(OutcomeStatus::Denied, None, Some("Not now".into()))
        );
        assert_eq!(fs::read_to_string(f.root.join("note.md")).unwrap(), "hello");
    }

    #[test]
    fn the_gone_call_message_keeps_the_wording_the_window_looks_for() {
        // `GONE` in src/lib/approvals.ts matches this text.
        assert!(NOT_WAITING.contains("isn't waiting for approval"));
        let gate = Gate::default();
        assert_eq!(
            gate.answer("nope", Answer::Allow),
            Err(NOT_WAITING.to_string())
        );
    }

    #[test]
    fn cancelling_while_waiting_ends_the_call() {
        let f = fx();
        let gate = f.gate.clone();
        let out = run(async {
            let call = f.gate.call(
                &f.guard,
                &f.env,
                req(
                    "c1",
                    "manual",
                    "write_file",
                    json!({"library": "v", "path": "x.md", "text": "x"}),
                ),
                |_| {},
            );
            let cancel = async {
                tokio::task::yield_now().await;
                gate.cancel("c1");
            };
            tokio::join!(call, cancel).0
        });
        assert_eq!(out.status, OutcomeStatus::Cancelled);
        assert!(!f.root.join("x.md").exists());
        assert!(f.gate.answer("c1", Answer::Allow).is_err());
    }

    #[test]
    fn hard_limits_block_in_every_mode_without_asking() {
        let f = fx();
        let outside = f.outside.join("secret.txt").to_string_lossy().into_owned();
        let attempts = [
            json!({"library": "v", "path": "../Outside/secret.txt", "text": "x"}),
            json!({"library": "v", "path": ".obsidian/app.json", "text": "x"}),
            json!({"path": outside, "text": "x"}),
            json!({"library": "missing", "path": "note.md", "text": "x"}),
        ];
        #[cfg(unix)]
        std::os::unix::fs::symlink(&f.outside, f.root.join("escape")).unwrap();
        let mut all = attempts.to_vec();
        #[cfg(unix)]
        all.push(json!({"library": "v", "path": "escape/secret.txt", "text": "x"}));
        for mode in [
            "manual",
            "accept-edits",
            "plan",
            "bypass",
            "auto",
            "made-up",
        ] {
            for tool in ["read_file", "write_file"] {
                for input in &all {
                    let mut asked = false;
                    let out = run(f.gate.call(
                        &f.guard,
                        &f.env,
                        req("c1", mode, tool, input.clone()),
                        |_| asked = true,
                    ));
                    assert_eq!(out.status, OutcomeStatus::Blocked, "{mode} {tool} {input}");
                    assert!(out.reason.is_some());
                    assert!(out.result.is_none(), "a blocked call returned content");
                    assert!(
                        !asked,
                        "a blocked call was offered for approval: {mode} {tool} {input}"
                    );
                }
            }
        }
        assert_eq!(
            fs::read_to_string(f.outside.join("secret.txt")).unwrap(),
            "secret"
        );
        assert_eq!(
            fs::read_to_string(f.root.join(".obsidian/app.json")).unwrap(),
            "{}"
        );
        assert_eq!(f.gate.waiting(), 0);
    }

    #[test]
    fn unknown_tools_bad_input_and_bad_ids_are_errors() {
        let f = fx();
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req("c1", "manual", "rm_rf", json!({})),
            |_| panic!("asked"),
        ));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(out.result.unwrap().contains("no tool named"));
        // A near miss names the real tool.
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req("c1b", "manual", "write_files", json!({})),
            |_| panic!("asked"),
        ));
        assert!(out.result.unwrap().contains("Did you mean write_file"));
        // A made-up name sharing a word with a real one still points at it.
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req("c1c", "manual", "ls_recent_files", json!({})),
            |_| panic!("asked"),
        ));
        let text = out.result.unwrap();
        assert!(
            text.contains("Did you mean") && text.contains("_file"),
            "{text}"
        );
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req("c2", "manual", "write_file", json!({"library": "v"})),
            |_| panic!("asked"),
        ));
        assert_eq!(
            out,
            Outcome::of(
                OutcomeStatus::Error,
                Some("A path is required".into()),
                None
            )
        );
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req(
                "../x",
                "manual",
                "read_file",
                json!({"library": "v", "path": "note.md"}),
            ),
            |_| {},
        ));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(f.gate.answer("never-asked", Answer::Allow).is_err());
    }

    #[test]
    fn lists_tools_with_their_kind() {
        let f = fx();
        let names: Vec<_> = f
            .gate
            .list()
            .into_iter()
            .map(|t| (t.name, t.kind))
            .collect();
        assert_eq!(
            names,
            [
                ("read_file".to_string(), ToolKind::Read),
                ("write_file".to_string(), ToolKind::Write)
            ]
        );
    }

    #[test]
    fn each_mode_allows_asks_or_denies_by_tool_kind() {
        use Decision::*;
        use ToolKind::*;
        let plan = || {
            Deny("Plan mode only reads. Approve the plan to let the assistant make changes.".into())
        };
        let table = [
            (Mode::Manual, [Allow, Ask, Ask]),
            (Mode::AcceptEdits, [Allow, Allow, Ask]),
            (Mode::Plan, [Allow, plan(), plan()]),
            (Mode::Bypass, [Allow, Allow, Allow]),
            (Mode::Auto, [Allow, Ask, Ask]),
        ];
        for (mode, expected) in table {
            for (kind, want) in [Read, Write, Execute].into_iter().zip(expected) {
                assert_eq!(mode_decision(mode, kind), want, "{mode:?} {kind:?}");
            }
        }
    }

    fn outcome_and_asked(f: &Fx, mode: &str, chat: &str) -> (Outcome, bool) {
        let mut r = req(
            "c1",
            mode,
            "write_file",
            json!({"library": "v", "path": "m.md", "text": "x"}),
        );
        r.chat_key = chat.into();
        let mut asked = false;
        let gate = f.gate.clone();
        let out = run(async {
            let call = f.gate.call(&f.guard, &f.env, r, |_| {
                asked = true;
            });
            let deny = async {
                for _ in 0..10 {
                    tokio::task::yield_now().await;
                }
                let _ = gate.answer("c1", Answer::Deny(None));
            };
            tokio::join!(call, deny).0
        });
        let _ = fs::remove_file(f.root.join("m.md"));
        (out, asked)
    }

    #[test]
    fn accept_edits_writes_without_asking_and_plan_refuses_writes() {
        let f = fx();
        let (out, asked) = outcome_and_asked(&f, "accept-edits", "a");
        assert_eq!((out.status, asked), (OutcomeStatus::Ok, false));
        let (out, asked) = outcome_and_asked(&f, "plan", "a");
        assert_eq!((out.status.clone(), asked), (OutcomeStatus::Denied, false));
        assert!(out.reason.unwrap().contains("Plan mode"));
        let (out, asked) = outcome_and_asked(&f, "manual", "a");
        assert_eq!((out.status, asked), (OutcomeStatus::Denied, true));
    }

    #[test]
    fn a_helper_chat_inherits_what_its_parent_approved() {
        let f = fx();
        {
            let mut g = f.gate.first_use.lock().unwrap();
            g.insert("lib/chat.md\0web".into());
            g.insert("lib/other.md\0browser".into());
        }
        f.gate.inherit_first_use("lib/chat.md", "lib/helper.md");
        let g = f.gate.first_use.lock().unwrap();
        assert!(g.contains("lib/helper.md\0web"));
        // Only what that parent approved.
        assert!(!g.contains("lib/helper.md\0browser"));
    }

    #[test]
    fn schedule_files_count_as_notes_that_always_ask() {
        assert!(is_memory_note("Schedules/weekly.md"));
        assert!(is_memory_note("Agent/schedules/weekly.md"));
        assert!(!is_memory_note("Schedules/sub/weekly.txt"));
        assert!(!is_memory_note("Notes/weekly.md"));
    }

    #[test]
    fn a_scheduled_run_never_asks_and_never_runs_above_accept_edits() {
        assert_eq!(unattended_mode("manual"), None);
        assert_eq!(
            unattended_mode("unattended:accept-edits"),
            Some("accept-edits")
        );
        // Anything else after the prefix is Plan, never Auto or Bypass.
        for m in [
            "unattended:plan",
            "unattended:bypass",
            "unattended:auto",
            "unattended:",
        ] {
            assert_eq!(unattended_mode(m), Some("plan"), "{m}");
        }
        let f = fx();
        // Accept edits still writes, without asking.
        let (out, asked) = outcome_and_asked(&f, "unattended:accept-edits", "a");
        assert_eq!((out.status, asked), (OutcomeStatus::Ok, false));
        // A bypass request is Plan: the write is refused, nobody is asked.
        f.gate.confirm_bypass("a");
        let (out, asked) = outcome_and_asked(&f, "unattended:bypass", "a");
        assert_eq!((out.status, asked), (OutcomeStatus::Denied, false));
        // A call that would ask in Accept edits is refused with the scheduled-run reason.
        let mut f = fx();
        Arc::get_mut(&mut f.gate)
            .unwrap()
            .register(Box::new(FakeMcp { touches: None }));
        let mut asked = false;
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req(
                "u1",
                "unattended:accept-edits",
                "mcp__tasks__list_projects",
                json!({}),
            ),
            |_| asked = true,
        ));
        assert!(!asked);
        assert_eq!(out.status, OutcomeStatus::Denied);
        assert_eq!(out.reason.as_deref(), Some(UNATTENDED_REFUSAL));
    }

    #[test]
    fn bypass_needs_confirming_for_that_chat_this_session() {
        let f = fx();
        // Asked for in the file or by the webview, but not confirmed: Manual.
        let (out, asked) = outcome_and_asked(&f, "bypass", "lib/chat.md");
        assert_eq!((out.status, asked), (OutcomeStatus::Denied, true));
        f.gate.confirm_bypass("lib/chat.md");
        let (out, asked) = outcome_and_asked(&f, "bypass", "lib/chat.md");
        assert_eq!((out.status, asked), (OutcomeStatus::Ok, false));
        // Only that chat.
        let (_, asked) = outcome_and_asked(&f, "bypass", "lib/other.md");
        assert!(asked);
        // Confirmed but not asked for: the chat's own mode applies.
        let (_, asked) = outcome_and_asked(&f, "manual", "lib/chat.md");
        assert!(asked);
        f.gate.revoke_bypass("lib/chat.md");
        let (_, asked) = outcome_and_asked(&f, "bypass", "lib/chat.md");
        assert!(asked);
    }

    #[test]
    fn confirmed_bypass_still_obeys_the_hard_limits() {
        let f = fx();
        f.gate.confirm_bypass("lib/chat.md");
        let mut r = req(
            "c1",
            "bypass",
            "write_file",
            json!({"library": "v", "path": ".obsidian/app.json", "text": "x"}),
        );
        r.chat_key = "lib/chat.md".into();
        let out = run(f.gate.call(&f.guard, &f.env, r, |_| panic!("asked")));
        assert_eq!(out.status, OutcomeStatus::Blocked);
        assert_eq!(
            fs::read_to_string(f.root.join(".obsidian/app.json")).unwrap(),
            "{}"
        );
    }

    #[test]
    fn auto_uses_the_rules_engine() {
        let g = PathGuard::new(vec![]);
        let act = |kind| Action {
            kind,
            summary: String::new(),
            details: String::new(),
            targets: vec![],
        };
        // Our reads run; an MCP tool claiming to read is sent to the reviewer.
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Read), &g, false, false),
            Decision::Allow
        );
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Read), &g, false, true),
            Decision::Review("It's a tool from an MCP server".into())
        );
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Write), &g, false, false),
            Decision::Review("It changes files".into())
        );
        // Trust in Accept edits doesn't carry over to Auto.
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Execute), &g, true, true),
            Decision::Review("It's a tool from an MCP server".into())
        );
        // A path outside every approved folder is blocked, not reviewed.
        let mut w = act(ToolKind::Write);
        w.targets = vec![Target {
            library_id: None,
            path: "/etc/passwd".into(),
        }];
        assert!(matches!(
            decide_call(Mode::Auto, &w, &g, false, false),
            Decision::Block(_)
        ));
    }

    #[test]
    fn changes_to_the_assistants_memory_note_are_always_asked_about() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Vault");
        std::fs::create_dir_all(&root).unwrap();
        let mut g = PathGuard::new(vec![]);
        g.add_root("v", &root).unwrap();
        let write_to = |path: &str| Action {
            kind: ToolKind::Write,
            summary: String::new(),
            details: String::new(),
            targets: vec![Target {
                library_id: Some("v".into()),
                path: path.into(),
            }],
        };
        let memory = write_to("Quick chat memory.md");
        let other = write_to("Notes/todo.md");
        // Accept edits lets other writes through, but asks for the memory note.
        assert_eq!(
            decide_call(Mode::AcceptEdits, &other, &g, false, false),
            Decision::Allow
        );
        assert_eq!(
            decide_call(Mode::AcceptEdits, &memory, &g, false, false),
            Decision::Ask
        );
        // The agent folder's memory files are asked about too, and only those.
        for path in ["Memory/MEMORY.md", "memory/user.md"] {
            assert_eq!(
                decide_call(Mode::AcceptEdits, &write_to(path), &g, false, false),
                Decision::Ask,
                "{path}"
            );
        }
        // So is any skill's SKILL.md, which later chats read as instructions.
        assert_eq!(
            decide_call(
                Mode::Auto,
                &write_to("Skills/weekly/SKILL.md"),
                &g,
                false,
                false
            ),
            Decision::Ask
        );
        // And the persona, which is sent with every chat reply.
        for path in ["Persona.md", "persona.md"] {
            assert_eq!(
                decide_call(Mode::Auto, &write_to(path), &g, false, false),
                Decision::Ask,
                "{path}"
            );
        }
        // A Persona.md inside a folder isn't the agent folder's, so it is an ordinary note.
        for path in ["Projects/Persona.md", "Notes/MEMORY.md", "Memory/other.md"] {
            assert_eq!(
                decide_call(Mode::AcceptEdits, &write_to(path), &g, false, false),
                Decision::Allow,
                "{path}"
            );
        }
        // The same in any folder, whatever the case.
        assert_eq!(
            decide_call(
                Mode::AcceptEdits,
                &write_to("A/quick CHAT memory.md"),
                &g,
                false,
                false
            ),
            Decision::Ask
        );
        // Auto asks the user rather than the reviewer; Manual asks anyway; Plan still denies.
        assert_eq!(
            decide_call(Mode::Auto, &memory, &g, false, false),
            Decision::Ask
        );
        assert_eq!(
            decide_call(Mode::Manual, &memory, &g, false, false),
            Decision::Ask
        );
        assert!(matches!(
            decide_call(Mode::Plan, &memory, &g, false, false),
            Decision::Deny(_)
        ));
        // Reading it is fine.
        let mut read = write_to("Quick chat memory.md");
        read.kind = ToolKind::Read;
        assert_eq!(
            decide_call(Mode::AcceptEdits, &read, &g, false, false),
            Decision::Allow
        );
    }

    #[test]
    fn trust_only_lifts_the_question_for_execute_tools_in_accept_edits() {
        let g = PathGuard::new(vec![]);
        let act = |kind| Action {
            kind,
            summary: String::new(),
            details: String::new(),
            targets: vec![],
        };
        assert_eq!(
            decide_trusted(Mode::AcceptEdits, &act(ToolKind::Execute), &g, true),
            Decision::Allow
        );
        assert_eq!(
            decide_trusted(Mode::AcceptEdits, &act(ToolKind::Execute), &g, false),
            Decision::Ask
        );
        assert_eq!(
            decide_trusted(Mode::Manual, &act(ToolKind::Execute), &g, true),
            Decision::Ask
        );
        assert!(matches!(
            decide_trusted(Mode::Plan, &act(ToolKind::Execute), &g, true),
            Decision::Deny(_)
        ));
        // Built-in tools (the shell) never report themselves as trusted.
        assert!(!crate::shell_tool::RunCommand.trusted());
    }

    #[test]
    fn unknown_modes_are_manual() {
        assert_eq!(Mode::parse("manual"), Mode::Manual);
        assert_eq!(Mode::parse("anything"), Mode::Manual);
        assert_eq!(Mode::parse("bypass"), Mode::Bypass);
    }

    // ── Auto's reviewer (task 7.2b) ──────────────────────────────────────────────────────

    struct Reviewed {
        out: Outcome,
        review: Option<ReviewRequest>,
        approval: Option<ApprovalRequest>,
    }

    /// Run one call with a reviewer that answers `verdict` and a user who answers `user`.
    fn reviewed(
        f: &Fx,
        mode: &str,
        name: &str,
        input: Value,
        verdict: Option<ReviewAnswer>,
        user: Answer,
    ) -> Reviewed {
        let gate = f.gate.clone();
        run(async {
            let (rtx, rrx) = oneshot::channel::<ReviewRequest>();
            let (atx, arx) = oneshot::channel::<ApprovalRequest>();
            let call = f.gate.call_reviewed(
                &f.guard,
                &f.env,
                req("r1", mode, name, input),
                move |a| {
                    let _ = atx.send(a);
                },
                Some(move |r| {
                    let _ = rtx.send(r);
                }),
            );
            let answers = async {
                let review = match verdict {
                    Some(v) => match rrx.await {
                        Ok(r) => {
                            // An approval answer can't settle a review.
                            assert!(gate.answer("r1", Answer::Allow).is_err());
                            gate.answer_review("r1", v).unwrap();
                            Some(r)
                        }
                        Err(_) => None,
                    },
                    None => None,
                };
                let approval = match arx.await {
                    Ok(a) => {
                        // A review answer can't settle an approval prompt.
                        assert!(gate
                            .answer_review("r1", ReviewAnswer::Allow("x".into()))
                            .is_err());
                        gate.answer("r1", user).unwrap();
                        Some(a)
                    }
                    Err(_) => None,
                };
                (review, approval)
            };
            let (out, (review, approval)) = tokio::join!(call, answers);
            Reviewed {
                out,
                review,
                approval,
            }
        })
    }

    fn write_input() -> Value {
        json!({"library": "v", "path": "new.md", "text": "Hi"})
    }

    #[test]
    fn auto_runs_a_write_the_reviewer_allows_without_asking() {
        let f = fx();
        let r = reviewed(
            &f,
            "auto",
            "write_file",
            write_input(),
            Some(ReviewAnswer::Allow("The user asked for it".into())),
            Answer::Deny(None),
        );
        assert_eq!(r.out.status, OutcomeStatus::Ok);
        assert!(r.approval.is_none());
        let review = r.review.unwrap();
        assert_eq!(review.why, "It changes files");
        assert_eq!(review.tool, "write_file");
        assert_eq!(review.chat_key, "lib/chat.md");
        assert_eq!(fs::read_to_string(f.root.join("new.md")).unwrap(), "Hi");
        assert_eq!(f.gate.waiting(), 0);
    }

    #[test]
    fn auto_refuses_a_write_the_reviewer_denies() {
        let f = fx();
        let r = reviewed(
            &f,
            "auto",
            "write_file",
            write_input(),
            Some(ReviewAnswer::Deny("Not what was asked".into())),
            Answer::Allow,
        );
        assert_eq!(r.out.status, OutcomeStatus::Denied);
        assert_eq!(
            r.out.reason.as_deref(),
            Some("The reviewer said no: Not what was asked")
        );
        assert!(r.approval.is_none());
        assert!(!f.root.join("new.md").exists());
    }

    #[test]
    fn auto_asks_the_user_when_the_reviewer_asks_and_shows_why() {
        let f = fx();
        let r = reviewed(
            &f,
            "auto",
            "write_file",
            write_input(),
            Some(ReviewAnswer::Ask("Unclear".into())),
            Answer::Allow,
        );
        assert_eq!(r.out.status, OutcomeStatus::Ok);
        assert_eq!(
            r.approval.unwrap().review_reason.as_deref(),
            Some("Unclear")
        );
        // And the user can still say no.
        let f = fx();
        let r = reviewed(
            &f,
            "auto",
            "write_file",
            write_input(),
            Some(ReviewAnswer::Ask("Unclear".into())),
            Answer::Deny(None),
        );
        assert_eq!(r.out.status, OutcomeStatus::Denied);
        assert!(!f.root.join("new.md").exists());
    }

    #[test]
    fn auto_without_a_reviewer_asks() {
        let f = fx();
        let mut asked = None;
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req("r1", "auto", "write_file", write_input()),
            |a| {
                f.gate.cancel(&a.invocation_id);
                asked = Some(a);
            },
        ));
        assert_eq!(out.status, OutcomeStatus::Cancelled);
        assert_eq!(asked.unwrap().review_reason, None);
        assert!(!f.root.join("new.md").exists());
    }

    #[test]
    fn reads_and_hard_limits_never_reach_the_reviewer() {
        let f = fx();
        let mut sent = false;
        let out = run(f.gate.call_reviewed(
            &f.guard,
            &f.env,
            req(
                "r1",
                "auto",
                "read_file",
                json!({"library": "v", "path": "note.md"}),
            ),
            |_| panic!("asked"),
            Some(|_| sent = true),
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
        let out = run(f.gate.call_reviewed(
            &f.guard,
            &f.env,
            req(
                "r2",
                "auto",
                "write_file",
                json!({"library": "v", "path": ".obsidian/app.json", "text": "x"}),
            ),
            |_| panic!("asked"),
            Some(|_| sent = true),
        ));
        assert_eq!(out.status, OutcomeStatus::Blocked);
        assert!(!sent);
        assert_eq!(
            fs::read_to_string(f.root.join(".obsidian/app.json")).unwrap(),
            "{}"
        );
    }

    #[test]
    fn other_modes_never_use_the_reviewer() {
        for mode in ["manual", "accept-edits", "plan", "bypass"] {
            let f = fx();
            let mut sent = false;
            let out = run(f.gate.call_reviewed(
                &f.guard,
                &f.env,
                req("r1", mode, "write_file", write_input()),
                |a| f.gate.cancel(&a.invocation_id),
                Some(|_| sent = true),
            ));
            assert!(!sent, "{mode}");
            let _ = out;
        }
    }

    #[test]
    fn a_review_answer_needs_a_call_waiting_on_review() {
        let f = fx();
        assert!(f
            .gate
            .answer_review("nobody", ReviewAnswer::Allow("ok".into()))
            .is_err());
    }

    #[test]
    fn cancelling_a_review_cancels_the_call() {
        let f = fx();
        let gate = f.gate.clone();
        let out = run(f.gate.call_reviewed(
            &f.guard,
            &f.env,
            req("r1", "auto", "write_file", write_input()),
            |_| panic!("asked"),
            Some(move |r: ReviewRequest| gate.cancel(&r.invocation_id)),
        ));
        assert_eq!(out.status, OutcomeStatus::Cancelled);
        assert!(!f.root.join("new.md").exists());
    }

    #[test]
    fn the_webviews_review_answer_is_read_strictly() {
        assert_eq!(
            ReviewAnswer::parse("allow", Some(" fine\n by me ".into())),
            ReviewAnswer::Allow("fine by me".into())
        );
        assert_eq!(
            ReviewAnswer::parse("deny", Some("no".into())),
            ReviewAnswer::Deny("no".into())
        );
        assert_eq!(
            ReviewAnswer::parse("ask", Some("unsure".into())),
            ReviewAnswer::Ask("unsure".into())
        );
        for d in ["ALLOW", "approve", "", "yes"] {
            assert!(
                matches!(
                    ReviewAnswer::parse(d, Some("r".into())),
                    ReviewAnswer::Ask(_)
                ),
                "{d}"
            );
        }
        // Allow or deny without a reason isn't something the user could check.
        assert!(matches!(
            ReviewAnswer::parse("allow", None),
            ReviewAnswer::Ask(_)
        ));
        assert!(matches!(
            ReviewAnswer::parse("deny", Some("  ".into())),
            ReviewAnswer::Ask(_)
        ));
        let ReviewAnswer::Deny(long) = ReviewAnswer::parse("deny", Some("z".repeat(1000))) else {
            panic!()
        };
        assert_eq!(long.chars().count(), 300);
    }

    // ── Falling back to Manual (task 7.4a) ──────────────────────────────────────────────

    #[test]
    fn the_reviewers_verdict_is_on_the_outcome() {
        let f = fx();
        let r = reviewed(
            &f,
            "auto",
            "write_file",
            write_input(),
            Some(ReviewAnswer::Allow("Asked for".into())),
            Answer::Deny(None),
        );
        assert_eq!(
            r.out.review,
            Some(ReviewNote {
                decision: "allow".into(),
                reason: "Asked for".into()
            })
        );
        assert!(!r.out.fallback);
        let f = fx();
        let r = reviewed(
            &f,
            "auto",
            "write_file",
            write_input(),
            Some(ReviewAnswer::Ask("Unsure".into())),
            Answer::Allow,
        );
        assert_eq!(r.out.review.unwrap().decision, "ask");
        // Outside Auto there's no review on the outcome.
        let out = run(f.gate.call(
            &f.guard,
            &f.env,
            req(
                "m1",
                "manual",
                "read_file",
                json!({"library": "v", "path": "note.md"}),
            ),
            |_| {},
        ));
        assert_eq!(out.review, None);
        let v = serde_json::to_value(&out).unwrap();
        assert!(v.get("review").is_none() && v.get("fallback").is_none());
    }

    /// One Auto write in `f`'s chat that the reviewer answers with `verdict`.
    fn auto_write(f: &Fx, id: &str, verdict: ReviewAnswer) -> Outcome {
        let gate = f.gate.clone();
        let id_owned = id.to_string();
        run(f.gate.call_reviewed(
            &f.guard,
            &f.env,
            req(id, "auto", "write_file", write_input()),
            |a| f.gate.cancel(&a.invocation_id),
            Some(move |_r: ReviewRequest| {
                // Answer once the call is waiting (it is, by the time `review` is told).
                gate.answer_review(&id_owned, verdict).unwrap();
            }),
        ))
    }

    #[test]
    fn three_denials_in_a_row_switch_the_chat_to_manual() {
        let f = fx();
        let deny = || ReviewAnswer::Deny("No".into());
        assert!(!auto_write(&f, "d1", deny()).fallback);
        assert!(!auto_write(&f, "d2", deny()).fallback);
        let third = auto_write(&f, "d3", deny());
        assert_eq!(third.status, OutcomeStatus::Denied);
        assert!(third.fallback);
        assert!(f.gate.fell_back("lib/chat.md"));
        assert_eq!(f.gate.effective_mode("lib/chat.md", "auto"), Mode::Manual);
        // Now an Auto request is Manual: the reviewer isn't asked, the user is.
        let mut reviewed_again = false;
        let mut asked = false;
        let out = run(f.gate.call_reviewed(
            &f.guard,
            &f.env,
            req("d4", "auto", "write_file", write_input()),
            |a| {
                asked = true;
                f.gate.cancel(&a.invocation_id);
            },
            Some(|_| reviewed_again = true),
        ));
        assert_eq!(out.status, OutcomeStatus::Cancelled);
        assert!(asked && !reviewed_again);
        // Other chats keep Auto.
        assert_eq!(f.gate.effective_mode("lib/other.md", "auto"), Mode::Auto);
        // Choosing Auto again brings it back with a fresh run.
        f.gate.resume_auto("lib/chat.md");
        assert_eq!(f.gate.effective_mode("lib/chat.md", "auto"), Mode::Auto);
        assert!(!auto_write(&f, "d5", deny()).fallback);
    }

    #[test]
    fn an_allow_resets_the_run_but_not_the_total() {
        let f = fx();
        let deny = || ReviewAnswer::Deny("No".into());
        let allow = || ReviewAnswer::Allow("Fine".into());
        let mut fell_at = None;
        for i in 0..40u32 {
            // Deny, deny, allow, repeated: never three in a row.
            let verdict = if i % 3 == 2 { allow() } else { deny() };
            let denied = matches!(verdict, ReviewAnswer::Deny(_));
            let out = auto_write(&f, &format!("t{i}"), verdict);
            if out.fallback {
                assert!(denied);
                fell_at = Some(i);
                break;
            }
        }
        // Calls 0..=28 hold 9 allows (2, 5, …, 26) and 20 denials: the 20th is call 28.
        assert_eq!(fell_at, Some(28));
        assert!(f.gate.fell_back("lib/chat.md"));
        // After resuming, the next denial falls back again: the session total stays.
        f.gate.resume_auto("lib/chat.md");
        assert!(auto_write(&f, "again", deny()).fallback);
    }

    #[test]
    fn asks_and_user_denials_dont_count() {
        let f = fx();
        for i in 0..5 {
            let out = auto_write(&f, &format!("a{i}"), ReviewAnswer::Ask("Unsure".into()));
            assert!(!out.fallback);
        }
        assert!(!f.gate.fell_back("lib/chat.md"));
    }

    /// Stands in for the shell tool: an Execute tool named `run_command`, with no targets.
    struct FakeShell;

    impl Tool for FakeShell {
        fn name(&self) -> &str {
            "run_command"
        }
        fn description(&self) -> &str {
            "Run"
        }
        fn input_schema(&self) -> Value {
            json!({"type": "object"})
        }
        fn kind(&self) -> ToolKind {
            ToolKind::Execute
        }
        fn plan(&self, input: &Value, _env: &ToolEnv) -> Result<Action, String> {
            Ok(Action {
                kind: ToolKind::Execute,
                summary: "Run a command".into(),
                details: input["command"].as_str().unwrap_or("").into(),
                targets: vec![],
            })
        }
        fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
            Ok("ran".into())
        }
    }

    fn shell_fx(patterns: &[&str]) -> Fx {
        let mut f = fx();
        let mut gate = Gate::default();
        gate.register(Box::new(FakeShell));
        gate.register(Box::new(WriteFile));
        f.gate = Arc::new(gate);
        f.env.command_patterns = patterns.iter().map(|p| p.to_string()).collect();
        f.env.always_allow_commands = true;
        f
    }

    /// Runs one call and answers its prompt, if it asks. Returns the outcome and what it showed.
    fn ask_and_answer(
        f: &Fx,
        id: &str,
        mode: &str,
        chat: &str,
        name: &str,
        input: Value,
        answer: Answer,
    ) -> (Outcome, Option<ApprovalRequest>) {
        let mut r = req(id, mode, name, input);
        r.chat_key = chat.into();
        let seen = std::cell::RefCell::new(None);
        let gate = f.gate.clone();
        let id = id.to_string();
        let out = run(async {
            let call = f.gate.call(&f.guard, &f.env, r, |a| {
                *seen.borrow_mut() = Some(a);
            });
            let reply = async {
                for _ in 0..10 {
                    tokio::task::yield_now().await;
                }
                let _ = gate.answer(&id, answer);
            };
            tokio::join!(call, reply).0
        });
        (out, seen.into_inner())
    }

    #[test]
    fn command_patterns_cover_listed_commands_only() {
        let p = command_pattern_for;
        assert_eq!(p("git status"), Some("git status".into()));
        assert_eq!(p("git status -s"), Some("git status".into()));
        assert_eq!(p("git log --oneline"), Some("git log".into()));
        assert_eq!(p("ls -la"), Some("ls".into()));
        // Not listed, or a subcommand that isn't.
        assert_eq!(p("rm -rf build"), None);
        assert_eq!(p("curl example.com"), None);
        assert_eq!(p("git push"), None);
        assert_eq!(p("git"), None);
        // Programs that run the project's own code.
        for c in [
            "pnpm test",
            "npm run build",
            "yarn lint",
            "cargo check",
            "cargo build",
        ] {
            assert_eq!(p(c), None, "{c}");
        }
        // Anything a shell would act on besides words.
        for c in [
            "git status; rm -rf ~",
            "git status && rm x",
            "git status | sh",
            "git status > out",
            "git status `id`",
            "git status $(id)",
            "git status\nrm x",
            "ls \\; rm x",
        ] {
            assert_eq!(p(c), None, "{c}");
        }
        // Arguments that write or run another program.
        assert_eq!(p("git diff --output=/tmp/x"), None);
        assert_eq!(p("git log --exec=sh"), None);
        assert_eq!(p("git diff --ext-diff"), None);
        assert_eq!(p("git show --textconv HEAD:x"), None);
        assert_eq!(p("git diff --no-index a b"), None);
    }

    #[test]
    fn allow_for_this_chat_skips_the_next_ask_for_the_same_call_only() {
        let f = shell_fx(&[]);
        let input = json!({"command": "rm -rf build"});
        let (out, seen) = ask_and_answer(
            &f,
            "a1",
            "manual",
            "lib/one.md",
            "run_command",
            input.clone(),
            Answer::AllowForChat,
        );
        assert_eq!(out.status, OutcomeStatus::Ok);
        let seen = seen.unwrap();
        assert!(seen.can_chat);
        // `rm` can't be a pattern, so only this chat's allow is offered.
        assert_eq!(seen.command_pattern, None);
        // The same command in the same chat runs without asking.
        let (out, seen) = ask_and_answer(
            &f,
            "a2",
            "manual",
            "lib/one.md",
            "run_command",
            input,
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_none()), (OutcomeStatus::Ok, true));
        // Another command, and the same command in another chat, still ask.
        for (chat, command) in [
            ("lib/one.md", "rm -rf other"),
            ("lib/two.md", "rm -rf build"),
        ] {
            let (out, seen) = ask_and_answer(
                &f,
                "a3",
                "manual",
                chat,
                "run_command",
                json!({"command": command}),
                Answer::Deny(None),
            );
            assert_eq!((out.status, seen.is_some()), (OutcomeStatus::Denied, true));
        }
    }

    #[test]
    fn a_listed_app_opens_unasked_in_accept_edits_and_auto_only() {
        let mut f = fx();
        let mut gate = Gate::default();
        gate.register(Box::new(crate::open_app::OpenApp));
        f.gate = Arc::new(gate);
        // An app that isn't installed, so a call that does run fails instead of opening one.
        let app = "Zz Not An App";
        f.env.open_apps_on = true;
        f.env.open_apps_trusted = true;
        f.env.open_apps = vec![app.into()];
        let input = json!({ "app": app });
        for (mode, asks) in [
            ("accept-edits", false),
            ("auto", false),
            ("manual", true),
            ("plan", false),
        ] {
            let (out, seen) = ask_and_answer(
                &f,
                "o1",
                mode,
                "lib/one.md",
                "open_app",
                input.clone(),
                Answer::Deny(None),
            );
            assert_eq!(seen.is_some(), asks, "{mode} asks");
            let expected = match mode {
                "manual" => OutcomeStatus::Denied,
                "plan" => OutcomeStatus::Denied,
                // It ran, and failed because the app doesn't exist.
                _ => OutcomeStatus::Error,
            };
            assert_eq!(out.status, expected, "{mode}");
        }
        // An app that isn't listed asks, even in Auto's and Accept edits' company.
        let (out, seen) = ask_and_answer(
            &f,
            "o2",
            "accept-edits",
            "lib/one.md",
            "open_app",
            json!({ "app": "Zz Another" }),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_some()), (OutcomeStatus::Denied, true));
        // A web page asks even when Obsidian is listed.
        f.env.open_apps = vec!["Obsidian".into()];
        let (out, seen) = ask_and_answer(
            &f,
            "o3",
            "accept-edits",
            "lib/one.md",
            "open_app",
            json!({ "url": "https://example.com" }),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_some()), (OutcomeStatus::Denied, true));
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn a_trusted_mac_action_group_runs_unasked_in_accept_edits_and_auto_only() {
        let mut f = fx();
        let mut gate = Gate::default();
        for t in crate::mac_actions::tools() {
            gate.register(t);
        }
        f.gate = Arc::new(gate);
        // Reading the clipboard is the one action that is safe to really run in a test (it asks
        // macOS for no permission). The others are only ever asked about, and denied.
        f.env.mac_on = vec!["clipboard".into(), "notify".into()];
        f.env.mac_trusted = vec!["clipboard".into()];
        for (mode, asks) in [("accept-edits", false), ("auto", false), ("manual", true)] {
            let (out, seen) = ask_and_answer(
                &f,
                "m1",
                mode,
                "lib/one.md",
                "clipboard_read",
                json!({}),
                Answer::Deny(None),
            );
            assert_eq!(seen.is_some(), asks, "{mode} asks");
            let expected = if asks {
                OutcomeStatus::Denied
            } else {
                OutcomeStatus::Ok
            };
            assert_eq!(out.status, expected, "{mode}");
        }
        // A group that is on but not trusted asks even in Accept edits, and Plan refuses.
        for (mode, asks) in [("accept-edits", true), ("auto", true), ("plan", false)] {
            let (out, seen) = ask_and_answer(
                &f,
                "m2",
                mode,
                "lib/one.md",
                "notify",
                json!({ "message": "x" }),
                Answer::Deny(None),
            );
            assert_eq!(
                (out.status, seen.is_some()),
                (OutcomeStatus::Denied, asks),
                "{mode}"
            );
        }
        // A group that is off is refused before anything asks.
        let (out, seen) = ask_and_answer(
            &f,
            "m3",
            "accept-edits",
            "lib/one.md",
            "set_volume",
            json!({ "level": 10 }),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_none()), (OutcomeStatus::Error, true));
    }

    #[test]
    fn without_the_experimental_switch_no_pattern_is_offered_or_trusted() {
        let mut f = shell_fx(&["git status"]);
        f.env.always_allow_commands = false;
        // A saved pattern doesn't apply, so the command asks.
        let (out, seen) = ask_and_answer(
            &f,
            "p1",
            "manual",
            "lib/one.md",
            "run_command",
            json!({"command": "git status -s"}),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_some()), (OutcomeStatus::Denied, true));
        // And the prompt doesn't offer "Always allow".
        assert_eq!(seen.unwrap().command_pattern, None);
    }

    #[test]
    fn a_trusted_pattern_runs_in_a_chat_but_not_a_command_with_tricks() {
        let f = shell_fx(&["git status"]);
        let (out, seen) = ask_and_answer(
            &f,
            "p1",
            "manual",
            "lib/one.md",
            "run_command",
            json!({"command": "git status -s"}),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_none()), (OutcomeStatus::Ok, true));
        let (out, seen) = ask_and_answer(
            &f,
            "p2",
            "manual",
            "lib/one.md",
            "run_command",
            json!({"command": "git status; rm -rf ~"}),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_some()), (OutcomeStatus::Denied, true));
        // The prompt for a command that fits a pattern says which.
        let f = shell_fx(&[]);
        let (_, seen) = ask_and_answer(
            &f,
            "p3",
            "manual",
            "lib/one.md",
            "run_command",
            json!({"command": "git diff HEAD"}),
            Answer::Deny(None),
        );
        assert_eq!(seen.unwrap().command_pattern, Some("git diff".into()));
    }

    #[test]
    fn a_trusted_pattern_never_applies_to_a_scheduled_run() {
        let f = shell_fx(&["git status"]);
        let (out, _) = ask_and_answer(
            &f,
            "s1",
            "unattended:accept-edits",
            "lib/one.md",
            "run_command",
            json!({"command": "git status"}),
            Answer::Deny(None),
        );
        assert_eq!(out.status, OutcomeStatus::Denied);
    }

    #[test]
    fn notes_the_assistant_learns_from_always_ask_and_offer_no_chat_allow() {
        let f = shell_fx(&[]);
        let input = json!({"library": "v", "path": "Schedules/w.md", "text": "x"});
        let (_, seen) = ask_and_answer(
            &f,
            "n1",
            "accept-edits",
            "lib/one.md",
            "write_file",
            input.clone(),
            Answer::AllowForChat,
        );
        assert!(!seen.unwrap().can_chat);
        // So an "allow for this chat" can't have been saved for it: it asks again.
        let (_, seen) = ask_and_answer(
            &f,
            "n2",
            "accept-edits",
            "lib/one.md",
            "write_file",
            input,
            Answer::Deny(None),
        );
        assert!(seen.is_some());
        let _ = fs::remove_file(f.root.join("Schedules/w.md"));
    }

    #[test]
    fn plan_still_refuses_what_was_allowed_for_the_chat() {
        let f = shell_fx(&[]);
        let input = json!({"command": "rm x"});
        let _ = ask_and_answer(
            &f,
            "l1",
            "manual",
            "lib/one.md",
            "run_command",
            input.clone(),
            Answer::AllowForChat,
        );
        let (out, seen) = ask_and_answer(
            &f,
            "l2",
            "plan",
            "lib/one.md",
            "run_command",
            input,
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_none()), (OutcomeStatus::Denied, true));
    }

    #[test]
    fn allow_for_this_chat_is_for_that_call_not_the_tool() {
        let f = shell_fx(&[]);
        let write = |text: &str, path: &str| json!({"library": "v", "path": path, "text": text});
        let (out, _) = ask_and_answer(
            &f,
            "w1",
            "manual",
            "lib/one.md",
            "write_file",
            write("a", "a.md"),
            Answer::AllowForChat,
        );
        assert_eq!(out.status, OutcomeStatus::Ok);
        // The same file runs without asking; another file asks.
        let (out, seen) = ask_and_answer(
            &f,
            "w2",
            "manual",
            "lib/one.md",
            "write_file",
            write("b", "a.md"),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_none()), (OutcomeStatus::Ok, true));
        let (out, seen) = ask_and_answer(
            &f,
            "w3",
            "manual",
            "lib/one.md",
            "write_file",
            write("b", "other.md"),
            Answer::Deny(None),
        );
        assert_eq!((out.status, seen.is_some()), (OutcomeStatus::Denied, true));
    }

    #[test]
    fn an_answer_can_only_ask_for_what_the_prompt_offered() {
        let none = Offers::default();
        let chat = Offers {
            chat: true,
            ..Default::default()
        };
        let command = Offers {
            chat: true,
            pattern: Some("git status".into()),
            ..Default::default()
        };
        let mcp = Offers {
            chat: true,
            always_tool: true,
            never_tool: true,
            ..Default::default()
        };
        assert!(parse_answer(&none, true, Some("chat"), None).is_err());
        assert!(parse_answer(&none, true, Some("always"), None).is_err());
        assert!(parse_answer(&chat, true, Some("always"), None).is_err());
        assert!(parse_answer(&none, false, Some("never"), None).is_err());
        assert!(parse_answer(&chat, false, Some("chat"), None).is_err());
        assert!(parse_answer(&chat, true, Some("nonsense"), None).is_err());
        assert!(matches!(
            parse_answer(&chat, true, Some("chat"), None),
            Ok((Answer::AllowForChat, Remembered::Nothing))
        ));
        assert!(matches!(
            parse_answer(&command, true, Some("always"), None),
            Ok((Answer::Allow, Remembered::Pattern(p))) if p == "git status"
        ));
        assert!(matches!(
            parse_answer(&mcp, true, Some("always"), None),
            Ok((Answer::Allow, Remembered::AlwaysTool))
        ));
        assert!(matches!(
            parse_answer(&mcp, false, Some("never"), None),
            Ok((Answer::Deny(Some(_)), Remembered::NeverTool))
        ));
        assert!(matches!(
            parse_answer(&none, false, None, Some("  ".into())),
            Ok((Answer::Deny(None), Remembered::Nothing))
        ));
    }
}
