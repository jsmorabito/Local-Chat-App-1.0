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
    AuthorizationSession, CredentialStore, StoredCredentials,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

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
    Some(manager)
}

/// Sign in to the server at `url`: `open` shows the sign-in page in the browser, and the
/// returned future finishes when the browser has been redirected back and the tokens are saved.
pub async fn sign_in(
    access: Arc<dyn SecretAccess>,
    server_id: &str,
    url: &str,
    open: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("Couldn't listen for the sign-in: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}/callback");

    let mut manager = AuthorizationManager::new(url)
        .await
        .map_err(|e| format!("Couldn't reach {url}: {e}"))?;
    manager.set_credential_store(KeychainStore::new(access, server_id, url));
    let found = manager
        .resolve_metadata()
        .await
        .map_err(|e| format!("This server doesn't offer sign-in: {e}"))?;
    manager.set_metadata(found.metadata);

    let request = AuthorizationRequest::new(redirect).with_client_name("Local Chat");
    let session = AuthorizationSession::new(manager, request)
        .await
        .map_err(|(_, e)| format!("Couldn't start the sign-in: {e}"))?;
    open(&session.auth_url)?;

    let callback = tokio::time::timeout(SIGN_IN_TIMEOUT, wait_for_callback(&listener))
        .await
        .map_err(|_| "The sign-in wasn't finished in 5 minutes".to_string())??;
    session
        .auth_manager
        .exchange_code_for_token_with_issuer(
            &callback.code,
            &callback.csrf_token,
            callback.issuer.as_deref(),
        )
        .await
        .map_err(|e| format!("The server refused the sign-in: {e}"))?;
    Ok(())
}

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>Local Chat</title>\
<body style=\"font:16px system-ui;margin:4rem auto;max-width:28rem\">\
<h1>You're signed in</h1><p>You can close this tab and go back to Local Chat.</p>";

const FAILED_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Local Chat</title>\
<body style=\"font:16px system-ui;margin:4rem auto;max-width:28rem\">\
<h1>Sign-in didn't finish</h1><p>Go back to Local Chat and try again.</p>";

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
    use std::collections::HashMap;
    use std::sync::Mutex;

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
