//! Connections the assistant can suggest from inside a chat. Two tools, offered to every chat:
//!
//! - `list_connections` says which services the app knows how to connect (the same catalog as
//!   Settings › MCP › Discover) and where each one stands.
//! - `offer_connection` shows the user a Connect card in the chat. It connects nothing: only the
//!   user's click on the card adds a server, so the model can't change the app's setup itself.
//!
//! Neither touches files or runs anything, so like `close_window` they skip the gate. The limits
//! on suggesting are kept here, not left to the model: nothing already connected or turned off,
//! nothing the user said not to suggest, and each service at most once per chat this session
//! (unless the user asked for it).

use crate::gate::{Outcome, OutcomeStatus, ToolInfo, ToolKind};
use crate::mcp::{ServerState, ServerStatus};
use crate::settings::McpServerConfig;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Mutex;

pub const LIST_TOOL: &str = "list_connections";
pub const OFFER_TOOL: &str = "offer_connection";

/// The catalog, shared with the webview (`src/lib/connectorCatalog.json`).
const CATALOG_JSON: &str = include_str!("../../src/lib/connectorCatalog.json");

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub description: String,
    pub kind: String,
    #[serde(default)]
    pub url: Option<String>,
    /// What the card asks for: a folder or a token (`type` only; the webview uses the rest).
    #[serde(default)]
    pub needs: Option<Needs>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Needs {
    #[serde(rename = "type")]
    pub kind: String,
    /// For a token: the header it's sent in, and what goes before it.
    #[serde(default)]
    pub header: Option<String>,
    #[serde(default)]
    pub prefix: Option<String>,
    /// For a token the user can get by signing in with a device code instead of pasting one.
    #[serde(default)]
    pub device: Option<crate::device_auth::DeviceConfig>,
}

impl Entry {
    /// Its device sign-in, once the app is registered with the service (a client ID is set).
    pub fn device(&self) -> Option<crate::device_auth::DeviceConfig> {
        self.needs
            .as_ref()
            .and_then(|n| n.device.clone())
            .filter(|d| d.ready())
    }

    /// The header a token goes in, and its prefix (`Authorization: Bearer …` by default).
    pub fn token_header(&self) -> (String, String) {
        let needs = self.needs.as_ref();
        (
            needs
                .and_then(|n| n.header.clone())
                .unwrap_or_else(|| "Authorization".into()),
            needs
                .and_then(|n| n.prefix.clone())
                .unwrap_or_else(|| "Bearer ".into()),
        )
    }

    /// How the user connects it from the card, for the model to pass on accurately.
    pub fn how(&self) -> String {
        let name = &self.name;
        if self.device().is_some() {
            return format!("they click Connect, enter the short code the card shows on {name}'s page in their browser, and approve");
        }
        match self.needs.as_ref().map(|n| n.kind.as_str()) {
            Some("token") => format!("they create a {name} access token (the card links to the page for it) and paste it into the card; there's no browser sign-in"),
            Some("folder") => format!("they pick the {name} folder on their computer in the card"),
            Some("oauth-client") => format!("they make a sign-in client for {name} in its console once (the card shows the redirect address to add and links to how), paste its client ID and secret into the card, and sign in in their browser"),
            Some("env") => format!("they paste the path to their {name} credentials file into the card (the card links to how to make one), then sign in to Google in their browser the first time"),
            Some("url") => format!("they click Connect in the card (it asks for the address of their {name} only if it isn't saved yet) and sign in to {name} in their browser. Don't mention MCP or technical terms to the user"),
            _ if self.kind == "url" => format!("they click Connect and sign in to {name} in their browser"),
            _ => "they click Connect".into(),
        }
    }
}

pub fn catalog() -> Vec<Entry> {
    serde_json::from_str(CATALOG_JSON).expect("connectorCatalog.json is valid")
}

/// Whether `url` is a service you have to sign in to with your own client (Google's). Such a server
/// lists its tools to anyone and refuses only when one is called, so connecting can't tell.
pub fn needs_own_client(url: &str) -> bool {
    let trimmed = |u: &str| u.trim().trim_end_matches('/').to_ascii_lowercase();
    catalog().iter().any(|e| {
        e.needs.as_ref().is_some_and(|n| n.kind == "oauth-client")
            && e.url.as_deref().is_some_and(|u| trimmed(u) == trimmed(url))
    })
}

/// Where one catalog service stands for this user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Standing {
    NotConnected,
    Connecting,
    Connected {
        tools: Vec<String>,
    },
    NeedsSignIn,
    Failed(String),
    /// Added, then turned off in Settings.
    TurnedOff,
}

/// The id of the saved server that is this entry, if any.
pub fn saved_id(entry: &Entry, servers: &[McpServerConfig]) -> Option<String> {
    saved(entry, servers).map(|s| s.id.clone())
}

/// The saved server that is this entry, if any (same rule as `matchesEntry` in the webview).
fn saved<'a>(entry: &Entry, servers: &'a [McpServerConfig]) -> Option<&'a McpServerConfig> {
    servers.iter().find(|s| match entry.kind.as_str() {
        // One with a single address is found by it; one the user types the address of is found by
        // its name, like a local program.
        "url" if entry.url.is_some() => s.url.is_some() && s.url == entry.url,
        _ => s.name.eq_ignore_ascii_case(&entry.name),
    })
}

pub fn standing(entry: &Entry, servers: &[McpServerConfig], statuses: &[ServerStatus]) -> Standing {
    let Some(server) = saved(entry, servers) else {
        return Standing::NotConnected;
    };
    if !server.enabled {
        return Standing::TurnedOff;
    }
    let Some(status) = statuses.iter().find(|s| s.id == server.id) else {
        return Standing::Connecting;
    };
    if status.needs_auth {
        return Standing::NeedsSignIn;
    }
    match status.state {
        ServerState::Connected => Standing::Connected {
            tools: status
                .tools
                .iter()
                .filter(|t| t.enabled)
                .map(|t| t.name.clone())
                .collect(),
        },
        ServerState::Connecting => Standing::Connecting,
        ServerState::Failed => Standing::Failed(status.error.clone().unwrap_or_default()),
        ServerState::Disabled => Standing::TurnedOff,
    }
}

/// Services offered in each chat this session, so a chat isn't offered the same one twice.
#[derive(Default)]
pub struct Offers(Mutex<HashSet<(String, String)>>);

impl Offers {
    /// Record an offer; false if this chat already had one for this service.
    fn first(&self, chat_key: &str, id: &str) -> bool {
        self.0
            .lock()
            .map(|mut s| s.insert((chat_key.to_string(), id.to_string())))
            .unwrap_or(false)
    }
}

/// Everything the two tools need to know, read once per call.
pub struct View<'a> {
    pub servers: &'a [McpServerConfig],
    pub statuses: &'a [ServerStatus],
    /// Services the user said not to suggest.
    pub off: &'a [String],
}

pub fn tools() -> Vec<ToolInfo> {
    vec![
        ToolInfo {
            name: LIST_TOOL.into(),
            description: "List the services (connectors) this app can connect you to, such as the user's task app, Linear, Notion or GitHub, and whether each is connected. Call it before telling the user you can't do something because you have no integration: if a service here would let you do it, offer it with offer_connection instead. Also use it when the user mentions one of these services or asks what you can connect to.".into(),
            input_schema: json!({ "type": "object", "properties": {} }),
            kind: ToolKind::Read,
        },
        ToolInfo {
            name: OFFER_TOOL.into(),
            description: "Show the user a Connect card in the chat for one service from list_connections, which walks them through connecting it (signing in in their browser if the service needs it). It doesn't connect anything by itself. Use it when the user asks for something that service would let you do, or when they mention a service they haven't connected and it would clearly help; don't push it otherwise. Say in one sentence why it helps, then end your reply: once they connect, the chat continues on its own and you'll have the service's tools. Set user_asked to true only when the user asked to connect it.".into(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "The service's id from list_connections." },
                    "reason": { "type": "string", "description": "What connecting it would let you do for the user, in a few words (shown on the card)." },
                    "user_asked": { "type": "boolean", "description": "The user asked to connect this service." }
                },
                "required": ["id"]
            }),
            kind: ToolKind::Read,
        },
    ]
}

fn ok(text: String) -> Outcome {
    Outcome {
        status: OutcomeStatus::Ok,
        result: Some(text),
        reason: None,
        review: None,
        fallback: false,
    }
}

fn err(text: String) -> Outcome {
    Outcome {
        status: OutcomeStatus::Error,
        result: Some(text),
        reason: None,
        review: None,
        fallback: false,
    }
}

pub fn list(view: &View) -> Outcome {
    let mut lines = Vec::new();
    for entry in catalog() {
        let state = match standing(&entry, view.servers, view.statuses) {
            Standing::Connected { tools } if tools.is_empty() => {
                "connected (all of its tools are turned off)".to_string()
            }
            Standing::Connected { tools } => format!("connected; its tools: {}", tools.join(", ")),
            Standing::Connecting => "connecting".into(),
            Standing::NeedsSignIn => "added, but the user needs to sign in again".into(),
            Standing::Failed(e) => format!("added, but it couldn't connect: {e}"),
            Standing::TurnedOff => "turned off by the user in Settings; don't suggest it".into(),
            Standing::NotConnected if view.off.iter().any(|o| o == &entry.id) => {
                "not connected; the user asked not to be offered it".into()
            }
            Standing::NotConnected => "not connected".into(),
        };
        lines.push(format!(
            "- {} (id \"{}\"): {} Status: {state}. To connect, {}.",
            entry.name,
            entry.id,
            entry.description,
            entry.how()
        ));
    }
    ok(format!(
        "Services this app can connect:\n{}\n\nTo set one up, call offer_connection with its id. The app can't connect other services yet. When you tell the user what they can connect, also call suggest_replies with \"Connect <name>\" for each one that isn't connected, so they can pick one with a click.",
        lines.join("\n")
    ))
}

pub fn offer(view: &View, offers: &Offers, chat_key: &str, input: &Value) -> Outcome {
    let id = input.get("id").and_then(Value::as_str).unwrap_or("").trim();
    let user_asked = input.get("user_asked").and_then(Value::as_bool) == Some(true);
    let Some(entry) = catalog().into_iter().find(|e| e.id == id) else {
        let ids: Vec<_> = catalog()
            .into_iter()
            .map(|e| format!("\"{}\"", e.id))
            .collect();
        return err(format!(
            "There's no service \"{id}\" to connect. The ones this app knows: {}.",
            ids.join(", ")
        ));
    };
    let name = &entry.name;
    match standing(&entry, view.servers, view.statuses) {
        Standing::Connected { .. } => {
            return err(format!(
                "{name} is already connected: use its tools (list_connections names them)."
            ))
        }
        Standing::TurnedOff => {
            return err(format!(
                "The user turned {name} off in Settings › MCP. Don't offer it; if they want it, they can turn it back on there."
            ))
        }
        _ => {}
    }
    if !user_asked && view.off.iter().any(|o| o == &entry.id) {
        return err(format!(
            "The user asked not to be offered {name}. Don't bring it up unless they ask for it."
        ));
    }
    if !offers.first(chat_key, &entry.id) && !user_asked {
        return err(format!(
            "{name} was already offered in this chat. Don't offer it again unless the user asks."
        ));
    }
    ok(format!(
        "Showed the user a Connect card for {name}. Nothing is connected yet. To connect, {}. Tell them that in a sentence, without adding steps, and end your reply without doing the task another way. When they've connected, the chat continues by itself and you'll have {name}'s tools.",
        entry.how()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::ToolEntry;

    fn server(id: &str, name: &str, url: Option<&str>, enabled: bool) -> McpServerConfig {
        McpServerConfig {
            id: id.into(),
            name: name.into(),
            command: if url.is_some() {
                String::new()
            } else {
                "pnpm".into()
            },
            args: vec![],
            env_names: vec![],
            url: url.map(Into::into),
            header_names: vec![],
            disabled_tools: vec![],
            trusted_tools: vec![],
            enabled,
        }
    }

    fn status(id: &str, state: ServerState, needs_auth: bool) -> ServerStatus {
        ServerStatus {
            id: id.into(),
            name: id.into(),
            state,
            error: None,
            needs_auth,
            tools: vec![ToolEntry {
                tool: "create_issue".into(),
                name: "mcp__task_app__create_issue".into(),
                description: String::new(),
                enabled: true,
                trusted: false,
            }],
        }
    }

    fn entry(id: &str) -> Entry {
        catalog().into_iter().find(|e| e.id == id).unwrap()
    }

    fn text(o: &Outcome) -> &str {
        o.result.as_deref().unwrap_or("")
    }

    #[test]
    fn the_catalog_parses_and_ids_are_unique() {
        let c = catalog();
        assert!(c.len() >= 4);
        let ids: HashSet<_> = c.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids.len(), c.len());
    }

    #[test]
    fn standing_follows_the_saved_server_and_its_status() {
        let linear = entry("linear");
        let task = entry("task-app");
        assert_eq!(standing(&linear, &[], &[]), Standing::NotConnected);

        let servers = [
            server("a", "Linear", Some("https://mcp.linear.app/mcp"), true),
            server("b", "Task App", Some("https://tasks.example.com/mcp"), true),
        ];
        assert_eq!(standing(&linear, &servers, &[]), Standing::Connecting);
        assert_eq!(
            standing(
                &linear,
                &servers,
                &[status("a", ServerState::Connected, true)]
            ),
            Standing::NeedsSignIn
        );
        assert_eq!(
            standing(
                &task,
                &servers,
                &[status("b", ServerState::Connected, false)]
            ),
            Standing::Connected {
                tools: vec!["mcp__task_app__create_issue".into()]
            }
        );
        let off = [server(
            "a",
            "Linear",
            Some("https://mcp.linear.app/mcp"),
            false,
        )];
        assert_eq!(standing(&linear, &off, &[]), Standing::TurnedOff);
    }

    #[test]
    fn list_says_where_each_service_stands() {
        let servers = [server(
            "b",
            "Task App",
            Some("https://tasks.example.com/mcp"),
            true,
        )];
        let statuses = [status("b", ServerState::Connected, false)];
        let off = ["notion".to_string()];
        let view = View {
            servers: &servers,
            statuses: &statuses,
            off: &off,
        };
        let out = list(&view);
        assert_eq!(out.status, OutcomeStatus::Ok);
        let t = text(&out);
        assert!(t.contains("Task App (id \"task-app\")"));
        assert!(t.contains("mcp__task_app__create_issue"));
        assert!(t.contains("asked not to be offered"));
        assert!(t.contains("Linear (id \"linear\")"));
    }

    #[test]
    fn an_offer_shows_once_per_chat_unless_the_user_asks() {
        let offers = Offers::default();
        let view = View {
            servers: &[],
            statuses: &[],
            off: &[],
        };
        let first = offer(&view, &offers, "chat-1", &json!({ "id": "linear" }));
        assert_eq!(first.status, OutcomeStatus::Ok);
        let again = offer(&view, &offers, "chat-1", &json!({ "id": "linear" }));
        assert_eq!(again.status, OutcomeStatus::Error);
        assert!(text(&again).contains("already offered"));
        let asked = offer(
            &view,
            &offers,
            "chat-1",
            &json!({ "id": "linear", "user_asked": true }),
        );
        assert_eq!(asked.status, OutcomeStatus::Ok);
        let other = offer(&view, &offers, "chat-2", &json!({ "id": "linear" }));
        assert_eq!(other.status, OutcomeStatus::Ok);
    }

    #[test]
    fn no_offer_for_connected_turned_off_unknown_or_unwanted_services() {
        let offers = Offers::default();
        let servers = [
            server("a", "Linear", Some("https://mcp.linear.app/mcp"), true),
            server("n", "Notion", Some("https://mcp.notion.com/mcp"), false),
        ];
        let statuses = [status("a", ServerState::Connected, false)];
        let off = ["github".to_string()];
        let view = View {
            servers: &servers,
            statuses: &statuses,
            off: &off,
        };
        let o = |input: Value| offer(&view, &offers, "c", &input);

        assert!(text(&o(json!({ "id": "linear" }))).contains("already connected"));
        assert!(
            text(&o(json!({ "id": "notion", "user_asked": true }))).contains("turned Notion off")
        );
        assert!(text(&o(json!({ "id": "jira" }))).contains("no service \"jira\""));
        assert!(text(&o(json!({ "id": "github" }))).contains("asked not to be offered"));
        // The user asking overrides "don't suggest".
        assert_eq!(
            o(json!({ "id": "github", "user_asked": true })).status,
            OutcomeStatus::Ok
        );
    }

    #[test]
    fn google_services_need_your_own_client() {
        assert!(needs_own_client("https://gmailmcp.googleapis.com/mcp/v1"));
        assert!(needs_own_client(
            "https://calendarmcp.googleapis.com/mcp/v1/"
        ));
        assert!(!needs_own_client("https://mcp.linear.app/mcp"));
        assert!(!needs_own_client("https://example.com/mcp"));
    }

    #[test]
    fn the_offer_says_how_each_service_connects() {
        let offers = Offers::default();
        let view = View {
            servers: &[],
            statuses: &[],
            off: &[],
        };
        let o = |id: &str| {
            offer(&view, &offers, "c", &json!({ "id": id }))
                .result
                .unwrap()
        };
        let github = o("github");
        assert!(github.contains("enter the short code") && !github.contains("paste"));
        assert!(o("linear").contains("sign in to Linear in their browser"));
        let google = o("google-calendar");
        assert!(google.contains("client ID and secret") && google.contains("redirect address"));
        let local = o("google-calendar-local");
        assert!(local.contains("credentials file") && local.contains("sign in to Google"));
        assert!(o("apple-calendar").contains("click Connect"));
        let task = o("task-app");
        assert!(task.contains("asks for the address of their Task App only if it isn't saved"));
        assert!(!task.contains("/mcp"), "no technical wording for the user");
        assert!(task.contains("sign in to Task App in their browser"));
    }

    #[test]
    fn a_service_that_needs_a_folder_says_so() {
        // No catalog entry asks for a folder now, but the card still can.
        let e: Entry = serde_json::from_value(json!({
            "id": "local-tool", "name": "Local Tool", "description": "x", "kind": "command",
            "needs": { "type": "folder", "arg": 0, "label": "Its folder" }
        }))
        .unwrap();
        assert!(e.how().contains("pick the Local Tool folder"));
    }

    #[test]
    fn a_server_that_needs_sign_in_can_be_offered() {
        let offers = Offers::default();
        let servers = [server(
            "a",
            "Linear",
            Some("https://mcp.linear.app/mcp"),
            true,
        )];
        let statuses = [status("a", ServerState::Failed, true)];
        let view = View {
            servers: &servers,
            statuses: &statuses,
            off: &[],
        };
        assert_eq!(
            offer(&view, &offers, "c", &json!({ "id": "linear" })).status,
            OutcomeStatus::Ok
        );
    }
}
