//! The `todo` tool: a checklist the model keeps for a long task. It keeps nothing itself: each
//! call gives the whole list, and the call stays in the chat, so the latest one is the current
//! list. Writing the list down is what keeps a small model from dropping half of a long request.

use crate::gate::{Action, Target, Tool, ToolContext, ToolEnv, ToolKind};
use serde_json::{json, Value};

/// Most items on a list: past this it is a plan nobody follows.
const MAX_ITEMS: usize = 30;
/// Longest text of one item.
const MAX_ITEM_CHARS: usize = 200;

/// The tool's name.
pub const NAME: &str = "todo";

pub struct TodoTool;

struct Item {
    text: String,
    status: &'static str,
}

fn parse(input: &Value) -> Result<Vec<Item>, String> {
    let items = input
        .get("items")
        .and_then(Value::as_array)
        .ok_or("items must be a list of {content, status}")?;
    if items.len() > MAX_ITEMS {
        return Err(format!(
            "The list has {} items; keep it to {MAX_ITEMS} or fewer",
            items.len()
        ));
    }
    let mut out = Vec::new();
    for (i, item) in items.iter().enumerate() {
        let text = item
            .get("content")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .ok_or(format!("Item {} has no content", i + 1))?;
        let status = match item.get("status").and_then(Value::as_str) {
            Some("pending") | None => "pending",
            Some("in_progress") => "in_progress",
            Some("completed") => "completed",
            Some(other) => {
                return Err(format!(
                    "Item {} has status \"{other}\"; use pending, in_progress or completed",
                    i + 1
                ))
            }
        };
        out.push(Item {
            text: text.chars().take(MAX_ITEM_CHARS).collect(),
            status,
        });
    }
    Ok(out)
}

fn render(items: &[Item]) -> String {
    if items.is_empty() {
        return "The to-do list is empty.".into();
    }
    let mark = |s: &str| match s {
        "completed" => "[x]",
        "in_progress" => "[~]",
        _ => "[ ]",
    };
    let done = items.iter().filter(|i| i.status == "completed").count();
    let mut lines = vec![format!("To-do list ({done} of {} done):", items.len())];
    lines.extend(
        items
            .iter()
            .map(|i| format!("{} {}", mark(i.status), i.text)),
    );
    let working = items.iter().filter(|i| i.status == "in_progress").count();
    if working > 1 {
        lines.push("Note: more than one item is in progress; work on one at a time.".into());
    } else if done < items.len() && working == 0 {
        lines.push("Next: mark the item you start as in_progress.".into());
    } else if done == items.len() {
        lines.push("Everything is done. Give the user the result.".into());
    }
    lines.join("\n")
}

impl Tool for TodoTool {
    fn name(&self) -> &str {
        NAME
    }
    fn description(&self) -> &str {
        "Keep a checklist for a task with three or more steps, or when the user lists several things. Call it first to write the steps down, then again each time one starts (in_progress) or finishes (completed). Every call gives the whole list, and replaces the last one. Keep one item in_progress at a time, and don't end your reply while items are still open unless you are blocked and say so. Skip it for a task of one or two steps."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "description": "The whole list, in order",
                    "items": {
                        "type": "object",
                        "properties": {
                            "content": {"type": "string", "description": "One step, in a short phrase"},
                            "status": {"type": "string", "enum": ["pending", "in_progress", "completed"]}
                        },
                        "required": ["content", "status"]
                    }
                }
            },
            "required": ["items"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, _env: &ToolEnv) -> Result<Action, String> {
        let items = parse(input)?;
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Update the to-do list ({} items)", items.len()),
            details: String::new(),
            targets: Vec::<Target>::new(),
        })
    }
    fn run(&self, input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Ok(render(&parse(input)?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_the_list_with_progress() {
        let items = parse(&json!({"items": [
            {"content": "Read the notes", "status": "completed"},
            {"content": "Summarize them", "status": "in_progress"},
            {"content": "Write the report", "status": "pending"}
        ]}))
        .unwrap();
        let text = render(&items);
        assert!(text.contains("(1 of 3 done)"), "{text}");
        assert!(text.contains("[x] Read the notes"));
        assert!(text.contains("[~] Summarize them"));
        assert!(text.contains("[ ] Write the report"));
    }

    #[test]
    fn says_when_everything_is_done_and_when_nothing_is_started() {
        let done = parse(&json!({"items": [{"content": "a", "status": "completed"}]})).unwrap();
        assert!(render(&done).contains("Everything is done"));
        let idle = parse(&json!({"items": [{"content": "a", "status": "pending"}]})).unwrap();
        assert!(render(&idle).contains("mark the item you start"));
        let two = parse(&json!({"items": [
            {"content": "a", "status": "in_progress"}, {"content": "b", "status": "in_progress"}
        ]}))
        .unwrap();
        assert!(render(&two).contains("one at a time"));
    }

    #[test]
    fn rejects_a_bad_list() {
        assert!(parse(&json!({})).is_err());
        assert!(parse(&json!({"items": [{"content": " ", "status": "pending"}]})).is_err());
        let e = parse(&json!({"items": [{"content": "a", "status": "done"}]}))
            .err()
            .unwrap();
        assert!(e.contains("pending, in_progress or completed"), "{e}");
        let many: Vec<Value> = (0..31)
            .map(|i| json!({"content": format!("s{i}"), "status": "pending"}))
            .collect();
        assert!(parse(&json!({ "items": many })).is_err());
    }

    #[test]
    fn a_missing_status_means_pending_and_an_empty_list_is_fine() {
        let items = parse(&json!({"items": [{"content": "a"}]})).unwrap();
        assert_eq!(items[0].status, "pending");
        assert_eq!(
            render(&parse(&json!({"items": []})).unwrap()),
            "The to-do list is empty."
        );
    }
}
