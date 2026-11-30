//! OAuth device sign-in (RFC 8628), for services that don't let an app register itself during
//! sign-in the way `mcp_oauth` needs: GitHub. The app is registered with the service once, and
//! its client ID is in the catalog; no client secret is involved.
//!
//! 1. `start` asks the service for a code; the user enters it on the service's page.
//! 2. `wait_for_token` polls until they approve it (or decline, or the code expires).
//!
//! The addresses and client ID come from the app's own catalog, never from the webview, and the
//! token stays in Rust: it goes straight into the MCP server's stored header.

use serde::{Deserialize, Serialize};
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Notify;

/// From the catalog entry's `needs.device`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceConfig {
    #[serde(default)]
    pub client_id: String,
    pub code_url: String,
    pub token_url: String,
    #[serde(default)]
    pub scope: String,
}

impl DeviceConfig {
    /// Set up only once the app has been registered with the service.
    pub fn ready(&self) -> bool {
        !self.client_id.trim().is_empty()
    }
}

/// What the service hands back to start with.
#[derive(Debug, Clone, Deserialize)]
pub struct Started {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    #[serde(default = "default_expiry")]
    pub expires_in: u64,
    #[serde(default = "default_interval")]
    pub interval: u64,
}

fn default_expiry() -> u64 {
    900
}
fn default_interval() -> u64 {
    5
}

/// What the card shows: the code and where to enter it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
}

impl From<&Started> for Shown {
    fn from(s: &Started) -> Self {
        Self {
            user_code: s.user_code.clone(),
            verification_uri: s.verification_uri.clone(),
            expires_in: s.expires_in,
        }
    }
}

/// One answer from the token endpoint.
#[derive(Debug, PartialEq, Eq)]
pub enum Poll {
    Pending,
    SlowDown,
    Token(String),
    Failed(String),
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

pub fn parse_token_reply(body: &str) -> Poll {
    let Ok(reply) = serde_json::from_str::<TokenReply>(body) else {
        return Poll::Failed("The sign-in service sent an answer the app couldn't read".into());
    };
    if let Some(token) = reply.access_token.filter(|t| !t.is_empty()) {
        return Poll::Token(token);
    }
    match reply.error.as_deref() {
        Some("authorization_pending") => Poll::Pending,
        Some("slow_down") => Poll::SlowDown,
        Some("expired_token") => Poll::Failed("The code expired before it was entered".into()),
        Some("access_denied") => Poll::Failed("The sign-in was declined".into()),
        // GitHub's answer to a client ID it doesn't know.
        Some("Not Found") => Poll::Failed(
            "The service doesn't recognise this app's client ID. Check the one in the catalog"
                .into(),
        ),
        Some("device_flow_disabled") => Poll::Failed(
            "Device sign-in is turned off for this app in its developer settings".into(),
        ),
        Some(other) => Poll::Failed(
            reply
                .error_description
                .unwrap_or_else(|| format!("The sign-in failed ({other})")),
        ),
        None => Poll::Failed("The sign-in service gave no token".into()),
    }
}

pub fn parse_started(body: &str) -> Result<Started, String> {
    if let Ok(started) = serde_json::from_str::<Started>(body) {
        return Ok(started);
    }
    match parse_token_reply(body) {
        Poll::Failed(e) => Err(e),
        _ => Err("The sign-in service didn't give a code".into()),
    }
}

/// `application/x-www-form-urlencoded`, by way of a URL's query.
fn form(pairs: &[(&str, &str)]) -> String {
    reqwest::Url::parse_with_params("http://form.invalid/", pairs)
        .ok()
        .and_then(|u| u.query().map(str::to_string))
        .unwrap_or_default()
}

async fn post(http: &reqwest::Client, url: &str, body: String) -> Result<String, String> {
    let response = http
        .post(url)
        .header("Accept", "application/json")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .timeout(Duration::from_secs(30))
        .body(body)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach the sign-in service: {e}"))?;
    response
        .text()
        .await
        .map_err(|e| format!("Couldn't read the sign-in service's answer: {e}"))
}

pub async fn start(http: &reqwest::Client, cfg: &DeviceConfig) -> Result<Started, String> {
    let body = form(&[("client_id", &cfg.client_id), ("scope", &cfg.scope)]);
    parse_started(&post(http, &cfg.code_url, body).await?)
}

pub async fn poll_once(
    http: &reqwest::Client,
    cfg: &DeviceConfig,
    device_code: &str,
) -> Result<Poll, String> {
    let body = form(&[
        ("client_id", &cfg.client_id),
        ("device_code", device_code),
        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
    ]);
    Ok(parse_token_reply(&post(http, &cfg.token_url, body).await?))
}

/// Ask again every `interval` until there's a token, an error, the code expires, or `cancel`.
/// `poll` is one request; `unit` is one second (shorter in tests).
pub async fn wait_for_token<F, Fut>(
    started: &Started,
    cancel: Arc<Notify>,
    unit: Duration,
    mut poll: F,
) -> Result<String, String>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<Poll, String>>,
{
    let deadline = tokio::time::Instant::now() + unit * started.expires_in as u32;
    let mut interval = started.interval.max(1);
    loop {
        tokio::select! {
            _ = cancel.notified() => return Err("Cancelled".into()),
            _ = tokio::time::sleep(unit * interval as u32) => {}
        }
        if tokio::time::Instant::now() >= deadline {
            return Err("The code expired before it was entered".into());
        }
        // A request that didn't get through (a network blip, a timeout) is tried again next
        // time; only the service's own answer or the deadline ends the wait.
        let Ok(answer) = poll().await else {
            continue;
        };
        match answer {
            Poll::Token(token) => return Ok(token),
            Poll::Pending => {}
            // The service wants it slower: 5 more seconds each time (RFC 8628 §3.5).
            Poll::SlowDown => interval += 5,
            Poll::Failed(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn started(expires_in: u64) -> Started {
        Started {
            device_code: "dc".into(),
            user_code: "WDJB-MJHT".into(),
            verification_uri: "https://github.com/login/device".into(),
            expires_in,
            interval: 1,
        }
    }

    #[test]
    fn reads_the_services_answers() {
        assert_eq!(
            parse_token_reply(r#"{"access_token":"gho_x","token_type":"bearer"}"#),
            Poll::Token("gho_x".into())
        );
        assert_eq!(
            parse_token_reply(r#"{"error":"authorization_pending"}"#),
            Poll::Pending
        );
        assert_eq!(
            parse_token_reply(r#"{"error":"slow_down","interval":10}"#),
            Poll::SlowDown
        );
        assert!(
            matches!(parse_token_reply(r#"{"error":"access_denied"}"#), Poll::Failed(e) if e.contains("declined"))
        );
        assert!(matches!(parse_token_reply("<html>"), Poll::Failed(_)));

        let s = parse_started(r#"{"device_code":"d","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":899,"interval":5}"#).unwrap();
        assert_eq!((s.user_code.as_str(), s.interval), ("ABCD-1234", 5));
        let e = parse_started(r#"{"error":"Not Found"}"#).unwrap_err();
        assert!(e.contains("client ID"));
        let e = parse_started(r#"{"error":"device_flow_disabled"}"#).unwrap_err();
        assert!(e.contains("turned off"));
        let e = parse_started(r#"{"error":"incorrect_client_credentials","error_description":"The client_id is not valid."}"#).unwrap_err();
        assert_eq!(e, "The client_id is not valid.");
    }

    #[test]
    fn encodes_the_form() {
        assert_eq!(
            form(&[("scope", "repo read:org"), ("grant_type", "urn:x:y")]),
            "scope=repo+read%3Aorg&grant_type=urn%3Ax%3Ay"
        );
    }

    #[tokio::test]
    async fn waits_while_pending_and_slows_down_when_asked() {
        let answers = Mutex::new(vec![
            Poll::Token("gho_ok".into()),
            Poll::SlowDown,
            Poll::Pending,
        ]);
        let asked = Mutex::new(0);
        let token = wait_for_token(
            &started(900),
            Arc::new(Notify::new()),
            Duration::from_millis(1),
            || {
                *asked.lock().unwrap() += 1;
                let next = answers.lock().unwrap().pop().unwrap();
                async move { Ok(next) }
            },
        )
        .await;
        assert_eq!(token.unwrap(), "gho_ok");
        assert_eq!(*asked.lock().unwrap(), 3);
    }

    #[tokio::test]
    async fn keeps_waiting_when_a_request_fails() {
        let answers = Mutex::new(vec![
            Ok(Poll::Token("gho_ok".into())),
            Err("Couldn't reach the sign-in service: timed out".to_string()),
            Ok(Poll::Pending),
        ]);
        let token = wait_for_token(
            &started(900),
            Arc::new(Notify::new()),
            Duration::from_millis(1),
            || {
                let next = answers.lock().unwrap().pop().unwrap();
                async move { next }
            },
        )
        .await;
        assert_eq!(token.unwrap(), "gho_ok");
    }

    #[tokio::test]
    async fn stops_on_a_refusal_an_expiry_or_cancel() {
        let unit = Duration::from_millis(1);
        let declined = wait_for_token(&started(900), Arc::new(Notify::new()), unit, || async {
            Ok(Poll::Failed("The sign-in was declined".into()))
        })
        .await;
        assert_eq!(declined.unwrap_err(), "The sign-in was declined");

        let expired = wait_for_token(&started(3), Arc::new(Notify::new()), unit, || async {
            Ok(Poll::Pending)
        })
        .await;
        assert!(expired.unwrap_err().contains("expired"));

        let cancel = Arc::new(Notify::new());
        cancel.notify_one();
        let cancelled = wait_for_token(&started(900), cancel, Duration::from_secs(5), || async {
            Ok(Poll::Pending)
        })
        .await;
        assert_eq!(cancelled.unwrap_err(), "Cancelled");
    }
}
