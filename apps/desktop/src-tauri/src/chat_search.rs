//! `search_chats`: lets the model look through your past chats. It uses the same in-memory index
//! as the app's search box (`search.rs`), so it ranks by where the words appear, leaves out the
//! file's metadata, can filter by date, and doesn't read every note in a library on each call.
//! It searches only the chat folders the chat is allowed to use.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use crate::gate::{Action, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::search::{parse_iso_ms, SearchIndex, SearchQuery};

/// The name the model calls it by; `lib.rs` builds the index before a call to it.
pub const NAME: &str = "search_chats";
const DEFAULT_RESULTS: usize = 8;
const MAX_RESULTS: usize = 20;
const DAY_MS: u64 = 86_400_000;

pub struct SearchChats(pub Arc<Mutex<SearchIndex>>);

/// `YYYY-MM-DD` (UTC) for milliseconds since 1970.
fn date_of(ms: u64) -> String {
    // Civil from days (Howard Hinnant's algorithm), the reverse of `parse_iso_ms`.
    let z = i64::try_from(ms / DAY_MS).unwrap_or(0) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// A date the model gave: `since` starts at the beginning of that day, `until` ends it.
fn day_bound(input: &Value, key: &str, end_of_day: bool) -> Result<Option<u64>, String> {
    let Some(raw) = input
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(None);
    };
    let ms = parse_iso_ms(raw)
        .ok_or_else(|| format!("\"{key}\" must be a date such as 2026-10-16, not \"{raw}\""))?;
    // A plain date means the whole day.
    Ok(Some(if end_of_day && raw.len() == 10 {
        ms + DAY_MS - 1
    } else {
        ms
    }))
}

/// The `since` and `until` bounds, refusing a period that ends before it starts.
fn period(input: &Value) -> Result<(Option<u64>, Option<u64>), String> {
    let from = day_bound(input, "since", false)?;
    let to = day_bound(input, "until", true)?;
    if let (Some(a), Some(b)) = (from, to) {
        if a > b {
            return Err("\"since\" must not be later than \"until\"".into());
        }
    }
    Ok((from, to))
}

impl Tool for SearchChats {
    fn name(&self) -> &str {
        NAME
    }
    fn description(&self) -> &str {
        "Search the user's past chats (only chats, not other notes) for words (all must appear) and \"exact phrases\". Best matches first. Use it when the user refers to something from an earlier conversation, or to check whether a topic came up before. Optional since and until (YYYY-MM-DD, UTC days) limit it to a period. Only chat folders are searched; use search_notes for other notes. Returns each chat's title, date and the words around the match; open one with read_note to see all of it. When you mention a chat, link it as [[path|title]] so the user can open it."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Words, and \"exact phrases\" in quotes"},
                "since": {"type": "string", "description": "Only chats updated on or after this date, YYYY-MM-DD"},
                "until": {"type": "string", "description": "Only chats updated on or before this date, YYYY-MM-DD"},
                "library": {"type": "string", "description": "Search only this chat folder"},
                "limit": {"type": "integer", "minimum": 1, "maximum": MAX_RESULTS}
            },
            "required": ["query"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let query = input
            .get("query")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .ok_or("A query is required")?;
        period(input)?;
        let libs = match input.get("library").and_then(Value::as_str) {
            Some(n) => vec![env.library(Some(n))?.clone()],
            None => env.libraries.clone(),
        };
        if libs.is_empty() {
            env.library(None)?;
        }
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Search past chats for {query}"),
            details: String::new(),
            targets: libs
                .iter()
                .map(|l| Target {
                    library_id: Some(l.id.clone()),
                    path: ".".into(),
                })
                .collect(),
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let query = input
            .get("query")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        if query.is_empty() {
            return Err("A query is required".into());
        }
        let libs = match input.get("library").and_then(Value::as_str) {
            Some(n) => vec![ctx.env.library(Some(n))?.clone()],
            None => ctx.env.libraries.clone(),
        };
        let limit = input
            .get("limit")
            .and_then(Value::as_u64)
            .map_or(DEFAULT_RESULTS, |n| (n as usize).clamp(1, MAX_RESULTS));
        let found = {
            let index = self.0.lock().map_err(|_| "The chat index is busy")?;
            if !index.is_built() {
                return Err("The chat index isn't ready yet; try again in a moment".into());
            }
            index.search(&SearchQuery {
                text: query.to_string(),
                library_ids: libs.iter().map(|l| l.id.clone()).collect(),
                from_ms: period(input)?.0,
                to_ms: period(input)?.1,
                limit: Some(limit),
                skip_helpers: true,
                ..Default::default()
            })
        };
        if found.hits.is_empty() {
            return Ok(format!(
                "No chats match \"{query}\". Only chat folders are searched; try search_notes for other notes."
            ));
        }
        let mut out = format!(
            "{} of {} matching chats (best first):\n",
            found.hits.len(),
            found.total
        );
        for (i, hit) in found.hits.iter().enumerate() {
            let label = libs
                .iter()
                .find(|l| l.id == hit.library_id)
                .map_or("", |l| l.label.as_str());
            let title = if hit.title.is_empty() {
                "Untitled"
            } else {
                hit.title.as_str()
            };
            let date = hit.updated_ms.map_or("no date".to_string(), date_of);
            out.push_str(&format!(
                "\n{}. {title} ({date}) — {label} / {}\n",
                i + 1,
                hit.path
            ));
            if !hit.snippet.is_empty() {
                out.push_str(&format!("   {}\n", hit.snippet));
            }
        }
        if found.total > found.hits.len() {
            out.push_str("\nMore chats match; narrow the words or dates to see others.");
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::LibraryRef;
    use crate::pathguard::PathGuard;
    use crate::settings::{Library, LibraryRole, Settings};
    use std::fs;

    fn chat(title: &str, updated: &str, body: &str) -> String {
        format!("---\ntype: Chat\ntitle: \"{title}\"\nupdated: \"{updated}\"\n---\n\n{body}")
    }

    struct Fixture {
        _tmp: tempfile::TempDir,
        guard: PathGuard,
        env: ToolEnv,
        index: Arc<Mutex<SearchIndex>>,
    }

    fn fixture() -> Fixture {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("A");
        let b = tmp.path().join("B");
        fs::create_dir_all(a.join("LLM Chats")).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(
            a.join("LLM Chats/saturn.md"),
            chat(
                "Saturn V stages",
                "2026-10-16T09:00:00.000Z",
                "## User\n\nHow many stages did the Saturn V have?\n\n## Assistant\n\nThree stages.\n",
            ),
        )
        .unwrap();
        fs::write(
            a.join("LLM Chats/old.md"),
            chat(
                "Old rockets",
                "2026-03-02T09:00:00Z",
                "## User\n\nSaturn rockets in the sixties\n",
            ),
        )
        .unwrap();
        fs::write(a.join("note.md"), "---\ntype: Note\n---\nSaturn rings\n").unwrap();
        // A helper's chat: the assistant's own search leaves it out.
        fs::write(
            a.join("LLM Chats/helper.md"),
            "---\ntype: Chat\ntitle: \"Helper: saturn\"\nupdated: \"2026-10-18T09:00:00Z\"\ntags:\n  - llm-chats\n  - subagent\n---\n\n## User\n\nLook up Saturn\n",
        )
        .unwrap();
        fs::write(
            b.join("other.md"),
            chat("Other", "2026-10-17T09:00:00Z", "## User\n\nSaturn in B\n"),
        )
        .unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("a", &a).unwrap();
        guard.add_root("b", &b).unwrap();
        let settings = Settings {
            libraries: vec![
                Library {
                    id: "a".into(),
                    label: "A".into(),
                    path: a.to_string_lossy().into_owned(),
                    role: LibraryRole::Chats,
                },
                Library {
                    id: "b".into(),
                    label: "B".into(),
                    path: b.to_string_lossy().into_owned(),
                    role: LibraryRole::Chats,
                },
            ],
            ..Default::default()
        };
        let mut idx = SearchIndex::default();
        idx.rebuild(&settings, &guard);
        let env = ToolEnv {
            libraries: vec![
                LibraryRef {
                    id: "a".into(),
                    label: "A".into(),
                },
                LibraryRef {
                    id: "b".into(),
                    label: "B".into(),
                },
            ],
            ..Default::default()
        };
        Fixture {
            _tmp: tmp,
            guard,
            env,
            index: Arc::new(Mutex::new(idx)),
        }
    }

    fn run(f: &Fixture, input: Value) -> Result<String, String> {
        let tool = SearchChats(f.index.clone());
        tool.plan(&input, &f.env)?;
        tool.run(
            &input,
            &ToolContext {
                guard: &f.guard,
                env: &f.env,
            },
        )
    }

    #[test]
    fn dates_round_trip() {
        for iso in ["1970-01-01", "2000-02-29", "2026-10-16", "2026-12-31"] {
            assert_eq!(date_of(parse_iso_ms(iso).unwrap()), iso);
        }
    }

    #[test]
    fn finds_chats_only_best_first_with_dates_and_snippets() {
        let f = fixture();
        let out = run(&f, json!({"query": "saturn"})).unwrap();
        // The loose note is not a chat; the three chats are.
        assert!(out.starts_with("3 of 3 matching chats"), "{out}");
        assert!(out.contains("Saturn V stages (2026-10-16)"));
        assert!(out.contains("A / LLM Chats/saturn.md"));
        assert!(out.contains("How many stages did the Saturn V have?"));
        assert!(!out.contains("note.md"));
        assert!(!out.contains("Helper: saturn"), "{out}");
        assert!(!out.contains("Saturn rings"));
    }

    #[test]
    fn narrows_by_dates_and_folder() {
        let f = fixture();
        let since = run(&f, json!({"query": "saturn", "since": "2026-10-01"})).unwrap();
        assert!(since.starts_with("2 of 2"), "{since}");
        assert!(!since.contains("Old rockets"));
        // `until` covers the whole day it names.
        let day = run(
            &f,
            json!({"query": "saturn", "since": "2026-10-16", "until": "2026-10-16"}),
        )
        .unwrap();
        assert!(
            day.starts_with("1 of 1") && day.contains("Saturn V stages"),
            "{day}"
        );
        let only_b = run(&f, json!({"query": "saturn", "library": "B"})).unwrap();
        assert!(
            only_b.starts_with("1 of 1") && only_b.contains("Other"),
            "{only_b}"
        );
        assert_eq!(
            run(&f, json!({"query": "zzzz"})).unwrap(),
            "No chats match \"zzzz\". Only chat folders are searched; try search_notes for other notes."
        );
    }

    #[test]
    fn stays_inside_the_folders_the_chat_may_use() {
        let mut f = fixture();
        f.env.libraries.retain(|l| l.id == "a");
        f.env.limited = true;
        let out = run(&f, json!({"query": "saturn"})).unwrap();
        assert!(out.starts_with("2 of 2") && !out.contains("Other"), "{out}");
        assert!(run(&f, json!({"query": "saturn", "library": "B"})).is_err());
    }

    #[test]
    fn says_so_for_bad_requests_and_a_missing_index() {
        let f = fixture();
        for bad in [
            json!({"query": "  "}),
            json!({"query": "x", "since": "last week"}),
            json!({"query": "x", "until": "2026-13-40"}),
            json!({"query": "x", "since": "2026-12-01", "until": "2026-11-01"}),
        ] {
            assert!(run(&f, bad.clone()).is_err(), "{bad}");
        }
        let cold = Fixture {
            index: Arc::new(Mutex::new(SearchIndex::default())),
            ..fixture()
        };
        assert!(run(&cold, json!({"query": "saturn"}))
            .unwrap_err()
            .contains("isn't ready"));
    }
}
