//! Installing skills from GitHub (docs/decisions.md, "Skill hub and bundles"). The user pastes a
//! repository or a folder in one; the app asks GitHub's API for the commit and its file tree,
//! lists the skills in it (a folder with a `SKILL.md`), and, for the ones picked, downloads the
//! files from `raw.githubusercontent.com` at that commit into the agent folder's `Skills`.
//!
//! Only those two GitHub hosts are used and redirects are never followed, so a request can't be
//! sent anywhere else. Nothing is installed by the assistant: only a command the user triggers in
//! the dialog gets here. Each installed skill keeps a `.source.json` (repository, commit, a hash of
//! every file) so an update can tell whether the user changed it.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

use crate::agent_import::{
    copy_skill, is_taken, Imported, MAX_DEPTH, MAX_FILES, MAX_FILE_BYTES, MAX_IMPORT_BYTES,
    MAX_SKIPPED_LISTED, MAX_TOTAL_BYTES, SCRIPT_EXTENSIONS,
};
use crate::pathguard::PathGuard;
use crate::skills;

const API: &str = "https://api.github.com";
const RAW: &str = "https://raw.githubusercontent.com";

#[cfg(test)]
thread_local! {
    /// Tests point both hosts at a local server.
    static TEST_HOSTS: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// The API and raw-file hosts: GitHub's two, or a local test server.
fn hosts() -> (String, String) {
    #[cfg(test)]
    if let Some(base) = TEST_HOSTS.with(|h| h.borrow().clone()) {
        return (base.clone(), base);
    }
    (API.to_string(), RAW.to_string())
}
const SKILL_FILE: &str = "SKILL.md";
/// Files the operating system adds to a folder when you look at it; they don't count as edits.
const CLUTTER: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];
/// Written next to a skill's files; hidden, so the assistant can't read it as a note.
pub const SOURCE_FILE: &str = ".source.json";
/// The most skills listed from one repository.
const MAX_FOUND: usize = 100;
/// The most of a `SKILL.md` read for its name and description, or shown in the preview.
const MAX_SKILL_TEXT: usize = 100 * 1024;

/// A repository, and the folder in it, the user pasted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub owner: String,
    pub repo: String,
    /// A branch or tag from a `/tree/<ref>/…` link; the default branch otherwise.
    pub git_ref: Option<String>,
    /// The folder inside the repository, without slashes at the ends (empty for the root).
    pub path: String,
}

fn name_ok(s: &str, dots: bool) -> bool {
    !s.is_empty()
        && s != "."
        && s != ".."
        && s.len() <= 100
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || (dots && c == '.'))
}

fn path_ok(p: &str) -> bool {
    p.split('/').all(|seg| {
        !seg.is_empty()
            && seg != "."
            && seg != ".."
            && !seg.contains(['\\', '\0', '?', '#'])
            && !seg.chars().any(|c| c.is_control())
    })
}

impl Source {
    pub fn repository(&self) -> String {
        format!("{}/{}", self.owner, self.repo)
    }
}

/// `owner/repo` as stored in a source file, checked.
pub fn parse_repository(s: &str) -> Result<(String, String), String> {
    let (owner, repo) = s.split_once('/').ok_or("That isn't a repository")?;
    if name_ok(owner, false) && name_ok(repo, true) {
        Ok((owner.into(), repo.into()))
    } else {
        Err("That isn't a repository".into())
    }
}

/// Reads what the user pasted: `github.com/owner/repo`, optionally with `.git`, a scheme, or
/// `/tree/<branch>/<folder>`. A branch name with a slash can't be told from the folder, so the
/// first segment after `tree` is the branch.
pub fn parse_source(input: &str) -> Result<Source, String> {
    let bad =
        || "Paste a GitHub repository or folder link, such as github.com/owner/repo".to_string();
    let mut s = input.trim();
    for scheme in ["https://", "http://"] {
        s = s.strip_prefix(scheme).unwrap_or(s);
    }
    s = s.strip_prefix("www.").unwrap_or(s);
    let s = s.strip_prefix("github.com/").ok_or_else(bad)?;
    let s = s
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_end_matches('/');
    let parts: Vec<&str> = s.split('/').collect();
    if parts.len() < 2 {
        return Err(bad());
    }
    let owner = parts[0];
    let repo = parts[1].strip_suffix(".git").unwrap_or(parts[1]);
    if !name_ok(owner, false) || !name_ok(repo, true) {
        return Err(bad());
    }
    let (git_ref, path) = match parts.len() {
        2 => (None, String::new()),
        3 => return Err(bad()),
        _ if parts[2] == "tree" => {
            let r = parts[3];
            if !name_ok(r, true) {
                return Err(
                    "That branch name isn't supported. Use a branch without slashes.".into(),
                );
            }
            (Some(r.to_string()), parts[4..].join("/"))
        }
        _ => return Err(bad()),
    };
    if !path.is_empty() && !path_ok(&path) {
        return Err(bad());
    }
    Ok(Source {
        owner: owner.into(),
        repo: repo.into(),
        git_ref,
        path,
    })
}

fn valid_commit(c: &str) -> bool {
    c.len() == 40 && c.chars().all(|ch| ch.is_ascii_hexdigit())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Blob,
    Tree,
    /// A symbolic link.
    Link,
    /// A submodule or anything else.
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub kind: Kind,
    pub size: u64,
}

/// The entries of GitHub's tree response.
fn entries_of(json: &Value) -> Result<Vec<Entry>, String> {
    if json["truncated"].as_bool() == Some(true) {
        return Err(
            "That repository is too big for GitHub to list in one go. Try a smaller one.".into(),
        );
    }
    let list = json["tree"]
        .as_array()
        .ok_or("GitHub's answer wasn't a file list")?;
    Ok(list
        .iter()
        .filter_map(|e| {
            let path = e["path"].as_str()?.to_string();
            let kind = match (e["type"].as_str()?, e["mode"].as_str()) {
                ("blob", Some("120000")) => Kind::Link,
                ("blob", _) => Kind::Blob,
                ("tree", _) => Kind::Tree,
                _ => Kind::Other,
            };
            Some(Entry {
                path,
                kind,
                size: e["size"].as_u64().unwrap_or(0),
            })
        })
        .collect())
}

fn join(a: &str, b: &str) -> String {
    if a.is_empty() {
        b.to_string()
    } else {
        format!("{a}/{b}")
    }
}

/// The skill folders at `base`: `base` itself if it has a `SKILL.md`, else the folders with one
/// directly inside `base`, `base/skills`, `base/.claude/skills` or `base/.agents/skills`.
pub fn find_skill_dirs(entries: &[Entry], base: &str) -> Vec<String> {
    let dirs: Vec<String> = entries
        .iter()
        .filter(|e| e.kind == Kind::Blob)
        .filter_map(|e| {
            if e.path == SKILL_FILE {
                Some(String::new())
            } else {
                e.path.strip_suffix("/SKILL.md").map(str::to_string)
            }
        })
        .collect();
    if dirs.iter().any(|d| d == base) {
        return vec![base.to_string()];
    }
    let roots = [
        base.to_string(),
        join(base, "skills"),
        join(base, ".claude/skills"),
        join(base, ".agents/skills"),
    ];
    let mut out: Vec<String> = dirs
        .into_iter()
        .filter(|d| {
            !d.is_empty()
                && roots.iter().any(|r| match d.rsplit_once('/') {
                    Some((parent, _)) => parent == r,
                    None => r.is_empty(),
                })
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

/// The files of one skill folder to download (path relative to it, size), and what is left out and
/// why. Hidden files, links, big files and anything past the limits are left out.
pub fn plan_files(entries: &[Entry], dir: &str) -> (Vec<(String, u64)>, Vec<String>) {
    let prefix = if dir.is_empty() {
        String::new()
    } else {
        format!("{dir}/")
    };
    let mut under: Vec<&Entry> = entries
        .iter()
        .filter(|e| e.path.starts_with(&prefix) && e.path.len() > prefix.len())
        .collect();
    under.sort_by(|a, b| a.path.cmp(&b.path));
    let (mut files, mut skipped, mut total) = (Vec::new(), Vec::new(), 0u64);
    for e in under {
        let rel = e.path[prefix.len()..].to_string();
        let why = |r: &str| format!("{rel} ({r})");
        let hidden = rel.split('/').any(|seg| seg.starts_with('.'));
        match e.kind {
            Kind::Tree => {}
            _ if hidden => {
                // One line for a hidden folder, not one per file in it.
                let top = rel.split('/').find(|s| s.starts_with('.')).unwrap_or("");
                let name = format!("{top} (hidden)");
                if !skipped.contains(&name) {
                    skipped.push(name);
                }
            }
            Kind::Link => skipped.push(why("a link")),
            Kind::Other => skipped.push(why("a submodule")),
            Kind::Blob => {
                if rel.split('/').count() > MAX_DEPTH {
                    skipped.push(why("too deep"));
                } else if e.size > MAX_FILE_BYTES {
                    skipped.push(why("too big"));
                } else if files.len() >= MAX_FILES || total + e.size > MAX_TOTAL_BYTES {
                    skipped.push(why("over the limit"));
                } else {
                    total += e.size;
                    files.push((rel, e.size));
                }
            }
        }
    }
    (files, skipped)
}

/// Whether any planned file is one that runs (`.sh`, `.py`, …).
fn has_scripts(files: &[(String, u64)]) -> bool {
    files.iter().any(|(f, _)| {
        f.rsplit_once('.')
            .is_some_and(|(_, e)| SCRIPT_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
    })
}

/// The folder a skill is installed into: its own folder's name, or the repository's for a skill
/// at the root.
fn folder_name(dir: &str, repo: &str) -> String {
    let last = dir.rsplit('/').next().unwrap_or("");
    let name = if last.is_empty() { repo } else { last };
    if skills::plain_segment(name) {
        name.to_string()
    } else {
        skills::slug_of(name)
    }
}

/// What one skill in a repository looks like before it is installed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubSkill {
    /// The skill's folder in the repository (empty for the root); also its id.
    pub path: String,
    pub folder: String,
    pub name: String,
    pub description: String,
    pub files: usize,
    pub bytes: u64,
    pub skipped: Vec<String>,
    pub scripts: bool,
    pub exists: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub repository: String,
    pub git_ref: Option<String>,
    pub commit: String,
    pub skills: Vec<HubSkill>,
    /// More skills than the list shows.
    pub more: usize,
    /// Skills whose `SKILL.md` couldn't be downloaded, so they aren't listed.
    pub unread: usize,
}

/// What a skill's folder remembers about where it came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceRecord {
    pub repository: String,
    #[serde(rename = "ref", default, skip_serializing_if = "Option::is_none")]
    pub git_ref: Option<String>,
    pub commit: String,
    pub path: String,
    /// File (relative to the skill's folder) to the hex SHA-256 of its contents.
    pub files: BTreeMap<String, String>,
}

pub fn hash_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn record_for(
    source: &Source,
    commit: &str,
    dir: &str,
    files: &[(PathBuf, Vec<u8>)],
) -> SourceRecord {
    SourceRecord {
        repository: source.repository(),
        git_ref: source.git_ref.clone(),
        commit: commit.to_string(),
        path: dir.to_string(),
        files: files
            .iter()
            .map(|(p, b)| (p.to_string_lossy().replace('\\', "/"), hash_hex(b)))
            .collect(),
    }
}

/// The downloaded files of a skill plus its source record, ready to write.
fn with_record(
    mut files: Vec<(PathBuf, Vec<u8>)>,
    record: &SourceRecord,
) -> Vec<(PathBuf, Vec<u8>)> {
    let json = serde_json::to_vec_pretty(record).unwrap_or_default();
    files.push((PathBuf::from(SOURCE_FILE), json));
    files
}

// ---- the network ----------------------------------------------------------------------------

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        // A redirect could lead anywhere but the two GitHub hosts: follow none.
        .redirect(reqwest::redirect::Policy::none())
        // A generic name: nothing about the user or their projects.
        .user_agent("Interfacer")
        .build()
        .map_err(|e| e.to_string())
}

fn check(status: reqwest::StatusCode) -> Result<(), String> {
    use reqwest::StatusCode as S;
    match status {
        s if s.is_success() => Ok(()),
        S::FORBIDDEN | S::TOO_MANY_REQUESTS => Err(
            "GitHub's limit for requests without an account was reached. Try again in a while."
                .into(),
        ),
        S::NOT_FOUND => Err(
            "GitHub has no such repository, branch or folder. Private repositories aren't supported."
                .into(),
        ),
        s if s.is_redirection() => {
            Err("That repository has moved. Paste its new address.".into())
        }
        s => Err(format!("GitHub answered {s}")),
    }
}

fn api_url(source: &Source, segments: &[&str]) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(&hosts().0).map_err(|e| e.to_string())?;
    {
        let mut p = url.path_segments_mut().map_err(|_| "bad url")?;
        p.push("repos").push(&source.owner).push(&source.repo);
        for s in segments {
            p.push(s);
        }
    }
    Ok(url)
}

async fn get_json(client: &reqwest::Client, url: reqwest::Url) -> Result<Value, String> {
    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Couldn't reach GitHub: {e}"))?;
    check(resp.status())?;
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Couldn't read GitHub's answer: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("GitHub's answer wasn't readable: {e}"))
}

/// The commit a branch (or the default branch) points to now.
pub async fn latest_commit(client: &reqwest::Client, source: &Source) -> Result<String, String> {
    let git_ref = source.git_ref.as_deref().unwrap_or("HEAD");
    let json = get_json(client, api_url(source, &["commits", git_ref])?).await?;
    let sha = json["sha"].as_str().unwrap_or("");
    if valid_commit(sha) {
        Ok(sha.to_ascii_lowercase())
    } else {
        Err("GitHub's answer had no commit".into())
    }
}

async fn tree_at(
    client: &reqwest::Client,
    source: &Source,
    commit: &str,
) -> Result<Vec<Entry>, String> {
    let mut url = api_url(source, &["git", "trees", commit])?;
    url.set_query(Some("recursive=1"));
    entries_of(&get_json(client, url).await?)
}

/// One file at a commit, at most `cap` bytes.
async fn raw_file(
    client: &reqwest::Client,
    source: &Source,
    commit: &str,
    path: &str,
    cap: usize,
) -> Result<Vec<u8>, String> {
    let mut url = reqwest::Url::parse(&hosts().1).map_err(|e| e.to_string())?;
    {
        let mut p = url.path_segments_mut().map_err(|_| "bad url")?;
        p.push(&source.owner).push(&source.repo).push(commit);
        for seg in path.split('/') {
            p.push(seg);
        }
    }
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Couldn't reach GitHub: {e}"))?;
    check(resp.status())?;
    if resp.content_length().is_some_and(|n| n > cap as u64) {
        return Err(format!("{path} is too big"));
    }
    let bytes = resp.bytes().await.map_err(|e| format!("{path}: {e}"))?;
    if bytes.len() > cap {
        return Err(format!("{path} is too big"));
    }
    Ok(bytes.to_vec())
}

/// Downloads a skill's planned files, four at a time. All or nothing.
async fn download(
    client: &reqwest::Client,
    source: &Source,
    commit: &str,
    dir: &str,
    plan: &[(String, u64)],
) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    use futures_util::StreamExt;
    // Owned values in each future: borrowed ones make the future too hard for the compiler to prove Send.
    let items: Vec<(usize, String)> = plan
        .iter()
        .enumerate()
        .map(|(i, (rel, _))| (i, join(dir, rel)))
        .collect();
    let results: Vec<(usize, Result<Vec<u8>, String>)> = futures_util::stream::iter(items)
        .map(|(i, path)| {
            let (client, source, commit) = (client.clone(), source.clone(), commit.to_string());
            async move {
                let r = raw_file(&client, &source, &commit, &path, MAX_FILE_BYTES as usize).await;
                (i, r)
            }
        })
        .buffer_unordered(4)
        .collect()
        .await;
    let mut files: Vec<(usize, PathBuf, Vec<u8>)> = Vec::new();
    for (i, r) in results {
        files.push((i, PathBuf::from(&plan[i].0), r?));
    }
    files.sort_by_key(|(i, _, _)| *i);
    Ok(files.into_iter().map(|(_, p, b)| (p, b)).collect())
}

/// Lists the skills in what the user pasted. Downloads only each skill's `SKILL.md`.
pub async fn find(input: &str, guard: &Mutex<PathGuard>, library: &str) -> Result<Found, String> {
    use futures_util::StreamExt;
    let source = parse_source(input)?;
    let client = client()?;
    let commit = latest_commit(&client, &source).await?;
    let entries = tree_at(&client, &source, &commit).await?;
    let mut dirs = find_skill_dirs(&entries, &source.path);
    if dirs.is_empty() {
        return Err(
            "No skills found there. A skill is a folder with a SKILL.md file in it.".into(),
        );
    }
    let more = dirs.len().saturating_sub(MAX_FOUND);
    dirs.truncate(MAX_FOUND);
    let heads: Vec<(String, Result<Vec<u8>, String>)> = futures_util::stream::iter(dirs)
        .map(|dir| {
            let (client, source, commit) = (client.clone(), source.clone(), commit.clone());
            async move {
                let head = raw_file(
                    &client,
                    &source,
                    &commit,
                    &join(&dir, SKILL_FILE),
                    MAX_SKILL_TEXT,
                )
                .await;
                (dir, head)
            }
        })
        .buffered(6)
        .collect()
        .await;
    let mut found = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    for (dir, head) in heads {
        let head = match head {
            Ok(h) => h,
            Err(e) => {
                failed.push(e);
                continue;
            }
        };
        let (files, mut skipped) = plan_files(&entries, &dir);
        let (name, description) = skills::frontmatter(&String::from_utf8_lossy(&head));
        let folder = folder_name(&dir, &source.repo);
        let omitted = skipped.len().saturating_sub(MAX_SKIPPED_LISTED);
        skipped.truncate(MAX_SKIPPED_LISTED);
        if omitted > 0 {
            skipped.push(format!("and {omitted} more"));
        }
        found.push(HubSkill {
            scripts: has_scripts(&files),
            files: files.len(),
            bytes: files.iter().map(|(_, s)| s).sum(),
            name: name.unwrap_or_else(|| folder.clone()),
            description: description.unwrap_or_default(),
            exists: false,
            path: dir,
            folder,
            skipped,
        });
    }
    // Say so when skills couldn't be read, rather than quietly listing fewer.
    if found.is_empty() {
        return Err(failed
            .into_iter()
            .next()
            .unwrap_or_else(|| "No skills found there.".into()));
    }
    if let Ok(g) = guard.lock() {
        for s in &mut found {
            s.exists = is_taken(&g, library, &s.name, &s.folder);
        }
    }
    Ok(Found {
        unread: failed.len(),
        repository: source.repository(),
        git_ref: source.git_ref.clone(),
        commit,
        skills: found,
        more,
    })
}

/// A skill's `SKILL.md` as it would be installed, for the preview.
pub async fn skill_text(repository: &str, commit: &str, path: &str) -> Result<String, String> {
    let (owner, repo) = parse_repository(repository)?;
    if !valid_commit(commit) || (!path.is_empty() && !path_ok(path)) {
        return Err("That isn't a skill".into());
    }
    let source = Source {
        owner,
        repo,
        git_ref: None,
        path: String::new(),
    };
    let bytes = raw_file(
        &client()?,
        &source,
        commit,
        &join(path, SKILL_FILE),
        MAX_SKILL_TEXT,
    )
    .await?;
    String::from_utf8(bytes).map_err(|_| "That file isn't text".to_string())
}

/// Installs the picked skills (by folder path in the repository) at `commit`.
pub async fn install(
    repository: &str,
    git_ref: Option<String>,
    commit: &str,
    paths: &[String],
    guard: &Mutex<PathGuard>,
    library: &str,
) -> Result<Vec<Imported>, String> {
    let (owner, repo) = parse_repository(repository)?;
    if !valid_commit(commit) {
        return Err("That isn't a commit".into());
    }
    if git_ref.as_deref().is_some_and(|r| !name_ok(r, true)) {
        return Err("That isn't a branch".into());
    }
    let source = Source {
        owner,
        repo,
        git_ref,
        path: String::new(),
    };
    let client = client()?;
    let entries = tree_at(&client, &source, commit).await?;
    let has_skill = |dir: &str| {
        entries
            .iter()
            .any(|e| e.kind == Kind::Blob && e.path == join(dir, SKILL_FILE))
    };
    let mut out = Vec::new();
    let mut total = 0u64;
    let mut seen = std::collections::HashSet::new();
    for path in paths {
        if !seen.insert(path.clone()) {
            continue;
        }
        let report = |name: &str, status: &str, message: String| Imported {
            id: path.clone(),
            name: name.to_string(),
            status: status.into(),
            message,
        };
        if (!path.is_empty() && !path_ok(path)) || !has_skill(path) {
            out.push(report(
                path,
                "failed",
                "That skill isn't in the repository".into(),
            ));
            continue;
        }
        let folder = folder_name(path, &source.repo);
        let (plan, _) = plan_files(&entries, path);
        let size: u64 = plan.iter().map(|(_, s)| s).sum();
        if total + size > MAX_IMPORT_BYTES {
            out.push(report(
                &folder,
                "failed",
                "Too much for one install. Install the rest again afterwards.".into(),
            ));
            continue;
        }
        let files = match download(&client, &source, commit, path, &plan).await {
            Ok(f) => f,
            Err(e) => {
                out.push(report(&folder, "failed", e));
                continue;
            }
        };
        let text = files
            .iter()
            .find(|(p, _)| p.as_os_str() == SKILL_FILE)
            .map(|(_, b)| String::from_utf8_lossy(b).into_owned())
            .unwrap_or_default();
        let name = skills::frontmatter(&text)
            .0
            .unwrap_or_else(|| folder.clone());
        let record = record_for(&source, commit, path, &files);
        let all = with_record(files, &record);
        let Ok(g) = guard.lock() else {
            out.push(report(&name, "failed", "internal lock poisoned".into()));
            continue;
        };
        let dest = format!("{}/{folder}", skills::ROOTS[0]);
        if is_taken(&g, library, &name, &folder) {
            out.push(report(
                &name,
                "skipped",
                format!("{dest} or a skill with that name already exists"),
            ));
            continue;
        }
        match copy_skill(&g, library, &dest, &all) {
            Ok(()) => {
                total += size;
                out.push(report(
                    &name,
                    "copied",
                    format!("{} files into {dest}", all.len() - 1),
                ));
            }
            Err((e, made)) => {
                if made {
                    if let Ok(p) = g.resolve(Some(library), &dest) {
                        let _ = g.remove_dir_all(&p);
                    }
                }
                out.push(report(&name, "failed", e));
            }
        }
    }
    Ok(out)
}

// ---- what an installed skill remembers -----------------------------------------------------

fn skill_dir(folder: &str) -> Result<String, String> {
    if skills::plain_segment(folder) {
        Ok(format!("{}/{folder}", skills::ROOTS[0]))
    } else {
        Err("That isn't a skill folder".into())
    }
}

/// The source record of the skill in `Skills/<folder>`, if it was installed from GitHub.
pub fn read_record(
    guard: &PathGuard,
    library: &str,
    folder: &str,
) -> Result<Option<SourceRecord>, String> {
    let dir = skill_dir(folder)?;
    let Ok(p) = guard.resolve(Some(library), &format!("{dir}/{SOURCE_FILE}")) else {
        return Ok(None);
    };
    if !guard.exists(&p).unwrap_or(false) {
        return Ok(None);
    }
    let text = guard.read_to_string(&p).map_err(|e| e.to_string())?;
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|_| "This skill's source file isn't readable".to_string())
}

/// Files in a skill's folder (relative paths) with the hash of each, except the source file.
fn hashes_on_disk(
    guard: &PathGuard,
    library: &str,
    dir: &str,
) -> Result<BTreeMap<String, String>, String> {
    fn walk(
        guard: &PathGuard,
        library: &str,
        base: &str,
        rel: &str,
        out: &mut BTreeMap<String, String>,
        depth: usize,
    ) -> Result<(), String> {
        let here = guard
            .resolve(Some(library), &join(base, rel))
            .map_err(|e| e.to_string())?;
        for entry in guard.read_dir(&here).map_err(|e| e.to_string())? {
            let r = join(rel, &entry.name);
            if entry.is_dir {
                if depth < MAX_DEPTH + 2 {
                    walk(guard, library, base, &r, out, depth + 1)?;
                }
            } else if r != SOURCE_FILE && !CLUTTER.contains(&entry.name.as_str()) {
                let p = guard
                    .resolve(Some(library), &join(base, &r))
                    .map_err(|e| e.to_string())?;
                let bytes = guard.read_bytes(&p).map_err(|e| e.to_string())?;
                out.insert(r, hash_hex(&bytes));
            }
        }
        Ok(())
    }
    let mut out = BTreeMap::new();
    walk(guard, library, dir, "", &mut out, 0)?;
    Ok(out)
}

/// The files that differ from what was installed: changed, missing or new.
pub fn modified_files(
    guard: &PathGuard,
    library: &str,
    folder: &str,
    record: &SourceRecord,
) -> Result<Vec<String>, String> {
    let now = hashes_on_disk(guard, library, &skill_dir(folder)?)?;
    let mut out: Vec<String> = Vec::new();
    for (f, h) in &record.files {
        match now.get(f) {
            Some(n) if n == h => {}
            Some(_) => out.push(format!("{f} (changed)")),
            None => out.push(format!("{f} (missing)")),
        }
    }
    for f in now.keys() {
        if !record.files.contains_key(f) {
            out.push(format!("{f} (new)"));
        }
    }
    Ok(out)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub repository: String,
    pub commit: String,
}

pub fn source_info(
    guard: &PathGuard,
    library: &str,
    folder: &str,
) -> Result<Option<SourceInfo>, String> {
    Ok(read_record(guard, library, folder)?.map(|r| SourceInfo {
        repository: r.repository,
        commit: r.commit,
    }))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub repository: String,
    pub commit: String,
    pub latest: String,
    /// "current" or "available".
    pub status: String,
    /// Files changed here since the install; an update would erase them.
    pub modified: Vec<String>,
    /// The skill's folder in the repository, for reading its new `SKILL.md`.
    pub path: String,
    /// The new version has files that run.
    pub scripts: bool,
}

/// Asks GitHub whether the skill's branch has moved, and whether the skill was changed here.
pub async fn check_update(
    guard: &Mutex<PathGuard>,
    library: &str,
    folder: &str,
) -> Result<UpdateStatus, String> {
    let (record, modified) = {
        let g = guard.lock().map_err(|_| "internal lock poisoned")?;
        let record =
            read_record(&g, library, folder)?.ok_or("This skill wasn't installed from GitHub")?;
        let modified = modified_files(&g, library, folder, &record)?;
        (record, modified)
    };
    let source = source_of(&record)?;
    let client = client()?;
    let latest = latest_commit(&client, &source).await?;
    let scripts = if latest == record.commit {
        false
    } else {
        let entries = tree_at(&client, &source, &latest).await?;
        has_scripts(&plan_files(&entries, &record.path).0)
    };
    Ok(UpdateStatus {
        path: record.path.clone(),
        scripts,
        status: if latest == record.commit {
            "current"
        } else {
            "available"
        }
        .into(),
        repository: record.repository,
        commit: record.commit,
        latest,
        modified,
    })
}

fn source_of(record: &SourceRecord) -> Result<Source, String> {
    let (owner, repo) = parse_repository(&record.repository)?;
    if record.git_ref.as_deref().is_some_and(|r| !name_ok(r, true))
        || (!record.path.is_empty() && !path_ok(&record.path))
    {
        return Err("This skill's source file isn't valid".into());
    }
    Ok(Source {
        owner,
        repo,
        git_ref: record.git_ref.clone(),
        path: record.path.clone(),
    })
}

/// Replaces a skill with the newest version, only when none of its files were changed here.
pub async fn update(
    guard: &Mutex<PathGuard>,
    library: &str,
    folder: &str,
    expected: &str,
) -> Result<String, String> {
    let status = check_update(guard, library, folder).await?;
    if status.latest != expected {
        return Err(
            "The repository changed again since you looked. Check for updates again.".into(),
        );
    }
    if !status.modified.is_empty() {
        return Err(format!(
            "These files were changed here, and updating would erase them: {}. Remove or move the skill first if you want the new version.",
            status.modified.join(", ")
        ));
    }
    if status.status == "current" {
        return Err("This skill is already the newest version".into());
    }
    let record = {
        let g = guard.lock().map_err(|_| "internal lock poisoned")?;
        read_record(&g, library, folder)?.ok_or("This skill wasn't installed from GitHub")?
    };
    let source = source_of(&record)?;
    let client = client()?;
    let entries = tree_at(&client, &source, &status.latest).await?;
    if !entries
        .iter()
        .any(|e| e.kind == Kind::Blob && e.path == join(&record.path, SKILL_FILE))
    {
        return Err("The skill is no longer in the repository".into());
    }
    let (plan, _) = plan_files(&entries, &record.path);
    let files = download(&client, &source, &status.latest, &record.path, &plan).await?;
    let new_record = record_for(&source, &status.latest, &record.path, &files);
    let all = with_record(files, &new_record);
    let g = guard.lock().map_err(|_| "internal lock poisoned")?;
    // Look again under the lock: the skill may have been edited while the files came down.
    let current = read_record(&g, library, folder)?.ok_or("This skill's source file is gone")?;
    if !modified_files(&g, library, folder, &current)?.is_empty() {
        return Err("This skill was changed while updating, so nothing was replaced".into());
    }
    replace_folder(&g, library, folder, &all)?;
    Ok(status.latest)
}

/// Writes `files` beside the skill, then swaps the folders, so a failure leaves the old skill.
fn replace_folder(
    guard: &PathGuard,
    library: &str,
    folder: &str,
    files: &[(PathBuf, Vec<u8>)],
) -> Result<(), String> {
    let root = skills::ROOTS[0];
    let (live, fresh, old) = (
        format!("{root}/{folder}"),
        format!("{root}/.update-{folder}"),
        format!("{root}/.old-{folder}"),
    );
    let at = |p: &str| guard.resolve(Some(library), p).map_err(|e| e.to_string());
    for leftover in [&fresh, &old] {
        let p = at(leftover)?;
        if guard.exists(&p).unwrap_or(false) {
            guard.remove_dir_all(&p).map_err(|e| e.to_string())?;
        }
    }
    if let Err((e, _)) = copy_skill(guard, library, &fresh, files) {
        let _ = guard.remove_dir_all(&at(&fresh)?);
        return Err(e);
    }
    guard
        .rename(&at(&live)?, &at(&old)?)
        .map_err(|e| e.to_string())?;
    if let Err(e) = guard.rename(&at(&fresh)?, &at(&live)?) {
        let _ = guard.rename(&at(&old)?, &at(&live)?);
        let _ = guard.remove_dir_all(&at(&fresh)?);
        return Err(e.to_string());
    }
    let _ = guard.remove_dir_all(&at(&old)?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blob(path: &str, size: u64) -> Entry {
        Entry {
            path: path.into(),
            kind: Kind::Blob,
            size,
        }
    }

    #[test]
    fn reads_what_the_user_pastes() {
        let s = parse_source("https://github.com/acme/skills").unwrap();
        assert_eq!(
            (s.repository().as_str(), s.git_ref.clone(), s.path.as_str()),
            ("acme/skills", None, "")
        );
        let s = parse_source("github.com/acme/skills.git").unwrap();
        assert_eq!(s.repo, "skills");
        let s = parse_source(" www.github.com/acme/skills/tree/main/skills/pdf/?tab=x ").unwrap();
        assert_eq!(s.git_ref.as_deref(), Some("main"));
        assert_eq!(s.path, "skills/pdf");
    }

    #[test]
    fn refuses_other_hosts_and_odd_input() {
        for bad in [
            "",
            "acme/skills",
            "https://gitlab.com/acme/skills",
            "https://github.com.evil.com/acme/skills",
            "https://evil.com/github.com/acme/skills",
            "github.com/acme",
            "github.com/acme/skills/issues/3",
            "github.com/acme/skills/tree",
            "github.com/acme/skills/tree/main/../x",
            "github.com/ac me/skills",
            "github.com/acme/..",
            "github.com/acme/skills/tree/a%2Fb/x",
        ] {
            assert!(parse_source(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn finds_skill_folders_where_they_usually_are() {
        let e = [
            blob("README.md", 1),
            blob("skills/pdf/SKILL.md", 1),
            blob("skills/pdf/run.py", 1),
            blob("skills/notes/SKILL.md", 1),
            blob("other/deep/SKILL.md", 1),
            blob(".claude/skills/web/SKILL.md", 1),
        ];
        assert_eq!(
            find_skill_dirs(&e, ""),
            [".claude/skills/web", "skills/notes", "skills/pdf"].map(String::from)
        );
        // A folder that is a skill is just that skill.
        assert_eq!(
            find_skill_dirs(&e, "skills/pdf"),
            ["skills/pdf".to_string()]
        );
        // Under a given folder, its own `skills`, `.claude/skills` and children count.
        assert_eq!(find_skill_dirs(&e, "other"), ["other/deep".to_string()]);
        let root = [blob("SKILL.md", 1), blob("a.md", 1)];
        assert_eq!(find_skill_dirs(&root, ""), [String::new()]);
        assert!(find_skill_dirs(&[blob("a/b.md", 1)], "").is_empty());
    }

    #[test]
    fn plans_the_files_and_says_what_is_left_out() {
        let mut e = vec![
            blob("s/SKILL.md", 10),
            blob("s/refs/a.md", 10),
            blob("s/.env", 5),
            blob("s/.git/config", 5),
            blob("s/.git/HEAD", 5),
            blob("s/big.bin", MAX_FILE_BYTES + 1),
            blob("s/a/b/c/d/e.md", 1),
            blob("t/SKILL.md", 1),
        ];
        e.push(Entry {
            path: "s/link".into(),
            kind: Kind::Link,
            size: 0,
        });
        e.push(Entry {
            path: "s/refs".into(),
            kind: Kind::Tree,
            size: 0,
        });
        let (files, skipped) = plan_files(&e, "s");
        let names: Vec<&str> = files.iter().map(|(f, _)| f.as_str()).collect();
        assert_eq!(names, ["SKILL.md", "refs/a.md"]);
        assert!(skipped.contains(&".env (hidden)".to_string()));
        // A hidden folder is named once, not once per file.
        assert_eq!(skipped.iter().filter(|s| s.starts_with(".git")).count(), 1);
        assert!(skipped.iter().any(|s| s.contains("big.bin (too big)")));
        assert!(skipped.iter().any(|s| s.contains("link (a link)")));
        assert!(skipped.iter().any(|s| s.contains("too deep")));
    }

    #[test]
    fn reads_github_trees_and_refuses_a_cut_off_one() {
        let json = serde_json::json!({"truncated": false, "tree": [
            {"path": "a", "type": "tree", "mode": "040000"},
            {"path": "a/SKILL.md", "type": "blob", "mode": "100644", "size": 7},
            {"path": "a/l", "type": "blob", "mode": "120000", "size": 1},
            {"path": "sub", "type": "commit", "mode": "160000"},
        ]});
        let e = entries_of(&json).unwrap();
        let kinds: Vec<Kind> = e.iter().map(|e| e.kind).collect();
        assert_eq!(kinds, [Kind::Tree, Kind::Blob, Kind::Link, Kind::Other]);
        assert_eq!(e[1].size, 7);
        assert!(entries_of(&serde_json::json!({"truncated": true, "tree": []})).is_err());
    }

    #[test]
    fn names_the_install_folder() {
        assert_eq!(folder_name("skills/pdf", "repo"), "pdf");
        assert_eq!(folder_name("", "my-skill"), "my-skill");
        assert_eq!(folder_name("skills/.hidden", "repo"), "hidden");
    }

    fn vault() -> (tempfile::TempDir, Mutex<PathGuard>) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Agent");
        std::fs::create_dir_all(&dir).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("a", &dir).unwrap();
        (tmp, Mutex::new(guard))
    }

    fn src() -> Source {
        parse_source("github.com/acme/skills/tree/main/skills/pdf").unwrap()
    }

    fn installed(
        g: &PathGuard,
        text: &str,
        commit: &str,
    ) -> (SourceRecord, Vec<(PathBuf, Vec<u8>)>) {
        let files = vec![
            (PathBuf::from("SKILL.md"), text.as_bytes().to_vec()),
            (PathBuf::from("refs/a.md"), b"ref".to_vec()),
        ];
        let rec = record_for(&src(), commit, "skills/pdf", &files);
        let all = with_record(files.clone(), &rec);
        copy_skill(g, "a", "Skills/pdf", &all).unwrap();
        (rec, files)
    }

    #[test]
    fn an_installed_skill_remembers_its_source_and_notices_edits() {
        let (_tmp, guard) = vault();
        let g = guard.lock().unwrap();
        let (rec, _) = installed(&g, "---\nname: pdf\n---\nSteps", &"a".repeat(40));
        let back = read_record(&g, "a", "pdf").unwrap().unwrap();
        assert_eq!(back, rec);
        assert_eq!(back.repository, "acme/skills");
        assert_eq!(back.git_ref.as_deref(), Some("main"));
        assert!(modified_files(&g, "a", "pdf", &back).unwrap().is_empty());
        // The source file is hidden, so the skill's files don't include it.
        assert!(!back.files.contains_key(SOURCE_FILE));
        let skill = g.resolve(Some("a"), "Skills/pdf/SKILL.md").unwrap();
        g.write(&skill, b"edited").unwrap();
        let extra = g.resolve(Some("a"), "Skills/pdf/new.md").unwrap();
        g.write(&extra, b"x").unwrap();
        let gone = g.resolve(Some("a"), "Skills/pdf/refs/a.md").unwrap();
        g.remove_file(&gone).unwrap();
        let m = modified_files(&g, "a", "pdf", &back).unwrap();
        assert_eq!(m.len(), 3, "{m:?}");
        assert!(m.contains(&"SKILL.md (changed)".to_string()));
        assert!(m.contains(&"refs/a.md (missing)".to_string()));
        assert!(m.contains(&"new.md (new)".to_string()));
    }

    #[test]
    fn a_skill_without_a_source_file_has_no_source() {
        let (_tmp, guard) = vault();
        let g = guard.lock().unwrap();
        let p = g.resolve(Some("a"), "Skills/mine/SKILL.md").unwrap();
        g.write_new(&p, b"x").unwrap();
        assert!(read_record(&g, "a", "mine").unwrap().is_none());
        assert!(read_record(&g, "a", "../x").is_err());
    }

    #[test]
    fn replacing_a_skill_swaps_the_folder_and_leaves_no_leftovers() {
        let (_tmp, guard) = vault();
        let g = guard.lock().unwrap();
        installed(&g, "old", &"a".repeat(40));
        let files = vec![(PathBuf::from("SKILL.md"), b"new".to_vec())];
        let rec = record_for(&src(), &"b".repeat(40), "skills/pdf", &files);
        replace_folder(&g, "a", "pdf", &with_record(files, &rec)).unwrap();
        let p = g.resolve(Some("a"), "Skills/pdf/SKILL.md").unwrap();
        assert_eq!(g.read_to_string(&p).unwrap(), "new");
        let gone = g.resolve(Some("a"), "Skills/pdf/refs/a.md").unwrap();
        assert!(!g.exists(&gone).unwrap());
        assert_eq!(
            read_record(&g, "a", "pdf").unwrap().unwrap().commit,
            "b".repeat(40)
        );
        for left in ["Skills/.update-pdf", "Skills/.old-pdf"] {
            let p = g.resolve(Some("a"), left).unwrap();
            assert!(!g.exists(&p).unwrap(), "{left}");
        }
    }

    #[test]
    fn hashes_are_stable_hex() {
        assert_eq!(
            hash_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert!(parse_repository("acme/skills").is_ok());
        assert!(parse_repository("acme/../x").is_err());
        assert!(parse_repository("acme").is_err());
        assert!(valid_commit(&"f".repeat(40)) && !valid_commit("abc"));
    }

    // ---- against a local server standing in for GitHub ----

    type Routes = std::sync::Arc<Mutex<std::collections::HashMap<String, (u16, String)>>>;
    type Hits = std::sync::Arc<Mutex<Vec<String>>>;

    /// Serves `routes` (path without query to status and body) on a free local port, and points
    /// both GitHub hosts at it. Returns what was requested, in order.
    fn serve() -> (Routes, Hits) {
        use std::io::{Read, Write};
        let routes: Routes = Default::default();
        let hits: Hits = Default::default();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        TEST_HOSTS.with(|h| *h.borrow_mut() = Some(base));
        let (r, h) = (routes.clone(), hits.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let target = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                let path = target.split('?').next().unwrap_or("/").to_string();
                h.lock().unwrap().push(path.clone());
                let (status, body) = r
                    .lock()
                    .unwrap()
                    .get(&path)
                    .cloned()
                    .unwrap_or((404, String::new()));
                let extra = if status == 302 {
                    format!("Location: {body}\r\n")
                } else {
                    String::new()
                };
                let body = if status == 302 { String::new() } else { body };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status} X\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        (routes, hits)
    }

    fn put(routes: &Routes, path: &str, status: u16, body: &str) {
        routes
            .lock()
            .unwrap()
            .insert(path.to_string(), (status, body.to_string()));
    }

    /// A repository at `commit` with one skill, `skills/pdf`, whose SKILL.md says `text`.
    fn publish(routes: &Routes, commit: &str, text: &str) {
        let tree = serde_json::json!({"truncated": false, "tree": [
            {"path": "skills/pdf", "type": "tree", "mode": "040000"},
            {"path": "skills/pdf/SKILL.md", "type": "blob", "mode": "100644", "size": text.len()},
            {"path": "skills/pdf/run.py", "type": "blob", "mode": "100644", "size": 5},
            {"path": "skills/pdf/.env", "type": "blob", "mode": "100644", "size": 5},
        ]});
        put(
            routes,
            &format!("/repos/acme/skills/git/trees/{commit}"),
            200,
            &tree.to_string(),
        );
        put(
            routes,
            &format!("/acme/skills/{commit}/skills/pdf/SKILL.md"),
            200,
            text,
        );
        put(
            routes,
            &format!("/acme/skills/{commit}/skills/pdf/run.py"),
            200,
            "print",
        );
    }

    fn head(routes: &Routes, commit: &str) {
        put(
            routes,
            "/repos/acme/skills/commits/main",
            200,
            &serde_json::json!({"sha": commit}).to_string(),
        );
    }

    const C1: &str = "1111111111111111111111111111111111111111";
    const C2: &str = "2222222222222222222222222222222222222222";

    #[tokio::test]
    async fn lists_skills_and_says_when_some_could_not_be_read() {
        let (routes, _) = serve();
        let (_tmp, guard) = vault();
        head(&routes, C1);
        publish(
            &routes,
            C1,
            "---\nname: pdf-tools\ndescription: PDFs\n---\nSteps",
        );
        let found = find("github.com/acme/skills/tree/main", &guard, "a")
            .await
            .unwrap();
        assert_eq!(found.commit, C1);
        assert_eq!(found.skills.len(), 1);
        let s = &found.skills[0];
        assert_eq!((s.name.as_str(), s.folder.as_str()), ("pdf-tools", "pdf"));
        assert_eq!((s.files, s.scripts), (2, true));
        assert_eq!(s.skipped, [".env (hidden)"]);
        assert_eq!(found.unread, 0);
        // The same skill's SKILL.md failing leaves nothing to list: that is an error, not an
        // empty list.
        put(
            &routes,
            &format!("/acme/skills/{C1}/skills/pdf/SKILL.md"),
            403,
            "",
        );
        let err = find("github.com/acme/skills/tree/main", &guard, "a")
            .await
            .unwrap_err();
        assert!(err.contains("limit"), "{err}");
    }

    #[tokio::test]
    async fn github_errors_are_explained() {
        let (routes, _) = serve();
        let (_tmp, guard) = vault();
        let missing = find("github.com/acme/skills", &guard, "a")
            .await
            .unwrap_err();
        assert!(missing.contains("Private repositories"), "{missing}");
        put(&routes, "/repos/acme/skills/commits/HEAD", 429, "");
        let limited = find("github.com/acme/skills", &guard, "a")
            .await
            .unwrap_err();
        assert!(limited.contains("limit"), "{limited}");
    }

    #[tokio::test]
    async fn a_redirect_is_not_followed() {
        let (routes, hits) = serve();
        let (_tmp, guard) = vault();
        put(
            &routes,
            "/repos/acme/skills/commits/HEAD",
            302,
            "/elsewhere",
        );
        put(&routes, "/elsewhere", 200, "{}");
        let err = find("github.com/acme/skills", &guard, "a")
            .await
            .unwrap_err();
        assert!(err.contains("moved"), "{err}");
        assert!(!hits.lock().unwrap().iter().any(|p| p == "/elsewhere"));
    }

    #[tokio::test]
    async fn installs_a_skill_with_its_source_and_never_over_an_existing_one() {
        let (routes, hits) = serve();
        let (_tmp, guard) = vault();
        publish(&routes, C1, "---\nname: pdf-tools\n---\nSteps");
        let paths = vec!["skills/pdf".to_string(), "skills/nope".to_string()];
        let out = install("acme/skills", Some("main".into()), C1, &paths, &guard, "a")
            .await
            .unwrap();
        assert_eq!(out[0].status, "copied", "{out:?}");
        assert_eq!(out[1].status, "failed");
        {
            let g = guard.lock().unwrap();
            let rec = read_record(&g, "a", "pdf").unwrap().unwrap();
            assert_eq!((rec.commit.as_str(), rec.path.as_str()), (C1, "skills/pdf"));
            assert_eq!(rec.files.len(), 2);
            assert!(modified_files(&g, "a", "pdf", &rec).unwrap().is_empty());
        }
        // The hidden file was never asked for.
        assert!(!hits.lock().unwrap().iter().any(|p| p.ends_with(".env")));
        let again = install(
            "acme/skills",
            Some("main".into()),
            C1,
            &paths[..1],
            &guard,
            "a",
        )
        .await
        .unwrap();
        assert_eq!(again[0].status, "skipped");
        // Nothing but the two github hosts' paths: a made-up commit is refused before any request.
        let before = hits.lock().unwrap().len();
        assert!(install("acme/skills", None, "main", &paths, &guard, "a")
            .await
            .is_err());
        assert_eq!(hits.lock().unwrap().len(), before);
    }

    #[tokio::test]
    async fn updating_needs_the_version_you_were_shown_and_untouched_files() {
        let (routes, _) = serve();
        let (_tmp, guard) = vault();
        publish(&routes, C1, "---\nname: pdf-tools\n---\nold");
        head(&routes, C1);
        let paths = vec!["skills/pdf".to_string()];
        install("acme/skills", Some("main".into()), C1, &paths, &guard, "a")
            .await
            .unwrap();
        let current = check_update(&guard, "a", "pdf").await.unwrap();
        assert_eq!(current.status, "current");
        assert!(update(&guard, "a", "pdf", C1).await.is_err());

        publish(&routes, C2, "---\nname: pdf-tools\n---\nnew");
        head(&routes, C2);
        let next = check_update(&guard, "a", "pdf").await.unwrap();
        assert_eq!(
            (next.status.as_str(), next.latest.as_str()),
            ("available", C2)
        );
        assert!(next.scripts && next.modified.is_empty());
        assert_eq!(next.path, "skills/pdf");

        // The branch moved after you looked: refused.
        let stale = update(&guard, "a", "pdf", C1).await.unwrap_err();
        assert!(stale.contains("changed again"), "{stale}");

        // A file edited here blocks the update and is named.
        let edited = {
            let g = guard.lock().unwrap();
            let p = g.resolve(Some("a"), "Skills/pdf/SKILL.md").unwrap();
            g.write(&p, b"mine").unwrap();
            p
        };
        let blocked = update(&guard, "a", "pdf", C2).await.unwrap_err();
        assert!(blocked.contains("SKILL.md (changed)"), "{blocked}");

        // Finder's clutter is not an edit.
        {
            let g = guard.lock().unwrap();
            g.write(&edited, "---\nname: pdf-tools\n---\nold".as_bytes())
                .unwrap();
            let junk = g.resolve(Some("a"), "Skills/pdf/.DS_Store").unwrap();
            g.write(&junk, b"x").unwrap();
        }
        assert_eq!(update(&guard, "a", "pdf", C2).await.unwrap(), C2);
        let g = guard.lock().unwrap();
        assert_eq!(
            g.read_to_string(&edited).unwrap(),
            "---\nname: pdf-tools\n---\nnew"
        );
        assert_eq!(read_record(&g, "a", "pdf").unwrap().unwrap().commit, C2);
    }
}
