//! Importing skills and memory other tools already have (docs/decisions.md, "Import from other
//! agents"): Claude Code, Codex, Cursor and Hermes keep skills as folders with a `SKILL.md` and
//! instructions or memory as Markdown files in known places under the home folder. A scan only
//! lists them. Importing a skill copies its folder into the agent folder's `Skills`, never over
//! one that exists. Memory is only read here, so the assistant can merge it through its `memory`
//! tool and you approve each change. The webview only ever names an item by an id from the scan,
//! never a path.

use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::pathguard::PathGuard;
use crate::skills;

/// Folders of skills, relative to the home folder, and the tool each belongs to.
const SKILL_SOURCES: &[(&str, &str)] = &[
    (".claude/skills", "Claude Code"),
    (".agents/skills", "The shared agents folder"),
    (".codex/skills", "Codex"),
    (".cursor/skills", "Cursor"),
    (".hermes/skills", "Hermes"),
];

/// Files of standing instructions or memory, relative to the home folder.
const MEMORY_SOURCES: &[(&str, &str)] = &[
    (".claude/CLAUDE.md", "Claude Code"),
    (".codex/AGENTS.md", "Codex"),
    (".hermes/memories/MEMORY.md", "Hermes"),
    (".hermes/memories/USER.md", "Hermes"),
];

const MAX_SKILLS: usize = 300;
pub(crate) const MAX_FILES: usize = 200;
pub(crate) const MAX_DEPTH: usize = 4;
pub(crate) const MAX_FILE_BYTES: u64 = 1024 * 1024;
pub(crate) const MAX_TOTAL_BYTES: u64 = 10 * 1024 * 1024;
/// The most one import copies in all, so a big pick can't fill the disk or run for long.
pub(crate) const MAX_IMPORT_BYTES: u64 = 50 * 1024 * 1024;
/// The most of a memory file that is read.
const MAX_MEMORY_BYTES: usize = 64 * 1024;
/// How many skipped files are named in a report.
pub(crate) const MAX_SKIPPED_LISTED: usize = 12;
const SKILL_FILE: &str = "SKILL.md";
/// File types that run when asked to: copying them doesn't, but the skill is marked.
pub(crate) const SCRIPT_EXTENSIONS: &[&str] = &[
    "sh", "bash", "zsh", "py", "js", "mjs", "ts", "rb", "pl", "ps1",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFound {
    pub id: String,
    pub tool: String,
    pub name: String,
    pub description: String,
    /// Where it is, with the home folder written as `~`.
    pub path: String,
    /// How many files would be copied.
    pub files: usize,
    /// Files that would be left out, and why (hidden, a link, too big, too many).
    pub skipped: Vec<String>,
    /// It has files that run (`.sh`, `.py`, …).
    pub scripts: bool,
    /// A skill with this name or folder is already in the agent folder.
    pub exists: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryFound {
    pub id: String,
    pub tool: String,
    pub name: String,
    pub path: String,
    pub bytes: u64,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub skills: Vec<SkillFound>,
    pub memory: Vec<MemoryFound>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    pub id: String,
    pub name: String,
    /// "copied", "skipped" or "failed".
    pub status: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryText {
    pub name: String,
    pub text: String,
    pub truncated: bool,
}

/// A skill found on disk, with what a copy would do. Reading these needs no lock.
struct Disk {
    found: SkillFound,
    dir: PathBuf,
    folder: String,
    files: Vec<PathBuf>,
}

fn tilde(home: &Path, p: &Path) -> String {
    match p.strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => p.display().to_string(),
    }
}

/// The files of a skill folder to copy (paths relative to it) and what is left out and why.
/// Hidden files, links, big files and anything past the limits are left out.
fn collect(dir: &Path) -> (Vec<PathBuf>, Vec<String>) {
    fn walk(
        base: &Path,
        dir: &Path,
        depth: usize,
        files: &mut Vec<PathBuf>,
        total: &mut u64,
        skipped: &mut Vec<String>,
    ) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let path = entry.path();
            let rel = path.strip_prefix(base).unwrap_or(&path).to_path_buf();
            let name = entry.file_name().to_string_lossy().into_owned();
            let why = |r: &str| format!("{} ({r})", rel.display());
            if name.starts_with('.') {
                skipped.push(why("hidden"));
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                skipped.push(why("a link"));
            } else if meta.is_dir() {
                if depth >= MAX_DEPTH {
                    skipped.push(why("too deep"));
                } else {
                    walk(base, &path, depth + 1, files, total, skipped);
                }
            } else if meta.is_file() {
                if meta.len() > MAX_FILE_BYTES {
                    skipped.push(why("too big"));
                } else if files.len() >= MAX_FILES || *total + meta.len() > MAX_TOTAL_BYTES {
                    skipped.push(why("over the limit"));
                } else {
                    *total += meta.len();
                    files.push(rel);
                }
            }
        }
    }
    let (mut files, mut total, mut skipped) = (Vec::new(), 0, Vec::new());
    walk(dir, dir, 1, &mut files, &mut total, &mut skipped);
    (files, skipped)
}

/// Every skill other tools keep under `home`, in the order of `SKILL_SOURCES`. One that is a link
/// to another listed skill (tools often link a shared folder) is listed once. `exists` is left
/// for `mark_existing`, which needs the path guard.
fn disk_skills(home: &Path) -> Vec<Disk> {
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut out = Vec::new();
    for (index, (rel, tool)) in SKILL_SOURCES.iter().enumerate() {
        let Ok(entries) = fs::read_dir(home.join(rel)) else {
            continue;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let folder = entry.file_name().to_string_lossy().into_owned();
            if !skills::plain_segment(&folder) {
                continue;
            }
            let dir = entry.path();
            // The skill's folder may itself be a link (the user's own home); what is inside may not.
            let Ok(real) = fs::canonicalize(&dir) else {
                continue;
            };
            let file = real.join(SKILL_FILE);
            let is_skill = fs::symlink_metadata(&file).is_ok_and(|m| m.is_file());
            if !is_skill || !seen.insert(real.clone()) {
                continue;
            }
            let head = fs::File::open(&file)
                .ok()
                .map(|f| {
                    use std::io::Read;
                    let mut buf = Vec::new();
                    let _ = f.take(16 * 1024).read_to_end(&mut buf);
                    String::from_utf8_lossy(&buf).into_owned()
                })
                .unwrap_or_default();
            let (name, description) = skills::frontmatter(&head);
            let name = name.unwrap_or_else(|| folder.clone());
            let (files, mut skipped) = collect(&real);
            let scripts = files.iter().any(|f| {
                f.extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| SCRIPT_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
            });
            let omitted = skipped.len().saturating_sub(MAX_SKIPPED_LISTED);
            skipped.truncate(MAX_SKIPPED_LISTED);
            if omitted > 0 {
                skipped.push(format!("and {omitted} more"));
            }
            out.push(Disk {
                found: SkillFound {
                    id: format!("{index}:{folder}"),
                    tool: (*tool).to_string(),
                    name,
                    description: description.unwrap_or_default(),
                    path: tilde(home, &dir),
                    files: files.len(),
                    skipped,
                    scripts,
                    exists: false,
                },
                dir: real,
                folder,
                files,
            });
            if out.len() >= MAX_SKILLS {
                return out;
            }
        }
    }
    out
}

/// Whether the agent folder already has a skill with this name, or a folder where this one would go.
pub(crate) fn is_taken(guard: &PathGuard, library: &str, name: &str, folder: &str) -> bool {
    let named = skills::list(guard, library)
        .unwrap_or_default()
        .iter()
        .any(|s| s.name.eq_ignore_ascii_case(name));
    named
        || guard
            .resolve(Some(library), &format!("{}/{folder}", skills::ROOTS[0]))
            .ok()
            .is_some_and(|p| guard.exists(&p).unwrap_or(false))
}

/// What is there to import. Only lists; nothing is copied or sent anywhere. The slow part, reading
/// the other tools' folders, runs without the path guard's lock.
pub fn scan(home: &Path, guard: &Mutex<PathGuard>, library: &str) -> Scan {
    let mut skills = disk_skills(home)
        .into_iter()
        .map(|d| d.found)
        .collect::<Vec<_>>();
    if let Ok(g) = guard.lock() {
        let have = skills::list(&g, library).unwrap_or_default();
        for s in &mut skills {
            let folder = s.id.split_once(':').map_or("", |(_, f)| f);
            s.exists = have.iter().any(|h| h.name.eq_ignore_ascii_case(&s.name))
                || is_taken(&g, library, &s.name, folder);
        }
    }
    let memory = MEMORY_SOURCES
        .iter()
        .enumerate()
        .filter_map(|(index, (rel, tool))| {
            let path = home.join(rel);
            let meta = fs::metadata(&path).ok().filter(|m| m.is_file())?;
            if meta.len() == 0 {
                return None;
            }
            Some(MemoryFound {
                id: index.to_string(),
                tool: (*tool).to_string(),
                name: path.file_name()?.to_string_lossy().into_owned(),
                path: tilde(home, &path),
                bytes: meta.len(),
            })
        })
        .collect();
    Scan { skills, memory }
}

/// Copies the picked skills (by id from `scan`) into the library's `Skills` folder. Whether a name
/// or folder is taken is checked again right before each copy, and one that is taken is skipped.
/// A copy that fails part way removes only the folder it made. Files are read without the path
/// guard's lock, which is held only to check and write one skill.
pub fn import_skills(
    home: &Path,
    guard: &Mutex<PathGuard>,
    library: &str,
    ids: &[String],
) -> Vec<Imported> {
    let all = disk_skills(home);
    let mut out = Vec::new();
    let mut done: HashSet<&str> = HashSet::new();
    let mut copied_bytes = 0u64;
    for id in ids {
        if !done.insert(id) {
            continue;
        }
        let report = |name: &str, status: &str, message: String| Imported {
            id: id.clone(),
            name: name.to_string(),
            status: status.into(),
            message,
        };
        let Some(d) = all.iter().find(|d| &d.found.id == id) else {
            out.push(report(
                id,
                "failed",
                "That skill isn't there any more".into(),
            ));
            continue;
        };
        let name = d.found.name.as_str();
        let dest = format!("{}/{}", skills::ROOTS[0], d.folder);
        let loaded = match read_files(d) {
            Ok(l) => l,
            Err(e) => {
                out.push(report(name, "failed", e));
                continue;
            }
        };
        let size: u64 = loaded.iter().map(|(_, b)| b.len() as u64).sum();
        if copied_bytes + size > MAX_IMPORT_BYTES {
            out.push(report(
                name,
                "failed",
                "Too much for one import. Import the rest again afterwards.".into(),
            ));
            continue;
        }
        let Ok(g) = guard.lock() else {
            out.push(report(name, "failed", "internal lock poisoned".into()));
            continue;
        };
        if is_taken(&g, library, name, &d.folder) {
            out.push(report(
                name,
                "skipped",
                format!("{dest} or a skill with that name already exists"),
            ));
            continue;
        }
        match copy_skill(&g, library, &dest, &loaded) {
            Ok(()) => {
                copied_bytes += size;
                out.push(report(
                    name,
                    "copied",
                    format!("{} files into {dest}", loaded.len()),
                ));
            }
            Err((e, made)) => {
                // Only a folder this copy made is removed again.
                if made {
                    if let Ok(p) = g.resolve(Some(library), &dest) {
                        let _ = g.remove_dir_all(&p);
                    }
                }
                out.push(report(name, "failed", e));
            }
        }
    }
    out
}

/// A skill's files, read from disk: relative path and contents.
fn read_files(d: &Disk) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    d.files
        .iter()
        .map(|rel| {
            fs::read(d.dir.join(rel))
                .map(|b| (rel.clone(), b))
                .map_err(|e| format!("{}: {e}", rel.display()))
        })
        .collect()
}

/// Writes a skill's files into a new folder. Fails, without touching anything, if it exists. The
/// error says whether this call had made the folder by then.
pub(crate) fn copy_skill(
    guard: &PathGuard,
    library: &str,
    dest: &str,
    files: &[(PathBuf, Vec<u8>)],
) -> Result<(), (String, bool)> {
    let dir = guard
        .resolve(Some(library), dest)
        .map_err(|e| (e.to_string(), false))?;
    if guard.exists(&dir).map_err(|e| (e.to_string(), false))? {
        return Err(("That folder already exists".into(), false));
    }
    guard
        .create_dir_all(&dir)
        .map_err(|e| (e.to_string(), false))?;
    for (rel, bytes) in files {
        let target = guard
            .resolve(Some(library), &format!("{dest}/{}", rel.display()))
            .map_err(|e| (format!("{}: {e}", rel.display()), true))?;
        guard
            .write_new(&target, bytes)
            .map_err(|e| (format!("{}: {e}", rel.display()), true))?;
    }
    Ok(())
}

/// A memory file's text (the first 64 KB), by id from `scan`.
pub fn read_memory(home: &Path, id: &str) -> Result<MemoryText, String> {
    use std::io::Read;
    let index: usize = id.parse().map_err(|_| "That isn't a memory file")?;
    let (rel, _) = MEMORY_SOURCES
        .get(index)
        .ok_or("That isn't a memory file")?;
    let path = home.join(rel);
    // A pipe or device would block the read: only a regular file is read.
    if !fs::metadata(&path).is_ok_and(|m| m.is_file()) {
        return Err("That isn't a file any more".into());
    }
    let file = fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(MAX_MEMORY_BYTES as u64 + 4)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    let truncated = bytes.len() > MAX_MEMORY_BYTES;
    let mut end = bytes.len().min(MAX_MEMORY_BYTES);
    // Cut on a character boundary.
    while end > 0 && end < bytes.len() && (bytes[end] & 0b1100_0000) == 0b1000_0000 {
        end -= 1;
    }
    let text = String::from_utf8(bytes[..end].to_vec()).map_err(|_| "That file isn't text")?;
    if text.contains('\0') {
        return Err("That file isn't text".into());
    }
    Ok(MemoryText {
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        text,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fx {
        _tmp: tempfile::TempDir,
        home: PathBuf,
        guard: Mutex<PathGuard>,
    }

    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let vault = tmp.path().join("Agent");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&vault).unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("a", &vault).unwrap();
        Fx {
            _tmp: tmp,
            home,
            guard: Mutex::new(guard),
        }
    }

    fn skill(home: &Path, source: &str, folder: &str, name: &str) -> PathBuf {
        let dir = home.join(source).join(folder);
        fs::create_dir_all(dir.join("refs")).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: Does {name}\n---\n\nSteps\n"),
        )
        .unwrap();
        fs::write(dir.join("refs/a.md"), "ref").unwrap();
        dir
    }

    #[test]
    fn lists_skills_and_memory_files_that_exist() {
        let f = fx();
        skill(&f.home, ".claude/skills", "pdf", "pdf-tools");
        fs::create_dir_all(f.home.join(".hermes/memories")).unwrap();
        fs::write(f.home.join(".hermes/memories/MEMORY.md"), "- a fact").unwrap();
        fs::write(f.home.join(".hermes/memories/USER.md"), "").unwrap();
        let s = scan(&f.home, &f.guard, "a");
        assert_eq!(s.skills.len(), 1);
        let k = &s.skills[0];
        assert_eq!(
            (k.name.as_str(), k.tool.as_str()),
            ("pdf-tools", "Claude Code")
        );
        assert_eq!(k.description, "Does pdf-tools");
        assert_eq!(k.files, 2);
        assert!(!k.exists && !k.scripts);
        assert_eq!(k.path, "~/.claude/skills/pdf");
        // An empty memory file isn't offered.
        assert_eq!(s.memory.len(), 1);
        assert_eq!(s.memory[0].name, "MEMORY.md");
    }

    #[test]
    fn copies_a_skill_but_leaves_out_hidden_files_and_links() {
        let f = fx();
        let dir = skill(&f.home, ".agents/skills", "pdf", "pdf-tools");
        fs::write(dir.join("run.py"), "print(1)").unwrap();
        fs::write(dir.join(".secret"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/hosts", dir.join("hosts")).unwrap();
        let s = scan(&f.home, &f.guard, "a");
        assert!(s.skills[0].scripts);
        assert!(s.skills[0].skipped.iter().any(|x| x.contains(".secret")));
        let out = import_skills(&f.home, &f.guard, "a", &[s.skills[0].id.clone()]);
        assert_eq!(out[0].status, "copied", "{out:?}");
        let listed = skills::list(&f.guard.lock().unwrap(), "a").unwrap();
        assert_eq!(listed[0].name, "pdf-tools");
        assert_eq!(listed[0].folder, "Skills/pdf");
        let p = f
            .guard
            .lock()
            .unwrap()
            .resolve(Some("a"), "Skills/pdf/run.py")
            .unwrap();
        assert!(f.guard.lock().unwrap().exists(&p).unwrap());
        for gone in ["Skills/pdf/.secret", "Skills/pdf/hosts"] {
            let p = f.guard.lock().unwrap().resolve(Some("a"), gone).unwrap();
            assert!(!f.guard.lock().unwrap().exists(&p).unwrap(), "{gone}");
        }
    }

    #[test]
    fn never_overwrites_a_skill_that_exists() {
        let f = fx();
        skill(&f.home, ".claude/skills", "pdf", "pdf-tools");
        let id = scan(&f.home, &f.guard, "a").skills[0].id.clone();
        assert_eq!(
            import_skills(&f.home, &f.guard, "a", std::slice::from_ref(&id))[0].status,
            "copied"
        );
        let s = scan(&f.home, &f.guard, "a");
        assert!(s.skills[0].exists);
        let p = f
            .guard
            .lock()
            .unwrap()
            .resolve(Some("a"), "Skills/pdf/SKILL.md")
            .unwrap();
        f.guard.lock().unwrap().write(&p, b"mine").unwrap();
        let out = import_skills(&f.home, &f.guard, "a", &[id]);
        assert_eq!(out[0].status, "skipped");
        assert_eq!(f.guard.lock().unwrap().read_to_string(&p).unwrap(), "mine");
    }

    #[cfg(unix)]
    #[test]
    fn a_skill_linked_from_two_tools_is_listed_once() {
        let f = fx();
        let dir = skill(&f.home, ".agents/skills", "pdf", "pdf-tools");
        fs::create_dir_all(f.home.join(".claude/skills")).unwrap();
        std::os::unix::fs::symlink(&dir, f.home.join(".claude/skills/pdf")).unwrap();
        let s = scan(&f.home, &f.guard, "a");
        assert_eq!(s.skills.len(), 1);
        // The first source in the list wins.
        assert_eq!(s.skills[0].tool, "Claude Code");
        let out = import_skills(&f.home, &f.guard, "a", &[s.skills[0].id.clone()]);
        assert_eq!(out[0].status, "copied");
    }

    #[test]
    fn only_ids_from_a_scan_are_accepted() {
        let f = fx();
        skill(&f.home, ".claude/skills", "pdf", "pdf-tools");
        for id in ["0:../../etc", "9:pdf", "0:nope", ""] {
            let out = import_skills(&f.home, &f.guard, "a", &[id.to_string()]);
            assert_eq!(out[0].status, "failed", "{id}");
        }
        assert!(read_memory(&f.home, "../x").is_err());
        assert!(read_memory(&f.home, "99").is_err());
        assert!(skills::list(&f.guard.lock().unwrap(), "a")
            .unwrap()
            .is_empty());
    }

    #[test]
    fn reads_a_memory_file_and_cuts_a_long_one() {
        let f = fx();
        fs::create_dir_all(f.home.join(".claude")).unwrap();
        fs::write(f.home.join(".claude/CLAUDE.md"), "I like short answers.").unwrap();
        let t = read_memory(&f.home, "0").unwrap();
        assert_eq!(
            (t.text.as_str(), t.truncated),
            ("I like short answers.", false)
        );
        fs::write(
            f.home.join(".claude/CLAUDE.md"),
            "é".repeat(MAX_MEMORY_BYTES),
        )
        .unwrap();
        let t = read_memory(&f.home, "0").unwrap();
        assert!(t.truncated && t.text.len() <= MAX_MEMORY_BYTES);
        fs::write(f.home.join(".claude/CLAUDE.md"), [0xff, 0xfe, 0]).unwrap();
        assert!(read_memory(&f.home, "0").is_err());
    }

    #[test]
    fn two_tools_with_the_same_folder_name_keep_the_first_copy() {
        let f = fx();
        skill(&f.home, ".claude/skills", "pdf", "pdf-tools");
        skill(&f.home, ".codex/skills", "pdf", "pdf-other");
        let s = scan(&f.home, &f.guard, "a");
        assert_eq!(s.skills.len(), 2);
        let ids: Vec<String> = s.skills.iter().map(|k| k.id.clone()).collect();
        let out = import_skills(&f.home, &f.guard, "a", &ids);
        assert_eq!(out[0].status, "copied", "{out:?}");
        // The second is skipped, and the first is still there afterwards.
        assert_eq!(out[1].status, "skipped", "{out:?}");
        let g = f.guard.lock().unwrap();
        let p = g.resolve(Some("a"), "Skills/pdf/SKILL.md").unwrap();
        assert!(g.read_to_string(&p).unwrap().contains("pdf-tools"));
    }

    #[test]
    fn a_pipe_is_not_read_as_a_memory_file() {
        let f = fx();
        fs::create_dir_all(f.home.join(".claude")).unwrap();
        fs::create_dir(f.home.join(".claude/CLAUDE.md")).unwrap();
        assert!(read_memory(&f.home, "0").is_err());
    }
}
