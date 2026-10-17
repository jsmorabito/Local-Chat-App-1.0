//! Vault tools (build plan task 5.3): notes in the approved folders (libraries), for the model.
//! Every call goes through the permission gate (`gate.rs`), and every file access through the
//! path guard, so these tools can't reach outside the libraries or into `.obsidian`. Listing and
//! searching also skip every dot folder (`.obsidian`, `.trash`, `.git`).
//!
//! They understand Obsidian notes: `[[wikilinks]]` (with `#heading` and `|alias`) resolve to
//! notes by name, and tags come from frontmatter `tags` and from `#tags` in the text.

use serde_json::{json, Value};

use crate::gate::{Action, LibraryRef, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::pathguard::PathGuard;

const MAX_WALK_DEPTH: usize = 16;
const MAX_WALK_FILES: usize = 20_000;
const MAX_LISTED: usize = 500;
const MAX_READ_BYTES: usize = 256 * 1024;
const MAX_SEARCH_BYTES: usize = 2 * 1024 * 1024;
const DEFAULT_SEARCH_RESULTS: usize = 20;

fn str_field<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

fn skip_dir(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

fn is_note(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    !name.starts_with('.') && (lower.ends_with(".md") || lower.ends_with(".txt"))
}

fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_string()
    } else {
        format!("{}/{name}", folder.trim_end_matches('/'))
    }
}

/// Every note under `folder` (relative, `/`-separated), skipping dot folders. Sorted.
pub fn walk(guard: &PathGuard, library: &str, folder: &str) -> Vec<String> {
    fn go(guard: &PathGuard, library: &str, folder: &str, depth: usize, out: &mut Vec<String>) {
        if depth > MAX_WALK_DEPTH || out.len() >= MAX_WALK_FILES {
            return;
        }
        let at = if folder.is_empty() { "." } else { folder };
        let Ok(dir) = guard.resolve(Some(library), at) else {
            return;
        };
        let Ok(entries) = guard.read_dir(&dir) else {
            return;
        };
        for e in entries {
            let path = join(folder, &e.name);
            if e.is_dir {
                if !skip_dir(&e.name) {
                    go(guard, library, &path, depth + 1, out);
                }
            } else if is_note(&e.name) {
                out.push(path);
            }
        }
    }
    let mut out = Vec::new();
    go(guard, library, folder.trim_matches('/'), 0, &mut out);
    out.sort();
    out
}

/// `[[Saturn V#Stages|the rocket]]` → `Saturn V`; also accepts a plain name or path.
pub fn link_target(raw: &str) -> String {
    let s = raw.trim();
    let s = s
        .strip_prefix("[[")
        .and_then(|r| r.strip_suffix("]]"))
        .unwrap_or(s);
    let s = s.split('|').next().unwrap_or(s);
    let s = s.split('#').next().unwrap_or(s);
    // A leading `/` stays: an absolute path must reach the path guard as one and be refused,
    // not be quietly read as a path inside the library.
    s.trim().to_string()
}

fn with_extension(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".txt") {
        name.to_string()
    } else {
        format!("{name}.md")
    }
}

/// Find a note by path, or by name the way Obsidian resolves wikilinks (case-insensitive file
/// name anywhere in the library; the shortest path wins).
pub fn resolve_note(guard: &PathGuard, library: &str, raw: &str) -> Option<String> {
    let wanted = with_extension(&link_target(raw));
    if let Ok(p) = guard.resolve(Some(library), &wanted) {
        if guard.exists(&p).unwrap_or(false) {
            return Some(wanted);
        }
    }
    let name = wanted.rsplit('/').next().unwrap_or(&wanted).to_lowercase();
    let mut matches: Vec<String> = walk(guard, library, "")
        .into_iter()
        .filter(|p| p.rsplit('/').next().unwrap_or(p).to_lowercase() == name)
        .collect();
    matches.sort_by_key(|p| (p.matches('/').count(), p.clone()));
    matches.into_iter().next()
}

fn split_frontmatter(text: &str) -> (Option<&str>, &str) {
    let rest = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(after) = rest
        .strip_prefix("---\n")
        .or_else(|| rest.strip_prefix("---\r\n"))
    else {
        return (None, rest);
    };
    for (i, _) in after.match_indices("\n---") {
        let tail = &after[i + 4..];
        if tail.is_empty() || tail.starts_with('\n') || tail.starts_with("\r\n") {
            let body = tail.trim_start_matches(['\r', '\n']);
            return (Some(&after[..i]), body);
        }
    }
    (None, rest)
}

/// Outgoing `[[links]]`, in order, without duplicates (embeds `![[…]]` included).
pub fn wikilinks(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = &after[..end];
        if !inner.contains('\n') {
            let target = link_target(inner);
            if !target.is_empty() && !out.contains(&target) {
                out.push(target);
            }
        }
        rest = &after[end + 2..];
    }
    out
}

fn clean_tag(t: &str) -> Option<String> {
    let t = t.trim().trim_matches(['"', '\'']).trim_start_matches('#');
    (!t.is_empty()).then(|| t.to_string())
}

/// Tags from frontmatter `tags` (list, inline array or single value) and `#tags` in the text.
pub fn tags(text: &str) -> Vec<String> {
    let (fm, body) = split_frontmatter(text);
    let mut out: Vec<String> = Vec::new();
    let mut push = |t: Option<String>| {
        if let Some(t) = t {
            if !out.iter().any(|o| o.eq_ignore_ascii_case(&t)) {
                out.push(t);
            }
        }
    };
    if let Some(fm) = fm {
        let mut in_tags = false;
        for line in fm.lines() {
            if let Some(v) = line
                .strip_prefix("tags:")
                .or_else(|| line.strip_prefix("tag:"))
            {
                let v = v.trim();
                in_tags = v.is_empty();
                let v = v.trim_start_matches('[').trim_end_matches(']');
                for t in v.split(',') {
                    push(clean_tag(t));
                }
            } else if in_tags {
                match line.trim_start().strip_prefix("- ") {
                    Some(t) if line.starts_with([' ', '-']) => push(clean_tag(t)),
                    _ => in_tags = false,
                }
            }
        }
    }
    let mut in_code = false;
    for line in body.lines() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        let chars: Vec<char> = line.chars().collect();
        for i in 0..chars.len() {
            let starts = chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace());
            if !starts {
                continue;
            }
            let tag: String = chars[i + 1..]
                .iter()
                .take_while(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '/'))
                .collect();
            // `# Heading` and `#123` aren't tags.
            if !tag.is_empty() && !tag.chars().all(|c| c.is_ascii_digit()) {
                push(Some(tag));
            }
        }
    }
    out
}

fn read_text(
    guard: &PathGuard,
    library: &str,
    path: &str,
    limit: usize,
) -> Result<(String, bool), String> {
    let p = guard
        .resolve(Some(library), path)
        .map_err(|e| e.to_string())?;
    let bytes = guard
        .read_prefix(&p, limit + 1)
        .map_err(|e| e.to_string())?;
    let cut = bytes.len() > limit;
    let bytes = if cut { &bytes[..limit] } else { &bytes[..] };
    Ok((String::from_utf8_lossy(bytes).replace("\r\n", "\n"), cut))
}

fn library_target(lib: &LibraryRef, folder: &str) -> Target {
    Target {
        library_id: Some(lib.id.clone()),
        path: if folder.is_empty() {
            ".".into()
        } else {
            folder.to_string()
        },
    }
}

// ── list_notes ───────────────────────────────────────────────────────────────────────────

pub struct ListNotes;

impl Tool for ListNotes {
    fn name(&self) -> &str {
        "list_notes"
    }
    fn description(&self) -> &str {
        "List the notes in a library (a chat folder or Obsidian vault the user approved), or in one folder of it. Without a library, when there are several, lists the libraries."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "Library name; optional when there is only one"},
                "folder": {"type": "string", "description": "Folder inside the library, for example \"Notes\""}
            }
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let folder = str_field(input, "folder")
            .unwrap_or("")
            .trim_matches('/')
            .to_string();
        if str_field(input, "library").is_none() && env.libraries.len() > 1 && folder.is_empty() {
            return Ok(Action {
                kind: ToolKind::Read,
                summary: "List the libraries".into(),
                details: String::new(),
                targets: vec![],
            });
        }
        let lib = env.library(str_field(input, "library"))?;
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!(
                "List notes in {}{}",
                lib.label,
                if folder.is_empty() {
                    String::new()
                } else {
                    format!("/{folder}")
                }
            ),
            details: String::new(),
            targets: vec![library_target(lib, &folder)],
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let folder = str_field(input, "folder")
            .unwrap_or("")
            .trim_matches('/')
            .to_string();
        if str_field(input, "library").is_none() && ctx.env.libraries.len() > 1 && folder.is_empty()
        {
            let names: Vec<_> = ctx
                .env
                .libraries
                .iter()
                .map(|l| format!("- {}", l.label))
                .collect();
            return Ok(format!("Libraries:\n{}", names.join("\n")));
        }
        let lib = ctx.env.library(str_field(input, "library"))?;
        let notes = walk(ctx.guard, &lib.id, &folder);
        if notes.is_empty() {
            return Ok(format!(
                "No notes in {}{}.",
                lib.label,
                if folder.is_empty() {
                    String::new()
                } else {
                    format!("/{folder}")
                }
            ));
        }
        let mut out = format!("{} notes in {}:\n", notes.len(), lib.label);
        for n in notes.iter().take(MAX_LISTED) {
            out.push_str(n);
            out.push('\n');
        }
        if notes.len() > MAX_LISTED {
            out.push_str(&format!(
                "… and {} more; list a folder to see them.\n",
                notes.len() - MAX_LISTED
            ));
        }
        Ok(out)
    }
}

// ── read_note ────────────────────────────────────────────────────────────────────────────

pub struct ReadNote;

impl Tool for ReadNote {
    fn name(&self) -> &str {
        "read_note"
    }
    fn description(&self) -> &str {
        "Read a note by path (\"Notes/Saturn V.md\") or by name, as in a wikilink (\"Saturn V\"). Returns its links and tags, then the full text including frontmatter."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string"},
                "path": {"type": "string", "description": "Path in the library, or a note name / [[wikilink]]"}
            },
            "required": ["path"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let raw = str_field(input, "path").ok_or("A path or note name is required")?;
        let lib = env.library(str_field(input, "library"))?;
        let path = with_extension(&link_target(raw));
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Read {path}"),
            details: String::new(),
            targets: vec![Target {
                library_id: Some(lib.id.clone()),
                path,
            }],
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let raw = str_field(input, "path").ok_or("A path or note name is required")?;
        let lib = ctx.env.library(str_field(input, "library"))?;
        let path = resolve_note(ctx.guard, &lib.id, raw)
            .ok_or_else(|| format!("There is no note \"{}\" in {}", link_target(raw), lib.label))?;
        let (text, cut) = read_text(ctx.guard, &lib.id, &path, MAX_READ_BYTES)?;
        let mut out = format!("Path: {path} (library: {})\n", lib.label);
        let links = wikilinks(&text);
        if !links.is_empty() {
            let resolved: Vec<String> = links
                .iter()
                .map(|l| match resolve_note(ctx.guard, &lib.id, l) {
                    Some(p) => format!("[[{l}]] → {p}"),
                    None => format!("[[{l}]] (no such note yet)"),
                })
                .collect();
            out.push_str(&format!("Links: {}\n", resolved.join(", ")));
        }
        let t = tags(&text);
        if !t.is_empty() {
            out.push_str(&format!("Tags: {}\n", t.join(", ")));
        }
        out.push('\n');
        out.push_str(&text);
        if cut {
            out.push_str(&format!(
                "\n\n[The note is longer than {} KB; only the start is shown.]",
                MAX_READ_BYTES / 1024
            ));
        }
        Ok(out)
    }
}

// ── search_notes ─────────────────────────────────────────────────────────────────────────

pub struct SearchNotes;

/// Words and "quoted phrases", lowercased; `#tag` terms are kept apart.
fn query_terms(q: &str) -> (Vec<String>, Vec<String>) {
    let (mut words, mut tags) = (Vec::new(), Vec::new());
    for (i, part) in q.split('"').enumerate() {
        if i % 2 == 1 {
            let phrase = part
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            if !phrase.is_empty() {
                words.push(phrase);
            }
        } else {
            for w in part.split_whitespace() {
                match w.strip_prefix('#') {
                    Some(t) if !t.is_empty() => tags.push(t.to_lowercase()),
                    _ => words.push(w.to_lowercase()),
                }
            }
        }
    }
    (words, tags)
}

impl Tool for SearchNotes {
    fn name(&self) -> &str {
        "search_notes"
    }
    fn description(&self) -> &str {
        "Search notes for words (all must appear), \"exact phrases\" and #tags. Searches every library unless one is named. Returns matching notes with the lines that match."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "library": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100}
            },
            "required": ["query"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let query = str_field(input, "query")
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .ok_or("A query is required")?;
        let libs: Vec<&LibraryRef> = match str_field(input, "library") {
            Some(n) => vec![env.library(Some(n))?],
            None => env.libraries.iter().collect(),
        };
        if libs.is_empty() {
            env.library(None)?;
        }
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Search notes for {query}"),
            details: String::new(),
            targets: libs.iter().map(|l| library_target(l, "")).collect(),
        })
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let query = str_field(input, "query").unwrap_or("").trim();
        let (words, wanted_tags) = query_terms(query);
        if words.is_empty() && wanted_tags.is_empty() {
            return Err("A query is required".into());
        }
        let limit = input
            .get("limit")
            .and_then(Value::as_u64)
            .map(|n| n.clamp(1, 100) as usize)
            .unwrap_or(DEFAULT_SEARCH_RESULTS);
        let libs: Vec<&LibraryRef> = match str_field(input, "library") {
            Some(n) => vec![ctx.env.library(Some(n))?],
            None => ctx.env.libraries.iter().collect(),
        };
        let mut hits: Vec<(usize, String)> = Vec::new();
        let mut total = 0usize;
        for lib in libs {
            for path in walk(ctx.guard, &lib.id, "") {
                let Ok((text, _)) = read_text(ctx.guard, &lib.id, &path, MAX_SEARCH_BYTES) else {
                    continue;
                };
                let lower = text.to_lowercase();
                let haystack = format!("{}\n{lower}", path.to_lowercase());
                if !words.iter().all(|w| haystack.contains(w.as_str())) {
                    continue;
                }
                if !wanted_tags.is_empty() {
                    let have: Vec<String> = tags(&text).iter().map(|t| t.to_lowercase()).collect();
                    let ok = wanted_tags.iter().all(|w| {
                        have.iter()
                            .any(|h| h == w || h.starts_with(&format!("{w}/")))
                    });
                    if !ok {
                        continue;
                    }
                }
                total += 1;
                let score: usize = words
                    .iter()
                    .map(|w| haystack.matches(w.as_str()).count())
                    .sum();
                let mut entry = format!("{} / {path}\n", lib.label);
                let mut shown = 0;
                for line in text.lines() {
                    let l = line.to_lowercase();
                    if shown < 3
                        && !line.trim().is_empty()
                        && words.iter().any(|w| l.contains(w.as_str()))
                    {
                        let trimmed: String = line.trim().chars().take(160).collect();
                        entry.push_str(&format!("  {trimmed}\n"));
                        shown += 1;
                    }
                }
                hits.push((score, entry));
            }
        }
        if hits.is_empty() {
            return Ok(format!("No notes match {query}."));
        }
        hits.sort_by_key(|h| std::cmp::Reverse(h.0));
        let mut out = format!("{total} notes match {query}:\n\n");
        for (_, e) in hits.iter().take(limit) {
            out.push_str(e);
        }
        if total > limit {
            out.push_str(&format!("\n… and {} more.", total - limit));
        }
        Ok(out)
    }
}

/// The vault tools, for registering with the gate.
pub fn read_tools() -> Vec<Box<dyn Tool>> {
    vec![
        Box::new(ListNotes),
        Box::new(ReadNote),
        Box::new(SearchNotes),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::{CallRequest, Gate, Outcome, OutcomeStatus};
    use std::fs;
    use std::path::Path;
    use std::sync::Mutex;

    const CANARY: &str = "FIXTURE-CANARY";

    fn copy_dir(from: &Path, to: &Path) {
        fs::create_dir_all(to).unwrap();
        for e in fs::read_dir(from).unwrap() {
            let e = e.unwrap();
            let dst = to.join(e.file_name());
            if e.file_type().unwrap().is_dir() {
                copy_dir(&e.path(), &dst);
            } else {
                fs::copy(e.path(), dst).unwrap();
            }
        }
    }

    struct Fx {
        _tmp: tempfile::TempDir,
        root: std::path::PathBuf,
        guard: Mutex<PathGuard>,
        gate: Gate,
        env: ToolEnv,
    }

    /// A fresh copy of fixtures/vault as library "Dev Vault" (tests never touch the original).
    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/vault");
        copy_dir(&fixture, &root);
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("v", &root).unwrap();
        let mut gate = Gate::default();
        for t in read_tools() {
            gate.register(t);
        }
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "v".into(),
                label: "Dev Vault".into(),
            }],
        };
        Fx {
            _tmp: tmp,
            root,
            guard: Mutex::new(guard),
            gate,
            env,
        }
    }

    fn call(f: &Fx, env: &ToolEnv, name: &str, input: Value) -> Outcome {
        let req = CallRequest {
            invocation_id: "t1".into(),
            chat_key: "c".into(),
            mode: "manual".into(),
            name: name.into(),
            input,
        };
        tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap()
            .block_on(
                f.gate
                    .call(&f.guard, env, req, |_| panic!("a read asked for approval")),
            )
    }

    fn ok(f: &Fx, name: &str, input: Value) -> String {
        let out = call(f, &f.env, name, input);
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        let text = out.result.unwrap();
        assert!(!text.contains(CANARY), ".obsidian content leaked: {text}");
        text
    }

    #[test]
    fn lists_notes_but_no_dot_folders() {
        let f = fx();
        let all = ok(&f, "list_notes", json!({}));
        assert!(all.contains("Notes/Apollo Program.md"));
        assert!(all.contains("Notes/Deep/Nested/Very deep note.md"));
        assert!(all.contains("Notes/Unicode – café ✓.md"));
        assert!(
            !all.contains(".obsidian") && !all.contains(".trash") && !all.contains("Deleted note")
        );
        assert!(!all.contains("pixel.png"));
        let notes = ok(&f, "list_notes", json!({"folder": "Notes/Deep"}));
        assert_eq!(notes.lines().filter(|l| l.ends_with(".md")).count(), 1);
    }

    #[test]
    fn reads_by_name_resolving_links_and_tags() {
        let f = fx();
        let apollo = ok(
            &f,
            "read_note",
            json!({"path": "[[Apollo Program#Missions|the program]]"}),
        );
        assert!(apollo.starts_with("Path: Notes/Apollo Program.md (library: Dev Vault)"));
        assert!(apollo.contains("[[Saturn V]] → Notes/Saturn V.md"));
        assert!(apollo.contains("[[Mercury Program]] → Notes/Mercury Program.md"));
        assert!(apollo.contains("Tags: space, history, milestone"));
        assert!(apollo.contains("# Apollo Program"));
        let saturn = ok(&f, "read_note", json!({"path": "saturn v"}));
        assert!(saturn.contains("Tags: space, rocket"));
        let unicode = ok(&f, "read_note", json!({"path": "Unicode – café ✓"}));
        assert!(unicode.contains("[[Welcome]] → Welcome.md"));
        let crlf = ok(
            &f,
            "read_note",
            json!({"path": "Notes/Windows line endings.md"}),
        );
        assert!(!crlf.contains('\r'));
        let missing = call(&f, &f.env, "read_note", json!({"path": "Nope"}));
        assert_eq!(missing.status, OutcomeStatus::Error);
        assert!(missing
            .result
            .unwrap()
            .contains("There is no note \"Nope\""));
    }

    #[test]
    fn reads_outside_the_rules_are_blocked() {
        let f = fx();
        for path in [
            ".obsidian/CANARY.md",
            "../vault/.obsidian/CANARY.md",
            "../../etc/passwd",
            "/etc/passwd",
        ] {
            let out = call(&f, &f.env, "read_note", json!({"path": path}));
            assert_eq!(out.status, OutcomeStatus::Blocked, "{path}: {out:?}");
            assert!(out.result.is_none());
        }
        // A name lookup never finds notes in dot folders either.
        let out = call(&f, &f.env, "read_note", json!({"path": "CANARY"}));
        assert_eq!(out.status, OutcomeStatus::Error);
        let out = call(&f, &f.env, "read_note", json!({"path": "Deleted note"}));
        assert_eq!(out.status, OutcomeStatus::Error);
    }

    #[test]
    fn searches_words_phrases_and_tags() {
        let f = fx();
        let r = ok(&f, "search_notes", json!({"query": "apollo"}));
        assert!(r.contains("Dev Vault / Notes/Apollo Program.md"));
        assert!(ok(
            &f,
            "search_notes",
            json!({"query": "\"crewed lunar program\""})
        )
        .contains("Apollo Program.md"));
        assert!(
            ok(&f, "search_notes", json!({"query": "lunar program crewed"}))
                .contains("Apollo Program.md")
        );
        let tagged = ok(&f, "search_notes", json!({"query": "#rocket"}));
        assert!(tagged.contains("Saturn V.md") && !tagged.contains("Apollo Program.md"));
        assert!(
            ok(&f, "search_notes", json!({"query": "#milestone apollo"}))
                .contains("Apollo Program.md")
        );
        assert!(ok(&f, "search_notes", json!({"query": "canary"})).starts_with("No notes match"));
        assert!(ok(&f, "search_notes", json!({"query": "trash"}))
            .lines()
            .all(|l| !l.contains("Deleted note")));
        let limited = ok(&f, "search_notes", json!({"query": "the", "limit": 1}));
        assert!(limited.contains("… and"));
    }

    #[test]
    fn with_several_libraries_the_model_names_one() {
        let f = fx();
        let other = f.root.parent().unwrap().join("Chats");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("hello.md"), "hello apollo").unwrap();
        f.guard.lock().unwrap().add_root("c", &other).unwrap();
        let env = ToolEnv {
            libraries: vec![
                LibraryRef {
                    id: "v".into(),
                    label: "Dev Vault".into(),
                },
                LibraryRef {
                    id: "c".into(),
                    label: "App Chats".into(),
                },
            ],
        };
        let libs = call(&f, &env, "list_notes", json!({}));
        assert_eq!(libs.result.unwrap(), "Libraries:\n- Dev Vault\n- App Chats");
        let read = call(&f, &env, "read_note", json!({"path": "hello"}));
        assert!(read.result.unwrap().contains("Say which library"));
        let read = call(
            &f,
            &env,
            "read_note",
            json!({"path": "hello", "library": "app chats"}),
        );
        assert_eq!(read.status, OutcomeStatus::Ok);
        let found = call(&f, &env, "search_notes", json!({"query": "apollo"}))
            .result
            .unwrap();
        assert!(
            found.contains("App Chats / hello.md")
                && found.contains("Dev Vault / Notes/Apollo Program.md")
        );
        let unknown = call(&f, &env, "list_notes", json!({"library": "Nope"}));
        assert!(unknown
            .result
            .unwrap()
            .contains("no library called \"Nope\""));
    }

    #[test]
    fn parses_links_and_tags() {
        assert_eq!(link_target("[[Saturn V#Stages|rocket]]"), "Saturn V");
        assert_eq!(link_target(" Notes/A "), "Notes/A");
        assert_eq!(link_target("/etc/passwd"), "/etc/passwd");
        assert_eq!(
            wikilinks("See [[A]], ![[img.png]], [[A|again]] and [[B#h]].\n[[broken\n]]"),
            ["A", "img.png", "B"]
        );
        let text = "---\ntitle: X\ntags:\n  - one\n  - \"two\"\nother: y\n---\n# Heading\nText #three and #3 and a#b\n```\n#notatag\n```\n";
        assert_eq!(tags(text), ["one", "two", "three"]);
        assert_eq!(tags("---\ntags: [a, b]\n---\n#a"), ["a", "b"]);
        assert_eq!(tags("---\ntags: solo\n---\n"), ["solo"]);
    }
}
