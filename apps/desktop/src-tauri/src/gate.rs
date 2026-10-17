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
use std::collections::HashMap;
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
    for t in &action.targets {
        if let Err(e) = guard.resolve(t.library_id.as_deref(), &t.path) {
            return Decision::Block(format!("{}: {e}", t.path));
        }
    }
    // Accept edits, Plan, Bypass and Auto arrive in tasks 5.4 and 7; until then, Manual.
    let _ = mode;
    match action.kind {
        ToolKind::Read => Decision::Allow,
        ToolKind::Write | ToolKind::Execute => Decision::Ask,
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

#[derive(Default)]
pub struct Gate {
    tools: HashMap<String, Box<dyn Tool>>,
    pending: Mutex<HashMap<String, oneshot::Sender<Answer>>>,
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
    pub fn register(&mut self, tool: Box<dyn Tool>) {
        self.tools.insert(tool.name().to_string(), tool);
    }

    pub fn list(&self) -> Vec<ToolInfo> {
        let mut out: Vec<_> = self
            .tools
            .values()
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
        let Some(tool) = self.tools.get(&req.name) else {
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
                let d = decide(Mode::parse(&req.mode), &action, &g);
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
                    pending.insert(req.invocation_id.clone(), tx);
                }
                ask(ApprovalRequest {
                    invocation_id: req.invocation_id.clone(),
                    chat_key: req.chat_key.clone(),
                    tool: req.name.clone(),
                    action: action.clone(),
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
        let Ok(g) = guard.lock() else {
            return Outcome::of(
                OutcomeStatus::Error,
                Some("internal lock poisoned".into()),
                None,
            );
        };
        if let Decision::Block(reason) = decide(Mode::parse(&req.mode), &action, &g) {
            return Outcome::of(OutcomeStatus::Blocked, None, Some(reason));
        }
        match tool.run(&req.input, &ToolContext { guard: &g, env }) {
            Ok(result) => Outcome::of(OutcomeStatus::Ok, Some(result), None),
            Err(e) => Outcome::of(OutcomeStatus::Error, Some(e), None),
        }
    }

    /// The user's answer to an approval prompt.
    pub fn answer(&self, invocation_id: &str, answer: Answer) -> Result<(), String> {
        let sender = self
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
    fn unknown_modes_are_manual() {
        assert_eq!(Mode::parse("manual"), Mode::Manual);
        assert_eq!(Mode::parse("anything"), Mode::Manual);
        assert_eq!(Mode::parse("bypass"), Mode::Bypass);
    }
}
