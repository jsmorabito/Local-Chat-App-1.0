//! How much of your Claude plan is used: the bars behind Claude Code's `/usage`
//! (docs/decisions.md, "Insights and usage"). They count every device and app on your account, so
//! they can't be worked out from this app's own log. They are asked from Anthropic with the
//! sign-in Claude Code keeps, which is only read, never changed, stored or shown.
//!
//! The endpoint isn't documented, so every field is optional: a change there leaves bars out or
//! shows a short reason, and nothing else is affected.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::Duration;

const URL: &str = "https://api.anthropic.com/api/oauth/usage";
const BETA: &str = "oauth-2025-04-20";
/// The endpoint can take close to ten seconds.
const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limit {
    /// `session`, `weekly_all`, `weekly_scoped` and so on.
    pub kind: String,
    /// The model a per-model limit is for.
    pub model: Option<String>,
    pub percent: f64,
    /// `normal`, `warning` or `critical`.
    pub severity: Option<String>,
    /// ISO 8601.
    pub resets_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlanLimits {
    /// The subscription, such as `pro` or `max`.
    pub plan: Option<String>,
    pub limits: Vec<Limit>,
}

/// A subscription sign-in is saved. Told without asking Anthropic.
#[derive(Debug, Serialize)]
pub struct SignIn {
    pub plan: Option<String>,
}

#[derive(Deserialize)]
struct Credentials {
    #[serde(rename = "claudeAiOauth")]
    oauth: Option<OAuth>,
}

#[derive(Deserialize)]
struct OAuth {
    #[serde(rename = "accessToken")]
    token: Option<String>,
    #[serde(rename = "subscriptionType")]
    plan: Option<String>,
}

#[derive(Deserialize)]
struct Answer {
    /// Each is read on its own, so one odd entry doesn't lose the others.
    limits: Option<Vec<serde_json::Value>>,
}

#[derive(Deserialize)]
struct RawLimit {
    kind: Option<String>,
    percent: Option<f64>,
    severity: Option<String>,
    resets_at: Option<String>,
    scope: Option<Scope>,
}

#[derive(Deserialize)]
struct Scope {
    model: Option<Model>,
}

#[derive(Deserialize)]
struct Model {
    display_name: Option<String>,
}

/// The token and plan in Claude Code's saved sign-in, or `None` when there is no subscription
/// sign-in in it (an API key, say).
fn sign_in_of(json: &str) -> Option<(String, Option<String>)> {
    let oauth = serde_json::from_str::<Credentials>(json).ok()?.oauth?;
    let token = oauth.token.filter(|t| !t.is_empty())?;
    Some((token, oauth.plan))
}

fn limits_of(json: &str) -> Result<Vec<Limit>, String> {
    let answer: Answer = serde_json::from_str(json)
        .map_err(|_| "Anthropic's answer wasn't in the expected form.".to_string())?;
    Ok(answer
        .limits
        .unwrap_or_default()
        .into_iter()
        .filter_map(|value| {
            let l: RawLimit = serde_json::from_value(value).ok()?;
            Some(Limit {
                kind: l.kind?,
                percent: l.percent?,
                model: l.scope.and_then(|s| s.model).and_then(|m| m.display_name),
                severity: l.severity,
                resets_at: l.resets_at,
            })
        })
        .collect())
}

/// The keychain item Claude Code keeps its sign-in in. A config folder of your own has its own
/// item, so another account's isn't read.
#[cfg(any(target_os = "macos", test))]
fn keychain_service(config_dir: Option<&str>) -> String {
    use sha2::{Digest, Sha256};

    let mut name = "Claude Code-credentials".to_string();
    if let Some(dir) = config_dir {
        name.push('-');
        for byte in Sha256::digest(dir.as_bytes()).iter().take(4) {
            name.push_str(&format!("{byte:02x}"));
        }
    }
    name
}

/// Claude Code's sign-in: on a Mac the login keychain, otherwise (or if it isn't there) a file in
/// its config folder. The keychain comes first because an old file can be left behind.
fn saved_sign_in() -> Option<String> {
    let own = std::env::var_os("CLAUDE_CONFIG_DIR");
    if let Some(found) = keychain(own.as_ref().and_then(|d| d.to_str())) {
        return Some(found);
    }
    let dir = own
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".claude")))?;
    std::fs::read_to_string(dir.join(".credentials.json")).ok()
}

/// Claude Code writes the item with `security`, so reading it the same way doesn't ask for the
/// keychain password.
#[cfg(target_os = "macos")]
fn keychain(config_dir: Option<&str>) -> Option<String> {
    let service = keychain_service(config_dir);
    let out = std::process::Command::new("/usr/bin/security")
        .args(["find-generic-password", "-s", &service, "-w"])
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8(out.stdout).ok()
}

#[cfg(not(target_os = "macos"))]
fn keychain(_config_dir: Option<&str>) -> Option<String> {
    None
}

async fn read_sign_in() -> Result<Option<(String, Option<String>)>, String> {
    let saved = tauri::async_runtime::spawn_blocking(saved_sign_in)
        .await
        .map_err(|e| e.to_string())?;
    Ok(saved.as_deref().and_then(sign_in_of))
}

/// Whether there is a subscription sign-in to ask with, and for which plan.
pub async fn sign_in() -> Result<Option<SignIn>, String> {
    Ok(read_sign_in().await?.map(|(_, plan)| SignIn { plan }))
}

fn refusal(status: u16) -> String {
    match status {
        401 => "Your Claude Code sign-in has expired. It renews when Claude Code next runs, such \
                as when you send a message with a Claude Code model."
            .into(),
        403 => "Anthropic didn't allow this Claude Code sign-in to read your plan's limits.".into(),
        429 => "Anthropic is asking to wait. Try again in a few minutes.".into(),
        status => format!("Anthropic answered with error {status}."),
    }
}

/// The plan's limits now, or `None` when Claude Code isn't signed in with a subscription.
pub async fn fetch() -> Result<Option<PlanLimits>, String> {
    let Some((token, plan)) = read_sign_in().await? else {
        return Ok(None);
    };
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        // A redirect could carry the token to another address.
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .get(URL)
        .bearer_auth(token)
        .header("anthropic-beta", BETA)
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|_| "Couldn't reach Anthropic.".to_string())?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(refusal(status));
    }
    let body = response
        .text()
        .await
        .map_err(|_| "Couldn't read Anthropic's answer.".to_string())?;
    Ok(Some(PlanLimits {
        plan,
        limits: limits_of(&body)?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
      "five_hour": { "utilization": 6.0 },
      "limits": [
        { "kind": "session", "percent": 6, "severity": "normal",
          "resets_at": "2026-06-30T12:49:59+00:00", "scope": null },
        { "kind": "weekly_scoped", "percent": 1.5, "severity": "warning", "resets_at": null,
          "scope": { "model": { "id": null, "display_name": "Sonnet" } } },
        { "percent": 3 }
      ]
    }"#;

    #[test]
    fn reads_the_limits_and_skips_ones_it_cannot_name() {
        let limits = limits_of(SAMPLE).unwrap();
        assert_eq!(limits.len(), 2);
        assert_eq!(limits[0].kind, "session");
        assert_eq!(limits[0].percent, 6.0);
        assert_eq!(limits[0].model, None);
        assert_eq!(limits[1].model.as_deref(), Some("Sonnet"));
    }

    #[test]
    fn a_changed_answer_is_empty_or_a_plain_error() {
        assert_eq!(limits_of("{}").unwrap(), vec![]);
        assert!(limits_of("not json").is_err());
    }

    #[test]
    fn one_odd_entry_or_a_null_list_loses_nothing_else() {
        let json =
            r#"{"limits":[{"kind":"session","percent":"6"},{"kind":"weekly_all","percent":2}]}"#;
        assert_eq!(limits_of(json).unwrap().len(), 1);
        assert_eq!(limits_of(r#"{"limits":null}"#).unwrap(), vec![]);
    }

    #[test]
    fn a_config_folder_of_your_own_has_its_own_keychain_item() {
        assert_eq!(keychain_service(None), "Claude Code-credentials");
        // The first 8 hex digits of the SHA-256 of "abc".
        assert_eq!(
            keychain_service(Some("abc")),
            "Claude Code-credentials-ba7816bf"
        );
    }

    #[test]
    fn a_refused_request_is_not_called_expired() {
        assert!(refusal(401).contains("expired"));
        assert!(!refusal(403).contains("expired"));
    }

    #[test]
    fn only_a_subscription_sign_in_counts() {
        let json = r#"{"claudeAiOauth":{"accessToken":"abc","subscriptionType":"max"}}"#;
        assert_eq!(sign_in_of(json), Some(("abc".into(), Some("max".into()))));
        assert_eq!(sign_in_of(r#"{"claudeAiOauth":{"accessToken":""}}"#), None);
        assert_eq!(sign_in_of(r#"{"other":1}"#), None);
    }

    /// Asks Anthropic with your own sign-in: `cargo test plan_limits -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live() {
        println!("{:#?}", fetch().await);
    }
}
