//! MCP client (build plan task 6.1, docs/decisions.md D15). The app starts the MCP servers the
//! user added, lists their tools, and offers each tool to the model through the permission gate
//! as an **execute** tool (it asks every time outside a confirmed Bypass).
//!
//! - Servers change only through checked commands (`add`, `update`, `remove`), never through a
//!   plain settings save. Their environment values are secrets and live in the secret store;
//!   settings.json keeps only the variable names.
//! - A server gets a clean environment (`PATH`, `HOME`, `LANG`, `USER`) plus the variables the
//!   user set, starts in their home folder, and is killed when the app disconnects it.
//! - Tool names are `mcp__<server>__<tool>`, cut to what providers accept.

use rmcp::model::{CallToolRequestParams, ContentBlock};
use rmcp::service::RunningService;
use rmcp::transport::TokioChildProcess;
use rmcp::{RoleClient, ServiceExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;

use crate::gate::{Action, AsyncJob, Tool, ToolContext, ToolEnv, ToolKind, ToolSource};
use crate::settings::{McpServerConfig, Settings};

pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
pub const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_TOOL_NAME: usize = 64;
const MAX_RESULT_BYTES: usize = 256 * 1024;
const KEPT_ENV: [&str; 4] = ["PATH", "HOME", "LANG", "USER"];

/// The secret-store name holding a server's environment values (a JSON object).
pub fn env_key(server_id: &str) -> String {
    format!("mcp.{server_id}")
}

pub fn new_server_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("m-{:x}{:04x}", nanos, std::process::id() & 0xffff)
}

/// What the settings screen sends for a new or edited server.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInput {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// Name → value. `None` when editing means "keep the stored values".
    #[serde(default)]
    pub env: Option<BTreeMap<String, String>>,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

fn valid_env_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() <= 100
        && n.chars()
            .next()
            .is_some_and(|c| c.is_ascii_uppercase() || c == '_')
        && n.chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// Check a server's input; returns the config to store (without env values).
pub fn build_config(
    id: &str,
    input: &ServerInput,
    env_names: Vec<String>,
) -> Result<McpServerConfig, String> {
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("A server name must be 1 to 60 characters".into());
    }
    let command = input.command.trim();
    if command.is_empty() || command.len() > 1000 || command.contains('\0') {
        return Err("Give the command that starts the server, for example npx".into());
    }
    if input.args.len() > 100
        || input
            .args
            .iter()
            .any(|a| a.len() > 4000 || a.contains('\0'))
    {
        return Err("Too many or too long arguments".into());
    }
    for n in &env_names {
        if !valid_env_name(n) {
            return Err(format!(
                "\"{n}\" isn't a valid environment variable name (use A-Z, 0-9 and _)"
            ));
        }
    }
    Ok(McpServerConfig {
        id: id.to_string(),
        name: name.to_string(),
        command: command.to_string(),
        args: input.args.clone(),
        env_names,
        enabled: input.enabled,
    })
}

/// `mcp__<server>__<tool>`: letters, digits, `_` and `-` only, at most 64 characters.
pub fn qualified_name(server: &str, tool: &str) -> String {
    fn slug(s: &str) -> String {
        let out: String = s
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        out.trim_matches('_').to_string()
    }
    let mut name = format!("mcp__{}__{}", slug(server), slug(tool));
    name.truncate(MAX_TOOL_NAME);
    name
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ServerState {
    Disabled,
    Connecting,
    Connected,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    pub id: String,
    pub name: String,
    pub state: ServerState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// The tool names the model sees (`mcp__…`).
    pub tools: Vec<String>,
}

struct Connection {
    service: Arc<RunningService<RoleClient, ()>>,
    /// The server's process (and process group, since it runs in its own).
    pid: Option<u32>,
}

/// Kill a server's whole process group (`npx` servers run node as a child).
fn kill_group(pid: u32) {
    if let Ok(pid) = i32::try_from(pid) {
        // SAFETY: kill(2) on our own child's process group; no memory-safety preconditions.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
}

/// The running MCP servers and their tools.
#[derive(Default)]
pub struct McpManager {
    connections: Mutex<HashMap<String, Connection>>,
    status: Mutex<BTreeMap<String, ServerStatus>>,
    tools: Mutex<BTreeMap<String, Arc<dyn Tool>>>,
    me: Mutex<Weak<McpManager>>,
}

impl McpManager {
    pub fn new() -> Arc<Self> {
        let m = Arc::new(Self::default());
        if let Ok(mut me) = m.me.lock() {
            *me = Arc::downgrade(&m);
        }
        m
    }

    pub fn status(&self) -> Vec<ServerStatus> {
        self.status
            .lock()
            .map(|s| s.values().cloned().collect())
            .unwrap_or_default()
    }

    fn set_status(
        &self,
        cfg: &McpServerConfig,
        state: ServerState,
        error: Option<String>,
        tools: Vec<String>,
    ) {
        if let Ok(mut s) = self.status.lock() {
            s.insert(
                cfg.id.clone(),
                ServerStatus {
                    id: cfg.id.clone(),
                    name: cfg.name.clone(),
                    state,
                    error,
                    tools,
                },
            );
        }
    }

    /// Stop a server and forget its tools.
    pub fn disconnect(&self, id: &str) {
        let conn = self.connections.lock().ok().and_then(|mut c| c.remove(id));
        if let Ok(mut tools) = self.tools.lock() {
            tools.retain(|_, t| t.server_id() != Some(id));
        }
        if let Some(conn) = conn {
            // Cancelling closes the session (servers exit when stdin closes); a moment later the
            // process group is killed in case it didn't, without needing a running runtime.
            if let Ok(service) = Arc::try_unwrap(conn.service) {
                if let Ok(rt) = tokio::runtime::Handle::try_current() {
                    rt.spawn(async move {
                        let _ = service.cancel().await;
                    });
                }
            }
            if let Some(pid) = conn.pid {
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(500));
                    kill_group(pid);
                });
            }
        }
    }

    /// Stop every server now (the app is quitting).
    pub fn shutdown_all(&self) {
        let conns: Vec<Connection> = self
            .connections
            .lock()
            .map(|mut c| c.drain().map(|(_, v)| v).collect())
            .unwrap_or_default();
        for c in conns {
            if let Some(pid) = c.pid {
                kill_group(pid);
            }
        }
        if let Ok(mut tools) = self.tools.lock() {
            tools.clear();
        }
    }

    pub fn forget(&self, id: &str) {
        self.disconnect(id);
        if let Ok(mut s) = self.status.lock() {
            s.remove(id);
        }
    }

    /// Start (or restart) a server and load its tools. Never fails: problems end up in its status.
    pub async fn connect(&self, cfg: &McpServerConfig, env: &BTreeMap<String, String>) {
        self.disconnect(&cfg.id);
        if !cfg.enabled {
            self.set_status(cfg, ServerState::Disabled, None, vec![]);
            return;
        }
        self.set_status(cfg, ServerState::Connecting, None, vec![]);
        match tokio::time::timeout(CONNECT_TIMEOUT, self.start(cfg, env)).await {
            Ok(Ok(names)) => self.set_status(cfg, ServerState::Connected, None, names),
            Ok(Err(e)) => self.set_status(cfg, ServerState::Failed, Some(e), vec![]),
            Err(_) => {
                self.disconnect(&cfg.id);
                self.set_status(
                    cfg,
                    ServerState::Failed,
                    Some("It didn't answer within 30 s".into()),
                    vec![],
                );
            }
        }
    }

    async fn start(
        &self,
        cfg: &McpServerConfig,
        env: &BTreeMap<String, String>,
    ) -> Result<Vec<String>, String> {
        let mut cmd = tokio::process::Command::new(&cfg.command);
        cmd.args(&cfg.args).env_clear().process_group(0);
        for key in KEPT_ENV {
            if let Ok(v) = std::env::var(key) {
                cmd.env(key, v);
            }
        }
        for (k, v) in env {
            if cfg.env_names.contains(k) {
                cmd.env(k, v);
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            cmd.current_dir(home);
        }
        let (transport, _stderr) = TokioChildProcess::builder(cmd)
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Couldn't start {}: {e}", cfg.command))?;
        let pid = transport.id();
        let service = match ().serve(transport).await {
            Ok(s) => s,
            Err(e) => {
                if let Some(pid) = pid {
                    kill_group(pid);
                }
                return Err(format!("It started but didn't speak MCP: {e}"));
            }
        };
        let listed = service
            .list_all_tools()
            .await
            .map_err(|e| format!("Couldn't list its tools: {e}"))?;
        let service = Arc::new(service);
        let me = self.me.lock().map(|m| m.clone()).unwrap_or_default();
        let mut names = Vec::new();
        if let Ok(mut tools) = self.tools.lock() {
            for t in listed {
                let name = qualified_name(&cfg.name, &t.name);
                if tools.contains_key(&name) {
                    continue; // two servers with the same name and tool: the first one wins
                }
                names.push(name.clone());
                tools.insert(
                    name.clone(),
                    Arc::new(McpTool {
                        name,
                        server_id: cfg.id.clone(),
                        server_name: cfg.name.clone(),
                        tool_name: t.name.to_string(),
                        description: t.description.map(|d| d.to_string()).unwrap_or_default(),
                        schema: Value::Object((*t.input_schema).clone()),
                        manager: me.clone(),
                    }),
                );
            }
        }
        if let Ok(mut c) = self.connections.lock() {
            c.insert(cfg.id.clone(), Connection { service, pid });
        }
        Ok(names)
    }

    async fn call(&self, server_id: &str, tool: &str, input: &Value) -> Result<String, String> {
        let service = self
            .connections
            .lock()
            .ok()
            .and_then(|c| c.get(server_id).map(|c| c.service.clone()))
            .ok_or("That MCP server isn't connected")?;
        let arguments = match input {
            Value::Object(o) => Some(o.clone()),
            Value::Null => None,
            _ => return Err("MCP tool input must be an object".into()),
        };
        let mut params: CallToolRequestParams =
            serde_json::from_value(json!({ "name": tool })).map_err(|e| e.to_string())?;
        params.arguments = arguments;
        let result = tokio::time::timeout(CALL_TIMEOUT, service.call_tool(params))
            .await
            .map_err(|_| "The MCP server didn't answer within 120 s".to_string())?
            .map_err(|e| format!("The MCP server failed: {e}"))?;
        let mut text = String::new();
        for block in &result.content {
            if !text.is_empty() {
                text.push('\n');
            }
            match block {
                ContentBlock::Text(t) => text.push_str(&t.text),
                ContentBlock::Image(_) => text.push_str("[image]"),
                ContentBlock::Audio(_) => text.push_str("[audio]"),
                // Resources and anything newer: their JSON, so nothing is lost.
                _ => text.push_str(&serde_json::to_string(block).unwrap_or_default()),
            }
        }
        if text.len() > MAX_RESULT_BYTES {
            let mut cut = MAX_RESULT_BYTES;
            while !text.is_char_boundary(cut) {
                cut -= 1;
            }
            text.truncate(cut);
        }
        if result.is_error == Some(true) {
            Err(text)
        } else {
            Ok(text)
        }
    }

    /// Connect every server in settings (at startup).
    pub async fn connect_all(
        &self,
        settings: &Settings,
        env_for: impl Fn(&str) -> BTreeMap<String, String>,
    ) {
        for cfg in &settings.mcp_servers {
            self.connect(cfg, &env_for(&cfg.id)).await;
        }
    }
}

impl ToolSource for McpManager {
    fn tool(&self, name: &str) -> Option<Arc<dyn Tool>> {
        self.tools.lock().ok()?.get(name).cloned()
    }
    fn tools(&self) -> Vec<Arc<dyn Tool>> {
        self.tools
            .lock()
            .map(|t| t.values().cloned().collect())
            .unwrap_or_default()
    }
}

/// One tool of one server, as the gate sees it.
pub struct McpTool {
    name: String,
    server_id: String,
    server_name: String,
    tool_name: String,
    description: String,
    schema: Value,
    manager: Weak<McpManager>,
}

impl Tool for McpTool {
    fn name(&self) -> &str {
        &self.name
    }
    fn description(&self) -> &str {
        &self.description
    }
    fn input_schema(&self) -> Value {
        self.schema.clone()
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Execute
    }
    fn server_id(&self) -> Option<&str> {
        Some(&self.server_id)
    }
    fn plan(&self, input: &Value, _env: &ToolEnv) -> Result<Action, String> {
        Ok(Action {
            kind: ToolKind::Execute,
            summary: format!(
                "Use {} from the MCP server {}",
                self.tool_name, self.server_name
            ),
            details: serde_json::to_string_pretty(input).unwrap_or_default(),
            targets: vec![],
        })
    }
    fn prepare_async(&self, input: &Value, _ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let manager = self.manager.upgrade()?;
        let (server, tool, input) = (
            self.server_id.clone(),
            self.tool_name.clone(),
            input.clone(),
        );
        Some(Ok(Box::pin(async move {
            manager.call(&server, &tool, &input).await
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: MCP tools run asynchronously".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::{CallRequest, Gate, Outcome, OutcomeStatus};
    use crate::pathguard::PathGuard;
    use std::sync::Mutex as StdMutex;

    /// The fake server from `examples/`, which cargo builds for tests.
    fn fake_server() -> String {
        let exe = std::env::current_exe().unwrap();
        let dir = exe.parent().unwrap().parent().unwrap();
        let path = dir.join("examples").join("fake_mcp_server");
        // A full `cargo test` builds it; a filtered one (`cargo test mcp`) doesn't.
        assert!(
            path.exists(),
            "missing {}: run `cargo build --examples` (or the full `cargo test`) first",
            path.display()
        );
        path.to_string_lossy().into_owned()
    }

    fn cfg(name: &str, command: &str, env_names: &[&str]) -> McpServerConfig {
        McpServerConfig {
            id: format!("m-{name}"),
            name: name.into(),
            command: command.into(),
            args: vec![],
            env_names: env_names.iter().map(|s| s.to_string()).collect(),
            enabled: true,
        }
    }

    fn rt() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .unwrap()
    }

    impl Drop for Fx {
        fn drop(&mut self) {
            self.manager.shutdown_all();
        }
    }

    struct Fx {
        manager: Arc<McpManager>,
        gate: Arc<Gate>,
        guard: StdMutex<PathGuard>,
        env: ToolEnv,
    }

    fn fx() -> Fx {
        let manager = McpManager::new();
        let mut gate = Gate::default();
        gate.set_dynamic(manager.clone());
        Fx {
            manager,
            gate: Arc::new(gate),
            guard: StdMutex::new(PathGuard::new(vec![])),
            env: ToolEnv::default(),
        }
    }

    async fn call(f: &Fx, mode: &str, name: &str, input: Value, asked: &mut bool) -> Outcome {
        let req = CallRequest {
            invocation_id: "x1".into(),
            chat_key: "c".into(),
            mode: mode.into(),
            name: name.into(),
            input,
        };
        f.gate.call(&f.guard, &f.env, req, |_| *asked = true).await
    }

    #[test]
    fn connects_lists_and_calls_tools_through_the_gate() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(&cfg("Fake Server", &fake_server(), &[]), &BTreeMap::new())
                .await;
            let status = f.manager.status();
            assert_eq!(status[0].state, ServerState::Connected, "{status:?}");
            assert!(status[0]
                .tools
                .contains(&"mcp__Fake_Server__echo".to_string()));
            let listed: Vec<_> = f
                .gate
                .list()
                .into_iter()
                .map(|t| (t.name, t.kind))
                .collect();
            assert!(listed.contains(&("mcp__Fake_Server__echo".into(), ToolKind::Execute)));

            // Manual asks; the call waits for the answer.
            let gate = f.gate.clone();
            let mut asked = false;
            let call_fut = call(
                &f,
                "manual",
                "mcp__Fake_Server__echo",
                json!({"text": "hello"}),
                &mut asked,
            );
            let allow = async {
                for _ in 0..200 {
                    if gate.answer("x1", crate::gate::Answer::Allow).is_ok() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            };
            let (out, _) = tokio::join!(call_fut, allow);
            assert!(asked, "an MCP tool ran without asking in Manual");
            assert_eq!(
                out,
                Outcome {
                    status: OutcomeStatus::Ok,
                    result: Some("hello".into()),
                    reason: None
                }
            );

            // Plan refuses MCP tools without asking.
            let mut asked = false;
            let out = call(
                &f,
                "plan",
                "mcp__Fake_Server__echo",
                json!({"text": "x"}),
                &mut asked,
            )
            .await;
            assert_eq!((out.status, asked), (OutcomeStatus::Denied, false));
        });
    }

    #[test]
    fn tool_errors_crashes_and_cancel() {
        let f = fx();
        f.gate.confirm_bypass("c");
        rt().block_on(async {
            f.manager
                .connect(&cfg("fake", &fake_server(), &[]), &BTreeMap::new())
                .await;
            let mut asked = false;
            let out = call(&f, "bypass", "mcp__fake__fail", json!({}), &mut asked).await;
            assert_eq!(out.status, OutcomeStatus::Error);
            assert_eq!(out.result.as_deref(), Some("it broke"));

            // Cancel a call the server never answers.
            let gate = f.gate.clone();
            let started = std::time::Instant::now();
            let slow = call(&f, "bypass", "mcp__fake__slow", json!({}), &mut asked);
            let cancel = async {
                tokio::time::sleep(Duration::from_millis(300)).await;
                gate.cancel("x1");
            };
            let (out, _) = tokio::join!(slow, cancel);
            assert_eq!(out.status, OutcomeStatus::Cancelled);
            assert!(started.elapsed() < Duration::from_secs(10));

            // A server that dies mid-call gives an error, not a hang.
            f.manager
                .connect(&cfg("fake", &fake_server(), &[]), &BTreeMap::new())
                .await;
            let out = tokio::time::timeout(
                Duration::from_secs(20),
                call(&f, "bypass", "mcp__fake__crash", json!({}), &mut asked),
            )
            .await
            .expect("a crashed server hung the call");
            assert_eq!(out.status, OutcomeStatus::Error, "{out:?}");
        });
    }

    #[test]
    fn servers_get_only_the_variables_set_for_them() {
        let f = fx();
        std::env::set_var("LOCAL_CHAT_PARENT_SECRET", "leaked");
        f.gate.confirm_bypass("c");
        rt().block_on(async {
            let mut env = BTreeMap::new();
            env.insert("FAKE_TOKEN".to_string(), "abc123".to_string());
            env.insert("NOT_DECLARED".to_string(), "x".to_string());
            f.manager
                .connect(&cfg("fake", &fake_server(), &["FAKE_TOKEN"]), &env)
                .await;
            let mut asked = false;
            let out = call(&f, "bypass", "mcp__fake__env", json!({}), &mut asked).await;
            assert_eq!(
                out.result.as_deref(),
                Some("FAKE_TOKEN=abc123 PARENT_SECRET=(unset)")
            );
        });
    }

    #[test]
    fn a_bad_command_or_disabled_server_shows_in_status_and_offers_no_tools() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(
                    &cfg("nope", "/definitely/not/a/program", &[]),
                    &BTreeMap::new(),
                )
                .await;
            let s = &f.manager.status()[0];
            assert_eq!(s.state, ServerState::Failed);
            assert!(s.error.as_deref().unwrap().contains("Couldn't start"));
            let mut off = cfg("off", &fake_server(), &[]);
            off.enabled = false;
            f.manager.connect(&off, &BTreeMap::new()).await;
            assert!(f
                .manager
                .status()
                .iter()
                .any(|s| s.name == "off" && s.state == ServerState::Disabled));
            assert!(f.gate.list().is_empty());
        });
    }

    #[test]
    fn disconnecting_removes_its_tools() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(&cfg("fake", &fake_server(), &[]), &BTreeMap::new())
                .await;
            assert!(!f.gate.list().is_empty());
            f.manager.forget("m-fake");
            assert!(f.gate.list().is_empty());
            assert!(f.manager.status().is_empty());
            let mut asked = false;
            let out = call(&f, "manual", "mcp__fake__echo", json!({}), &mut asked).await;
            assert_eq!(out.status, OutcomeStatus::Error);
            assert!(!asked);
        });
    }

    fn running(pid: u32) -> bool {
        // Gone, or a zombie waiting to be reaped, counts as stopped.
        let out = std::process::Command::new("ps")
            .args(["-o", "stat=", "-p", &pid.to_string()])
            .output()
            .unwrap();
        let stat = String::from_utf8_lossy(&out.stdout).trim().to_string();
        !stat.is_empty() && !stat.contains('Z')
    }

    fn pid_of(f: &Fx, id: &str) -> u32 {
        f.manager
            .connections
            .lock()
            .unwrap()
            .get(id)
            .and_then(|c| c.pid)
            .unwrap()
    }

    #[test]
    fn stopping_a_server_ends_its_process() {
        let f = fx();
        let rt = rt();
        rt.block_on(async {
            f.manager
                .connect(&cfg("fake", &fake_server(), &[]), &BTreeMap::new())
                .await;
            let pid = pid_of(&f, "m-fake");
            assert!(running(pid));
            f.manager.forget("m-fake");
            tokio::time::sleep(Duration::from_secs(2)).await;
            assert!(!running(pid), "a removed server kept running");
        });
    }

    #[test]
    fn shutting_down_kills_every_server() {
        let f = fx();
        let rt = rt();
        rt.block_on(async {
            f.manager
                .connect(&cfg("fake", &fake_server(), &[]), &BTreeMap::new())
                .await;
            let pid = pid_of(&f, "m-fake");
            assert!(running(pid));
            f.manager.shutdown_all();
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert!(!running(pid), "a server outlived the app");
        });
    }

    #[test]
    fn checks_server_input_and_names_tools() {
        let input = |name: &str, command: &str| ServerInput {
            name: name.into(),
            command: command.into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-github".into()],
            env: None,
            enabled: true,
        };
        let ok = build_config(
            "m-1",
            &input(" GitHub ", "npx"),
            vec!["GITHUB_TOKEN".into()],
        )
        .unwrap();
        assert_eq!((ok.name.as_str(), ok.command.as_str()), ("GitHub", "npx"));
        assert!(build_config("m-1", &input("", "npx"), vec![]).is_err());
        assert!(build_config("m-1", &input("x", " "), vec![]).is_err());
        assert!(build_config("m-1", &input("x", "npx"), vec!["lower".into()]).is_err());
        assert!(build_config("m-1", &input("x", "npx"), vec!["A-B".into()]).is_err());
        assert_eq!(
            qualified_name("My GitHub!", "search.repos"),
            "mcp__My_GitHub__search_repos"
        );
        assert_eq!(qualified_name(&"s".repeat(50), &"t".repeat(50)).len(), 64);
        assert!(crate::secrets::validate_name(&env_key(&new_server_id())).is_ok());
    }
}
