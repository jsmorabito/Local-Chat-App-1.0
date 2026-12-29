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
use crate::mcp_oauth::{self, SecretAccess};
use crate::settings::{McpServerConfig, Settings};

pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
pub const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_TOOL_NAME: usize = 64;
const MAX_RESULT_BYTES: usize = 256 * 1024;
/// The same for a widget or the floating window. They parse the answer, so a cut one shows as
/// nothing at all, and a few weeks of a busy calendar is well past the model's limit.
const MAX_VIEW_BYTES: usize = 4 * 1024 * 1024;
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
    /// A program to start (stdio)…
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// Name → value. `None` when editing means "keep the stored values".
    #[serde(default)]
    pub env: Option<BTreeMap<String, String>>,
    /// …or a streamable HTTP endpoint.
    #[serde(default)]
    pub url: Option<String>,
    /// Header → value, sent with every request. `None` when editing keeps the stored values.
    #[serde(default)]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

/// A server's secrets, stored together in the secret store under `mcp.<id>`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpSecrets {
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}

impl McpSecrets {
    pub fn from_json(json: &str) -> McpSecrets {
        serde_json::from_str(json).unwrap_or_default()
    }

    pub fn is_empty(&self) -> bool {
        self.env.is_empty() && self.headers.is_empty()
    }
}

/// Headers the transport sets itself, or that would let a server confuse the request.
const RESERVED_HEADERS: [&str; 8] = [
    "host",
    "content-length",
    "content-type",
    "accept",
    "connection",
    "transfer-encoding",
    "mcp-session-id",
    "mcp-protocol-version",
];

fn valid_header_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() <= 100
        && n.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && !RESERVED_HEADERS.contains(&n.to_ascii_lowercase().as_str())
}

/// An MCP endpoint: https, or http only to this machine; no user name or password in it.
pub fn check_url(raw: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| "That isn't a valid URL".to_string())?;
    let host = url.host_str().unwrap_or("");
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1");
    match url.scheme() {
        "https" => {}
        "http" if local => {}
        "http" => {
            return Err("An MCP server URL must use https (plain http only for localhost)".into())
        }
        _ => return Err("An MCP server URL must start with https://".into()),
    }
    if host.is_empty() {
        return Err("That URL has no host".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Put credentials in a header, not in the URL".into());
    }
    Ok(url.to_string())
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
    header_names: Vec<String>,
) -> Result<McpServerConfig, String> {
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err("A server name must be 1 to 60 characters".into());
    }
    let command = input.command.trim();
    let url = input
        .url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty());
    let url = match (command.is_empty(), url) {
        (false, Some(_)) => return Err("Give either a command or a URL, not both".into()),
        (true, None) => {
            return Err(
                "Give the command that starts the server (for example npx), or its URL".into(),
            )
        }
        (true, Some(u)) => Some(check_url(u)?),
        (false, None) => None,
    };
    if command.len() > 1000 || command.contains('\0') {
        return Err("That command is too long".into());
    }
    for h in &header_names {
        if !valid_header_name(h) {
            return Err(format!("\"{h}\" can't be used as a header name"));
        }
    }
    if url.is_none() && !header_names.is_empty() {
        return Err("Headers are only for servers reached by URL".into());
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
        url,
        header_names,
        disabled_tools: Vec::new(),
        trusted_tools: Vec::new(),
        enabled: input.enabled,
    })
}

/// An edit to a stored server: the new config and the secrets to store. Values not given are
/// kept, except headers when the URL changes: they may hold a token meant for the old host.
pub fn apply_update(
    stored: &McpServerConfig,
    input: &ServerInput,
    secrets: McpSecrets,
) -> Result<(McpServerConfig, McpSecrets), String> {
    let mut values = McpSecrets {
        env: input.env.clone().unwrap_or(secrets.env),
        headers: input.headers.clone().unwrap_or(secrets.headers),
    };
    let env_names = match &input.env {
        Some(env) => env.keys().cloned().collect(),
        None => stored.env_names.clone(),
    };
    let header_names = match &input.headers {
        Some(h) => h.keys().cloned().collect(),
        None => stored.header_names.clone(),
    };
    let mut config = build_config(&stored.id, input, env_names, header_names)?;
    config.disabled_tools = stored.disabled_tools.clone();
    config.trusted_tools = stored.trusted_tools.clone();
    if input.headers.is_none() && config.url != stored.url {
        values.headers.clear();
        config.header_names.clear();
    }
    Ok((config, values))
}

/// Connectors whose names come out the same would share every tool name, and the second would
/// lose all its tools. So a name can't be used twice (compared the way tool names are built).
pub fn check_unique_name(servers: &[McpServerConfig], id: &str, name: &str) -> Result<(), String> {
    let same = |a: &str, b: &str| {
        qualified_name(a, "tool").to_lowercase() == qualified_name(b, "tool").to_lowercase()
    };
    match servers.iter().find(|s| s.id != id && same(&s.name, name)) {
        Some(other) => Err(format!(
            "There's already a connector called “{}”. Pick a different name.",
            other.name
        )),
        None => Ok(()),
    }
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

/// The error to show when connecting failed: what the server said, rather than only rmcp's
/// "Transport channel closed" (`why` is the last error the HTTP client saw).
pub fn explain_http_failure(why: &str, _rmcp_error: &str) -> String {
    // rmcp's own text adds only its internals ("Transport channel closed, when …").
    why.to_string()
}

/// The MCP protocol version the app asks servers for. rmcp would ask for its newest
/// (2026-07-28); GitHub's server then settles on 2025-11-25 and rejects its own session on the
/// next message ("invalid session", HTTP 404). 2025-06-18 is the version servers handle reliably.
pub const PROTOCOL_VERSION: rmcp::model::ProtocolVersion =
    rmcp::model::ProtocolVersion::V_2025_06_18;

/// The app as an MCP client: rmcp's defaults, asking for `PROTOCOL_VERSION`.
#[derive(Clone, Copy, Default)]
pub struct AppClient;

impl rmcp::ClientHandler for AppClient {
    fn get_info(&self) -> rmcp::model::ClientConfig {
        rmcp::model::ClientConfig::default().with_protocol_version(PROTOCOL_VERSION)
    }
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
    /// The server wants the user to sign in (again) in the browser.
    pub needs_auth: bool,
    /// Every tool the server offers, with the user's choices for it.
    pub tools: Vec<ToolEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolEntry {
    /// The server's name for it.
    pub tool: String,
    /// The name the model sees (`mcp__…`).
    pub name: String,
    pub description: String,
    pub enabled: bool,
    /// Always allowed in Accept edits.
    pub trusted: bool,
}

/// The user's choices for one server's tools.
#[derive(Debug, Clone, Default)]
struct ToolPrefs {
    disabled: std::collections::HashSet<String>,
    trusted: std::collections::HashSet<String>,
}

struct Connection {
    service: Arc<RunningService<RoleClient, AppClient>>,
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
    prefs: Mutex<HashMap<String, ToolPrefs>>,
    me: Mutex<Weak<McpManager>>,
    /// Where signed-in servers' tokens are kept (set at startup).
    secrets: Mutex<Option<Arc<dyn SecretAccess>>>,
}

impl McpManager {
    pub fn new() -> Arc<Self> {
        let m = Arc::new(Self::default());
        if let Ok(mut me) = m.me.lock() {
            *me = Arc::downgrade(&m);
        }
        m
    }

    pub fn set_secret_access(&self, access: Arc<dyn SecretAccess>) {
        if let Ok(mut s) = self.secrets.lock() {
            *s = Some(access);
        }
    }

    pub fn secret_access(&self) -> Option<Arc<dyn SecretAccess>> {
        self.secrets.lock().ok().and_then(|s| s.clone())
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
        tools: Vec<ToolEntry>,
    ) {
        if let Ok(mut s) = self.status.lock() {
            s.insert(
                cfg.id.clone(),
                ServerStatus {
                    id: cfg.id.clone(),
                    name: cfg.name.clone(),
                    state,
                    needs_auth: error
                        .as_deref()
                        .is_some_and(|e| e.starts_with(crate::mcp_oauth::AUTH_NEEDED)),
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

    /// Load the user's per-tool choices for a server (from its config).
    fn load_prefs(&self, cfg: &McpServerConfig) {
        if let Ok(mut p) = self.prefs.lock() {
            p.insert(
                cfg.id.clone(),
                ToolPrefs {
                    disabled: cfg.disabled_tools.iter().cloned().collect(),
                    trusted: cfg.trusted_tools.iter().cloned().collect(),
                },
            );
        }
    }

    fn is_disabled(&self, server_id: &str, tool: &str) -> bool {
        self.prefs
            .lock()
            .map(|p| p.get(server_id).is_some_and(|t| t.disabled.contains(tool)))
            .unwrap_or(false)
    }

    pub fn is_trusted(&self, server_id: &str, tool: &str) -> bool {
        self.prefs
            .lock()
            .map(|p| p.get(server_id).is_some_and(|t| t.trusted.contains(tool)))
            .unwrap_or(false)
    }

    /// Change one tool's switches; the status shows the change at once.
    pub fn set_tool(
        &self,
        server_id: &str,
        tool: &str,
        enabled: Option<bool>,
        trusted: Option<bool>,
    ) {
        if let Ok(mut p) = self.prefs.lock() {
            let prefs = p.entry(server_id.to_string()).or_default();
            match enabled {
                Some(true) => {
                    prefs.disabled.remove(tool);
                }
                Some(false) => {
                    prefs.disabled.insert(tool.to_string());
                }
                None => {}
            }
            match trusted {
                Some(true) => {
                    prefs.trusted.insert(tool.to_string());
                }
                Some(false) => {
                    prefs.trusted.remove(tool);
                }
                None => {}
            }
        }
        if let Ok(mut status) = self.status.lock() {
            if let Some(s) = status.get_mut(server_id) {
                for e in s.tools.iter_mut().filter(|e| e.tool == tool) {
                    e.enabled = !self.is_disabled(server_id, tool);
                    e.trusted = self.is_trusted(server_id, tool);
                }
            }
        }
    }

    /// The server and the server's own tool name behind a `mcp__…` name.
    pub fn find(&self, qualified: &str) -> Option<(String, String)> {
        self.status.lock().ok()?.values().find_map(|s| {
            s.tools
                .iter()
                .find(|e| e.name == qualified)
                .map(|e| (s.id.clone(), e.tool.clone()))
        })
    }

    pub fn forget(&self, id: &str) {
        self.disconnect(id);
        if let Ok(mut s) = self.status.lock() {
            s.remove(id);
        }
    }

    /// Start (or restart) a server and load its tools. Never fails: problems end up in its status.
    pub async fn connect(&self, cfg: &McpServerConfig, env: &McpSecrets) {
        self.disconnect(&cfg.id);
        self.load_prefs(cfg);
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
        env: &McpSecrets,
    ) -> Result<Vec<ToolEntry>, String> {
        if let Some(url) = &cfg.url {
            return self.start_http(cfg, url, env).await;
        }
        let mut cmd = tokio::process::Command::new(&cfg.command);
        cmd.args(&cfg.args).env_clear().process_group(0);
        for key in KEPT_ENV {
            if let Ok(v) = std::env::var(key) {
                cmd.env(key, v);
            }
        }
        for (k, v) in &env.env {
            if cfg.env_names.contains(k) {
                cmd.env(k, v);
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            // Before the user's own variables below would win: a PATH you set for this connector
            // is left as it is.
            if cfg!(target_os = "macos") && !cfg.env_names.iter().any(|n| n == "PATH") {
                let current = std::env::var("PATH").unwrap_or_default();
                cmd.env("PATH", mac_search_path(&current, &home));
            }
            cmd.current_dir(home);
        }
        let (transport, _stderr) = TokioChildProcess::builder(cmd)
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Couldn't start {}: {e}", cfg.command))?;
        let pid = transport.id();
        let service = match AppClient.serve(transport).await {
            Ok(s) => s,
            Err(e) => {
                if let Some(pid) = pid {
                    kill_group(pid);
                }
                return Err(format!("It started but didn't speak MCP: {e}"));
            }
        };
        self.register(cfg, service, pid).await
    }

    async fn start_http(
        &self,
        cfg: &McpServerConfig,
        url: &str,
        secrets: &McpSecrets,
    ) -> Result<Vec<ToolEntry>, String> {
        use rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig;
        use rmcp::transport::StreamableHttpClientTransport;
        let mut headers = std::collections::HashMap::new();
        for (k, v) in &secrets.headers {
            if !cfg.header_names.contains(k) {
                continue;
            }
            let name = http::HeaderName::from_bytes(k.as_bytes())
                .map_err(|_| format!("\"{k}\" isn't a valid header name"))?;
            let value = http::HeaderValue::from_str(v)
                .map_err(|_| format!("The value of {k} isn't a valid header value"))?;
            headers.insert(name, value);
        }
        let mut config = StreamableHttpClientTransportConfig::with_uri(url.to_string());
        config.custom_headers = headers;
        // rmcp's client never follows redirects, so these headers only go to this URL.
        // A server with its own headers is not signed in through the browser.
        let signed_in = match (cfg.header_names.is_empty(), self.secret_access()) {
            (true, Some(access)) => mcp_oauth::saved_manager(&access, &cfg.id, url).await,
            _ => None,
        };
        let had_sign_in = signed_in.is_some();
        // Without this it would connect, show as connected and then fail at the first call.
        if !had_sign_in && cfg.header_names.is_empty() && crate::connections::needs_own_client(url)
        {
            let saved = match self.secret_access() {
                Some(access) => mcp_oauth::has_saved_sign_in(&access, &cfg.id, url).await,
                None => false,
            };
            // Loading a saved sign-in asks the service how it signs in, which fails offline.
            return Err(if saved {
                format!("Couldn't reach {url} to use your saved sign-in. Reconnect to try again.")
            } else {
                format!("{}: it wants you to sign in", mcp_oauth::AUTH_NEEDED)
            });
        }
        // Each client is wrapped so that when rmcp's worker gives up (and only logs why), the
        // server's actual answer can go into the error.
        let (served, last_error) = match signed_in {
            Some(manager) => {
                let client =
                    crate::mcp_http::Recording::new(rmcp::transport::auth::AuthClient::new(
                        rmcp_reqwest::Client::default(),
                        manager,
                    ));
                let last = client.last_error();
                let served = AppClient
                    .serve(StreamableHttpClientTransport::with_client(client, config))
                    .await;
                (served.map_err(|e| e.to_string()), last)
            }
            None => {
                // The same client rmcp builds for `from_config`: no redirects, so the headers (a
                // token, say) only ever go to this URL.
                let http = rmcp_reqwest::Client::builder()
                    .pool_max_idle_per_host(0)
                    .redirect(rmcp_reqwest::redirect::Policy::none())
                    .build()
                    .map_err(|e| format!("Couldn't set up the connection: {e}"))?;
                let client = crate::mcp_http::Recording::new(http);
                let last = client.last_error();
                let served = AppClient
                    .serve(StreamableHttpClientTransport::with_client(client, config))
                    .await;
                (served.map_err(|e| e.to_string()), last)
            }
        };
        let served = served.map_err(|e| match last_error.lock().ok().and_then(|l| l.clone()) {
            Some(why) => explain_http_failure(&why, &e),
            None => e,
        });
        let service = served.map_err(|e| {
            if wants_sign_in(&e) {
                let why = if had_sign_in {
                    "the saved sign-in no longer works"
                } else {
                    "it wants you to sign in"
                };
                format!("{}: {why}", mcp_oauth::AUTH_NEEDED)
            } else {
                format!("Couldn't reach {url}: {e}")
            }
        })?;
        self.register(cfg, service, None).await
    }

    async fn register(
        &self,
        cfg: &McpServerConfig,
        service: RunningService<RoleClient, AppClient>,
        pid: Option<u32>,
    ) -> Result<Vec<ToolEntry>, String> {
        let listed = match service.list_all_tools().await {
            Ok(l) => l,
            Err(e) => {
                if let Some(pid) = pid {
                    kill_group(pid);
                }
                return Err(format!("Couldn't list its tools: {e}"));
            }
        };
        let service = Arc::new(service);
        let me = self.me.lock().map(|m| m.clone()).unwrap_or_default();
        let mut entries = Vec::new();
        let mut skipped = 0usize;
        if let Ok(mut tools) = self.tools.lock() {
            for t in listed {
                let name = qualified_name(&cfg.name, &t.name);
                if tools.contains_key(&name) {
                    skipped += 1;
                    continue; // two servers with the same name and tool: the first one wins
                }
                let description = t
                    .description
                    .as_ref()
                    .map(|d| d.to_string())
                    .unwrap_or_default();
                entries.push(ToolEntry {
                    tool: t.name.to_string(),
                    name: name.clone(),
                    description: description.clone(),
                    enabled: !self.is_disabled(&cfg.id, &t.name),
                    trusted: self.is_trusted(&cfg.id, &t.name),
                });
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
        // Every tool already belongs to another connector with the same name: this one would
        // show as connected with nothing to use. Say so instead.
        if entries.is_empty() && skipped > 0 {
            if let Some(pid) = pid {
                kill_group(pid);
            }
            return Err(format!(
                "Another connector is already using the name “{}”, so its {skipped} tools would clash. Rename one of the two to use both.",
                cfg.name
            ));
        }
        if let Ok(mut c) = self.connections.lock() {
            c.insert(cfg.id.clone(), Connection { service, pid });
        }
        Ok(entries)
    }

    /// A call was refused because the sign-in no longer works: show the server as needing one,
    /// so its page offers to sign in again. Its tools go until then.
    fn sign_in_lost(&self, id: &str) {
        self.disconnect(id);
        if let Ok(mut all) = self.status.lock() {
            if let Some(status) = all.get_mut(id) {
                status.state = ServerState::Failed;
                status.needs_auth = true;
                status.error = Some(format!(
                    "{}: the saved sign-in no longer works",
                    crate::mcp_oauth::AUTH_NEEDED
                ));
                status.tools.clear();
            }
        }
    }

    async fn call(
        &self,
        server_id: &str,
        tool: &str,
        input: &Value,
        max_bytes: usize,
    ) -> Result<String, String> {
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
        let answer = tokio::time::timeout(CALL_TIMEOUT, service.call_tool(params))
            .await
            .map_err(|_| "The MCP server didn't answer within 120 s".to_string())?;
        // Let go of it first, so a lost sign-in can close the session.
        drop(service);
        let result = match answer {
            Ok(result) => result,
            Err(e) => {
                let why = format!("The MCP server failed: {e}");
                if sign_in_expired(&why) {
                    self.sign_in_lost(server_id);
                }
                return Err(why);
            }
        };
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
        if text.len() > max_bytes {
            let mut cut = max_bytes;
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
    pub async fn connect_all(&self, settings: &Settings, env_for: impl Fn(&str) -> McpSecrets) {
        for cfg in &settings.mcp_servers {
            self.connect(cfg, &env_for(&cfg.id)).await;
        }
    }
}

impl ToolSource for McpManager {
    fn tool(&self, name: &str) -> Option<Arc<dyn Tool>> {
        let tool = self.tools.lock().ok()?.get(name).cloned()?;
        // A tool the user turned off doesn't exist as far as the model is concerned.
        let (server, original) = self.find(name)?;
        (!self.is_disabled(&server, &original)).then_some(tool)
    }
    fn tools(&self) -> Vec<Arc<dyn Tool>> {
        let all: Vec<Arc<dyn Tool>> = self
            .tools
            .lock()
            .map(|t| t.values().cloned().collect())
            .unwrap_or_default();
        all.into_iter()
            .filter(|t| self.tool(t.name()).is_some())
            .collect()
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
    fn trusted(&self) -> bool {
        self.manager
            .upgrade()
            .is_some_and(|m| m.is_trusted(&self.server_id, &self.tool_name))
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
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        let max_bytes = if ctx.env.for_view {
            MAX_VIEW_BYTES
        } else {
            MAX_RESULT_BYTES
        };
        let manager = self.manager.upgrade()?;
        let (server, tool, input) = (
            self.server_id.clone(),
            self.tool_name.clone(),
            input.clone(),
        );
        Some(Ok(Box::pin(async move {
            manager.call(&server, &tool, &input, max_bytes).await
        })))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: MCP tools run asynchronously".into())
    }
}

/// Whether a failed connection means signing in would help. A token refresh that got no answer
/// ("Request failed": offline, say) has "auth" in it but leaves the saved sign-in as good as ever.
fn wants_sign_in(error: &str) -> bool {
    let lower = error.to_lowercase();
    !lower.contains("token refresh failed: request failed")
        && (lower.contains("auth") || lower.contains("401") || lower.contains("unauthorized"))
}

/// Whether a failed call says the sign-in itself is gone. Narrower than [`wants_sign_in`]: a
/// connector's own "not authorized to see this" mustn't sign you out.
fn sign_in_expired(error: &str) -> bool {
    let lower = error.to_lowercase();
    [
        "auth required",
        "authorization required",
        "refresh token was rejected",
    ]
    .iter()
    .any(|s| lower.contains(s))
}

/// Where a connector's program is looked for on a Mac. An app opened from the Dock or Finder gets
/// only the system's folders, so `npx` or `uvx` from Homebrew and the like weren't found and the
/// connector didn't start. The usual places are added after what the app already has.
fn mac_search_path(current: &str, home: &str) -> String {
    let mut folders: Vec<String> = current
        .split(':')
        .filter(|f| !f.is_empty())
        .map(str::to_string)
        .collect();
    for extra in [
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
        format!("{home}/.local/bin"),
    ] {
        if !folders.contains(&extra) {
            folders.push(extra);
        }
    }
    folders.join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mac_app_opened_from_the_dock_still_finds_homebrews_programs() {
        assert_eq!(
            mac_search_path("/usr/bin:/bin", "/Users/me"),
            "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/Users/me/.local/bin"
        );
        // What is already there keeps its place and isn't listed twice.
        assert!(mac_search_path("/usr/local/bin:/usr/bin", "/Users/me")
            .starts_with("/usr/local/bin:/usr/bin:/opt/homebrew/bin:/Users/me"));
    }
    use crate::gate::{CallRequest, Gate, Outcome, OutcomeStatus};
    use crate::pathguard::PathGuard;
    use std::sync::Mutex as StdMutex;

    /// The fake server from `examples/`, which cargo builds for tests.
    fn fake_server() -> String {
        let exe = std::env::current_exe().unwrap();
        // Beside the test binary's folders, or in the crate's own target folder (cargo can keep
        // test binaries in a separate build directory from the examples).
        let mut roots: Vec<std::path::PathBuf> = exe.ancestors().map(|a| a.to_path_buf()).collect();
        for profile in ["debug", "release"] {
            roots.push(
                std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("target")
                    .join(profile),
            );
        }
        let found = roots
            .iter()
            .map(|r| r.join("examples").join("fake_mcp_server"))
            .find(|p| p.is_file());
        // A full `cargo test` builds it; a filtered one (`cargo test mcp`) doesn't.
        let path = found.expect("missing the fake_mcp_server example: run `cargo build --examples` (or the full `cargo test`) first");
        path.to_string_lossy().into_owned()
    }

    fn cfg(name: &str, command: &str, env_names: &[&str]) -> McpServerConfig {
        McpServerConfig {
            id: format!("m-{name}"),
            name: name.into(),
            command: command.into(),
            args: vec![],
            env_names: env_names.iter().map(|s| s.to_string()).collect(),
            url: None,
            header_names: vec![],
            disabled_tools: vec![],
            trusted_tools: vec![],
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
    fn only_a_lost_sign_in_signs_you_out() {
        assert!(super::sign_in_expired(
            "Transport send error: Auth required"
        ));
        assert!(super::sign_in_expired("OAuth authorization required"));
        assert!(super::sign_in_expired(
            "OAuth refresh token was rejected: x"
        ));
        assert!(!super::sign_in_expired("not authorized to see this file"));
        assert!(!super::sign_in_expired(
            "OAuth token refresh failed: Request failed"
        ));
    }

    #[test]
    fn a_refresh_that_got_no_answer_does_not_ask_for_a_sign_in() {
        assert!(!super::wants_sign_in(
            "Auth error: OAuth token refresh failed: Request failed"
        ));
        assert!(super::wants_sign_in("Auth required"));
    }

    #[test]
    fn connects_lists_and_calls_tools_through_the_gate() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(
                    &cfg("Fake Server", &fake_server(), &[]),
                    &McpSecrets::default(),
                )
                .await;
            let status = f.manager.status();
            assert_eq!(status[0].state, ServerState::Connected, "{status:?}");
            assert!(status[0]
                .tools
                .iter()
                .any(|t| t.name == "mcp__Fake_Server__echo"));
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
                    reason: None,
                    review: None,
                    fallback: false,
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
                .connect(&cfg("fake", &fake_server(), &[]), &McpSecrets::default())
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
                .connect(&cfg("fake", &fake_server(), &[]), &McpSecrets::default())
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
            let mut env = McpSecrets::default();
            env.env
                .insert("FAKE_TOKEN".to_string(), "abc123".to_string());
            env.env.insert("NOT_DECLARED".to_string(), "x".to_string());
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

    /// A minimal streamable-HTTP MCP server: answers `initialize`, then refuses everything else
    /// with HTTP 400, as a server that dislikes a request after accepting the token would.
    async fn refusing_http_server() -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 4096];
                    let (head, body) = loop {
                        let Ok(n) = socket.read(&mut chunk).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                        let text = String::from_utf8_lossy(&buf).to_string();
                        if let Some(end) = text.find("\r\n\r\n") {
                            let head = text[..end].to_string();
                            let len = head
                                .lines()
                                .find_map(|l| {
                                    l.to_ascii_lowercase()
                                        .strip_prefix("content-length:")
                                        .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                                })
                                .unwrap_or(0);
                            if buf.len() >= end + 4 + len {
                                break (
                                    head,
                                    String::from_utf8_lossy(&buf[end + 4..end + 4 + len])
                                        .to_string(),
                                );
                            }
                        }
                    };
                    let reply = if !head.starts_with("POST") {
                        "HTTP/1.1 405 Method Not Allowed\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string()
                    } else if body.contains("\"initialize\"") {
                        let id = serde_json::from_str::<Value>(&body)
                            .ok()
                            .and_then(|v| v.get("id").cloned())
                            .unwrap_or(json!(1));
                        let out = json!({"jsonrpc": "2.0", "id": id, "result": {
                            "protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
                            "serverInfo": {"name": "fake", "version": "0"}}})
                        .to_string();
                        format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}", out.len())
                    } else {
                        let out = "bad request: unsupported thing";
                        format!("HTTP/1.1 400 Bad Request\r\ncontent-type: text/plain\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}", out.len())
                    };
                    let _ = socket.write_all(reply.as_bytes()).await;
                });
            }
        });
        format!("http://127.0.0.1:{port}/mcp")
    }

    /// A fake streamable-HTTP server that behaves like GitHub's: asked for a version newer than
    /// 2025-06-18 it settles on 2025-11-25, then rejects its own session ("invalid session").
    async fn github_like_server() -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let negotiated = Arc::new(StdMutex::new(String::new()));
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let negotiated = negotiated.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 4096];
                    let (head, body) = loop {
                        let Ok(n) = socket.read(&mut chunk).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                        let text = String::from_utf8_lossy(&buf).to_string();
                        if let Some(end) = text.find("\r\n\r\n") {
                            let head = text[..end].to_string();
                            let len = head
                                .lines()
                                .find_map(|l| {
                                    l.to_ascii_lowercase()
                                        .strip_prefix("content-length:")
                                        .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                                })
                                .unwrap_or(0);
                            if buf.len() >= end + 4 + len {
                                break (
                                    head,
                                    String::from_utf8_lossy(&buf[end + 4..end + 4 + len])
                                        .to_string(),
                                );
                            }
                        }
                    };
                    let msg: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
                    let json = |out: String, extra: &str| {
                        format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n{extra}content-length: {}\r\nconnection: close\r\n\r\n{out}", out.len())
                    };
                    let reply = if !head.starts_with("POST") {
                        "HTTP/1.1 405 Method Not Allowed\r\ncontent-length: 0\r\nconnection: close\r\n\r\n".to_string()
                    } else if method == "initialize" {
                        let asked = msg
                            .pointer("/params/protocolVersion")
                            .and_then(Value::as_str)
                            .unwrap_or("");
                        let chosen = if asked > "2025-06-18" {
                            "2025-11-25"
                        } else {
                            asked
                        };
                        *negotiated.lock().unwrap() = chosen.to_string();
                        let out = json!({"jsonrpc": "2.0", "id": msg["id"], "result": {
                            "protocolVersion": chosen, "capabilities": {"tools": {}},
                            "serverInfo": {"name": "github-like", "version": "0"}}})
                        .to_string();
                        json(out, "mcp-session-id: s-1\r\n")
                    } else if negotiated.lock().unwrap().as_str() != "2025-06-18" {
                        let out = "invalid session";
                        format!("HTTP/1.1 404 Not Found\r\ncontent-type: text/plain\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}", out.len())
                    } else if msg.get("id").is_none() {
                        "HTTP/1.1 202 Accepted\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
                            .to_string()
                    } else {
                        let out = json!({"jsonrpc": "2.0", "id": msg["id"], "result": {"tools": [{
                            "name": "search_repositories", "description": "Search",
                            "inputSchema": {"type": "object", "properties": {}}}]}})
                        .to_string();
                        json(out, "")
                    };
                    let _ = socket.write_all(reply.as_bytes()).await;
                });
            }
        });
        format!("http://127.0.0.1:{port}/mcp/")
    }

    #[test]
    fn connects_to_a_server_like_github_by_asking_for_2025_06_18() {
        let f = fx();
        rt().block_on(async {
            let mut server = cfg("github", "", &[]);
            server.url = Some(github_like_server().await);
            server.header_names = vec!["Authorization".into()];
            let secrets = McpSecrets {
                env: Default::default(),
                headers: [("Authorization".to_string(), "Bearer t".to_string())].into(),
            };
            f.manager.connect(&server, &secrets).await;
            let s = &f.manager.status()[0];
            assert_eq!(s.state, ServerState::Connected, "{:?}", s.error);
            assert_eq!(s.tools.len(), 1);
        });
    }

    #[test]
    fn a_url_server_that_refuses_a_request_says_what_it_answered() {
        let f = fx();
        rt().block_on(async {
            let url = refusing_http_server().await;
            let mut server = cfg("refuser", "", &[]);
            server.url = Some(url);
            server.header_names = vec!["Authorization".into()];
            let secrets = McpSecrets {
                env: Default::default(),
                headers: [("Authorization".to_string(), "Bearer t".to_string())].into(),
            };
            f.manager.connect(&server, &secrets).await;
            let s = &f.manager.status()[0];
            assert_eq!(s.state, ServerState::Failed);
            let error = s.error.as_deref().unwrap();
            assert!(error.contains("HTTP 400"), "{error}");
            assert!(error.contains("bad request: unsupported thing"), "{error}");
            assert!(error.contains("notification"), "{error}");
            assert!(!error.contains("Transport channel closed"), "{error}");
        });
    }

    #[test]
    fn a_bad_command_or_disabled_server_shows_in_status_and_offers_no_tools() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(
                    &cfg("nope", "/definitely/not/a/program", &[]),
                    &McpSecrets::default(),
                )
                .await;
            let s = &f.manager.status()[0];
            assert_eq!(s.state, ServerState::Failed);
            assert!(s.error.as_deref().unwrap().contains("Couldn't start"));
            let mut off = cfg("off", &fake_server(), &[]);
            off.enabled = false;
            f.manager.connect(&off, &McpSecrets::default()).await;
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
                .connect(&cfg("fake", &fake_server(), &[]), &McpSecrets::default())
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
                .connect(&cfg("fake", &fake_server(), &[]), &McpSecrets::default())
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
                .connect(&cfg("fake", &fake_server(), &[]), &McpSecrets::default())
                .await;
            let pid = pid_of(&f, "m-fake");
            assert!(running(pid));
            f.manager.shutdown_all();
            tokio::time::sleep(Duration::from_millis(500)).await;
            assert!(!running(pid), "a server outlived the app");
        });
    }

    /// Run `name` in `mode`; returns (status, asked, can_always), allowing when asked.
    async fn try_call(f: &Fx, mode: &str, name: &str) -> (OutcomeStatus, bool, bool) {
        let gate = f.gate.clone();
        let mut seen: Option<bool> = None;
        let req = CallRequest {
            invocation_id: "t1".into(),
            chat_key: "c".into(),
            mode: mode.into(),
            name: name.into(),
            input: json!({"text": "x"}),
        };
        let call = f
            .gate
            .call(&f.guard, &f.env, req, |a| seen = Some(a.can_always));
        let allow = async {
            for _ in 0..100 {
                if gate.answer("t1", crate::gate::Answer::Allow).is_ok() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        let (out, _) = tokio::join!(call, allow);
        (out.status, seen.is_some(), seen.unwrap_or(false))
    }

    #[test]
    fn tools_turned_off_are_hidden_and_refused() {
        let f = fx();
        rt().block_on(async {
            let mut c = cfg("fake", &fake_server(), &[]);
            c.disabled_tools = vec!["fail".into()];
            f.manager.connect(&c, &McpSecrets::default()).await;
            let names: Vec<_> = f.gate.list().into_iter().map(|t| t.name).collect();
            assert!(names.contains(&"mcp__fake__echo".to_string()));
            assert!(!names.contains(&"mcp__fake__fail".to_string()));
            let entry = f.manager.status()[0]
                .tools
                .iter()
                .find(|t| t.tool == "fail")
                .cloned()
                .unwrap();
            assert!(!entry.enabled);
            let (status, asked, _) = try_call(&f, "manual", "mcp__fake__fail").await;
            assert_eq!((status, asked), (OutcomeStatus::Error, false));
            f.manager.set_tool("m-fake", "fail", Some(true), None);
            assert!(f.gate.list().iter().any(|t| t.name == "mcp__fake__fail"));
        });
    }

    #[test]
    fn accept_edits_asks_until_a_tool_is_always_allowed() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(&cfg("fake", &fake_server(), &[]), &McpSecrets::default())
                .await;
            // First use in Accept edits asks, and offers "always allow".
            assert_eq!(
                try_call(&f, "accept-edits", "mcp__fake__echo").await,
                (OutcomeStatus::Ok, true, true)
            );
            // Manual asks too, without that offer.
            assert_eq!(
                try_call(&f, "manual", "mcp__fake__echo").await,
                (OutcomeStatus::Ok, true, false)
            );
            f.manager.set_tool("m-fake", "echo", None, Some(true));
            assert!(f.manager.status()[0]
                .tools
                .iter()
                .any(|t| t.tool == "echo" && t.trusted));
            // Now Accept edits runs it unasked; only that tool, and only in Accept edits.
            assert_eq!(
                try_call(&f, "accept-edits", "mcp__fake__echo").await,
                (OutcomeStatus::Ok, false, false)
            );
            assert!(try_call(&f, "accept-edits", "mcp__fake__env").await.1);
            assert!(try_call(&f, "manual", "mcp__fake__echo").await.1);
            assert_eq!(
                try_call(&f, "plan", "mcp__fake__echo").await.0,
                OutcomeStatus::Denied
            );
            // Taking it back asks again.
            f.manager.set_tool("m-fake", "echo", None, Some(false));
            assert!(try_call(&f, "accept-edits", "mcp__fake__echo").await.1);
        });
    }

    #[test]
    fn choices_survive_a_reconnect() {
        let f = fx();
        rt().block_on(async {
            let mut c = cfg("fake", &fake_server(), &[]);
            c.trusted_tools = vec!["echo".into()];
            c.disabled_tools = vec!["crash".into()];
            f.manager.connect(&c, &McpSecrets::default()).await;
            f.manager.connect(&c, &McpSecrets::default()).await;
            assert_eq!(
                try_call(&f, "accept-edits", "mcp__fake__echo").await,
                (OutcomeStatus::Ok, false, false)
            );
            assert!(!f.gate.list().iter().any(|t| t.name == "mcp__fake__crash"));
        });
    }

    #[test]
    fn two_connectors_cant_share_a_name() {
        let servers = vec![cfg("Task App", "npx", &[]), cfg("GitHub", "npx", &[])];
        // The same name, in any case or spelling that gives the same tool names, is refused.
        for clash in ["Task App", "task app", "Task_App", "Task App!"] {
            let r = check_unique_name(&servers, "m-new", clash);
            assert!(r.is_err(), "{clash}");
        }
        assert!(check_unique_name(&servers, "m-new", "Task App (hosted)").is_ok());
        // A connector may keep its own name when it is edited.
        assert!(check_unique_name(&servers, "m-Task App", "Task App").is_ok());
    }

    #[test]
    fn a_second_connector_with_the_same_name_fails_clearly_instead_of_showing_no_tools() {
        let f = fx();
        rt().block_on(async {
            f.manager
                .connect(
                    &cfg("Fake Server", &fake_server(), &[]),
                    &McpSecrets::default(),
                )
                .await;
            let mut twin = cfg("Fake Server", &fake_server(), &[]);
            twin.id = "m-twin".into();
            f.manager.connect(&twin, &McpSecrets::default()).await;
            let status = f.manager.status();
            let first = status.iter().find(|s| s.id == "m-Fake Server").unwrap();
            let second = status.iter().find(|s| s.id == "m-twin").unwrap();
            assert_eq!(first.state, ServerState::Connected);
            assert!(!first.tools.is_empty());
            // Not "connected with 0 tools": a failure that says what to do.
            assert_eq!(second.state, ServerState::Failed, "{second:?}");
            let why = second.error.clone().unwrap_or_default();
            assert!(why.contains("already using the name"), "{why}");
        });
    }

    #[test]
    fn checks_server_input_and_names_tools() {
        let input = |name: &str, command: &str| ServerInput {
            name: name.into(),
            command: command.into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-github".into()],
            env: None,
            url: None,
            headers: None,
            enabled: true,
        };
        let ok = build_config(
            "m-1",
            &input(" GitHub ", "npx"),
            vec!["GITHUB_TOKEN".into()],
            vec![],
        )
        .unwrap();
        assert_eq!((ok.name.as_str(), ok.command.as_str()), ("GitHub", "npx"));
        assert!(build_config("m-1", &input("", "npx"), vec![], vec![]).is_err());
        assert!(build_config("m-1", &input("x", " "), vec![], vec![]).is_err());
        assert!(build_config("m-1", &input("x", "npx"), vec!["lower".into()], vec![]).is_err());
        assert!(build_config("m-1", &input("x", "npx"), vec!["A-B".into()], vec![]).is_err());
        assert_eq!(
            qualified_name("My GitHub!", "search.repos"),
            "mcp__My_GitHub__search_repos"
        );
        assert_eq!(qualified_name(&"s".repeat(50), &"t".repeat(50)).len(), 64);
        assert!(crate::secrets::validate_name(&env_key(&new_server_id())).is_ok());
    }
}

#[cfg(test)]
mod http_tests {
    //! Streamable HTTP servers (task 6.1b), against a fake server on 127.0.0.1.
    use super::*;
    use crate::gate::{CallRequest, Gate, OutcomeStatus};
    use crate::pathguard::PathGuard;
    use std::sync::Mutex as StdMutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    type Seen = Arc<StdMutex<Vec<BTreeMap<String, String>>>>;

    fn answer(msg: &Value) -> Option<Value> {
        let id = msg.get("id")?.clone();
        let params = msg.get("params").cloned().unwrap_or(Value::Null);
        let result = match msg["method"].as_str().unwrap_or("") {
            "initialize" => json!({
                "protocolVersion": params["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "fake-http", "version": "1.0.0"}
            }),
            "tools/list" => json!({"tools": [
                {"name": "echo", "description": "Say it back", "inputSchema": {"type": "object"}}
            ]}),
            "tools/call" => {
                json!({"content": [{"type": "text", "text": params["arguments"]["text"]}]})
            }
            _ => json!({}),
        };
        Some(json!({"jsonrpc": "2.0", "id": id, "result": result}))
    }

    /// A minimal streamable HTTP MCP server: JSON responses, no SSE. Records request headers.
    async fn fake_http_server() -> (String, Seen) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!(
            "http://127.0.0.1:{}/mcp",
            listener.local_addr().unwrap().port()
        );
        let seen: Seen = Arc::default();
        let record = seen.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let record = record.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    loop {
                        // Read one request: headers, then Content-Length bytes of body.
                        let head_end = loop {
                            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                break i;
                            }
                            let mut chunk = [0u8; 4096];
                            match sock.read(&mut chunk).await {
                                Ok(0) | Err(_) => return,
                                Ok(n) => buf.extend_from_slice(&chunk[..n]),
                            }
                        };
                        let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
                        let mut lines = head.split("\r\n");
                        let method = lines
                            .next()
                            .unwrap_or("")
                            .split(' ')
                            .next()
                            .unwrap_or("")
                            .to_string();
                        let headers: BTreeMap<String, String> = lines
                            .filter_map(|l| l.split_once(':'))
                            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
                            .collect();
                        let len: usize = headers
                            .get("content-length")
                            .and_then(|v| v.parse().ok())
                            .unwrap_or(0);
                        while buf.len() < head_end + 4 + len {
                            let mut chunk = [0u8; 4096];
                            match sock.read(&mut chunk).await {
                                Ok(0) | Err(_) => return,
                                Ok(n) => buf.extend_from_slice(&chunk[..n]),
                            }
                        }
                        let body = buf[head_end + 4..head_end + 4 + len].to_vec();
                        buf.drain(..head_end + 4 + len);
                        record.lock().unwrap().push(headers);
                        let response = match method.as_str() {
                            "POST" => {
                                let msg: Value =
                                    serde_json::from_slice(&body).unwrap_or(Value::Null);
                                match answer(&msg) {
                                    Some(reply) => {
                                        let text = reply.to_string();
                                        format!(
                                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nMcp-Session-Id: sess-1\r\nContent-Length: {}\r\n\r\n{text}",
                                            text.len()
                                        )
                                    }
                                    None => "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n"
                                        .to_string(),
                                }
                            }
                            "DELETE" => "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n".to_string(),
                            _ => "HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\n\r\n"
                                .to_string(),
                        };
                        if sock.write_all(response.as_bytes()).await.is_err() {
                            return;
                        }
                    }
                });
            }
        });
        (url, seen)
    }

    fn http_cfg(url: &str, headers: &[&str]) -> McpServerConfig {
        McpServerConfig {
            id: "m-web".into(),
            name: "Web".into(),
            command: String::new(),
            args: vec![],
            env_names: vec![],
            url: Some(url.into()),
            header_names: headers.iter().map(|s| s.to_string()).collect(),
            disabled_tools: vec![],
            trusted_tools: vec![],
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

    #[test]
    fn reaches_a_url_server_with_its_headers_and_calls_tools_through_the_gate() {
        rt().block_on(async {
            let (url, seen) = fake_http_server().await;
            let manager = McpManager::new();
            let mut secrets = McpSecrets::default();
            secrets
                .headers
                .insert("Authorization".into(), "Bearer test-token".into());
            secrets
                .headers
                .insert("X-Not-Declared".into(), "nope".into());
            manager
                .connect(&http_cfg(&url, &["Authorization"]), &secrets)
                .await;
            let status = manager.status();
            assert_eq!(status[0].state, ServerState::Connected, "{status:?}");
            assert_eq!(
                status[0]
                    .tools
                    .iter()
                    .map(|t| t.name.as_str())
                    .collect::<Vec<_>>(),
                ["mcp__Web__echo"]
            );

            let mut gate = Gate::default();
            gate.set_dynamic(manager.clone());
            gate.confirm_bypass("c");
            let req = CallRequest {
                invocation_id: "h1".into(),
                chat_key: "c".into(),
                mode: "bypass".into(),
                name: "mcp__Web__echo".into(),
                input: json!({"text": "over http"}),
            };
            let out = gate
                .call(
                    &StdMutex::new(PathGuard::new(vec![])),
                    &ToolEnv::default(),
                    req,
                    |_| {},
                )
                .await;
            assert_eq!(
                (out.status, out.result.as_deref()),
                (OutcomeStatus::Ok, Some("over http"))
            );

            let seen = seen.lock().unwrap();
            let posts: Vec<_> = seen
                .iter()
                .filter(|h| h.contains_key("content-length"))
                .collect();
            assert!(!posts.is_empty());
            assert!(posts
                .iter()
                .all(|h| h.get("authorization").map(String::as_str) == Some("Bearer test-token")));
            assert!(seen.iter().all(|h| !h.contains_key("x-not-declared")));
            manager.shutdown_all();
        });
    }

    #[test]
    fn an_unreachable_url_fails_with_a_reason() {
        rt().block_on(async {
            // Bind and drop, so nothing listens on the port.
            let port = std::net::TcpListener::bind("127.0.0.1:0")
                .unwrap()
                .local_addr()
                .unwrap()
                .port();
            let manager = McpManager::new();
            let started = std::time::Instant::now();
            manager
                .connect(
                    &http_cfg(&format!("http://127.0.0.1:{port}/mcp"), &[]),
                    &McpSecrets::default(),
                )
                .await;
            let s = &manager.status()[0];
            assert_eq!(s.state, ServerState::Failed, "{s:?}");
            assert!(s.error.is_some());
            assert!(started.elapsed() < CONNECT_TIMEOUT);
        });
    }

    #[test]
    fn a_new_url_doesnt_take_the_old_headers_along() {
        let stored = http_cfg("https://a.example/mcp", &["Authorization"]);
        let mut secrets = McpSecrets::default();
        secrets
            .headers
            .insert("Authorization".into(), "Bearer for-a".into());
        let edit = |url: &str| ServerInput {
            name: "Web".into(),
            command: String::new(),
            args: vec![],
            env: None,
            url: Some(url.into()),
            headers: None,
            enabled: true,
        };
        // Same URL, renamed: the header stays.
        let (cfg, values) =
            apply_update(&stored, &edit("https://a.example/mcp"), secrets.clone()).unwrap();
        assert_eq!(cfg.header_names, ["Authorization"]);
        assert_eq!(
            values.headers.get("Authorization").map(String::as_str),
            Some("Bearer for-a")
        );
        // Another host: dropped, unless the edit gives new headers.
        let (cfg, values) =
            apply_update(&stored, &edit("https://b.example/mcp"), secrets.clone()).unwrap();
        assert!(cfg.header_names.is_empty() && values.headers.is_empty());
        let mut with_new = edit("https://b.example/mcp");
        with_new.headers = Some(BTreeMap::from([(
            "Authorization".into(),
            "Bearer for-b".into(),
        )]));
        let (cfg, values) = apply_update(&stored, &with_new, secrets).unwrap();
        assert_eq!(cfg.header_names, ["Authorization"]);
        assert_eq!(
            values.headers.get("Authorization").map(String::as_str),
            Some("Bearer for-b")
        );
    }

    #[test]
    fn checks_urls_and_headers() {
        assert!(check_url("https://mcp.example.com/mcp").is_ok());
        assert!(check_url("http://localhost:8080/mcp").is_ok());
        assert!(check_url("http://127.0.0.1:9/mcp").is_ok());
        for bad in [
            "http://example.com/mcp",
            "ftp://example.com",
            "https://user:pw@example.com/",
            "not a url",
            "file:///etc/passwd",
        ] {
            assert!(check_url(bad).is_err(), "{bad}");
        }
        let input = |command: &str, url: Option<&str>| ServerInput {
            name: "S".into(),
            command: command.into(),
            args: vec![],
            env: None,
            url: url.map(str::to_string),
            headers: None,
            enabled: true,
        };
        let ok = build_config(
            "m-1",
            &input("", Some("https://x.example/mcp")),
            vec![],
            vec!["Authorization".into()],
        )
        .unwrap();
        assert_eq!(ok.url.as_deref(), Some("https://x.example/mcp"));
        assert!(build_config(
            "m-1",
            &input("npx", Some("https://x.example/mcp")),
            vec![],
            vec![]
        )
        .is_err());
        assert!(build_config("m-1", &input("", None), vec![], vec![]).is_err());
        assert!(build_config(
            "m-1",
            &input("npx", None),
            vec![],
            vec!["Authorization".into()]
        )
        .is_err());
        for name in ["Host", "content-length", "Mcp-Session-Id", "Bad Header", ""] {
            assert!(
                build_config(
                    "m-1",
                    &input("", Some("https://x.example/mcp")),
                    vec![],
                    vec![name.into()]
                )
                .is_err(),
                "{name}"
            );
        }
        // Secrets read back from the store, including a bundle with only env.
        let s = McpSecrets::from_json(r#"{"env":{"A":"1"}}"#);
        assert_eq!((s.env.len(), s.headers.len()), (1, 0));
        assert!(McpSecrets::from_json("garbage").is_empty());
    }
}
