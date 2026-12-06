//! A tiny MCP server, one per Claude Code reply, so Claude Code can use Local Chat's tools.
//!
//! Claude Code is started with this server in its MCP config. The server listens on this
//! computer only (127.0.0.1, a port the system picks), and answers only requests that carry the
//! random token made for this reply and a `Host` header naming itself. It speaks just enough of
//! MCP over HTTP (`initialize`, `tools/list`, `tools/call`, `ping`): every tool call is handed to
//! a [`ToolBackend`], which in the app is the permission gate, so approvals, hard limits and
//! modes apply exactly as they do for any other provider. When the reply ends, the server stops
//! and calls still waiting (for approval, say) are cancelled.

use async_trait::async_trait;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Notify;

/// The name Claude Code sees; its tools appear as `mcp__localchat__<tool>`.
pub const SERVER_NAME: &str = "localchat";
const MAX_HEADERS: usize = 16 * 1024;
const MAX_BODY: usize = 4 * 1024 * 1024;
/// Most characters of one tool result handed to the model.
const MAX_RESULT_CHARS: usize = 100_000;
const VERSIONS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolReply {
    pub text: String,
    pub is_error: bool,
}

/// Where tool calls go. In the app, the permission gate for one chat.
#[async_trait]
pub trait ToolBackend: Send + Sync + 'static {
    async fn list(&self) -> Vec<ToolSpec>;
    async fn call(&self, name: &str, input: Value) -> ToolReply;
    /// The reply ended: stop calls still waiting (for example on an approval).
    fn cancel_all(&self);
}

/// A running bridge. Dropping it without `shutdown` leaves the listener until the app exits, so
/// always call `shutdown`.
pub struct Bridge {
    port: u16,
    token: String,
    stop: Arc<Notify>,
    backend: Arc<dyn ToolBackend>,
}

/// 32 random bytes as hex, from the system's random source.
pub(crate) fn random_token() -> std::io::Result<String> {
    use std::io::Read;
    let mut bytes = [0u8; 32];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

impl Bridge {
    pub async fn start(backend: Arc<dyn ToolBackend>) -> std::io::Result<Bridge> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let token = random_token()?;
        let stop = Arc::new(Notify::new());
        let names: Arc<Mutex<HashMap<String, String>>> = Arc::default();
        let state = Arc::new(State {
            port,
            token: token.clone(),
            backend: backend.clone(),
            names,
            stop: stop.clone(),
        });
        let stopped = stop.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = stopped.notified() => return,
                    accepted = listener.accept() => {
                        let Ok((socket, _)) = accepted else { continue };
                        let state = state.clone();
                        tokio::spawn(async move {
                            let stop = state.stop.clone();
                            tokio::select! {
                                _ = stop.notified() => {}
                                _ = serve(socket, &state) => {}
                            }
                        });
                    }
                }
            }
        });
        Ok(Bridge {
            port,
            token,
            stop,
            backend,
        })
    }

    /// The MCP config Claude Code is given (`--mcp-config`).
    pub fn mcp_config(&self) -> String {
        json!({
            "mcpServers": {
                SERVER_NAME: {
                    "type": "http",
                    "url": format!("http://127.0.0.1:{}/mcp", self.port),
                    "headers": { "Authorization": format!("Bearer {}", self.token) }
                }
            }
        })
        .to_string()
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    /// Stops listening and cancels calls still waiting.
    pub fn shutdown(self) {
        self.backend.cancel_all();
        self.stop.notify_waiters();
        // `notify_waiters` only reaches tasks already waiting; a permit covers the accept loop
        // if it wasn't.
        self.stop.notify_one();
    }
}

struct State {
    port: u16,
    token: String,
    backend: Arc<dyn ToolBackend>,
    /// The names Claude Code sees mapped to the real tool names (some names need cleaning up).
    names: Arc<Mutex<HashMap<String, String>>>,
    stop: Arc<Notify>,
}

/// Claude Code allows tool names of letters, digits, `_` and `-`, up to 64 characters.
fn clean_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "tool".into()
    } else {
        cleaned
    }
}

/// The tools as Claude Code will see them, each with a unique clean name.
fn exposed(tools: Vec<ToolSpec>) -> Vec<(String, ToolSpec)> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    tools
        .into_iter()
        .map(|t| {
            let base = clean_name(&t.name);
            let n = seen.entry(base.clone()).or_insert(0);
            *n += 1;
            let name = if *n == 1 {
                base
            } else {
                let suffix = format!("_{n}");
                format!(
                    "{}{suffix}",
                    base.chars().take(64 - suffix.len()).collect::<String>()
                )
            };
            (name, t)
        })
        .collect()
}

struct Request {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

enum ReadError {
    Closed,
    Bad(u16, &'static str),
}

async fn read_request(socket: &mut TcpStream) -> Result<Request, ReadError> {
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 4096];
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > MAX_HEADERS {
            return Err(ReadError::Bad(431, "Request headers too large"));
        }
        let n = socket
            .read(&mut chunk)
            .await
            .map_err(|_| ReadError::Closed)?;
        if n == 0 {
            return Err(ReadError::Closed);
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or_default();
    let mut parts = first.split_whitespace();
    let (Some(method), Some(path)) = (parts.next(), parts.next()) else {
        return Err(ReadError::Bad(400, "Bad request"));
    };
    let headers: HashMap<String, String> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    if headers.contains_key("transfer-encoding") {
        return Err(ReadError::Bad(411, "Send a Content-Length"));
    }
    let length: usize = match headers.get("content-length") {
        Some(v) => v
            .parse()
            .map_err(|_| ReadError::Bad(400, "Bad Content-Length"))?,
        None => 0,
    };
    if length > MAX_BODY {
        return Err(ReadError::Bad(413, "Request too large"));
    }
    let mut body = buf[end + 4..].to_vec();
    while body.len() < length {
        let n = socket
            .read(&mut chunk)
            .await
            .map_err(|_| ReadError::Closed)?;
        if n == 0 {
            return Err(ReadError::Closed);
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(length);
    Ok(Request {
        method: method.to_string(),
        path: path.to_string(),
        headers,
        body,
    })
}

async fn respond(socket: &mut TcpStream, status: u16, reason: &str, body: &str) {
    let text = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = socket.write_all(text.as_bytes()).await;
    let _ = socket.shutdown().await;
}

fn rpc_error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

async fn serve(mut socket: TcpStream, state: &State) {
    let request = match read_request(&mut socket).await {
        Ok(r) => r,
        Err(ReadError::Closed) => return,
        Err(ReadError::Bad(status, why)) => {
            return respond(
                &mut socket,
                status,
                why,
                &json!({ "error": why }).to_string(),
            )
            .await
        }
    };
    // Only this reply's own Claude Code may use it: right path, a Host header naming this
    // server (which stops a web page's DNS tricks), and the token.
    let host_ok = request.headers.get("host").is_some_and(|h| {
        h == &format!("127.0.0.1:{}", state.port) || h == &format!("localhost:{}", state.port)
    });
    let token_ok = request
        .headers
        .get("authorization")
        .and_then(|a| a.strip_prefix("Bearer "))
        .is_some_and(|t| same_secret(t, &state.token));
    if request.path != "/mcp" {
        return respond(&mut socket, 404, "Not Found", "{}").await;
    }
    if !host_ok {
        return respond(&mut socket, 403, "Forbidden", "{}").await;
    }
    if !token_ok {
        return respond(&mut socket, 401, "Unauthorized", "{}").await;
    }
    if request.method != "POST" {
        // No server-to-client stream, and nothing to delete.
        return respond(&mut socket, 405, "Method Not Allowed", "{}").await;
    }
    let Ok(message) = serde_json::from_slice::<Value>(&request.body) else {
        let body = rpc_error(&Value::Null, -32700, "Parse error").to_string();
        return respond(&mut socket, 400, "Bad Request", &body).await;
    };
    // A batch (an array of messages) is answered with an array of the replies it has.
    if let Value::Array(batch) = message {
        if batch.is_empty() {
            let body = rpc_error(&Value::Null, -32600, "Invalid Request").to_string();
            return respond(&mut socket, 400, "Bad Request", &body).await;
        }
        let mut replies = Vec::new();
        for item in &batch {
            if let Some(reply) = handle(item, state).await {
                replies.push(reply);
            }
        }
        return if replies.is_empty() {
            respond(&mut socket, 202, "Accepted", "").await
        } else {
            respond(&mut socket, 200, "OK", &Value::Array(replies).to_string()).await
        };
    }
    // A notification has no id and gets no answer.
    match handle(&message, state).await {
        Some(reply) => respond(&mut socket, 200, "OK", &reply.to_string()).await,
        None => respond(&mut socket, 202, "Accepted", "").await,
    }
}

/// Answers one JSON-RPC message, or `None` for a notification (no id).
async fn handle(message: &Value, state: &State) -> Option<Value> {
    let id = message.get("id").cloned()?;
    let method = message.get("method").and_then(Value::as_str).unwrap_or("");
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    let reply = match method {
        "initialize" => {
            let asked = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or("");
            let version = VERSIONS
                .iter()
                .find(|v| **v == asked)
                .unwrap_or(&VERSIONS[0]);
            json!({ "jsonrpc": "2.0", "id": id, "result": {
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION") }
            }})
        }
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => {
            let list = exposed(state.backend.list().await);
            if let Ok(mut names) = state.names.lock() {
                *names = list
                    .iter()
                    .map(|(clean, t)| (clean.clone(), t.name.clone()))
                    .collect();
            }
            let tools: Vec<Value> = list
                .into_iter()
                .map(|(name, t)| {
                    json!({ "name": name, "description": t.description, "inputSchema": t.input_schema })
                })
                .collect();
            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools } })
        }
        "tools/call" => {
            let asked = params.get("name").and_then(Value::as_str).unwrap_or("");
            let input = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let mut real = state.names.lock().ok().and_then(|n| n.get(asked).cloned());
            if real.is_none() {
                // Called before listing (or the tools changed): look again.
                let list = exposed(state.backend.list().await);
                real = list
                    .iter()
                    .find(|(clean, _)| clean == asked)
                    .map(|(_, t)| t.name.clone());
            }
            match real {
                None => rpc_error(&id, -32602, &format!("Unknown tool: {asked}")),
                Some(name) => {
                    let out = state.backend.call(&name, input).await;
                    let text: String = out.text.chars().take(MAX_RESULT_CHARS).collect();
                    json!({ "jsonrpc": "2.0", "id": id, "result": {
                        "content": [{ "type": "text", "text": text }],
                        "isError": out.is_error
                    }})
                }
            }
        }
        _ => rpc_error(&id, -32601, "Method not found"),
    };
    Some(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    struct Fake {
        cancelled: AtomicBool,
        calls: AtomicUsize,
        hold: Arc<Notify>,
    }

    #[async_trait]
    impl ToolBackend for Fake {
        async fn list(&self) -> Vec<ToolSpec> {
            vec![
                ToolSpec {
                    name: "echo".into(),
                    description: "Echo the text".into(),
                    input_schema: json!({"type":"object","properties":{"text":{"type":"string"}}}),
                },
                ToolSpec {
                    name: "my.tool/v1".into(),
                    description: "Odd name".into(),
                    input_schema: json!({"type":"object"}),
                },
                ToolSpec {
                    name: "my_tool_v1".into(),
                    description: "Clashes once cleaned".into(),
                    input_schema: json!({"type":"object"}),
                },
                ToolSpec {
                    name: "wait".into(),
                    description: "Waits".into(),
                    input_schema: json!({"type":"object"}),
                },
            ]
        }
        async fn call(&self, name: &str, input: Value) -> ToolReply {
            self.calls.fetch_add(1, Ordering::SeqCst);
            if name == "wait" {
                self.hold.notified().await;
                return ToolReply {
                    text: "Cancelled.".into(),
                    is_error: true,
                };
            }
            ToolReply {
                text: format!("{name}: {}", input["text"].as_str().unwrap_or("")),
                is_error: false,
            }
        }
        fn cancel_all(&self) {
            self.cancelled.store(true, Ordering::SeqCst);
            self.hold.notify_waiters();
        }
    }

    fn fake() -> Arc<Fake> {
        Arc::new(Fake {
            cancelled: AtomicBool::new(false),
            calls: AtomicUsize::new(0),
            hold: Arc::new(Notify::new()),
        })
    }

    /// One raw HTTP request, returning the status and body.
    async fn http(
        port: u16,
        method: &str,
        headers: &[(&str, String)],
        body: &str,
    ) -> (u16, String) {
        let mut socket = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        let mut req = format!("{method} /mcp HTTP/1.1\r\n");
        for (k, v) in headers {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
        socket.write_all(req.as_bytes()).await.unwrap();
        let mut out = String::new();
        socket.read_to_string(&mut out).await.unwrap();
        let status = out.split_whitespace().nth(1).unwrap().parse().unwrap();
        let body = out.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
        (status, body)
    }

    fn good(bridge: &Bridge) -> Vec<(&'static str, String)> {
        vec![
            ("Host", format!("127.0.0.1:{}", bridge.port())),
            ("Authorization", format!("Bearer {}", bridge.token())),
            ("Content-Type", "application/json".into()),
        ]
    }

    async fn rpc(bridge: &Bridge, method: &str, params: Value) -> Value {
        let body = json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}).to_string();
        let (status, text) = http(bridge.port(), "POST", &good(bridge), &body).await;
        assert_eq!(status, 200, "{text}");
        serde_json::from_str(&text).unwrap()
    }

    #[tokio::test]
    async fn answers_initialize_and_lists_tools_with_clean_unique_names() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let init = rpc(
            &bridge,
            "initialize",
            json!({"protocolVersion":"2025-03-26"}),
        )
        .await;
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init["result"]["serverInfo"]["name"], SERVER_NAME);
        // An unknown version gets one the server does speak.
        let other = rpc(
            &bridge,
            "initialize",
            json!({"protocolVersion":"1999-01-01"}),
        )
        .await;
        assert_eq!(other["result"]["protocolVersion"], "2025-06-18");
        let list = rpc(&bridge, "tools/list", json!({})).await;
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, ["echo", "my_tool_v1", "my_tool_v1_2", "wait"]);
        bridge.shutdown();
    }

    #[tokio::test]
    async fn calls_reach_the_backend_under_their_real_names() {
        let backend = fake();
        let bridge = Bridge::start(backend.clone()).await.unwrap();
        rpc(&bridge, "tools/list", json!({})).await;
        let out = rpc(
            &bridge,
            "tools/call",
            json!({"name":"echo","arguments":{"text":"hi"}}),
        )
        .await;
        assert_eq!(out["result"]["content"][0]["text"], "echo: hi");
        assert_eq!(out["result"]["isError"], false);
        // The cleaned name maps back to the tool's real, odd one.
        let odd = rpc(
            &bridge,
            "tools/call",
            json!({"name":"my_tool_v1","arguments":{}}),
        )
        .await;
        assert_eq!(odd["result"]["content"][0]["text"], "my.tool/v1: ");
        let missing = rpc(&bridge, "tools/call", json!({"name":"nope","arguments":{}})).await;
        assert_eq!(missing["error"]["code"], -32602);
        assert_eq!(backend.calls.load(Ordering::SeqCst), 2);
        bridge.shutdown();
    }

    #[tokio::test]
    async fn a_call_made_before_listing_still_works() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let out = rpc(
            &bridge,
            "tools/call",
            json!({"name":"echo","arguments":{"text":"x"}}),
        )
        .await;
        assert_eq!(out["result"]["content"][0]["text"], "echo: x");
        bridge.shutdown();
    }

    #[tokio::test]
    async fn refuses_anyone_without_the_token_the_right_host_or_path() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let body = json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}).to_string();
        let host = ("Host", format!("127.0.0.1:{}", bridge.port()));
        // No token, a wrong token, a token of the right length.
        let (s, _) = http(bridge.port(), "POST", std::slice::from_ref(&host), &body).await;
        assert_eq!(s, 401);
        let wrong = ("Authorization", "Bearer nope".to_string());
        assert_eq!(
            http(bridge.port(), "POST", &[host.clone(), wrong], &body)
                .await
                .0,
            401
        );
        let same_length = (
            "Authorization",
            format!("Bearer {}", "0".repeat(bridge.token().len())),
        );
        assert_eq!(
            http(bridge.port(), "POST", &[host.clone(), same_length], &body)
                .await
                .0,
            401
        );
        // The right token but another host name (a web page reaching it by DNS rebinding).
        let auth = ("Authorization", format!("Bearer {}", bridge.token()));
        let evil = ("Host", "evil.example:80".to_string());
        assert_eq!(
            http(bridge.port(), "POST", &[evil, auth.clone()], &body)
                .await
                .0,
            403
        );
        // GET has nothing to stream.
        assert_eq!(
            http(bridge.port(), "GET", &[host.clone(), auth.clone()], "")
                .await
                .0,
            405
        );
        // Another path.
        let mut socket = TcpStream::connect(("127.0.0.1", bridge.port()))
            .await
            .unwrap();
        socket
            .write_all(b"POST /other HTTP/1.1\r\nContent-Length: 0\r\n\r\n")
            .await
            .unwrap();
        let mut out = String::new();
        socket.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 404"));
        bridge.shutdown();
    }

    #[tokio::test]
    async fn notifications_get_no_answer_and_bad_json_is_an_error() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let note = json!({"jsonrpc":"2.0","method":"notifications/initialized"}).to_string();
        assert_eq!(
            http(bridge.port(), "POST", &good(&bridge), &note).await.0,
            202
        );
        assert_eq!(
            http(bridge.port(), "POST", &good(&bridge), "{not json")
                .await
                .0,
            400
        );
        let unknown = rpc(&bridge, "resources/list", json!({})).await;
        assert_eq!(unknown["error"]["code"], -32601);
        assert_eq!(rpc(&bridge, "ping", json!({})).await["result"], json!({}));
        bridge.shutdown();
    }

    #[tokio::test]
    async fn a_batch_is_answered_with_an_array_of_the_replies_it_has() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let batch = json!([
            {"jsonrpc":"2.0","id":1,"method":"ping"},
            {"jsonrpc":"2.0","method":"notifications/initialized"},
            {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"text":"b"}}}
        ])
        .to_string();
        let (status, text) = http(bridge.port(), "POST", &good(&bridge), &batch).await;
        assert_eq!(status, 200, "{text}");
        let replies: Vec<Value> = serde_json::from_str(&text).unwrap();
        // One reply per request; the notification has none.
        assert_eq!(replies.len(), 2);
        assert_eq!(replies[0]["id"], 1);
        assert_eq!(replies[1]["result"]["content"][0]["text"], "echo: b");
        // A batch of only notifications gets no body, and an empty batch is an error.
        let notes = json!([{"jsonrpc":"2.0","method":"notifications/initialized"}]).to_string();
        assert_eq!(
            http(bridge.port(), "POST", &good(&bridge), &notes).await.0,
            202
        );
        assert_eq!(
            http(bridge.port(), "POST", &good(&bridge), "[]").await.0,
            400
        );
        bridge.shutdown();
    }

    #[tokio::test]
    async fn refuses_an_oversized_body_and_chunked_uploads() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let mut socket = TcpStream::connect(("127.0.0.1", bridge.port()))
            .await
            .unwrap();
        let head = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Length: {}\r\n\r\n",
            bridge.port(),
            MAX_BODY + 1
        );
        socket.write_all(head.as_bytes()).await.unwrap();
        let mut out = String::new();
        socket.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 413"), "{out}");
        let mut socket = TcpStream::connect(("127.0.0.1", bridge.port()))
            .await
            .unwrap();
        socket
            .write_all(b"POST /mcp HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n")
            .await
            .unwrap();
        let mut out = String::new();
        socket.read_to_string(&mut out).await.unwrap();
        assert!(out.starts_with("HTTP/1.1 411"), "{out}");
        bridge.shutdown();
    }

    #[tokio::test]
    async fn the_config_names_this_server_and_carries_its_token() {
        let bridge = Bridge::start(fake()).await.unwrap();
        let config: Value = serde_json::from_str(&bridge.mcp_config()).unwrap();
        let server = &config["mcpServers"][SERVER_NAME];
        assert_eq!(server["type"], "http");
        assert_eq!(
            server["url"],
            format!("http://127.0.0.1:{}/mcp", bridge.port())
        );
        assert_eq!(
            server["headers"]["Authorization"],
            format!("Bearer {}", bridge.token())
        );
        assert_eq!(bridge.token().len(), 64);
        bridge.shutdown();
    }

    #[tokio::test]
    async fn shutting_down_cancels_a_call_still_waiting_and_stops_listening() {
        let backend = fake();
        let bridge = Bridge::start(backend.clone()).await.unwrap();
        let port = bridge.port();
        let headers = good(&bridge);
        let waiting = tokio::spawn(async move {
            let body = json!({"jsonrpc":"2.0","id":9,"method":"tools/call",
                "params":{"name":"wait","arguments":{}}})
            .to_string();
            http(port, "POST", &headers, &body).await
        });
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        assert!(!waiting.is_finished(), "the call should be waiting");
        bridge.shutdown();
        assert!(backend.cancelled.load(Ordering::SeqCst));
        // Its connection is dropped rather than left hanging.
        let _ = tokio::time::timeout(std::time::Duration::from_secs(3), waiting)
            .await
            .expect("the waiting call was left hanging");
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
    }

    #[test]
    fn names_are_cleaned_to_what_claude_code_accepts() {
        assert_eq!(clean_name("read_note"), "read_note");
        assert_eq!(clean_name("a b.c/d"), "a_b_c_d");
        assert_eq!(clean_name(""), "tool");
        assert_eq!(clean_name(&"x".repeat(100)).len(), 64);
    }
}
