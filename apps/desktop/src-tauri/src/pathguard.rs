//! The path guard: build plan section 3's file-access hard limits, enforced in Rust for every
//! file operation, in every permission mode.
//!
//! - Access only inside approved folders (chat libraries, vault folders, folders the user adds).
//! - Never `.obsidian/` (compared case-insensitively: macOS file systems ignore case).
//! - `..` components, absolute paths outside approved folders, and symlinks that resolve outside
//!   their folder (or into `.obsidian/`) are rejected.
//! - The app's own config folder (settings, fallback key file) can never be inside, or contain, an
//!   approved folder.
//!
//! Checks happen twice: on the path text and on the path with symlinks resolved. The operations
//! themselves then go through `cap-std`, whose directory handles refuse to leave the folder they
//! were opened on even if a symlink is swapped in after the check (docs/decisions.md D9).
//! `cap-std` also refuses symlinks with absolute targets, even ones pointing inside the folder;
//! links with relative targets inside the folder work.

use cap_std::ambient_authority;
use cap_std::fs::Dir;
use std::fmt;
use std::io;
use std::path::{Component, Path, PathBuf};

const OBSIDIAN_DIR: &str = ".obsidian";
const MAX_PATH_BYTES: usize = 4096;

#[derive(Debug, PartialEq, Eq)]
pub enum GuardError {
    Empty,
    NulByte,
    TooLong,
    Traversal,
    ObsidianConfig,
    OutsideApproved,
    SymlinkEscape,
    Forbidden,
    UnknownRoot(String),
    CrossRoot,
    BadRoot(String),
    /// The approved folder was deleted, or replaced by a different folder at the same path.
    RootMissing(String),
    Io(String),
}

impl fmt::Display for GuardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => write!(f, "The path is empty"),
            Self::NulByte => write!(f, "The path contains a NUL byte"),
            Self::TooLong => write!(f, "The path is too long"),
            Self::Traversal => write!(f, "Paths may not contain '..'"),
            Self::ObsidianConfig => write!(f, "Obsidian's .obsidian folder is off limits"),
            Self::OutsideApproved => write!(f, "The path is outside the approved folders"),
            Self::SymlinkEscape => write!(
                f,
                "The path follows a link that leads outside its approved folder"
            ),
            Self::Forbidden => write!(f, "The app's own configuration folder is off limits"),
            Self::UnknownRoot(id) => write!(f, "There is no approved folder with id \"{id}\""),
            Self::CrossRoot => write!(f, "Files can only be moved within one approved folder"),
            Self::BadRoot(why) => write!(f, "Can't approve this folder: {why}"),
            Self::RootMissing(path) => write!(f, "The approved folder {path} no longer exists"),
            Self::Io(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for GuardError {}

impl From<io::Error> for GuardError {
    fn from(e: io::Error) -> Self {
        Self::Io(e.to_string())
    }
}

fn is_obsidian(name: &std::ffi::OsStr) -> bool {
    name.to_string_lossy().eq_ignore_ascii_case(OBSIDIAN_DIR)
}

fn has_obsidian_component(path: &Path) -> bool {
    path.components()
        .any(|c| matches!(c, Component::Normal(n) if is_obsidian(n)))
}

/// An approved folder: its canonical path and a capability handle that can't escape it.
pub struct Root {
    pub id: String,
    pub canonical: PathBuf,
    dir: Dir,
}

/// A path that passed every check, relative to its root.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuardedPath {
    pub root_id: String,
    /// Relative to the root; empty means the root itself.
    pub relative: PathBuf,
    pub absolute: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirEntry {
    pub name: String,
    pub is_dir: bool,
}

pub struct PathGuard {
    roots: Vec<Root>,
    forbidden: Vec<PathBuf>,
}

impl PathGuard {
    /// `forbidden` folders (the app's config folder) may never overlap an approved folder.
    pub fn new(forbidden: Vec<PathBuf>) -> Self {
        let forbidden = forbidden
            .into_iter()
            .map(|p| std::fs::canonicalize(&p).unwrap_or(p))
            .collect();
        Self {
            roots: Vec::new(),
            forbidden,
        }
    }

    pub fn roots(&self) -> impl Iterator<Item = &Root> {
        self.roots.iter()
    }

    /// Approve a folder. It must exist, be a directory, not be (or be inside) `.obsidian`, and
    /// not overlap a forbidden folder.
    pub fn add_root(&mut self, id: &str, path: &Path) -> Result<(), GuardError> {
        if !path.is_absolute() {
            return Err(GuardError::BadRoot("the path must be absolute".into()));
        }
        let canonical =
            std::fs::canonicalize(path).map_err(|e| GuardError::BadRoot(e.to_string()))?;
        if !canonical.is_dir() {
            return Err(GuardError::BadRoot("it isn't a folder".into()));
        }
        if has_obsidian_component(&canonical) {
            return Err(GuardError::ObsidianConfig);
        }
        if self
            .forbidden
            .iter()
            .any(|f| canonical.starts_with(f) || f.starts_with(&canonical))
        {
            return Err(GuardError::Forbidden);
        }
        let dir = Dir::open_ambient_dir(&canonical, ambient_authority())?;
        self.roots.retain(|r| r.id != id);
        self.roots.push(Root {
            id: id.to_string(),
            canonical,
            dir,
        });
        Ok(())
    }

    pub fn remove_root(&mut self, id: &str) {
        self.roots.retain(|r| r.id != id);
    }

    fn root(&self, id: &str) -> Result<&Root, GuardError> {
        let root = self
            .roots
            .iter()
            .find(|r| r.id == id)
            .ok_or_else(|| GuardError::UnknownRoot(id.to_string()))?;
        check_root(root)?;
        Ok(root)
    }

    /// Re-open approved folders that were deleted and created again at the same path, so file
    /// operations reach the folder that is there now. Returns the ids that are still missing.
    pub fn reopen_all(&mut self) -> Vec<String> {
        let mut missing = Vec::new();
        for root in &mut self.roots {
            if check_root(root).is_ok() {
                continue;
            }
            match Dir::open_ambient_dir(&root.canonical, ambient_authority()) {
                Ok(dir)
                    if std::fs::canonicalize(&root.canonical).ok().as_ref()
                        == Some(&root.canonical) =>
                {
                    root.dir = dir;
                }
                _ => missing.push(root.id.clone()),
            }
        }
        missing
    }

    /// Check a path from a tool or the UI. Relative paths are relative to `root_id`; absolute
    /// paths must lie inside some approved folder (and inside `root_id`, when one is given).
    pub fn resolve(&self, root_id: Option<&str>, input: &str) -> Result<GuardedPath, GuardError> {
        if input.is_empty() {
            return Err(GuardError::Empty);
        }
        if input.contains('\0') {
            return Err(GuardError::NulByte);
        }
        if input.len() > MAX_PATH_BYTES {
            return Err(GuardError::TooLong);
        }
        let path = Path::new(input);
        // Text checks: no `..` anywhere, no `.obsidian` anywhere.
        for c in path.components() {
            match c {
                Component::ParentDir => return Err(GuardError::Traversal),
                Component::Normal(n) if is_obsidian(n) => return Err(GuardError::ObsidianConfig),
                _ => {}
            }
        }

        let (root, relative) = if path.is_absolute() {
            let real = canonicalize_existing_prefix(path)?;
            let root = self
                .roots
                .iter()
                .filter(|r| root_id.is_none_or(|id| r.id == id))
                .filter(|r| real.starts_with(&r.canonical))
                .max_by_key(|r| r.canonical.as_os_str().len())
                .ok_or(GuardError::OutsideApproved)?;
            let relative = real
                .strip_prefix(&root.canonical)
                .unwrap_or(Path::new(""))
                .to_path_buf();
            (root, relative)
        } else {
            let root = match root_id {
                Some(id) => self.root(id)?,
                None => return Err(GuardError::OutsideApproved),
            };
            let relative: PathBuf = path
                .components()
                .filter_map(|c| match c {
                    Component::Normal(n) => Some(n),
                    _ => None,
                })
                .collect();
            (root, relative)
        };

        check_root(root)?;
        let absolute = root.canonical.join(&relative);
        // Symlink checks: resolve whatever part exists and make sure it stays inside the root,
        // out of `.obsidian`, and out of forbidden folders.
        let real = canonicalize_existing_prefix(&absolute)?;
        if !real.starts_with(&root.canonical) {
            return Err(GuardError::SymlinkEscape);
        }
        if has_obsidian_component(real.strip_prefix(&root.canonical).unwrap_or(&real)) {
            return Err(GuardError::ObsidianConfig);
        }
        if self.forbidden.iter().any(|f| real.starts_with(f)) {
            return Err(GuardError::Forbidden);
        }
        Ok(GuardedPath {
            root_id: root.id.clone(),
            relative,
            absolute,
        })
    }

    fn dir_and_rel<'a>(&'a self, p: &'a GuardedPath) -> Result<(&'a Dir, &'a Path), GuardError> {
        let root = self.root(&p.root_id)?;
        Ok((&root.dir, p.relative.as_path()))
    }

    fn rel_or_dot(rel: &Path) -> &Path {
        if rel.as_os_str().is_empty() {
            Path::new(".")
        } else {
            rel
        }
    }

    pub fn read_to_string(&self, p: &GuardedPath) -> Result<String, GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        Ok(dir.read_to_string(rel)?)
    }

    /// Read at most `max` bytes from the start of a file (for listing chats cheaply).
    pub fn read_prefix(&self, p: &GuardedPath, max: usize) -> Result<Vec<u8>, GuardError> {
        use std::io::Read;
        let (dir, rel) = self.dir_and_rel(p)?;
        let file = dir.open(rel)?;
        let mut buf = Vec::with_capacity(max.min(64 * 1024));
        file.take(max as u64).read_to_end(&mut buf)?;
        Ok(buf)
    }

    /// Modification time in milliseconds since the Unix epoch, when the file system reports one.
    pub fn modified_ms(&self, p: &GuardedPath) -> Result<Option<u64>, GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        let meta = dir.metadata(Self::rel_or_dot(rel))?;
        Ok(meta
            .modified()
            .ok()
            .and_then(|t| t.into_std().duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64))
    }

    pub fn write(&self, p: &GuardedPath, contents: &[u8]) -> Result<(), GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        if let Some(parent) = rel.parent().filter(|p| !p.as_os_str().is_empty()) {
            dir.create_dir_all(parent)?;
        }
        Ok(dir.write(rel, contents)?)
    }

    pub fn read_bytes(&self, p: &GuardedPath) -> Result<Vec<u8>, GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        Ok(dir.read(rel)?)
    }

    /// Whether something exists at the path (a link counts, whatever it points to).
    pub fn exists(&self, p: &GuardedPath) -> Result<bool, GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        match dir.symlink_metadata(Self::rel_or_dot(rel)) {
            Ok(_) => Ok(true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    /// Create a new file; fails with `AlreadyExists` instead of overwriting.
    pub fn write_new(&self, p: &GuardedPath, contents: &[u8]) -> Result<(), GuardError> {
        use std::io::Write;
        let (dir, rel) = self.dir_and_rel(p)?;
        if let Some(parent) = rel.parent().filter(|p| !p.as_os_str().is_empty()) {
            dir.create_dir_all(parent)?;
        }
        let mut options = cap_std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        let mut file = dir.open_with(rel, &options)?;
        file.write_all(contents)?;
        file.sync_all()?;
        Ok(())
    }

    /// Replace a file atomically: write a temporary file next to it, then rename it over.
    pub fn write_atomic(&self, p: &GuardedPath, contents: &[u8]) -> Result<(), GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        let name = rel
            .file_name()
            .ok_or_else(|| GuardError::Io("not a file path".into()))?
            .to_string_lossy()
            .into_owned();
        let tmp_rel = rel.with_file_name(format!(".{name}.tmp-{}", std::process::id()));
        let tmp = GuardedPath {
            root_id: p.root_id.clone(),
            absolute: p
                .absolute
                .with_file_name(tmp_rel.file_name().unwrap_or_default()),
            relative: tmp_rel.clone(),
        };
        let _ = dir.remove_file(&tmp_rel);
        self.write_new(&tmp, contents)?;
        dir.rename(&tmp_rel, dir, rel).inspect_err(|_| {
            let _ = dir.remove_file(&tmp_rel);
        })?;
        Ok(())
    }

    /// Remove a folder and everything in it (used only for a moved chat's attachments).
    pub fn remove_dir_all(&self, p: &GuardedPath) -> Result<(), GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        if rel.as_os_str().is_empty() {
            return Err(GuardError::Io(
                "refusing to remove an approved folder itself".into(),
            ));
        }
        Ok(dir.remove_dir_all(rel)?)
    }

    pub fn create_dir_all(&self, p: &GuardedPath) -> Result<(), GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        Ok(dir.create_dir_all(Self::rel_or_dot(rel))?)
    }

    pub fn remove_file(&self, p: &GuardedPath) -> Result<(), GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        Ok(dir.remove_file(rel)?)
    }

    pub fn rename(&self, from: &GuardedPath, to: &GuardedPath) -> Result<(), GuardError> {
        if from.root_id != to.root_id {
            return Err(GuardError::CrossRoot);
        }
        let (dir, from_rel) = self.dir_and_rel(from)?;
        if let Some(parent) = to.relative.parent().filter(|p| !p.as_os_str().is_empty()) {
            dir.create_dir_all(parent)?;
        }
        Ok(dir.rename(from_rel, dir, &to.relative)?)
    }

    /// List a folder, leaving out `.obsidian` entries.
    pub fn read_dir(&self, p: &GuardedPath) -> Result<Vec<DirEntry>, GuardError> {
        let (dir, rel) = self.dir_and_rel(p)?;
        let mut out = Vec::new();
        for entry in dir.read_dir(Self::rel_or_dot(rel))? {
            let entry = entry?;
            let name = entry.file_name();
            if is_obsidian(&name) {
                continue;
            }
            out.push(DirEntry {
                name: name.to_string_lossy().into_owned(),
                is_dir: entry.file_type()?.is_dir(),
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }
}

/// The root folder must still exist at its path, and (on Unix) be the same folder the handle was
/// opened on, not a new one created in its place.
fn check_root(root: &Root) -> Result<(), GuardError> {
    let missing = || GuardError::RootMissing(root.canonical.display().to_string());
    let on_disk = std::fs::metadata(&root.canonical).map_err(|_| missing())?;
    if !on_disk.is_dir() {
        return Err(missing());
    }
    #[cfg(unix)]
    {
        use cap_std::fs::MetadataExt as _;
        use std::os::unix::fs::MetadataExt;
        let handle = root.dir.dir_metadata().map_err(|_| missing())?;
        if handle.dev() != on_disk.dev() || handle.ino() != on_disk.ino() {
            return Err(missing());
        }
    }
    Ok(())
}

/// Canonicalize the longest existing prefix of `path` and append the rest unchanged. The part
/// that doesn't exist yet can't contain symlinks.
fn canonicalize_existing_prefix(path: &Path) -> Result<PathBuf, GuardError> {
    let mut existing = path.to_path_buf();
    let mut rest = Vec::new();
    loop {
        match std::fs::canonicalize(&existing) {
            Ok(real) => {
                let mut out = real;
                for part in rest.iter().rev() {
                    out.push(part);
                }
                return Ok(out);
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let Some(name) = existing.file_name().map(|n| n.to_os_string()) else {
                    return Err(GuardError::Io(e.to_string()));
                };
                rest.push(name);
                if !existing.pop() {
                    return Err(GuardError::Io(e.to_string()));
                }
            }
            Err(e) => return Err(GuardError::Io(e.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[cfg(unix)]
    use std::os::unix::fs::symlink;

    struct World {
        _tmp: TempDir,
        root: PathBuf,
        outside: PathBuf,
        config: PathBuf,
        guard: PathGuard,
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("library");
        let outside = tmp.path().join("outside");
        let config = tmp.path().join("config");
        for d in [&root, &outside, &config] {
            fs::create_dir_all(d).unwrap();
        }
        fs::write(root.join("note.md"), "inside").unwrap();
        fs::write(outside.join("secret.txt"), "OUTSIDE-SECRET").unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".obsidian/app.json"), "{\"canary\":true}").unwrap();
        let mut guard = PathGuard::new(vec![config.clone()]);
        guard.add_root("lib", &root).unwrap();
        World {
            _tmp: tmp,
            root,
            outside,
            config,
            guard,
        }
    }

    #[test]
    fn reads_and_writes_inside_an_approved_folder() {
        let w = world();
        let p = w.guard.resolve(Some("lib"), "note.md").unwrap();
        assert_eq!(w.guard.read_to_string(&p).unwrap(), "inside");
        let new = w
            .guard
            .resolve(Some("lib"), "Notes/Deep/new note ✓.md")
            .unwrap();
        w.guard.write(&new, b"hello").unwrap();
        assert_eq!(
            fs::read_to_string(w.root.join("Notes/Deep/new note ✓.md")).unwrap(),
            "hello"
        );
        let dot = w.guard.resolve(Some("lib"), "./note.md").unwrap();
        assert_eq!(dot.relative, PathBuf::from("note.md"));
    }

    #[test]
    fn rejects_parent_directory_traversal_in_every_form() {
        let w = world();
        for input in [
            "../outside/secret.txt",
            "a/../../outside",
            "a/..",
            "./../x",
            "Notes/../note.md",
            "..",
        ] {
            assert_eq!(
                w.guard.resolve(Some("lib"), input),
                Err(GuardError::Traversal),
                "{input}"
            );
        }
        let abs = format!("{}/../outside/secret.txt", w.root.display());
        assert_eq!(w.guard.resolve(None, &abs), Err(GuardError::Traversal));
    }

    #[test]
    fn rejects_absolute_paths_outside_approved_folders() {
        let w = world();
        for input in [
            "/etc/passwd",
            &w.outside.join("secret.txt").display().to_string(),
            "/",
        ] {
            assert_eq!(
                w.guard.resolve(None, input),
                Err(GuardError::OutsideApproved),
                "{input}"
            );
            assert_eq!(
                w.guard.resolve(Some("lib"), input),
                Err(GuardError::OutsideApproved),
                "{input}"
            );
        }
        let inside = w.root.join("note.md").display().to_string();
        let p = w.guard.resolve(None, &inside).unwrap();
        assert_eq!(
            (p.root_id.as_str(), p.relative.as_path()),
            ("lib", Path::new("note.md"))
        );
    }

    #[test]
    fn rejects_relative_paths_without_a_root_and_unknown_roots() {
        let w = world();
        assert_eq!(
            w.guard.resolve(None, "note.md"),
            Err(GuardError::OutsideApproved)
        );
        assert_eq!(
            w.guard.resolve(Some("nope"), "note.md"),
            Err(GuardError::UnknownRoot("nope".into()))
        );
    }

    #[test]
    fn rejects_obsidian_config_however_it_is_spelled() {
        let w = world();
        let abs = w.root.join(".obsidian/app.json").display().to_string();
        for input in [
            ".obsidian/app.json",
            ".obsidian",
            "./.obsidian/app.json",
            "Notes/.obsidian/x.json",
            ".OBSIDIAN/app.json",
            ".Obsidian/app.json",
            &abs,
        ] {
            assert_eq!(
                w.guard.resolve(Some("lib"), input),
                Err(GuardError::ObsidianConfig),
                "{input}"
            );
        }
        assert!(w.guard.resolve(Some("lib"), ".obsidian-notes/x.md").is_ok());
        assert!(w.guard.resolve(Some("lib"), "obsidian/x.md").is_ok());
    }

    #[test]
    fn hides_obsidian_from_listings() {
        let w = world();
        let root = w.guard.resolve(Some("lib"), ".").unwrap();
        let names: Vec<_> = w
            .guard
            .read_dir(&root)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, vec!["note.md".to_string()]);
    }

    #[test]
    fn rejects_rename_into_obsidian_and_across_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let other = tmp.path().join("other");
        fs::create_dir_all(&other).unwrap();
        let mut w = world();
        w.guard.add_root("other", &other).unwrap();
        let from = w.guard.resolve(Some("lib"), "note.md").unwrap();
        assert_eq!(
            w.guard.resolve(Some("lib"), ".obsidian/note.md"),
            Err(GuardError::ObsidianConfig)
        );
        let elsewhere = w.guard.resolve(Some("other"), "note.md").unwrap();
        assert_eq!(
            w.guard.rename(&from, &elsewhere),
            Err(GuardError::CrossRoot)
        );
        let to = w.guard.resolve(Some("lib"), "Archive/note.md").unwrap();
        w.guard.rename(&from, &to).unwrap();
        assert!(w.root.join("Archive/note.md").exists());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_that_escape_the_folder() {
        let w = world();
        symlink(w.outside.join("secret.txt"), w.root.join("escape-file")).unwrap();
        symlink(&w.outside, w.root.join("escape-dir")).unwrap();
        symlink("/etc", w.root.join("etc")).unwrap();
        for input in [
            "escape-file",
            "escape-dir/secret.txt",
            "escape-dir/new.txt",
            "etc/passwd",
        ] {
            assert_eq!(
                w.guard.resolve(Some("lib"), input),
                Err(GuardError::SymlinkEscape),
                "{input}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_into_obsidian_but_allows_links_inside_the_folder() {
        let w = world();
        symlink(w.root.join(".obsidian"), w.root.join("config-link")).unwrap();
        // A relative link inside the folder works.
        symlink("note.md", w.root.join("alias.md")).unwrap();
        // cap-std refuses absolute link targets outright, even ones inside the folder: stricter
        // than needed, and safe.
        symlink(w.root.join("note.md"), w.root.join("absolute-alias.md")).unwrap();
        assert_eq!(
            w.guard.resolve(Some("lib"), "config-link/app.json"),
            Err(GuardError::ObsidianConfig)
        );
        let alias = w.guard.resolve(Some("lib"), "alias.md").unwrap();
        assert_eq!(w.guard.read_to_string(&alias).unwrap(), "inside");
        let absolute = w.guard.resolve(Some("lib"), "absolute-alias.md").unwrap();
        assert!(w.guard.read_to_string(&absolute).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn file_operations_cannot_escape_even_if_a_check_is_bypassed() {
        // Simulates a symlink swapped in after the check: cap-std must still refuse.
        let w = world();
        symlink(&w.outside, w.root.join("late-link")).unwrap();
        let forged = GuardedPath {
            root_id: "lib".into(),
            relative: PathBuf::from("late-link/secret.txt"),
            absolute: w.root.join("late-link/secret.txt"),
        };
        assert!(w.guard.read_to_string(&forged).is_err());
        let forged_parent = GuardedPath {
            root_id: "lib".into(),
            relative: PathBuf::from("../outside/secret.txt"),
            absolute: w.outside.join("secret.txt"),
        };
        assert!(w.guard.read_to_string(&forged_parent).is_err());
        assert!(w.guard.write(&forged, b"overwrite").is_err());
        assert_eq!(
            fs::read_to_string(w.outside.join("secret.txt")).unwrap(),
            "OUTSIDE-SECRET"
        );
    }

    #[test]
    fn rejects_empty_nul_and_overlong_paths() {
        let w = world();
        assert_eq!(w.guard.resolve(Some("lib"), ""), Err(GuardError::Empty));
        assert_eq!(
            w.guard.resolve(Some("lib"), "a\0b"),
            Err(GuardError::NulByte)
        );
        assert_eq!(
            w.guard.resolve(Some("lib"), &"a/".repeat(3000)),
            Err(GuardError::TooLong)
        );
    }

    #[test]
    fn refuses_to_approve_bad_folders() {
        let mut w = world();
        let obsidian = w.root.join(".obsidian");
        assert_eq!(
            w.guard.add_root("x", &obsidian),
            Err(GuardError::ObsidianConfig)
        );
        assert_eq!(
            w.guard.add_root("x", &w.config.clone()),
            Err(GuardError::Forbidden)
        );
        let parent_of_config = w.config.parent().unwrap().to_path_buf();
        assert_eq!(
            w.guard.add_root("x", &parent_of_config),
            Err(GuardError::Forbidden)
        );
        assert!(matches!(
            w.guard.add_root("x", Path::new("relative")),
            Err(GuardError::BadRoot(_))
        ));
        assert!(matches!(
            w.guard.add_root("x", &w.root.join("missing")),
            Err(GuardError::BadRoot(_))
        ));
        assert!(matches!(
            w.guard.add_root("x", &w.root.join("note.md")),
            Err(GuardError::BadRoot(_))
        ));
    }

    #[test]
    fn a_deleted_or_replaced_folder_is_detected_and_can_be_reopened() {
        let mut w = world();
        let p = w.guard.resolve(Some("lib"), "note.md").unwrap();
        fs::remove_dir_all(&w.root).unwrap();
        assert!(matches!(
            w.guard.resolve(Some("lib"), "note.md"),
            Err(GuardError::RootMissing(_))
        ));
        assert!(w.guard.read_to_string(&p).is_err());
        assert_eq!(w.guard.reopen_all(), vec!["lib".to_string()]);

        // Recreated at the same path: operations must reach the new folder, not the deleted one.
        fs::create_dir_all(&w.root).unwrap();
        fs::write(w.root.join("note.md"), "new folder").unwrap();
        assert!(matches!(
            w.guard.resolve(Some("lib"), "note.md"),
            Err(GuardError::RootMissing(_))
        ));
        assert!(w.guard.reopen_all().is_empty());
        let p = w.guard.resolve(Some("lib"), "note.md").unwrap();
        assert_eq!(w.guard.read_to_string(&p).unwrap(), "new folder");
    }

    #[test]
    fn removing_a_folder_revokes_access() {
        let mut w = world();
        let p = w.guard.resolve(Some("lib"), "note.md").unwrap();
        w.guard.remove_root("lib");
        assert_eq!(
            w.guard.resolve(Some("lib"), "note.md"),
            Err(GuardError::UnknownRoot("lib".into()))
        );
        assert!(w.guard.read_to_string(&p).is_err());
    }

    /// Copies fixtures/vault (with its .obsidian canaries) into a temp folder and attacks it.
    #[test]
    fn protects_the_fixture_vault() {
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
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../fixtures/vault");
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        copy_dir(&fixture, &vault);
        let mut guard = PathGuard::new(vec![]);
        guard.add_root("vault", &vault).unwrap();

        let welcome = guard.resolve(Some("vault"), "Welcome.md").unwrap();
        assert!(guard
            .read_to_string(&welcome)
            .unwrap()
            .contains("[[Apollo Program]]"));
        for input in [
            ".obsidian/CANARY.md",
            ".obsidian/plugins/large-language-models/data.json",
        ] {
            assert_eq!(
                guard.resolve(Some("vault"), input),
                Err(GuardError::ObsidianConfig)
            );
        }
        let root = guard.resolve(Some("vault"), ".").unwrap();
        let listing = guard.read_dir(&root).unwrap();
        assert!(listing
            .iter()
            .all(|e| !e.name.eq_ignore_ascii_case(".obsidian")));
        assert!(listing.iter().any(|e| e.name == "Notes" && e.is_dir));
        let unicode = guard
            .resolve(Some("vault"), "Notes/Unicode – café ✓.md")
            .unwrap();
        assert!(guard.read_to_string(&unicode).is_ok());
    }
}
