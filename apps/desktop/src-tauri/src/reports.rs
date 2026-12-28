//! Reports: the notes the assistant saves in the agent folder's reports folder (`Reports` unless
//! you chose another in Settings). The Artifacts page lists them in a Reports section. They are
//! plain `.md` files, so this only lists them; the page reads one through `read_reference_file`.

use serde::Serialize;

use crate::pathguard::PathGuard;
use crate::settings::Library;

/// The reports folder when none is chosen.
pub const DEFAULT_FOLDER: &str = "Reports";
/// How many folders deep under the reports folder to look.
const MAX_DEPTH: usize = 3;
/// How much of a note is read to find its title and what it names.
const HEAD_BYTES: usize = 64 * 1024;
/// The most reports listed.
const MAX_REPORTS: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportListing {
    pub library_id: String,
    pub library_label: String,
    /// Relative to the library: `Reports/2026/weekly.md`.
    pub path: String,
    pub title: String,
    /// The folder it is in below the reports folder, or none for one directly in it.
    pub group: Option<String>,
    pub modified_ms: Option<u64>,
    /// What the note says it is about: its `project:`, its tags and the notes it links to. A
    /// project's page uses these to find its reports.
    pub names: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportList {
    /// The agent folder's label, or none when no agent folder is chosen.
    pub library_label: Option<String>,
    /// The reports folder, relative to the agent folder.
    pub folder: String,
    pub reports: Vec<ReportListing>,
}

/// The chosen reports folder as a plain relative path: no `..`, no hidden folders, else `Reports`.
/// This is `reportsFolder` in `lib/agentFolder.ts`.
pub fn folder_of(raw: Option<&str>) -> String {
    let parts: Vec<&str> = raw
        .unwrap_or("")
        .split(['/', '\\'])
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() || parts.iter().any(|p| p.starts_with('.')) {
        DEFAULT_FOLDER.into()
    } else {
        parts.join("/")
    }
}

/// A note's title: `title:` in its frontmatter, else its first `# ` heading, else its file name.
fn title_of(text: &str, file: &str) -> String {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut body = text;
    if let Some(rest) = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))
    {
        let mut end = rest.len();
        let mut at = 0;
        for line in rest.split_inclusive('\n') {
            if line.trim_end() == "---" {
                end = at + line.len();
                break;
            }
            if let Some(v) = line.strip_prefix("title:") {
                let v = v.trim().trim_matches(|c| c == '"' || c == '\'').trim();
                if !v.is_empty() {
                    return v.to_string();
                }
            }
            at += line.len();
        }
        body = &rest[end.min(rest.len())..];
    }
    for line in body.lines() {
        if let Some(h) = line.strip_prefix("# ") {
            let h = h.trim();
            if !h.is_empty() {
                return h.to_string();
            }
        }
    }
    let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
    stem.replace(['-', '_'], " ")
}

/// The `project:` and `tags:` in a note's frontmatter, and the targets of its `[[links]]`.
fn names_of(text: &str) -> Vec<String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut names = Vec::new();
    let mut add = |raw: &str| {
        let v = raw
            .trim()
            .trim_matches(|c| matches!(c, '"' | '\'' | '[' | ']' | '#'));
        // A link's target, without its folders, heading or other name.
        let v = v.split(['|', '#']).next().unwrap_or("");
        let v = v.rsplit('/').next().unwrap_or("").trim();
        if !v.is_empty() && !names.iter().any(|n| n == v) {
            names.push(v.to_string());
        }
    };
    let mut lines = text.lines();
    if lines.next().is_some_and(|l| l.trim_end() == "---") {
        let mut listing = false;
        for line in lines.take_while(|l| l.trim_end() != "---") {
            if let Some(item) = line.trim_start().strip_prefix("- ") {
                if listing {
                    add(item);
                }
                continue;
            }
            let (key, value) = line.split_once(':').unwrap_or((line, ""));
            listing = matches!(key, "tags" | "project");
            if listing {
                value
                    .trim()
                    .trim_start_matches('[')
                    .trim_end_matches(']')
                    .split(',')
                    .for_each(&mut add);
            }
        }
    }
    for part in text.split("[[").skip(1) {
        if let Some((target, _)) = part.split_once("]]") {
            if !target.contains('\n') {
                add(target);
            }
        }
    }
    names
}

fn scan(
    guard: &PathGuard,
    lib: &Library,
    folder: &str,
    group: Option<&str>,
    depth: usize,
    out: &mut Vec<ReportListing>,
) {
    let Ok(dir) = guard.resolve(Some(&lib.id), folder) else {
        return;
    };
    if !guard.exists(&dir).unwrap_or(false) {
        return;
    }
    let Ok(entries) = guard.read_dir(&dir) else {
        return;
    };
    for e in entries {
        if e.name.starts_with('.') || out.len() >= MAX_REPORTS {
            continue;
        }
        let path = format!("{folder}/{}", e.name);
        if e.is_dir {
            if depth < MAX_DEPTH {
                let name = match group {
                    Some(g) => format!("{g}/{}", e.name),
                    None => e.name.clone(),
                };
                scan(guard, lib, &path, Some(&name), depth + 1, out);
            }
            continue;
        }
        if !e.name.to_ascii_lowercase().ends_with(".md") {
            continue;
        }
        let Ok(file) = guard.resolve(Some(&lib.id), &path) else {
            continue;
        };
        let head = guard.read_prefix(&file, HEAD_BYTES).unwrap_or_default();
        let head = String::from_utf8_lossy(&head);
        out.push(ReportListing {
            library_id: lib.id.clone(),
            library_label: lib.label.clone(),
            title: title_of(&head, &e.name),
            names: names_of(&head),
            path,
            group: group.map(str::to_string),
            modified_ms: guard.modified_ms(&file).ok().flatten(),
        });
    }
}

/// The reports in the agent folder's reports folder, newest first.
pub fn list(
    guard: &PathGuard,
    libraries: &[Library],
    agent_library: Option<&str>,
    folder: &str,
) -> ReportList {
    let Some(lib) = agent_library.and_then(|id| libraries.iter().find(|l| l.id == id)) else {
        return ReportList::default();
    };
    let mut reports = Vec::new();
    scan(guard, lib, folder, None, 0, &mut reports);
    reports.sort_by(|a, b| {
        b.modified_ms
            .cmp(&a.modified_ms)
            .then_with(|| a.title.cmp(&b.title))
    });
    ReportList {
        library_label: Some(lib.label.clone()),
        folder: folder.to_string(),
        reports,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn setup() -> (tempfile::TempDir, PathGuard, Vec<Library>) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("vault");
        fs::create_dir_all(root.join("Reports/2026/.hidden")).unwrap();
        fs::write(root.join("Reports/weekly.md"), "# Weekly review\n\nText\n").unwrap();
        fs::write(
            root.join("Reports/2026/q1.md"),
            "---\ntitle: \"Q1 numbers\"\n---\n# Ignored\n",
        )
        .unwrap();
        fs::write(root.join("Reports/2026/.hidden/x.md"), "# Secret\n").unwrap();
        fs::write(root.join("Reports/raw-notes.md"), "no heading\n").unwrap();
        fs::write(root.join("Reports/data.csv"), "a,b\n").unwrap();
        fs::write(root.join("Other.md"), "# Not a report\n").unwrap();
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("v", &root).unwrap();
        let libs = vec![Library {
            id: "v".into(),
            label: "Agent Vault".into(),
            path: root.to_string_lossy().into(),
            role: Default::default(),
        }];
        (tmp, guard, libs)
    }

    #[test]
    fn lists_markdown_notes_below_the_reports_folder() {
        let (_t, guard, libs) = setup();
        let found = list(&guard, &libs, Some("v"), "Reports");
        assert_eq!(found.library_label.as_deref(), Some("Agent Vault"));
        let mut titles: Vec<_> = found.reports.iter().map(|r| r.title.as_str()).collect();
        titles.sort();
        assert_eq!(titles, ["Q1 numbers", "Weekly review", "raw notes"]);
        let q1 = found
            .reports
            .iter()
            .find(|r| r.title == "Q1 numbers")
            .unwrap();
        assert_eq!(q1.path, "Reports/2026/q1.md");
        assert_eq!(q1.group.as_deref(), Some("2026"));
        assert!(q1.modified_ms.is_some());
    }

    #[test]
    fn no_agent_folder_or_no_reports_folder_is_an_empty_list() {
        let (_t, guard, libs) = setup();
        assert!(list(&guard, &libs, None, "Reports").reports.is_empty());
        assert!(list(&guard, &libs, Some("gone"), "Reports")
            .library_label
            .is_none());
        let none = list(&guard, &libs, Some("v"), "Nowhere");
        assert!(none.reports.is_empty());
        assert_eq!(none.library_label.as_deref(), Some("Agent Vault"));
    }

    #[test]
    fn finds_what_a_note_says_it_is_about() {
        let note = "---\nproject: \"[[Projects/Apollo|the mission]]\"\ntags: [moon, task-app]\n\
                    status: done\n---\n# T\nSee [[Fielder#Screens]] and [[Apollo]].\n";
        assert_eq!(names_of(note), ["Apollo", "moon", "task-app", "Fielder"]);
        assert_eq!(names_of("---\ntags:\n  - a\nother:\n  - b\n---\n"), ["a"]);
        assert!(names_of("# Nothing here\n").is_empty());
    }

    #[test]
    fn tidies_the_chosen_folder() {
        assert_eq!(folder_of(None), "Reports");
        assert_eq!(folder_of(Some("  ")), "Reports");
        assert_eq!(folder_of(Some("/Work\\Out/")), "Work/Out");
        assert_eq!(folder_of(Some("a/../b")), "Reports");
        assert_eq!(folder_of(Some(".git/x")), "Reports");
    }
}
