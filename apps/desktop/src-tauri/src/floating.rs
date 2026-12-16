//! The connector tools the floating window's Tasks and Calendar views use, with nothing to set
//! up. Only the tools below can be asked for. Calendar tools (`list_events`, `list-events`,
//! `calendar_events`) are specific enough to take from any connector. The issue tools have names
//! other servers share (GitHub has `update_issue`), so they are used only on a connector that is a
//! task app by name: Task App or Linear. GitHub is allowed one read, `search_issues`, to list the
//! issues assigned to you; it gets no write. The reads show your own issues and events; the writes
//! (`create_issue`, `update_issue`, `save_issue`) run only from a button or Enter in the view,
//! without a prompt. The gate's hard limits still apply to every call. See D20 in
//! docs/decisions.md.

use std::collections::HashSet;

use crate::settings::McpServerConfig;

const CALENDAR: &[&str] = &["list_events", "list-events", "calendar_events"];
const ISSUES: &[&str] = &[
    "list_issues",
    "create_issue",
    "update_issue",
    "save_issue",
    "list_teams",
    // A read, for the Projects page: a task app's projects, linked to the vault's.
    "list_projects",
];

/// The one tool taken from a connector named GitHub: a search for the issues assigned to you.
const GITHUB: &[&str] = &["search_issues"];

/// The calls the views may make in one second, kept apart from any widget's.
pub const LIMIT_ID: &str = "floating-window";

/// Every tool the views use.
pub fn all_tools() -> impl Iterator<Item = &'static str> {
    CALENDAR
        .iter()
        .chain(ISSUES.iter())
        .chain(GITHUB.iter())
        .copied()
}

/// Whether a connector is a task app, going by its name (Task App, Linear, a workspace's Linear).
pub fn is_task_app(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    // A connector named for GitHub is GitHub, whatever else its name says.
    !n.contains("github")
        && (n.contains("linear")
            || n.contains("task app")
            || n.contains("task-app")
            || n.contains("taskapp"))
}

/// Whether a connector is GitHub, going by its name.
pub fn is_github(name: &str) -> bool {
    name.to_ascii_lowercase().contains("github")
}

/// Whether the views may call `tool` on the connector called `connection`.
pub fn supports(connection: &str, tool: &str) -> bool {
    CALENDAR.contains(&tool)
        || (ISSUES.contains(&tool) && is_task_app(connection))
        || (GITHUB.contains(&tool) && is_github(connection))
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
        assert!(!supports("Task App", "delete_issue"));
        assert!(!supports("Task App", ""));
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
