//! Browser sign-in for MCP servers reached by URL (OAuth 2.1 with PKCE, as the MCP authorization
//! spec describes). The app finds the server's sign-in page, registers itself, opens the system
//! browser and catches the redirect on a loopback port that lives only for the sign-in.
//!
//! - Tokens are kept in the secret store under `mcp.<id>.oauth`, together with the URL they were
//!   issued for; they are never sent anywhere else, and never reach the webview.
//! - rmcp refreshes expired tokens by itself and saves them through [`KeychainStore`].

use async_trait::async_trait;
use rmcp::transport::auth::{
    AuthError, AuthorizationCallback, AuthorizationManager, AuthorizationRequest,
    AuthorizationSession, CredentialStore, OAuthClientConfig, StoredCredentials,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Notify;

/// How long the browser has to finish the sign-in.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);

/// Start of the status message for a server that needs (new) sign-in; the UI offers Sign in.
pub const AUTH_NEEDED: &str = "Sign-in needed";

/// The secret store, as far as OAuth needs it.
pub trait SecretAccess: Send + Sync {
    fn get(&self, name: &str) -> Option<String>;
    fn set(&self, name: &str, value: &str) -> Result<(), String>;
    fn delete(&self, name: &str) -> Result<(), String>;
}

pub fn oauth_key(server_id: &str) -> String {
    format!("mcp.{server_id}.oauth")
}

/// Where a server's pre-registered OAuth client is kept (see [`PresetClient`]).
pub fn client_key(server_id: &str) -> String {
    format!("mcp.{server_id}.oauthclient")
}

/// An OAuth client made by the user in the service's own console, for a service that won't
/// register apps by itself (Google). Kept in the secret store with the server's other secrets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetClient {
    pub client_id: String,
    /// Needed to sign in and to renew a token, for a client that has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_secret: Option<String>,
    /// What to ask to read; empty lets the server say.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub scopes: Vec<String>,
    /// A fixed port for the sign-in's return address, for a client whose redirect address was
    /// registered exactly (`http://127.0.0.1:<port>/callback`). Otherwise any free port.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
}

impl PresetClient {
    pub fn load(access: &Arc<dyn SecretAccess>, server_id: &str) -> Option<PresetClient> {
        serde_json::from_str(&access.get(&client_key(server_id))?).ok()
    }

    pub fn save(&self, access: &Arc<dyn SecretAccess>, server_id: &str) -> Result<(), String> {
        let json = serde_json::to_string(self).map_err(|e| e.to_string())?;
        access.set(&client_key(server_id), &json)
    }
}

#[derive(Serialize, Deserialize)]
struct Record {
    url: String,
    credentials: StoredCredentials,
}

/// Credentials for one server, kept in the secret store and valid only for its URL.
pub struct KeychainStore {
    access: Arc<dyn SecretAccess>,
    key: String,
    url: String,
}

impl KeychainStore {
    pub fn new(access: Arc<dyn SecretAccess>, server_id: &str, url: &str) -> Self {
        Self {
            access,
            key: oauth_key(server_id),
            url: url.to_string(),
        }
    }
}

fn store_error(message: impl ToString) -> AuthError {
    AuthError::CredentialStoreError(message.to_string())
}

#[async_trait]
impl CredentialStore for KeychainStore {
    async fn load(&self) -> Result<Option<StoredCredentials>, AuthError> {
        let Some(json) = self.access.get(&self.key) else {
            return Ok(None);
        };
        match serde_json::from_str::<Record>(&json) {
            Ok(r) if r.url == self.url => Ok(Some(r.credentials)),
            // Saved for another address, or unreadable: treat as signed out.
            _ => Ok(None),
        }
    }

    async fn save(&self, credentials: StoredCredentials) -> Result<(), AuthError> {
        let json = serde_json::to_string(&Record {
            url: self.url.clone(),
            credentials,
        })
        .map_err(store_error)?;
        self.access.set(&self.key, &json).map_err(store_error)
    }

    async fn clear(&self) -> Result<(), AuthError> {
        self.access.delete(&self.key).map_err(store_error)
    }
}

/// Whether a sign-in is saved for this server at this address. It asks no server, so it also
/// answers while you're offline.
pub async fn has_saved_sign_in(access: &Arc<dyn SecretAccess>, server_id: &str, url: &str) -> bool {
    let store = KeychainStore::new(access.clone(), server_id, url);
    matches!(store.load().await, Ok(Some(c)) if c.token_response.is_some())
}

/// An auth manager for a server that was signed in before, or `None` when it wasn't.
pub async fn saved_manager(
    access: &Arc<dyn SecretAccess>,
    server_id: &str,
    url: &str,
) -> Option<AuthorizationManager> {
    let store = KeychainStore::new(access.clone(), server_id, url);
    store.load().await.ok().flatten()?;
    let mut manager = AuthorizationManager::new(url).await.ok()?;
    manager.set_credential_store(store);
    manager.initialize_from_store().await.ok()?;
    // Renewing a token needs the client's secret again, and the store only keeps the client's id.
    if let Some(client) = PresetClient::load(access, server_id) {
        if let Some(secret) = client.client_secret {
            let config = OAuthClientConfig::new(client.client_id, "http://127.0.0.1/callback")
                .with_client_secret(secret);
            manager.configure_client(config).ok()?;
        }
    }
    Some(manager)
}

/// The address to listen on for the sign-in's return: a fixed port if the client needs one,
/// otherwise any free one.
async fn bind(port: Option<u16>) -> Result<(TcpListener, u16), String> {
    bind_with(port, 10).await
}

/// `bind`, trying a fixed port up to `attempts` times a tenth of a second apart: an earlier
/// sign-in that was just cancelled needs a moment to let go of it.
async fn bind_with(port: Option<u16>, attempts: u32) -> Result<(TcpListener, u16), String> {
    let mut last = None;
    for i in 0..attempts.max(1) {
        match TcpListener::bind(("127.0.0.1", port.unwrap_or(0))).await {
            Ok(listener) => {
                let port = listener.local_addr().map_err(|e| e.to_string())?.port();
                return Ok((listener, port));
            }
            Err(e) => {
                last = Some(e);
                if port.is_none() {
                    break;
                }
                if i + 1 < attempts {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
        }
    }
    let e = last.map(|e| e.to_string()).unwrap_or_default();
    Err(match port {
        Some(p) => {
            format!("Couldn't listen on port {p} for the sign-in (is another sign-in open?): {e}")
        }
        None => format!("Couldn't listen for the sign-in: {e}"),
    })
}

/// The sign-ins waiting for a browser, by server. A new one for the same server stops the old, so
/// a retry never finds the sign-in's port still taken by an attempt that was given up on.
static WAITING: LazyLock<Mutex<HashMap<String, Arc<Notify>>>> = LazyLock::new(Default::default);

struct Registration {
    id: String,
    cancel: Arc<Notify>,
}

impl Registration {
    fn new(id: &str) -> Self {
        let cancel = Arc::new(Notify::new());
        if let Ok(mut waiting) = WAITING.lock() {
            if let Some(old) = waiting.insert(id.to_string(), cancel.clone()) {
                // A permit, so it works even if the old one isn't waiting at this instant.
                old.notify_one();
            }
        }
        Self {
            id: id.to_string(),
            cancel,
        }
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        if let Ok(mut waiting) = WAITING.lock() {
            // Only our own entry: a newer sign-in may have taken the place.
            if waiting
                .get(&self.id)
                .is_some_and(|c| Arc::ptr_eq(c, &self.cancel))
            {
                waiting.remove(&self.id);
            }
        }
    }
}

/// Stops the sign-in waiting for this server's browser, if any (the card's Cancel).
pub fn cancel(server_id: &str) {
    if let Ok(waiting) = WAITING.lock() {
        if let Some(n) = waiting.get(server_id) {
            n.notify_one();
        }
    }
}

/// Google only hands out a token that can be renewed when asked, and otherwise the sign-in
/// would expire after an hour.
fn for_renewable_tokens(auth_url: &str) -> String {
    if auth_url.starts_with("https://accounts.google.com/") && !auth_url.contains("access_type=") {
        format!("{auth_url}&access_type=offline&prompt=consent")
    } else {
        auth_url.to_string()
    }
}

/// Sign in to the server at `url`: `open` shows the sign-in page in the browser, and the
/// returned future finishes when the browser has been redirected back and the tokens are saved.
///
/// `client` is an OAuth client the user made, which is saved for later sign-ins; without one, the
/// one saved before is used, and without that the app registers itself with the server.
pub async fn sign_in(
    access: Arc<dyn SecretAccess>,
    server_id: &str,
    url: &str,
    client: Option<PresetClient>,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    // A client typed in now is kept only once the sign-in has worked, so a mistyped one doesn't
    // stay saved; without one, the one kept before is used.
    let given = client.clone();
    let client = client.or_else(|| PresetClient::load(&access, server_id));
    // Google won't register the app by itself, so say what to do rather than try.
    if client.is_none() && crate::connections::needs_own_client(url) {
        return Err(
            "This service needs your own sign-in client first. Paste its client ID and secret \
             into the Connect card on its page, then press Connect."
                .to_string(),
        );
    }
    let registration = Registration::new(server_id);
    let (listener, port) = bind(client.as_ref().and_then(|c| c.port)).await?;
    let redirect = format!("http://127.0.0.1:{port}/callback");

    let mut manager = AuthorizationManager::new(url)
        .await
        .map_err(|e| format!("Couldn't reach {url}: {e}"))?;
    manager.set_credential_store(KeychainStore::new(access.clone(), server_id, url));
    let found = manager
        .resolve_metadata()
        .await
        .map_err(|e| format!("This server doesn't offer sign-in: {e}"))?;
    let registration_endpoint = found.metadata.registration_endpoint.clone();
    manager.set_metadata(found.metadata);

    let mut request = AuthorizationRequest::new(redirect.clone()).with_client_name("Interfacer");
    if let Some(c) = &client {
        request = request.with_preregistered_client(c.client_id.clone());
        if let Some(secret) = &c.client_secret {
            request = request.with_client_secret(secret.clone());
        }
        if !c.scopes.is_empty() {
            request = request.with_scopes(c.scopes.clone());
        }
    }
    let session = match AuthorizationSession::new(manager, request.clone()).await {
        Ok(session) => session,
        // rmcp asks to register for refresh tokens too, and a server that only issues access
        // tokens (Penpot) refuses that. Register again asking for no more than a code sign-in.
        // Any refused registration is retried once, since servers word that refusal differently.
        Err((manager, e @ AuthError::RegistrationFailed(_)))
            if client.is_none() && registration_endpoint.is_some() =>
        {
            let endpoint = registration_endpoint.unwrap_or_default();
            // A public server can't send us to the user's own network; one they run there can.
            if crate::browser::check_page_url(url).is_ok()
                && crate::browser::check_page_url(&endpoint).is_err()
            {
                return Err(format!("Couldn't start the sign-in: {e}"));
            }
            let id = register_minimal(&endpoint, &redirect).await?;
            AuthorizationSession::new(manager, request.with_preregistered_client(id))
                .await
                .map_err(|(_, e)| format!("Couldn't start the sign-in: {e}"))?
        }
        Err((_, e)) => return Err(format!("Couldn't start the sign-in: {e}")),
    };
    open(&for_renewable_tokens(&session.auth_url))?;

    let callback = tokio::select! {
        waited = tokio::time::timeout(SIGN_IN_TIMEOUT, wait_for_callback(&listener)) => {
            waited.map_err(|_| "The sign-in wasn't finished in 5 minutes".to_string())??
        }
        _ = registration.cancel.notified() => return Err("The sign-in was cancelled".to_string()),
    };
    session
        .auth_manager
        .exchange_code_for_token_with_issuer(
            &callback.code,
            &callback.csrf_token,
            callback.issuer.as_deref(),
        )
        .await
        .map_err(|e| format!("The server refused the sign-in: {e}"))?;
    if let Some(c) = given {
        c.save(&access, server_id)?;
    }
    Ok(())
}

/// Register as a public client with only a name and a redirect address, which is all a server
/// that refuses rmcp's richer request needs. Returns the client ID it issues.
async fn register_minimal(endpoint: &str, redirect: &str) -> Result<String, String> {
    let body = serde_json::json!({
        "client_name": "Interfacer",
        "redirect_uris": [redirect],
        "token_endpoint_auth_method": "none",
    });
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .post(endpoint)
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("Couldn't register with the server: {e}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "Couldn't register with the server: HTTP {status}: {text}"
        ));
    }
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|v| v.get("client_id")?.as_str().map(str::to_string))
        .ok_or_else(|| "The server's registration had no client ID".to_string())
}

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Interfacer</title>\
<body style=\"font:16px system-ui;margin:4rem auto;max-width:28rem\">\
<h1>You're signed in</h1><p>You can close this tab and go back to Interfacer.</p>";

const FAILED_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Interfacer</title>\
<body style=\"font:16px system-ui;margin:4rem auto;max-width:28rem\">\
<h1>Sign-in didn't finish</h1><p>Go back to Interfacer and try again.</p>";

/// Accept requests until the redirect with the code arrives (browsers also ask for a favicon).
async fn wait_for_callback(listener: &TcpListener) -> Result<AuthorizationCallback, String> {
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 8192];
        let n = stream.read(&mut buf).await.map_err(|e| e.to_string())?;
        let head = String::from_utf8_lossy(&buf[..n]);
        let target = head
            .lines()
            .next()
            .and_then(|l| l.strip_prefix("GET "))
            .and_then(|l| l.split(' ').next())
            .unwrap_or("");
        let respond = |status: &str, body: &str| {
            format!(
                "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
        };
        if !target.starts_with("/callback") {
            let _ = stream
                .write_all(respond("404 Not Found", "").as_bytes())
                .await;
            continue;
        }
        let parsed = AuthorizationCallback::from_redirect_url(&format!("http://127.0.0.1{target}"));
        let (status, body) = match &parsed {
            Ok(_) => ("200 OK", PAGE),
            Err(_) => ("400 Bad Request", FAILED_PAGE),
        };
        let _ = stream.write_all(respond(status, body).as_bytes()).await;
        return parsed.map_err(|e| format!("The sign-in came back wrong: {e}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A server that answers one request with `status` and `body`, and hands back what it was sent.
    async fn one_answer(status: &str, body: &str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/register", listener.local_addr().unwrap());
        let reply = format!(
            "HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        let task = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let n = stream.read(&mut buf).await.unwrap();
            stream.write_all(reply.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&buf[..n]).to_string()
        });
        (url, task)
    }

    #[tokio::test]
    async fn the_minimal_registration_asks_for_a_name_and_a_redirect_only() {
        let (url, sent) = one_answer("201 Created", r#"{"client_id":"abc"}"#).await;
        let id = register_minimal(&url, "http://127.0.0.1:5000/callback")
            .await
            .unwrap();
        assert_eq!(id, "abc");
        let request = sent.await.unwrap();
        assert!(request.contains("http://127.0.0.1:5000/callback"));
        assert!(!request.contains("grant_types"));
    }

    #[tokio::test]
    async fn a_refused_registration_says_why() {
        let (url, _) = one_answer("400 Bad Request", r#"{"error":"nope"}"#).await;
        let err = register_minimal(&url, "http://127.0.0.1:5000/callback")
            .await
            .unwrap_err();
        assert!(err.contains("400") && err.contains("nope"), "{err}");
    }

    #[derive(Default)]
    struct Memory(Mutex<HashMap<String, String>>);

    impl SecretAccess for Memory {
        fn get(&self, name: &str) -> Option<String> {
            self.0.lock().unwrap().get(name).cloned()
        }
        fn set(&self, name: &str, value: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(name);
            Ok(())
        }
    }

    fn creds() -> StoredCredentials {
        StoredCredentials::new("client".into(), None, vec![], None)
    }

    #[tokio::test]
    async fn credentials_round_trip_and_only_match_their_own_url() {
        let access: Arc<dyn SecretAccess> = Arc::new(Memory::default());
        let a = KeychainStore::new(access.clone(), "m-1", "https://a.example/mcp");
        assert!(a.load().await.unwrap().is_none());
        a.save(creds()).await.unwrap();
        assert_eq!(a.load().await.unwrap().unwrap().client_id, "client");

        // The server's address changed: the saved tokens must not be sent to the new one.
        let moved = KeychainStore::new(access.clone(), "m-1", "https://evil.example/mcp");
        assert!(moved.load().await.unwrap().is_none());

        a.clear().await.unwrap();
        assert!(a.load().await.unwrap().is_none());
    }

    #[tokio::test]
    async fn a_saved_sign_in_is_seen_without_asking_the_server() {
        let access: Arc<dyn SecretAccess> = Arc::new(Memory::default());
        let url = "https://gmailmcp.googleapis.com/mcp/v1";
        assert!(!has_saved_sign_in(&access, "g", url).await);
        // `creds` has no token: that isn't a sign-in.
        let store = KeychainStore::new(access.clone(), "g", url);
        store.save(creds()).await.unwrap();
        assert!(!has_saved_sign_in(&access, "g", url).await);
    }

    #[test]
    fn a_client_you_made_is_kept_per_server_and_read_back() {
        let access: Arc<dyn SecretAccess> = Arc::new(Memory::default());
        assert!(PresetClient::load(&access, "m-1").is_none());
        let client = PresetClient {
            client_id: "id.apps.googleusercontent.com".into(),
            client_secret: Some("s3cret".into()),
            scopes: vec!["https://www.googleapis.com/auth/calendar.events.readonly".into()],
            port: Some(53681),
        };
        client.save(&access, "m-1").unwrap();
        assert_eq!(PresetClient::load(&access, "m-1"), Some(client));
        // Another server doesn't see it, and it lives apart from the tokens.
        assert!(PresetClient::load(&access, "m-2").is_none());
        assert_ne!(client_key("m-1"), oauth_key("m-1"));
        // Nothing but what's needed is written, so no empty fields linger.
        let bare = PresetClient {
            client_id: "x".into(),
            client_secret: None,
            scopes: vec![],
            port: None,
        };
        bare.save(&access, "m-3").unwrap();
        assert_eq!(
            access.get(&client_key("m-3")).unwrap(),
            r#"{"clientId":"x"}"#
        );
    }

    #[tokio::test]
    async fn google_without_your_client_says_what_to_do() {
        let access: Arc<dyn SecretAccess> = Arc::new(Memory::default());
        let url = "https://gmailmcp.googleapis.com/mcp/v1";
        let error = sign_in(access, "g", url, None, |_| panic!("no page to open"))
            .await
            .unwrap_err();
        assert!(error.contains("client ID and secret"), "{error}");
    }

    #[test]
    fn google_is_asked_for_a_token_that_can_be_renewed_and_others_are_left_alone() {
        let google = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y";
        assert_eq!(
            for_renewable_tokens(google),
            format!("{google}&access_type=offline&prompt=consent")
        );
        // Already says what it wants.
        let own = "https://accounts.google.com/o/oauth2/v2/auth?access_type=online";
        assert_eq!(for_renewable_tokens(own), own);
        let linear = "https://linear.app/oauth/authorize?client_id=x";
        assert_eq!(for_renewable_tokens(linear), linear);
        // Only Google's own address, not one that merely contains it.
        let fake = "https://evil.example/?u=https://accounts.google.com/";
        assert_eq!(for_renewable_tokens(fake), fake);
    }

    #[tokio::test]
    async fn a_fixed_port_is_used_and_a_busy_one_is_explained() {
        let (first, port) = bind(None).await.unwrap();
        assert_ne!(port, 0);
        // The same port again is busy while the first holds it.
        let err = bind_with(Some(port), 1).await.unwrap_err();
        assert!(err.contains(&format!("port {port}")), "{err}");
        drop(first);
        let (_again, same) = bind_with(Some(port), 1).await.unwrap();
        assert_eq!(same, port);
    }

    #[tokio::test]
    async fn a_port_that_is_just_being_let_go_of_is_waited_for() {
        let (held, port) = bind(None).await.unwrap();
        let release = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(250)).await;
            drop(held);
        });
        // A few tries a tenth of a second apart get it once the old holder lets go.
        let (_got, same) = bind_with(Some(port), 10).await.unwrap();
        assert_eq!(same, port);
        release.await.unwrap();
    }

    #[tokio::test]
    async fn a_new_sign_in_for_a_server_stops_the_old_one_and_cancel_stops_the_current() {
        let first = Registration::new("reg-test-server");
        let second = Registration::new("reg-test-server");
        // The first was stopped by the second.
        tokio::time::timeout(Duration::from_millis(500), first.cancel.notified())
            .await
            .expect("the first sign-in is told to stop");
        // The first finishing must not remove the second's place.
        drop(first);
        cancel("reg-test-server");
        tokio::time::timeout(Duration::from_millis(500), second.cancel.notified())
            .await
            .expect("cancel stops the one that is waiting");
        drop(second);
        // Nothing left to cancel; it must not panic.
        cancel("reg-test-server");
    }

    #[tokio::test]
    async fn another_server_is_not_stopped() {
        let a = Registration::new("reg-test-a");
        let _b = Registration::new("reg-test-b");
        let stopped = tokio::time::timeout(Duration::from_millis(100), a.cancel.notified()).await;
        assert!(
            stopped.is_err(),
            "a sign-in for another server leaves this one alone"
        );
    }

    #[tokio::test]
    async fn the_callback_listener_ignores_other_requests_and_returns_the_code() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let waiting = tokio::spawn(async move { wait_for_callback(&listener).await });
        for path in ["/favicon.ico", "/callback?code=abc&state=xyz"] {
            let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
                .await
                .unwrap();
            s.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
                .await
                .unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).await.unwrap();
            assert!(out.starts_with(if path == "/favicon.ico" {
                "HTTP/1.1 404"
            } else {
                "HTTP/1.1 200"
            }));
        }
        let got = waiting.await.unwrap().unwrap();
        assert_eq!((got.code.as_str(), got.csrf_token.as_str()), ("abc", "xyz"));
    }
}
