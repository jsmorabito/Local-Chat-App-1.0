//! Connects Claude Code's tool calls to the permission gate. This is the [`ToolBackend`] the
//! bridge uses: every call Claude Code makes runs through the same gate as a call from any other
//! provider, for the chat it belongs to, in that chat's permission mode. So hard limits, approvals
//! (shown in the app), plan mode and bypass all behave as they do everywhere else.
//!
//! One thing differs: with other providers the app passes each result through its secret
//! redaction before the model sees it. Claude Code would otherwise receive results directly, so
//! each result goes to the webview for redaction first, and is withheld if that can't be done.

use crate::gate;
use crate::mcp_bridge::{ToolBackend, ToolReply, ToolSpec};
use crate::tool_loading;
use crate::AppState;
use async_trait::async_trait;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Event asking the webview to redact a tool result (payload: `RedactRequest`).
pub const REDACT_REQUESTED: &str = "claude-code-redact";
/// How long the window has to redact a result before it is withheld.
const REDACT_TIMEOUT: Duration = Duration::from_secs(10);

/// How a denial and a block read to Claude Code. The app reads them back to show the right
/// status on the call (`claudeCode*` in `packages/providers/src/claude-code.ts`).
pub const DENIED: &str = "Denied by the user";
pub const BLOCKED: &str = "Blocked by Interfacer's safety rules";
pub const CANCELLED: &str = "Cancelled.";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RedactRequest {
    request_id: String,
    id: String,
    text: String,
}

/// Modes a call may run in. Auto needs the app's own reviewer, which only the chat window runs,
/// so it runs as Manual here; anything unknown is Manual too.
pub fn safe_mode(mode: &str) -> &str {
    match mode {
        "manual" | "accept-edits" | "plan" | "bypass" => mode,
        _ => "manual",
    }
}

/// What Claude Code is told about the gate's decision.
pub fn reply_for(outcome: gate::Outcome) -> ToolReply {
    let said = |prefix: &str, reason: Option<String>| match reason.filter(|r| !r.trim().is_empty())
    {
        Some(r) => format!("{prefix}: {r}"),
        None => format!("{prefix}."),
    };
    match outcome.status {
        gate::OutcomeStatus::Ok => ToolReply {
            text: outcome.result.unwrap_or_default(),
            is_error: false,
        },
        gate::OutcomeStatus::Error => ToolReply {
            text: outcome
                .result
                .or(outcome.reason)
                .unwrap_or_else(|| "The tool failed.".into()),
            is_error: true,
        },
        gate::OutcomeStatus::Denied => ToolReply {
            text: said(DENIED, outcome.reason),
            is_error: true,
        },
        gate::OutcomeStatus::Blocked => ToolReply {
            text: said(BLOCKED, outcome.reason),
            is_error: true,
        },
        gate::OutcomeStatus::Cancelled => ToolReply {
            text: CANCELLED.into(),
            is_error: true,
        },
    }
}

/// The tools Claude Code is offered for a chat: every tool, or with connector tools held back
/// (`tool_loading`), the app's own, the connectors the chat has used and `load_tools` with
/// `use_tool`.
pub fn offered<R: Runtime>(app: &AppHandle<R>, chat_key: &str) -> Vec<gate::ToolInfo> {
    let mut all = crate::visible_tools(app, Some(chat_key)).unwrap_or_default();
    // Claude Code keeps its own task list; a second one would only confuse it.
    all.retain(|t| t.name != crate::todo::NAME);
    let state = app.state::<AppState>();
    let mode = crate::lock(&state.settings)
        .ok()
        .and_then(|s| s.load().ok())
        .map(|l| l.settings.tools.tool_loading)
        .unwrap_or_default();
    if !tool_loading::engaged(mode, &all) {
        return all;
    }
    let loaded = crate::lock(&state.loaded_connectors)
        .ok()
        .and_then(|m| m.get(chat_key).cloned())
        .unwrap_or_default();
    tool_loading::exposed(all, &loaded)
}

/// What a call to `load_tools` or `use_tool` turns into.
enum Unwrapped {
    /// Answered here, without the gate.
    Reply(ToolReply),
    /// The real tool to run through the gate, and the connector to remember for this chat if
    /// the call works.
    Call(String, Value, Option<String>),
}

pub struct GateBackend<R: Runtime = tauri::Wry> {
    app: AppHandle<R>,
    chat_key: String,
    mode: String,
    request_id: String,
    /// Every call this reply made, so the ones still waiting can be cancelled.
    issued: Mutex<Vec<String>>,
    count: AtomicU64,
    redact_timeout: Duration,
}

impl<R: Runtime> GateBackend<R> {
    pub fn new(app: AppHandle<R>, chat_key: String, mode: &str, request_id: String) -> Self {
        Self {
            app,
            chat_key,
            mode: safe_mode(mode).to_string(),
            request_id,
            issued: Mutex::new(Vec::new()),
            count: AtomicU64::new(0),
            redact_timeout: REDACT_TIMEOUT,
        }
    }

    fn remember(&self, connectors: BTreeSet<String>) {
        if connectors.is_empty() {
            return;
        }
        let state = self.app.state::<AppState>();
        let mut map = match crate::lock(&state.loaded_connectors) {
            Ok(map) => map,
            Err(_) => return,
        };
        map.entry(self.chat_key.clone())
            .or_default()
            .extend(connectors);
    }

    fn unwrap_loading(&self, name: &str, input: Value) -> Unwrapped {
        if name != tool_loading::LOAD_TOOLS && name != tool_loading::USE_TOOL {
            return Unwrapped::Call(name.to_string(), input, None);
        }
        let all = crate::visible_tools(&self.app, Some(&self.chat_key)).unwrap_or_default();
        let error = |text: String| {
            Unwrapped::Reply(ToolReply {
                text,
                is_error: true,
            })
        };
        if name == tool_loading::LOAD_TOOLS {
            let names: Vec<String> = match input.get("names") {
                Some(Value::Array(a)) => a
                    .iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect(),
                Some(Value::String(s)) => vec![s.clone()],
                _ => Vec::new(),
            };
            // A connector is remembered for the chat's next replies once one of its tools has
            // run, not when its definitions are only read.
            let (text, _) = tool_loading::load(&all, &names);
            return Unwrapped::Reply(ToolReply {
                text,
                is_error: false,
            });
        }
        let Some(real) = input.get("name").and_then(Value::as_str) else {
            return error("use_tool needs the name of the tool to run.".into());
        };
        // Only a tool this chat could have been offered runs.
        let Some(tool) = all.iter().find(|t| t.name == real) else {
            return error(format!(
                "There is no tool called {real}. Use the names load_tools gave you."
            ));
        };
        let connector = tool_loading::connector_of(&tool.name).map(str::to_string);
        let inner = input.get("input").cloned().unwrap_or_else(|| json!({}));
        Unwrapped::Call(tool.name.clone(), inner, connector)
    }

    /// Asks the webview to redact `text` and waits briefly for the answer.
    async fn redact(&self, text: String) -> Result<String, String> {
        let state = self.app.state::<AppState>();
        let id = format!(
            "{}-r{}",
            self.request_id,
            self.count.fetch_add(1, Ordering::SeqCst)
        );
        let (tx, rx) = tokio::sync::oneshot::channel();
        state
            .redactions
            .lock()
            .map_err(|_| "internal lock poisoned".to_string())?
            .insert(id.clone(), tx);
        let sent = self.app.emit(
            REDACT_REQUESTED,
            RedactRequest {
                request_id: self.request_id.clone(),
                id: id.clone(),
                text,
            },
        );
        if let Err(e) = sent {
            let _ = state.redactions.lock().map(|mut m| m.remove(&id));
            return Err(e.to_string());
        }
        match tokio::time::timeout(self.redact_timeout, rx).await {
            Ok(Ok(redacted)) => Ok(redacted),
            _ => {
                let _ = state.redactions.lock().map(|mut m| m.remove(&id));
                Err("no answer from the window".into())
            }
        }
    }
}

#[async_trait]
impl<R: Runtime> ToolBackend for GateBackend<R> {
    async fn list(&self) -> Vec<ToolSpec> {
        offered(&self.app, &self.chat_key)
            .into_iter()
            .map(|t| ToolSpec {
                name: t.name,
                description: t.description,
                input_schema: t.input_schema,
            })
            .collect()
    }

    async fn call(&self, name: &str, input: Value) -> ToolReply {
        // `load_tools` and `use_tool` stand in for connector tools held back from the list
        // (`tool_loading`); a call through `use_tool` runs under the tool's real name.
        let (name, input, connector) = match self.unwrap_loading(name, input) {
            Unwrapped::Reply(reply) => return reply,
            Unwrapped::Call(name, input, connector) => (name, input, connector),
        };
        let name = name.as_str();
        let n = self.count.fetch_add(1, Ordering::SeqCst);
        let invocation_id = format!("cc-{}-{n}", self.request_id);
        if let Ok(mut issued) = self.issued.lock() {
            issued.push(invocation_id.clone());
        }
        let outcome = crate::run_tool_call(
            &self.app,
            gate::CallRequest {
                invocation_id,
                chat_key: self.chat_key.clone(),
                mode: self.mode.clone(),
                name: name.to_string(),
                input,
            },
        )
        .await;
        let mut reply = match outcome {
            Ok(o) => reply_for(o),
            Err(e) => {
                return ToolReply {
                    text: e,
                    is_error: true,
                }
            }
        };
        if !reply.is_error {
            if let Some(c) = connector {
                self.remember(BTreeSet::from([c]));
            }
        }
        if !reply.text.is_empty() {
            let fitted = fit_for_claude_code(std::mem::take(&mut reply.text));
            match self.redact(fitted).await {
                Ok(text) => reply.text = text,
                Err(why) => {
                    return ToolReply {
                        text: format!(
                            "Interfacer couldn't check this result for secrets, so it wasn't shared ({why})."
                        ),
                        is_error: true,
                    }
                }
            }
        }
        reply
    }

    fn cancel_all(&self) {
        let state = self.app.state::<AppState>();
        if let Ok(issued) = self.issued.lock() {
            for id in issued.iter() {
                state.gate.cancel(id);
            }
        }
    }
}

/// The most of a tool result Claude Code is given, in characters. Claude Code doesn't pass a
/// larger MCP result to the model: it saves it to a file and tells the model to read that file,
/// which it can't here (its own tools are off). It kept 40,000 characters inline and saved 60,000
/// to a file when tried; this leaves a margin.
pub const RESULT_LIMIT: usize = 36_000;

/// A tool result Claude Code can show its model. A JSON result that's too long is first slimmed
/// (API results are mostly links and ids the model has no use for); one still too long is cut,
/// with a note, so the model always sees real content and knows it's partial.
pub fn fit_for_claude_code(text: String) -> String {
    if text.chars().count() <= RESULT_LIMIT {
        return text;
    }
    let (text, slimmed) = match serde_json::from_str::<Value>(&text) {
        Ok(mut v) => {
            slim(&mut v);
            match serde_json::to_string(&v) {
                Ok(t) => (t, true),
                Err(_) => (text, false),
            }
        }
        Err(_) => (text, false),
    };
    let total = text.chars().count();
    if total <= RESULT_LIMIT {
        return text;
    }
    let kept: String = text.chars().take(RESULT_LIMIT).collect();
    // The total is of what was cut, so the share the model reports is right.
    let what = if slimmed {
        "characters (after dropping API links and ids)"
    } else {
        "characters"
    };
    format!(
        "{kept}\n\n[Interfacer cut this result to its first {RESULT_LIMIT} of {total} {what}. Tell the user it's partial, or ask the tool for fewer results to see the rest.]"
    )
}

/// Drops what API results carry for machines rather than readers: API links (`*_url`, but not
/// `html_url`), node ids and empty values.
fn slim(v: &mut Value) {
    match v {
        Value::Object(map) => {
            map.retain(|k, val| {
                let link = k.ends_with("_url") && k != "html_url";
                let id = k == "node_id" || k == "gravatar_id";
                let empty = val.is_null()
                    || val.as_str() == Some("")
                    || val.as_array().is_some_and(|a| a.is_empty())
                    || val.as_object().is_some_and(|o| o.is_empty());
                !(link || id || empty)
            });
            for val in map.values_mut() {
                slim(val);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(slim),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use gate::{Outcome, OutcomeStatus};

    fn outcome(status: OutcomeStatus, result: Option<&str>, reason: Option<&str>) -> Outcome {
        Outcome {
            status,
            result: result.map(str::to_string),
            reason: reason.map(str::to_string),
            review: None,
            fallback: false,
        }
    }

    #[test]
    fn only_the_four_modes_a_chat_can_choose_pass_through() {
        for m in ["manual", "accept-edits", "plan", "bypass"] {
            assert_eq!(safe_mode(m), m);
        }
        // Auto needs the chat window's reviewer, so it runs as Manual; so does anything odd.
        for m in ["auto", "", "BYPASS", "manual; rm"] {
            assert_eq!(safe_mode(m), "manual", "{m}");
        }
    }

    #[test]
    fn each_gate_decision_tells_claude_code_what_happened() {
        let ok = reply_for(outcome(OutcomeStatus::Ok, Some("done"), None));
        assert_eq!((ok.text.as_str(), ok.is_error), ("done", false));
        let err = reply_for(outcome(OutcomeStatus::Error, Some("no such note"), None));
        assert_eq!((err.text.as_str(), err.is_error), ("no such note", true));
        let denied = reply_for(outcome(OutcomeStatus::Denied, None, Some("not now")));
        assert_eq!(denied.text, "Denied by the user: not now");
        assert!(denied.is_error);
        let denied_bare = reply_for(outcome(OutcomeStatus::Denied, None, None));
        assert_eq!(denied_bare.text, "Denied by the user.");
        let blocked = reply_for(outcome(
            OutcomeStatus::Blocked,
            None,
            Some("it's in .obsidian"),
        ));
        assert_eq!(
            blocked.text,
            "Blocked by Interfacer's safety rules: it's in .obsidian"
        );
        let cancelled = reply_for(outcome(OutcomeStatus::Cancelled, None, None));
        assert_eq!(cancelled.text, CANCELLED);
        assert!(cancelled.is_error);
        // A tool with nothing to say still succeeds.
        assert_eq!(reply_for(outcome(OutcomeStatus::Ok, None, None)).text, "");
    }

    // The glue to the permission gate, with a mock app standing in for the window.
    use crate::mcp::McpManager;
    use crate::pathguard::PathGuard;
    use crate::secrets::SecretStore;
    use crate::settings::{Library, Settings, SettingsStore};
    use serde_json::json;
    use std::path::PathBuf;
    use std::sync::Arc;
    use tauri::test::{mock_app, MockRuntime};
    use tauri::Listener;

    struct World {
        app: tauri::App<MockRuntime>,
        /// Keeps the folders alive.
        tmp: tempfile::TempDir,
        library: PathBuf,
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let library = tmp.path().join("Vault");
        std::fs::create_dir_all(&config).unwrap();
        std::fs::create_dir_all(library.join(".obsidian")).unwrap();
        std::fs::write(library.join("Launch.md"), "The launch code is ALPHA-9.").unwrap();
        std::fs::write(library.join(".obsidian/app.json"), "{}").unwrap();
        std::fs::create_dir_all(library.join("LLM Chats")).unwrap();
        std::fs::write(
            library.join("LLM Chats/rome.md"),
            "---\ntype: Chat\ntitle: \"Rome trip\"\nupdated: \"2026-10-16T09:00:00Z\"\n---\n\n## User\n\nWhere should we eat near the Pantheon?\n",
        )
        .unwrap();
        let store = SettingsStore::new(&config);
        let mut settings = Settings::default();
        settings.libraries.push(Library {
            id: "v".into(),
            label: "Vault".into(),
            path: library.to_string_lossy().into_owned(),
            role: Default::default(),
        });
        store.save(&settings).unwrap();
        let mut guard = PathGuard::new(vec![config.clone()]);
        guard.add_root("v", &library).unwrap();
        let mcp = McpManager::new();
        // Not built yet: the first `search_chats` call has to build it.
        let search: std::sync::Arc<Mutex<crate::search::SearchIndex>> = Default::default();
        let mut gate = gate::Gate::default();
        gate.set_dynamic(mcp.clone());
        for tool in crate::vault_tools::vault_tools() {
            gate.register(tool);
        }
        gate.register(Box::new(crate::chat_search::SearchChats(search.clone())));
        for tool in crate::code_tools::tools() {
            gate.register(tool);
        }
        let app = mock_app();
        app.manage(AppState {
            settings: Mutex::new(store),
            settings_warnings: Mutex::new(vec![]),
            secrets: SecretStore::choose(Err("test".into()), &config),
            guard: Mutex::new(guard),
            library_problems: Mutex::new(vec![]),
            watcher: Mutex::new(None),
            http: crate::provider_http::client(),
            gate,
            browser: crate::browser::BrowserHost::new(&config),
            mcp,
            mcp_found: Mutex::new(Default::default()),
            search,
            requests: Mutex::new(Default::default()),
            voice: crate::voice::VoiceState::default(),
            redactions: Mutex::new(Default::default()),
            offers: Default::default(),
            loaded_connectors: Default::default(),
            device: Default::default(),
            procs: Default::default(),
        });
        World { app, tmp, library }
    }

    fn backend(w: &World, mode: &str) -> GateBackend<MockRuntime> {
        GateBackend::new(
            w.app.handle().clone(),
            "v/chat.md".into(),
            mode,
            "req".into(),
        )
    }

    /// The window: redacts what it is asked to, the way the chat's redaction would.
    fn window_redacts(w: &World, hide: &'static str) {
        let handle = w.app.handle().clone();
        w.app.listen(REDACT_REQUESTED, move |event| {
            let v: Value = serde_json::from_str(event.payload()).unwrap();
            let id = v["id"].as_str().unwrap().to_string();
            let text = v["text"].as_str().unwrap().replace(hide, "[hidden]");
            let state = handle.state::<AppState>();
            let tx = state.redactions.lock().unwrap().remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(text);
            }
        });
    }

    #[test]
    fn auto_runs_as_manual_for_claude_code() {
        let w = world();
        assert_eq!(backend(&w, "auto").mode, "manual");
        assert_eq!(backend(&w, "accept-edits").mode, "accept-edits");
    }

    #[tokio::test]
    async fn lists_the_gates_tools_without_the_shell_until_it_is_turned_on() {
        let w = world();
        let names: Vec<String> = backend(&w, "manual")
            .list()
            .await
            .into_iter()
            .map(|t| t.name)
            .collect();
        for expected in ["read_note", "search_notes", "create_note", "edit_note"] {
            assert!(
                names.contains(&expected.to_string()),
                "{expected} in {names:?}"
            );
        }
        assert!(!names.contains(&"run_command".to_string()));
    }

    #[tokio::test]
    async fn search_chats_builds_the_index_on_its_first_call() {
        let w = world();
        window_redacts(&w, "never-present");
        assert!(!w.app.state::<AppState>().search.lock().unwrap().is_built());
        let reply = backend(&w, "manual")
            .call("search_chats", json!({"query": "pantheon"}))
            .await;
        assert!(!reply.is_error, "{}", reply.text);
        assert!(reply.text.contains("Rome trip"), "{}", reply.text);
        // Only chats: the vault's plain note is not in it.
        let none = backend(&w, "manual")
            .call("search_chats", json!({"query": "ALPHA-9"}))
            .await;
        assert!(none.text.starts_with("No chats match"), "{}", none.text);
    }

    #[tokio::test]
    async fn a_call_runs_through_the_gate_and_the_window_redacts_its_result() {
        let w = world();
        window_redacts(&w, "ALPHA-9");
        let reply = backend(&w, "manual")
            .call("read_note", json!({"path": "Launch"}))
            .await;
        assert!(!reply.is_error, "{}", reply.text);
        assert!(reply.text.contains("[hidden]"), "{}", reply.text);
        assert!(
            !reply.text.contains("ALPHA-9"),
            "the secret reached Claude Code: {}",
            reply.text
        );
    }

    #[test]
    fn results_are_fitted_to_what_claude_code_shows_its_model() {
        // Short results pass untouched.
        assert_eq!(fit_for_claude_code("hello".into()), "hello");

        // A long JSON result loses its API links and ids, and keeps what a reader needs.
        let repo = |i: usize| {
            let mut r = json!({
                "name": format!("repo-{i}"), "html_url": format!("https://github.com/me/repo-{i}"),
                "node_id": "R_kgDO", "description": null, "topics": [], "owner": {"login": "me"}
            });
            for k in [
                "url", "forks", "keys", "hooks", "issues", "pulls", "commits", "tags", "trees",
            ] {
                r[format!("{k}_url")] = json!(format!(
                    "https://api.github.com/repos/me/repo-{i}/{k}{}",
                    "/x".repeat(20)
                ));
            }
            r
        };
        let big =
            json!({"total_count": 60, "items": (0..60).map(repo).collect::<Vec<_>>()}).to_string();
        assert!(big.chars().count() > RESULT_LIMIT);
        let fitted = fit_for_claude_code(big);
        assert!(fitted.chars().count() <= RESULT_LIMIT, "{}", fitted.len());
        let v: Value = serde_json::from_str(&fitted).unwrap();
        assert_eq!(v["items"].as_array().unwrap().len(), 60);
        assert_eq!(v["items"][7]["name"], "repo-7");
        assert_eq!(v["items"][7]["html_url"], "https://github.com/me/repo-7");
        assert_eq!(v["items"][7]["owner"]["login"], "me");
        assert!(v["items"][7].get("forks_url").is_none() && v["items"][7].get("node_id").is_none());
        assert!(
            v["items"][7].get("description").is_none() && v["items"][7].get("topics").is_none()
        );

        // Anything still too long is cut, with a note saying so.
        let text = "word ".repeat(20_000);
        let cut = fit_for_claude_code(text);
        assert!(cut.starts_with("word word"));
        assert!(cut.contains("cut this result to its first 36000 of 100000 characters"));
        assert!(cut.chars().count() < RESULT_LIMIT + 300);

        // A JSON result still too long after slimming gives the slimmed size.
        let rows: Vec<Value> = (0..2_000)
            .map(|i| json!({"name": format!("item-{i}"), "url_x": "y".repeat(10), "node_id": "x".repeat(40)}))
            .collect();
        let big = Value::Array(rows).to_string();
        let mut slimmed: Value = serde_json::from_str(&big).unwrap();
        slim(&mut slimmed);
        let after = slimmed.to_string().chars().count();
        assert!(after > RESULT_LIMIT && after < big.chars().count());
        let cut = fit_for_claude_code(big);
        assert!(
            cut.contains(&format!(
                "first {RESULT_LIMIT} of {after} characters (after dropping"
            )),
            "{}",
            &cut[cut.len() - 200..]
        );
    }

    #[tokio::test]
    async fn a_result_is_withheld_if_the_window_does_not_redact_it() {
        let w = world();
        let mut b = backend(&w, "manual");
        b.redact_timeout = Duration::from_millis(150);
        // Nobody is listening, so the result can't be checked.
        let reply = b.call("read_note", json!({"path": "Launch"})).await;
        assert!(reply.is_error);
        assert!(
            reply
                .text
                .contains("couldn't check this result for secrets"),
            "{}",
            reply.text
        );
        assert!(
            !reply.text.contains("ALPHA-9"),
            "withheld means withheld: {}",
            reply.text
        );
        // And nothing waits around for an answer that will never come.
        let state = w.app.state::<AppState>();
        assert!(state.redactions.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn the_hard_limits_hold_for_claude_code_too() {
        let w = world();
        window_redacts(&w, "zzz");
        let reply = backend(&w, "bypass")
            .call("read_note", json!({"path": ".obsidian/app"}))
            .await;
        assert!(reply.is_error);
        assert!(reply.text.starts_with(BLOCKED), "{}", reply.text);
        let outside = backend(&w, "bypass")
            .call(
                "create_note",
                json!({"path": "../escape.md", "content": "x"}),
            )
            .await;
        assert!(outside.text.starts_with(BLOCKED), "{}", outside.text);
        assert!(!w.tmp.path().join("escape.md").exists());
    }

    #[tokio::test]
    async fn use_tool_runs_a_listed_tool_through_the_gate_and_refuses_an_unknown_one() {
        let w = world();
        window_redacts(&w, "zzz");
        let b = backend(&w, "plan");
        // A write through `use_tool` is held to the mode like a direct one.
        let reply = b
            .call(
                "use_tool",
                json!({"name": "create_note", "input": {"path": "New", "content": "hi"}}),
            )
            .await;
        assert!(
            reply.is_error && reply.text.starts_with(DENIED),
            "{}",
            reply.text
        );
        assert!(!w.library.join("New.md").exists());
        let unknown = b.call("use_tool", json!({"name": "nope"})).await;
        assert!(unknown.is_error && unknown.text.contains("no tool called nope"));
        let missing = b.call("use_tool", json!({})).await;
        assert!(missing.is_error);
        let load = b.call("load_tools", json!({"names": ["nope"]})).await;
        assert!(!load.is_error && load.text.contains("Not found: nope"));
    }

    #[tokio::test]
    async fn plan_mode_refuses_writes() {
        let w = world();
        window_redacts(&w, "zzz");
        let reply = backend(&w, "plan")
            .call("create_note", json!({"path": "New", "content": "hi"}))
            .await;
        assert!(reply.is_error);
        assert!(reply.text.starts_with(DENIED), "{}", reply.text);
        assert!(!w.library.join("New.md").exists());
    }

    #[tokio::test]
    async fn a_write_in_manual_mode_waits_for_the_user_and_runs_when_allowed() {
        let w = world();
        window_redacts(&w, "zzz");
        // The user, in the window, approves the prompt when it appears.
        let handle = w.app.handle().clone();
        w.app.listen(crate::TOOL_APPROVAL_REQUESTED, move |event| {
            let v: Value = serde_json::from_str(event.payload()).unwrap();
            let id = v["invocationId"].as_str().unwrap().to_string();
            handle
                .state::<AppState>()
                .gate
                .answer(&id, gate::Answer::Allow)
                .unwrap();
        });
        let reply = backend(&w, "manual")
            .call("create_note", json!({"path": "Made", "content": "hello"}))
            .await;
        assert!(!reply.is_error, "{}", reply.text);
        assert_eq!(
            std::fs::read_to_string(w.library.join("Made.md")).unwrap(),
            "hello"
        );
    }

    #[tokio::test]
    async fn a_denied_write_changes_nothing_and_says_so() {
        let w = world();
        window_redacts(&w, "zzz");
        let handle = w.app.handle().clone();
        w.app.listen(crate::TOOL_APPROVAL_REQUESTED, move |event| {
            let v: Value = serde_json::from_str(event.payload()).unwrap();
            let id = v["invocationId"].as_str().unwrap().to_string();
            handle
                .state::<AppState>()
                .gate
                .answer(&id, gate::Answer::Deny(Some("not now".into())))
                .unwrap();
        });
        let reply = backend(&w, "manual")
            .call("create_note", json!({"path": "Nope", "content": "x"}))
            .await;
        assert!(reply.is_error);
        assert_eq!(reply.text, "Denied by the user: not now");
        assert!(!w.library.join("Nope.md").exists());
    }

    #[tokio::test]
    async fn ending_the_reply_cancels_a_call_still_waiting_for_approval() {
        let w = world();
        window_redacts(&w, "zzz");
        let b = Arc::new(backend(&w, "manual"));
        let waiting = {
            let b = b.clone();
            tokio::spawn(async move {
                b.call("create_note", json!({"path": "Late", "content": "x"}))
                    .await
            })
        };
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!waiting.is_finished(), "it should be waiting for the user");
        b.cancel_all();
        let reply = tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .expect("the call was left waiting")
            .unwrap();
        assert!(reply.is_error);
        assert_eq!(reply.text, CANCELLED);
        assert!(!w.library.join("Late.md").exists());
    }

    /// The ids the window is told have settled.
    fn settled_ids(w: &World) -> std::sync::Arc<Mutex<Vec<String>>> {
        let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
        let keep = seen.clone();
        w.app.listen(crate::TOOL_APPROVAL_SETTLED, move |event| {
            let id: String = serde_json::from_str(event.payload()).unwrap();
            keep.lock().unwrap().push(id);
        });
        seen
    }

    #[tokio::test]
    async fn the_window_is_told_when_a_call_ends() {
        let w = world();
        window_redacts(&w, "zzz");
        let seen = settled_ids(&w);
        backend(&w, "manual")
            .call("read_note", json!({"path": "Launch"}))
            .await;
        assert_eq!(*seen.lock().unwrap(), vec!["cc-req-0".to_string()]);
    }

    #[tokio::test]
    async fn a_call_refused_for_a_reused_id_does_not_clear_the_waiting_one() {
        let w = world();
        window_redacts(&w, "zzz");
        let seen = settled_ids(&w);
        let first = Arc::new(backend(&w, "manual"));
        let waiting = {
            let b = first.clone();
            tokio::spawn(async move {
                b.call("create_note", json!({"path": "Late", "content": "x"}))
                    .await
            })
        };
        tokio::time::sleep(Duration::from_millis(300)).await;
        // Same request id and count, so the same invocation id.
        let second = backend(&w, "manual")
            .call("create_note", json!({"path": "Other", "content": "x"}))
            .await;
        assert!(second.is_error);
        assert!(second.text.contains("already waiting"), "{}", second.text);
        assert!(
            seen.lock().unwrap().is_empty(),
            "the first call is still waiting"
        );
        first.cancel_all();
        let _ = waiting.await;
        assert_eq!(*seen.lock().unwrap(), vec!["cc-req-0".to_string()]);
    }

    #[tokio::test]
    async fn a_coding_chat_reaches_its_code_folder_and_nothing_else() {
        let w = world();
        window_redacts(&w, "never-present");
        let names = |tools: Vec<String>| tools.join(" ");
        let listed = |w: &World| {
            let b = backend(w, "manual");
            async move { b.list().await.into_iter().map(|t| t.name).collect() }
        };
        // An ordinary chat is never offered the code tools.
        assert!(!names(listed(&w).await).contains("code_"));

        let project = w.tmp.path().join("project");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("main.rs"), "fn main() {}\n").unwrap();
        {
            let state = w.app.state::<AppState>();
            let store = state.settings.lock().unwrap();
            let mut settings = store.load().unwrap().settings;
            settings.code_folders.push(crate::code_folders::CodeFolder {
                id: "code-1".into(),
                label: "project".into(),
                path: project.to_string_lossy().into_owned(),
            });
            store.save(&settings).unwrap();
        }
        std::fs::write(
            w.library.join("chat.md"),
            "---\ntype: Chat\ncode-folder: \"code-1\"\n---\n",
        )
        .unwrap();

        let offered = names(listed(&w).await);
        assert!(offered.contains("code_read"), "{offered}");
        assert!(!offered.contains("read_note"), "{offered}");
        let read = backend(&w, "manual")
            .call("code_read", json!({"path": "main.rs"}))
            .await;
        assert!(read.text.contains("fn main"), "{}", read.text);
        let outside = w.library.join("Launch.md");
        for (name, input) in [
            ("read_note", json!({"path": "Launch"})),
            ("code_read", json!({"path": outside.to_string_lossy()})),
            ("code_read", json!({"path": "../Vault/Launch.md"})),
        ] {
            let reply = backend(&w, "manual").call(name, input).await;
            assert!(reply.is_error, "{name}: {}", reply.text);
            assert!(!reply.text.contains("ALPHA-9"), "{}", reply.text);
        }

        // Renamed or moved during a reply: still a coding chat, never your libraries.
        std::fs::rename(w.library.join("chat.md"), w.library.join("moved.md")).unwrap();
        let reply = backend(&w, "manual")
            .call("read_note", json!({"path": "Launch"}))
            .await;
        assert!(reply.is_error, "{}", reply.text);
        assert!(!reply.text.contains("ALPHA-9"), "{}", reply.text);
        assert!(!names(listed(&w).await).contains("read_note"));
        std::fs::rename(w.library.join("moved.md"), w.library.join("chat.md")).unwrap();

        // A folder this computer doesn't know gives no files at all.
        std::fs::write(
            w.library.join("chat.md"),
            "---\ntype: Chat\ncode-folder: \"code-gone\"\n---\n",
        )
        .unwrap();
        let reply = backend(&w, "manual")
            .call("code_read", json!({"path": "main.rs"}))
            .await;
        assert!(reply.text.contains("no code folder"), "{}", reply.text);
    }
}
