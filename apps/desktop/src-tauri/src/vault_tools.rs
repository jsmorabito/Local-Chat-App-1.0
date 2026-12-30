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

/// `YYYY-MM-DD` (UTC) for a time in milliseconds since the epoch.
fn iso_date(ms: u64) -> String {
    // Days since 1970-01-01 to a calendar date (Howard Hinnant's civil_from_days).
    let z = (ms / 86_400_000) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// Whether a file is a chat transcript (its front matter says `type: Chat`), not a note.
fn is_chat_file(guard: &PathGuard, library: &str, path: &str) -> bool {
    let Ok(p) = guard.resolve(Some(library), path) else {
        return false;
    };
    let Ok(bytes) = guard.read_prefix(&p, 400) else {
        return false;
    };
    let head = String::from_utf8_lossy(&bytes);
    head.starts_with("---") && head.lines().take(12).any(|l| l.trim() == "type: Chat")
}

/// Most notes `list_notes` returns when asked for the newest ones, unless a limit says otherwise.
const DEFAULT_RECENT: usize = 20;

/// The libraries a recency listing covers: the one named, or every one.
fn recent_libraries<'a>(env: &'a ToolEnv, input: &Value) -> Result<Vec<&'a LibraryRef>, String> {
    match str_field(input, "library") {
        Some(_) => Ok(vec![env.library(str_field(input, "library"))?]),
        None => Ok(env.libraries.iter().collect()),
    }
}

fn wants_recent(input: &Value) -> bool {
    str_field(input, "sort") == Some("modified")
}

// ── list_notes ───────────────────────────────────────────────────────────────────────────

pub struct ListNotes;

impl Tool for ListNotes {
    fn name(&self) -> &str {
        "list_notes"
    }
    fn description(&self) -> &str {
        "List the notes in a library (a chat folder or Obsidian vault the user approved), or in one folder of it. Without a library, when there are several, lists the libraries. To find the newest notes (\"my 5 most recent notes\"), pass sort \"modified\" and a limit: that lists them newest first with the date each was last changed, across every library when none is named, in one call. When you mention a note or chat from the results, link it as [[path|title]] (for example [[LLM Chats/Trip planning.md|Trip planning]]) so the user can open it."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string", "description": "Library name; optional when there is only one"},
                "folder": {"type": "string", "description": "Folder inside the library, for example \"Notes\""},
                "sort": {"type": "string", "enum": ["name", "modified"], "description": "\"modified\" lists the most recently changed notes first, with their dates"},
                "limit": {"type": "integer", "description": "With sort \"modified\": how many notes to return (default 20, at most 200)"}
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
        if wants_recent(input) {
            let libs = recent_libraries(env, input)?;
            return Ok(Action {
                kind: ToolKind::Read,
                summary: "List the most recently changed notes".into(),
                details: String::new(),
                targets: libs.iter().map(|l| library_target(l, &folder)).collect(),
            });
        }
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
        if wants_recent(input) {
            let libs = recent_libraries(ctx.env, input)?;
            let limit = input
                .get("limit")
                .and_then(|v| v.as_u64().or_else(|| v.as_str()?.trim().parse().ok()))
                .map_or(DEFAULT_RECENT, |n| (n as usize).clamp(1, 200));
            let mut found: Vec<(u64, &str, &str, String)> = Vec::new();
            for lib in &libs {
                for path in walk(ctx.guard, &lib.id, &folder) {
                    // The chat being answered is rewritten as the reply streams, so it would
                    // always be the newest.
                    if ctx.env.chat_key == format!("{}/{path}", lib.id) {
                        continue;
                    }
                    let modified = ctx
                        .guard
                        .resolve(Some(&lib.id), &path)
                        .ok()
                        .and_then(|p| ctx.guard.modified_ms(&p).ok().flatten())
                        .unwrap_or(0);
                    found.push((modified, lib.label.as_str(), lib.id.as_str(), path));
                }
            }
            found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.3.cmp(&b.3)));
            // Chat transcripts are not notes: skip them, looking only as far as needed.
            let mut kept = Vec::new();
            for entry in found {
                if kept.len() >= limit {
                    break;
                }
                if !is_chat_file(ctx.guard, entry.2, &entry.3) {
                    kept.push(entry);
                }
            }
            if kept.is_empty() {
                return Ok("No notes found.".into());
            }
            let mut out = format!(
                "The {} most recently changed notes, newest first (dates are UTC; chat transcripts are left out):\n",
                kept.len()
            );
            for (ms, label, _, path) in kept {
                let date = if ms == 0 {
                    "unknown date".into()
                } else {
                    iso_date(ms)
                };
                if libs.len() > 1 {
                    out.push_str(&format!("{date}  {path}  (library: {label})\n"));
                } else {
                    out.push_str(&format!("{date}  {path}\n"));
                }
            }
            return Ok(out);
        }
        if str_field(input, "library").is_none() && ctx.env.libraries.len() > 1 && folder.is_empty()
        {
            let names: Vec<_> = ctx
                .env
                .libraries
                .iter()
                .map(|l| format!("- {}", l.label))
                .collect();
            return Ok(format!(
                "Libraries:\n{}\nTo find the newest notes in all of them at once, call list_notes with sort \"modified\" and a limit.",
                names.join("\n")
            ));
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
        "Read a note by path (\"Notes/Saturn V.md\") or by name, as in a wikilink (\"Saturn V\"). Returns its links and tags, then the full text including frontmatter. When you mention the note or a chat to the user, link it as [[path|title]] so they can open it."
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
        "Search notes for words (all must appear), \"exact phrases\" and #tags. Searches every library unless one is named. Returns matching notes with the lines that match. When you mention a note or chat from the results, link it as [[path|title]] (for example [[LLM Chats/Trip planning.md|Trip planning]]) so the user can open it."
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

// ── Write tools (task 5.3b) ──────────────────────────────────────────────────────────────
// Writes take exact paths (no name lookup), so what the approval shows is exactly what changes.

const MAX_WRITE_BYTES: usize = 1024 * 1024;
const DIFF_CONTEXT: usize = 2;

/// A note path for writing: relative, `.md` (added if missing), not in a hidden folder.
fn write_path(raw: &str) -> Result<String, String> {
    let p = raw.trim().replace('\\', "/");
    if p.is_empty() {
        return Err("A path is required".into());
    }
    if p.split('/')
        .any(|seg| seg.starts_with('.') && seg != "." && seg != "..")
    {
        return Err("Notes can't be written in hidden folders or files".into());
    }
    let lower = p.to_ascii_lowercase();
    Ok(if lower.ends_with(".md") || lower.ends_with(".txt") {
        p
    } else {
        format!("{p}.md")
    })
}

fn write_target(env: &ToolEnv, input: &Value, key: &str) -> Result<(LibraryRef, String), String> {
    let lib = env.library(str_field(input, "library"))?.clone();
    let raw = str_field(input, key).ok_or_else(|| format!("\"{key}\" is required"))?;
    Ok((lib, write_path(raw)?))
}

fn exists(guard: &PathGuard, library: &str, path: &str) -> Result<bool, String> {
    let p = guard
        .resolve(Some(library), path)
        .map_err(|e| e.to_string())?;
    guard.exists(&p).map_err(|e| e.to_string())
}

fn read_existing(guard: &PathGuard, library: &str, path: &str) -> Result<String, String> {
    if !exists(guard, library, path)? {
        return Err(format!("There is no note at {path}"));
    }
    let (text, cut) = read_text(guard, library, path, MAX_WRITE_BYTES)?;
    if cut {
        return Err(format!(
            "{path} is larger than 1 MB; edit it in Obsidian instead"
        ));
    }
    Ok(text)
}

fn check_size(text: &str) -> Result<(), String> {
    if text.len() > MAX_WRITE_BYTES {
        Err("That is more than 1 MB of text".into())
    } else {
        Ok(())
    }
}

/// The changed lines with a little context: `-` removed, `+` added, two spaces unchanged.
pub fn line_diff(old: &str, new: &str) -> String {
    let mut out = changed_lines(old, new);
    // Comparing by lines misses these, and they can change every line of a file.
    let crlf = |s: &str| s.contains("\r\n");
    let mut notes = Vec::new();
    if !old.is_empty() && crlf(old) != crlf(new) {
        notes.push(if crlf(old) {
            "(line endings change from CRLF to LF)"
        } else {
            "(line endings change from LF to CRLF)"
        });
    } else if old != new
        && old.lines().eq(new.lines())
        && old.ends_with('\n') == new.ends_with('\n')
    {
        notes.push("(only line endings change)");
    }
    if !old.is_empty() && old.ends_with('\n') != new.ends_with('\n') {
        notes.push(if old.ends_with('\n') {
            "(the newline at the end of the file is removed)"
        } else {
            "(a newline is added at the end of the file)"
        });
    }
    if !notes.is_empty() {
        if out == "(no change)" {
            out.clear();
        } else {
            out.push('\n');
        }
        out.push_str(&notes.join("\n"));
    }
    out
}

fn changed_lines(old: &str, new: &str) -> String {
    let a: Vec<&str> = old.lines().collect();
    let b: Vec<&str> = new.lines().collect();
    let prefix = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let suffix = a[prefix..]
        .iter()
        .rev()
        .zip(b[prefix..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    if prefix == a.len() && prefix == b.len() {
        return "(no change)".into();
    }
    let start = prefix.saturating_sub(DIFF_CONTEXT);
    let mut out = Vec::new();
    if start > 0 {
        out.push(format!("  … {start} unchanged lines"));
    }
    for l in &a[start..prefix] {
        out.push(format!("  {l}"));
    }
    for l in &a[prefix..a.len() - suffix] {
        out.push(format!("- {l}"));
    }
    for l in &b[prefix..b.len() - suffix] {
        out.push(format!("+ {l}"));
    }
    let after_end = (a.len() - suffix + DIFF_CONTEXT).min(a.len());
    for l in &a[a.len() - suffix..after_end] {
        out.push(format!("  {l}"));
    }
    if after_end < a.len() {
        out.push(format!("  … {} unchanged lines", a.len() - after_end));
    }
    out.join("\n")
}

fn empty_action() -> Action {
    Action {
        kind: ToolKind::Write,
        summary: String::new(),
        details: String::new(),
        targets: vec![],
    }
}

// ── create_note ──────────────────────────────────────────────────────────────────────────

pub struct CreateNote;

impl Tool for CreateNote {
    fn name(&self) -> &str {
        "create_note"
    }
    fn description(&self) -> &str {
        "Create a new note. Never overwrites: fails if the note exists. Folders are created as needed."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string"},
                "path": {"type": "string", "description": "For example \"Notes/Apollo 11.md\""},
                "content": {"type": "string", "description": "The note's full text, frontmatter included"}
            },
            "required": ["path", "content"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let (lib, path) = write_target(env, input, "path")?;
        let content = str_field(input, "content").ok_or("\"content\" is required")?;
        check_size(content)?;
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Create {path} in {}", lib.label),
            details: content.to_string(),
            targets: vec![Target {
                library_id: Some(lib.id),
                path,
            }],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let (lib, path) = write_target(ctx.env, input, "path")?;
        if exists(ctx.guard, &lib.id, &path)? {
            return Err(format!("{path} already exists; use edit_note to change it"));
        }
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let (lib, path) = write_target(ctx.env, input, "path")?;
        let content = str_field(input, "content").unwrap_or("");
        let p = ctx
            .guard
            .resolve(Some(&lib.id), &path)
            .map_err(|e| e.to_string())?;
        // write_new never replaces a file, even one created since the approval.
        ctx.guard
            .write_new(&p, content.as_bytes())
            .map_err(|e| format!("Couldn't create {path}: {e}"))?;
        Ok(format!("Created {path}"))
    }
}

// ── edit_note ────────────────────────────────────────────────────────────────────────────

pub struct EditNote;

/// The edited text, or why the edit can't apply.
fn apply_edit(current: &str, input: &Value, path: &str) -> Result<String, String> {
    let find = str_field(input, "find");
    let replace = str_field(input, "replace");
    let append = str_field(input, "append");
    let new = match (find, replace, append) {
        (Some(f), Some(r), None) => {
            if f.is_empty() {
                return Err("\"find\" can't be empty".into());
            }
            let f = f.replace("\r\n", "\n");
            match current.matches(f.as_str()).count() {
                0 => {
                    return Err(format!(
                        "The text to find isn't in {path} (it must match exactly)"
                    ))
                }
                1 => current.replacen(f.as_str(), r, 1),
                n => {
                    return Err(format!(
                        "The text to find appears {n} times in {path}; include more of it so it appears once"
                    ))
                }
            }
        }
        (None, None, Some(a)) => {
            let sep = if current.is_empty() || current.ends_with('\n') {
                ""
            } else {
                "\n"
            };
            format!("{current}{sep}{a}")
        }
        _ => return Err("Give either \"find\" and \"replace\", or \"append\"".into()),
    };
    check_size(&new)?;
    Ok(new)
}

impl Tool for EditNote {
    fn name(&self) -> &str {
        "edit_note"
    }
    fn description(&self) -> &str {
        "Change a note: replace an exact piece of text that appears once (find and replace), or add text at the end (append). Read the note first to copy the exact text."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string"},
                "path": {"type": "string"},
                "find": {"type": "string", "description": "Exact text to replace; must appear exactly once"},
                "replace": {"type": "string"},
                "append": {"type": "string", "description": "Text to add at the end, instead of find and replace"}
            },
            "required": ["path"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let (lib, path) = write_target(env, input, "path")?;
        // Check the shape of the request now; whether it applies is checked against the note.
        if let Err(e) = apply_edit("", input, &path) {
            if !e.contains("isn't in") {
                return Err(e);
            }
        }
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Edit {path} in {}", lib.label),
            details: String::new(),
            targets: vec![Target {
                library_id: Some(lib.id),
                path,
            }],
        })
    }
    fn preview(&self, input: &Value, ctx: &ToolContext, action: &mut Action) -> Result<(), String> {
        let (lib, path) = write_target(ctx.env, input, "path")?;
        let current = read_existing(ctx.guard, &lib.id, &path)?;
        let new = apply_edit(&current, input, &path)?;
        action.details = line_diff(&current, &new);
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let (lib, path) = write_target(ctx.env, input, "path")?;
        // Read again: if the note changed since the approval, the edit must still apply exactly.
        let current = read_existing(ctx.guard, &lib.id, &path)?;
        let new = apply_edit(&current, input, &path)?;
        let p = ctx
            .guard
            .resolve(Some(&lib.id), &path)
            .map_err(|e| e.to_string())?;
        ctx.guard
            .write_atomic(&p, new.as_bytes())
            .map_err(|e| format!("Couldn't save {path}: {e}"))?;
        Ok(format!("Edited {path}"))
    }
}

// ── move_note ────────────────────────────────────────────────────────────────────────────

pub struct MoveNote;

impl Tool for MoveNote {
    fn name(&self) -> &str {
        "move_note"
    }
    fn description(&self) -> &str {
        "Move or rename a note within its library. Never overwrites. Links to it in other notes are not updated."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "library": {"type": "string"},
                "from": {"type": "string"},
                "to": {"type": "string"}
            },
            "required": ["from", "to"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let (lib, from) = write_target(env, input, "from")?;
        let (_, to) = write_target(env, input, "to")?;
        if from == to {
            return Err("\"from\" and \"to\" are the same".into());
        }
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Move {from} to {to} in {}", lib.label),
            details: "Links to this note in other notes are not updated.".into(),
            targets: vec![
                Target {
                    library_id: Some(lib.id.clone()),
                    path: from,
                },
                Target {
                    library_id: Some(lib.id),
                    path: to,
                },
            ],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let (lib, from) = write_target(ctx.env, input, "from")?;
        let (_, to) = write_target(ctx.env, input, "to")?;
        if !exists(ctx.guard, &lib.id, &from)? {
            return Err(format!("There is no note at {from}"));
        }
        if exists(ctx.guard, &lib.id, &to)? {
            return Err(format!("{to} already exists"));
        }
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        self.preview(input, ctx, &mut empty_action())?;
        let (lib, from) = write_target(ctx.env, input, "from")?;
        let (_, to) = write_target(ctx.env, input, "to")?;
        let src = ctx
            .guard
            .resolve(Some(&lib.id), &from)
            .map_err(|e| e.to_string())?;
        let dst = ctx
            .guard
            .resolve(Some(&lib.id), &to)
            .map_err(|e| e.to_string())?;
        ctx.guard
            .rename(&src, &dst)
            .map_err(|e| format!("Couldn't move {from}: {e}"))?;
        Ok(format!("Moved {from} to {to}"))
    }
}

// ── delete_note ──────────────────────────────────────────────────────────────────────────

pub struct DeleteNote;

impl Tool for DeleteNote {
    fn name(&self) -> &str {
        "delete_note"
    }
    fn description(&self) -> &str {
        "Delete a note by moving it to the library's .trash folder, where it can be recovered."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {"library": {"type": "string"}, "path": {"type": "string"}},
            "required": ["path"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let (lib, path) = write_target(env, input, "path")?;
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Delete {path} from {}", lib.label),
            details: "It moves to the library's .trash folder, where you can recover it.".into(),
            targets: vec![Target {
                library_id: Some(lib.id),
                path,
            }],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let (lib, path) = write_target(ctx.env, input, "path")?;
        if !exists(ctx.guard, &lib.id, &path)? {
            return Err(format!("There is no note at {path}"));
        }
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        self.preview(input, ctx, &mut empty_action())?;
        let (lib, path) = write_target(ctx.env, input, "path")?;
        let name = path.rsplit('/').next().unwrap_or(&path);
        let (stem, ext) = match name.rfind('.') {
            Some(i) if i > 0 => (&name[..i], &name[i..]),
            _ => (name, ""),
        };
        let src = ctx
            .guard
            .resolve(Some(&lib.id), &path)
            .map_err(|e| e.to_string())?;
        let dst = crate::chats::unique_path(
            ctx.guard,
            &lib.id,
            std::path::Path::new(crate::chats::TRASH),
            stem,
            ext,
        )?;
        ctx.guard
            .rename(&src, &dst)
            .map_err(|e| format!("Couldn't delete {path}: {e}"))?;
        Ok(format!(
            "Moved {path} to {}",
            crate::chats::rel_string(&dst)
        ))
    }
}

/// The vault tools, for registering with the gate.
pub fn vault_tools() -> Vec<Box<dyn Tool>> {
    let mut tools: Vec<Box<dyn Tool>> = vec![
        Box::new(ListNotes),
        Box::new(ReadNote),
        Box::new(crate::skills::ReadSkill),
        Box::new(crate::skills::SaveSkill),
        Box::new(SearchNotes),
        Box::new(CreateNote),
        Box::new(EditNote),
        Box::new(crate::memory::MemoryTool),
        Box::new(crate::schedules::AddSchedule),
        Box::new(MoveNote),
        Box::new(DeleteNote),
    ];
    tools.extend(crate::artifacts::artifact_tools());
    tools
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gate::{CallRequest, Gate, Outcome, OutcomeStatus};
    use std::fs;
    use std::path::Path;
    use std::sync::Mutex;

    const CANARY: &str = "FIXTURE-CANARY";

    pub(super) fn copy_dir(from: &Path, to: &Path) {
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
        for t in vault_tools() {
            gate.register(t);
        }
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "v".into(),
                label: "Dev Vault".into(),
            }],
            ..Default::default()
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
    fn dates_are_written_as_year_month_day() {
        assert_eq!(iso_date(0), "1970-01-01");
        assert_eq!(iso_date(1_709_208_000_000), "2024-02-29");
        assert_eq!(iso_date(1_797_811_199_000), "2026-12-20");
    }

    #[test]
    fn lists_the_newest_notes_first_with_their_dates() {
        let f = fx();
        let set = |rel: &str, secs: u64| {
            let file = std::fs::File::options()
                .write(true)
                .open(f.root.join(rel))
                .unwrap();
            file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(secs))
                .unwrap();
        };
        // Date every fixture file first: copying keeps the old time on macOS but not on Linux.
        fn age(dir: &Path) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    age(&path);
                } else {
                    let file = std::fs::File::options().write(true).open(&path).unwrap();
                    file.set_modified(
                        std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000),
                    )
                    .unwrap();
                }
            }
        }
        age(&f.root);
        set("Notes/Apollo Program.md", 1_797_595_200);
        set("Notes/Deep/Nested/Very deep note.md", 1_797_811_199);
        let text = ok(&f, "list_notes", json!({"sort": "modified", "limit": 2}));
        let first = text.lines().nth(1).unwrap();
        assert!(
            first.starts_with("2026-12-20  Notes/Deep/Nested/Very deep note.md"),
            "{text}"
        );
        assert!(
            text.lines()
                .nth(2)
                .unwrap()
                .starts_with("2026-12-18  Notes/Apollo Program.md"),
            "{text}"
        );
        assert_eq!(text.lines().count(), 3, "{text}");
        // A limit written as a string still counts.
        let text = ok(&f, "list_notes", json!({"sort": "modified", "limit": "1"}));
        assert_eq!(text.lines().count(), 2, "{text}");
        // Chat transcripts are left out, even the newest, and so is the chat being answered.
        std::fs::write(
            f.root.join("Notes/Some chat.md"),
            "---\ntype: Chat\ntitle: Some chat\n---\n\n## User\n\nHi\n",
        )
        .unwrap();
        set("Notes/Some chat.md", 1_797_811_300);
        let text = ok(&f, "list_notes", json!({"sort": "modified", "limit": 2}));
        assert!(!text.contains("Some chat.md"), "{text}");
        let mut env = f.env.clone();
        env.chat_key = "v/Notes/Deep/Nested/Very deep note.md".into();
        let out = call(
            &f,
            &env,
            "list_notes",
            json!({"sort": "modified", "limit": 1}),
        );
        let text = out.result.unwrap();
        assert!(!text.contains("Very deep note"), "{text}");
        assert!(text.contains("Notes/Apollo Program.md"), "{text}");
        // Without a limit it still stops somewhere sensible, and the plain listing is unchanged.
        let all = ok(&f, "list_notes", json!({"sort": "modified"}));
        assert!(all.lines().count() <= DEFAULT_RECENT + 1, "{all}");
        assert!(ok(&f, "list_notes", json!({})).contains("notes in Dev Vault"));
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
            ..Default::default()
        };
        let libs = call(&f, &env, "list_notes", json!({}));
        let libs = libs.result.unwrap();
        assert!(
            libs.starts_with("Libraries:\n- Dev Vault\n- App Chats\n"),
            "{libs}"
        );
        assert!(libs.contains("sort \"modified\""), "{libs}");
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

#[cfg(test)]
mod write_tests {
    use super::tests::copy_dir;
    use super::*;
    use crate::gate::{Answer, ApprovalRequest, CallRequest, Gate, Outcome, OutcomeStatus};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;
    use tokio::sync::oneshot;

    struct Fx {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        guard: Mutex<PathGuard>,
        gate: Gate,
        env: ToolEnv,
    }

    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        copy_dir(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/vault"),
            &root,
        );
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("v", &root).unwrap();
        let mut gate = Gate::default();
        for t in vault_tools() {
            gate.register(t);
        }
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: "v".into(),
                label: "Dev Vault".into(),
            }],
            ..Default::default()
        };
        Fx {
            _tmp: tmp,
            root,
            guard: Mutex::new(guard),
            gate,
            env,
        }
    }

    fn req(name: &str, input: Value) -> CallRequest {
        CallRequest {
            invocation_id: "w1".into(),
            chat_key: "c".into(),
            mode: "manual".into(),
            name: name.into(),
            input,
        }
    }

    /// Run a call; when it asks, check `before_answer` (nothing changed yet), then answer.
    fn ask_and_answer(
        f: &Fx,
        name: &str,
        input: Value,
        allow: bool,
        before_answer: impl FnOnce(&ApprovalRequest),
    ) -> (Option<ApprovalRequest>, Outcome) {
        let rt = tokio::runtime::Builder::new_current_thread()
            .build()
            .unwrap();
        rt.block_on(async {
            let (tx, rx) = oneshot::channel::<ApprovalRequest>();
            let call = f.gate.call(&f.guard, &f.env, req(name, input), move |a| {
                let _ = tx.send(a);
            });
            let answer = async {
                let Ok(a) = rx.await else { return None };
                before_answer(&a);
                let answer = if allow {
                    Answer::Allow
                } else {
                    Answer::Deny(None)
                };
                f.gate.answer("w1", answer).unwrap();
                Some(a)
            };
            let (outcome, asked) = tokio::join!(call, answer);
            (asked, outcome)
        })
    }

    fn read(f: &Fx, p: &str) -> String {
        fs::read_to_string(f.root.join(p)).unwrap()
    }

    #[test]
    fn creates_a_note_only_after_allow_and_never_overwrites() {
        let f = fx();
        let content = "---\ntags: [space]\n---\n# Apollo 11\n\nFirst landing.\n";
        let (asked, out) = ask_and_answer(
            &f,
            "create_note",
            json!({"path": "Notes/Missions/Apollo 11", "content": content}),
            true,
            |a| {
                assert_eq!(
                    a.action.summary,
                    "Create Notes/Missions/Apollo 11.md in Dev Vault"
                );
                assert_eq!(a.action.details, content);
                assert!(
                    !f.root.join("Notes/Missions").exists(),
                    "written before Allow"
                );
            },
        );
        assert!(asked.is_some());
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        assert_eq!(read(&f, "Notes/Missions/Apollo 11.md"), content);

        let before = read(&f, "Notes/Saturn V.md");
        let (asked, out) = ask_and_answer(
            &f,
            "create_note",
            json!({"path": "Notes/Saturn V.md", "content": "x"}),
            true,
            |_| {},
        );
        assert!(
            asked.is_none(),
            "an impossible create was offered for approval"
        );
        assert_eq!(out.status, OutcomeStatus::Error);
        assert!(out.result.unwrap().contains("already exists"));
        assert_eq!(read(&f, "Notes/Saturn V.md"), before);
    }

    #[test]
    fn shows_an_edit_as_a_diff_and_denying_changes_nothing() {
        let f = fx();
        let before = read(&f, "Notes/Saturn V.md");
        let input = json!({"path": "Notes/Saturn V.md", "find": "1. S-IC", "replace": "1. S-IC (first stage)"});
        let (asked, out) = ask_and_answer(&f, "edit_note", input.clone(), false, |a| {
            assert!(
                a.action
                    .details
                    .contains("- 1. S-IC\n+ 1. S-IC (first stage)"),
                "{}",
                a.action.details
            );
            assert!(
                a.action.details.contains("  ## Stages"),
                "no context: {}",
                a.action.details
            );
        });
        assert!(asked.is_some());
        assert_eq!(out.status, OutcomeStatus::Denied);
        assert_eq!(read(&f, "Notes/Saturn V.md"), before);

        let (_, out) = ask_and_answer(&f, "edit_note", input, true, |_| {});
        assert_eq!(out.status, OutcomeStatus::Ok);
        assert!(read(&f, "Notes/Saturn V.md").contains("1. S-IC (first stage)"));
        assert_eq!(
            read(&f, "Notes/Saturn V.md").len(),
            before.len() + " (first stage)".len()
        );
    }

    #[test]
    fn appends_and_refuses_ambiguous_or_missing_text() {
        let f = fx();
        let (_, out) = ask_and_answer(
            &f,
            "edit_note",
            json!({"path": "Notes/Empty.md", "append": "Now it has text.\n"}),
            true,
            |a| {
                assert!(a.action.details.contains("+ Now it has text."));
            },
        );
        assert_eq!(out.status, OutcomeStatus::Ok);
        assert_eq!(read(&f, "Notes/Empty.md"), "Now it has text.\n");
        for (input, expected) in [
            (
                json!({"path": "Notes/Apollo Program.md", "find": "Apollo", "replace": "X"}),
                "appears",
            ),
            (
                json!({"path": "Notes/Apollo Program.md", "find": "not there", "replace": "X"}),
                "isn't in",
            ),
            (
                json!({"path": "Notes/Missing.md", "append": "x"}),
                "There is no note",
            ),
            (
                json!({"path": "Notes/Apollo Program.md", "find": "a"}),
                "Give either",
            ),
        ] {
            let (asked, out) = ask_and_answer(&f, "edit_note", input.clone(), true, |_| {});
            assert!(asked.is_none(), "{input}");
            assert_eq!(out.status, OutcomeStatus::Error, "{input}");
            assert!(out.result.unwrap().contains(expected), "{input}");
        }
    }

    #[test]
    fn edits_that_no_longer_apply_after_approval_fail_safely() {
        let f = fx();
        let (_, out) = ask_and_answer(
            &f,
            "edit_note",
            json!({"path": "Notes/Saturn V.md", "find": "1. S-IC", "replace": "changed"}),
            true,
            |_| {
                // Edited in Obsidian while the prompt was open.
                fs::write(f.root.join("Notes/Saturn V.md"), "rewritten elsewhere").unwrap();
            },
        );
        assert_eq!(out.status, OutcomeStatus::Error);
        assert_eq!(read(&f, "Notes/Saturn V.md"), "rewritten elsewhere");
    }

    #[test]
    fn moves_without_overwriting() {
        let f = fx();
        let (asked, out) = ask_and_answer(
            &f,
            "move_note",
            json!({"from": "Notes/Empty.md", "to": "Archive/Empty"}),
            true,
            |a| {
                assert_eq!(
                    a.action.summary,
                    "Move Notes/Empty.md to Archive/Empty.md in Dev Vault"
                );
                assert_eq!(a.action.targets.len(), 2);
                assert!(f.root.join("Notes/Empty.md").exists());
            },
        );
        assert!(asked.is_some());
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        assert!(
            !f.root.join("Notes/Empty.md").exists() && f.root.join("Archive/Empty.md").exists()
        );
        let (asked, out) = ask_and_answer(
            &f,
            "move_note",
            json!({"from": "Notes/Saturn V.md", "to": "Notes/Apollo Program.md"}),
            true,
            |_| {},
        );
        assert!(asked.is_none());
        assert!(out.result.unwrap().contains("already exists"));
    }

    #[test]
    fn deletes_to_the_trash() {
        let f = fx();
        let before = read(&f, "Notes/Mercury Program.md");
        let (asked, out) = ask_and_answer(
            &f,
            "delete_note",
            json!({"path": "Notes/Mercury Program.md"}),
            true,
            |a| {
                assert!(a.action.details.contains(".trash"));
            },
        );
        assert!(asked.is_some());
        assert_eq!(
            out.result.as_deref(),
            Some("Moved Notes/Mercury Program.md to .trash/Mercury Program.md")
        );
        assert!(!f.root.join("Notes/Mercury Program.md").exists());
        assert_eq!(read(&f, ".trash/Mercury Program.md"), before);
    }

    #[test]
    fn writes_obey_the_hard_limits_and_hidden_folders() {
        let f = fx();
        let canary = read(&f, ".obsidian/CANARY.md");
        let attempts = [
            (
                "create_note",
                json!({"path": ".obsidian/evil.md", "content": "x"}),
            ),
            (
                "create_note",
                json!({"path": "../outside.md", "content": "x"}),
            ),
            (
                "create_note",
                json!({"path": "/tmp/outside.md", "content": "x"}),
            ),
            (
                "edit_note",
                json!({"path": ".obsidian/CANARY.md", "append": "x"}),
            ),
            (
                "edit_note",
                json!({"path": "../vault/.obsidian/CANARY.md", "append": "x"}),
            ),
            (
                "move_note",
                json!({"from": "Notes/Saturn V.md", "to": "../stolen.md"}),
            ),
            (
                "move_note",
                json!({"from": ".obsidian/CANARY.md", "to": "Notes/canary.md"}),
            ),
            ("delete_note", json!({"path": ".obsidian/app.json"})),
            ("delete_note", json!({"path": "../../etc/hosts"})),
            (
                "create_note",
                json!({"path": "Notes/.hidden.md", "content": "x"}),
            ),
        ];
        for (name, input) in attempts {
            let (asked, out) = ask_and_answer(&f, name, input.clone(), true, |_| {});
            assert!(asked.is_none(), "offered for approval: {name} {input}");
            assert!(
                matches!(out.status, OutcomeStatus::Blocked | OutcomeStatus::Error),
                "{name} {input}: {out:?}"
            );
        }
        assert_eq!(read(&f, ".obsidian/CANARY.md"), canary);
        assert!(!f.root.parent().unwrap().join("outside.md").exists());
        assert!(!f.root.parent().unwrap().join("stolen.md").exists());
        assert!(f.root.join("Notes/Saturn V.md").exists());
    }

    #[test]
    fn diffs_show_only_the_change() {
        assert_eq!(line_diff("a\nb\nc", "a\nB\nc"), "  a\n- b\n+ B\n  c");
        assert_eq!(line_diff("x", "x"), "(no change)");
        assert_eq!(
            line_diff("a\r\nb\r\n", "a\nb\n"),
            "(line endings change from CRLF to LF)"
        );
        assert_eq!(
            line_diff("a\n", "a"),
            "(the newline at the end of the file is removed)"
        );
        assert!(line_diff("a\r\nb\r\n", "a\nB\n").ends_with("CRLF to LF)"));
        // A new note's text is not a change of endings.
        assert_eq!(line_diff("", "a\n"), "+ a");
        let long = (1..=10)
            .map(|n| n.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        let changed = long.replace("5", "five");
        assert_eq!(
            line_diff(&long, &changed),
            "  … 2 unchanged lines\n  3\n  4\n- 5\n+ five\n  6\n  7\n  … 3 unchanged lines"
        );
    }
}
