//! Connector tools on demand, for Claude Code.
//!
//! Every tool's description and schema is part of every request. With several connectors that is
//! most of what a reply sends. So once the connectors' tools get big, Claude Code is offered the
//! app's own tools, the connectors this chat has used before, and two small tools:
//!
//! - `load_tools` lists the other connectors (one line each) and, given names, answers with their
//!   full definitions.
//! - `use_tool` runs a tool by name. Claude Code reads its tool list once, when the reply starts,
//!   and this bridge can't tell it the list changed, so a tool found through `load_tools` is run
//!   through `use_tool` in the same reply. The chat remembers the connector, and the next reply
//!   lists its tools directly.
//!
//! A call through `use_tool` goes through the permission gate under the tool's real name, so
//! approvals, limits and modes are the same as for a tool listed directly.

use crate::gate::{ToolInfo, ToolKind};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub const LOAD_TOOLS: &str = "load_tools";
pub const USE_TOOL: &str = "use_tool";

/// Connector tools past this many characters (description and schema) are held back in "auto".
pub const AUTO_LIMIT_CHARS: usize = 20_000;

/// How tools reach the model (Settings › Tools).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ToolLoading {
    /// Hold connector tools back only when they are big.
    #[default]
    Auto,
    /// Always hold connector tools back until they are asked for.
    Always,
    /// Send every tool with every message.
    Off,
}

/// The connector a tool comes from (`mcp__<connector>__<tool>`); none for the app's own tools.
pub fn connector_of(name: &str) -> Option<&str> {
    let rest = name.strip_prefix("mcp__")?;
    rest.split_once("__").map(|(c, _)| c)
}

fn short_name(name: &str) -> &str {
    name.strip_prefix("mcp__")
        .and_then(|r| r.split_once("__"))
        .map_or(name, |(_, t)| t)
}

fn size(t: &ToolInfo) -> usize {
    t.name.len() + t.description.len() + t.input_schema.to_string().len()
}

/// Whether connector tools are held back for these tools in this mode.
pub fn engaged(mode: ToolLoading, tools: &[ToolInfo]) -> bool {
    let connector: Vec<&ToolInfo> = tools
        .iter()
        .filter(|t| connector_of(&t.name).is_some())
        .collect();
    if connector.is_empty() {
        return false;
    }
    match mode {
        ToolLoading::Off => false,
        ToolLoading::Always => true,
        ToolLoading::Auto => connector.iter().map(|t| size(t)).sum::<usize>() > AUTO_LIMIT_CHARS,
    }
}

/// One line per connector the model can still load.
pub fn catalog(all: &[ToolInfo], loaded: &BTreeSet<String>) -> String {
    let mut groups: std::collections::BTreeMap<&str, Vec<&str>> = Default::default();
    for t in all {
        if let Some(c) = connector_of(&t.name) {
            if !loaded.contains(c) {
                groups.entry(c).or_default().push(short_name(&t.name));
            }
        }
    }
    if groups.is_empty() {
        return "Nothing more to load.".into();
    }
    groups
        .into_iter()
        .map(|(c, tools)| {
            let label = c.replace('_', " ");
            let n = tools.len();
            let noun = if n == 1 { "tool" } else { "tools" };
            format!("{label} ({n} {noun}): {}", tools.join(", "))
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn meta_tool(name: &str, description: String, schema: Value) -> ToolInfo {
    ToolInfo {
        name: name.into(),
        description,
        input_schema: schema,
        kind: ToolKind::Read,
    }
}

/// What Claude Code is offered when connector tools are held back: the app's own tools, the
/// connectors in `loaded`, and `load_tools` with `use_tool`.
pub fn exposed(all: Vec<ToolInfo>, loaded: &BTreeSet<String>) -> Vec<ToolInfo> {
    let list = catalog(&all, loaded);
    let mut out: Vec<ToolInfo> = all
        .into_iter()
        .filter(|t| connector_of(&t.name).is_none_or(|c| loaded.contains(c)))
        .collect();
    out.push(meta_tool(
        LOAD_TOOLS,
        format!(
            "More tools are available than are listed. To use one, call load_tools with its name \
             or its connector's name; it answers with the full definition. Then run the tool \
             with use_tool.\n\nConnectors you can load:\n{list}"
        ),
        json!({
            "type": "object",
            "properties": {
                "names": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "Tool names or connector names from the list"
                }
            },
            "required": ["names"]
        }),
    ));
    out.push(meta_tool(
        USE_TOOL,
        "Runs a tool that load_tools gave you the definition of. Pass its name and the input its \
         definition asks for."
            .into(),
        json!({
            "type": "object",
            "properties": {
                "name": { "type": "string", "description": "The tool's name" },
                "input": { "type": "object", "description": "The tool's input" }
            },
            "required": ["name"]
        }),
    ));
    out
}

fn flat(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect()
}

/// The tools a name asks for: a tool's full or short name, or a connector's name however it is
/// spelled (`task-app`, `Task App`, `task_app`).
pub fn matching<'a>(all: &'a [ToolInfo], name: &str) -> Vec<&'a ToolInfo> {
    let wanted = name.trim().to_lowercase();
    if wanted.is_empty() {
        return Vec::new();
    }
    let named: Vec<&ToolInfo> = all
        .iter()
        .filter(|t| t.name.to_lowercase() == wanted || short_name(&t.name).to_lowercase() == wanted)
        .collect();
    if !named.is_empty() {
        return named;
    }
    let f = flat(&wanted);
    all.iter()
        .filter(|t| connector_of(&t.name).is_some_and(|c| flat(c) == f))
        .collect()
}

/// What `load_tools` answers: the definitions asked for, and the connectors they belong to (to
/// remember for this chat). Unknown names are said so.
pub fn load(all: &[ToolInfo], names: &[String]) -> (String, BTreeSet<String>) {
    let mut found: Vec<&ToolInfo> = Vec::new();
    let mut missing: Vec<&str> = Vec::new();
    for n in names {
        let hit = matching(all, n);
        if hit.is_empty() {
            missing.push(n);
        }
        for t in hit {
            if !found.iter().any(|f| f.name == t.name) {
                found.push(t);
            }
        }
    }
    let connectors = found
        .iter()
        .filter_map(|t| connector_of(&t.name).map(str::to_string))
        .collect();
    let mut text = String::new();
    if !found.is_empty() {
        let defs: Vec<Value> = found
            .iter()
            .map(|t| {
                json!({ "name": t.name, "description": t.description, "inputSchema": t.input_schema })
            })
            .collect();
        text.push_str(&format!(
            "Loaded {} tools. Run them with use_tool, passing the name exactly as given here.\n{}",
            found.len(),
            serde_json::to_string(&defs).unwrap_or_default()
        ));
    }
    if !missing.is_empty() {
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.push_str(&format!(
            "Not found: {}. Use the names from the list in load_tools.",
            missing.join(", ")
        ));
    }
    if text.is_empty() {
        text = "Name the tools or connectors to load, using the list in load_tools.".into();
    }
    (text, connectors)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tool(name: &str, text: &str) -> ToolInfo {
        meta_tool(name, text.into(), json!({ "type": "object" }))
    }

    fn all() -> Vec<ToolInfo> {
        vec![
            tool("read_note", "Reads a note"),
            tool("mcp__Task_App__create_issue", "Makes an issue"),
            tool("mcp__Task_App__list_issues", "Lists issues"),
            tool("mcp__Apple_Calendar__calendar_events", "Lists events"),
        ]
    }

    #[test]
    fn a_connector_is_the_part_between_the_double_underscores() {
        assert_eq!(
            connector_of("mcp__Task_App__create_issue"),
            Some("Task_App")
        );
        assert_eq!(connector_of("read_note"), None);
        assert_eq!(short_name("mcp__Task_App__create_issue"), "create_issue");
    }

    #[test]
    fn auto_holds_back_only_big_connector_tools() {
        assert!(!engaged(ToolLoading::Auto, &all()));
        let mut big = all();
        big.push(tool("mcp__Big__x", &"x".repeat(AUTO_LIMIT_CHARS)));
        assert!(engaged(ToolLoading::Auto, &big));
        assert!(engaged(ToolLoading::Always, &all()));
        assert!(!engaged(ToolLoading::Off, &big));
        // Nothing to hold back without connectors.
        assert!(!engaged(ToolLoading::Always, &[tool("read_note", "r")]));
    }

    #[test]
    fn held_back_lists_own_tools_loaded_connectors_and_the_two_meta_tools() {
        let loaded: BTreeSet<String> = ["Task_App".to_string()].into();
        let names: Vec<String> = exposed(all(), &loaded)
            .into_iter()
            .map(|t| t.name)
            .collect();
        assert_eq!(
            names,
            [
                "read_note",
                "mcp__Task_App__create_issue",
                "mcp__Task_App__list_issues",
                LOAD_TOOLS,
                USE_TOOL
            ]
        );
        let none = exposed(all(), &BTreeSet::new());
        let load_tools = none.iter().find(|t| t.name == LOAD_TOOLS).unwrap();
        assert!(load_tools.description.contains("Apple Calendar (1 tool)"));
        assert!(load_tools.description.contains("Task App (2 tools)"));
    }

    #[test]
    fn loading_a_connector_by_any_spelling_gives_its_definitions_and_name() {
        for spelling in ["task-app", "Task App", "task_app", "taskapp"] {
            let (text, connectors) = load(&all(), &[spelling.into()]);
            assert!(text.contains("mcp__Task_App__create_issue"), "{spelling}");
            assert!(text.contains("mcp__Task_App__list_issues"));
            assert_eq!(connectors, BTreeSet::from(["Task_App".to_string()]));
        }
    }

    #[test]
    fn loading_one_tool_by_its_short_name_and_naming_the_unknown() {
        let (text, connectors) = load(&all(), &["calendar_events".into(), "nope".into()]);
        assert!(text.contains("mcp__Apple_Calendar__calendar_events"));
        assert!(!text.contains("create_issue"));
        assert!(text.contains("Not found: nope"));
        assert_eq!(connectors, BTreeSet::from(["Apple_Calendar".to_string()]));
    }
}
