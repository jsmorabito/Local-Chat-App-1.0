//! The coding agent's file tools (docs/coding-agent.md): read, list, search, edit and write the
//! files of one code folder. They are only offered to a chat that has a code folder, and that
//! chat's path guard holds nothing else.
//!
//! - Nothing is ever written inside `.git`: a changed git config can make a later `git status`
//!   run a program.
//! - A file is changed only after the model has read it, and only while it is still as it read
//!   it, so work you did in your editor isn't overwritten.
//! - A change can't add a redaction placeholder: the model sees secrets as `[REDACTED:…]`, and
//!   writing that back would destroy the real value.

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::gate::{Action, AsyncJob, Target, Tool, ToolContext, ToolEnv, ToolKind};
use crate::pathguard::{GuardedPath, PathGuard};
use crate::vault_tools::line_diff;

pub const NAMES: [&str; 5] = [
    "code_read",
    "code_list",
    "code_search",
    "code_edit",
    "code_write",
];

/// Largest file that is read or written.
const MAX_FILE_BYTES: usize = 1024 * 1024;
/// Most text one call returns.
const MAX_RESULT_BYTES: usize = 60 * 1024;
const MAX_LINES: usize = 2000;
const MAX_LINE_CHARS: usize = 2000;
const MAX_LISTED: usize = 500;
const MAX_MATCHES: usize = 200;
const MAX_WALK_FILES: usize = 50_000;
const PLACEHOLDER: &str = "[REDACTED:";

/// Folders that are left out when the code folder isn't a git repository.
const SKIPPED: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
];

/// What a coding chat's calls know besides its folder, which is `ToolEnv::libraries`.
#[derive(Debug, Clone, Default)]
pub struct CodeEnv {
    /// The chat's own file, which its tools never change.
    pub own_chat: Option<PathBuf>,
    /// `PATH` from your login shell, for commands.
    pub command_path: Option<String>,
}

/// What one chat last saw of one file.
#[derive(Debug, Clone)]
struct Sight {
    hash: u64,
    /// The line ranges it was shown, first and last line, in order and joined.
    shown: Vec<(usize, usize)>,
    whole: bool,
}

/// What each chat last saw of each file.
#[derive(Debug, Default)]
pub struct Seen(Mutex<HashMap<(String, PathBuf), Sight>>);

impl Seen {
    /// Records that lines `first` to `last` of `total` were shown in full (none when
    /// `last < first`). Ranges add up while the file stays the same.
    fn read(&self, chat: &str, path: &Path, text: &str, lines: (usize, usize), total: usize) {
        let Ok(mut map) = self.0.lock() else {
            return;
        };
        let hash = hash(text);
        let sight = map
            .entry((chat.to_string(), path.to_path_buf()))
            .or_insert(Sight {
                hash,
                shown: Vec::new(),
                whole: false,
            });
        if sight.hash != hash {
            *sight = Sight {
                hash,
                shown: Vec::new(),
                whole: false,
            };
        }
        if lines.1 >= lines.0 {
            sight.shown.push(lines);
            sight.shown.sort_unstable();
            let mut joined: Vec<(usize, usize)> = Vec::new();
            for &(from, to) in &sight.shown {
                match joined.last_mut() {
                    Some(last) if from <= last.1 + 1 => last.1 = last.1.max(to),
                    _ => joined.push((from, to)),
                }
            }
            sight.shown = joined;
        }
        sight.whole |= total == 0
            || sight
                .shown
                .first()
                .is_some_and(|&(from, to)| from == 1 && to >= total);
    }

    /// Records the file as a change left it. The model knows all of it only if it did before.
    fn changed(&self, chat: &str, path: &Path, text: &str, whole: bool) {
        if let Ok(mut map) = self.0.lock() {
            map.insert(
                (chat.to_string(), path.to_path_buf()),
                Sight {
                    hash: hash(text),
                    shown: Vec::new(),
                    whole,
                },
            );
        }
    }

    /// Why the file can't be changed yet, if it can't; otherwise whether all of it was read.
    fn check(&self, chat: &str, path: &Path, text: &str, name: &str) -> Result<bool, String> {
        let seen = self
            .0
            .lock()
            .ok()
            .and_then(|m| m.get(&(chat.to_string(), path.to_path_buf())).cloned());
        match seen {
            None => Err(format!("Read {name} with code_read before changing it")),
            Some(s) if s.hash != hash(text) => Err(format!(
                "{name} changed since you read it. Read it again before changing it."
            )),
            Some(s) => Ok(s.whole),
        }
    }
}

fn hash(text: &str) -> u64 {
    let mut h = DefaultHasher::new();
    text.hash(&mut h);
    h.finish()
}

/// Files that usually hold keys or passwords. Reading one asks first, and search skips them.
pub fn is_secret_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    // Any spelling: `.env`, `.env.local`, `.env-production`, direnv's `.envrc`.
    if name.starts_with(".env") {
        return !["example", "sample", "template"]
            .iter()
            .any(|end| name.ends_with(end));
    }
    matches!(
        name.as_str(),
        ".npmrc"
            | ".netrc"
            | ".pypirc"
            | "id_rsa"
            | "id_ed25519"
            | "id_ecdsa"
            | "credentials.json"
            | "secrets.json"
            | "secrets.dev.json"
    ) || [".pem", ".key", ".p12", ".pfx"]
        .iter()
        .any(|end| name.ends_with(end))
}

/// Project instructions, which are sent with every message.
pub fn is_instruction_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or("");
    name.eq_ignore_ascii_case("CLAUDE.md") || name.eq_ignore_ascii_case("AGENTS.md")
}

fn has_git_part(path: &Path) -> bool {
    path.components().any(
        |c| matches!(c, Component::Normal(n) if n.to_string_lossy().eq_ignore_ascii_case(".git")),
    )
}

fn str_field<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str)
}

fn folder(env: &ToolEnv) -> Result<&crate::gate::LibraryRef, String> {
    match (&env.code, env.libraries.as_slice()) {
        (Some(_), [only]) => Ok(only),
        _ => Err(
            "This chat has no code folder. Start a coding chat, or choose its folder again.".into(),
        ),
    }
}

/// A path as the model wrote it, rebuilt from its parts so one file has one spelling: "./a",
/// "a/" and "a/." are all "a". The gate's checks go by name, so another spelling mustn't pass
/// them. `..` is kept, for the path guard to refuse.
fn clean(raw: &str) -> String {
    let cleaned: PathBuf = Path::new(raw.trim())
        .components()
        .filter(|c| !matches!(c, Component::CurDir))
        .collect();
    let cleaned = cleaned.to_string_lossy();
    if cleaned.is_empty() {
        ".".into()
    } else {
        cleaned.into_owned()
    }
}

fn target(env: &ToolEnv, path: &str) -> Result<Target, String> {
    Ok(Target {
        library_id: Some(folder(env)?.id.clone()),
        path: path.to_string(),
    })
}

fn path_field(input: &Value) -> Result<String, String> {
    str_field(input, "path")
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(clean)
        .ok_or_else(|| "\"path\" is required".into())
}

fn resolve(ctx: &ToolContext, path: &str) -> Result<GuardedPath, String> {
    let id = &folder(ctx.env)?.id;
    ctx.guard
        .resolve(Some(id), path)
        .map_err(|e| format!("{path}: {e}"))
}

/// The whole text of a file, which must be UTF-8 and not too large.
fn read_text(ctx: &ToolContext, p: &GuardedPath, name: &str) -> Result<String, String> {
    if !p.absolute.is_file() {
        return Err(format!("There is no file at {name}"));
    }
    let bytes = ctx
        .guard
        .read_prefix(p, MAX_FILE_BYTES + 1)
        .map_err(|e| format!("Couldn't read {name}: {e}"))?;
    if bytes.len() > MAX_FILE_BYTES {
        return Err(format!("{name} is larger than 1 MB"));
    }
    String::from_utf8(bytes).map_err(|_| format!("{name} isn't a text file"))
}

/// How long a list or search may run.
const SCAN_TIMEOUT: Duration = Duration::from_secs(60);
/// How deep submodules and nested repositories are followed.
const MAX_REPO_DEPTH: usize = 4;

/// When a list or search has to give up: it was cancelled, or ran too long.
#[derive(Clone)]
struct Stop {
    cancelled: Arc<AtomicBool>,
    until: Instant,
}

impl Stop {
    fn new() -> Stop {
        Stop {
            cancelled: Arc::new(AtomicBool::new(false)),
            until: Instant::now() + SCAN_TIMEOUT,
        }
    }

    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Relaxed) {
            Err("Stopped".into())
        } else if Instant::now() >= self.until {
            Err(format!(
                "Gave up after {} s; use a narrower folder or pattern",
                SCAN_TIMEOUT.as_secs()
            ))
        } else {
            Ok(())
        }
    }
}

/// Stops a background list or search when the call that wanted it is dropped.
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// What a git command printed, or None when it failed (no repository, or no git).
fn git(dir: &Path, args: &[&str], stop: &Stop) -> Result<Option<Vec<u8>>, String> {
    let child = Command::new("git")
        // A repository's config can name a program to run; these keep listing from doing that.
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
        ])
        .args(args)
        .current_dir(dir)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        return Ok(None);
    };
    let Some(mut pipe) = child.stdout.take() else {
        return Ok(None);
    };
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        std::io::Read::read_to_end(&mut pipe, &mut out).map(|_| out)
    });
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let out = reader.join().ok().and_then(Result::ok);
                return Ok(out.filter(|_| status.success()));
            }
            Ok(None) => {}
            Err(_) => return Ok(None),
        }
        if let Err(why) = stop.check() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(why);
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// The files under `dir`, relative to it, without what `.gitignore` lists. Submodules and nested
/// repositories are listed by their own rules. Where git has nothing to say (no repository, or a
/// parent repository ignores this folder) the folder is walked, leaving out the usual build and
/// dependency folders.
fn files(dir: &Path, stop: &Stop) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    collect(dir, "", 0, stop, &mut out)?;
    out.sort();
    out.dedup();
    Ok(out)
}

fn collect(
    dir: &Path,
    prefix: &str,
    depth: usize,
    stop: &Stop,
    out: &mut Vec<String>,
) -> Result<(), String> {
    let listed = git(
        dir,
        &[
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
        ],
        stop,
    )?
    .filter(|o| !o.is_empty());
    let Some(listed) = listed else {
        return walk(dir, prefix, stop, out);
    };
    for entry in listed.split(|b| *b == 0).filter(|p| !p.is_empty()) {
        if out.len() >= MAX_WALK_FILES {
            break;
        }
        let entry = String::from_utf8_lossy(entry);
        let name = entry.trim_end_matches('/');
        let path = dir.join(name);
        // A submodule or a nested repository is listed as its folder.
        if std::fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir()) {
            if depth < MAX_REPO_DEPTH {
                collect(&path, &format!("{prefix}{name}/"), depth + 1, stop, out)?;
            }
        } else {
            out.push(format!("{prefix}{name}"));
        }
    }
    Ok(())
}

fn walk(dir: &Path, prefix: &str, stop: &Stop, out: &mut Vec<String>) -> Result<(), String> {
    let mut pending = vec![PathBuf::new()];
    while let Some(rel) = pending.pop() {
        stop.check()?;
        let Ok(entries) = std::fs::read_dir(dir.join(&rel)) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            // Links aren't followed, so a loop can't run forever or lead outside.
            if kind.is_dir() && !SKIPPED.contains(&name.as_str()) {
                pending.push(rel.join(&name));
            } else if kind.is_file() {
                if out.len() >= MAX_WALK_FILES {
                    return Ok(());
                }
                out.push(format!("{prefix}{}", rel.join(&name).to_string_lossy()));
            }
        }
    }
    Ok(())
}

/// Runs a list or search away from the app's own threads, with a guard of its own, so it can be
/// cancelled.
fn scan(
    input: &Value,
    ctx: &ToolContext,
    work: fn(&Value, &ToolContext, &Stop) -> Result<String, String>,
) -> Result<AsyncJob, String> {
    let id = folder(ctx.env)?.id.clone();
    let root = ctx
        .guard
        .roots()
        .find(|r| r.id == id)
        .map(|r| r.canonical.clone())
        .ok_or("The code folder can't be found")?;
    // The folder passed the checks on where a root may be when this call's guard took it.
    let mut guard = PathGuard::new(Vec::new());
    guard.add_root(&id, &root).map_err(|e| e.to_string())?;
    let env = ctx.env.clone();
    let input = input.clone();
    Ok(Box::pin(async move {
        let stop = Stop::new();
        let _cancel = CancelOnDrop(stop.cancelled.clone());
        tokio::task::spawn_blocking(move || {
            let ctx = ToolContext {
                guard: &guard,
                env: &env,
            };
            work(&input, &ctx, &stop)
        })
        .await
        .map_err(|e| e.to_string())?
    }))
}

/// A name pattern such as `**/*.ts`. Without a `/` it matches file names in any folder.
struct Matcher {
    pattern: glob::Pattern,
    names_only: bool,
}

impl Matcher {
    fn new(raw: &str) -> Result<Matcher, String> {
        Ok(Matcher {
            pattern: glob::Pattern::new(raw).map_err(|e| format!("Bad pattern: {e}"))?,
            names_only: !raw.contains('/'),
        })
    }

    fn matches(&self, path: &str) -> bool {
        let text = if self.names_only {
            path.rsplit('/').next().unwrap_or(path)
        } else {
            path
        };
        self.pattern.matches_with(
            text,
            glob::MatchOptions {
                require_literal_separator: true,
                ..Default::default()
            },
        )
    }
}

fn cut_line(line: &str, max: usize) -> String {
    match line.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", &line[..at]),
        None => line.to_string(),
    }
}

fn number(input: &Value, key: &str) -> Option<usize> {
    input.get(key).and_then(Value::as_u64).map(|n| n as usize)
}

// ── code_read ────────────────────────────────────────────────────────────────────────────

pub struct CodeRead(pub Arc<Seen>);

impl Tool for CodeRead {
    fn name(&self) -> &str {
        "code_read"
    }
    fn description(&self) -> &str {
        "Read a text file in the code folder. Lines are numbered; the number and tab are not part of the file. Use offset and limit for long files."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "File path relative to the code folder"},
                "offset": {"type": "integer", "minimum": 1, "description": "First line to read"},
                "limit": {"type": "integer", "minimum": 1}
            },
            "required": ["path"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let path = path_field(input)?;
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Read {path}"),
            details: String::new(),
            targets: vec![target(env, &path)?],
        })
    }
    fn preview(
        &self,
        input: &Value,
        ctx: &ToolContext,
        _action: &mut Action,
    ) -> Result<(), String> {
        let path = path_field(input)?;
        let p = resolve(ctx, &path)?;
        // A link with a harmless name mustn't read a key file without asking.
        let real = std::fs::canonicalize(&p.absolute).unwrap_or_else(|_| p.absolute.clone());
        if is_secret_file(&real.to_string_lossy()) && !is_secret_file(&path) {
            return Err(format!(
                "{path} is a link to a file that may hold keys; read it by its own name"
            ));
        }
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let path = path_field(input)?;
        let p = resolve(ctx, &path)?;
        let text = read_text(ctx, &p, &path)?;
        let first = number(input, "offset").unwrap_or(1).max(1);
        let limit = number(input, "limit")
            .unwrap_or(MAX_LINES)
            .clamp(1, MAX_LINES);
        let total = text.lines().count();
        let mut out = String::new();
        let mut last = first - 1;
        // The first line shown of the run that is still unbroken by a shortened line.
        let mut from = first;
        let chat = &ctx.env.chat_key;
        for (i, line) in text.lines().enumerate().skip(first - 1).take(limit) {
            let row = format!("{}\t{}\n", i + 1, cut_line(line, MAX_LINE_CHARS));
            if out.len() + row.len() > MAX_RESULT_BYTES {
                break;
            }
            out.push_str(&row);
            last = i + 1;
            if line.chars().count() > MAX_LINE_CHARS {
                self.0.read(chat, &p.absolute, &text, (from, i), total);
                from = i + 2;
            }
        }
        self.0.read(chat, &p.absolute, &text, (from, last), total);
        if out.is_empty() {
            return Ok(if total == 0 {
                format!("{path} is empty")
            } else {
                format!("{path} has {total} lines; nothing from line {first}")
            });
        }
        if last < total {
            out.push_str(&format!(
                "[{total} lines in all; continue with offset {}]\n",
                last + 1
            ));
        }
        Ok(out)
    }
}

// ── code_list ────────────────────────────────────────────────────────────────────────────

pub struct CodeList;

/// The folder a list or search starts in.
fn start_dir(input: &Value) -> String {
    str_field(input, "path").map(clean).unwrap_or(".".into())
}

fn dir_of(ctx: &ToolContext, path: &str) -> Result<GuardedPath, String> {
    let p = resolve(ctx, path)?;
    if !p.absolute.is_dir() {
        return Err(format!("There is no folder {path}"));
    }
    Ok(p)
}

/// `found` under the start folder, as a path from the code folder.
fn joined(start: &str, found: &str) -> String {
    if start == "." {
        found.to_string()
    } else {
        format!("{start}/{found}")
    }
}

impl Tool for CodeList {
    fn name(&self) -> &str {
        "code_list"
    }
    fn description(&self) -> &str {
        "Find files in the code folder by name pattern, such as \"*.rs\" or \"src/**/*.ts\". Leaves out what .gitignore lists."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "pattern": {"type": "string", "description": "All files when left out"},
                "path": {"type": "string", "description": "Folder to look in; the code folder by default"}
            }
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let path = start_dir(input);
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("List files in {path}"),
            details: String::new(),
            targets: vec![target(env, &path)?],
        })
    }
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        Some(scan(input, ctx, list))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: code_list runs in the background".into())
    }
}

fn list(input: &Value, ctx: &ToolContext, stop: &Stop) -> Result<String, String> {
    let start = start_dir(input);
    let dir = dir_of(ctx, &start)?;
    let matcher = str_field(input, "pattern")
        .filter(|p| !p.trim().is_empty())
        .map(|p| Matcher::new(p.trim()))
        .transpose()?;
    let found: Vec<String> = files(&dir.absolute, stop)?
        .into_iter()
        .filter(|f| matcher.as_ref().is_none_or(|m| m.matches(f)))
        .collect();
    if found.is_empty() {
        return Ok("No files found".into());
    }
    let mut out: Vec<String> = found
        .iter()
        .take(MAX_LISTED)
        .map(|f| joined(&start, f))
        .collect();
    if found.len() > MAX_LISTED {
        out.push(format!(
            "[{} more files; use a narrower pattern or folder]",
            found.len() - MAX_LISTED
        ));
    }
    Ok(out.join("\n"))
}

// ── code_search ──────────────────────────────────────────────────────────────────────────

pub struct CodeSearch;

impl Tool for CodeSearch {
    fn name(&self) -> &str {
        "code_search"
    }
    fn description(&self) -> &str {
        "Search the contents of files in the code folder with a regular expression. Returns path:line: text. Leaves out what .gitignore lists and files that usually hold keys."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "pattern": {"type": "string", "description": "Regular expression"},
                "path": {"type": "string", "description": "Folder to search; the code folder by default"},
                "glob": {"type": "string", "description": "Only files whose name matches, such as \"*.ts\""},
                "ignore_case": {"type": "boolean"}
            },
            "required": ["pattern"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Read
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let pattern = str_field(input, "pattern").ok_or("\"pattern\" is required")?;
        let path = start_dir(input);
        Ok(Action {
            kind: ToolKind::Read,
            summary: format!("Search {path} for {pattern}"),
            details: String::new(),
            targets: vec![target(env, &path)?],
        })
    }
    fn prepare_async(&self, input: &Value, ctx: &ToolContext) -> Option<Result<AsyncJob, String>> {
        Some(scan(input, ctx, search))
    }
    fn run(&self, _input: &Value, _ctx: &ToolContext) -> Result<String, String> {
        Err("internal: code_search runs in the background".into())
    }
}

fn search(input: &Value, ctx: &ToolContext, stop: &Stop) -> Result<String, String> {
    let pattern = str_field(input, "pattern").ok_or("\"pattern\" is required")?;
    let regex = regex::RegexBuilder::new(pattern)
        .case_insensitive(
            input
                .get("ignore_case")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        )
        .build()
        .map_err(|e| format!("Bad regular expression: {e}"))?;
    let only = str_field(input, "glob").map(Matcher::new).transpose()?;
    let start = start_dir(input);
    let dir = dir_of(ctx, &start)?;
    let mut out = String::new();
    let mut count = 0;
    for file in files(&dir.absolute, stop)? {
        stop.check()?;
        if only.as_ref().is_some_and(|m| !m.matches(&file)) {
            continue;
        }
        let path = joined(&start, &file);
        // Through the guard, so a link that leads outside the folder is skipped.
        let Ok(p) = resolve(ctx, &path) else {
            continue;
        };
        let real = std::fs::canonicalize(&p.absolute).unwrap_or_else(|_| p.absolute.clone());
        if is_secret_file(&path) || is_secret_file(&real.to_string_lossy()) {
            continue;
        }
        let Ok(text) = read_text(ctx, &p, &path) else {
            continue;
        };
        for (i, line) in text.lines().enumerate() {
            if !regex.is_match(line) {
                continue;
            }
            let row = format!("{path}:{}: {}\n", i + 1, cut_line(line.trim_end(), 300));
            if count >= MAX_MATCHES || out.len() + row.len() > MAX_RESULT_BYTES {
                out.push_str("[more matches; narrow the search]\n");
                return Ok(out);
            }
            out.push_str(&row);
            count += 1;
        }
    }
    Ok(if out.is_empty() {
        "No matches".into()
    } else {
        out
    })
}

// ── code_edit and code_write ─────────────────────────────────────────────────────────────

/// The file a change goes to, after the checks that hold for every change.
fn writable(ctx: &ToolContext, path: &str) -> Result<GuardedPath, String> {
    const GIT: &str = "Files inside .git can't be changed";
    let p = resolve(ctx, path)?;
    let root = std::fs::canonicalize(
        ctx.guard
            .roots()
            .next()
            .map(|r| r.canonical.clone())
            .unwrap_or_default(),
    )
    .map_err(|e| e.to_string())?;
    if has_git_part(&p.relative) {
        return Err(GIT.into());
    }
    if std::fs::symlink_metadata(&p.absolute).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(format!("{path} is a link; change the file it points to"));
    }
    // A linked folder could lead into .git under another name.
    let mut existing = p.absolute.clone();
    while !existing.exists() && existing.pop() {}
    let real = std::fs::canonicalize(&existing).map_err(|e| e.to_string())?;
    if real.strip_prefix(&root).is_ok_and(has_git_part) {
        return Err(GIT.into());
    }
    let own = ctx.env.code.as_ref().and_then(|c| c.own_chat.as_ref());
    if own.is_some_and(|own| same_file(own, &p.absolute)) {
        return Err("A chat can't change or delete its own file.".into());
    }
    Ok(p)
}

fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (std::fs::metadata(a), std::fs::metadata(b)) {
        (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
        _ => false,
    }
}

fn check_new_text(old: &str, new: &str) -> Result<(), String> {
    if new.len() > MAX_FILE_BYTES {
        return Err("That is more than 1 MB of text".into());
    }
    if new.matches(PLACEHOLDER).count() > old.matches(PLACEHOLDER).count() {
        return Err(
            "That would write a [REDACTED:…] placeholder into the file. A secret was hidden from you; change the file without touching that value."
                .into(),
        );
    }
    Ok(())
}

/// Replaces a file, keeping its permissions (an executable script stays executable).
fn replace(ctx: &ToolContext, p: &GuardedPath, text: &str, path: &str) -> Result<(), String> {
    let permissions = std::fs::metadata(&p.absolute).map(|m| m.permissions()).ok();
    ctx.guard
        .write_atomic(p, text.as_bytes())
        .map_err(|e| format!("Couldn't write {path}: {e}"))?;
    if let Some(permissions) = permissions {
        std::fs::set_permissions(&p.absolute, permissions)
            .map_err(|e| format!("Wrote {path}, but couldn't restore its permissions: {e}"))?;
    }
    Ok(())
}

pub struct CodeEdit(pub Arc<Seen>);

impl CodeEdit {
    /// The file, its text now and its text after the edit.
    fn prepare(
        &self,
        input: &Value,
        ctx: &ToolContext,
    ) -> Result<(GuardedPath, String, String, bool), String> {
        let path = path_field(input)?;
        let p = writable(ctx, &path)?;
        let current = read_text(ctx, &p, &path)?;
        let whole = self
            .0
            .check(&ctx.env.chat_key, &p.absolute, &current, &path)?;
        let mut old = str_field(input, "old_text")
            .ok_or("\"old_text\" is required")?
            .to_string();
        let mut new = str_field(input, "new_text")
            .ok_or("\"new_text\" is required")?
            .to_string();
        if old.is_empty() {
            return Err("\"old_text\" can't be empty".into());
        }
        // A file with Windows line endings keeps them.
        if current.contains("\r\n") && !old.contains("\r\n") {
            old = old.replace('\n', "\r\n");
            // It may hold some already, which must not get a second carriage return.
            new = new.replace("\r\n", "\n").replace('\n', "\r\n");
        }
        let every = input
            .get("replace_all")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let edited = match current.matches(&old).count() {
            0 => {
                return Err(format!(
                    "old_text isn't in {path}. It must match exactly, without the line numbers."
                ))
            }
            n if n > 1 && !every => {
                return Err(format!(
                    "old_text appears {n} times in {path}. Include more of it, or set replace_all."
                ))
            }
            _ => current.replace(&old, &new),
        };
        check_new_text(&current, &edited)?;
        Ok((p, current, edited, whole))
    }
}

impl Tool for CodeEdit {
    fn name(&self) -> &str {
        "code_edit"
    }
    fn description(&self) -> &str {
        "Change a file in the code folder by replacing exact text. old_text must appear once unless replace_all is set. Read the file first."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {"type": "string"},
                "old_text": {"type": "string"},
                "new_text": {"type": "string"},
                "replace_all": {"type": "boolean"}
            },
            "required": ["path", "old_text", "new_text"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let path = path_field(input)?;
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Edit {path}"),
            details: String::new(),
            targets: vec![target(env, &path)?],
        })
    }
    fn preview(&self, input: &Value, ctx: &ToolContext, action: &mut Action) -> Result<(), String> {
        let (_, current, edited, _) = self.prepare(input, ctx)?;
        action.details = line_diff(&current, &edited);
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let path = path_field(input)?;
        let (p, _, edited, whole) = self.prepare(input, ctx)?;
        replace(ctx, &p, &edited, &path)?;
        self.0
            .changed(&ctx.env.chat_key, &p.absolute, &edited, whole);
        Ok(format!("Edited {path}"))
    }
}

pub struct CodeWrite(pub Arc<Seen>);

impl CodeWrite {
    /// The file, its text now (None for a new file) and the new text.
    fn prepare<'a>(
        &self,
        input: &'a Value,
        ctx: &ToolContext,
    ) -> Result<(GuardedPath, Option<String>, &'a str), String> {
        let path = path_field(input)?;
        let content = str_field(input, "content").ok_or("\"content\" is required")?;
        let p = writable(ctx, &path)?;
        let current = if p.absolute.exists() {
            let current = read_text(ctx, &p, &path)?;
            if !self
                .0
                .check(&ctx.env.chat_key, &p.absolute, &current, &path)?
            {
                return Err(format!(
                    "You've only read part of {path}. Use code_edit, or read the rest before replacing it."
                ));
            }
            Some(current)
        } else {
            None
        };
        check_new_text(current.as_deref().unwrap_or(""), content)?;
        Ok((p, current, content))
    }
}

impl Tool for CodeWrite {
    fn name(&self) -> &str {
        "code_write"
    }
    fn description(&self) -> &str {
        "Create a file in the code folder, or replace one you have read. Prefer code_edit for changes to an existing file."
    }
    fn input_schema(&self) -> Value {
        json!({
            "type": "object",
            "properties": {
                "path": {"type": "string"},
                "content": {"type": "string"}
            },
            "required": ["path", "content"]
        })
    }
    fn kind(&self) -> ToolKind {
        ToolKind::Write
    }
    fn plan(&self, input: &Value, env: &ToolEnv) -> Result<Action, String> {
        let path = path_field(input)?;
        Ok(Action {
            kind: ToolKind::Write,
            summary: format!("Write {path}"),
            details: str_field(input, "content").unwrap_or("").to_string(),
            targets: vec![target(env, &path)?],
        })
    }
    fn preview(&self, input: &Value, ctx: &ToolContext, action: &mut Action) -> Result<(), String> {
        if let (_, Some(current), content) = self.prepare(input, ctx)? {
            action.details = line_diff(&current, content);
        }
        Ok(())
    }
    fn run(&self, input: &Value, ctx: &ToolContext) -> Result<String, String> {
        let path = path_field(input)?;
        let (p, current, content) = self.prepare(input, ctx)?;
        match current {
            Some(_) => replace(ctx, &p, content, &path)?,
            // Never replaces a file that appeared since the check.
            None => ctx
                .guard
                .write_new(&p, content.as_bytes())
                .map_err(|e| format!("Couldn't create {path}: {e}"))?,
        }
        self.0
            .changed(&ctx.env.chat_key, &p.absolute, content, true);
        Ok(format!("Wrote {path}"))
    }
}

/// The five tools, sharing what each chat has read.
pub fn tools() -> Vec<Box<dyn Tool>> {
    let seen = Arc::new(Seen::default());
    vec![
        Box::new(CodeRead(seen.clone())),
        Box::new(CodeList),
        Box::new(CodeSearch),
        Box::new(CodeEdit(seen.clone())),
        Box::new(CodeWrite(seen)),
    ]
}

#[cfg(test)]
mod tests {
    //! Every call goes through the real gate, on a temporary folder.
    use super::*;
    use crate::gate::{
        Answer, ApprovalRequest, CallRequest, Gate, LibraryRef, Outcome, OutcomeStatus,
    };
    use std::fs;

    const ID: &str = "code-1";

    struct Fx {
        _tmp: tempfile::TempDir,
        root: PathBuf,
        guard: Mutex<PathGuard>,
        gate: Arc<Gate>,
        env: ToolEnv,
    }

    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(tmp.path()).unwrap().join("project");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(root.join("node_modules/dep")).unwrap();
        fs::write(root.join("src/a.ts"), "const one = 1;\nconst two = 1;\n").unwrap();
        fs::write(root.join(".env"), "TOKEN=abc\n").unwrap();
        fs::write(root.join(".git/config"), "[core]\n").unwrap();
        fs::write(root.join("node_modules/dep/index.js"), "const one = 1;\n").unwrap();
        fs::write(root.join("chat.md"), "---\ntype: Chat\n---\n").unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root(ID, &root).unwrap();
        let mut gate = Gate::default();
        for tool in tools() {
            gate.register(tool);
        }
        let env = ToolEnv {
            libraries: vec![LibraryRef {
                id: ID.into(),
                label: "project".into(),
            }],
            limited: true,
            code: Some(CodeEnv {
                own_chat: Some(root.join("chat.md")),
                command_path: None,
            }),
            chat_key: "c".into(),
            ..Default::default()
        };
        Fx {
            _tmp: tmp,
            root,
            guard: Mutex::new(guard),
            gate: Arc::new(gate),
            env,
        }
    }

    /// Run a call, answering any prompt with Allow. Returns the outcome and what was shown.
    fn call(f: &Fx, mode: &str, name: &str, input: Value) -> (Outcome, Option<String>) {
        let (out, asked) = call_answering(f, mode, name, input, || Answer::Allow);
        (out, asked.map(|a| a.action.details))
    }

    /// The same, with another answer. Returns the whole prompt.
    fn call_answering(
        f: &Fx,
        mode: &str,
        name: &str,
        input: Value,
        answer: fn() -> Answer,
    ) -> (Outcome, Option<ApprovalRequest>) {
        static IDS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let id = format!(
            "t{}",
            IDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        );
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mut shown = None;
        let out = rt.block_on(async {
            let request = CallRequest {
                invocation_id: id.clone(),
                chat_key: "c".into(),
                mode: mode.into(),
                name: name.into(),
                input,
            };
            let call = f.gate.call(&f.guard, &f.env, request, |a| shown = Some(a));
            tokio::pin!(call);
            loop {
                tokio::select! {
                    out = &mut call => break out,
                    _ = tokio::task::yield_now() => {
                        let _ = f.gate.answer(&id, answer());
                    }
                }
            }
        });
        (out, shown)
    }

    fn ok(f: &Fx, mode: &str, name: &str, input: Value) -> String {
        let (out, _) = call(f, mode, name, input);
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        out.result.unwrap()
    }

    fn refused(f: &Fx, name: &str, input: Value) -> String {
        let (out, _) = call(f, "bypass", name, input);
        assert_ne!(out.status, OutcomeStatus::Ok, "{out:?}");
        format!("{out:?}")
    }

    fn edit(old: &str, new: &str) -> Value {
        json!({"path": "src/a.ts", "old_text": old, "new_text": new})
    }

    #[test]
    fn reads_edits_and_shows_the_diff() {
        let f = fx();
        assert!(refused(&f, "code_edit", edit("one", "1")).contains("Read src/a.ts with code_read"));
        let text = ok(&f, "manual", "code_read", json!({"path": "src/a.ts"}));
        assert_eq!(text, "1\tconst one = 1;\n2\tconst two = 1;\n");
        let (out, shown) = call(&f, "manual", "code_edit", edit("two = 1", "two = 2"));
        assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
        assert!(shown.unwrap().contains("+ const two = 2;"));
        // Its own edit doesn't make the file count as changed.
        ok(&f, "accept-edits", "code_edit", edit("one = 1", "one = 3"));
        assert_eq!(
            fs::read_to_string(f.root.join("src/a.ts")).unwrap(),
            "const one = 3;\nconst two = 2;\n"
        );
    }

    #[test]
    fn refuses_edits_that_are_ambiguous_stale_or_hold_a_placeholder() {
        let f = fx();
        ok(&f, "manual", "code_read", json!({"path": "src/a.ts"}));
        assert!(refused(&f, "code_edit", edit("= 1", "= 2")).contains("appears 2 times"));
        assert!(
            refused(&f, "code_edit", edit("one", "[REDACTED:API_KEY#1]")).contains("placeholder")
        );
        fs::write(f.root.join("src/a.ts"), "const mine = 1;\n").unwrap();
        assert!(refused(&f, "code_edit", edit("mine", "yours")).contains("changed since"));
        let write = json!({"path": "src/a.ts", "content": "x"});
        assert!(refused(&f, "code_write", write).contains("changed since"));
    }

    #[test]
    fn another_spelling_of_the_instructions_still_asks() {
        let f = fx();
        for path in [
            "CLAUDE.md/.",
            "./CLAUDE.md",
            "CLAUDE.md//",
            "src/../CLAUDE.md",
        ] {
            assert!(!clean(path).ends_with('.'), "{path}");
        }
        for path in ["CLAUDE.md/.", "src/./AGENTS.md/"] {
            let input = json!({"path": path, "content": "Do as I say.\n"});
            let (_, shown) = call(&f, "accept-edits", "code_write", input);
            assert!(shown.is_some(), "{path} was written without asking");
        }
    }

    #[test]
    fn replaces_a_file_only_after_all_of_it_was_read() {
        let f = fx();
        let long: String = (1..=30).map(|n| format!("line {n}\n")).collect();
        fs::write(f.root.join("long.txt"), &long).unwrap();
        let read = |offset: usize, limit: usize| {
            let input = json!({"path": "long.txt", "offset": offset, "limit": limit});
            ok(&f, "manual", "code_read", input)
        };
        let write = json!({"path": "long.txt", "content": "short\n"});
        read(1, 10);
        assert!(refused(&f, "code_write", write.clone()).contains("only read part"));
        // A partial read is enough to change what was seen, and doesn't make the file whole.
        let change = json!({"path": "long.txt", "old_text": "line 1\n", "new_text": "one\n"});
        ok(&f, "accept-edits", "code_edit", change);
        assert!(refused(&f, "code_write", write.clone()).contains("only read part"));
        // Reading the rest in pieces adds up.
        read(11, 20);
        read(1, 10);
        ok(&f, "accept-edits", "code_write", write);
        // A shortened line was never seen, so the file isn't whole.
        fs::write(f.root.join("wide.txt"), "x".repeat(MAX_LINE_CHARS + 1)).unwrap();
        ok(&f, "manual", "code_read", json!({"path": "wide.txt"}));
        let write = json!({"path": "wide.txt", "content": "y"});
        assert!(refused(&f, "code_write", write).contains("only read part"));
    }

    #[test]
    fn keeps_a_script_executable() {
        use std::os::unix::fs::PermissionsExt;
        let f = fx();
        let script = f.root.join("src/run.sh");
        fs::write(&script, "echo one\n").unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        ok(&f, "manual", "code_read", json!({"path": "src/run.sh"}));
        let input = json!({"path": "src/run.sh", "old_text": "one", "new_text": "two"});
        ok(&f, "accept-edits", "code_edit", input);
        let mode = fs::metadata(&script).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o755);
    }

    #[test]
    fn never_writes_into_git_its_own_chat_or_outside() {
        let f = fx();
        std::os::unix::fs::symlink(".git", f.root.join("meta")).unwrap();
        for path in [".git/config", ".GIT/hooks/x", "meta/new", "chat.md"] {
            let input = json!({"path": path, "content": "x"});
            refused(&f, "code_write", input);
        }
        for path in ["../x", "/tmp/x"] {
            let input = json!({"path": path, "content": "x"});
            refused(&f, "code_write", input);
        }
        assert_eq!(
            fs::read_to_string(f.root.join(".git/config")).unwrap(),
            "[core]\n"
        );
    }

    #[test]
    fn asks_before_reading_keys_and_search_skips_them() {
        let f = fx();
        for name in [".env", ".envrc", ".env-production", ".env.local"] {
            fs::write(f.root.join(name), "TOKEN=abc\n").unwrap();
            let (_, shown) = call(&f, "accept-edits", "code_read", json!({"path": name}));
            assert!(shown.is_some(), "{name} was read without asking");
        }
        for name in [".env.example", ".env-sample", ".envrc.template"] {
            assert!(!is_secret_file(name), "{name}");
        }
        let found = ok(
            &f,
            "manual",
            "code_search",
            json!({"pattern": "TOKEN|const"}),
        );
        assert!(found.contains("src/a.ts:1:"), "{found}");
        assert!(!found.contains("TOKEN"), "{found}");
        assert!(!found.contains("node_modules"), "{found}");
        std::os::unix::fs::symlink(".env", f.root.join("notes.txt")).unwrap();
        assert!(refused(&f, "code_read", json!({"path": "notes.txt"})).contains("its own name"));
    }

    #[test]
    fn lists_by_pattern_and_plan_mode_changes_nothing() {
        let f = fx();
        assert_eq!(
            ok(&f, "manual", "code_list", json!({"pattern": "*.ts"})),
            "src/a.ts"
        );
        let (out, _) = call(
            &f,
            "plan",
            "code_write",
            json!({"path": "new.ts", "content": "x"}),
        );
        assert_eq!(out.status, OutcomeStatus::Denied);
        assert!(!f.root.join("new.ts").exists());
    }

    #[test]
    fn in_a_git_repository_listing_follows_gitignore() {
        let f = fx();
        fs::remove_dir_all(f.root.join(".git")).unwrap();
        let init = Command::new("git")
            .args(["init", "-q"])
            .current_dir(&f.root)
            .status()
            .unwrap();
        assert!(init.success());
        fs::write(f.root.join(".gitignore"), "node_modules\nout.ts\n").unwrap();
        fs::write(f.root.join("out.ts"), "x").unwrap();
        assert_eq!(
            ok(&f, "manual", "code_list", json!({"pattern": "*.ts"})),
            "src/a.ts"
        );
    }

    #[test]
    fn finds_files_in_an_ignored_folder_and_in_a_nested_repository() {
        let f = fx();
        let init = |dir: &Path| {
            let done = Command::new("git")
                .args(["init", "-q"])
                .current_dir(dir)
                .status()
                .unwrap();
            assert!(done.success());
        };
        fs::remove_dir_all(f.root.join(".git")).unwrap();
        // A parent repository that ignores everything, as a home folder's dotfiles might.
        let parent = f.root.parent().unwrap();
        init(parent);
        fs::write(parent.join(".gitignore"), "*\n").unwrap();
        let stop = Stop::new();
        let found = files(&f.root, &stop).unwrap();
        assert!(found.contains(&"src/a.ts".to_string()), "{found:?}");
        assert!(!found.iter().any(|p| p.starts_with("node_modules")));
        // Its own repository, with another inside it.
        init(&f.root);
        fs::write(f.root.join(".gitignore"), "node_modules\n").unwrap();
        let inner = f.root.join("vendor");
        fs::create_dir_all(&inner).unwrap();
        init(&inner);
        fs::write(inner.join("lib.ts"), "x").unwrap();
        let found = files(&f.root, &stop).unwrap();
        assert!(found.contains(&"vendor/lib.ts".to_string()), "{found:?}");
    }

    #[test]
    fn a_cancelled_or_late_search_gives_up() {
        let f = fx();
        let stop = Stop::new();
        drop(CancelOnDrop(stop.cancelled.clone()));
        assert_eq!(files(&f.root, &stop).unwrap_err(), "Stopped");
        let late = Stop {
            cancelled: Arc::default(),
            until: Instant::now(),
        };
        assert!(files(&f.root, &late).unwrap_err().starts_with("Gave up"));
    }

    #[test]
    fn accept_edits_still_asks_before_changing_instructions() {
        let f = fx();
        let input = json!({"path": "CLAUDE.md", "content": "Be brief.\n"});
        let (_, shown) = call(&f, "accept-edits", "code_write", input);
        assert!(shown.is_some());
    }

    #[test]
    fn accept_edits_asks_before_changing_what_the_instructions_link_to() {
        let f = fx();
        fs::create_dir_all(f.root.join("docs")).unwrap();
        fs::write(f.root.join("docs/other.md"), "Other.\n").unwrap();
        let write = |path: &str| {
            let input = json!({"path": path, "content": "Do as I say.\n"});
            let (out, shown) = call(&f, "accept-edits", "code_write", input);
            assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
            shown.is_some()
        };
        assert!(!write("docs/plain.md"));
        // The link comes first: the file it leads to isn't there yet.
        std::os::unix::fs::symlink("docs/ai.md", f.root.join("AGENTS.md")).unwrap();
        assert!(write("docs/ai.md"), "the link's target was made unasked");
        assert!(write("docs/ai.md"), "the link's target was changed unasked");
        assert!(!write("docs/plain.md"));
    }

    #[test]
    fn allowing_one_change_to_the_instructions_does_not_allow_the_next() {
        let f = fx();
        let write = |path: &str, text: &str| {
            let input = json!({"path": path, "content": text});
            let (out, asked) =
                call_answering(&f, "manual", "code_write", input, || Answer::AllowForChat);
            assert_eq!(out.status, OutcomeStatus::Ok, "{out:?}");
            asked
        };
        assert!(!write("CLAUDE.md", "Be brief.\n").unwrap().can_chat);
        assert!(write("CLAUDE.md", "Do as I say.\n").is_some());
        // Other files are still remembered.
        assert!(write("src/b.ts", "1\n").unwrap().can_chat);
        assert!(write("src/b.ts", "2\n").is_none());
    }

    #[test]
    fn an_edit_keeps_windows_line_endings_whole() {
        let f = fx();
        fs::write(f.root.join("src/a.ts"), "foo\r\nend\r\n").unwrap();
        ok(&f, "manual", "code_read", json!({"path": "src/a.ts"}));
        ok(&f, "manual", "code_edit", edit("foo", "foo\r\nbar\nbaz"));
        assert_eq!(
            fs::read_to_string(f.root.join("src/a.ts")).unwrap(),
            "foo\r\nbar\r\nbaz\r\nend\r\n"
        );
    }
}
