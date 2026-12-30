//! Background commands (docs/decisions.md, "Process tool"): `process_start` runs a command that
//! keeps going after the call returns, `process_read` shows what it has written since the last
//! read, `process_list` lists a chat's processes and `process_stop` ends one.
//!
//! - Starting is an execute action: it asks like `run_command`, is refused in Plan and in
//!   unattended runs, and needs the same Settings switch. Reading, listing and stopping never ask:
//!   they only look at, or end, something the user already approved.
//! - A process belongs to one chat. Every lookup checks the chat's key, so a chat can't read or
//!   stop another chat's process by guessing its id.
//! - Each runs in its own process group with a clean environment (`process::build_command`), and
//!   the whole group is killed when it ends, is stopped, reaches its time limit, the chat closes or
//!   the app quits. Nothing is left running after the app closes.
//! - Output is kept in memory only: the last `KEEP_BYTES`, never written to disk. There is no
//!   stdin, so a command that waits for input gets none.

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncReadExt;
use tokio::sync::Notify;

use crate::gate::{Action, AsyncJob, Target, Tool, ToolContext, ToolEnv, ToolKind};

/// Output kept for each process; older output is dropped, and a read says how much.
/// The tool that starts one; the gate scopes "Allow for this chat" to its exact command.
pub const START_TOOL: &str = "process_start";
pub const KEEP_BYTES: usize = 256 * 1024;
pub const MAX_PER_CHAT: usize = 3;
pub const MAX_RUNNING: usize = 5;
pub const DEFAULT_LIFETIME_SECS: u64 = 3600;
pub const MAX_WAIT_SECS: u64 = 30;
/// Finished processes kept (so their last output can be read) for each chat.
const MAX_FINISHED_PER_CHAT: usize = 10;
const MAX_NAME_CHARS: usize = 40;
const MAX_SHOWN_COMMAND_CHARS: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum State {
    Running,
    Exited(Option<i32>),
    Stopped,
    TimedOut,
}

struct Entry {
    id: String,
    chat_key: String,
    name: String,
    command: String,
    started: Instant,
    ended: Option<Instant>,
    state: State,
    /// The last `KEEP_BYTES` of output.
    buf: Vec<u8>,
    /// Bytes produced in all; `buf` holds the range ending here.
    total: usize,
    /// Output up to here has been given to the model.
    read_pos: usize,
    pid: Option<u32>,
    /// Set by `stop`, so the end is reported as stopped and not as a killed exit.
    stopping: bool,
    /// The chat was closed: drop the entry once the process has ended.
    forget: bool,
    stop: Arc<Notify>,
}

#[derive(Default)]
struct Table {
    next: u64,
    entries: Vec<Entry>,
}

#[derive(Default)]
struct Inner {
    table: Mutex<Table>,
    /// Woken when any process wrote output or ended, for `read` with a wait.
    changed: Notify,
    on_change: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

/// The table of background commands. Cheap to clone; the tools and the app share one.
#[derive(Clone, Default)]
pub struct Procs(Arc<Inner>);

/// A process as the strip under the message box shows it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pub id: String,
    pub name: String,
    pub command: String,
    pub running: bool,
    /// "running", "exited with code 0", "stopped" or "stopped at the time limit".
    pub status: String,
    pub seconds: u64,
}

/// What to start, already checked by the tool.
pub struct StartJob {
    pub chat_key: String,
    pub name: String,
    pub command: String,
    pub program: String,
    pub args: Vec<String>,
    pub cwd: std::path::PathBuf,
    /// `PATH` in place of the app's own (a coding chat's login shell).
    pub path: Option<String>,
    pub lifetime: Duration,
}

fn status_text(state: State) -> String {
    match state {
        State::Running => "running".into(),
        State::Exited(Some(code)) => format!("exited with code {code}"),
        State::Exited(None) => "ended by a signal".into(),
        State::Stopped => "stopped".into(),
        State::TimedOut => "stopped at the time limit".into(),
    }
}

fn short(text: &str, max: usize) -> String {
    let one_line: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let one_line = one_line.trim();
    if one_line.chars().count() <= max {
        one_line.to_string()
    } else {
        format!("{}…", one_line.chars().take(max - 1).collect::<String>())
    }
}

impl Entry {
    fn seconds(&self) -> u64 {
        self.ended
            .unwrap_or_else(Instant::now)
            .duration_since(self.started)
            .as_secs()
    }
    fn info(&self) -> ProcessInfo {
        ProcessInfo {
            id: self.id.clone(),
            name: self.name.clone(),
            command: short(&self.command, MAX_SHOWN_COMMAND_CHARS),
            running: self.state == State::Running,
            status: status_text(self.state),
            seconds: self.seconds(),
        }
    }
}

impl Procs {
    /// Called whenever the table changes, so the window can refresh its list.
    pub fn set_on_change(&self, f: impl Fn() + Send + Sync + 'static) {
        if let Ok(mut slot) = self.0.on_change.lock() {
            *slot = Some(Arc::new(f));
        }
    }

    fn changed(&self) {
        self.0.changed.notify_waiters();
        let callback = self.0.on_change.lock().ok().and_then(|s| s.clone());
        if let Some(f) = callback {
            f();
        }
    }

    /// Start a command and return its id. Fails when this chat or the app has too many running.
    pub async fn start(&self, job: StartJob) -> Result<String, String> {
        let stop = Arc::new(Notify::new());
        let id = {
            let mut t = self.0.table.lock().map_err(|_| "internal lock poisoned")?;
            let running = |e: &&Entry| e.state == State::Running;
            if t.entries.iter().filter(running).count() >= MAX_RUNNING {
                return Err(format!(
                    "{MAX_RUNNING} background commands are already running. Stop one first."
                ));
            }
            if t.entries
                .iter()
                .filter(|e| e.chat_key == job.chat_key)
                .filter(running)
                .count()
                >= MAX_PER_CHAT
            {
                return Err(format!(
                    "This chat already has {MAX_PER_CHAT} background commands running. Stop one first."
                ));
            }
            t.next += 1;
            let id = format!("p{}", t.next);
            t.entries.push(Entry {
                id: id.clone(),
                chat_key: job.chat_key.clone(),
                name: job.name.clone(),
                command: job.command.clone(),
                started: Instant::now(),
                ended: None,
                state: State::Running,
                buf: Vec::new(),
                total: 0,
                read_pos: 0,
                pid: None,
                stopping: false,
                forget: false,
                stop: stop.clone(),
            });
            id
        };
        let mut command = crate::process::build_command(&job.program, &job.args, &job.cwd);
        if let Some(path) = &job.path {
            command.env("PATH", path);
        }
        let mut child = match command.spawn() {
            Ok(c) => c,
            Err(e) => {
                self.remove(&id);
                return Err(format!("Couldn't start the command: {e}"));
            }
        };
        let pid = child.id();
        if let Ok(mut t) = self.0.table.lock() {
            if let Some(e) = t.entries.iter_mut().find(|e| e.id == id) {
                e.pid = pid;
            }
        }
        let mut readers = Vec::new();
        let stdout = child
            .stdout
            .take()
            .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>);
        let stderr = child
            .stderr
            .take()
            .map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>);
        for mut stream in [stdout, stderr].into_iter().flatten() {
            let procs = self.clone();
            let id = id.clone();
            readers.push(tokio::spawn(async move {
                let mut chunk = [0u8; 8192];
                while let Ok(n) = stream.read(&mut chunk).await {
                    if n == 0 {
                        break;
                    }
                    procs.append(&id, &chunk[..n]);
                }
            }));
        }
        let procs = self.clone();
        let lifetime = job.lifetime;
        let watch_id = id.clone();
        tokio::spawn(async move {
            let mut timed_out = false;
            let status = tokio::select! {
                s = child.wait() => s.ok(),
                _ = tokio::time::sleep(lifetime) => { timed_out = true; None }
                _ = stop.notified() => None,
            };
            // Whatever happened, nothing it started keeps running.
            crate::process::kill_group(pid);
            let status = match status {
                Some(s) => Some(s),
                None => child.wait().await.ok(),
            };
            // A process that was forking when the group was killed can leave a child behind.
            crate::process::kill_group_until_empty(pid).await;
            for r in readers {
                let _ = tokio::time::timeout(Duration::from_secs(2), r).await;
            }
            let state = if timed_out {
                State::TimedOut
            } else {
                State::Exited(status.and_then(|s| s.code()))
            };
            procs.finish(&watch_id, state);
        });
        self.changed();
        Ok(id)
    }

    fn append(&self, id: &str, bytes: &[u8]) {
        if let Ok(mut t) = self.0.table.lock() {
            if let Some(e) = t.entries.iter_mut().find(|e| e.id == id) {
                e.buf.extend_from_slice(bytes);
                e.total += bytes.len();
                if e.buf.len() > KEEP_BYTES {
                    let extra = e.buf.len() - KEEP_BYTES;
                    e.buf.drain(..extra);
                }
            }
        }
        self.0.changed.notify_waiters();
    }

    fn finish(&self, id: &str, state: State) {
        if let Ok(mut t) = self.0.table.lock() {
            // A closed chat's process is forgotten as soon as it has ended.
            if t.entries.iter().any(|e| e.id == id && e.forget) {
                t.entries.retain(|e| e.id != id);
                drop(t);
                self.changed();
                return;
            }
            let chat = t.entries.iter_mut().find(|e| e.id == id).map(|e| {
                e.state = if e.stopping && matches!(state, State::Exited(_)) {
                    State::Stopped
                } else {
                    state
                };
                e.ended = Some(Instant::now());
                e.chat_key.clone()
            });
            // Keep only the most recent finished ones of the chat.
            if let Some(chat) = chat {
                let finished: Vec<String> = t
                    .entries
                    .iter()
                    .filter(|e| e.chat_key == chat && e.state != State::Running)
                    .map(|e| e.id.clone())
                    .collect();
                if finished.len() > MAX_FINISHED_PER_CHAT {
                    let drop = finished.len() - MAX_FINISHED_PER_CHAT;
                    let gone: Vec<&String> = finished.iter().take(drop).collect();
                    t.entries.retain(|e| !gone.contains(&&e.id));
                }
            }
        }
        self.changed();
    }

    fn remove(&self, id: &str) {
        if let Ok(mut t) = self.0.table.lock() {
            t.entries.retain(|e| e.id != id);
        }
    }

    /// A chat's processes, oldest first.
    pub fn list(&self, chat_key: &str) -> Vec<ProcessInfo> {
        self.0
            .table
            .lock()
            .map(|t| {
                t.entries
                    .iter()
                    .filter(|e| e.chat_key == chat_key)
                    .map(Entry::info)
                    .collect()
            })
            .unwrap_or_default()
    }

    /// End one of a chat's processes. Says whether there was one to end.
    pub fn stop(&self, chat_key: &str, id: &str) -> Result<String, String> {
        let (pid, stop, name) = {
            let mut t = self.0.table.lock().map_err(|_| "internal lock poisoned")?;
            let e = t
                .entries
                .iter_mut()
                .find(|e| e.id == id && e.chat_key == chat_key)
                .ok_or_else(|| format!("There is no background command {id} in this chat."))?;
            if e.state != State::Running {
                return Ok(format!(
                    "{} ({}) had already ended: {}.",
                    e.id,
                    e.name,
                    status_text(e.state)
                ));
            }
            e.stopping = true;
            (e.pid, e.stop.clone(), e.name.clone())
        };
        crate::process::kill_group(pid);
        stop.notify_one();
        Ok(format!("Stopped {id} ({name})."))
    }

    /// The chat was closed: end its running processes and forget all of them.
    pub fn end_chat(&self, chat_key: &str) {
        let running: Vec<(Option<u32>, Arc<Notify>)> = {
            let Ok(mut t) = self.0.table.lock() else {
                return;
            };
            let mut found = Vec::new();
            for e in t.entries.iter_mut().filter(|e| e.chat_key == chat_key) {
                if e.state == State::Running {
                    e.stopping = true;
                    e.forget = true;
                    found.push((e.pid, e.stop.clone()));
                }
            }
            t.entries
                .retain(|e| e.chat_key != chat_key || e.state == State::Running);
            found
        };
        for (pid, stop) in running {
            crate::process::kill_group(pid);
            stop.notify_one();
        }
        self.changed();
    }

    /// The chat's file was renamed or moved: its processes belong to the new key.
    pub fn rekey(&self, from: &str, to: &str) {
        if from == to {
            return;
        }
        if let Ok(mut t) = self.0.table.lock() {
            for e in t.entries.iter_mut().filter(|e| e.chat_key == from) {
                e.chat_key = to.to_string();
            }
        }
        self.changed();
    }

    /// The app is quitting: kill every running process group.
    pub fn kill_all(&self) {
        let pids: Vec<Option<u32>> = self
            .0
            .table
            .lock()
            .map(|t| {
                t.entries
                    .iter()
                    .filter(|e| e.state == State::Running)
                    .map(|e| e.pid)
                    .collect()
            })
            .unwrap_or_default();
        for pid in pids {
            crate::process::kill_group(pid);
        }
    }

    /// What a process wrote since the last read. Waits up to `wait` for something new when there
    /// is nothing yet and it is still running.
    pub async fn read(&self, chat_key: &str, id: &str, wait: Duration) -> Result<String, String> {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            let notified = self.0.changed.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if let Some(text) =
                self.take_output(chat_key, id, tokio::time::Instant::now() >= deadline)?
            {
                return Ok(text);
            }
            if tokio::time::timeout_at(deadline, notified).await.is_err() {
                // The wait is over: answer with whatever there is, even nothing.
                if let Some(text) = self.take_output(chat_key, id, true)? {
                    return Ok(text);
                }
            }
        }
    }

    /// The reply for a read, or None when there is nothing new and `force` is false.
    fn take_output(&self, chat_key: &str, id: &str, force: bool) -> Result<Option<String>, String> {
        let mut t = self.0.table.lock().map_err(|_| "internal lock poisoned")?;
        let e = t
            .entries
            .iter_mut()
            .find(|e| e.id == id && e.chat_key == chat_key)
            .ok_or_else(|| format!("There is no background command {id} in this chat."))?;
        let running = e.state == State::Running;
        let start = e.total - e.buf.len();
        let from = e.read_pos.max(start);
        let dropped = from - e.read_pos;
        let mut bytes = &e.buf[from - start..];
        // A character can be cut between two chunks: hold its first bytes back until the rest comes.
        if running {
            if let Err(err) = std::str::from_utf8(bytes) {
                if err.error_len().is_none() {
                    bytes = &bytes[..err.valid_up_to()];
                }
            }
        }
        if bytes.is_empty() && dropped == 0 && running && !force {
            return Ok(None);
        }
        let mut out = format!(
            "[{} \"{}\": {}, {} s]\n",
            e.id,
            e.name,
            status_text(e.state),
            e.seconds()
        );
        if dropped > 0 {
            out.push_str(&format!(
                "[{dropped} bytes of earlier output were dropped]\n"
            ));
        }
        if bytes.is_empty() {
            out.push_str(if running {
                "(no new output yet)"
            } else {
                "(no new output)"
            });
        } else {
            out.push_str(&String::from_utf8_lossy(bytes));
        }
        e.read_pos = from + bytes.len();
        Ok(Some(out))
    }
}

// ---------------------------------------------------------------------------------------------
// The tools

/// Seconds as the model gave them, kept within what is allowed.
fn lifetime_of(input: &Value) -> Duration {
    Duration::from_secs(
        input
            .get("timeout_seconds")
            .and_then(Value::as_u64)
            .unwrap_or(DEFAULT_LIFETIME_SECS)
            .clamp(1, DEFAULT_LIFETIME_SECS),
    )
}

fn id_of(input: &Value) -> Result<&str, String> {
    input
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|i| !i.is_empty())
        .ok_or_else(|| "An id is required (from process_start or process_list)".into())
}

fn chat_of(env: &ToolEnv) -> Result<&str, String> {
    if env.chat_key.is_empty() {
        Err("Background commands need a chat".into())
    } else {
        Ok(&env.chat_key)
    }
}

struct Request {
    library: crate::gate::LibraryRef,
    cwd: String,
    command: String,
    name: String,
    lifetime: Duration,
}

fn request(input: &Value, env: &ToolEnv) -> Result<Request, String> {
    if !env.shell_enabled {
        return Err(
            "Running commands is turned off. The user can turn it on in Settings › Integrations."
                .into(),
        );
    }
    if !env.background_enabled {
        return Err(
            "Background commands are turned off. The user can turn them on in Settings › General › Experimental."
                .into(),
        );
    }
    let command = input
        .get("command")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .ok_or("A command is required")?;
    if command.chars().count() > crate::shell_tool::MAX_COMMAND_CHARS || command.contains('\0') {
        return Err("That command is too long".into());
    }
    let library = env
        .library(input.get("library").and_then(Value::as_str))?
        .clone();
    let cwd = input
        .get("cwd")
        .and_then(Value::as_str)
        .map(|c| c.trim().trim_end_matches('/'))
        .filter(|c| !c.is_empty())
        .unwrap_or(".")
        .to_string();
    let given = input
        .get("name")
        .and_then(Value::as_str)
        .map(|n| short(n, MAX_NAME_CHARS))
        .filter(|n| !n.is_empty());
    let name = given.unwrap_or_else(|| {
        short(
            command.split_whitespace().next().unwrap_or("command"),
            MAX_NAME_CHARS,
        )
    });
    Ok(Request {
        library,
        cwd,
        command: command.to_string(),
        name,
        lifetime: lifetime_of(input),
    })
}

pub struct ProcessStart(pub Procs);
pub struct ProcessRead(pub Procs);
pub struct ProcessList(pub Procs);
pub struct ProcessStop(pub Procs);

impl Tool for ProcessStart {
    fn name(&self) -> &str {
        START_TOOL
    }
    fn description(&self) -> &str {
        "Start a shell command (sh -c) in the background, for a dev server or a long build, and return its id at once. The user approves each command. It keeps running (up to an hour by default) until process_stop, the end of its time limit, or the user closes the chat. Use process_read to see its output. It gets no input. At most 3 per chat."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "command": {"type": "string"},
                "library": {"type": "string"},
                "cwd": {"type": "string", "description": "Folder inside the library to run in; the library's root by default"},
                "name": {"type": "string", "description": "A short label, for example \"dev server\""},
                "timeout_seconds": {"type": "integer", "minimum": 1, "maximum": DEFAULT_LIFETIME_SECS, "description": "Stop it after this long; 3600 at most and by default"}
            },
            "required": ["command"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        chat_of(env)?;
        let r = request(input, env)?;
        let place = if r.cwd == "." {
            r.library.label.clone()
        } else {
            format!("{}/{}", r.library.label, r.cwd)
        };
        Ok(Action {
            kind: ToolKind::Execute,
            summary: format!("Start a command in the background in {place}"),
            details: format!(
                "{}\n\nIt keeps running after you approve this, for up to {} minutes, until it is stopped, you stop the reply, you leave or close this chat or you quit the app. It can listen on a port other computers on your network may reach.",
                r.command,
                r.lifetime.as_secs().div_ceil(60)
            ),
            targets: vec![Target {
                library_id: Some(r.library.id),
                path: r.cwd,
            }],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let r = request(input, ctx.env)?;
        let dir = ctx
            .guard
            .resolve(Some(&r.library.id), &r.cwd)
            .map_err(|e| e.to_string())?;
        if !dir.absolute.is_dir() {
            return Err(format!(
                "There is no folder {} in {}",
                r.cwd, r.library.label
            ));
        }
        Ok(())
    }
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        Some((|| {
            let chat_key = chat_of(ctx.env)?.to_string();
            let r = request(input, ctx.env)?;
            let dir = ctx
                .guard
                .resolve(Some(&r.library.id), &r.cwd)
                .map_err(|e| e.to_string())?;
            if !dir.absolute.is_dir() {
                return Err(format!(
                    "There is no folder {} in {}",
                    r.cwd, r.library.label
                ));
            }
            let procs = self.0.clone();
            let job = StartJob {
                chat_key,
                name: r.name.clone(),
                command: r.command.clone(),
                program: "/bin/sh".into(),
                args: vec!["-c".into(), r.command],
                cwd: dir.absolute,
                path: ctx.env.code.as_ref().and_then(|c| c.command_path.clone()),
                lifetime: r.lifetime,
            };
            let future: AsyncJob = Box::pin(async move {
                let name = job.name.clone();
                let id = procs.start(job).await?;
                Ok(format!(
                    "Started {id} (\"{name}\") in the background. Use process_read with id {id} to see its output, and process_stop to end it."
                ))
            });
            Ok(future)
        })())
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: process_start runs as an async job".into())
    }
}

/// A call that only looks at, or ends, a process the user approved needs no approval of its own.
/// It has no targets, so it touches no file.
fn plain_action(summary: &str) -> Action {
    Action {
        kind: ToolKind::Read,
        summary: summary.into(),
        details: String::new(),
        targets: vec![],
    }
}

impl Tool for ProcessRead {
    fn name(&self) -> &str {
        "process_read"
    }
    fn description(&self) -> &str {
        "Read what a background command wrote since the last read (stdout and stderr together; the last 256 KB is kept), and whether it is still running or how it ended. With wait_seconds (up to 30) it waits for new output when there is none yet."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "id": {"type": "string"},
                "wait_seconds": {"type": "integer", "minimum": 0, "maximum": MAX_WAIT_SECS}
            },
            "required": ["id"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        chat_of(env)?;
        let id = id_of(input)?;
        Ok(plain_action(&format!("Read the output of {id}")))
    }
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        Some((|| {
            let chat_key = chat_of(ctx.env)?.to_string();
            let id = id_of(input)?.to_string();
            let wait = Duration::from_secs(
                input
                    .get("wait_seconds")
                    .and_then(Value::as_u64)
                    .unwrap_or(0)
                    .min(MAX_WAIT_SECS),
            );
            let procs = self.0.clone();
            let future: AsyncJob = Box::pin(async move { procs.read(&chat_key, &id, wait).await });
            Ok(future)
        })())
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: process_read runs as an async job".into())
    }
}

impl Tool for ProcessList {
    fn name(&self) -> &str {
        "process_list"
    }
    fn description(&self) -> &str {
        "List this chat's background commands: id, label, whether each is running, and for how long."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {}})
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, _input: &Value, env: &ToolEnv) -> Result<Action, String> {
        chat_of(env)?;
        Ok(plain_action("List background commands"))
    }
    fn run(&self, _input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let list = self.0.list(chat_of(ctx.env)?);
        if list.is_empty() {
            return Ok("There are no background commands in this chat.".into());
        }
        Ok(list
            .iter()
            .map(|p| {
                format!(
                    "{} \"{}\": {}, {} s. Command: {}",
                    p.id, p.name, p.status, p.seconds, p.command
                )
            })
            .collect::<Vec<_>>()
            .join("\n"))
    }
}

impl Tool for ProcessStop {
    fn name(&self) -> &str {
        "process_stop"
    }
    fn description(&self) -> &str {
        "Stop one of this chat's background commands, and everything it started."
    }
    fn input_schema(&self) -> Value {
        json!({"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]})
    }
    // It only ends something the user approved, so it is not an execute action.
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        chat_of(env)?;
        let id = id_of(input)?;
        Ok(plain_action(&format!("Stop {id}")))
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        self.0.stop(chat_of(ctx.env)?, id_of(input)?)
    }
}

#[cfg(test)]
mod tests {
    //! Every command here runs in a fresh temporary folder.
    use super::*;

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap()
    }

    fn job(chat: &str, command: &str, cwd: &std::path::Path, secs: u64) -> StartJob {
        StartJob {
            chat_key: chat.into(),
            name: "t".into(),
            command: command.into(),
            program: "/bin/sh".into(),
            args: vec!["-c".into(), command.into()],
            cwd: cwd.to_path_buf(),
            path: None,
            lifetime: Duration::from_secs(secs),
        }
    }

    fn dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    async fn wait_until(mut ok: impl FnMut() -> bool) {
        for _ in 0..200 {
            if ok() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("timed out waiting");
    }

    #[test]
    fn a_command_keeps_running_and_its_output_is_read_in_parts() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            let id = procs
                .start(job(
                    "c",
                    "echo one; sleep 0.3; echo two; sleep 30",
                    d.path(),
                    60,
                ))
                .await
                .unwrap();
            // The call returned at once and the command is still running.
            assert!(procs.list("c")[0].running);
            let first = procs.read("c", &id, Duration::from_secs(5)).await.unwrap();
            assert!(
                first.contains("one") && first.contains("running"),
                "{first}"
            );
            let second = procs.read("c", &id, Duration::from_secs(5)).await.unwrap();
            assert!(
                second.contains("two") && !second.contains("one"),
                "{second}"
            );
            // Nothing new: answers after the wait, still running.
            let third = procs
                .read("c", &id, Duration::from_millis(100))
                .await
                .unwrap();
            assert!(third.contains("no new output yet"), "{third}");
            procs.stop("c", &id).unwrap();
        });
    }

    #[test]
    fn it_reports_how_a_command_ended() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            let id = procs
                .start(job("c", "echo hi; exit 3", d.path(), 60))
                .await
                .unwrap();
            wait_until(|| !procs.list("c")[0].running).await;
            let text = procs.read("c", &id, Duration::ZERO).await.unwrap();
            assert!(
                text.contains("hi") && text.contains("exited with code 3"),
                "{text}"
            );
        });
    }

    #[test]
    fn stopping_kills_the_whole_group_and_says_stopped() {
        let d = dir();
        let marker = d.path().join("alive");
        let procs = Procs::default();
        rt().block_on(async {
            // A child that would write a file after a second if it survived.
            let cmd = format!("(sleep 1; touch {}) & sleep 30", marker.display());
            let id = procs.start(job("c", &cmd, d.path(), 60)).await.unwrap();
            tokio::time::sleep(Duration::from_millis(100)).await;
            procs.stop("c", &id).unwrap();
            wait_until(|| !procs.list("c")[0].running).await;
            assert_eq!(procs.list("c")[0].status, "stopped");
            tokio::time::sleep(Duration::from_millis(1500)).await;
            assert!(!marker.exists(), "a child outlived the stop");
        });
    }

    #[test]
    fn it_stops_itself_at_the_time_limit() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            procs
                .start(job("c", "sleep 30", d.path(), 1))
                .await
                .unwrap();
            wait_until(|| !procs.list("c")[0].running).await;
            assert_eq!(procs.list("c")[0].status, "stopped at the time limit");
        });
    }

    #[test]
    fn a_chat_cannot_reach_another_chats_process() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            let id = procs
                .start(job("a", "sleep 30", d.path(), 60))
                .await
                .unwrap();
            assert!(procs.read("b", &id, Duration::ZERO).await.is_err());
            assert!(procs.stop("b", &id).is_err());
            assert!(procs.list("b").is_empty());
            procs.end_chat("a");
        });
    }

    #[test]
    fn the_limits_hold_per_chat_and_overall() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            for _ in 0..MAX_PER_CHAT {
                procs
                    .start(job("a", "sleep 30", d.path(), 60))
                    .await
                    .unwrap();
            }
            let err = procs
                .start(job("a", "sleep 30", d.path(), 60))
                .await
                .unwrap_err();
            assert!(err.contains("This chat already has"), "{err}");
            procs
                .start(job("b", "sleep 30", d.path(), 60))
                .await
                .unwrap();
            procs
                .start(job("b", "sleep 30", d.path(), 60))
                .await
                .unwrap();
            let err = procs
                .start(job("c", "sleep 30", d.path(), 60))
                .await
                .unwrap_err();
            assert!(err.contains("already running"), "{err}");
            procs.kill_all();
            procs.end_chat("a");
            procs.end_chat("b");
        });
    }

    #[test]
    fn closing_a_chat_ends_its_processes_and_forgets_them() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            procs
                .start(job("a", "sleep 30", d.path(), 60))
                .await
                .unwrap();
            procs
                .start(job("a", "echo done", d.path(), 60))
                .await
                .unwrap();
            wait_until(|| procs.list("a").iter().any(|p| !p.running)).await;
            procs.end_chat("a");
            // The finished one is forgotten at once; the killed one is dropped when it is reaped.
            wait_until(|| procs.list("a").is_empty()).await;
        });
    }

    #[test]
    fn a_renamed_chat_keeps_its_processes_under_the_new_key() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            let id = procs
                .start(job("old", "echo hi; sleep 30", d.path(), 60))
                .await
                .unwrap();
            procs.rekey("old", "new");
            assert!(procs.list("old").is_empty());
            assert!(procs.list("new")[0].running);
            // Only the new key can reach it now, and closing the old key leaves it running.
            assert!(procs.read("old", &id, Duration::ZERO).await.is_err());
            procs.end_chat("old");
            assert!(procs.list("new")[0].running);
            let text = procs
                .read("new", &id, Duration::from_secs(5))
                .await
                .unwrap();
            assert!(text.contains("hi"), "{text}");
            procs.end_chat("new");
        });
    }

    #[test]
    fn only_the_last_output_is_kept_and_the_gap_is_reported() {
        let d = dir();
        let procs = Procs::default();
        rt().block_on(async {
            let cmd = format!(
                "head -c {} /dev/zero | tr '\\0' x; sleep 30",
                KEEP_BYTES * 2
            );
            let id = procs.start(job("c", &cmd, d.path(), 60)).await.unwrap();
            wait_until(|| procs.0.table.lock().unwrap().entries[0].total >= KEEP_BYTES * 2).await;
            let text = procs.read("c", &id, Duration::ZERO).await.unwrap();
            assert!(
                text.contains("bytes of earlier output were dropped"),
                "{}",
                &text[..120.min(text.len())]
            );
            assert!(text.len() <= KEEP_BYTES + 200);
            procs.stop("c", &id).unwrap();
        });
    }

    #[test]
    fn it_gets_no_input_and_no_secrets_from_the_environment() {
        let d = dir();
        let procs = Procs::default();
        std::env::set_var("INTERFACER_TEST_SECRET", "hunter2");
        rt().block_on(async {
            let id = procs
                .start(job(
                    "c",
                    "echo \"[$INTERFACER_TEST_SECRET]\"; cat; echo end",
                    d.path(),
                    60,
                ))
                .await
                .unwrap();
            wait_until(|| !procs.list("c")[0].running).await;
            let text = procs.read("c", &id, Duration::ZERO).await.unwrap();
            assert!(text.contains("[]") && text.contains("end"), "{text}");
            assert!(!text.contains("hunter2"));
        });
    }

    #[test]
    fn a_missing_program_is_an_error_and_leaves_nothing_behind() {
        let d = dir();
        let procs = Procs::default();
        let mut j = job("c", "x", d.path(), 60);
        j.program = "/no/such/program".into();
        rt().block_on(async {
            assert!(procs.start(j).await.is_err());
        });
        assert!(procs.list("c").is_empty());
    }

    #[test]
    fn a_split_character_waits_for_its_other_half() {
        let procs = Procs::default();
        {
            let mut t = procs.0.table.lock().unwrap();
            t.entries.push(Entry {
                id: "p1".into(),
                chat_key: "c".into(),
                name: "t".into(),
                command: "x".into(),
                started: Instant::now(),
                ended: None,
                state: State::Running,
                buf: Vec::new(),
                total: 0,
                read_pos: 0,
                pid: None,
                stopping: false,
                forget: false,
                stop: Arc::new(Notify::new()),
            });
        }
        let euro = "€".as_bytes(); // three bytes
        procs.append("p1", &[b'a', euro[0], euro[1]]);
        let first = procs.take_output("c", "p1", true).unwrap().unwrap();
        assert!(first.ends_with('a'), "{first}");
        procs.append("p1", &[euro[2]]);
        let second = procs.take_output("c", "p1", true).unwrap().unwrap();
        assert!(second.ends_with('€'), "{second}");
    }
}

#[cfg(test)]
mod gate_tests {
    //! The four tools through the permission gate, in a fresh temporary library.
    use super::*;
    use crate::gate::{Answer, CallRequest, Gate, LibraryRef, Outcome, OutcomeStatus};
    use crate::pathguard::PathGuard;
    use std::sync::Mutex as StdMutex;

    struct Fx {
        _tmp: tempfile::TempDir,
        guard: StdMutex<PathGuard>,
        gate: Arc<Gate>,
        procs: Procs,
        rt: tokio::runtime::Runtime,
    }

    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(tmp.path()).unwrap().join("lib");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("l", &root).unwrap();
        let procs = Procs::default();
        let mut gate = Gate::default();
        gate.register(Box::new(ProcessStart(procs.clone())));
        gate.register(Box::new(ProcessRead(procs.clone())));
        gate.register(Box::new(ProcessList(procs.clone())));
        gate.register(Box::new(ProcessStop(procs.clone())));
        Fx {
            _tmp: tmp,
            guard: StdMutex::new(guard),
            gate: Arc::new(gate),
            procs,
            rt: tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .unwrap(),
        }
    }

    fn env(chat: &str, shell: bool) -> ToolEnv {
        ToolEnv {
            libraries: vec![LibraryRef {
                id: "l".into(),
                label: "Lib".into(),
            }],
            shell_enabled: shell,
            background_enabled: true,
            chat_key: chat.into(),
            ..Default::default()
        }
    }

    fn req(mode: &str, chat: &str, name: &str, input: Value) -> CallRequest {
        CallRequest {
            invocation_id: format!("i-{name}"),
            chat_key: chat.into(),
            mode: mode.into(),
            name: name.into(),
            input,
        }
    }

    /// Run a call in Manual; allows it when asked and reports whether it asked.
    fn call(f: &Fx, e: &ToolEnv, mode: &str, name: &str, input: Value) -> (Outcome, bool) {
        let gate = f.gate.clone();
        let id = format!("i-{name}");
        let mut asked = false;
        let out = f.rt.block_on(async {
            let call = f
                .gate
                .call(&f.guard, e, req(mode, &e.chat_key, name, input), |_| {
                    asked = true
                });
            let allow = async {
                for _ in 0..50 {
                    if gate.answer(&id, Answer::Allow).is_ok() {
                        break;
                    }
                    tokio::task::yield_now().await;
                }
            };
            tokio::join!(call, allow).0
        });
        (out, asked)
    }

    #[test]
    fn start_asks_but_reading_listing_and_stopping_do_not() {
        let f = fx();
        let e = env("c", true);
        let (out, asked) = call(
            &f,
            &e,
            "manual",
            "process_start",
            json!({"command": "echo up; sleep 30", "name": "server", "cwd": "sub"}),
        );
        assert!(asked, "a background command started without asking");
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        let started = out.result.unwrap();
        assert!(
            started.contains("p1") && started.contains("server"),
            "{started}"
        );
        // The call returned and the command is still running.
        assert!(f.procs.list("c")[0].running);

        let (out, asked) = call(
            &f,
            &e,
            "manual",
            "process_read",
            json!({"id": "p1", "wait_seconds": 5}),
        );
        assert!(!asked, "reading asked");
        assert!(out.result.unwrap().contains("up"));
        let (out, asked) = call(&f, &e, "manual", "process_list", json!({}));
        assert!(!asked, "listing asked");
        assert!(out.result.unwrap().contains("server"));
        let (out, asked) = call(&f, &e, "manual", "process_stop", json!({"id": "p1"}));
        assert!(!asked, "stopping asked");
        assert!(out.result.unwrap().contains("Stopped p1"));
        // Wait for the watcher to finish its own kill of the group, so no straggler is left
        // when the test's runtime goes away.
        f.rt.block_on(async {
            for _ in 0..200 {
                if !f.procs.list("c")[0].running {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            panic!("it did not end");
        });
    }

    #[test]
    fn plan_and_unattended_runs_cannot_start_one() {
        let f = fx();
        let e = env("c", true);
        for mode in ["plan", "unattended:accept-edits", "unattended:plan"] {
            let out = f.rt.block_on(f.gate.call(
                &f.guard,
                &e,
                req(mode, "c", "process_start", json!({"command": "sleep 30"})),
                |_| panic!("asked in {mode}"),
            ));
            assert_eq!(out.status, OutcomeStatus::Denied, "{mode}: {out:?}");
        }
        assert!(f.procs.list("c").is_empty());
    }

    #[test]
    fn it_needs_the_shell_switch_and_a_chat() {
        let f = fx();
        for (e, want) in [
            (env("c", false), "turned off"),
            (env("", true), "need a chat"),
        ] {
            let out = f.rt.block_on(f.gate.call(
                &f.guard,
                &e,
                req(
                    "bypass",
                    &e.chat_key,
                    "process_start",
                    json!({"command": "echo x"}),
                ),
                |_| panic!("asked"),
            ));
            assert_eq!(out.status, OutcomeStatus::Error, "{out:?}");
            assert!(out.result.unwrap().contains(want));
        }
    }

    #[test]
    fn it_needs_the_experimental_switch_even_with_the_shell_on() {
        let f = fx();
        let mut e = env("c", true);
        e.background_enabled = false;
        let out = f.rt.block_on(f.gate.call(
            &f.guard,
            &e,
            req("bypass", "c", "process_start", json!({"command": "echo x"})),
            |_| panic!("asked"),
        ));
        assert_eq!(out.status, OutcomeStatus::Error, "{out:?}");
        assert!(out.result.unwrap().contains("Experimental"));
        assert!(f.procs.list("c").is_empty());
    }

    #[test]
    fn another_chat_cannot_read_or_stop_it() {
        let f = fx();
        let mine = env("mine", true);
        call(
            &f,
            &mine,
            "manual",
            "process_start",
            json!({"command": "sleep 30"}),
        );
        let theirs = env("theirs", true);
        let (out, _) = call(&f, &theirs, "manual", "process_read", json!({"id": "p1"}));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(out.result.unwrap().contains("no background command"));
        let (out, _) = call(&f, &theirs, "manual", "process_stop", json!({"id": "p1"}));
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(f.procs.list("mine")[0].running);
        f.procs.end_chat("mine");
    }

    #[test]
    fn folders_outside_the_rules_are_blocked_before_anything_starts() {
        let f = fx();
        let e = env("c", true);
        f.gate.confirm_bypass("c");
        for cwd in ["..", "/tmp", "../../etc"] {
            let out = f.rt.block_on(f.gate.call(
                &f.guard,
                &e,
                req(
                    "bypass",
                    "c",
                    "process_start",
                    json!({"command": "sleep 30", "cwd": cwd}),
                ),
                |_| panic!("asked"),
            ));
            assert_eq!(out.status, OutcomeStatus::Blocked, "{cwd}: {out:?}");
        }
        let missing = f.rt.block_on(f.gate.call(
            &f.guard,
            &e,
            req(
                "bypass",
                "c",
                "process_start",
                json!({"command": "true", "cwd": "nope"}),
            ),
            |_| {},
        ));
        assert_eq!(missing.status, OutcomeStatus::Error);
        assert!(f.procs.list("c").is_empty());
    }

    #[test]
    fn allow_for_this_chat_covers_that_command_and_no_other() {
        let f = fx();
        let e = env("c", true);
        let gate = f.gate.clone();
        let run = |command: &str, for_chat: bool| -> (OutcomeStatus, bool) {
            let mut asked = false;
            let out = f.rt.block_on(async {
                let call = f.gate.call(
                    &f.guard,
                    &e,
                    req("manual", "c", "process_start", json!({"command": command})),
                    |_| asked = true,
                );
                let reply = async {
                    for _ in 0..50 {
                        let answer = if for_chat {
                            Answer::AllowForChat
                        } else {
                            Answer::Allow
                        };
                        if gate.answer("i-process_start", answer).is_ok() {
                            break;
                        }
                        tokio::task::yield_now().await;
                    }
                };
                tokio::join!(call, reply).0
            });
            (out.status, asked)
        };
        assert_eq!(run("sleep 31", true), (OutcomeStatus::Ok, true));
        // The same command in the same folder no longer asks; another command does.
        f.procs.end_chat("c");
        let mut asked_again = false;
        let out = f.rt.block_on(f.gate.call(
            &f.guard,
            &e,
            req(
                "manual",
                "c",
                "process_start",
                json!({"command": "sleep 31"}),
            ),
            |_| asked_again = true,
        ));
        assert_eq!(out.status, OutcomeStatus::Ok);
        assert!(!asked_again, "the allowed command asked again");
        assert_eq!(run("sleep 32", false), (OutcomeStatus::Ok, true));
        f.procs.end_chat("c");
    }

    #[test]
    fn the_time_limit_is_never_more_than_an_hour() {
        assert_eq!(
            lifetime_of(&json!({"timeout_seconds": 999_999})).as_secs(),
            3600
        );
        assert_eq!(lifetime_of(&json!({})).as_secs(), 3600);
        assert_eq!(lifetime_of(&json!({"timeout_seconds": 30})).as_secs(), 30);
    }
}
