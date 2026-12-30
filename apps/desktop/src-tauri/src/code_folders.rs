//! The folders coding chats work in (docs/coding-agent.md). They are saved apart from
//! libraries, so chat lists, search, note tools and other chats never see them. Each call from a
//! coding chat gets its own path guard holding only that chat's folder.

use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

use crate::code_tools::CodeEnv;
use crate::gate::{CallRequest, LibraryRef, ToolEnv};
use crate::pathguard::PathGuard;
use crate::AppState;

const ID_PREFIX: &str = "code-";

/// A folder a coding chat can be given. Only the folder picker adds one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeFolder {
    pub id: String,
    pub label: String,
    pub path: String,
}

pub fn is_code_folder_id(id: &str) -> bool {
    id.starts_with(ID_PREFIX)
}

/// Whether a coding chat is offered a tool: the code tools, commands, the to-do list, the web,
/// connectors, and what only shows something on screen. Note tools are left out.
pub fn tool_allowed(name: &str, connector: bool) -> bool {
    connector
        || crate::code_tools::NAMES.contains(&name)
        || matches!(name, "run_command" | "todo" | "web_search")
        || name.starts_with("process_")
        || name.starts_with("browser_")
        || name == crate::connections::LIST_TOOL
        || name == crate::connections::OFFER_TOOL
        || name == crate::replies::SUGGEST_TOOL
        || name == crate::voice::CLOSE_WINDOW_TOOL
}

/// Sets up a call for the chat it comes from. For a coding chat, `env` is narrowed to its code
/// folder and the guard to use in place of the app's is returned. For other chats nothing
/// changes. `Err` says why the call can't run.
pub(crate) async fn for_call<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: &CallRequest,
    env: &mut ToolEnv,
) -> Result<Option<Mutex<PathGuard>>, String> {
    let state = app.state::<AppState>();
    let (folder_id, own_chat) = {
        let guard = crate::lock(&state.guard)?;
        let Some(id) = state.gate.code_folder_of(&guard, &request.chat_key)? else {
            return Ok(None);
        };
        let own = request
            .chat_key
            .split_once('/')
            .and_then(|(library, path)| guard.resolve(Some(library), path).ok())
            .map(|p| p.absolute);
        (id, own)
    };
    if !tool_allowed(&request.name, state.gate.is_connector(&request.name)) {
        return Err(format!("{} isn't available in a coding chat", request.name));
    }
    let folder = {
        let store = crate::lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        settings
            .code_folders
            .into_iter()
            .find(|f| f.id == folder_id)
    };
    let config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let mut guard = PathGuard::new(vec![config_dir]);
    env.libraries = Vec::new();
    if let Some(folder) = folder {
        guard
            .add_root(&folder.id, Path::new(&folder.path))
            .map_err(|e| format!("Can't use the code folder {}: {e}", folder.path))?;
        env.libraries.push(LibraryRef {
            id: folder.id,
            label: folder.label,
        });
    }
    // Anything outside the folder is blocked, and the memory tools have nowhere to go.
    env.limited = true;
    env.agent_library = None;
    env.projects = Vec::new();
    let command_path = tauri::async_runtime::spawn_blocking(login_path)
        .await
        .map_err(|e| e.to_string())?;
    env.code = Some(CodeEnv {
        own_chat,
        command_path,
    });
    Ok(Some(Mutex::new(guard)))
}

const MARKER: &str = "__PATH__";
const SHELL_TIMEOUT: Duration = Duration::from_secs(6);

/// The `PATH` on a line that carries the marker (shell start-up files may print other text).
fn path_from_line(line: &str) -> Option<String> {
    let path = line.strip_prefix(MARKER)?.trim();
    (!path.is_empty()).then(|| path.to_string())
}

/// Asks `shell` for its `PATH`, giving up after `timeout`. The output is read as it comes, so a
/// start-up file that leaves a program holding it open can't keep a call waiting.
fn ask_shell(shell: &str, timeout: Duration) -> Option<String> {
    use std::io::BufRead;
    use std::os::unix::process::CommandExt;
    let mut child = std::process::Command::new(shell)
        .args(["-ilc", &format!("printf '\\n{MARKER}%s\\n' \"$PATH\"")])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .process_group(0)
        .spawn()
        .ok()?;
    let output = child.stdout.take()?;
    let (found, wait) = std::sync::mpsc::channel();
    // Ends when the output closes, which killing the group below normally does.
    std::thread::spawn(move || {
        let mut lines = std::io::BufReader::new(output).split(b'\n');
        let path = lines.find_map(|l| path_from_line(&String::from_utf8_lossy(&l.ok()?)));
        let _ = found.send(path);
        lines.for_each(drop);
    });
    let path = wait.recv_timeout(timeout).ok().flatten();
    crate::process::kill_group(Some(child.id()));
    let _ = child.wait();
    path
}

/// Your shell's `PATH`, asked for once, whether or not it answers. None keeps the app's own.
fn login_path() -> Option<String> {
    static PATH: OnceLock<Option<String>> = OnceLock::new();
    PATH.get_or_init(|| {
        let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty())?;
        ask_shell(&shell, SHELL_TIMEOUT)
    })
    .clone()
}

/// What a coding chat shows and sends about its folder.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeFolderInfo {
    pub label: String,
    pub path: String,
    /// The project's instructions file at the folder's root, and its text.
    pub instructions_name: Option<String>,
    pub instructions: Option<String>,
}

/// Most of a project's instructions file that is sent with a message.
const MAX_INSTRUCTIONS: usize = 40_000;

/// The project instructions a message is sent with: the first of these at the top of the folder.
pub const INSTRUCTION_FILES: [&str; 2] = ["CLAUDE.md", "AGENTS.md"];

fn instructions(folder: &CodeFolder, config_dir: std::path::PathBuf) -> Option<(String, String)> {
    let mut guard = PathGuard::new(vec![config_dir]);
    guard.add_root(&folder.id, Path::new(&folder.path)).ok()?;
    INSTRUCTION_FILES.iter().find_map(|name| {
        // Through the guard, so a link can't bring in a file from outside the folder.
        let file = guard.resolve(Some(&folder.id), name).ok()?;
        let bytes = guard.read_prefix(&file, MAX_INSTRUCTIONS + 1).ok()?;
        let mut text = String::from_utf8_lossy(&bytes).into_owned();
        if bytes.len() > MAX_INSTRUCTIONS {
            let end = (0..=MAX_INSTRUCTIONS)
                .rev()
                .find(|i| text.is_char_boundary(*i))
                .unwrap_or(0);
            text.truncate(end);
            text.push_str("\n\n[The rest of this file was left out.]");
        }
        Some((name.to_string(), text))
    })
}

/// The code folder with this id, or None when this computer doesn't know it or it's gone.
#[tauri::command]
pub fn code_folder_info(
    app: tauri::AppHandle,
    id: String,
) -> Result<Option<CodeFolderInfo>, String> {
    let state = app.state::<AppState>();
    let settings = crate::lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let Some(folder) = settings.code_folders.into_iter().find(|f| f.id == id) else {
        return Ok(None);
    };
    if !Path::new(&folder.path).is_dir() {
        return Ok(None);
    }
    let config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let found = instructions(&folder, config_dir);
    Ok(Some(CodeFolderInfo {
        label: folder.label,
        path: folder.path,
        instructions_name: found.as_ref().map(|f| f.0.clone()),
        instructions: found.map(|f| f.1),
    }))
}

/// Opens the folder picker for a coding chat. The webview never supplies the path, so it can't
/// approve a folder you didn't pick. Returns None if you cancel.
#[tauri::command]
pub async fn choose_code_folder(app: tauri::AppHandle) -> Result<Option<CodeFolder>, String> {
    let picker = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .set_title("Choose the folder to code in")
            .blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let config_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let state = app.state::<AppState>();
    let store = crate::lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    let folder = add(&mut settings.code_folders, &path, config_dir)?;
    store.save(&settings)?;
    Ok(Some(folder))
}

/// Records `path`, or returns the folder already saved for it.
fn add(
    folders: &mut Vec<CodeFolder>,
    path: &Path,
    config_dir: std::path::PathBuf,
) -> Result<CodeFolder, String> {
    let canonical =
        std::fs::canonicalize(path).map_err(|e| format!("Can't use that folder: {e}"))?;
    if let Some(known) = folders.iter().find(|f| Path::new(&f.path) == canonical) {
        return Ok(known.clone());
    }
    let id = crate::libraries::new_library_id().replacen("lib-", ID_PREFIX, 1);
    // The guard refuses the app's own settings folder and anything holding it.
    PathGuard::new(vec![config_dir])
        .add_root(&id, &canonical)
        .map_err(|e| e.to_string())?;
    let folder = CodeFolder {
        id,
        label: crate::libraries::default_label(&canonical),
        path: canonical.to_string_lossy().into_owned(),
    };
    folders.push(folder.clone());
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for a login shell that runs `body`.
    fn shell(dir: &Path, body: &str) -> String {
        use std::os::unix::fs::PermissionsExt;
        let file = dir.join("shell");
        std::fs::write(&file, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        file.to_string_lossy().into_owned()
    }

    #[test]
    fn reads_the_path_after_whatever_the_shell_printed() {
        let tmp = tempfile::tempdir().unwrap();
        let shell = shell(tmp.path(), "echo welcome; echo '__PATH__/a:/b c'; echo bye");
        let path = ask_shell(&shell, Duration::from_secs(5));
        assert_eq!(path.as_deref(), Some("/a:/b c"));
        assert_eq!(path_from_line("nothing"), None);
    }

    #[test]
    fn a_shell_that_leaves_its_output_open_does_not_hang() {
        let tmp = tempfile::tempdir().unwrap();
        let started = std::time::Instant::now();
        let answers = shell(tmp.path(), "sleep 30 &\necho '__PATH__/a'");
        assert_eq!(
            ask_shell(&answers, Duration::from_secs(5)).as_deref(),
            Some("/a")
        );
        let silent = shell(tmp.path(), "sleep 30 &");
        assert_eq!(ask_shell(&silent, Duration::from_millis(500)), None);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn the_same_folder_is_saved_once() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tempfile::tempdir().unwrap();
        let mut folders = Vec::new();
        let first = add(&mut folders, tmp.path(), config.path().into()).unwrap();
        let again = add(&mut folders, tmp.path(), config.path().into()).unwrap();
        assert_eq!(first, again);
        assert_eq!(folders.len(), 1);
        assert!(is_code_folder_id(&first.id));
        assert!(add(&mut folders, config.path(), config.path().into()).is_err());
    }

    #[test]
    fn coding_chats_get_no_note_tools() {
        assert!(tool_allowed("code_edit", false));
        assert!(tool_allowed("run_command", false));
        assert!(tool_allowed("anything", true));
        assert!(!tool_allowed("edit_note", false));
        assert!(!tool_allowed("memory", false));
    }
}
