//! Skills: folders with a `SKILL.md` (the Agent Skills format) kept in a library, in `Skills/`
//! (visible in Obsidian, for any model), `.agents/skills/` or `.claude/skills/`. Interfacer lists them in the Skills view and the model
//! reads them with `read_skill`. Everything goes through the path guard, so a skill can't reach
//! outside its library. Hidden folders can't be read as notes or reference files, so skills have
//! their own reader, limited to these two folders.

use serde::Serialize;
use serde_json::{json, Value};

use crate::gate::{Action, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::pathguard::PathGuard;

/// Where skills live inside a library. The first wins when a name is in both.
pub const ROOTS: [&str; 3] = ["Skills", ".agents/skills", ".claude/skills"];
const SKILL_FILE: &str = "SKILL.md";
const MAX_SKILLS: usize = 300;
/// A skill's heading is read from the start of its file.
const HEAD_BYTES: usize = 16 * 1024;
const MAX_READ_BYTES: usize = 100 * 1024;
const MAX_FILES: usize = 200;
const MAX_DEPTH: usize = 4;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    /// The skill's folder in its library, such as `.claude/skills/icm-architect`.
    pub folder: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillText {
    pub text: String,
    pub truncated: bool,
    /// The other files in the skill's folder (relative paths), for the model to read on demand.
    pub files: Vec<String>,
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// `name` and `description` from a file's frontmatter. Values can be quoted, or folded onto
/// following indented lines (`>`, `|` or plain continuation).
pub fn frontmatter(text: &str) -> (Option<String>, Option<String>) {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let Some(rest) = text.strip_prefix("---\n") else {
        return (None, None);
    };
    let block = match rest.find("\n---") {
        Some(end) => &rest[..end],
        None => return (None, None),
    };
    let lines: Vec<&str> = block.lines().collect();
    let (mut name, mut description) = (None, None);
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        if line.starts_with(char::is_whitespace) {
            continue;
        }
        let key = key.trim();
        if key != "name" && key != "description" {
            continue;
        }
        let mut value = value.trim().to_string();
        // Folded or literal block, or a plain value continued on indented lines.
        let block_marker = matches!(value.as_str(), ">" | ">-" | "|" | "|-" | ">+" | "|+");
        let mut parts: Vec<String> = Vec::new();
        if !block_marker && !value.is_empty() {
            parts.push(value.clone());
        }
        while i < lines.len() && lines[i].starts_with(char::is_whitespace) {
            let t = lines[i].trim();
            if !t.is_empty() {
                parts.push(t.to_string());
            }
            i += 1;
        }
        value = parts.join(" ");
        let value = unquote(value.trim()).trim().to_string();
        if value.is_empty() {
            continue;
        }
        if key == "name" {
            name = Some(value);
        } else {
            description = Some(value);
        }
    }
    (name, description)
}

/// A value without one matching pair of quotes around it; quotes inside stay.
fn unquote(v: &str) -> &str {
    for q in ['"', '\''] {
        if let Some(inner) = v.strip_prefix(q).and_then(|r| r.strip_suffix(q)) {
            return inner;
        }
    }
    v
}

/// A folder name that is a single, plain path segment.
pub(crate) fn plain_segment(s: &str) -> bool {
    !s.is_empty() && s != "." && s != ".." && !s.contains(['/', '\\', '\0']) && !s.starts_with('.')
}

/// Every skill in a library, in both places, sorted by name.
pub fn list(guard: &PathGuard, library: &str) -> Result<Vec<SkillInfo>, String> {
    let mut out: Vec<SkillInfo> = Vec::new();
    'roots: for root in ROOTS {
        let Ok(dir) = guard.resolve(Some(library), root) else {
            continue;
        };
        let Ok(entries) = guard.read_dir(&dir) else {
            continue;
        };
        for entry in entries {
            if !entry.is_dir || !plain_segment(&entry.name) {
                continue;
            }
            let folder = format!("{root}/{}", entry.name);
            let Ok(file) = guard.resolve(Some(library), &format!("{folder}/{SKILL_FILE}")) else {
                continue;
            };
            let Ok(bytes) = guard.read_prefix(&file, HEAD_BYTES) else {
                continue;
            };
            let (name, description) = frontmatter(&String::from_utf8_lossy(&bytes));
            let name = name.unwrap_or_else(|| entry.name.clone());
            if out.iter().any(|s| s.name.eq_ignore_ascii_case(&name)) {
                continue;
            }
            out.push(SkillInfo {
                name,
                description: description.unwrap_or_default(),
                folder,
            });
            if out.len() >= MAX_SKILLS {
                break 'roots;
            }
        }
    }
    out.sort_by_key(|s| s.name.to_lowercase());
    Ok(out)
}

/// The longest a new skill's instructions can be.
const MAX_NEW_BYTES: usize = 100 * 1024;

/// A folder name for a skill: lowercase letters and digits, joined by single dashes.
pub(crate) fn slug_of(name: &str) -> String {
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

/// A frontmatter value on one line, without the quote marks that would end it early.
fn one_line(v: &str) -> String {
    v.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .replace('"', "'")
}

/// Makes a skill in the library's `Skills` folder: `Skills/<name>/SKILL.md`, with the name and
/// description in its frontmatter and your instructions below. It never replaces a skill, and a
/// name that another skill already has is refused.
pub fn create(
    guard: &PathGuard,
    library: &str,
    name: &str,
    description: &str,
    instructions: &str,
) -> Result<SkillInfo, String> {
    let name = one_line(name);
    let description = one_line(description);
    let slug = slug_of(&name);
    if slug.is_empty() {
        return Err("Give the skill a name".into());
    }
    if instructions.trim().is_empty() {
        return Err("Add instructions for the skill".into());
    }
    if instructions.len() > MAX_NEW_BYTES {
        return Err("Those instructions are too long".into());
    }
    if list(guard, library)?
        .iter()
        .any(|s| s.name.eq_ignore_ascii_case(&name))
    {
        return Err("A skill with that name already exists".into());
    }
    let folder = format!("{}/{slug}", ROOTS[0]);
    let dir = guard.resolve(Some(library), &folder).map_err(err)?;
    if guard.exists(&dir).map_err(err)? {
        return Err("A skill with that name already exists".into());
    }
    guard.create_dir_all(&dir).map_err(err)?;
    let file = guard
        .resolve(Some(library), &format!("{folder}/{SKILL_FILE}"))
        .map_err(err)?;
    let text = format!(
        "---\nname: \"{name}\"\ndescription: \"{description}\"\n---\n\n{}\n",
        instructions.trim_end()
    );
    guard.write_new(&file, text.as_bytes()).map_err(err)?;
    Ok(SkillInfo {
        name,
        description,
        folder,
    })
}

/// Checks that `folder` is `<skills root>/<one segment>`.
fn check_folder(folder: &str) -> Result<(), String> {
    let ok = ROOTS.iter().any(|root| {
        folder
            .strip_prefix(root)
            .and_then(|rest| rest.strip_prefix('/'))
            .is_some_and(plain_segment)
    });
    if ok {
        Ok(())
    } else {
        Err("That isn't a skill folder".into())
    }
}

fn read_limited(guard: &PathGuard, library: &str, path: &str) -> Result<(String, bool), String> {
    let p = guard.resolve(Some(library), path).map_err(err)?;
    let bytes = guard.read_prefix(&p, MAX_READ_BYTES + 4).map_err(err)?;
    let truncated = bytes.len() > MAX_READ_BYTES;
    let mut end = bytes.len().min(MAX_READ_BYTES);
    // Cut on a character boundary.
    while end > 0 && end < bytes.len() && (bytes[end] & 0b1100_0000) == 0b1000_0000 {
        end -= 1;
    }
    let text = String::from_utf8(bytes[..end].to_vec()).map_err(|_| "That file isn't text")?;
    if text.contains('\0') {
        return Err("That file isn't text".into());
    }
    Ok((text, truncated))
}

/// The other files in a skill's folder, as paths relative to it.
fn files_in(guard: &PathGuard, library: &str, folder: &str) -> Vec<String> {
    fn walk(
        guard: &PathGuard,
        library: &str,
        base: &str,
        rel: &str,
        depth: usize,
        out: &mut Vec<String>,
    ) {
        if depth > MAX_DEPTH || out.len() >= MAX_FILES {
            return;
        }
        let here = if rel.is_empty() {
            base.to_string()
        } else {
            format!("{base}/{rel}")
        };
        let Ok(dir) = guard.resolve(Some(library), &here) else {
            return;
        };
        let Ok(entries) = guard.read_dir(&dir) else {
            return;
        };
        for e in entries {
            if e.name.starts_with('.') {
                continue;
            }
            let child = if rel.is_empty() {
                e.name.clone()
            } else {
                format!("{rel}/{}", e.name)
            };
            if e.is_dir {
                walk(guard, library, base, &child, depth + 1, out);
            } else if child != SKILL_FILE {
                out.push(child);
            }
            if out.len() >= MAX_FILES {
                return;
            }
        }
    }
    let mut out = Vec::new();
    walk(guard, library, folder, "", 0, &mut out);
    out
}

/// A skill's `SKILL.md`, and the names of its other files.
pub fn read(guard: &PathGuard, library: &str, folder: &str) -> Result<SkillText, String> {
    check_folder(folder)?;
    let (text, truncated) = read_limited(guard, library, &format!("{folder}/{SKILL_FILE}"))?;
    Ok(SkillText {
        text,
        truncated,
        files: files_in(guard, library, folder),
    })
}

/// One of a skill's other files, by its path inside the skill's folder.
pub fn read_file(
    guard: &PathGuard,
    library: &str,
    folder: &str,
    file: &str,
) -> Result<(String, bool), String> {
    check_folder(folder)?;
    let bad = file.is_empty()
        || file.starts_with('/')
        || file.contains('\\')
        || file
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == ".." || s.starts_with('.'));
    if bad {
        return Err("That isn't a file in the skill".into());
    }
    read_limited(guard, library, &format!("{folder}/{file}"))
}

// ── read_skill (for the model) ───────────────────────────────────────────────────────────

pub struct ReadSkill;

impl Tool for ReadSkill {
    fn name(&self) -> &str {
        "read_skill"
    }
    fn description(&self) -> &str {
        "Read a skill: written instructions for a kind of task, kept in a library. With just the skill's name, returns its SKILL.md and lists its other files. With `file` (a path from that list), returns that file. Read a skill before doing the task it covers."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "The library the skill is in"},
                "name": {"type": "string", "description": "The skill's name"},
                "file": {"type": "string", "description": "A file inside the skill, such as references/core.md"}
            },
            "required": ["name"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let name = input
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .ok_or("A skill name is required")?;
        let lib = env.library(input.get("library").and_then(Value::as_str))?;
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Read the skill {name}"),
            details: String::new(),
            // The skill's folder isn't known until it is looked up; the library is what counts.
            targets: vec![Target {
                library_id: Some(lib.id.clone()),
                path: ROOTS[0].to_string(),
            }],
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let name = input
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .ok_or("A skill name is required")?;
        let lib = ctx
            .env
            .library(input.get("library").and_then(Value::as_str))?;
        let skills = list(ctx.guard, &lib.id)?;
        let skill = skills
            .iter()
            .find(|s| s.name.eq_ignore_ascii_case(name))
            .or_else(|| {
                skills
                    .iter()
                    .find(|s| s.folder.rsplit('/').next() == Some(name))
            })
            .ok_or_else(|| {
                let names: Vec<&str> = skills.iter().map(|s| s.name.as_str()).collect();
                format!(
                    "There is no skill \"{name}\" in {}. Skills there: {}",
                    lib.label,
                    if names.is_empty() {
                        "none".to_string()
                    } else {
                        names.join(", ")
                    }
                )
            })?;
        if let Some(file) = input.get("file").and_then(Value::as_str) {
            let (text, truncated) = read_file(ctx.guard, &lib.id, &skill.folder, file)?;
            let mut out = format!("{} / {file}\n\n{text}", skill.name);
            if truncated {
                out.push_str("\n\n[The file is longer than 100 KB; only the start is shown.]");
            }
            return Ok(out);
        }
        let body = read(ctx.guard, &lib.id, &skill.folder)?;
        let mut out = format!(
            "Skill: {} (library: {})\n\n{}",
            skill.name, lib.label, body.text
        );
        if body.truncated {
            out.push_str("\n\n[SKILL.md is longer than 100 KB; only the start is shown.]");
        }
        if !body.files.is_empty() {
            out.push_str(&format!(
                "\n\nOther files in this skill (read one with read_skill's `file`):\n{}",
                body.files
                    .iter()
                    .map(|f| format!("- {f}"))
                    .collect::<Vec<_>>()
                    .join("\n")
            ));
        }
        Ok(out)
    }
}

// ── save_skill (for the model) ───────────────────────────────────────────────────────────

/// Lets the model write a new skill from what it just did. A skill is read as instructions in
/// later chats, so the call is always shown to you first (the gate asks even in Accept edits and
/// Auto) with the full text of the skill. It makes a new skill only; it never changes one.
pub struct SaveSkill;

fn skill_fields(input: &Value) -> Result<(String, String, String), String> {
    let field = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("");
    let name = one_line(field("name"));
    if slug_of(&name).is_empty() {
        return Err("Give the skill a name".into());
    }
    let description = one_line(field("description"));
    if description.is_empty() {
        return Err("Say in one line when to use the skill".into());
    }
    let instructions = field("instructions").trim().to_string();
    if instructions.is_empty() {
        return Err("Add instructions for the skill".into());
    }
    Ok((name, description, instructions))
}

impl Tool for SaveSkill {
    fn name(&self) -> &str {
        "save_skill"
    }
    fn description(&self) -> &str {
        "Save a new skill: written instructions for a kind of task, kept in a library so later chats can read them with read_skill. Use it only when the user asks you to keep what you did as a skill. Write steps someone could follow without this chat, leave out details that belong to this one conversation, and never include secrets. It makes a new skill and never changes an existing one."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "The agent folder's library"},
                "name": {"type": "string", "description": "A short name, such as \"Weekly report\""},
                "description": {"type": "string", "description": "One line on when to use the skill"},
                "instructions": {"type": "string", "description": "The skill's steps, in Markdown"}
            },
            "required": ["name", "description", "instructions"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let lib = env
            .library(input.get("library").and_then(Value::as_str))?
            .clone();
        let (name, description, instructions) = skill_fields(input)?;
        if instructions.len() > MAX_NEW_BYTES {
            return Err("Those instructions are too long".into());
        }
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Save the skill \"{name}\" in {}", lib.label),
            details: format!("{description}\n\n{instructions}"),
            targets: vec![Target {
                library_id: Some(lib.id),
                path: format!("{}/{}/{SKILL_FILE}", ROOTS[0], slug_of(&name)),
            }],
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let lib = ctx
            .env
            .library(input.get("library").and_then(Value::as_str))?;
        let (name, description, instructions) = skill_fields(input)?;
        // `create` refuses a name that is taken, even one made since the approval.
        let made = create(ctx.guard, &lib.id, &name, &description, &instructions)?;
        Ok(format!(
            "Saved the skill \"{}\" in {} ({})",
            made.name, lib.label, made.folder
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::LibraryRef;
    use std::fs;

    #[test]
    fn reads_name_and_description_from_frontmatter() {
        let t = "---\nname: icm-architect\ndescription: Design a workspace. Use for \"ICM this\".\nlicense: MIT\n---\n\n# Body\n";
        assert_eq!(
            frontmatter(t),
            (
                Some("icm-architect".into()),
                Some("Design a workspace. Use for \"ICM this\".".into())
            )
        );
        let quoted = "---\nname: \"x\"\ndescription: 'It: works'\n---\n";
        assert_eq!(
            frontmatter(quoted),
            (Some("x".into()), Some("It: works".into()))
        );
        let folded = "---\nname: f\ndescription: >\n  one line\n  and another\nother: 1\n---\n";
        assert_eq!(frontmatter(folded).1, Some("one line and another".into()));
        // Only a matching pair of quotes around the whole value is removed.
        let inner = "---\nname: q\ndescription: Use for \"ICM this\"\n---\n";
        assert_eq!(frontmatter(inner).1, Some("Use for \"ICM this\"".into()));
        assert_eq!(frontmatter("no frontmatter"), (None, None));
        assert_eq!(frontmatter("---\nname: a\nno end"), (None, None));
    }

    fn vault() -> (tempfile::TempDir, PathGuard) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let skill = root.join(".claude/skills/log-change");
        fs::create_dir_all(skill.join("references")).unwrap();
        fs::write(
            skill.join("SKILL.md"),
            "---\nname: log-change\ndescription: Record a change.\n---\n# Log\n",
        )
        .unwrap();
        fs::write(skill.join("references/core.md"), "core text").unwrap();
        fs::write(skill.join(".secret"), "hidden").unwrap();
        let other = root.join(".agents/skills/plain");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("SKILL.md"), "# no frontmatter\n").unwrap();
        // Not a skill: no SKILL.md.
        fs::create_dir_all(root.join(".claude/skills/empty")).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("lib", root).unwrap();
        (dir, guard)
    }

    #[test]
    fn creates_a_skill_that_is_then_listed_and_never_overwrites() {
        let (_d, g) = vault();
        let made = create(
            &g,
            "lib",
            "Write Release Notes",
            "Use when \"shipping\"",
            "Step one.\n",
        )
        .unwrap();
        assert_eq!(made.folder, "Skills/write-release-notes");
        let listed = list(&g, "lib").unwrap();
        let found = listed
            .iter()
            .find(|s| s.name == "Write Release Notes")
            .unwrap();
        assert_eq!(found.description, "Use when 'shipping'");
        let text = read(&g, "lib", "Skills/write-release-notes").unwrap();
        assert!(text.text.contains("Step one."));
        assert!(create(&g, "lib", "write release notes", "", "x").is_err());
        assert!(create(&g, "lib", "log-change", "", "x").is_err());
        assert!(create(&g, "lib", "  ", "", "x").is_err());
        assert!(create(&g, "lib", "Empty body", "", "  ").is_err());
    }

    #[test]
    fn finds_skills_in_the_plain_skills_folder_first() {
        let (d, g) = vault();
        let dir = d.path().join("Skills/log-change");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            "---\nname: log-change\ndescription: Plain one.\n---\n",
        )
        .unwrap();
        let skills = list(&g, "lib").unwrap();
        let first = skills.iter().find(|s| s.name == "log-change").unwrap();
        assert_eq!(first.folder, "Skills/log-change");
        assert_eq!(first.description, "Plain one.");
        assert!(read(&g, "lib", "Skills/log-change").is_ok());
    }

    #[test]
    fn lists_skills_from_both_places() {
        let (_d, g) = vault();
        let skills = list(&g, "lib").unwrap();
        let names: Vec<&str> = skills.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["log-change", "plain"]);
        assert_eq!(skills[0].description, "Record a change.");
        assert_eq!(skills[0].folder, ".claude/skills/log-change");
        assert_eq!(skills[1].description, "");
    }

    #[test]
    fn reads_a_skill_and_its_files_but_not_outside_it() {
        let (_d, g) = vault();
        let s = read(&g, "lib", ".claude/skills/log-change").unwrap();
        assert!(s.text.contains("# Log"));
        assert_eq!(s.files, ["references/core.md"]);
        let (text, _) =
            read_file(&g, "lib", ".claude/skills/log-change", "references/core.md").unwrap();
        assert_eq!(text, "core text");
        for bad in [
            "../log-change/SKILL.md",
            "/etc/passwd",
            ".secret",
            "references/../../x",
            "",
        ] {
            assert!(
                read_file(&g, "lib", ".claude/skills/log-change", bad).is_err(),
                "{bad}"
            );
        }
        for folder in [
            ".claude/skills",
            ".claude/skills/../..",
            "Notes",
            ".claude/skills/a/b",
            ".claude",
        ] {
            assert!(read(&g, "lib", folder).is_err(), "{folder}");
        }
    }

    #[test]
    fn the_tool_finds_a_skill_by_name_and_says_what_exists() {
        let (_d, g) = vault();
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "lib".into(),
                label: "Agent Vault".into(),
            }],
            ..Default::default()
        };
        let ctx = ToolContext {
            guard: &g,
            env: &env,
        };
        let out = ReadSkill.run(&json!({"name": "Log-Change"}), &ctx).unwrap();
        assert!(out.contains("Skill: log-change (library: Agent Vault)"));
        assert!(out.contains("- references/core.md"));
        let file = ReadSkill
            .run(
                &json!({"name": "log-change", "file": "references/core.md"}),
                &ctx,
            )
            .unwrap();
        assert!(file.ends_with("core text"));
        let missing = ReadSkill.run(&json!({"name": "nope"}), &ctx).unwrap_err();
        assert!(missing.contains("log-change, plain"));
    }

    #[test]
    fn save_skill_makes_a_new_skill_and_never_replaces_one() {
        let (_d, g) = vault();
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "lib".into(),
                label: "Agent Vault".into(),
            }],
            ..Default::default()
        };
        let ctx = ToolContext {
            guard: &g,
            env: &env,
        };
        let input = json!({
            "name": "Weekly report",
            "description": "Write the weekly report.",
            "instructions": "1. Collect the week's notes.\n2. Summarize."
        });
        let action = SaveSkill.plan(&input, &env).unwrap();
        assert_eq!(action.targets[0].path, "Skills/weekly-report/SKILL.md");
        assert!(action.details.contains("Collect the week's notes"));
        let out = SaveSkill.run(&input, &ctx).unwrap();
        assert!(out.contains("Skills/weekly-report"));
        let read = ReadSkill
            .run(&json!({"name": "Weekly report"}), &ctx)
            .unwrap();
        assert!(read.contains("Summarize."));
        // The same name again is refused, and the first skill is untouched.
        assert!(SaveSkill
            .run(&input, &ctx)
            .unwrap_err()
            .contains("already exists"));
        // A request with no name, description or instructions is refused before asking.
        for bad in [
            json!({"name": "", "description": "d", "instructions": "i"}),
            json!({"name": "n", "description": " ", "instructions": "i"}),
            json!({"name": "n", "description": "d", "instructions": ""}),
        ] {
            assert!(SaveSkill.plan(&bad, &env).is_err(), "{bad}");
        }
    }
}
