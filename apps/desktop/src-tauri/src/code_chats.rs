//! Code chats: the sessions Claude Code keeps on disk, listed and read for the Code page.
//!
//! Each session is a `<id>.jsonl` file under `<Claude Code's config folder>/projects/<folder>/`,
//! one JSON record per line. The format belongs to Claude Code and isn't documented, so this
//! reads only what it knows and skips the rest. It never writes to these files.
//!
//! The files get large, so the list reads only the start and the end of each one, and keeps what
//! it found until the file changes.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

use serde::Serialize;
use serde_json::{json, Map, Value};

/// How far into a file the list looks for the folder and the first message.
const HEAD_BYTES: u64 = 1024 * 1024;
/// How much of a file's end the list reads for the title, branch and last activity.
const TAIL_BYTES: u64 = 512 * 1024;
/// How many messages one read returns.
const PAGE: usize = 100;
/// The longest tool result and tool input string sent to the page, in characters.
const MAX_RESULT_CHARS: usize = 4000;
const MAX_INPUT_CHARS: usize = 2000;
const MAX_TITLE_CHARS: usize = 120;

/// One session in the list.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub title: String,
    /// The folder the session is resumed in.
    pub folder: String,
    pub project: String,
    pub branch: Option<String>,
    /// When it last had a message, as an ISO 8601 time.
    pub updated: Option<String>,
    /// Whether it was started somewhere other than the Claude desktop app.
    pub from_terminal: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Entry {
    /// `user`, `assistant`, or `note` for something that happened to the session.
    pub role: &'static str,
    pub time: Option<String>,
    /// Text and tool parts, in the shape the chat view's components take.
    pub parts: Vec<Value>,
}

#[derive(Debug, Serialize)]
pub struct Session {
    pub summary: Summary,
    pub entries: Vec<Entry>,
    /// Where `entries` starts in the whole session; above 0 there are earlier ones to load.
    pub start: usize,
}

/// Where Claude Code keeps its sessions.
pub fn projects_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|d| !d.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".claude")))
        .map(|d| d.join("projects"))
}

/// Session ids are UUIDs. Nothing else is accepted, so an id can't name a path.
pub fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

/// Every session file, with its id. Helper agents keep theirs in subfolders, which are left out.
fn session_files(root: &Path) -> Vec<(String, PathBuf)> {
    let Ok(folders) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    folders
        .flatten()
        .filter_map(|f| std::fs::read_dir(f.path()).ok())
        .flat_map(|files| files.flatten())
        .filter_map(|f| {
            let path = f.path();
            let id = path.file_name()?.to_str()?.strip_suffix(".jsonl")?;
            (valid_id(id) && f.file_type().ok()?.is_file()).then(|| (id.to_string(), path.clone()))
        })
        .collect()
}

pub fn find(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("That isn't a session id.".into());
    }
    session_files(root)
        .into_iter()
        .find(|(found, _)| found == id)
        .map(|(_, path)| path)
        .ok_or_else(|| "That session's file is gone.".into())
}

type Stamp = (SystemTime, u64);
/// What was found in each file, and the file's time and size then.
type Cache = HashMap<PathBuf, (Stamp, Option<Summary>)>;
static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Default::default);

/// Every session with at least one message, newest first. Blocking: it reads files.
pub fn list(root: &Path) -> Vec<Summary> {
    let mut found: Vec<Summary> = session_files(root)
        .into_iter()
        .filter_map(|(id, path)| {
            let meta = std::fs::metadata(&path).ok()?;
            let stamp = (meta.modified().ok()?, meta.len());
            if let Some((seen, summary)) = CACHE.lock().ok()?.get(&path) {
                if *seen == stamp {
                    return summary.clone();
                }
            }
            let summary = summarize(&id, &path).ok()?;
            CACHE.lock().ok()?.insert(path, (stamp, summary.clone()));
            summary
        })
        .collect();
    // ISO times in UTC sort as text.
    found.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    found
}

fn text_of<'a>(record: &'a Value, key: &str) -> Option<&'a str> {
    record
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
}

fn flag(record: &Value, key: &str) -> bool {
    record.get(key).and_then(Value::as_bool) == Some(true)
}

/// What the list gathers from the records it reads.
#[derive(Default)]
struct Seen {
    folder: Option<String>,
    moved_to: Option<String>,
    entrypoint: Option<String>,
    first_prompt: Option<String>,
    custom_title: Option<String>,
    ai_title: Option<String>,
    branch: Option<String>,
    updated: Option<String>,
    has_messages: bool,
}

impl Seen {
    fn add(&mut self, r: &Value) {
        let kind = text_of(r, "type").unwrap_or_default();
        match kind {
            "custom-title" => self.custom_title = text_of(r, "customTitle").map(str::to_string),
            "ai-title" => self.ai_title = text_of(r, "aiTitle").map(str::to_string),
            "relocated" => self.moved_to = text_of(r, "relocatedCwd").map(str::to_string),
            "user" | "assistant" if !flag(r, "isSidechain") => {
                self.has_messages = true;
                if self.folder.is_none() {
                    self.folder = text_of(r, "cwd").map(str::to_string);
                }
                if self.entrypoint.is_none() {
                    self.entrypoint = text_of(r, "entrypoint").map(str::to_string);
                }
                if let Some(branch) = text_of(r, "gitBranch") {
                    self.branch = Some(branch.to_string());
                }
                if let Some(time) = text_of(r, "timestamp") {
                    self.updated = Some(time.to_string());
                }
                if kind == "user" && self.first_prompt.is_none() {
                    self.first_prompt = prompt_of(r).map(|(text, _)| text);
                }
            }
            _ => {}
        }
    }
}

fn summarize(id: &str, path: &Path) -> std::io::Result<Option<Summary>> {
    let file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut seen = Seen::default();

    let mut head = BufReader::new(file).take(HEAD_BYTES);
    let mut line = Vec::new();
    let mut read = 0;
    while seen.first_prompt.is_none() || seen.folder.is_none() {
        line.clear();
        let n = head.read_until(b'\n', &mut line)?;
        if n == 0 {
            break;
        }
        read += n as u64;
        if let Ok(record) = serde_json::from_slice::<Value>(&line) {
            seen.add(&record);
        }
    }

    // The end of the file, from where the start left off. Titles are written again and again, so
    // the last one is near the end.
    let from = len.saturating_sub(TAIL_BYTES).max(read);
    if from < len {
        let mut file = File::open(path)?;
        file.seek(SeekFrom::Start(from))?;
        let mut tail = Vec::new();
        file.read_to_end(&mut tail)?;
        // Unless the tail carries straight on from the head, its first line is cut in half.
        let skip = usize::from(from != read);
        for line in tail.split(|b| *b == b'\n').skip(skip) {
            if let Ok(record) = serde_json::from_slice::<Value>(line) {
                seen.add(&record);
            }
        }
    }

    if !seen.has_messages {
        return Ok(None);
    }
    let folder = seen.moved_to.or(seen.folder).unwrap_or_default();
    let title = seen
        .custom_title
        .or(seen.ai_title)
        .or(seen.first_prompt)
        .map(|t| {
            cut(
                &t.split_whitespace().collect::<Vec<_>>().join(" "),
                MAX_TITLE_CHARS,
            )
        })
        .unwrap_or_else(|| "Untitled session".into());
    Ok(Some(Summary {
        id: id.to_string(),
        title,
        project: project_name(&folder),
        folder,
        branch: seen.branch,
        updated: seen.updated,
        from_terminal: seen.entrypoint.as_deref() != Some("claude-desktop"),
    }))
}

/// The folder's own name. A Git worktree Claude Code made counts as its repository.
fn project_name(folder: &str) -> String {
    let repo = folder.split("/.claude/worktrees/").next().unwrap_or(folder);
    Path::new(repo)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Unknown folder".into())
}

fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

/// Blocks Claude Code and its apps put into a user message that you didn't type.
const ADDED: [&str; 6] = [
    "system-reminder",
    "task-notification",
    "ci-monitor-event",
    "local-command-caveat",
    "local-command-stdout",
    "local-command-stderr",
];

fn strip_added(text: &str) -> String {
    let mut out = text.to_string();
    for tag in ADDED {
        let (open, close) = (format!("<{tag}"), format!("</{tag}>"));
        while let Some(start) = out.find(&open) {
            let Some(end) = out[start..].find(&close) else {
                break;
            };
            out.replace_range(start..start + end + close.len(), "");
        }
    }
    out.trim().to_string()
}

fn between<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let rest = text.split_once(&format!("<{tag}>"))?.1;
    Some(rest.split_once(&format!("</{tag}>"))?.0.trim())
}

/// What you typed, from a message's content: a string, or text and image blocks.
fn typed(content: &Value) -> Option<String> {
    let text = match content {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| match b.get("type")?.as_str()? {
                "text" => Some(b.get("text")?.as_str()?.to_string()),
                "image" => Some("*[image]*".to_string()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n\n"),
        _ => return None,
    };
    let text = strip_added(&text);
    // A slash command is stored as tags; show it as you typed it. Only a message that starts with
    // them is one: you can also write about them.
    if text.starts_with("<command-name>") || text.starts_with("<command-message>") {
        if let Some(name) = between(&text, "command-name") {
            let args = between(&text, "command-args").unwrap_or_default();
            return Some(format!("{name} {args}").trim().to_string());
        }
    }
    Some(text).filter(|t| !t.is_empty())
}

/// The notice Claude Code writes as a `user` record when you stop a reply.
fn is_interrupt(r: &Value) -> bool {
    r.pointer("/message/content")
        .and_then(typed)
        .is_some_and(|t| t.starts_with("[Request interrupted by user") && t.ends_with(']'))
}

/// The message you typed in a `user` record, and when. Records Claude Code wrote itself (tool
/// results, notices, summaries) give nothing.
fn prompt_of(r: &Value) -> Option<(String, Option<String>)> {
    if flag(r, "isMeta") || flag(r, "isVisibleInTranscriptOnly") || flag(r, "isCompactSummary") {
        return None;
    }
    if r.pointer("/origin/kind").and_then(Value::as_str) == Some("task-notification")
        || is_interrupt(r)
    {
        return None;
    }
    let text = typed(r.pointer("/message/content")?)?;
    Some((text, text_of(r, "timestamp").map(str::to_string)))
}

/// A message sent while Claude was working is kept as an attachment instead.
fn queued_prompt(r: &Value) -> Option<(String, Option<String>)> {
    let a = r.get("attachment")?;
    if text_of(a, "type") != Some("queued_command")
        || text_of(a, "commandMode") != Some("prompt")
        || flag(a, "isMeta")
    {
        return None;
    }
    Some((
        typed(a.get("prompt")?)?,
        text_of(r, "timestamp").map(str::to_string),
    ))
}

/// Records that were left behind when you went back and sent a different message: an earlier
/// prompt with the same parent as a later one, and everything that followed from it.
fn abandoned(records: &[Value]) -> HashSet<usize> {
    let mut latest: HashMap<&str, &str> = HashMap::new();
    let mut replaced: HashSet<&str> = HashSet::new();
    for r in records {
        if text_of(r, "type") != Some("user") || prompt_of(r).is_none() {
            continue;
        }
        if let (Some(parent), Some(uuid)) = (text_of(r, "parentUuid"), text_of(r, "uuid")) {
            if let Some(earlier) = latest.insert(parent, uuid) {
                if earlier != uuid {
                    replaced.insert(earlier);
                }
            }
        }
    }
    let mut out = HashSet::new();
    let mut gone: HashSet<&str> = HashSet::new();
    for (i, r) in records.iter().enumerate() {
        let uuid = text_of(r, "uuid");
        let dropped = uuid.is_some_and(|u| replaced.contains(u))
            || text_of(r, "parentUuid").is_some_and(|p| gone.contains(p));
        if dropped {
            out.insert(i);
            gone.extend(uuid);
        }
    }
    out
}

fn short_strings(value: &Value) -> Value {
    match value {
        Value::String(s) => Value::String(cut(s, MAX_INPUT_CHARS)),
        Value::Array(a) => Value::Array(a.iter().map(short_strings).collect()),
        Value::Object(o) => Value::Object(
            o.iter()
                .map(|(k, v)| (k.clone(), short_strings(v)))
                .collect::<Map<_, _>>(),
        ),
        other => other.clone(),
    }
}

fn result_text(content: &Value) -> String {
    let text = match content {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| match b.get("type")?.as_str()? {
                "text" => Some(b.get("text")?.as_str()?.to_string()),
                "image" => Some("[image]".to_string()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    cut(&text, MAX_RESULT_CHARS)
}

/// The conversation as the page shows it: your messages, Claude's replies, and its tool calls with
/// their results. Thinking, helper agents and Claude Code's own records are left out.
fn entries(records: &[Value]) -> Vec<Entry> {
    let skip = abandoned(records);
    let mut out: Vec<Entry> = Vec::new();
    // Where each tool call is, so its result can be put on it.
    let mut calls: HashMap<String, (usize, usize)> = HashMap::new();
    let mut known: HashSet<&str> = HashSet::new();

    let say = |out: &mut Vec<Entry>, role, time, text: String| {
        out.push(Entry {
            role,
            time,
            parts: vec![json!({ "type": "text", "text": text })],
        });
    };

    for (i, r) in records.iter().enumerate() {
        if skip.contains(&i) || flag(r, "isSidechain") {
            continue;
        }
        // A record can be written twice when a session is copied or resumed.
        if text_of(r, "uuid").is_some_and(|u| !known.insert(u)) {
            continue;
        }
        let time = text_of(r, "timestamp").map(str::to_string);
        match text_of(r, "type") {
            Some("user") => {
                if let Some(blocks) = r.pointer("/message/content").and_then(Value::as_array) {
                    for b in blocks {
                        if text_of(b, "type") != Some("tool_result") {
                            continue;
                        }
                        let Some(&(entry, part)) =
                            text_of(b, "tool_use_id").and_then(|id| calls.get(id))
                        else {
                            continue;
                        };
                        let part = &mut out[entry].parts[part];
                        part["meta"]["status"] =
                            json!(if flag(b, "is_error") { "error" } else { "ok" });
                        part["result"] =
                            json!(result_text(b.get("content").unwrap_or(&Value::Null)));
                    }
                }
                if is_interrupt(r) {
                    say(&mut out, "note", time, "You stopped Claude.".into());
                } else if let Some((text, time)) = prompt_of(r) {
                    say(&mut out, "user", time, text);
                }
            }
            Some("attachment") => {
                if let Some((text, time)) = queued_prompt(r) {
                    say(&mut out, "user", time, text);
                }
            }
            Some("system") if text_of(r, "subtype") == Some("compact_boundary") => {
                say(
                    &mut out,
                    "note",
                    time,
                    "Claude summarized the conversation up to here.".into(),
                );
            }
            Some("assistant") => {
                let Some(blocks) = r.pointer("/message/content").and_then(Value::as_array) else {
                    continue;
                };
                for b in blocks {
                    let part = match text_of(b, "type") {
                        Some("text") => match text_of(b, "text") {
                            Some(t) if !t.trim().is_empty() => json!({ "type": "text", "text": t }),
                            _ => continue,
                        },
                        Some("tool_use") => json!({
                            "type": "tool",
                            "name": text_of(b, "name").unwrap_or("tool"),
                            // Replaced when the result turns up. A call without one was
                            // stopped, or is still running.
                            "meta": { "id": text_of(b, "id"), "status": "no result" },
                            "input": short_strings(b.get("input").unwrap_or(&Value::Null)),
                        }),
                        _ => continue,
                    };
                    // One reply is several records; keep it together.
                    if out.last().map(|e| e.role) != Some("assistant") {
                        out.push(Entry {
                            role: "assistant",
                            time: time.clone(),
                            parts: Vec::new(),
                        });
                    }
                    let entry = out.len() - 1;
                    if let Some(id) = text_of(b, "id") {
                        calls.insert(id.to_string(), (entry, out[entry].parts.len()));
                    }
                    out[entry].parts.push(part);
                }
            }
            _ => {}
        }
    }
    out
}

/// One session, the last messages first: `before` is the `start` of what you already have.
pub fn read(root: &Path, id: &str, before: Option<usize>) -> Result<Session, String> {
    let path = find(root, id)?;
    let failed = |e: std::io::Error| format!("Couldn't read that session: {e}");
    let summary = summarize(id, &path)
        .map_err(failed)?
        .ok_or("That session has no messages.")?;
    let mut records = Vec::new();
    for line in BufReader::new(File::open(&path).map_err(failed)?).split(b'\n') {
        let line = line.map_err(failed)?;
        // A line being written now is cut short, and is skipped like any other that won't parse.
        let Ok(record) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        if matches!(
            text_of(&record, "type"),
            Some("user" | "assistant" | "attachment" | "system")
        ) {
            records.push(record);
        }
    }
    let mut all = entries(&records);
    let end = before.unwrap_or(all.len()).min(all.len());
    let start = end.saturating_sub(PAGE);
    all.truncate(end);
    Ok(Session {
        summary,
        entries: all.split_off(start),
        start,
    })
}

/// A session whose words matched a search.
#[derive(Debug, PartialEq, Serialize)]
pub struct Hit {
    pub id: String,
    /// The text around the first match.
    pub snippet: String,
}

/// How much text a snippet shows before and after what matched, in characters.
const SNIPPET_BEFORE: usize = 30;
const SNIPPET_AFTER: usize = 90;

/// Counts searches, so an older one stops reading once you've typed more.
static SEARCHES: AtomicU64 = AtomicU64::new(0);

/// The words of a message: what you typed, or what Claude wrote. Tool results aren't searched.
fn spoken(r: &Value) -> Option<String> {
    if flag(r, "isSidechain") {
        return None;
    }
    match text_of(r, "type")? {
        "user" => prompt_of(r).map(|(text, _)| text),
        "attachment" => queued_prompt(r).map(|(text, _)| text),
        "assistant" => {
            let text = r
                .pointer("/message/content")?
                .as_array()?
                .iter()
                .filter(|b| text_of(b, "type") == Some("text"))
                .filter_map(|b| text_of(b, "text"))
                .collect::<Vec<_>>()
                .join(" ");
            Some(text).filter(|t| !t.is_empty())
        }
        _ => None,
    }
}

/// Whether `line` holds `word` (lower case ASCII), ignoring case. A quick look before parsing.
fn holds(line: &[u8], word: &[u8]) -> bool {
    let first = word[0];
    let upper = first.to_ascii_uppercase();
    line.windows(word.len())
        .any(|w| (w[0] == first || w[0] == upper) && w.eq_ignore_ascii_case(word))
}

fn snippet_of(text: &str, word: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    // Lower-casing can change a few characters' lengths, so count characters, not bytes.
    let lower = text.to_lowercase();
    let at = lower.find(word).map_or(0, |i| lower[..i].chars().count());
    let from = at.saturating_sub(SNIPPET_BEFORE);
    let shown: String = text
        .chars()
        .skip(from)
        .take(SNIPPET_BEFORE + SNIPPET_AFTER)
        .collect();
    let before = if from > 0 { "…" } else { "" };
    let after = if text.chars().count() > from + SNIPPET_BEFORE + SNIPPET_AFTER {
        "…"
    } else {
        ""
    };
    format!("{before}{shown}{after}")
}

/// The first message in a file that has every word.
fn find_in(path: &Path, words: &[String], stop: &dyn Fn() -> bool) -> Option<String> {
    let mut reader = BufReader::new(File::open(path).ok()?);
    // A quick look before parsing, for the longest run of plain letters and digits in any word.
    // JSON writes those as they are, and the longest run rules out the most lines.
    let quick = words
        .iter()
        .flat_map(|w| w.split(|c: char| !c.is_ascii_alphanumeric()))
        .filter(|run| !run.is_empty())
        .max_by_key(|run| run.len());
    let mut line = Vec::new();
    loop {
        line.clear();
        if reader.read_until(b'\n', &mut line).ok()? == 0 || stop() {
            return None;
        }
        if quick.is_some_and(|w| !holds(&line, w.as_bytes())) {
            continue;
        }
        let Some(text) = serde_json::from_slice::<Value>(&line)
            .ok()
            .as_ref()
            .and_then(spoken)
        else {
            continue;
        };
        let lower = text.to_lowercase();
        if words.iter().all(|w| lower.contains(w.as_str())) {
            return Some(snippet_of(&text, &words[0]));
        }
    }
}

/// Sessions with a message holding every word of `query`. Blocking: it reads every file.
pub fn search(root: &Path, query: &str) -> Vec<Hit> {
    let mine = SEARCHES.fetch_add(1, Ordering::SeqCst) + 1;
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        return Vec::new();
    }
    // A newer search takes over, except in tests, which run side by side.
    let stop = move || !cfg!(test) && SEARCHES.load(Ordering::Relaxed) != mine;
    let files = session_files(root);
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
    let next = AtomicU64::new(0);
    let hits = Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                while let Some((id, path)) = files.get(next.fetch_add(1, Ordering::SeqCst) as usize)
                {
                    if let Some(snippet) = find_in(path, &words, &stop) {
                        if let Ok(mut hits) = hits.lock() {
                            hits.push(Hit {
                                id: id.clone(),
                                snippet,
                            });
                        }
                    }
                }
            });
        }
    });
    hits.into_inner().unwrap_or_default()
}

#[cfg(unix)]
fn running(pid: i32) -> bool {
    // Signal 0 sends nothing; it only asks whether the process is there.
    pid > 0 && unsafe { libc::kill(pid, 0) } == 0
}

#[cfg(not(unix))]
fn running(_pid: i32) -> bool {
    false
}

/// The record of each running session. Claude Code keeps a small file for each one in `sessions`,
/// beside `projects`.
fn running_records(root: &Path) -> Vec<(String, String, Value)> {
    let Some(folder) = root.parent().map(|p| p.join("sessions")) else {
        return Vec::new();
    };
    let Ok(files) = std::fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for file in files.flatten() {
        // The folder holds keys too; only the `.json` files are read.
        let path = file.path();
        if path.extension().is_none_or(|e| e != "json") {
            continue;
        }
        let Some(record) = std::fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        else {
            continue;
        };
        let (Some(id), Some(status), Some(pid)) = (
            text_of(&record, "sessionId"),
            text_of(&record, "status"),
            record.get("pid").and_then(Value::as_i64),
        ) else {
            continue;
        };
        // A file can be left behind by a session that crashed.
        if valid_id(id)
            && matches!(status, "busy" | "waiting" | "idle")
            && i32::try_from(pid).is_ok_and(running)
        {
            found.push((id.to_string(), status.to_string(), record));
        }
    }
    found
}

/// What each running session is doing: `busy`, `waiting` (for you) or `idle`.
pub fn statuses(root: &Path) -> HashMap<String, String> {
    let mut found = HashMap::new();
    for (id, status, _) in running_records(root) {
        // A session can be running in two places. Say the one that most wants you.
        let urgency = |s: &str| ["idle", "busy", "waiting"].iter().position(|o| *o == s);
        let shown = found.entry(id).or_insert_with(|| status.clone());
        if urgency(&status) > urgency(shown) {
            *shown = status;
        }
    }
    found
}

/// A session that was opened and left alone is idle within this long of starting.
const OPENING_MS: i64 = 5_000;

/// When each idle session last finished working, in milliseconds. One that has only been opened
/// hasn't finished anything.
pub fn finished(root: &Path) -> HashMap<String, i64> {
    let mut found = HashMap::new();
    for (id, status, record) in running_records(root) {
        let time = |key| record.get(key).and_then(Value::as_i64);
        let (Some(started), Some(changed)) = (time("startedAt"), time("statusUpdatedAt")) else {
            continue;
        };
        if status == "idle" && changed.saturating_sub(started) > OPENING_MS {
            let latest = found.entry(id).or_insert(changed);
            *latest = changed.max(*latest);
        }
    }
    found
}

/// Whether a session's last reply ends with a question for you.
fn ends_with_question(path: &Path) -> std::io::Result<bool> {
    let mut file = File::open(path)?;
    let from = file.metadata()?.len().saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(from))?;
    let mut tail = Vec::new();
    file.read_to_end(&mut tail)?;
    for line in tail.split(|b| *b == b'\n').rev() {
        let Ok(r) = serde_json::from_slice::<Value>(line) else {
            continue;
        };
        if flag(&r, "isSidechain") {
            continue;
        }
        // You've said something since, so nothing is left unanswered.
        if text_of(&r, "type") == Some("user") && prompt_of(&r).is_some() {
            return Ok(false);
        }
        if text_of(&r, "type") != Some("assistant") {
            continue;
        }
        let said = r
            .pointer("/message/content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .rev()
            .filter_map(|b| text_of(b, "text"))
            .find(|t| !t.trim().is_empty());
        if let Some(text) = said {
            // The question may be in bold or quotes.
            let end = text.trim_end_matches(|c: char| c.is_whitespace() || "*_`\"')”’".contains(c));
            return Ok(end.ends_with(['?', '？']));
        }
    }
    Ok(false)
}

/// The finished sessions whose last reply asks you something.
pub fn asking(root: &Path) -> Vec<String> {
    let idle = finished(root);
    session_files(root)
        .into_iter()
        .filter_map(|(id, path)| {
            (idle.contains_key(&id) && ends_with_question(&path).unwrap_or(false)).then_some(id)
        })
        .collect()
}

/// Where to continue a session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Target {
    /// The Claude desktop app (macOS).
    Desktop,
    Terminal,
}

/// The link the Claude desktop app opens a session with. It opens the one it has, or imports a
/// session started in a terminal.
pub fn desktop_link(id: &str) -> Result<String, String> {
    if !valid_id(id) {
        return Err("That isn't a session id.".into());
    }
    Ok(format!("claude://resume?session={id}"))
}

/// The link that starts a session in a folder, as the Claude app's own Finder service does.
pub fn new_session_link(folder: &str) -> String {
    let encoded: String = folder
        .bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                char::from(b).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect();
    format!("claude://code/new?folder={encoded}")
}

fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// The script a terminal runs: `claude` in the folder, resuming `session` if there is one. It
/// removes itself, and leaves you a shell.
pub fn terminal_script(
    folder: &str,
    claude: &Path,
    session: Option<&str>,
) -> Result<String, String> {
    let claude = claude.to_str().ok_or("Claude Code's path can't be read.")?;
    if session.is_some_and(|id| !valid_id(id))
        || folder.chars().chain(claude.chars()).any(char::is_control)
    {
        return Err("That can't be opened in a terminal.".into());
    }
    let resume = session.map_or_else(String::new, |id| format!(" --resume {id}"));
    Ok(format!(
        "#!/bin/sh\nrm -f -- \"$0\"\ncd -- {} || exit 1\n{}{resume}\nexec \"${{SHELL:-/bin/sh}}\"\n",
        quoted(folder),
        quoted(claude),
    ))
}

fn write_script(id: &str, script: &str) -> std::io::Result<PathBuf> {
    use std::io::Write;
    let path = std::env::temp_dir().join(format!(
        "interfacer-resume-{}-{id}.command",
        std::process::id()
    ));
    let _ = std::fs::remove_file(&path);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o700);
    options.open(&path)?.write_all(script.as_bytes())?;
    Ok(path)
}

fn start(program: &str, args: &[&std::ffi::OsStr]) -> std::io::Result<()> {
    let mut command = std::process::Command::new(program);
    command.args(args);
    let mut child = command.spawn()?;
    // Collect it when it exits, so it doesn't linger.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(target_os = "macos")]
fn run_in_terminal(script: &Path) -> Result<(), String> {
    // A `.command` file opens in your terminal app, without asking for Automation permission.
    start("open", &[script.as_os_str()]).map_err(|e| format!("Couldn't open a terminal: {e}"))
}

#[cfg(not(target_os = "macos"))]
fn run_in_terminal(script: &Path) -> Result<(), String> {
    let terminals = [
        ("x-terminal-emulator", "-e"),
        ("gnome-terminal", "--"),
        ("konsole", "-e"),
        ("xterm", "-e"),
    ];
    for (program, flag) in terminals {
        if start(program, &[flag.as_ref(), "sh".as_ref(), script.as_os_str()]).is_ok() {
            return Ok(());
        }
    }
    Err("Couldn't find a terminal to open.".into())
}

fn open_link(link: &str) -> Result<(), String> {
    if !cfg!(target_os = "macos") {
        return Err("Opening in the Claude app works on macOS only.".into());
    }
    start("open", &[link.as_ref()]).map_err(|e| format!("Couldn't open Claude: {e}"))
}

fn open_terminal(folder: &str, session: Option<&str>) -> Result<(), String> {
    let claude = crate::claude_code::find_claude()
        .ok_or("Claude Code isn't installed or couldn't be found.")?;
    let script = terminal_script(folder, &claude, session)?;
    let file = write_script(session.unwrap_or("new"), &script)
        .map_err(|e| format!("Couldn't prepare the terminal command: {e}"))?;
    run_in_terminal(&file)
}

/// Opens a session where you asked. Blocking: it looks for programs.
pub fn open(root: &Path, id: &str, target: Target) -> Result<(), String> {
    let path = find(root, id)?;
    match target {
        Target::Desktop => open_link(&desktop_link(id)?),
        Target::Terminal => {
            let summary = summarize(id, &path)
                .map_err(|e| format!("Couldn't read that session: {e}"))?
                .ok_or("That session has no messages.")?;
            if !Path::new(&summary.folder).is_dir() {
                return Err(format!("The session's folder is gone: {}", summary.folder));
            }
            open_terminal(&summary.folder, Some(id))
        }
    }
}

/// Starts a new session in a folder. Blocking: it looks for programs.
pub fn start_new(folder: &str, target: Target) -> Result<(), String> {
    if !Path::new(folder).is_absolute() || !Path::new(folder).is_dir() {
        return Err(format!("That folder isn't there: {folder}"));
    }
    match target {
        Target::Desktop => open_link(&new_session_link(folder)),
        Target::Terminal => open_terminal(folder, None),
    }
}

/// What you've chosen for a code chat in Interfacer. Claude Code's files aren't written to, so
/// this is kept in a file of the app's own.
#[derive(Debug, Clone, Default, PartialEq, Serialize, serde::Deserialize)]
pub struct Mark {
    #[serde(default)]
    pub pinned: bool,
    /// The id of the Interfacer project you added it to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
}

/// One change at a time, so two can't write over each other.
static MARKS: Mutex<()> = Mutex::new(());

/// The marks by session id. A file that can't be read is an error, so it isn't written over.
pub fn marks(file: &Path) -> Result<HashMap<String, Mark>, String> {
    let failed = |e: String| format!("Couldn't read your code chat pins and projects: {e}");
    match std::fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| failed(e.to_string())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(e) => Err(failed(e.to_string())),
    }
}

/// A mark is for one session, or for a whole folder (`folder:<absolute path>`), whose sessions
/// then belong to its project.
pub fn set_mark(file: &Path, id: &str, mark: Mark) -> Result<(), String> {
    let folder = id
        .strip_prefix("folder:")
        .is_some_and(|path| Path::new(path).is_absolute());
    if !folder && !valid_id(id) {
        return Err("That isn't a session id or a folder.".into());
    }
    let _one = MARKS.lock().map_err(|e| e.to_string())?;
    let mut all = marks(file)?;
    if mark == Mark::default() {
        all.remove(id);
    } else {
        all.insert(id.to_string(), mark);
    }
    let failed = |e: std::io::Error| format!("Couldn't save that: {e}");
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder).map_err(failed)?;
    }
    let bytes = serde_json::to_vec_pretty(&all).map_err(|e| e.to_string())?;
    // Written beside it first, so a crash can't leave half a file.
    let part = file.with_extension("json.part");
    std::fs::write(&part, bytes).map_err(failed)?;
    std::fs::rename(&part, file).map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "11111111-2222-3333-4444-555555555555";

    fn write(root: &Path, id: &str, records: &[Value]) -> PathBuf {
        let dir = root.join("-made-up-project");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{id}.jsonl"));
        let text: String = records.iter().map(|r| format!("{r}\n")).collect();
        std::fs::write(&path, text).unwrap();
        path
    }

    fn user(uuid: &str, parent: &str, content: Value) -> Value {
        json!({ "type": "user", "uuid": uuid, "parentUuid": parent, "cwd": "/made/up/apollo",
            "gitBranch": "main", "entrypoint": "cli", "timestamp": format!("2026-01-01T00:00:{uuid:0>2}Z"),
            "message": { "role": "user", "content": content } })
    }

    fn reply(uuid: &str, parent: &str, blocks: Value) -> Value {
        json!({ "type": "assistant", "uuid": uuid, "parentUuid": parent,
            "timestamp": format!("2026-01-01T00:00:{uuid:0>2}Z"),
            "message": { "role": "assistant", "content": blocks } })
    }

    fn texts(entries: &[Entry]) -> Vec<String> {
        entries
            .iter()
            .flat_map(|e| {
                e.parts.iter().map(move |p| {
                    let what = p["text"]
                        .as_str()
                        .or(p["name"].as_str())
                        .unwrap_or_default();
                    format!("{}: {what}", e.role)
                })
            })
            .collect()
    }

    #[test]
    fn only_uuids_are_session_ids() {
        assert!(valid_id(ID));
        for bad in [
            "",
            "../../etc/passwd",
            "11111111-2222-3333-4444-55555555555/",
        ] {
            assert!(!valid_id(bad), "{bad}");
        }
        assert!(desktop_link("x&y").is_err());
        assert_eq!(
            desktop_link(ID).unwrap(),
            format!("claude://resume?session={ID}")
        );
    }

    #[test]
    fn lists_title_folder_branch_and_activity_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            ID,
            &[
                user(
                    "1",
                    "0",
                    json!("<system-reminder>added</system-reminder>Fix the launch timer"),
                ),
                reply("2", "1", json!([{ "type": "text", "text": "Done." }])),
            ],
        );
        let other = "99999999-2222-3333-4444-555555555555";
        write(
            dir.path(),
            other,
            &[
                user("5", "0", json!("hello")),
                json!({ "type": "ai-title", "aiTitle": "Guessed" }),
                json!({ "type": "custom-title", "customTitle": "Named by you" }),
                json!({ "type": "relocated", "relocatedCwd": "/made/up/gemini/.claude/worktrees/x" }),
            ],
        );
        // No messages, so it isn't listed.
        write(
            dir.path(),
            "88888888-2222-3333-4444-555555555555",
            &[json!({ "type": "mode", "mode": "normal" })],
        );

        let found = list(dir.path());
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].title, "Named by you");
        assert_eq!(found[0].project, "gemini");
        assert_eq!(found[1].title, "Fix the launch timer");
        assert_eq!(found[1].folder, "/made/up/apollo");
        assert_eq!(found[1].branch.as_deref(), Some("main"));
        assert_eq!(found[1].updated.as_deref(), Some("2026-01-01T00:00:02Z"));
        assert!(found[1].from_terminal);
    }

    #[test]
    fn a_long_session_takes_its_title_from_the_end() {
        let dir = tempfile::tempdir().unwrap();
        let filler = "x".repeat(400_000);
        let mut records = vec![user("1", "0", json!("first words"))];
        for n in 2..9 {
            records.push(reply(
                &n.to_string(),
                "1",
                json!([{ "type": "text", "text": filler }]),
            ));
        }
        records.push(json!({ "type": "custom-title", "customTitle": "At the end" }));
        write(dir.path(), ID, &records);
        assert_eq!(list(dir.path())[0].title, "At the end");
    }

    #[test]
    fn reads_messages_and_puts_results_on_their_tool_calls() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            ID,
            &[
                user("1", "0", json!("Read the plan")),
                reply(
                    "2",
                    "1",
                    json!([{ "type": "thinking", "thinking": "hidden" }]),
                ),
                reply(
                    "3",
                    "2",
                    json!([{ "type": "tool_use", "id": "a", "name": "Read", "input": { "path": "plan.md" } }]),
                ),
                reply(
                    "4",
                    "3",
                    json!([{ "type": "tool_use", "id": "b", "name": "Bash", "input": {} }]),
                ),
                user(
                    "5",
                    "3",
                    json!([{ "type": "tool_result", "tool_use_id": "a", "content": "The plan" }]),
                ),
                user(
                    "6",
                    "4",
                    json!([{ "type": "tool_result", "tool_use_id": "b", "is_error": true,
                    "content": [{ "type": "text", "text": "no" }] }]),
                ),
                reply("7", "6", json!([{ "type": "text", "text": "Here it is." }])),
                json!({ "type": "attachment", "uuid": "8", "parentUuid": "7", "attachment":
                    { "type": "queued_command", "commandMode": "prompt", "prompt": "And then?" } }),
                json!({ "type": "system", "subtype": "compact_boundary", "uuid": "9" }),
                json!({ "type": "user", "uuid": "10", "isCompactSummary": true,
                    "message": { "content": "a summary you didn't write" } }),
                json!({ "type": "assistant", "uuid": "11", "isSidechain": true,
                    "message": { "content": [{ "type": "text", "text": "a helper" }] } }),
            ],
        );
        let session = read(dir.path(), ID, None).unwrap();
        assert_eq!(
            texts(&session.entries),
            [
                "user: Read the plan",
                "assistant: Read",
                "assistant: Bash",
                "assistant: Here it is.",
                "user: And then?",
                "note: Claude summarized the conversation up to here.",
            ]
        );
        let parts = &session.entries[1].parts;
        assert_eq!(parts[0]["result"], "The plan");
        assert_eq!(parts[0]["meta"]["status"], "ok");
        assert_eq!(parts[1]["result"], "no");
        assert_eq!(parts[1]["meta"]["status"], "error");
    }

    #[test]
    fn a_message_you_replaced_is_left_out() {
        let records = [
            user("1", "0", json!("start")),
            reply("2", "1", json!([{ "type": "text", "text": "ok" }])),
            user("3", "2", json!("first try")),
            reply(
                "4",
                "3",
                json!([{ "type": "text", "text": "first answer" }]),
            ),
            user("5", "2", json!("second try")),
        ];
        assert_eq!(
            texts(&entries(&records)),
            ["user: start", "assistant: ok", "user: second try"]
        );
    }

    #[test]
    fn shows_commands_as_typed_and_hides_notices() {
        assert_eq!(
            typed(&json!(
                "<command-name>/loop</command-name><command-args>5m</command-args>"
            )),
            Some("/loop 5m".into())
        );
        assert_eq!(
            typed(&json!("<task-notification>x</task-notification>")),
            None
        );
    }

    #[test]
    fn a_long_session_is_read_a_page_at_a_time() {
        let dir = tempfile::tempdir().unwrap();
        let records: Vec<Value> = (0..PAGE + 5)
            .map(|n| {
                user(
                    &n.to_string(),
                    &format!("p{n}"),
                    json!(format!("message {n}")),
                )
            })
            .collect();
        write(dir.path(), ID, &records);
        let last = read(dir.path(), ID, None).unwrap();
        assert_eq!((last.entries.len(), last.start), (PAGE, 5));
        let first = read(dir.path(), ID, Some(last.start)).unwrap();
        assert_eq!((first.entries.len(), first.start), (5, 0));
    }

    #[test]
    fn the_terminal_script_quotes_the_folder_and_program() {
        let script = terminal_script(
            "/made/up/o'brien; rm -rf x",
            Path::new("/opt/my bin/claude"),
            Some(ID),
        )
        .unwrap();
        assert!(script.contains(r"cd -- '/made/up/o'\''brien; rm -rf x' || exit 1"));
        assert!(script.contains(&format!("'/opt/my bin/claude' --resume {ID}\n")));
        assert!(terminal_script("a\nb", Path::new("claude"), None).is_err());
    }

    /// Runs the script itself, with a stand-in for Claude Code that records what it was given.
    #[cfg(unix)]
    #[test]
    fn the_terminal_script_resumes_in_the_folder_and_removes_itself() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("it's a $(folder)");
        std::fs::create_dir(&folder).unwrap();
        let claude = dir.path().join("claude");
        std::fs::write(&claude, "#!/bin/sh\n{ pwd; echo \"$@\"; } > ran\n").unwrap();
        std::fs::set_permissions(&claude, std::fs::Permissions::from_mode(0o700)).unwrap();
        let script = dir.path().join("resume.command");
        let text = terminal_script(folder.to_str().unwrap(), &claude, Some(ID)).unwrap();
        std::fs::write(&script, text).unwrap();

        // The shell it leaves you in is `true` here, so the script ends.
        let status = std::process::Command::new("sh")
            .arg(&script)
            .env("SHELL", "true")
            .status()
            .unwrap();
        assert!(status.success());
        let ran = std::fs::read_to_string(folder.join("ran")).unwrap();
        assert!(
            ran.ends_with(&format!("it's a $(folder)\n--resume {ID}\n")),
            "{ran}"
        );
        assert!(!script.exists());
    }

    #[test]
    fn reading_leaves_the_file_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(dir.path(), ID, &[user("1", "0", json!("hi"))]);
        let before = std::fs::read(&path).unwrap();
        list(dir.path());
        read(dir.path(), ID, None).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), before);
    }

    #[test]
    fn finds_sessions_by_what_was_said_but_not_by_tool_results() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            ID,
            &[
                user("1", "0", json!("Why is the Countdown negative?")),
                reply(
                    "2",
                    "1",
                    json!([{ "type": "text", "text": "The loop subtracts first." }]),
                ),
                user(
                    "3",
                    "2",
                    json!([{ "type": "tool_result", "tool_use_id": "a", "content": "telemetry" }]),
                ),
            ],
        );
        assert_eq!(search(dir.path(), "countdown NEGATIVE")[0].id, ID);
        assert!(search(dir.path(), "subtracts")[0]
            .snippet
            .contains("subtracts first"));
        assert!(search(dir.path(), "telemetry").is_empty());
        // Every word has to be in the same message.
        assert!(search(dir.path(), "countdown loop").is_empty());
        assert!(search(dir.path(), "  ").is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn only_a_session_that_worked_has_finished() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join("sessions");
        std::fs::create_dir(&sessions).unwrap();
        let other = "00000000-0000-0000-0000-000000000002";
        let record = |id: &str, status: &str, changed: i64| {
            serde_json::json!({
                "sessionId": id, "status": status, "pid": std::process::id(),
                "startedAt": 1_000, "statusUpdatedAt": changed,
            })
            .to_string()
        };
        std::fs::write(sessions.join("a.json"), record(ID, "idle", 60_000)).unwrap();
        std::fs::write(sessions.join("b.json"), record(other, "idle", 1_100)).unwrap();
        let found = finished(&dir.path().join("projects"));
        assert_eq!(found, HashMap::from([(ID.to_string(), 60_000)]));
    }

    #[test]
    fn a_reply_that_ends_with_a_question_asks_until_you_answer() {
        let dir = tempfile::tempdir().unwrap();
        let said = |text: &str| reply("a", "u", json!([{ "type": "text", "text": text }]));
        let asked =
            |records: &[Value]| ends_with_question(&write(dir.path(), ID, records)).unwrap();
        let you = user("u", "", json!("Go"));
        assert!(asked(&[you.clone(), said("Done.\n\n**Shall I go on?**")]));
        // A tool call after the question doesn't answer it.
        let tool = reply(
            "b",
            "a",
            json!([{ "type": "tool_use", "id": "t", "name": "x" }]),
        );
        assert!(asked(&[said("Go on?"), tool]));
        assert!(!asked(&[you.clone(), said("Why? Because.")]));
        assert!(!asked(&[said("Go on?"), user("v", "a", json!("Yes"))]));
    }

    #[cfg(unix)]
    #[test]
    fn only_running_sessions_have_a_status() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join("sessions");
        std::fs::create_dir(&sessions).unwrap();
        let other = "99999999-2222-3333-4444-555555555555";
        let record = |id: &str, pid: u32, status: &str| {
            json!({ "sessionId": id, "pid": pid, "status": status }).to_string()
        };
        std::fs::write(
            sessions.join("a.json"),
            record(ID, std::process::id(), "busy"),
        )
        .unwrap();
        // No process has this id, so the file was left behind.
        std::fs::write(sessions.join("b.json"), record(other, 999_999_999, "busy")).unwrap();
        // The same session in a second place, idle: the busy one is shown.
        for name in ["0.json", "z.json"] {
            std::fs::write(sessions.join(name), record(ID, std::process::id(), "idle")).unwrap();
        }
        let found = statuses(&dir.path().join("projects"));
        assert_eq!(found.len(), 1);
        assert_eq!(found[ID], "busy");
    }

    #[test]
    fn an_interrupt_is_a_note_and_command_tags_in_your_words_are_kept() {
        let records = [
            user(
                "1",
                "0",
                json!([{ "type": "text", "text": "[Request interrupted by user]" }]),
            ),
            user(
                "2",
                "1",
                json!("What does <command-name>/loop</command-name> mean?"),
            ),
        ];
        assert_eq!(
            texts(&entries(&records)),
            [
                "note: You stopped Claude.",
                "user: What does <command-name>/loop</command-name> mean?",
            ]
        );
    }

    #[test]
    fn keeps_pins_and_projects_and_never_writes_over_a_broken_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("new/code-chats.json");
        assert!(marks(&file).unwrap().is_empty());
        let mark = Mark {
            pinned: true,
            project: Some("p1".into()),
        };
        set_mark(&file, ID, mark.clone()).unwrap();
        assert_eq!(marks(&file).unwrap()[ID], mark);
        set_mark(&file, ID, Mark::default()).unwrap();
        assert!(marks(&file).unwrap().is_empty());
        assert!(set_mark(&file, "../x", mark.clone()).is_err());
        assert!(set_mark(&file, "folder:relative", mark.clone()).is_err());
        set_mark(&file, "folder:/made/up", mark.clone()).unwrap();
        assert_eq!(marks(&file).unwrap()["folder:/made/up"], mark);

        std::fs::write(&file, "not json").unwrap();
        assert!(set_mark(&file, ID, mark).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "not json");
    }

    #[test]
    fn searches_words_with_punctuation() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            ID,
            &[user("1", "0", json!("Why doesn't code_chats.rs build?"))],
        );
        for query in ["code_chats.rs", "doesn't", "?"] {
            assert_eq!(search(dir.path(), query).len(), 1, "{query}");
        }
        assert!(search(dir.path(), "code_chats.ts").is_empty());
    }

    #[test]
    fn the_new_session_link_encodes_the_folder() {
        assert_eq!(
            new_session_link("/made up/a&b#c"),
            "claude://code/new?folder=/made%20up/a%26b%23c"
        );
        assert!(start_new("relative", Target::Terminal).is_err());
    }

    /// Times the list and every read against your own sessions, printing only counts.
    #[test]
    #[ignore = "reads your own Claude Code sessions"]
    fn real_sessions_can_be_listed_and_read() {
        let root = projects_dir().unwrap();
        let started = std::time::Instant::now();
        let found = list(&root);
        println!("listed {} in {:?}", found.len(), started.elapsed());
        let started = std::time::Instant::now();
        list(&root);
        println!("listed again in {:?}", started.elapsed());
        let started = std::time::Instant::now();
        let failed = found
            .iter()
            .filter(|s| read(&root, &s.id, None).is_err())
            .count();
        println!("read all in {:?}, {failed} failed", started.elapsed());
        let started = std::time::Instant::now();
        let hits = search(&root, "sidebar");
        println!("searched in {:?}, {} hits", started.elapsed(), hits.len());
        println!("{} running", statuses(&root).len());
        let untitled = found
            .iter()
            .filter(|s| s.title == "Untitled session")
            .count();
        let undated = found.iter().filter(|s| s.updated.is_none()).count();
        println!("{untitled} untitled, {undated} undated");
    }
}
