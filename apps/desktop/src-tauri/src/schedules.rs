//! Scheduled tasks: Markdown files in the agent folder's `Schedules` folder. Each has a cron line
//! and a prompt (docs/decisions.md, "Scheduled tasks"). This module lists, writes and deletes
//! the files and lets the assistant add one; the webview decides when one is due and runs it,
//! because replies are streamed there.

use serde::Serialize;
use serde_json::{json, Value};

use crate::gate::{Action, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::pathguard::PathGuard;

pub const FOLDER: &str = "Schedules";
const MAX_SCHEDULES: usize = 100;
const MAX_BYTES: usize = 32 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleFile {
    /// Path in the library, such as `Schedules/weekly-report.md`.
    pub path: String,
    pub text: String,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// A file name for a schedule: lowercase letters and digits, joined by single dashes.
pub fn slug_of(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_end_matches('-').chars().take(60).collect()
}

/// A file name (without `.md`) that stays inside the folder: no slashes, no leading dot, no
/// control characters. Files made by hand in Obsidian may have spaces and capitals.
fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 100
        && !name.starts_with('.')
        && !name
            .chars()
            .any(|c| c == '/' || c == '\\' || c.is_control())
}

fn path_of(slug: &str) -> Result<String, String> {
    if !plain_name(slug) {
        return Err("That isn't a schedule name".into());
    }
    Ok(format!("{FOLDER}/{slug}.md"))
}

/// Every schedule file in a library, by name. Files over 32 KB or not text are skipped.
pub fn list(guard: &PathGuard, library: &str) -> Result<Vec<ScheduleFile>, String> {
    let Ok(dir) = guard.resolve(Some(library), FOLDER) else {
        return Ok(vec![]);
    };
    let Ok(entries) = guard.read_dir(&dir) else {
        return Ok(vec![]);
    };
    let mut out = Vec::new();
    for entry in entries {
        let Some(stem) = entry.name.strip_suffix(".md") else {
            continue;
        };
        if entry.is_dir || !plain_name(stem) {
            continue;
        }
        let path = format!("{FOLDER}/{}", entry.name);
        let Ok(file) = guard.resolve(Some(library), &path) else {
            continue;
        };
        let Ok(bytes) = guard.read_prefix(&file, MAX_BYTES + 1) else {
            continue;
        };
        if bytes.len() > MAX_BYTES {
            continue;
        }
        if let Ok(text) = String::from_utf8(bytes) {
            out.push(ScheduleFile { path, text });
        }
        if out.len() >= MAX_SCHEDULES {
            break;
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Writes a schedule, replacing the file of that name if there is one.
pub fn write(guard: &PathGuard, library: &str, slug: &str, text: &str) -> Result<String, String> {
    let path = path_of(slug)?;
    if text.len() > MAX_BYTES {
        return Err("That schedule is too long".into());
    }
    let dir = guard.resolve(Some(library), FOLDER).map_err(err)?;
    guard.create_dir_all(&dir).map_err(err)?;
    let file = guard.resolve(Some(library), &path).map_err(err)?;
    guard.write_atomic(&file, text.as_bytes()).map_err(err)?;
    Ok(path)
}

pub fn delete(guard: &PathGuard, library: &str, slug: &str) -> Result<(), String> {
    let path = path_of(slug)?;
    let file = guard.resolve(Some(library), &path).map_err(err)?;
    guard.remove_file(&file).map_err(err)
}

/// Whether `field` is a valid cron field: `*`, numbers, ranges, lists and `/step`, within `lo..=hi`.
fn field_ok(field: &str, lo: u32, hi: u32) -> bool {
    let num = |s: &str| s.parse::<u32>().ok().filter(|n| (lo..=hi).contains(n));
    !field.is_empty()
        && field.split(',').all(|part| {
            let (range, step) = match part.split_once('/') {
                Some((r, s)) => (r, Some(s)),
                None => (part, None),
            };
            if step.is_some_and(|s| s.parse::<u32>().ok().is_none_or(|n| n == 0)) {
                return false;
            }
            match range {
                "*" => true,
                r => match r.split_once('-') {
                    Some((a, b)) => matches!((num(a), num(b)), (Some(a), Some(b)) if a <= b),
                    None => num(r).is_some(),
                },
            }
        })
}

/// A five-field cron line: minute hour day-of-month month day-of-week (0 or 7 is Sunday).
pub fn valid_cron(cron: &str) -> bool {
    let f: Vec<&str> = cron.split_whitespace().collect();
    f.len() == 5
        && field_ok(f[0], 0, 59)
        && field_ok(f[1], 0, 23)
        && field_ok(f[2], 1, 31)
        && field_ok(f[3], 1, 12)
        && field_ok(f[4], 0, 7)
}

fn one_line(v: &str) -> String {
    v.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('"', "'")
}

/// The assistant adds a schedule; it always asks first and never changes or removes one.
pub struct AddSchedule;

struct Fields {
    name: String,
    cron: String,
    mode: &'static str,
    prompt: String,
}

fn fields_of(input: &Value) -> Result<Fields, String> {
    let get = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let name = one_line(get("name"));
    if slug_of(&name).is_empty() {
        return Err("Give the schedule a name".into());
    }
    let cron = get("cron").split_whitespace().collect::<Vec<_>>().join(" ");
    if !valid_cron(&cron) {
        return Err("\"cron\" must be five fields: minute hour day-of-month month day-of-week, such as 0 9 * * 1 for Mondays at 9:00".into());
    }
    let prompt = get("prompt").trim().to_string();
    if prompt.is_empty() {
        return Err("Say what the scheduled run should do".into());
    }
    let mode = if get("mode") == "accept-edits" {
        "accept-edits"
    } else {
        "plan"
    };
    Ok(Fields {
        name,
        cron,
        mode,
        prompt,
    })
}

impl Tool for AddSchedule {
    fn name(&self) -> &str {
        "add_schedule"
    }
    fn description(&self) -> &str {
        "Add a scheduled task: a prompt the app runs by itself on a cron schedule while it is open, saving each run as a chat. Use it only when the user asks for something to happen regularly. It runs with no one to approve anything: in \"plan\" mode (the default) it can only read, in \"accept-edits\" it can also write notes, and anything that would need approval is skipped. Write the prompt so it makes sense with no other context. It adds a new schedule, never changes one."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "The agent folder's library"},
                "name": {"type": "string", "description": "A short name, such as \"Monday summary\""},
                "cron": {"type": "string", "description": "Five fields: minute hour day-of-month month day-of-week, in the user's local time. 0 9 * * 1 is Mondays at 9:00"},
                "prompt": {"type": "string", "description": "What to do on each run"},
                "mode": {"type": "string", "enum": ["plan", "accept-edits"]}
            },
            "required": ["name", "cron", "prompt"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let lib = env
            .library(input.get("library").and_then(Value::as_str))?
            .clone();
        let f = fields_of(input)?;
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!(
                "Add the schedule \"{}\" ({}) in {}",
                f.name, f.cron, lib.label
            ),
            details: format!("Mode: {}\n\n{}", f.mode, f.prompt),
            targets: vec![Target {
                library_id: Some(lib.id),
                path: format!("{FOLDER}/{}.md", slug_of(&f.name)),
            }],
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let lib = ctx
            .env
            .library(input.get("library").and_then(Value::as_str))?;
        let f = fields_of(input)?;
        let slug = slug_of(&f.name);
        let path = path_of(&slug)?;
        let taken = ctx
            .guard
            .resolve(Some(&lib.id), &path)
            .ok()
            .and_then(|p| ctx.guard.exists(&p).ok())
            .unwrap_or(false);
        if taken {
            return Err("A schedule with that name already exists".into());
        }
        let text = format!(
            "---\nname: \"{}\"\ncron: \"{}\"\nmode: {}\nenabled: true\n---\n\n{}\n",
            f.name, f.cron, f.mode, f.prompt
        );
        write(ctx.guard, &lib.id, &slug, &text)?;
        Ok(format!(
            "Added the schedule \"{}\" in {} ({path}). It runs while the app is open.",
            f.name, lib.label
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::LibraryRef;
    use std::fs;

    fn fixture() -> (tempfile::TempDir, PathGuard, ToolEnv) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Agent");
        fs::create_dir_all(&root).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("a", &root).unwrap();
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "a".into(),
                label: "Agent".into(),
            }],
            ..Default::default()
        };
        (tmp, guard, env)
    }

    #[test]
    fn checks_cron_lines() {
        for ok in [
            "0 9 * * 1",
            "*/15 * * * *",
            "0 9,17 1-15 * 1-5",
            "30 6 * * 7",
        ] {
            assert!(valid_cron(ok), "{ok}");
        }
        for bad in [
            "",
            "0 9 * *",
            "60 * * * *",
            "* 24 * * *",
            "0 0 0 * *",
            "*/0 * * * *",
            "5-1 * * * *",
            "a * * * *",
            "0 9 * * * *",
        ] {
            assert!(!valid_cron(bad), "{bad}");
        }
    }

    #[test]
    fn writes_lists_and_deletes_only_inside_the_schedules_folder() {
        let (_t, guard, _env) = fixture();
        assert!(list(&guard, "a").unwrap().is_empty());
        let path = write(
            &guard,
            "a",
            "weekly-report",
            "---\ncron: \"0 9 * * 1\"\n---\nGo\n",
        )
        .unwrap();
        assert_eq!(path, "Schedules/weekly-report.md");
        write(&guard, "a", "weekly-report", "changed\n").unwrap();
        let all = list(&guard, "a").unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].text, "changed\n");
        // Nothing can reach outside the folder.
        // A name made by hand in Obsidian works too.
        write(&guard, "a", "Weekly Report", "by hand\n").unwrap();
        assert!(list(&guard, "a")
            .unwrap()
            .iter()
            .any(|f| f.path == "Schedules/Weekly Report.md"));
        delete(&guard, "a", "Weekly Report").unwrap();
        for bad in ["../x", "a/b", "a\\b", "", ".hidden", "..", "tab\there"] {
            assert!(write(&guard, "a", bad, "x").is_err(), "{bad}");
            assert!(delete(&guard, "a", bad).is_err(), "{bad}");
        }
        delete(&guard, "a", "weekly-report").unwrap();
        assert!(list(&guard, "a").unwrap().is_empty());
    }

    #[test]
    fn the_assistant_adds_a_new_schedule_and_never_replaces_one() {
        let (_t, guard, env) = fixture();
        let input = json!({"name": "Monday summary", "cron": "0 9 * * 1", "prompt": "Summarize last week", "mode": "bypass"});
        let tool = AddSchedule;
        let action = tool.plan(&input, &env).unwrap();
        assert_eq!(action.kind, ToolKind::Write);
        assert_eq!(action.targets[0].path, "Schedules/monday-summary.md");
        let ctx = ToolContext {
            guard: &guard,
            env: &env,
        };
        let out = tool.run(&input, &ctx).unwrap();
        assert!(out.contains("Added the schedule"));
        let text = &list(&guard, "a").unwrap()[0].text;
        // An unknown mode is plan, and the file says it's on.
        assert!(
            text.contains("mode: plan") && text.contains("enabled: true"),
            "{text}"
        );
        assert!(tool
            .run(&input, &ctx)
            .unwrap_err()
            .contains("already exists"));
        for bad in [
            json!({"name": " ", "cron": "0 9 * * 1", "prompt": "x"}),
            json!({"name": "x", "cron": "every day", "prompt": "x"}),
            json!({"name": "x", "cron": "0 9 * * 1", "prompt": " "}),
        ] {
            assert!(tool.plan(&bad, &env).is_err(), "{bad}");
        }
    }
}
