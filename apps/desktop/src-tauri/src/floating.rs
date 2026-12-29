//! The connector tools the floating window's Tasks and Calendar views use, with nothing
//! to set up. Only the tools below can be asked for. Calendar tools (`list_events`, `list-events`,
//! `calendar_events`) are specific enough to take from any connector, and so is the read of which
//! calendars there are (`calendar_calendars`). The issue tools have names
//! other servers share (GitHub has `update_issue`), so they are used only on a connector that is a
//! task app by name: Task App or Linear. GitHub is allowed one read, `search_issues`, to list the
//! issues assigned to you; it gets no write. The checklist tools, for syncing the checklist, are
//! used only on a connector named Task App. Gmail is allowed one read, `search_threads`, on a
//! connector named Gmail, for the Mail widget on Home. The reads show your own issues, events, mail and
//! checklist; the writes (`create_issue`, `update_issue`, `save_issue`, `add_checklist_item`,
//! `set_checklist_item_done`, `update_checklist_item`, `delete_checklist_item`) run without a prompt, only when you act in a view (or, for the
//! checklist, have turned on syncing). The gate's hard limits still apply to every call. See D20
//! and D34 in docs/decisions.md.

use std::collections::HashSet;

use crate::settings::McpServerConfig;

const CALENDAR: &[&str] = &["list_events", "list-events", "calendar_events"];
/// A read of which calendars there are, so you can choose the ones the views show.
const CALENDAR_LISTS: &[&str] = &["calendar_calendars"];
const ISSUES: &[&str] = &[
    "list_issues",
    "create_issue",
    "update_issue",
    "save_issue",
    "list_teams",
    // A read, for the Projects page: a task app's projects, linked to the vault's.
    "list_projects",
];

/// The checklist sync's tools, taken only from a connector named Task App.
const CHECKLIST: &[&str] = &[
    "list_checklist",
    "add_checklist_item",
    "set_checklist_item_done",
    "update_checklist_item",
    "delete_checklist_item",
];

/// The one tool taken from a connector named GitHub: a search for the issues assigned to you.
const GITHUB: &[&str] = &["search_issues"];

/// The one tool taken from a connector named Gmail: a search, for the Mail widget on Home.
const MAIL: &[&str] = &["search_threads"];

/// The calls the views may make in one second, kept apart from any widget's.
pub const LIMIT_ID: &str = "floating-window";

/// Every tool the views use.
pub fn all_tools() -> impl Iterator<Item = &'static str> {
    CALENDAR
        .iter()
        .chain(CALENDAR_LISTS.iter())
        .chain(ISSUES.iter())
        .chain(GITHUB.iter())
        .chain(CHECKLIST.iter())
        .chain(MAIL.iter())
        .copied()
}

/// Whether a connector is a task app, going by its name (Task App, Linear, a workspace's Linear).
pub fn is_task_app(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    // A connector named for GitHub is GitHub, whatever else its name says.
    !n.contains("github") && (n.contains("linear") || is_task_app_itself(&n))
}

/// Whether a connector is Task App itself, going by its name.
pub fn is_task_app_itself(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    // A name that also says GitHub or Linear is taken to be that one.
    !n.contains("github")
        && !n.contains("linear")
        && (n.contains("task app") || n.contains("task-app") || n.contains("taskapp"))
}

/// Whether a connector is GitHub, going by its name.
pub fn is_github(name: &str) -> bool {
    name.to_ascii_lowercase().contains("github")
}

/// Whether a connector is Gmail, going by its name.
pub fn is_gmail(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    !n.contains("github") && n.contains("gmail")
}

/// Whether the views may call `tool` on the connector called `connection`.
pub fn supports(connection: &str, tool: &str) -> bool {
    CALENDAR.contains(&tool)
        || CALENDAR_LISTS.contains(&tool)
        || (ISSUES.contains(&tool) && is_task_app(connection))
        || (GITHUB.contains(&tool) && is_github(connection))
        || (CHECKLIST.contains(&tool) && is_task_app_itself(connection))
        || (MAIL.contains(&tool) && is_gmail(connection))
}

/// The connector tools on offer: each enabled connector's usable tools, as (name, tool) pairs.
/// `offered` is the gate's list of qualified tool names.
pub fn sources(servers: &[McpServerConfig], offered: &HashSet<String>) -> Vec<(String, String)> {
    let mut found = Vec::new();
    for server in servers.iter().filter(|s| s.enabled) {
        for tool in all_tools() {
            if supports(&server.name, tool)
                && offered.contains(&crate::mcp::qualified_name(&server.name, tool))
            {
                found.push((server.name.clone(), tool.to_string()));
            }
        }
    }
    found
}

/// The gate's name for a call from a view, or why it isn't allowed.
pub fn resolve(
    servers: &[McpServerConfig],
    connection: &str,
    tool: &str,
) -> Result<String, String> {
    let server = servers
        .iter()
        .find(|s| s.enabled && (s.id == connection || s.name.eq_ignore_ascii_case(connection)))
        .ok_or_else(|| {
            format!(
                "There is no connector named \"{connection}\". Add it in Settings › Integrations."
            )
        })?;
    if !supports(&server.name, tool) {
        return Err(format!(
            "The floating window doesn't use \"{tool}\" on \"{}\".",
            server.name
        ));
    }
    Ok(crate::mcp::qualified_name(&server.name, tool))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(id: &str, name: &str, enabled: bool) -> McpServerConfig {
        McpServerConfig {
            id: id.into(),
            name: name.into(),
            command: String::new(),
            args: vec![],
            env_names: vec![],
            url: Some("https://example.com/mcp".into()),
            header_names: vec![],
            disabled_tools: vec![],
            trusted_tools: vec![],
            enabled,
        }
    }

    #[test]
    fn issue_tools_are_for_task_apps_only() {
        assert!(supports("Task App", "create_issue"));
        assert!(supports("Linear (Fielder)", "save_issue"));
        assert!(!supports("GitHub", "update_issue"));
        // Named for both, it is GitHub: search only.
        assert!(!supports("GitHub (Task App)", "create_issue"));
        assert!(supports("GitHub (Task App)", "search_issues"));
        assert!(!supports("GitHub", "list_issues"));
        // GitHub gets its issue search, and nothing that changes anything.
        assert!(supports("GitHub", "search_issues"));
        assert!(!supports("Task App", "search_issues"));
        assert!(!supports("GitHub", "create_issue"));
        // Calendar tools are specific enough to take from any connector.
        assert!(supports("Google Calendar", "list_events"));
        assert!(supports("Apple Calendar", "calendar_events"));
        assert!(supports("Apple Calendar", "calendar_calendars"));
        assert!(!supports("Task App", "delete_issue"));
        assert!(!supports("Task App", ""));
    }

    #[test]
    fn checklist_tools_are_for_task_app_only() {
        for tool in [
            "list_checklist",
            "add_checklist_item",
            "set_checklist_item_done",
            "update_checklist_item",
            "delete_checklist_item",
        ] {
            assert!(supports("Task App", tool), "{tool}");
            assert!(supports("task-app", tool), "{tool}");
            assert!(!supports("Linear", tool), "{tool}");
            assert!(!supports("Linear (Task App)", tool), "{tool}");
            assert!(!supports("GitHub (Task App)", tool), "{tool}");
            assert!(!supports("Google Calendar", tool), "{tool}");
        }
        assert!(!supports("Task App", "clear_checklist"));
    }

    #[test]
    fn resolve_and_sources_cover_the_checklist() {
        let servers = vec![server("a", "Task App", true), server("c", "Linear", true)];
        assert!(resolve(&servers, "Task App", "add_checklist_item").is_ok());
        assert!(resolve(&servers, "Linear", "add_checklist_item").is_err());
        let offered: HashSet<String> = ["Task App", "Linear"]
            .iter()
            .map(|c| crate::mcp::qualified_name(c, "list_checklist"))
            .collect();
        assert_eq!(
            sources(&servers, &offered),
            vec![("Task App".to_string(), "list_checklist".to_string())]
        );
    }

    #[test]
    fn resolve_refuses_other_apps_other_tools_and_disabled_connectors() {
        let servers = vec![
            server("a", "Task App", true),
            server("b", "GitHub", true),
            server("c", "Linear", false),
        ];
        let ok = resolve(&servers, "task app", "update_issue").unwrap();
        assert!(ok.contains("update_issue"));
        assert!(resolve(&servers, "GitHub", "update_issue").is_err());
        assert!(resolve(&servers, "Task App", "delete_issue").is_err());
        assert!(resolve(&servers, "Linear", "list_issues").is_err());
        assert!(resolve(&servers, "Nope", "list_issues").is_err());
    }

    #[test]
    fn mail_is_one_read_on_gmail_only() {
        assert!(supports("Gmail", "search_threads"));
        assert!(supports("Gmail (Work)", "search_threads"));
        assert!(!supports("Slack", "search_threads"));
        for tool in [
            "get_thread",
            "send_message",
            "reply",
            "trash_thread",
            "create_draft",
        ] {
            assert!(!supports("Gmail", tool), "{tool}");
        }
    }

    #[test]
    fn lists_projects_only_on_a_task_app() {
        assert!(supports("Task App", "list_projects"));
        assert!(supports("Linear (Fielder)", "list_projects"));
        assert!(!supports("GitHub", "list_projects"));
        assert!(!supports("Notion", "list_projects"));
    }

    #[test]
    fn sources_lists_only_what_is_offered_and_allowed() {
        let servers = vec![server("a", "Task App", true), server("b", "GitHub", true)];
        let offered: HashSet<String> = [
            crate::mcp::qualified_name("Task App", "list_issues"),
            crate::mcp::qualified_name("Task App", "delete_issue"),
            crate::mcp::qualified_name("GitHub", "list_issues"),
        ]
        .into_iter()
        .collect();
        assert_eq!(
            sources(&servers, &offered),
            vec![("Task App".to_string(), "list_issues".to_string())]
        );
    }
}
