//! Auto mode's rules engine (build plan task 7.1): the first, fixed step of deciding a tool call
//! without the user. A pure function: it gets what the path guard already found for each path
//! the call touches, and answers
//!
//! - **block** when any path breaks a hard limit (BUILD_PLAN §3), always;
//! - **allow** for the app's own read tools (list, read, search), whose every path is inside
//!   an approved folder;
//! - **needs review** for everything else: writes, programs, MCP tools, and anything new.
//!
//! "Needs review" goes to the AI reviewer (7.2); until it exists the gate asks the user, so Auto
//! is never looser than Manual.

use crate::gate::ToolKind;

/// What the path guard found for one path a call touches.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TargetCheck {
    /// Inside an approved folder, not in `.obsidian`.
    Inside,
    /// Refused by a hard limit, with the reason.
    Refused(String),
}

/// Why a call needs review, for the reviewer and the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewReason {
    ChangesFiles,
    RunsAProgram,
    ExternalTool,
}

impl ReviewReason {
    pub fn text(self) -> &'static str {
        match self {
            ReviewReason::ChangesFiles => "It changes files",
            ReviewReason::RunsAProgram => "It runs a program",
            ReviewReason::ExternalTool => "It's a tool from an MCP server",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Allow,
    Block(String),
    NeedsReview(ReviewReason),
}

/// The call, as the rules see it.
#[derive(Debug, Clone, Copy)]
pub struct Call<'a> {
    pub kind: ToolKind,
    /// From an MCP server (its "read" claims are the server's, not ours).
    pub from_mcp: bool,
    pub targets: &'a [TargetCheck],
}

pub fn evaluate(call: Call) -> Verdict {
    // Hard limits first, whatever the tool.
    if let Some(TargetCheck::Refused(reason)) = call
        .targets
        .iter()
        .find(|t| matches!(t, TargetCheck::Refused(_)))
    {
        return Verdict::Block(reason.clone());
    }
    if call.from_mcp {
        return Verdict::NeedsReview(ReviewReason::ExternalTool);
    }
    match call.kind {
        // Every path was checked above, so a read of ours stays inside the approved folders.
        ToolKind::Read => Verdict::Allow,
        ToolKind::Write => Verdict::NeedsReview(ReviewReason::ChangesFiles),
        ToolKind::Execute => Verdict::NeedsReview(ReviewReason::RunsAProgram),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ToolKind::*;

    fn refused(r: &str) -> TargetCheck {
        TargetCheck::Refused(r.into())
    }

    #[test]
    fn the_table() {
        use TargetCheck::Inside;
        let block = |r: &str| Verdict::Block(r.into());
        let review = Verdict::NeedsReview;
        let cases: Vec<(&str, ToolKind, bool, Vec<TargetCheck>, Verdict)> = vec![
            // Reads and searches of ours, inside approved folders: allowed.
            ("list the libraries", Read, false, vec![], Verdict::Allow),
            ("list a folder", Read, false, vec![Inside], Verdict::Allow),
            ("read a note", Read, false, vec![Inside], Verdict::Allow),
            (
                "search two libraries",
                Read,
                false,
                vec![Inside, Inside],
                Verdict::Allow,
            ),
            // A hard limit blocks, whatever the tool and wherever the bad path is.
            (
                "read .obsidian",
                Read,
                false,
                vec![refused(".obsidian")],
                block(".obsidian"),
            ),
            (
                "read outside",
                Read,
                false,
                vec![refused("outside")],
                block("outside"),
            ),
            (
                "search one good, one bad",
                Read,
                false,
                vec![Inside, refused("bad")],
                block("bad"),
            ),
            (
                "first refusal wins",
                Read,
                false,
                vec![refused("a"), refused("b")],
                block("a"),
            ),
            (
                "write .obsidian",
                Write,
                false,
                vec![refused(".obsidian")],
                block(".obsidian"),
            ),
            (
                "move out of the library",
                Write,
                false,
                vec![Inside, refused("..")],
                block(".."),
            ),
            (
                "shell in .obsidian",
                Execute,
                false,
                vec![refused(".obsidian")],
                block(".obsidian"),
            ),
            (
                "mcp tool with a bad path",
                Execute,
                true,
                vec![refused("x")],
                block("x"),
            ),
            (
                "mcp claiming read, bad path",
                Read,
                true,
                vec![refused("x")],
                block("x"),
            ),
            // Everything else needs review.
            (
                "create a note",
                Write,
                false,
                vec![Inside],
                review(ReviewReason::ChangesFiles),
            ),
            (
                "edit a note",
                Write,
                false,
                vec![Inside],
                review(ReviewReason::ChangesFiles),
            ),
            (
                "move a note",
                Write,
                false,
                vec![Inside, Inside],
                review(ReviewReason::ChangesFiles),
            ),
            (
                "write with no paths",
                Write,
                false,
                vec![],
                review(ReviewReason::ChangesFiles),
            ),
            (
                "run a command",
                Execute,
                false,
                vec![Inside],
                review(ReviewReason::RunsAProgram),
            ),
            (
                "program, no paths",
                Execute,
                false,
                vec![],
                review(ReviewReason::RunsAProgram),
            ),
            (
                "mcp tool",
                Execute,
                true,
                vec![],
                review(ReviewReason::ExternalTool),
            ),
            (
                "mcp tool with paths",
                Execute,
                true,
                vec![Inside],
                review(ReviewReason::ExternalTool),
            ),
            // An MCP server saying its tool only reads isn't trusted.
            (
                "mcp tool claiming read",
                Read,
                true,
                vec![],
                review(ReviewReason::ExternalTool),
            ),
            (
                "mcp read, good path",
                Read,
                true,
                vec![Inside],
                review(ReviewReason::ExternalTool),
            ),
            (
                "mcp write",
                Write,
                true,
                vec![Inside],
                review(ReviewReason::ExternalTool),
            ),
        ];
        for (name, kind, from_mcp, targets, want) in cases {
            let got = evaluate(Call {
                kind,
                from_mcp,
                targets: &targets,
            });
            assert_eq!(got, want, "{name}");
        }
    }

    #[test]
    fn every_combination_blocks_on_any_refusal_and_never_allows_more_than_reads() {
        let checks = [TargetCheck::Inside, refused("r")];
        for kind in [Read, Write, Execute] {
            for from_mcp in [false, true] {
                for n in 0..=3usize {
                    // Every mix of n targets.
                    for mask in 0..(1u32 << n) {
                        let targets: Vec<_> = (0..n)
                            .map(|i| checks[((mask >> i) & 1) as usize].clone())
                            .collect();
                        let got = evaluate(Call {
                            kind,
                            from_mcp,
                            targets: &targets,
                        });
                        let any_refused = mask != 0;
                        match &got {
                            Verdict::Block(_) => {
                                assert!(any_refused, "{kind:?} {from_mcp} {targets:?}")
                            }
                            Verdict::Allow => {
                                assert!(
                                    !any_refused && kind == Read && !from_mcp,
                                    "{kind:?} {from_mcp} {targets:?}"
                                )
                            }
                            Verdict::NeedsReview(_) => {
                                assert!(
                                    !any_refused && (kind != Read || from_mcp),
                                    "{kind:?} {from_mcp} {targets:?}"
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn reasons_read_well() {
        assert_eq!(ReviewReason::ChangesFiles.text(), "It changes files");
        assert_eq!(
            ReviewReason::ExternalTool.text(),
            "It's a tool from an MCP server"
        );
    }
}
