//! Provider HTTP (build plan task 3.4, docs/decisions.md D12). The frontend's provider
//! adapters call this instead of the network. Rust owns where requests go and which key they
//! carry:
//! - the webview names a configured provider and a relative path, never a host;
//! - the key is read from the secret store and attached here, in the provider's header style,
//!   and any auth header the webview sent is dropped;
//! - keys only travel over HTTPS, except to a server on this machine (Ollama, LM Studio).
//!
//! The response streams back in order as `head`, `chunk`… and `end` (or `error`/`cancelled`).

use futures_util::StreamExt;
use serde::Serialize;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Notify;

use crate::settings::ProviderConfig;

/// Stop forwarding a response after this many bytes (no provider streams anything near it).
const MAX_RESPONSE_BYTES: usize = 64 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum HttpEvent {
    Head {
        status: u16,
        headers: Vec<(String, String)>,
    },
    Chunk {
        data: String,
    },
    End,
    Cancelled,
    Error {
        message: String,
    },
}

/// How a preset sends its key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthStyle {
    Bearer,
    XApiKey,
    XGoogApiKey,
}

pub fn preset_base_url(preset: &str) -> Option<&'static str> {
    Some(match preset {
        "openai" => "https://api.openai.com/v1",
        "mistral" => "https://api.mistral.ai/v1",
        "deepinfra" => "https://api.deepinfra.com/v1/openai",
        "openrouter" => "https://openrouter.ai/api/v1",
        "lmstudio" => "http://localhost:1234/v1",
        "ollama" => "http://localhost:11434/v1",
        "gpt4all" => "http://localhost:4891/v1",
        "anthropic" => "https://api.anthropic.com",
        "google" => "https://generativelanguage.googleapis.com/v1beta",
        _ => return None,
    })
}

pub fn auth_style(preset: &str) -> AuthStyle {
    match preset {
        "anthropic" => AuthStyle::XApiKey,
        "google" => AuthStyle::XGoogApiKey,
        _ => AuthStyle::Bearer,
    }
}

/// The secret-store name of a provider's key.
pub fn key_name(provider_id: &str) -> String {
    format!("provider.{provider_id}")
}

fn is_local_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1")
}

/// The provider's base URL, checked: http(s) only, and plain http only to this machine.
pub fn base_url(config: &ProviderConfig) -> Result<reqwest::Url, String> {
    let raw = config
        .base_url
        .as_deref()
        .or_else(|| preset_base_url(&config.preset))
        .ok_or_else(|| format!("Provider \"{}\" has no base URL", config.label))?;
    let url = reqwest::Url::parse(raw)
        .map_err(|_| format!("Provider \"{}\" has an invalid base URL", config.label))?;
    let host = url.host_str().unwrap_or("");
    match url.scheme() {
        "https" => {}
        "http" if is_local_host(host) => {}
        "http" => {
            return Err(format!(
                "Provider \"{}\" must use https (plain http is only allowed for localhost)",
                config.label
            ))
        }
        _ => {
            return Err(format!(
                "Provider \"{}\" must use an http(s) URL",
                config.label
            ))
        }
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("A provider URL can't contain a user name or password".into());
    }
    Ok(url)
}

/// Join a relative request path (with an optional query string) onto the base URL.
pub fn request_url(base: &reqwest::Url, path: &str) -> Result<reqwest::Url, String> {
    let bad = path.is_empty()
        || path.starts_with('/')
        || path.contains("://")
        || path.contains('\\')
        || path.contains('#')
        || path.split(['/', '?']).next().is_none()
        || path
            .split('?')
            .next()
            .unwrap_or("")
            .split('/')
            .any(|seg| seg == ".." || seg == "." || seg.is_empty())
        || path.chars().any(|c| c.is_control());
    if bad {
        return Err(format!("Refused request path {path:?}"));
    }
    let joined = format!("{}/{}", base.as_str().trim_end_matches('/'), path);
    let url = reqwest::Url::parse(&joined).map_err(|_| format!("Refused request path {path:?}"))?;
    // Belt and braces: the result must still be on the provider's host.
    if url.host_str() != base.host_str()
        || url.port_or_known_default() != base.port_or_known_default()
        || url.scheme() != base.scheme()
    {
        return Err(format!("Refused request path {path:?}"));
    }
    Ok(url)
}

const BLOCKED_HEADERS: [&str; 7] = [
    "authorization",
    "x-api-key",
    "x-goog-api-key",
    "cookie",
    "host",
    "proxy-authorization",
    "content-length",
];

pub struct ProviderRequest {
    pub config: ProviderConfig,
    pub key: Option<String>,
    pub path: String,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

/// Build the reqwest request: checked URL, webview headers minus auth, then the real key.
pub fn build(
    client: &reqwest::Client,
    req: &ProviderRequest,
) -> Result<reqwest::RequestBuilder, String> {
    let url = request_url(&base_url(&req.config)?, &req.path)?;
    let method = match req.method.to_ascii_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "DELETE" => reqwest::Method::DELETE,
        other => return Err(format!("Refused HTTP method {other}")),
    };
    let mut builder = client.request(method, url);
    for (name, value) in &req.headers {
        if BLOCKED_HEADERS.contains(&name.to_ascii_lowercase().as_str()) {
            continue;
        }
        builder = builder.header(name, value);
    }
    if let Some(key) = req.key.as_deref().filter(|k| !k.is_empty()) {
        builder = match auth_style(&req.config.preset) {
            AuthStyle::Bearer => builder.bearer_auth(key),
            AuthStyle::XApiKey => builder.header("x-api-key", key),
            AuthStyle::XGoogApiKey => builder.header("x-goog-api-key", key),
        };
    }
    if let Some(body) = &req.body {
        builder = builder.body(body.clone());
    }
    Ok(builder)
}

pub fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .expect("HTTP client")
}

/// Decodes UTF-8 across chunk boundaries (a character split between chunks comes out whole).
#[derive(Default)]
struct Utf8Decoder {
    pending: Vec<u8>,
}

impl Utf8Decoder {
    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(s) => {
                    out.push_str(s);
                    self.pending.clear();
                    return out;
                }
                Err(e) => {
                    let valid = e.valid_up_to();
                    out.push_str(std::str::from_utf8(&self.pending[..valid]).unwrap_or(""));
                    match e.error_len() {
                        // Incomplete sequence at the end: wait for the next chunk.
                        None => {
                            self.pending.drain(..valid);
                            return out;
                        }
                        Some(n) => {
                            out.push('\u{fffd}');
                            self.pending.drain(..valid + n);
                        }
                    }
                }
            }
        }
    }

    fn finish(&mut self) -> String {
        let rest = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        rest
    }
}

/// Send the request and stream the response to `emit`. Ends with exactly one of `End`,
/// `Cancelled` or `Error`. Errors never include the key or request headers.
pub async fn stream(
    client: &reqwest::Client,
    req: ProviderRequest,
    cancel: Arc<Notify>,
    mut emit: impl FnMut(HttpEvent),
) {
    let builder = match build(client, &req) {
        Ok(b) => b,
        Err(message) => return emit(HttpEvent::Error { message }),
    };
    let response = tokio::select! {
        r = builder.send() => r,
        _ = cancel.notified() => return emit(HttpEvent::Cancelled),
    };
    let response = match response {
        Ok(r) => r,
        Err(e) => {
            let what = if e.is_connect() {
                "Couldn't connect"
            } else if e.is_timeout() {
                "Timed out"
            } else {
                "Request failed"
            };
            return emit(HttpEvent::Error {
                message: format!("{what}: {}", req.config.label),
            });
        }
    };
    let headers = response
        .headers()
        .iter()
        .filter_map(|(k, v)| {
            v.to_str()
                .ok()
                .map(|v| (k.as_str().to_string(), v.to_string()))
        })
        .collect();
    emit(HttpEvent::Head {
        status: response.status().as_u16(),
        headers,
    });

    let mut body = response.bytes_stream();
    let mut decoder = Utf8Decoder::default();
    let mut total = 0usize;
    loop {
        let next = tokio::select! {
            n = body.next() => n,
            _ = cancel.notified() => return emit(HttpEvent::Cancelled),
        };
        match next {
            Some(Ok(bytes)) => {
                total += bytes.len();
                if total > MAX_RESPONSE_BYTES {
                    return emit(HttpEvent::Error {
                        message: "The response was too large".into(),
                    });
                }
                let data = decoder.push(&bytes);
                if !data.is_empty() {
                    emit(HttpEvent::Chunk { data });
                }
            }
            Some(Err(_)) => {
                return emit(HttpEvent::Error {
                    message: format!("The connection to {} broke", req.config.label),
                })
            }
            None => break,
        }
    }
    let rest = decoder.finish();
    if !rest.is_empty() {
        emit(HttpEvent::Chunk { data: rest });
    }
    emit(HttpEvent::End);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    fn provider(preset: &str, base: Option<&str>) -> ProviderConfig {
        ProviderConfig {
            id: "p1".into(),
            label: "Test provider".into(),
            preset: preset.into(),
            base_url: base.map(str::to_string),
            default_model: None,
            use_tools: None,
            allowed_tools: None,
            lazy_tools: None,
        }
    }

    /// A one-shot HTTP/1.1 server: records the request head and body, then sends `chunks`
    /// with `delay` between them using chunked encoding.
    fn fake_server(
        chunks: Vec<Vec<u8>>,
        delay: Duration,
        status: u16,
    ) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut head = String::new();
            let mut content_length = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    content_length = v.trim().parse().unwrap_or(0);
                }
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                head.push_str(&line);
            }
            let mut body = vec![0u8; content_length];
            reader.read_exact(&mut body).unwrap();
            head.push_str("\r\nBODY:");
            head.push_str(&String::from_utf8_lossy(&body));
            tx.send(head).unwrap();
            let _ = write!(stream, "HTTP/1.1 {status} OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n");
            for chunk in chunks {
                std::thread::sleep(delay);
                if write!(stream, "{:x}\r\n", chunk.len()).is_err() {
                    return;
                }
                if stream.write_all(&chunk).is_err()
                    || stream.write_all(b"\r\n").is_err()
                    || stream.flush().is_err()
                {
                    return;
                }
            }
            let _ = stream.write_all(b"0\r\n\r\n");
        });
        (format!("http://127.0.0.1:{}/v1", addr.port()), rx)
    }

    fn request(config: ProviderConfig, key: Option<&str>) -> ProviderRequest {
        ProviderRequest {
            config,
            key: key.map(str::to_string),
            path: "chat/completions".into(),
            method: "POST".into(),
            headers: vec![
                ("content-type".into(), "application/json".into()),
                (
                    "authorization".into(),
                    "Bearer webview-supplied-must-be-dropped".into(),
                ),
                ("x-api-key".into(), "also-dropped".into()),
                ("X-Title".into(), "Local Chat".into()),
            ],
            body: Some("{\"model\":\"m\"}".into()),
        }
    }

    async fn run(req: ProviderRequest, cancel: Arc<Notify>) -> Vec<HttpEvent> {
        let events = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = events.clone();
        stream(&client(), req, cancel, move |e| {
            sink.lock().unwrap().push(e)
        })
        .await;
        let out = events.lock().unwrap().clone();
        out
    }

    #[tokio::test]
    async fn streams_chunks_in_order_and_attaches_only_the_stored_key() {
        let emoji = "🚀".as_bytes().to_vec();
        let chunks = vec![
            b"data: one\n\n".to_vec(),
            emoji[..2].to_vec(),
            emoji[2..].to_vec(),
            b"\n\ndata: [DONE]\n\n".to_vec(),
        ];
        let (base, seen) = fake_server(chunks, Duration::from_millis(5), 200);
        let events = run(
            request(provider("generic", Some(&base)), Some("sk-stored-key")),
            Arc::new(Notify::new()),
        )
        .await;

        let head = seen
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .to_ascii_lowercase();
        assert!(head.starts_with("post /v1/chat/completions http/1.1"));
        assert!(head.contains("authorization: bearer sk-stored-key"));
        assert!(!head.contains("webview-supplied"));
        assert!(!head.contains("also-dropped"));
        assert!(head.contains("x-title: local chat"));
        assert!(head.contains("body:{\"model\":\"m\"}"));

        assert!(matches!(
            events.first(),
            Some(HttpEvent::Head { status: 200, .. })
        ));
        assert_eq!(events.last(), Some(&HttpEvent::End));
        let text: String = events
            .iter()
            .filter_map(|e| match e {
                HttpEvent::Chunk { data } => Some(data.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text, "data: one\n\n🚀\n\ndata: [DONE]\n\n");
    }

    #[tokio::test]
    async fn uses_the_preset_header_style_and_no_auth_without_a_key() {
        for (preset, expected) in [
            ("anthropic", "x-api-key: k1"),
            ("google", "x-goog-api-key: k1"),
        ] {
            let (base, seen) = fake_server(vec![b"{}".to_vec()], Duration::ZERO, 200);
            run(
                request(provider(preset, Some(&base)), Some("k1")),
                Arc::new(Notify::new()),
            )
            .await;
            let head = seen
                .recv_timeout(Duration::from_secs(5))
                .unwrap()
                .to_ascii_lowercase();
            assert!(head.contains(expected), "{preset}: {head}");
            assert!(!head.contains("authorization:"));
        }
        let (base, seen) = fake_server(vec![b"{}".to_vec()], Duration::ZERO, 200);
        run(
            request(provider("ollama", Some(&base)), None),
            Arc::new(Notify::new()),
        )
        .await;
        let head = seen
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .to_ascii_lowercase();
        assert!(!head.contains("authorization:") && !head.contains("x-api-key"));
    }

    #[tokio::test]
    async fn passes_error_statuses_through() {
        let (base, _seen) = fake_server(
            vec![b"{\"error\":{\"message\":\"bad key\"}}".to_vec()],
            Duration::ZERO,
            401,
        );
        let events = run(
            request(provider("generic", Some(&base)), Some("k")),
            Arc::new(Notify::new()),
        )
        .await;
        assert!(matches!(
            events.first(),
            Some(HttpEvent::Head { status: 401, .. })
        ));
        assert_eq!(events.last(), Some(&HttpEvent::End));
    }

    #[tokio::test]
    async fn cancels_a_stream_in_progress() {
        let chunks = (0..50)
            .map(|i| format!("data: {i}\n\n").into_bytes())
            .collect();
        let (base, _seen) = fake_server(chunks, Duration::from_millis(50), 200);
        let cancel = Arc::new(Notify::new());
        let trigger = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(200)).await;
            trigger.notify_one();
        });
        let events = run(request(provider("generic", Some(&base)), None), cancel).await;
        assert_eq!(events.last(), Some(&HttpEvent::Cancelled));
        let chunks = events
            .iter()
            .filter(|e| matches!(e, HttpEvent::Chunk { .. }))
            .count();
        assert!(chunks > 0 && chunks < 50, "got {chunks} chunks");
    }

    #[tokio::test]
    async fn reports_connection_failures_without_details() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let base = format!("http://127.0.0.1:{port}/v1");
        let events = run(
            request(provider("generic", Some(&base)), Some("sk-secret")),
            Arc::new(Notify::new()),
        )
        .await;
        assert_eq!(
            events,
            vec![HttpEvent::Error {
                message: "Couldn't connect: Test provider".into()
            }]
        );
    }

    #[test]
    fn refuses_paths_that_could_leave_the_provider() {
        let base = reqwest::Url::parse("https://api.example.com/v1").unwrap();
        for path in [
            "",
            "/etc/passwd",
            "../admin",
            "a/../../b",
            "https://evil.example/x",
            "//evil.example/x",
            "chat\\completions",
            "a//b",
            "./x",
            "chat#frag",
            "chat\ncompletions",
        ] {
            assert!(request_url(&base, path).is_err(), "{path:?}");
        }
        assert_eq!(
            request_url(&base, "chat/completions").unwrap().as_str(),
            "https://api.example.com/v1/chat/completions"
        );
        assert_eq!(
            request_url(
                &base,
                "models/gemini-2.5-flash:streamGenerateContent?alt=sse"
            )
            .unwrap()
            .as_str(),
            "https://api.example.com/v1/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
        );
    }

    #[test]
    fn only_sends_keys_over_https_or_to_localhost() {
        assert!(base_url(&provider("openai", None)).is_ok());
        assert!(base_url(&provider("ollama", None)).is_ok());
        assert!(base_url(&provider("generic", Some("http://localhost:8080/v1"))).is_ok());
        assert!(base_url(&provider("generic", Some("http://127.0.0.1:8080/v1"))).is_ok());
        assert!(base_url(&provider("generic", Some("http://api.example.com/v1"))).is_err());
        assert!(base_url(&provider("generic", Some("ftp://api.example.com"))).is_err());
        assert!(base_url(&provider(
            "generic",
            Some("https://user:pass@api.example.com")
        ))
        .is_err());
        assert!(base_url(&provider("generic", None)).is_err());
        assert!(base_url(&provider("mystery", None)).is_err());
    }

    #[test]
    fn refuses_unknown_methods() {
        let mut req = request(provider("openai", None), None);
        req.method = "PATCH".into();
        assert!(build(&client(), &req).is_err());
    }

    #[test]
    fn decodes_utf8_split_across_chunks() {
        let mut d = Utf8Decoder::default();
        let bytes = "é🚀".as_bytes();
        let mut out = String::new();
        for b in bytes {
            out.push_str(&d.push(std::slice::from_ref(b)));
        }
        out.push_str(&d.finish());
        assert_eq!(out, "é🚀");
        assert_eq!(d.push(&[0xff, b'a']), "\u{fffd}a");
    }
}
