//! Suggested replies: the assistant offers a few short answers the user can send with one click
//! ("Connect GitHub", "Yes, do it"). Like `close_window`, the tool only shows something on screen,
//! so it skips the gate; a click sends the text as an ordinary user message.

use crate::gate::{Outcome, OutcomeStatus, ToolInfo, ToolKind};
use serde_json::{json, Value};

pub const SUGGEST_TOOL: &str = "suggest_replies";
/// Buttons shown at most.
pub const MAX_REPLIES: usize = 4;
/// Characters per button at most.
pub const MAX_LEN: usize = 60;

pub fn tool() -> ToolInfo {
    ToolInfo {
        name: SUGGEST_TOOL.into(),
        description: format!("Show up to {MAX_REPLIES} buttons under your reply with short answers the user is likely to send next; clicking one sends it as their message. Use it when there are a few clear next steps, such as \"Connect GitHub\" for each service you could connect, or answers to a question you just asked. Write each one as the user would say it, in a few words. The buttons come after a complete answer and never replace it: first write everything the user asked for in your reply, then call this once at the end."),
        input_schema: json!({
            "type": "object",
            "properties": {
                "replies": {
                    "type": "array",
                    "items": { "type": "string" },
                    "maxItems": MAX_REPLIES,
                    "description": "Short replies, in the user's voice."
                }
            },
            "required": ["replies"]
        }),
        kind: ToolKind::Read,
    }
}

/// The replies a call asks for: trimmed, without blanks or repeats, at most `MAX_REPLIES`.
pub fn replies(input: &Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for r in input
        .get("replies")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        let r = r.split_whitespace().collect::<Vec<_>>().join(" ");
        if r.is_empty() || out.iter().any(|o| o.eq_ignore_ascii_case(&r)) {
            continue;
        }
        out.push(r);
    }
    out.truncate(MAX_REPLIES);
    out
}

pub fn suggest(input: &Value) -> Outcome {
    let found = replies(input);
    let (status, text) = if found.is_empty() {
        (OutcomeStatus::Error, "Give at least one reply.".to_string())
    } else if let Some(long) = found.iter().find(|r| r.chars().count() > MAX_LEN) {
        (
            OutcomeStatus::Error,
            format!(
                "\"{long}\" is too long for a button: keep each reply under {MAX_LEN} characters."
            ),
        )
    } else {
        (
            OutcomeStatus::Ok,
            format!(
                "Showed {} reply button{} under your reply. Don't list the buttons' text in your reply; the rest of your answer still belongs there, since the user doesn't see tool results.",
                found.len(),
                if found.len() == 1 { "" } else { "s" }
            ),
        )
    };
    Outcome {
        status,
        result: Some(text),
        reason: None,
        review: None,
        fallback: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_up_the_replies() {
        let r = replies(
            &json!({ "replies": ["  Connect   GitHub ", "", "connect github", "Connect Linear", "A", "B", "C"] }),
        );
        assert_eq!(r, ["Connect GitHub", "Connect Linear", "A", "B"]);
        assert!(replies(&json!({})).is_empty());
        assert!(replies(&json!({ "replies": [1, null] })).is_empty());
    }

    #[test]
    fn refuses_none_or_ones_too_long_for_a_button() {
        assert_eq!(
            suggest(&json!({ "replies": [] })).status,
            OutcomeStatus::Error
        );
        let long = "x".repeat(MAX_LEN + 1);
        assert_eq!(
            suggest(&json!({ "replies": [long] })).status,
            OutcomeStatus::Error
        );
        let ok = suggest(&json!({ "replies": ["Connect GitHub", "Connect Linear"] }));
        assert_eq!(ok.status, OutcomeStatus::Ok);
        assert!(ok.result.unwrap().contains("2 reply buttons"));
    }
}
