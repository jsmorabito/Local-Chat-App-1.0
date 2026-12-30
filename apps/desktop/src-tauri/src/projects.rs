//! Project files (build plan task 8.1b, chat-format.md §7): find every `PROJECT.md` in every
//! library, read and write them, and create new project folders. As with chats, the frontend
//! parses and serializes the markdown with the shared `chat-format` package; this module only
//! finds files and moves bytes, every path through the path guard.
//!
//! A project is `…/Projects/<slug>/PROJECT.md` at any depth: `<library>/Projects/` for the app's
//! own library, `<rootVaultFolder>/Projects/` (for example `AI/Projects/`) in a vault, where the
//! plugin keeps them. The plugin sometimes leaves `PROJECT.md.md`; both are read.

use serde::Serialize;
use std::path::{Path, PathBuf};

use crate::chats::{self, err, rel_string, ChatFile, WriteOutcome};
use crate::pathguard::{GuardError, GuardedPath, PathGuard};
use crate::settings::{Library, Settings};

const PROJECTS: &str = "Projects";
const MAX_DEPTH: usize = 8;
const MAX_PROJECTS_PER_LIBRARY: usize = 2_000;
/// A `PROJECT.md` larger than this is skipped (it's instructions, not a library).
pub const MAX_PROJECT_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectListing {
    pub library_id: String,
    pub library_label: String,
    /// The project's folder, relative to the library: `AI/Projects/apollo-research`.
    pub folder: String,
    pub slug: String,
    /// Its `PROJECT.md` (or `PROJECT.md.md`).
    pub path: String,
    pub text: String,
    pub version: String,
    pub modified_ms: Option<u64>,
}

/// Where new projects go in a library: the `Projects` folder it already has, else `Projects`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsFolder {
    pub library_id: String,
    pub folder: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectList {
    pub projects: Vec<ProjectListing>,
    pub projects_folders: Vec<ProjectsFolder>,
    pub problems: Vec<crate::libraries::LibraryProblem>,
}

fn skip_dir(name: &str) -> bool {
    name.starts_with('.') || name == "attachments" || name == "node_modules"
}

fn to_slash(p: &Path) -> String {
    p.to_string_lossy().replace(std::path::MAIN_SEPARATOR, "/")
}

/// A project file path: `…/Projects/<slug>/PROJECT.md` (or `.md.md`), or the folder's home note
/// `…/Projects/<slug>/<slug>.md`. Nothing hidden in it.
pub fn check_project_path(path: &str) -> Result<(), String> {
    let parts: Vec<&str> = path.split('/').collect();
    let ok = parts.len() >= 3
        && (matches!(parts[parts.len() - 1], "PROJECT.md" | "PROJECT.md.md")
            || parts[parts.len() - 1] == format!("{}.md", parts[parts.len() - 2]))
        && parts[parts.len() - 3] == PROJECTS
        && parts
            .iter()
            .all(|p| !p.is_empty() && !p.starts_with('.') && *p != "..");
    if ok {
        Ok(())
    } else {
        Err("That isn't a project file (…/Projects/<name>/PROJECT.md or <name>.md)".into())
    }
}

/// A folder that holds projects: ends in `Projects`, nothing hidden in it.
fn check_projects_folder(folder: &str) -> Result<(), String> {
    let parts: Vec<&str> = folder.split('/').collect();
    let ok = parts.last() == Some(&PROJECTS)
        && parts
            .iter()
            .all(|p| !p.is_empty() && !p.starts_with('.') && *p != "..");
    if ok {
        Ok(())
    } else {
        Err("Projects go in a folder named Projects".into())
    }
}

/// A project folder name from the frontend (made with the plugin's slug rule there).
fn check_slug(slug: &str) -> Result<(), String> {
    let ok = !slug.is_empty()
        && slug.len() <= 60
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_');
    if ok {
        Ok(())
    } else {
        Err("That isn't a valid project folder name".into())
    }
}

/// Every project in every library, and where each library puts new ones.
pub fn list_projects(settings: &Settings, guard: &PathGuard) -> ProjectList {
    list_in(&settings.libraries, guard)
}

/// Every project in these libraries (`list_projects` for a chosen few).
pub fn list_in(libraries: &[Library], guard: &PathGuard) -> ProjectList {
    let mut out = ProjectList::default();
    for lib in libraries {
        let mut found = Vec::new();
        let mut folders = Vec::new();
        if let Err(e) = scan(guard, lib, PathBuf::new(), 0, &mut found, &mut folders) {
            out.problems.push(crate::libraries::LibraryProblem {
                library_id: lib.id.clone(),
                message: e.to_string(),
            });
            continue;
        }
        // The shallowest existing Projects folder, like the plugin's single projects folder.
        folders.sort_by_key(|f: &String| (f.matches('/').count(), f.clone()));
        out.projects_folders.push(ProjectsFolder {
            library_id: lib.id.clone(),
            folder: folders
                .into_iter()
                .next()
                .unwrap_or_else(|| PROJECTS.into()),
        });
        found.sort_by(|a: &ProjectListing, b| a.folder.cmp(&b.folder));
        out.projects.extend(found);
    }
    out
}

fn resolve_dir(guard: &PathGuard, lib: &str, rel: &Path) -> Result<GuardedPath, GuardError> {
    let s = if rel.as_os_str().is_empty() {
        ".".to_string()
    } else {
        to_slash(rel)
    };
    guard.resolve(Some(lib), &s)
}

fn scan(
    guard: &PathGuard,
    lib: &Library,
    rel: PathBuf,
    depth: usize,
    found: &mut Vec<ProjectListing>,
    folders: &mut Vec<String>,
) -> Result<(), GuardError> {
    let dir = resolve_dir(guard, &lib.id, &rel)?;
    for entry in guard.read_dir(&dir)? {
        if !entry.is_dir || skip_dir(&entry.name) {
            continue;
        }
        let child = rel.join(&entry.name);
        if entry.name == PROJECTS {
            folders.push(to_slash(&child));
            // A refused or unreadable Projects folder is skipped, like any other folder.
            let _ = read_projects(guard, lib, &child, found);
            continue;
        }
        if depth < MAX_DEPTH {
            let _ = scan(guard, lib, child, depth + 1, found, folders);
        }
    }
    Ok(())
}

fn read_projects(
    guard: &PathGuard,
    lib: &Library,
    projects: &Path,
    found: &mut Vec<ProjectListing>,
) -> Result<(), GuardError> {
    let dir = resolve_dir(guard, &lib.id, projects)?;
    for entry in guard.read_dir(&dir)? {
        if found.len() >= MAX_PROJECTS_PER_LIBRARY {
            return Ok(());
        }
        if !entry.is_dir || skip_dir(&entry.name) {
            continue;
        }
        let folder = projects.join(&entry.name);
        let home = format!("{}.md", entry.name);
        for name in ["PROJECT.md", "PROJECT.md.md", home.as_str()] {
            let path = to_slash(&folder.join(name));
            let Ok(file) = guard.resolve(Some(&lib.id), &path) else {
                continue;
            };
            if !guard.exists(&file).unwrap_or(false) {
                continue;
            }
            let Ok(bytes) = guard.read_prefix(&file, MAX_PROJECT_BYTES + 1) else {
                break;
            };
            if bytes.len() > MAX_PROJECT_BYTES {
                break;
            }
            let Ok(text) = String::from_utf8(bytes) else {
                break;
            };
            found.push(ProjectListing {
                library_id: lib.id.clone(),
                library_label: lib.label.clone(),
                folder: to_slash(&folder),
                slug: entry.name.clone(),
                path,
                version: chats::version_of(text.as_bytes()),
                text,
                modified_ms: guard.modified_ms(&file).ok().flatten(),
            });
            break;
        }
    }
    Ok(())
}

pub fn read_project(guard: &PathGuard, library: &str, path: &str) -> Result<ChatFile, String> {
    check_project_path(path)?;
    chats::read_chat(guard, library, path)
}

/// Where a project's own file is on disk, for opening it in another app. Any other file is
/// refused, and so is one that is gone.
pub fn project_file(guard: &PathGuard, library: &str, path: &str) -> Result<PathBuf, String> {
    check_project_path(path)?;
    let file = guard.resolve(Some(library), path).map_err(err)?;
    let root = guard
        .roots()
        .find(|r| r.id == file.root_id)
        .ok_or("That library isn't available")?;
    let full = root.canonical.join(&file.relative);
    if !full.is_file() {
        return Err("That project's file is gone. It may have been moved or deleted.".into());
    }
    Ok(full)
}

/// The link that opens a project's own file in Obsidian, or none when no vault is found for it.
///
/// `listed` are the vaults on Obsidian's own list, which is read only with the Obsidian setting
/// on. Without it, this looks only inside the library, for a `.obsidian` folder from the
/// project's folder up to the library's: it never looks above the library or inside `.obsidian`.
pub fn obsidian_link(
    guard: &PathGuard,
    listed: &[PathBuf],
    library: &str,
    path: &str,
) -> Result<Option<String>, String> {
    let file = project_file(guard, library, path)?;
    let root = guard
        .roots()
        .find(|r| r.id == library)
        .ok_or("That library isn't available")?;
    let in_library = || {
        file.ancestors()
            .skip(1)
            .take_while(|dir| dir.starts_with(&root.canonical))
            .any(|dir| dir.join(".obsidian").is_dir())
            .then(|| file.clone())
    };
    let Some(full) = path_in_listed_vault(listed, &file).or_else(in_library) else {
        return Ok(None);
    };
    let full = full.to_str().ok_or("That path can't be put in a link")?;
    Ok(Some(format!(
        "obsidian://open?path={}",
        crate::attachments::encode_segment(full)
    )))
}

/// The file's path as Obsidian knows it. Obsidian may list a vault under a symlink while `file`
/// has the real path, so folders are compared by their real path and the answer starts with the
/// listed one. In nested vaults the innermost wins. Obsidian doesn't show hidden folders.
fn path_in_listed_vault(listed: &[PathBuf], file: &Path) -> Option<PathBuf> {
    listed
        .iter()
        .filter_map(|vault| {
            let real = std::fs::canonicalize(vault).ok()?;
            let inside = file.strip_prefix(&real).ok()?;
            let hidden = inside
                .components()
                .any(|c| c.as_os_str().to_string_lossy().starts_with('.'));
            (!hidden).then(|| (real.components().count(), vault.join(inside)))
        })
        .max_by_key(|(depth, _)| *depth)
        .map(|(_, path)| path)
}

/// Save a `PROJECT.md`, atomically and only if it still has the `expected` version.
pub fn write_project(
    guard: &PathGuard,
    library: &str,
    path: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<WriteOutcome, String> {
    check_project_path(path)?;
    if text.len() > MAX_PROJECT_BYTES {
        return Err("Those project instructions are too long".into());
    }
    chats::write_chat(guard, library, path, text, expected)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedProject {
    pub folder: String,
    pub path: String,
}

/// Create `<projects_folder>/<slug>/` (or `<slug>-2`, …) with `PROJECT.md` and an empty `chats/`.
/// Never overwrites: a folder that exists is skipped.
pub fn create_project(
    guard: &PathGuard,
    library: &str,
    projects_folder: &str,
    slug: &str,
    text: &str,
) -> Result<CreatedProject, String> {
    check_projects_folder(projects_folder)?;
    check_slug(slug)?;
    if text.len() > MAX_PROJECT_BYTES {
        return Err("Those project instructions are too long".into());
    }
    for n in 1..=1000 {
        let name = if n == 1 {
            slug.to_string()
        } else {
            format!("{slug}-{n}")
        };
        let folder = format!("{projects_folder}/{name}");
        let dir = guard.resolve(Some(library), &folder).map_err(err)?;
        if guard.exists(&dir).map_err(err)? {
            continue;
        }
        let chats_dir = guard
            .resolve(Some(library), &format!("{folder}/chats"))
            .map_err(err)?;
        guard.create_dir_all(&chats_dir).map_err(err)?;
        let file = guard
            .resolve(Some(library), &format!("{folder}/PROJECT.md"))
            .map_err(err)?;
        guard.write_new(&file, text.as_bytes()).map_err(err)?;
        return Ok(CreatedProject {
            folder: rel_string(&dir),
            path: rel_string(&file),
        });
    }
    Err("Couldn't find a free project folder name".into())
}

/// A reference file's text, cut at this size (chat-format.md §7 `pinned-notes`).
pub const MAX_REFERENCE_BYTES: usize = 100 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceText {
    pub text: String,
    /// The file was longer than `MAX_REFERENCE_BYTES` and was cut.
    pub truncated: bool,
}

/// Read a project's reference file (a path relative to its library) as text, read-only, through
/// the path guard: inside the library, never `.obsidian`, never a hidden file, text only.
pub fn read_reference(
    guard: &PathGuard,
    library: &str,
    path: &str,
) -> Result<ReferenceText, String> {
    if path.split('/').any(|p| p.starts_with('.')) {
        return Err("Hidden files can't be reference files".into());
    }
    let p = guard.resolve(Some(library), path).map_err(err)?;
    let bytes = guard
        .read_prefix(&p, MAX_REFERENCE_BYTES + 4)
        .map_err(err)?;
    let truncated = bytes.len() > MAX_REFERENCE_BYTES;
    let mut end = bytes.len().min(MAX_REFERENCE_BYTES);
    // Cut on a character boundary.
    while end > 0 && end < bytes.len() && (bytes[end] & 0b1100_0000) == 0b1000_0000 {
        end -= 1;
    }
    let text = String::from_utf8(bytes[..end].to_vec())
        .map_err(|_| "That reference file isn't text".to_string())?;
    if text.contains('\0') {
        return Err("That reference file isn't text".into());
    }
    Ok(ReferenceText { text, truncated })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::libraries::add_library;
    use crate::settings::LibraryRole;
    use std::fs;

    fn copy_dir(from: &Path, to: &Path) {
        fs::create_dir_all(to).unwrap();
        for entry in fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let target = to.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy_dir(&entry.path(), &target);
            } else {
                fs::copy(entry.path(), target).unwrap();
            }
        }
    }

    struct Fx {
        _tmp: tempfile::TempDir,
        vault: PathBuf,
        own: PathBuf,
        settings: Settings,
        guard: PathGuard,
    }

    /// A copy of the fixture vault and an empty app library, never the real vault.
    fn fx() -> Fx {
        let tmp = tempfile::tempdir().unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/vault");
        let vault = tmp.path().join("Vault");
        copy_dir(&fixture, &vault);
        let own = tmp.path().join("App Chats");
        fs::create_dir_all(&own).unwrap();
        let mut settings = Settings::default();
        let mut guard = PathGuard::new(vec![]);
        add_library(
            &mut settings,
            &mut guard,
            &vault,
            Some("Dev Vault"),
            LibraryRole::Chats,
        )
        .unwrap();
        add_library(
            &mut settings,
            &mut guard,
            &own,
            Some("App"),
            LibraryRole::Chats,
        )
        .unwrap();
        Fx {
            _tmp: tmp,
            vault,
            own,
            settings,
            guard,
        }
    }

    fn lib(f: &Fx, label: &str) -> String {
        f.settings
            .libraries
            .iter()
            .find(|l| l.label == label)
            .unwrap()
            .id
            .clone()
    }

    #[test]
    fn finds_the_fixture_project_and_where_new_ones_go() {
        let f = fx();
        let list = list_projects(&f.settings, &f.guard);
        assert!(list.problems.is_empty());
        assert_eq!(list.projects.len(), 1);
        let p = &list.projects[0];
        assert_eq!(p.library_label, "Dev Vault");
        assert_eq!(p.folder, "AI/Projects/apollo-research");
        assert_eq!(p.slug, "apollo-research");
        assert_eq!(p.path, "AI/Projects/apollo-research/PROJECT.md");
        assert!(p
            .text
            .contains("id: \"8b0f3c52-6d1e-4c8e-9a51-2f7d0c1e9b44\""));
        assert_eq!(p.version, chats::version_of(p.text.as_bytes()));
        let folders: Vec<_> = list
            .projects_folders
            .iter()
            .map(|f| f.folder.as_str())
            .collect();
        // The vault's existing folder, and the app library's default.
        assert_eq!(folders, vec!["AI/Projects", "Projects"]);
    }

    #[test]
    fn finds_projects_whose_home_note_is_named_after_the_folder() {
        let f = fx();
        let dir = f.vault.join("AI/Projects/Task App");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("Task App.md"), "---\ntype: index\n---\nHome\n").unwrap();
        // Other notes in the folder don't make a project.
        fs::write(dir.join("CONTEXT.md"), "x").unwrap();
        fs::create_dir_all(f.vault.join("AI/Projects/Loose")).unwrap();
        fs::write(f.vault.join("AI/Projects/Loose/Other.md"), "x").unwrap();
        let list = list_projects(&f.settings, &f.guard);
        let paths: Vec<_> = list.projects.iter().map(|p| p.path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                "AI/Projects/Task App/Task App.md",
                "AI/Projects/apollo-research/PROJECT.md"
            ]
        );
        let v = lib(&f, "Dev Vault");
        assert!(read_project(&f.guard, &v, "AI/Projects/Task App/Task App.md").is_ok());
        assert!(read_project(&f.guard, &v, "AI/Projects/Task App/CONTEXT.md").is_err());
    }

    #[test]
    fn skips_hidden_folders_oversized_files_and_folders_without_a_project_file() {
        let f = fx();
        fs::create_dir_all(f.vault.join(".obsidian/Projects/sneaky")).unwrap();
        fs::write(f.vault.join(".obsidian/Projects/sneaky/PROJECT.md"), "x").unwrap();
        fs::create_dir_all(f.vault.join("AI/Projects/empty")).unwrap();
        fs::create_dir_all(f.vault.join("AI/Projects/.hidden")).unwrap();
        fs::write(f.vault.join("AI/Projects/.hidden/PROJECT.md"), "x").unwrap();
        fs::create_dir_all(f.vault.join("AI/Projects/huge")).unwrap();
        fs::write(
            f.vault.join("AI/Projects/huge/PROJECT.md"),
            "x".repeat(MAX_PROJECT_BYTES + 1),
        )
        .unwrap();
        fs::create_dir_all(f.vault.join("AI/Projects/old")).unwrap();
        fs::write(
            f.vault.join("AI/Projects/old/PROJECT.md.md"),
            "---\nname: Old\n---\n",
        )
        .unwrap();
        let list = list_projects(&f.settings, &f.guard);
        let folders: Vec<_> = list.projects.iter().map(|p| p.folder.as_str()).collect();
        assert_eq!(
            folders,
            vec!["AI/Projects/apollo-research", "AI/Projects/old"]
        );
        assert_eq!(list.projects[1].path, "AI/Projects/old/PROJECT.md.md");
    }

    #[test]
    fn reads_and_writes_only_project_files_with_version_checks() {
        let f = fx();
        let v = lib(&f, "Dev Vault");
        let path = "AI/Projects/apollo-research/PROJECT.md";
        let file = read_project(&f.guard, &v, path).unwrap();
        let changed = file
            .text
            .replace("careful space historian", "patient teacher");
        let out = write_project(&f.guard, &v, path, &changed, Some(&file.version)).unwrap();
        assert!(matches!(out, WriteOutcome::Written { .. }));
        assert!(fs::read_to_string(f.vault.join(path))
            .unwrap()
            .contains("patient teacher"));
        // A stale version is a conflict, and nothing is written.
        let out = write_project(&f.guard, &v, path, "lost", Some(&file.version)).unwrap();
        assert!(matches!(out, WriteOutcome::Conflict { current: Some(_) }));
        assert!(!fs::read_to_string(f.vault.join(path))
            .unwrap()
            .contains("lost"));
        // Anything that isn't a project file is refused, chats and notes included.
        for bad in [
            "Notes/Apollo Program.md",
            "AI/Projects/apollo-research/chats/mission-list.md",
            "AI/Projects/PROJECT.md",
            ".obsidian/Projects/x/PROJECT.md",
            "AI/Projects/../Projects/apollo-research/PROJECT.md",
            "/etc/Projects/x/PROJECT.md",
        ] {
            assert!(
                write_project(&f.guard, &v, bad, "x", None).is_err(),
                "{bad}"
            );
            assert!(read_project(&f.guard, &v, bad).is_err(), "{bad}");
        }
        assert!(
            write_project(&f.guard, &v, path, &"x".repeat(MAX_PROJECT_BYTES + 1), None).is_err()
        );
    }

    #[test]
    fn creates_projects_without_overwriting() {
        let f = fx();
        let own = lib(&f, "App");
        let text = "---\nname: Garden\n---\n\nBe brief.\n";
        let a = create_project(&f.guard, &own, "Projects", "garden", text).unwrap();
        assert_eq!(a.folder, "Projects/garden");
        assert_eq!(a.path, "Projects/garden/PROJECT.md");
        assert!(f.own.join("Projects/garden/chats").is_dir());
        assert_eq!(
            fs::read_to_string(f.own.join("Projects/garden/PROJECT.md")).unwrap(),
            text
        );
        let b = create_project(
            &f.guard,
            &own,
            "Projects",
            "garden",
            "---\nname: Garden 2\n---\n",
        )
        .unwrap();
        assert_eq!(b.folder, "Projects/garden-2");
        // The first one is untouched.
        assert_eq!(
            fs::read_to_string(f.own.join("Projects/garden/PROJECT.md")).unwrap(),
            text
        );
        // In the vault, next to the plugin's projects; an existing folder is never reused.
        let v = lib(&f, "Dev Vault");
        let c = create_project(&f.guard, &v, "AI/Projects", "apollo-research", text).unwrap();
        assert_eq!(c.folder, "AI/Projects/apollo-research-2");
        assert_eq!(list_projects(&f.settings, &f.guard).projects.len(), 4);
    }

    #[test]
    fn finds_only_a_projects_own_file_to_open() {
        let f = fx();
        let v = lib(&f, "Dev Vault");
        let own = lib(&f, "App");
        // In a vault or not makes no difference.
        create_project(&f.guard, &own, "Projects", "garden", "x").unwrap();
        for (library, root, path) in [
            (&v, &f.vault, "AI/Projects/apollo-research/PROJECT.md"),
            (&own, &f.own, "Projects/garden/PROJECT.md"),
        ] {
            assert_eq!(
                project_file(&f.guard, library, path).unwrap(),
                fs::canonicalize(root.join(path)).unwrap()
            );
        }
        fs::create_dir_all(f.vault.join("AI/Projects/odd/PROJECT.md")).unwrap();
        for bad in [
            "AI/Projects/gone/PROJECT.md",
            "AI/Projects/odd/PROJECT.md",
            "Notes/Apollo Program.md",
            "AI/Projects/../Projects/apollo-research/PROJECT.md",
            ".obsidian/Projects/x/PROJECT.md",
        ] {
            assert!(project_file(&f.guard, &v, bad).is_err(), "{bad}");
        }
    }

    fn linked_path(link: Option<String>) -> PathBuf {
        let link = link.unwrap();
        let encoded = link.strip_prefix("obsidian://open?path=").unwrap();
        // Encoded, so a name can't add to the link.
        assert!(!encoded.contains([' ', '&', '+', '?', '#']), "{link}");
        crate::widgets::percent_decode(encoded).unwrap().into()
    }

    #[test]
    fn finds_a_vault_only_inside_the_library_unless_obsidian_lists_it() {
        let f = fx();
        let v = lib(&f, "Dev Vault");
        let own = lib(&f, "App");
        let dir = f.vault.join("AI/Projects/A & B");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("A & B.md"), "x").unwrap();
        let path = "AI/Projects/A & B/A & B.md";
        assert_eq!(
            linked_path(obsidian_link(&f.guard, &[], &v, path).unwrap()),
            fs::canonicalize(dir.join("A & B.md")).unwrap()
        );
        assert!(obsidian_link(&f.guard, &[], &v, "Notes/Apollo Program.md").is_err());

        // A vault above the library is outside what you approved, so it isn't looked for.
        create_project(&f.guard, &own, "Projects", "garden", "x").unwrap();
        let garden = "Projects/garden/PROJECT.md";
        let outer = f.own.parent().unwrap().to_path_buf();
        fs::create_dir_all(outer.join(".obsidian")).unwrap();
        assert_eq!(obsidian_link(&f.guard, &[], &own, garden).unwrap(), None);
        let listed = [outer.clone()];
        assert_eq!(
            linked_path(obsidian_link(&f.guard, &listed, &own, garden).unwrap()),
            f.own.join(garden)
        );

        // Of two listed vaults around a file, the inner one; none through a hidden folder.
        let real = fs::canonicalize(&outer).unwrap();
        let inner = [outer.clone(), f.vault.clone()];
        assert_eq!(
            path_in_listed_vault(&inner, &real.join("Vault").join(path)),
            Some(f.vault.join(path))
        );
        assert_eq!(
            path_in_listed_vault(&listed, &real.join(".chats").join(garden)),
            None
        );
    }

    #[cfg(unix)]
    #[test]
    fn links_to_a_listed_vault_by_the_path_obsidian_has() {
        let f = fx();
        let v = lib(&f, "Dev Vault");
        let listed = f.vault.parent().unwrap().join("Notes link");
        std::os::unix::fs::symlink(&f.vault, &listed).unwrap();
        let path = "AI/Projects/apollo-research/PROJECT.md";
        let link = obsidian_link(&f.guard, std::slice::from_ref(&listed), &v, path).unwrap();
        assert_eq!(linked_path(link), listed.join(path));
    }

    #[test]
    fn refuses_bad_folders_and_names() {
        let f = fx();
        let v = lib(&f, "Dev Vault");
        for (folder, slug) in [
            ("Notes", "x"),
            (".obsidian/Projects", "x"),
            ("../Projects", "x"),
            ("AI/Projects", "../escape"),
            ("AI/Projects", "Has Caps"),
            ("AI/Projects", ".hidden"),
            ("AI/Projects", ""),
        ] {
            assert!(
                create_project(&f.guard, &v, folder, slug, "x").is_err(),
                "{folder} {slug}"
            );
        }
        assert!(!f.vault.join(".obsidian/Projects").exists());
    }

    #[test]
    fn reads_reference_files_as_text_only_inside_the_library() {
        let f = fx();
        let v = lib(&f, "Dev Vault");
        let r = read_reference(&f.guard, &v, "Notes/Apollo Program.md").unwrap();
        assert!(!r.truncated);
        assert!(r.text.contains("Apollo"));
        fs::write(
            f.vault.join("Notes/big.md"),
            "é".repeat(MAX_REFERENCE_BYTES),
        )
        .unwrap();
        let big = read_reference(&f.guard, &v, "Notes/big.md").unwrap();
        assert!(big.truncated);
        assert!(big.text.len() <= MAX_REFERENCE_BYTES);
        fs::write(f.vault.join("Notes/bin.md"), [0u8, 159, 146, 150]).unwrap();
        assert!(read_reference(&f.guard, &v, "Notes/bin.md").is_err());
        for bad in [
            ".obsidian/plugins/llm-plugin/data.json",
            ".trash/x.md",
            "../outside.md",
            "/etc/hosts",
            "Notes/../../outside.md",
        ] {
            assert!(read_reference(&f.guard, &v, bad).is_err(), "{bad}");
        }
    }
}
