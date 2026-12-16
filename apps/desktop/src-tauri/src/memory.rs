//! Memory: two short Markdown files in the agent folder that every reply starts from.
//! `Memory/MEMORY.md` holds what the model has learned about the work, `Memory/USER.md` what it
//! knows about you. Each entry is one bullet line, so both files read and edit well in Obsidian.
//! The files have a size limit, so the model has to merge or drop old entries to add new ones
//! instead of piling up. The `memory` tool is the only thing that writes them: it goes through
//! the same approval as any other note edit and shows the change as a diff.

use serde_json::{json, Value};

use crate::gate::{Action, LibraryRef, Target, Tool, ToolContext, ToolEnv, ToolKind};

/// Where the files live inside the agent folder.
pub const FOLDER: &str = "Memory";
const MEMORY_FILE: &str = "MEMORY.md";
const USER_FILE: &str = "USER.md";
/// Most characters of entries in each file.
const MEMORY_LIMIT: usize = 2200;
const USER_LIMIT: usize = 1400;
const MAX_READ_BYTES: usize = 64 * 1024;

/// The two file names, for the permission gate.
pub const FILES: [&str; 2] = [MEMORY_FILE, USER_FILE];

const BULLET: &str = "- ";

/// The entry on a bullet line (`-`, `*` or `+`, as Obsidian writes them), with its spaces
/// collapsed. None for any other line.
fn entry_of(line: &str) -> Option<String> {
    let rest = ["- ", "* ", "+ "]
        .iter()
        .find_map(|b| line.trim_start().strip_prefix(b))?;
    Some(rest.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// The agent folder's library, the only place memory is kept: it is the only place chats read it
/// back from.
fn agent_lib(env: &ToolEnv, input: &Value) -> Result<LibraryRef, String> {
    let Some(agent) = env.agent_library.as_deref() else {
        return Err(
            "Memory needs an agent folder. Choose one in Settings › Libraries, then try again."
                .into(),
        );
    };
    let lib = env
        .library(input.get("library").and_then(Value::as_str))
        .or_else(|_| env.library(Some(agent)))?;
    if lib.id != agent {
        let label = env
            .libraries
            .iter()
            .find(|l| l.id == agent)
            .map_or(agent, |l| l.label.as_str());
        return Err(format!(
            "Memory is kept in the agent folder, the library \"{label}\""
        ));
    }
    Ok(lib.clone())
}

fn which(input: &Value) -> Result<(&'static str, usize), String> {
    match input.get("file").and_then(Value::as_str).map(str::trim) {
        Some("memory") => Ok((MEMORY_FILE, MEMORY_LIMIT)),
        Some("user") => Ok((USER_FILE, USER_LIMIT)),
        _ => Err("\"file\" must be \"memory\" or \"user\"".into()),
    }
}

fn text_of(input: &Value, key: &str) -> Option<String> {
    let t = input
        .get(key)
        .and_then(Value::as_str)?
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    (!t.is_empty()).then_some(t)
}

fn used(lines: &[String]) -> usize {
    lines
        .iter()
        .filter_map(|l| entry_of(l))
        .map(|e| e.chars().count())
        .sum()
}

/// The one entry that contains `find`, as an index into `lines`.
fn locate(lines: &[String], find: &str) -> Result<usize, String> {
    let hits: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| entry_of(l).is_some_and(|e| e.contains(find)))
        .map(|(i, _)| i)
        .collect();
    match hits.as_slice() {
        [one] => Ok(*one),
        [] => Err(format!("No entry contains \"{find}\"")),
        many => Err(format!(
            "{} entries contain \"{find}\"; use more of the entry's words",
            many.len()
        )),
    }
}

/// The file's text after the change, or why the change can't be made. Lines that aren't entries
/// (a heading you wrote in Obsidian) are kept where they are.
fn apply(current: &str, input: &Value, limit: usize) -> Result<String, String> {
    let mut lines: Vec<String> = current.lines().map(str::to_string).collect();
    let before = used(&lines);
    let action = input.get("action").and_then(Value::as_str).unwrap_or("");
    match action {
        "add" => {
            let text = text_of(input, "text").ok_or("\"text\" is required to add an entry")?;
            if lines.iter().any(|l| entry_of(l).is_some_and(|e| e == text)) {
                return Err("That entry is already saved".into());
            }
            lines.push(format!("{BULLET}{text}"));
        }
        "replace" => {
            let find = text_of(input, "find").ok_or("\"find\" is required to replace an entry")?;
            let text = text_of(input, "text").ok_or("\"text\" is required to replace an entry")?;
            let i = locate(&lines, &find)?;
            lines[i] = format!("{BULLET}{text}");
        }
        "remove" => {
            let find = text_of(input, "find").ok_or("\"find\" is required to remove an entry")?;
            let i = locate(&lines, &find)?;
            lines.remove(i);
        }
        _ => return Err("\"action\" must be \"add\", \"replace\" or \"remove\"".into()),
    }
    let now = used(&lines);
    // A file you grew past its limit can still be shrunk, a step at a time.
    if now > limit && now > before {
        return Err(format!(
            "Memory would be {now} of {limit} characters. Merge or remove older entries (replace or remove) to make room, then add this one."
        ));
    }
    let out = lines.join("\n");
    Ok(if out.trim().is_empty() {
        String::new()
    } else {
        format!("{out}\n")
    })
}

pub struct MemoryTool;

fn path(file: &str) -> String {
    format!("{FOLDER}/{file}")
}

fn read_current(ctx: &ToolContext, library: &str, path: &str) -> Result<String, String> {
    let p = ctx
        .guard
        .resolve(Some(library), path)
        .map_err(|e| e.to_string())?;
    if !ctx.guard.exists(&p).map_err(|e| e.to_string())? {
        return Ok(String::new());
    }
    // Read one byte more than the limit: a longer file is never rewritten from a cut copy.
    let bytes = ctx
        .guard
        .read_prefix(&p, MAX_READ_BYTES + 1)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_READ_BYTES {
        return Err(format!(
            "{path} is larger than 64 KB; shorten it in Obsidian first"
        ));
    }
    let text = String::from_utf8(bytes).map_err(|_| format!("{path} isn't text"))?;
    Ok(text.replace("\r\n", "\n"))
}

impl Tool for MemoryTool {
    fn name(&self) -> &str {
        "memory"
    }
    fn description(&self) -> &str {
        "Keep short notes that every future chat starts with. file \"memory\" is for what you learned about the work (conventions, decisions, how things are set up); file \"user\" is for what you know about the person (preferences, role, how they like to work). Save only what will still matter later, not what happened in this chat. Each entry is one short line. Actions: add (text), replace (find a word or phrase from one entry, text is the new entry), remove (find). The files have a size limit: when one is full, merge or remove old entries first. Changes show up in the next chat. Needs an agent folder; it is kept there."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "The agent folder's library"},
                "file": {"type": "string", "enum": ["memory", "user"]},
                "action": {"type": "string", "enum": ["add", "replace", "remove"]},
                "text": {"type": "string", "description": "The entry, for add and replace"},
                "find": {"type": "string", "description": "Words from the one entry to replace or remove"}
            },
            "required": ["file", "action"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let lib = agent_lib(env, input)?;
        let (file, limit) = which(input)?;
        // Check the shape of the request now; whether it applies is checked against the file.
        if let Err(e) = apply("", input, limit) {
            if !e.contains("No entry contains") {
                return Err(e);
            }
        }
        let verb = input.get("action").and_then(Value::as_str).unwrap_or("");
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Memory: {verb} an entry in {file} ({})", lib.label),
            details: String::new(),
            targets: vec![Target {
                library_id: Some(lib.id),
                path: path(file),
            }],
        })
    }
    fn preview(&self, input: &Value, ctx: &ToolContext, action: &mut Action) -> Result<(), String> {
        let lib = agent_lib(ctx.env, input)?;
        let (file, limit) = which(input)?;
        let current = read_current(ctx, &lib.id, &path(file))?;
        let new = apply(&current, input, limit)?;
        action.details = crate::vault_tools::line_diff(&current, &new);
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let lib = agent_lib(ctx.env, input)?;
        let (file, limit) = which(input)?;
        let rel = path(file);
        // Read again: if the file changed since the approval, the change must still apply.
        let current = read_current(ctx, &lib.id, &rel)?;
        let new = apply(&current, input, limit)?;
        let folder = ctx
            .guard
            .resolve(Some(&lib.id), FOLDER)
            .map_err(|e| e.to_string())?;
        ctx.guard
            .create_dir_all(&folder)
            .map_err(|e| format!("Couldn't make the {FOLDER} folder: {e}"))?;
        let p = ctx
            .guard
            .resolve(Some(&lib.id), &rel)
            .map_err(|e| e.to_string())?;
        ctx.guard
            .write_atomic(&p, new.as_bytes())
            .map_err(|e| format!("Couldn't save {rel}: {e}"))?;
        let left = limit.saturating_sub(used(&new.lines().map(str::to_string).collect::<Vec<_>>()));
        Ok(format!("Saved to {rel} ({left} characters left)"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::LibraryRef;
    use crate::pathguard::PathGuard;

    fn setup() -> (tempfile::TempDir, PathGuard, ToolEnv) {
        let dir = tempfile::tempdir().unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("lib", dir.path()).unwrap();
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "lib".into(),
                label: "Agent".into(),
            }],
            agent_library: Some("lib".into()),
            ..Default::default()
        };
        (dir, guard, env)
    }

    fn call(input: Value, guard: &PathGuard, env: &ToolEnv) -> Result<String, String> {
        let ctx = ToolContext { guard, env };
        MemoryTool.plan(&input, env)?;
        MemoryTool.run(&input, &ctx)
    }

    #[test]
    fn adds_replaces_and_removes_entries() {
        let (d, g, env) = setup();
        call(
            json!({"file": "memory", "action": "add", "text": "Releases are built locally"}),
            &g,
            &env,
        )
        .unwrap();
        call(
            json!({"file": "memory", "action": "add", "text": "Tests run with pnpm test"}),
            &g,
            &env,
        )
        .unwrap();
        call(
            json!({"file": "memory", "action": "replace", "find": "built locally", "text": "Releases are built on this Mac"}),
            &g,
            &env,
        )
        .unwrap();
        let file = d.path().join("Memory/MEMORY.md");
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "- Releases are built on this Mac\n- Tests run with pnpm test\n"
        );
        call(
            json!({"file": "memory", "action": "remove", "find": "pnpm"}),
            &g,
            &env,
        )
        .unwrap();
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "- Releases are built on this Mac\n"
        );
    }

    #[test]
    fn refuses_duplicates_unclear_matches_and_a_full_file() {
        let (_d, g, env) = setup();
        let add = |t: &str| json!({"file": "user", "action": "add", "text": t});
        call(add("Likes short answers"), &g, &env).unwrap();
        assert!(call(add("Likes short answers"), &g, &env)
            .unwrap_err()
            .contains("already saved"));
        call(add("Likes short plans"), &g, &env).unwrap();
        let unclear = call(
            json!({"file": "user", "action": "remove", "find": "Likes short"}),
            &g,
            &env,
        )
        .unwrap_err();
        assert!(unclear.contains("2 entries"));
        let full = call(add(&"x".repeat(USER_LIMIT)), &g, &env).unwrap_err();
        assert!(full.contains("Merge or remove"), "{full}");
    }

    #[test]
    fn keeps_lines_that_are_not_entries_and_checks_the_request() {
        assert_eq!(
            apply(
                "# Notes\n- one\n",
                &json!({"action": "add", "text": "two"}),
                100
            )
            .unwrap(),
            "# Notes\n- one\n- two\n"
        );
        let (_d, _g, env) = setup();
        for bad in [
            json!({"file": "other", "action": "add", "text": "x"}),
            json!({"file": "memory", "action": "add"}),
            json!({"file": "memory", "action": "wipe"}),
            json!({"file": "memory", "action": "remove"}),
        ] {
            assert!(MemoryTool.plan(&bad, &env).is_err(), "{bad}");
        }
    }

    #[test]
    fn never_rewrites_a_file_it_could_only_partly_read() {
        let (d, g, env) = setup();
        std::fs::create_dir_all(d.path().join("Memory")).unwrap();
        let big = format!("- first\n{}\n", "x".repeat(MAX_READ_BYTES));
        std::fs::write(d.path().join("Memory/MEMORY.md"), &big).unwrap();
        let err = call(
            json!({"file": "memory", "action": "add", "text": "new"}),
            &g,
            &env,
        )
        .unwrap_err();
        assert!(err.contains("larger than 64 KB"), "{err}");
        assert_eq!(
            std::fs::read_to_string(d.path().join("Memory/MEMORY.md")).unwrap(),
            big
        );
    }

    #[test]
    fn is_kept_only_in_the_agent_folder() {
        let (_d, g, mut env) = setup();
        let add = json!({"file": "user", "action": "add", "text": "Likes tea"});
        env.libraries.push(LibraryRef {
            id: "other".into(),
            label: "Other".into(),
        });
        // Naming another library is refused, and naming none uses the agent folder.
        let err = call(
            json!({"library": "Other", "file": "user", "action": "add", "text": "x"}),
            &g,
            &env,
        )
        .unwrap_err();
        assert!(err.contains("agent folder"), "{err}");
        assert!(call(add.clone(), &g, &env).is_ok());
        env.agent_library = None;
        let err = call(add, &g, &env).unwrap_err();
        assert!(err.contains("needs an agent folder"), "{err}");
    }

    #[test]
    fn a_file_over_its_limit_can_be_shrunk_and_other_bullets_are_matched() {
        let (d, g, env) = setup();
        std::fs::create_dir_all(d.path().join("Memory")).unwrap();
        let long = "y".repeat(USER_LIMIT + 100);
        std::fs::write(
            d.path().join("Memory/USER.md"),
            format!("  # Notes\n* Deploys   happen on Fridays\n- {long}\n"),
        )
        .unwrap();
        // Growing it is refused; making it smaller is allowed, though it is still over.
        let grow = json!({"file": "user", "action": "add", "text": "more"});
        assert!(call(grow, &g, &env)
            .unwrap_err()
            .contains("Merge or remove"));
        call(
            json!({"file": "user", "action": "replace", "find": "yyyy", "text": &long[..USER_LIMIT + 50]}),
            &g,
            &env,
        )
        .unwrap();
        // A `*` bullet with extra spaces is found, and the heading's indent is untouched.
        call(
            json!({"file": "user", "action": "remove", "find": "Deploys happen"}),
            &g,
            &env,
        )
        .unwrap();
        let text = std::fs::read_to_string(d.path().join("Memory/USER.md")).unwrap();
        assert!(text.starts_with("  # Notes\n- yyyy"), "{text}");
        assert!(!text.contains("Deploys"));
    }
}
