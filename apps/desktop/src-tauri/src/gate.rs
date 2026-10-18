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

/// What a tool knows while planning and running, besides its input.
#[derive(Debug, Clone, Default)]
pub struct ToolEnv {
    pub libraries: Vec<LibraryRef>,
    /// Settings › Permissions › "Let the assistant run commands" (off by default).
    pub shell_enabled: bool,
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
    if mode == Mode::Auto {
        return match crate::rules::evaluate(crate::rules::Call {
            kind: action.kind,
            from_mcp,
            targets: &checks,
        }) {
            crate::rules::Verdict::Allow => Decision::Allow,
            crate::rules::Verdict::Block(reason) => Decision::Block(reason),
            crate::rules::Verdict::NeedsReview(_) => Decision::Ask,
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
}

impl Outcome {
    fn of(status: OutcomeStatus, result: Option<String>, reason: Option<String>) -> Self {
        Self {
            status,
            result,
            reason,
        }
    }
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
}

#[derive(Debug)]
pub enum Answer {
    Allow,
    Deny(Option<String>),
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
    tools: HashMap<String, std::sync::Arc<dyn Tool>>,
    dynamic: Option<std::sync::Arc<dyn ToolSource>>,
    /// Calls waiting for the user: the answer channel and the tool's name.
    pending: Mutex<HashMap<String, (oneshot::Sender<Answer>, String)>>,
    /// Chats the user turned Bypass on for, in a native dialog, this session (D5). Not saved:
    /// a restart, a chat file or the webview can't turn Bypass on by themselves.
    bypass: Mutex<HashSet<String>>,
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
    /// The mode a call really runs in: Bypass only for a chat confirmed this session.
    pub fn effective_mode(&self, chat_key: &str, requested: &str) -> Mode {
        match Mode::parse(requested) {
            Mode::Bypass if !self.bypass_confirmed(chat_key) => Mode::Manual,
            m => m,
        }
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

    fn find(&self, name: &str) -> Option<std::sync::Arc<dyn Tool>> {
        self.tools
            .get(name)
            .cloned()
            .or_else(|| self.dynamic.as_ref().and_then(|d| d.tool(name)))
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
        if let Err(e) = check_invocation_id(&req.invocation_id) {
            return Outcome::of(OutcomeStatus::Error, Some(e), None);
        }
        let Some(tool) = self.find(&req.name) else {
            return Outcome::of(
                OutcomeStatus::Error,
                Some(format!("There is no tool named \"{}\"", req.name)),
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
        let decision = match guard.lock() {
            Ok(g) => {
                let d = decide_call(
                    self.effective_mode(&req.chat_key, &req.mode),
                    &action,
                    &g,
                    tool.trusted(),
                    tool.server_id().is_some(),
                );
                if matches!(d, Decision::Allow | Decision::Ask) {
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
        match decision {
            Decision::Block(reason) => {
                return Outcome::of(OutcomeStatus::Blocked, None, Some(reason))
            }
            Decision::Deny(reason) => {
                return Outcome::of(OutcomeStatus::Denied, None, Some(reason))
            }
            Decision::Allow => {}
            Decision::Ask => {
                let (tx, rx) = oneshot::channel();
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
                    pending.insert(req.invocation_id.clone(), (tx, req.name.clone()));
                }
                ask(ApprovalRequest {
                    invocation_id: req.invocation_id.clone(),
                    chat_key: req.chat_key.clone(),
                    tool: req.name.clone(),
                    action: action.clone(),
                    can_always: tool.server_id().is_some()
                        && self.effective_mode(&req.chat_key, &req.mode) == Mode::AcceptEdits,
                });
                let answer = rx.await;
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&req.invocation_id);
                }
                match answer {
                    Ok(Answer::Allow) => {}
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
            .map(|(_, t)| t.clone())
    }

    pub fn answer(&self, invocation_id: &str, answer: Answer) -> Result<(), String> {
        let (sender, _) = self
            .pending
            .lock()
            .map_err(|_| "internal lock poisoned".to_string())?
            .remove(invocation_id)
            .ok_or("That call isn't waiting for approval any more")?;
        sender
            .send(answer)
            .map_err(|_| "That call isn't waiting for approval any more".to_string())
    }

    /// Stop waiting for approval; the call ends as cancelled. Unknown ids are ignored.
    pub fn cancel(&self, invocation_id: &str) {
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
        // Our reads run; an MCP tool claiming to read is reviewed (asked for now).
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Read), &g, false, false),
            Decision::Allow
        );
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Read), &g, false, true),
            Decision::Ask
        );
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Write), &g, false, false),
            Decision::Ask
        );
        // Trust in Accept edits doesn't carry over to Auto.
        assert_eq!(
            decide_call(Mode::Auto, &act(ToolKind::Execute), &g, true, true),
            Decision::Ask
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
}
