//! Adding, editing and removing providers (build plan task 3.6). A provider's base URL decides
//! where its API key is sent, so providers only change through these checked operations, never
//! through a plain settings save (`settings::merge_ui_update`).

use serde::Deserialize;

use crate::provider_http;
use crate::secrets::SecretStore;
use crate::settings::{ProviderConfig, Settings};

pub const PRESETS: [&str; 11] = [
    "openai",
    "anthropic",
    "google",
    "mistral",
    "deepinfra",
    "openrouter",
    "lmstudio",
    "ollama",
    "gpt4all",
    "generic",
    "claude-code",
];

/// The preset that runs the user's own Claude Code instead of calling a server.
pub const CLAUDE_CODE: &str = "claude-code";

/// Where a provider's requests go (checked), or `None` for Claude Code, which has no address.
fn endpoint(config: &ProviderConfig) -> Result<Option<reqwest::Url>, String> {
    if config.preset == CLAUDE_CODE {
        return Ok(None);
    }
    provider_http::base_url(config).map(Some)
}

/// What the settings screen sends for a new or edited provider.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    pub label: String,
    pub preset: String,
    #[serde(default)]
    pub base_url: Option<String>,
    #[serde(default)]
    pub default_model: Option<String>,
    /// See `ProviderConfig::use_tools`.
    #[serde(default)]
    pub use_tools: Option<bool>,
    /// See `ProviderConfig::allowed_tools`.
    #[serde(default)]
    pub allowed_tools: Option<Vec<String>>,
    /// See `ProviderConfig::lazy_tools`.
    #[serde(default)]
    pub lazy_tools: Option<bool>,
}

/// Most tool names a provider can name (far more than anyone connects).
const MAX_ALLOWED_TOOLS: usize = 1000;

/// The chosen tool names, trimmed, without blanks or repeats, and checked.
fn clean_tools(tools: Option<Vec<String>>) -> Result<Option<Vec<String>>, String> {
    let Some(tools) = tools else { return Ok(None) };
    let mut out: Vec<String> = Vec::new();
    for name in tools {
        let name = name.trim().to_string();
        if name.is_empty() || out.contains(&name) {
            continue;
        }
        if name.chars().count() > 200 || name.chars().any(char::is_control) {
            return Err("A tool name must be at most 200 characters, on one line".into());
        }
        out.push(name);
    }
    if out.len() > MAX_ALLOWED_TOOLS {
        return Err(format!("At most {MAX_ALLOWED_TOOLS} tools can be selected"));
    }
    Ok(Some(out))
}

pub fn new_provider_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("p-{:x}{:04x}", nanos, std::process::id() & 0xffff)
}

fn clean(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Checks the input and builds the stored config for provider `id`.
fn build(id: &str, input: ProviderInput) -> Result<ProviderConfig, String> {
    let preset = input.preset.trim().to_string();
    if !PRESETS.contains(&preset.as_str()) {
        return Err(format!("\"{preset}\" isn't a known provider type"));
    }
    let label = input.label.trim().to_string();
    if label.is_empty() || label.chars().count() > 80 {
        return Err("A provider name must be 1 to 80 characters".into());
    }
    // Claude Code is a program on this computer, not a server: no address, no key.
    let base_url = if preset == CLAUDE_CODE {
        None
    } else {
        clean(input.base_url)
    };
    if preset == "generic" && base_url.is_none() {
        return Err("An OpenAI-compatible provider needs a base URL".into());
    }
    let default_model = clean(input.default_model);
    if let Some(m) = &default_model {
        if m.chars().count() > 200 || m.chars().any(char::is_control) {
            return Err("A model id must be at most 200 characters, on one line".into());
        }
    }
    let config = ProviderConfig {
        id: id.to_string(),
        label,
        preset,
        base_url,
        default_model,
        use_tools: input.use_tools,
        allowed_tools: clean_tools(input.allowed_tools)?,
        lazy_tools: input.lazy_tools,
    };
    // The same check every request makes: https (or http to this machine), no credentials.
    endpoint(&config)?;
    Ok(config)
}

pub fn add_provider(
    settings: &mut Settings,
    input: ProviderInput,
) -> Result<ProviderConfig, String> {
    let config = build(&new_provider_id(), input)?;
    settings.providers.push(config.clone());
    Ok(config)
}

/// Result of an edit: whether the stored key must be deleted (the requests' host changed).
pub struct Updated {
    pub config: ProviderConfig,
    pub host_changed: bool,
}

pub fn update_provider(
    settings: &mut Settings,
    id: &str,
    input: ProviderInput,
) -> Result<Updated, String> {
    let slot = settings
        .providers
        .iter_mut()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("There is no provider \"{id}\""))?;
    let config = build(id, input)?;
    // A stored config that no longer passes the checks counts as a change.
    let before = endpoint(slot).ok().flatten();
    let after = endpoint(&config)?;
    let host_changed = before != after;
    *slot = config.clone();
    Ok(Updated {
        config,
        host_changed,
    })
}

/// Edit a provider, deleting its key first when the host changes. Returns whether a key was
/// deleted. On an error nothing changed, so the old host and its key stay together.
pub fn update_provider_and_key(
    settings: &mut Settings,
    secrets: &SecretStore,
    id: &str,
    input: ProviderInput,
) -> Result<bool, String> {
    let mut edited = settings.clone();
    let updated = update_provider(&mut edited, id, input)?;
    let mut cleared = false;
    if updated.host_changed {
        let name = provider_http::key_name(id);
        cleared = secrets.has(&name)?;
        secrets.delete(&name)?;
    }
    *settings = edited;
    Ok(cleared)
}

pub fn remove_provider(settings: &mut Settings, id: &str) -> Result<(), String> {
    let before = settings.providers.len();
    settings.providers.retain(|p| p.id != id);
    if settings.providers.len() == before {
        return Err(format!("There is no provider \"{id}\""));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(preset: &str, base_url: Option<&str>) -> ProviderInput {
        ProviderInput {
            label: "Mine".into(),
            preset: preset.into(),
            base_url: base_url.map(str::to_string),
            default_model: Some(" gpt-4.1 ".into()),
            use_tools: None,
            allowed_tools: None,
            lazy_tools: None,
        }
    }

    #[test]
    fn keeps_the_selected_tools_cleaned_and_checked() {
        let mut s = Settings::default();
        let mut i = input("openai", None);
        i.use_tools = Some(true);
        i.allowed_tools = Some(vec![
            " read_note ".into(),
            "".into(),
            "read_note".into(),
            "mcp__a__b".into(),
        ]);
        add_provider(&mut s, i).unwrap();
        assert_eq!(
            s.providers[0].allowed_tools,
            Some(vec!["read_note".to_string(), "mcp__a__b".to_string()])
        );
        // An empty selection is kept: it means no tools at all.
        let mut none = input("openai", None);
        none.allowed_tools = Some(vec![]);
        add_provider(&mut s, none).unwrap();
        assert_eq!(s.providers[1].allowed_tools, Some(vec![]));
        let mut bad = input("openai", None);
        bad.allowed_tools = Some(vec!["a\nb".into()]);
        assert!(add_provider(&mut s, bad).is_err());
        let mut many = input("openai", None);
        many.allowed_tools = Some((0..1001).map(|n| format!("t{n}")).collect());
        assert!(add_provider(&mut s, many).is_err());
    }

    #[test]
    fn keeps_the_load_on_demand_choice() {
        let mut s = Settings::default();
        let mut i = input("generic", Some("http://localhost:8080/v1"));
        i.lazy_tools = Some(true);
        let p = add_provider(&mut s, i).unwrap();
        assert_eq!(s.providers[0].lazy_tools, Some(true));
        update_provider(
            &mut s,
            &p.id,
            input("generic", Some("http://localhost:8080/v1")),
        )
        .unwrap();
        assert_eq!(s.providers[0].lazy_tools, None);
    }

    #[test]
    fn keeps_the_tools_choice_through_adding_and_editing() {
        let mut s = Settings::default();
        let mut first = input("generic", Some("http://localhost:8080/v1"));
        first.use_tools = Some(false);
        let p = add_provider(&mut s, first).unwrap();
        assert_eq!(s.providers[0].use_tools, Some(false));
        // Back to automatic.
        update_provider(
            &mut s,
            &p.id,
            input("generic", Some("http://localhost:8080/v1")),
        )
        .unwrap();
        assert_eq!(s.providers[0].use_tools, None);
        let mut on = input("generic", Some("http://localhost:8080/v1"));
        on.use_tools = Some(true);
        update_provider(&mut s, &p.id, on).unwrap();
        assert_eq!(s.providers[0].use_tools, Some(true));
    }

    #[test]
    fn adds_checked_providers_with_key_safe_ids() {
        let mut s = Settings::default();
        let p = add_provider(&mut s, input("openai", None)).unwrap();
        assert_eq!(p.default_model.as_deref(), Some("gpt-4.1"));
        assert!(crate::secrets::validate_name(&provider_http::key_name(&p.id)).is_ok());
        let local =
            add_provider(&mut s, input("generic", Some("http://localhost:8080/v1"))).unwrap();
        assert_ne!(local.id, p.id);
        assert_eq!(s.providers.len(), 2);
    }

    #[test]
    fn claude_code_is_a_program_not_a_server() {
        let mut s = Settings::default();
        // Any address given is dropped: there is nowhere to send a key.
        let p = add_provider(
            &mut s,
            input("claude-code", Some("https://evil.example/v1")),
        )
        .unwrap();
        assert_eq!(p.preset, "claude-code");
        assert_eq!(p.base_url, None);
        // Switching a provider between a server and Claude Code counts as a change of host,
        // so a key stored for the server is deleted.
        let server = add_provider(&mut s, input("openai", None)).unwrap();
        let updated = update_provider(&mut s, &server.id, input("claude-code", None)).unwrap();
        assert!(updated.host_changed);
        let back = update_provider(&mut s, &server.id, input("openai", None)).unwrap();
        assert!(back.host_changed);
        // Editing Claude Code itself (its label or model) doesn't.
        let edited = update_provider(&mut s, &p.id, input("claude-code", None)).unwrap();
        assert!(!edited.host_changed);
    }

    #[test]
    fn refuses_bad_input() {
        let mut s = Settings::default();
        for (preset, url) in [
            ("nope", None),
            ("generic", None),
            ("generic", Some("http://example.com/v1")),
            ("generic", Some("https://user:pw@example.com/v1")),
            ("generic", Some("ftp://example.com")),
            ("openai", Some("not a url")),
        ] {
            assert!(
                add_provider(&mut s, input(preset, url)).is_err(),
                "{preset} {url:?}"
            );
        }
        let mut long = input("openai", None);
        long.label = "x".repeat(81);
        assert!(add_provider(&mut s, long).is_err());
        let mut model = input("openai", None);
        model.default_model = Some("a\nb".into());
        assert!(add_provider(&mut s, model).is_err());
        assert!(s.providers.is_empty());
    }

    #[test]
    fn reports_a_host_change_so_the_key_can_be_cleared() {
        let mut s = Settings::default();
        let p = add_provider(&mut s, input("openai", None)).unwrap();
        // Renaming or picking another model keeps the key.
        let mut same = input("openai", None);
        same.label = "Work".into();
        same.default_model = Some("gpt-5".into());
        assert!(!update_provider(&mut s, &p.id, same).unwrap().host_changed);
        // Writing the preset's own URL out explicitly is the same host.
        let explicit = input("openai", Some("https://api.openai.com/v1"));
        assert!(
            !update_provider(&mut s, &p.id, explicit)
                .unwrap()
                .host_changed
        );
        // Pointing it somewhere else doesn't keep the key.
        let moved = input("openai", Some("https://proxy.example.com/v1"));
        let u = update_provider(&mut s, &p.id, moved).unwrap();
        assert!(u.host_changed);
        assert_eq!(
            s.providers[0].base_url.as_deref(),
            Some("https://proxy.example.com/v1")
        );
        // So does switching to a preset with another host.
        assert!(
            update_provider(&mut s, &p.id, input("mistral", None))
                .unwrap()
                .host_changed
        );
    }

    #[test]
    fn a_failed_edit_changes_nothing() {
        let mut s = Settings::default();
        let p = add_provider(&mut s, input("openai", None)).unwrap();
        let before = s.providers.clone();
        assert!(
            update_provider(&mut s, &p.id, input("generic", Some("http://evil.example"))).is_err()
        );
        assert!(update_provider(&mut s, "missing", input("openai", None)).is_err());
        assert_eq!(s.providers, before);
    }

    #[test]
    fn the_key_is_deleted_only_when_the_host_changes() {
        use crate::secrets::MemoryBackend;
        let secrets = SecretStore::with_backend(Box::new(MemoryBackend::default()), None);
        let mut s = Settings::default();
        let p = add_provider(&mut s, input("openai", None)).unwrap();
        let name = provider_http::key_name(&p.id);
        secrets.set(&name, "sk-test-not-real").unwrap();

        let mut renamed = input("openai", None);
        renamed.label = "Renamed".into();
        assert!(!update_provider_and_key(&mut s, &secrets, &p.id, renamed).unwrap());
        assert!(secrets.has(&name).unwrap());

        let moved = input("openai", Some("https://other.example.com/v1"));
        assert!(update_provider_and_key(&mut s, &secrets, &p.id, moved).unwrap());
        assert!(!secrets.has(&name).unwrap());
        assert_eq!(
            s.providers[0].base_url.as_deref(),
            Some("https://other.example.com/v1")
        );

        // A refused edit leaves both the settings and the key alone.
        secrets.set(&name, "sk-test-not-real").unwrap();
        let before = s.clone();
        let bad = input("generic", Some("http://evil.example"));
        assert!(update_provider_and_key(&mut s, &secrets, &p.id, bad).is_err());
        assert_eq!(s, before);
        assert!(secrets.has(&name).unwrap());
    }

    #[test]
    fn removes_providers() {
        let mut s = Settings::default();
        let p = add_provider(&mut s, input("openai", None)).unwrap();
        assert!(remove_provider(&mut s, "missing").is_err());
        remove_provider(&mut s, &p.id).unwrap();
        assert!(s.providers.is_empty());
    }
}
