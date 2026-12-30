//! Tauri backend for Interfacer. Every file access and tool call will go through the Rust
//! permission gate (build plan section 3); the webview gets no filesystem or shell plugins.

pub mod agent_import;
pub mod apps;
pub mod artifacts;
pub mod attachments;
pub mod background;
#[cfg(target_os = "linux")]
pub mod blur;
pub mod browser;
pub mod calendar_access;
pub mod canvas;
pub mod chat_search;
pub mod chats;
pub mod child_env;
pub mod claude_code;
pub mod claude_tools;
pub mod code_chats;
pub mod code_folders;
pub mod code_tools;
pub mod connections;
pub mod dashboard;
pub mod device_auth;
pub mod doctor;
pub mod float_browser;
pub mod floating;
mod fsutil;
pub mod gate;
pub mod home;
pub mod launcher;
pub mod launcher_extras;
pub mod libraries;
pub mod links;
pub mod local_servers;
pub mod mac_actions;
pub mod mcp;
pub mod mcp_bridge;
pub mod mcp_http;
pub mod mcp_import;
pub mod mcp_oauth;
pub mod memory;
pub mod obsidian;
pub mod open_app;
pub mod pathguard;
pub mod plan_limits;
pub mod process;
pub mod projects;
pub mod provider_http;
pub mod providers;
pub mod replies;
pub mod reports;
pub mod rules;
pub mod schedules;
pub mod search;
pub mod searxng_docker;
pub mod secrets;
pub mod service_icon;
pub mod settings;
pub mod shell_tool;
pub mod skill_hub;
pub mod skills;
pub mod system_actions;
pub mod todo;
pub mod tool_loading;
pub mod tray;
pub mod updates;
pub mod usage;
pub mod vault_tools;
pub mod voice;
pub mod watcher;
pub mod web;
pub mod web_search;
pub mod webkit_browser;
pub mod widgets;
mod window_fit;

use libraries::{ChatList, LibraryProblem};
use pathguard::PathGuard;
use secrets::{SecretStore, StorageStatus};
use serde::Serialize;
use settings::{LibraryRole, Settings, SettingsStore};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::menu::{MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    settings: Mutex<SettingsStore>,
    /// Warnings from loading settings at startup, shown once in the UI.
    settings_warnings: Mutex<Vec<String>>,
    secrets: SecretStore,
    /// Approved folders. Lock order: `settings`, then `guard`, then `search`.
    guard: Mutex<PathGuard>,
    library_problems: Mutex<Vec<LibraryProblem>>,
    /// Watches every library; replaced whenever the set of libraries changes.
    watcher: Mutex<Option<watcher::LibraryWatcher>>,
    http: reqwest::Client,
    /// The permission gate and its tools; every tool call goes through it.
    gate: gate::Gate,
    /// The Ladybird browser the browser tools drive; stopped when the app quits.
    browser: Arc<browser::BrowserHost>,
    /// Running MCP servers; their tools reach the model only through the gate.
    mcp: Arc<mcp::McpManager>,
    /// Commands the assistant started in the background; all are killed when the app quits.
    procs: background::Procs,
    /// Servers found in other apps' configs by the last scan, with their secret values, until
    /// the user picks which to import (task 6.2).
    mcp_found: Mutex<std::collections::BTreeMap<String, mcp_import::Found>>,
    /// Full-text index of every chat, built on the first search.
    search: Arc<Mutex<search::SearchIndex>>,
    /// Provider requests in flight, by request id, for cancelling.
    requests: Mutex<HashMap<String, Arc<tokio::sync::Notify>>>,
    /// Hold-to-talk and the floating quick-chat panel.
    voice: voice::VoiceState,
    /// Tool results waiting for the webview to redact them (Claude Code's tool calls), by id.
    redactions: Mutex<HashMap<String, tokio::sync::oneshot::Sender<String>>>,
    /// Connect cards offered in each chat this session (`offer_connection`).
    offers: connections::Offers,
    /// The connectors whose tools each chat has loaded (`tool_loading`), by chat key. Kept while
    /// the app is open, so a chat's next reply lists them directly.
    loaded_connectors: Mutex<HashMap<String, std::collections::BTreeSet<String>>>,
    /// Device sign-ins waiting for the user to enter their code, by catalog id.
    device: Mutex<HashMap<String, DeviceSignIn>>,
}

struct DeviceSignIn {
    started: device_auth::Started,
    cancel: Arc<tokio::sync::Notify>,
}

/// Event asking the user to approve a tool call (payload: `gate::ApprovalRequest`).
pub const TOOL_APPROVAL_REQUESTED: &str = "tool-approval-requested";
/// Event telling the webview a call is no longer waiting for approval, however it ended
/// (payload: the invocation id). The webview drops that call's prompt.
pub const TOOL_APPROVAL_SETTLED: &str = "tool-approval-settled";
/// Auto mode: a call the rules engine wants the AI reviewer to look at (task 7.2).
pub const TOOL_REVIEW_REQUESTED: &str = "tool-review-requested";

/// Event the frontend listens to for chat files changed outside the app.
pub const CHAT_FILE_CHANGED: &str = "chat-file-changed";

/// (Re)start the watcher for the current chat folders. Vaults aren't watched: their chats
/// aren't listed or searched, and their notes change too often to rescan the list each time.
fn restart_watcher(app: &tauri::AppHandle, state: &AppState) -> Result<(), String> {
    let chat_ids: Vec<String> = {
        let store = lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        libraries::chat_library_ids(&settings)
    };
    let roots: Vec<_> = lock(&state.guard)?
        .roots()
        .filter(|r| chat_ids.contains(&r.id))
        .map(|r| (r.id.clone(), r.canonical.clone()))
        .collect();
    // The libraries changed: the index is rebuilt on the next search.
    lock(&state.search)?.invalidate();
    let emitter = app.clone();
    let (w, _failed) = watcher::watch(roots, move |change| {
        // Keep the search index current before telling the UI.
        if let Some(state) = emitter.try_state::<AppState>() {
            if let (Ok(guard), Ok(mut index)) = (state.guard.lock(), state.search.lock()) {
                if index.is_built() {
                    if change.kind == "removed" {
                        index.remove(&change.library_id, &change.path);
                    } else {
                        index.update(&guard, &change.library_id, &change.path);
                    }
                }
            }
        }
        let _ = emitter.emit(CHAT_FILE_CHANGED, change);
    })?;
    *lock(&state.watcher)? = Some(w);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsResponse {
    settings: Settings,
    warnings: Vec<String>,
}

fn lock<T>(m: &Mutex<T>) -> Result<std::sync::MutexGuard<'_, T>, String> {
    m.lock().map_err(|_| "internal lock poisoned".to_string())
}

/// The app's version, a first harmless command.
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> Result<SettingsResponse, String> {
    let store = lock(&state.settings)?;
    let loaded = store
        .load()
        .map_err(|e| format!("Couldn't read settings: {e}"))?;
    let mut warnings = std::mem::take(&mut *lock(&state.settings_warnings)?);
    warnings.extend(loaded.warnings);
    Ok(SettingsResponse {
        settings: loaded.settings,
        warnings,
    })
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    voice::validate(&settings.voice)?;
    let store = lock(&state.settings)?;
    let stored = store.load().map_err(|e| e.to_string())?.settings;
    let merged = settings::merge_ui_update(&stored, settings);
    store.save(&merged)?;
    if !merged.launcher.file_search {
        launcher_extras::forget_files();
    }
    drop(store);
    // Turning Obsidian off closes its vaults; turning it on opens the ones already approved.
    obsidian::sync(&merged.obsidian, &mut *lock(&state.guard)?);
    // Turn hold-to-talk and the panel shortcut on or off to match.
    voice::apply(&app, &merged.voice);
    tray::sync(&app, merged.menu_bar_icon);
    Ok(merged)
}

#[tauri::command]
fn secret_storage_status(state: tauri::State<'_, AppState>) -> StorageStatus {
    state.secrets.status()
}

#[tauri::command]
fn set_api_key(
    state: tauri::State<'_, AppState>,
    name: String,
    value: String,
) -> Result<(), String> {
    state.secrets.set(&name, &value)
}

#[tauri::command]
fn has_api_key(state: tauri::State<'_, AppState>, name: String) -> Result<bool, String> {
    state.secrets.has(&name)
}

#[tauri::command]
fn delete_api_key(state: tauri::State<'_, AppState>, name: String) -> Result<(), String> {
    state.secrets.delete(&name)
}

/// Opens the native folder picker and approves the chosen folder as a library. The webview
/// never supplies the path, so it can't approve a folder the user didn't pick.
#[tauri::command]
async fn choose_library_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    role: Option<LibraryRole>,
) -> Result<Option<Settings>, String> {
    let role = role.unwrap_or_default();
    let picker = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .set_title(match role {
                LibraryRole::Chats => "Choose a folder for chats",
                LibraryRole::Vault => "Choose a vault for the assistant to work in",
            })
            .blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    register_library(&app, &state, &path, role).map(Some)
}

/// Approves `path` as a library, saves settings and restarts the watcher.
fn register_library(
    app: &tauri::AppHandle,
    state: &AppState,
    path: &std::path::Path,
    role: LibraryRole,
) -> Result<Settings, String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    let mut guard = lock(&state.guard)?;
    let library = libraries::add_library(&mut settings, &mut guard, path, None, role)?;
    if let Err(e) = store.save(&settings) {
        guard.remove_root(&library.id);
        return Err(e);
    }
    drop(guard);
    drop(store);
    restart_watcher(app, state)?;
    Ok(settings)
}

/// Where chats go unless the user picks another folder: "Local Chat" in Documents. The folder
/// keeps its old name from before the app was renamed, so existing chats stay where they are.
fn default_chat_folder_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    let docs = app
        .path()
        .document_dir()
        .map_err(|e| format!("Can't find your Documents folder: {e}"))?;
    Ok(docs.join("Local Chat"))
}

#[tauri::command]
fn default_chat_folder(app: tauri::AppHandle) -> Result<String, String> {
    Ok(default_chat_folder_path(&app)?
        .to_string_lossy()
        .into_owned())
}

/// Creates the default chat folder if needed and approves it as a library. The path is built
/// here, never taken from the webview.
#[tauri::command]
fn use_default_chat_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Settings, String> {
    let path = default_chat_folder_path(&app)?;
    std::fs::create_dir_all(&path).map_err(|e| format!("Can't create {}: {e}", path.display()))?;
    register_library(&app, &state, &path, LibraryRole::Chats)
}

#[tauri::command]
fn remove_library(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Settings, String> {
    let settings = {
        let store = lock(&state.settings)?;
        let mut settings = store.load().map_err(|e| e.to_string())?.settings;
        let mut guard = lock(&state.guard)?;
        libraries::remove_library(&mut settings, &mut guard, &id)?;
        store.save(&settings)?;
        settings
    };
    restart_watcher(&app, &state)?;
    Ok(settings)
}

#[tauri::command]
fn relabel_library(
    state: tauri::State<'_, AppState>,
    id: String,
    label: String,
) -> Result<Settings, String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    libraries::relabel_library(&mut settings, &id, &label)?;
    store.save(&settings)?;
    Ok(settings)
}

#[tauri::command]
fn list_chats(state: tauri::State<'_, AppState>) -> Result<ChatList, String> {
    let store = lock(&state.settings)?;
    let settings = store.load().map_err(|e| e.to_string())?.settings;
    let mut guard = lock(&state.guard)?;
    guard.reopen_all();
    let mut list = libraries::list_chats(&settings, &guard);
    let mut startup = lock(&state.library_problems)?.clone();
    startup.retain(|p| !list.problems.iter().any(|q| q.library_id == p.library_id));
    list.problems.extend(startup);
    Ok(list)
}

/// Search every chat. The index is built on the first search, then kept current by the watcher.
#[tauri::command(async)]
fn search_chats(
    state: tauri::State<'_, AppState>,
    query: search::SearchQuery,
) -> Result<search::SearchResults, String> {
    let store = lock(&state.settings)?;
    let mut guard = lock(&state.guard)?;
    let mut index = lock(&state.search)?;
    if !index.is_built() {
        guard.reopen_all();
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        index.rebuild(&settings, &guard);
    }
    Ok(index.search(&query))
}

#[tauri::command]
fn read_chat(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<chats::ChatFile, String> {
    chats::read_chat(&*lock(&state.guard)?, &library, &path)
}

/// Every project in every library (task 8.1b), and where each library puts new ones.
#[tauri::command]
fn list_projects(state: tauri::State<'_, AppState>) -> Result<projects::ProjectList, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    Ok(projects::list_projects(&settings, &*lock(&state.guard)?))
}

#[tauri::command]
fn read_project(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<chats::ChatFile, String> {
    projects::read_project(&*lock(&state.guard)?, &library, &path)
}

#[tauri::command]
fn write_project(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
    text: String,
    expected: Option<String>,
) -> Result<chats::WriteOutcome, String> {
    projects::write_project(
        &*lock(&state.guard)?,
        &library,
        &path,
        &text,
        expected.as_deref(),
    )
}

/// The link that opens a project's file in Obsidian, if a vault is found for it. Obsidian's own
/// list of vaults is used only with the Obsidian setting on (`obsidian_detect`).
fn project_obsidian_link(
    state: &tauri::State<'_, AppState>,
    library: &str,
    path: &str,
) -> Result<Option<String>, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .obsidian;
    let listed: Vec<PathBuf> = obsidian_detect(&settings)
        .into_iter()
        .map(|v| v.path.into())
        .collect();
    projects::obsidian_link(&*lock(&state.guard)?, &listed, library, path)
}

/// Opens a project's own file: in Obsidian when a vault is found for it, else (or when Obsidian
/// can't be started) with the app your system uses for Markdown files. `open_link` refuses
/// `obsidian://` links because message text can't be trusted; here the link is made from a
/// checked project path instead.
#[tauri::command(async)]
fn open_project_file(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<(), String> {
    if let Some(link) = project_obsidian_link(&state, &library, &path)? {
        if links::open(&app, &link).is_ok() {
            return Ok(());
        }
    }
    let file = projects::project_file(&*lock(&state.guard)?, &library, &path)?;
    launcher_extras::open_path(&file)
}

/// Notes in a library, for picking a project's reference files (task 8.2b). Dot folders are
/// skipped (so never `.obsidian`), and the list is capped.
#[tauri::command]
fn list_library_notes(
    state: tauri::State<'_, AppState>,
    library: String,
) -> Result<Vec<String>, String> {
    Ok(vault_tools::walk(&*lock(&state.guard)?, &library, ""))
}

/// The scheduled tasks in a library's `Schedules` folder.
#[tauri::command]
fn list_schedules(
    state: tauri::State<'_, AppState>,
    library: String,
) -> Result<Vec<schedules::ScheduleFile>, String> {
    schedules::list(&*lock(&state.guard)?, &library)
}

/// Saves a schedule (a new one, or a changed one) as `Schedules/<name>.md`.
#[tauri::command]
fn write_schedule(
    state: tauri::State<'_, AppState>,
    library: String,
    name: String,
    text: String,
) -> Result<String, String> {
    schedules::write(&*lock(&state.guard)?, &library, &name, &text)
}

#[tauri::command]
fn delete_schedule(
    state: tauri::State<'_, AppState>,
    library: String,
    name: String,
) -> Result<(), String> {
    schedules::delete(&*lock(&state.guard)?, &library, &name)
}

/// The skills in a library (`.claude/skills`, `.agents/skills`), for the Skills view.
#[tauri::command]
fn list_skills(
    state: tauri::State<'_, AppState>,
    library: String,
) -> Result<Vec<skills::SkillInfo>, String> {
    skills::list(&*lock(&state.guard)?, &library)
}

/// Makes a skill in the library's `Skills` folder from a name and instructions.
#[tauri::command]
fn create_skill(
    state: tauri::State<'_, AppState>,
    library: String,
    name: String,
    description: String,
    instructions: String,
) -> Result<skills::SkillInfo, String> {
    skills::create(
        &*lock(&state.guard)?,
        &library,
        &name,
        &description,
        &instructions,
    )
}

/// A skill's SKILL.md and the names of its other files.
#[tauri::command]
fn read_skill(
    state: tauri::State<'_, AppState>,
    library: String,
    folder: String,
) -> Result<skills::SkillText, String> {
    skills::read(&*lock(&state.guard)?, &library, &folder)
}

/// One of a skill's other files, by its path inside the skill's folder.
#[tauri::command]
fn read_skill_file(
    state: tauri::State<'_, AppState>,
    library: String,
    folder: String,
    path: String,
) -> Result<projects::ReferenceText, String> {
    let (text, truncated) = skills::read_file(&*lock(&state.guard)?, &library, &folder, &path)?;
    Ok(projects::ReferenceText { text, truncated })
}

/// A project reference file's text (task 8.2a), read-only through the path guard.
#[tauri::command]
fn read_reference_file(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<projects::ReferenceText, String> {
    projects::read_reference(&*lock(&state.guard)?, &library, &path)
}

#[tauri::command]
fn create_project(
    state: tauri::State<'_, AppState>,
    library: String,
    projects_folder: String,
    slug: String,
    text: String,
) -> Result<projects::CreatedProject, String> {
    projects::create_project(
        &*lock(&state.guard)?,
        &library,
        &projects_folder,
        &slug,
        &text,
    )
}

#[tauri::command]
fn write_chat(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
    text: String,
    expected: Option<String>,
) -> Result<chats::WriteOutcome, String> {
    chats::write_chat(
        &*lock(&state.guard)?,
        &library,
        &path,
        &text,
        expected.as_deref(),
    )
}

#[tauri::command]
fn create_chat(
    state: tauri::State<'_, AppState>,
    library: String,
    folder: String,
    slug: String,
    text: String,
) -> Result<String, String> {
    chats::create_chat(&*lock(&state.guard)?, &library, &folder, &slug, &text)
}

#[tauri::command]
fn rename_chat(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
    slug: String,
) -> Result<String, String> {
    chats::rename_chat(&*lock(&state.guard)?, &library, &path, &slug)
}

#[tauri::command]
fn move_chat(
    state: tauri::State<'_, AppState>,
    from_library: String,
    path: String,
    to_library: String,
    to_folder: String,
    chat_id: Option<String>,
) -> Result<String, String> {
    chats::move_chat(
        &*lock(&state.guard)?,
        &from_library,
        &path,
        &to_library,
        &to_folder,
        chat_id.as_deref(),
    )
}

#[tauri::command]
fn trash_chat(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
    chat_id: Option<String>,
    include_attachments: bool,
) -> Result<String, String> {
    chats::trash_chat(
        &*lock(&state.guard)?,
        &library,
        &path,
        chat_id.as_deref(),
        include_attachments,
    )
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderUpdate {
    settings: Settings,
    /// The provider now sends requests to another host, so its stored key was deleted.
    key_cleared: bool,
}

#[tauri::command]
fn add_provider(
    state: tauri::State<'_, AppState>,
    input: providers::ProviderInput,
) -> Result<Settings, String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    let added = providers::add_provider(&mut settings, input)?;
    // A key left over under this id (there shouldn't be one) must not carry over.
    state.secrets.delete(&provider_http::key_name(&added.id))?;
    store.save(&settings)?;
    Ok(settings)
}

#[tauri::command]
fn update_provider(
    state: tauri::State<'_, AppState>,
    id: String,
    input: providers::ProviderInput,
) -> Result<ProviderUpdate, String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    let key_cleared =
        providers::update_provider_and_key(&mut settings, &state.secrets, &id, input)?;
    store.save(&settings)?;
    Ok(ProviderUpdate {
        settings,
        key_cleared,
    })
}

#[tauri::command]
fn remove_provider(state: tauri::State<'_, AppState>, id: String) -> Result<Settings, String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    providers::remove_provider(&mut settings, &id)?;
    store.save(&settings)?;
    // After saving, so a failure here leaves at worst an unused key, never a provider without one.
    state.secrets.delete(&provider_http::key_name(&id))?;
    Ok(settings)
}

/// Send a request to a configured provider and stream the response back over `on_event`.
/// The webview names the provider and a relative path; Rust picks the host and attaches the
/// key (D12).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn provider_request(
    state: tauri::State<'_, AppState>,
    provider_id: String,
    request_id: String,
    path: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    on_event: tauri::ipc::Channel<provider_http::HttpEvent>,
) -> Result<(), String> {
    let config = {
        let store = lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        settings
            .providers
            .into_iter()
            .find(|p| p.id == provider_id)
            .ok_or_else(|| format!("There is no provider \"{provider_id}\""))?
    };
    let key = state.secrets.get(&provider_http::key_name(&config.id))?;
    let cancel = Arc::new(tokio::sync::Notify::new());
    lock(&state.requests)?.insert(request_id.clone(), cancel.clone());
    let request = provider_http::ProviderRequest {
        config,
        key,
        path,
        method,
        headers,
        body,
    };
    provider_http::stream(&state.http, request, cancel, |event| {
        let _ = on_event.send(event);
    })
    .await;
    lock(&state.requests)?.remove(&request_id);
    Ok(())
}

/// Runs one reply on the user's own Claude Code (their Claude plan), streaming what it prints
/// line by line. Only allowed once a Claude Code provider has been added.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn claude_code_request(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    request_id: String,
    system: String,
    prompt: String,
    model: String,
    chat_key: Option<String>,
    mode: Option<String>,
    on_event: tauri::ipc::Channel<provider_http::HttpEvent>,
) -> Result<(), String> {
    let configured = {
        let store = lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        settings
            .providers
            .iter()
            .any(|p| p.preset == providers::CLAUDE_CODE)
    };
    if !configured {
        return Err("Add a Claude Code provider in Settings › Models first.".into());
    }
    let claude = tauri::async_runtime::spawn_blocking(claude_code::find_claude)
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Claude Code isn't installed, or couldn't be found. Install it from claude.com/claude-code.")?;
    let work_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join("claude-code-work");
    let cancel = Arc::new(tokio::sync::Notify::new());
    lock(&state.requests)?.insert(request_id.clone(), cancel.clone());
    claude_code::run(
        &work_dir,
        &claude,
        claude_code::Request {
            system,
            prompt,
            model,
            // With a chat to belong to, Claude Code gets the app's tools through the gate.
            tools: chat_key.map(|chat_key| {
                Arc::new(claude_tools::GateBackend::new(
                    app.clone(),
                    chat_key,
                    mode.as_deref().unwrap_or("manual"),
                    request_id.clone(),
                )) as Arc<dyn mcp_bridge::ToolBackend>
            }),
        },
        cancel,
        |event| {
            let _ = on_event.send(event);
        },
    )
    .await;
    lock(&state.requests)?.remove(&request_id);
    Ok(())
}

/// The webview's answer to a request to redact a tool result for Claude Code.
#[tauri::command]
fn claude_code_redacted(
    state: tauri::State<'_, AppState>,
    id: String,
    text: String,
) -> Result<(), String> {
    if let Some(tx) = lock(&state.redactions)?.remove(&id) {
        let _ = tx.send(text);
    }
    Ok(())
}

/// Model servers answering on this computer (Ollama, LM Studio, GPT4All, llama.cpp), for the
/// "Detect local models" button in Settings › Models.
#[tauri::command]
async fn detect_local_servers() -> Vec<local_servers::DetectedServer> {
    local_servers::detect(&provider_http::client()).await
}

/// Whether Claude Code is installed, and where, for Settings › Models.
#[tauri::command]
async fn claude_code_status() -> claude_code::ClaudeCodeStatus {
    claude_code::status().await
}

/// The Obsidian vaults on this computer, for Settings and the floating note (none while the
/// Obsidian setting is off).
#[tauri::command]
fn obsidian_vaults(state: tauri::State<'_, AppState>) -> Result<Vec<obsidian::VaultInfo>, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .obsidian;
    Ok(obsidian_detect(&settings))
}

fn obsidian_detect(settings: &obsidian::ObsidianSettings) -> Vec<obsidian::VaultInfo> {
    if !settings.enabled {
        return Vec::new();
    }
    std::env::var_os("HOME")
        .map(|home| obsidian::detect(std::path::Path::new(&home), settings))
        .unwrap_or_default()
}

/// Approve or stop approving a vault from Obsidian's own list. The page names the vault by its
/// Obsidian id; the folder always comes from Obsidian's list, never from the page.
#[tauri::command]
fn obsidian_set_approved(
    state: tauri::State<'_, AppState>,
    id: String,
    approved: bool,
) -> Result<Vec<obsidian::VaultInfo>, String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    if !settings.obsidian.enabled {
        return Err("Turn on Obsidian in Settings first.".into());
    }
    let listed = obsidian_detect(&settings.obsidian);
    let vault = listed
        .iter()
        .find(|v| v.id == id)
        .ok_or("Obsidian doesn't list that vault.")?;
    obsidian::apply_approval(&mut settings.obsidian, vault, approved);
    store.save(&settings)?;
    drop(store);
    let failed = obsidian::sync(&settings.obsidian, &mut *lock(&state.guard)?);
    if approved && failed.contains(&id) {
        return Err("That vault couldn't be opened.".into());
    }
    Ok(obsidian_detect(&settings.obsidian))
}

/// The Markdown notes in an approved vault.
#[tauri::command]
fn obsidian_notes(state: tauri::State<'_, AppState>, vault: String) -> Result<Vec<String>, String> {
    Ok(obsidian::notes(&*lock(&state.guard)?, &vault))
}

/// Where new notes are created in an approved vault (a folder in it; "" for its root). Like
/// approving a vault, only this command changes it, never a plain settings update.
#[tauri::command]
fn obsidian_set_new_note_folder(
    state: tauri::State<'_, AppState>,
    id: String,
    folder: String,
) -> Result<Vec<obsidian::VaultInfo>, String> {
    let folder = obsidian::clean_folder(&folder)?;
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    let vault = settings
        .obsidian
        .vaults
        .iter_mut()
        .find(|v| v.id == id)
        .ok_or("That vault isn't approved.")?;
    vault.new_note_folder = folder;
    store.save(&settings)?;
    Ok(obsidian_detect(&settings.obsidian))
}

/// Create an empty note in an approved vault, in the folder set for it in Settings. The page
/// gives only the vault and a name; the path inside the vault it gets back.
#[tauri::command]
fn obsidian_create_note(
    state: tauri::State<'_, AppState>,
    vault: String,
    name: String,
) -> Result<String, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .obsidian;
    let folder = settings
        .vaults
        .iter()
        .find(|v| v.id == vault)
        .map(|v| v.new_note_folder.clone())
        .ok_or("That vault isn't approved.")?;
    obsidian::create_note(&*lock(&state.guard)?, &vault, &folder, &name)
}

/// The favicon of a service's site, as a data URL, for the Connect card.
#[tauri::command]
async fn service_icon(url: String) -> Option<String> {
    service_icon::service_icon(&url).await
}

/// Sign in to Claude Code from the chat (opens the browser); whether it worked.
#[tauri::command]
async fn claude_code_sign_in() -> Result<bool, String> {
    claude_code::sign_in().await
}

#[tauri::command]
fn provider_cancel(state: tauri::State<'_, AppState>, request_id: String) -> Result<(), String> {
    if let Some(cancel) = lock(&state.requests)?.remove(&request_id) {
        cancel.notify_one();
    }
    Ok(())
}

/// Opens the native file picker and copies the chosen files into the chat's attachments
/// folder. The webview never supplies a source path, so it can't read files the user didn't pick.
#[tauri::command]
async fn choose_attachments(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    library: String,
    chat_path: String,
    chat_id: String,
) -> Result<Vec<attachments::AttachmentInfo>, String> {
    let picker = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .set_title("Attach files")
            .blocking_pick_files()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(picked) = picked else {
        return Ok(Vec::new());
    };
    let mut files = Vec::new();
    for p in picked {
        let path = p.into_path().map_err(|e| e.to_string())?;
        files.push(attachments::read_picked(&path)?);
    }
    attachments::store(&*lock(&state.guard)?, &library, &chat_path, &chat_id, files)
}

/// Stores a file the user pasted or dropped into the composer (sent as base64).
#[tauri::command]
fn add_pasted_attachment(
    state: tauri::State<'_, AppState>,
    library: String,
    chat_path: String,
    chat_id: String,
    name: String,
    base64: String,
) -> Result<attachments::AttachmentInfo, String> {
    let file = attachments::decode_pasted(&name, &base64)?;
    let mut stored = attachments::store(
        &*lock(&state.guard)?,
        &library,
        &chat_path,
        &chat_id,
        vec![file],
    )?;
    stored.pop().ok_or_else(|| "Nothing was stored".to_string())
}

/// Reads an attachment of this chat back, base64-encoded, for sending to a provider.
#[tauri::command]
fn read_attachment(
    state: tauri::State<'_, AppState>,
    library: String,
    chat_path: String,
    chat_id: String,
    link: String,
) -> Result<attachments::AttachmentData, String> {
    attachments::read(&*lock(&state.guard)?, &library, &chat_path, &chat_id, &link)
}

/// Takes back an attachment that wasn't sent yet: it moves to the library's `.trash`.
#[tauri::command]
fn remove_attachment(
    state: tauri::State<'_, AppState>,
    library: String,
    chat_path: String,
    chat_id: String,
    link: String,
) -> Result<String, String> {
    attachments::remove(&*lock(&state.guard)?, &library, &chat_path, &chat_id, &link)
}

/// Every artifact the assistant made: in the agent folder and in projects.
#[tauri::command]
fn list_artifacts(state: tauri::State<'_, AppState>) -> Result<artifacts::ArtifactList, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    Ok(artifacts::list(&*lock(&state.guard)?, &settings.libraries))
}

/// The reports in the agent folder's reports folder, for the Artifacts page.
#[tauri::command]
fn list_reports(state: tauri::State<'_, AppState>) -> Result<reports::ReportList, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let agent = settings.extra.get("agentLibrary").and_then(|v| v.as_str());
    let folder = reports::folder_of(
        settings
            .extra
            .get("agentReportsFolder")
            .and_then(|v| v.as_str()),
    );
    Ok(reports::list(
        &*lock(&state.guard)?,
        &settings.libraries,
        agent,
        &folder,
    ))
}

/// Takes an artifact off the Artifacts page: it moves to the library's `.trash`.
#[tauri::command]
fn trash_artifact(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<String, String> {
    artifacts::trash(&*lock(&state.guard)?, &library, &path)
}

/// The floating canvas (a JSON Canvas file), or nothing when no image has been put on it yet.
#[tauri::command]
fn canvas_read(
    state: tauri::State<'_, AppState>,
    library: String,
) -> Result<Option<chats::ChatFile>, String> {
    canvas::read(&*lock(&state.guard)?, &library)
}

/// Saves the canvas; with `expected`, only if it still has that version.
#[tauri::command]
fn canvas_write(
    state: tauri::State<'_, AppState>,
    library: String,
    text: String,
    expected: Option<String>,
) -> Result<chats::WriteOutcome, String> {
    canvas::write(&*lock(&state.guard)?, &library, &text, expected.as_deref())
}

/// Stores an image put on the canvas (sent as base64).
#[tauri::command]
fn canvas_add_image(
    state: tauri::State<'_, AppState>,
    library: String,
    name: String,
    base64: String,
) -> Result<canvas::StoredImage, String> {
    canvas::add_image(&*lock(&state.guard)?, &library, &name, &base64)
}

/// Reads a canvas image back, base64-encoded, to draw it.
#[tauri::command]
fn canvas_read_image(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<attachments::AttachmentData, String> {
    canvas::read_image(&*lock(&state.guard)?, &library, &path)
}

/// Takes an image off the canvas: it moves to the library's `.trash`.
#[tauri::command]
fn canvas_remove_image(
    state: tauri::State<'_, AppState>,
    library: String,
    path: String,
) -> Result<String, String> {
    canvas::remove_image(&*lock(&state.guard)?, &library, &path)
}

/// Ladybird's `WebDriver` program, when the browser tools are on and it can be found: the one
/// the user chose, else the usual place.
fn browser_program(tools: &settings::ToolSettings) -> Option<std::path::PathBuf> {
    if !tools.browser {
        return None;
    }
    if tools.browser_engine == settings::BrowserEngine::Builtin {
        return Some(std::path::PathBuf::from(webkit_browser::PROGRAM));
    }
    effective_browser_program(tools)
}

fn effective_browser_program(tools: &settings::ToolSettings) -> Option<std::path::PathBuf> {
    tools
        .browser_path
        .as_deref()
        .map(std::path::PathBuf::from)
        .filter(|p| browser::is_program(p))
        .or_else(browser::detect_binary)
}

fn browser_ready(tools: &settings::ToolSettings) -> bool {
    browser_program(tools).is_some()
}

/// The program the browser tools would start (the chosen one, else the usual place), or None.
type BuiltinPane = Arc<webkit_browser::WindowPane<tauri::Wry>>;

/// The app says where the browser pane's space is (logical pixels in the window), which shows it.
#[tauri::command]
fn browser_pane_bounds(
    app: tauri::AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    match app.try_state::<BuiltinPane>() {
        Some(pane) => pane.set_bounds(x, y, width, height),
        None => Ok(()),
    }
}

/// The pane was closed, or the screen it was on went away: hide the browser.
#[tauri::command]
fn browser_pane_hide(app: tauri::AppHandle) {
    if let Some(pane) = app.try_state::<BuiltinPane>() {
        pane.hide();
    }
}

#[tauri::command]
fn browser_program_path(state: tauri::State<'_, AppState>) -> Result<Option<String>, String> {
    let tools = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .tools;
    Ok(effective_browser_program(&tools).map(|p| p.display().to_string()))
}

/// Opens the native file picker for Ladybird's `WebDriver` program and saves the choice. The
/// webview never supplies the path: it names a program the app will start.
#[tauri::command]
async fn choose_browser_program(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Option<Settings>, String> {
    let picker = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        picker
            .dialog()
            .file()
            .set_title("Choose Ladybird's WebDriver program")
            .blocking_pick_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    if !browser::is_program(&path) {
        return Err(
            "That isn't a program named WebDriver. In Ladybird.app it is Contents/MacOS/WebDriver."
                .into(),
        );
    }
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings.tools.browser_path = Some(path.display().to_string());
    store.save(&settings)?;
    Ok(Some(settings))
}

/// Tries the saved SearXNG address with one search (Settings' Test button, the chat's setup card).
#[tauri::command]
async fn test_searxng(state: tauri::State<'_, AppState>) -> Result<web_search::Probe, String> {
    let url = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .tools
        .searxng_url;
    Ok(web_search::probe(&url).await)
}

#[tauri::command]
async fn searxng_docker_status() -> searxng_docker::Status {
    searxng_docker::status(searxng_docker::find_docker().as_deref()).await
}

/// Runs SearXNG in Docker for the user and points web search at it (D22). Only the button calls
/// this; it takes no input, so the webview can't choose what runs.
#[tauri::command]
async fn set_up_searxng_docker(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<Settings, String> {
    let docker = searxng_docker::find_docker().ok_or(
        "Docker isn't installed. Install Docker Desktop, or run SearXNG yourself and enter its address.",
    )?;
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let url = searxng_docker::set_up(
        &docker,
        &config,
        true,
        searxng_docker::docker_app().as_deref(),
    )
    .await?;
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings.tools.searxng_url = url;
    settings.tools.web_search = true;
    store.save(&settings)?;
    Ok(settings)
}

/// Whether a tool passes the background commands switch. Only `process_*` tools are held back:
/// starting one needs the switch (and the shell switch), but reading, listing and stopping stay
/// while the chat has one running, so turning the switch off never strands a command.
fn process_tool_shown(name: &str, background: bool, running: bool) -> bool {
    if !name.starts_with("process_") {
        return true;
    }
    if name == background::START_TOOL {
        return background;
    }
    background || running
}

/// The tools the model may use (the shell only once the user turned it on).
/// A chat shown in a small window also gets the tool to close that window.
pub(crate) fn visible_tools<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    chat_key: Option<&str>,
) -> Result<Vec<gate::ToolInfo>, String> {
    let state = app.state::<AppState>();
    let loaded = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let experimental = loaded.experimental;
    let tools_on = loaded.tools;
    let shell = tools_on.shell;
    let background = shell && experimental.background_commands;
    // With the switch off, a chat that still has a command running keeps the tools to read and
    // stop it.
    let running = chat_key.is_some_and(|key| !state.procs.list(key).is_empty());
    let mut tools: Vec<gate::ToolInfo> = state
        .gate
        .list()
        .into_iter()
        .filter(|t| shell || t.name != "run_command")
        .filter(|t| {
            mac_actions::group_of(&t.name)
                .is_none_or(|g| tools_on.mac_actions.get(g).is_some_and(|a| a.on))
        })
        .filter(|t| process_tool_shown(&t.name, background, running))
        .filter(|t| tools_on.web_search || t.name != "web_search")
        .filter(|t| browser_ready(&tools_on) || !t.name.starts_with("browser_"))
        .collect();
    // A coding chat gets the code tools and no note tools; other chats never get code tools.
    let coding = match chat_key {
        // An unreadable coding chat stays one, so it isn't offered your note tools.
        Some(key) => !matches!(
            state.gate.code_folder_of(&*lock(&state.guard)?, key),
            Ok(None)
        ),
        None => false,
    };
    if coding {
        tools.retain(|t| code_folders::tool_allowed(&t.name, state.gate.is_connector(&t.name)));
    } else {
        tools.retain(|t| !code_tools::NAMES.contains(&t.name.as_str()));
    }
    // While opening apps is off, the tool is still listed so the assistant can say where to turn
    // it on, instead of telling the user it can't do such things at all.
    if !tools_on.open_apps_on {
        for t in tools.iter_mut().filter(|t| t.name == open_app::NAME) {
            t.description = open_app::OFF_NOTE.into();
        }
    }
    if chat_key.is_some_and(|key| voice::window_showing(app, key).is_some()) {
        tools.push(voice::close_window_tool());
    }
    tools.extend(connections::tools());
    tools.push(replies::tool());
    Ok(tools)
}

/// The background commands a chat started (the strip under its message box).
#[tauri::command]
fn list_processes(
    state: tauri::State<'_, AppState>,
    chat_key: String,
) -> Vec<background::ProcessInfo> {
    state.procs.list(&chat_key)
}

/// The Stop button on the strip.
#[tauri::command]
fn stop_process(
    state: tauri::State<'_, AppState>,
    chat_key: String,
    id: String,
) -> Result<String, String> {
    state.procs.stop(&chat_key, &id)
}

/// The chat's file was renamed or moved: its background commands follow its new key.
#[tauri::command]
fn move_chat_processes(state: tauri::State<'_, AppState>, from: String, to: String) {
    state.procs.rekey(&from, &to);
}

/// The chat was closed: its background commands end and are forgotten.
#[tauri::command]
fn end_chat_processes(state: tauri::State<'_, AppState>, chat_key: String) {
    state.procs.end_chat(&chat_key);
}

/// The tools the model may use in this chat (each call still goes through the gate).
#[tauri::command]
fn list_tools(
    app: tauri::AppHandle,
    chat_key: Option<String>,
) -> Result<Vec<gate::ToolInfo>, String> {
    visible_tools(&app, chat_key.as_deref())
}

/// The tools Claude Code is offered for this chat right now, which the Behind the scenes tab shows.
#[tauri::command]
fn list_claude_code_tools(app: tauri::AppHandle, chat_key: String) -> Vec<gate::ToolInfo> {
    claude_tools::offered(&app, &chat_key)
}

/// Runs one tool call through the permission gate. Hard limits are checked first in every mode;
/// calls that need the user's decision emit `tool-approval-requested` and wait here. Used for
/// the webview's own tool loop and for Claude Code's calls.
pub(crate) async fn run_tool_call<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: gate::CallRequest,
) -> Result<gate::Outcome, String> {
    // Closing the small window touches nothing but the screen, so it skips the gate.
    if request.name == voice::CLOSE_WINDOW_TOOL {
        return Ok(voice::request_close(app, &request.chat_key));
    }
    // Reply buttons only show on screen; a click sends an ordinary message.
    if request.name == replies::SUGGEST_TOOL {
        return Ok(replies::suggest(&request.input));
    }
    let state = app.state::<AppState>();
    // Listing and offering connections only show something in the chat; the user's click on the
    // Connect card is what adds a server.
    if request.name == connections::LIST_TOOL || request.name == connections::OFFER_TOOL {
        let settings = lock(&state.settings)?
            .load()
            .map_err(|e| e.to_string())?
            .settings;
        let statuses = state.mcp.status();
        let view = connections::View {
            servers: &settings.mcp_servers,
            statuses: &statuses,
            off: &settings.connection_suggestions_off,
        };
        return Ok(if request.name == connections::LIST_TOOL {
            connections::list(&view)
        } else {
            connections::offer(&view, &state.offers, &request.chat_key, &request.input)
        });
    }
    // The chat search tool reads the in-memory index, which is built on first use. Build it
    // here, in the same lock order as the search command, before the gate holds the folders.
    if request.name == chat_search::NAME {
        let store = lock(&state.settings)?;
        let mut guard = lock(&state.guard)?;
        let mut index = lock(&state.search)?;
        if !index.is_built() {
            guard.reopen_all();
            let settings = store.load().map_err(|e| e.to_string())?.settings;
            index.rebuild(&settings, &guard);
        }
    }
    // A chat can limit its tools to some folders (its `folders` list); that is read from the
    // chat's own file here, never taken from the webview.
    let folders = {
        let guard = lock(&state.guard)?;
        libraries::chat_folders_of(&guard, &request.chat_key)
    };
    let env = {
        let store = lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        let usable: Vec<settings::Library> = settings
            .libraries
            .iter()
            .filter(|l| folders.as_ref().is_none_or(|f| f.contains(&l.id)))
            .cloned()
            .collect();
        // Only the tool that puts a page in a project's folder needs to know the projects.
        let projects = if request.name == artifacts::CREATE_TOOL {
            artifacts::project_refs(&usable, &*lock(&state.guard)?)
        } else {
            Vec::new()
        };
        gate::ToolEnv {
            for_view: false,
            projects,
            libraries: usable
                .iter()
                .map(|l| gate::LibraryRef {
                    id: l.id.clone(),
                    label: l.label.clone(),
                })
                .collect(),
            shell_enabled: settings.tools.shell,
            limited: folders.is_some(),
            web_search: settings
                .tools
                .web_search
                .then(|| settings.tools.searxng_url.clone()),
            browser: browser_program(&settings.tools),
            command_patterns: settings.tools.command_patterns.clone(),
            open_apps: settings.tools.open_apps.clone(),
            open_apps_on: settings.tools.open_apps_on,
            open_apps_trusted: settings.tools.open_apps_trusted,
            open_apps_any: settings.tools.open_apps_any,
            mac_on: settings.tools.mac_group_ids(|a| a.on),
            mac_trusted: settings.tools.mac_group_ids(|a| a.on && a.trusted),
            always_allow_commands: settings.experimental.always_allow_commands,
            background_enabled: settings.experimental.background_commands,
            code: None,
            chat_key: String::new(),
            // Chosen in Settings › Libraries; kept with the settings keys this side doesn't model.
            agent_library: settings
                .extra
                .get("agentLibrary")
                .and_then(|v| v.as_str())
                .filter(|id| settings.libraries.iter().any(|l| l.id == *id))
                .map(str::to_string),
        }
    };
    let mut env = env;
    env.chat_key = request.chat_key.clone();
    // A coding chat's calls get a guard that holds only its code folder, so nothing else is
    // within reach. Which folder is read from the chat's own file, never from the webview.
    let code_guard = match code_folders::for_call(app, &request, &mut env).await {
        Ok(guard) => guard,
        Err(why) => {
            return Ok(gate::Outcome::of(
                gate::OutcomeStatus::Error,
                Some(why),
                None,
            ))
        }
    };
    let guard = code_guard.as_ref().unwrap_or(&state.guard);
    let approval_app = app.clone();
    let review_app = app.clone();
    let chat_key = env.chat_key.clone();
    let invocation_id = request.invocation_id.clone();
    // A call refused for reusing an id that is already waiting must not clear the prompt of the
    // call that owns it.
    let duplicate = state.gate.pending_tool(&invocation_id).is_some();
    let outcome = state
        .gate
        .call_reviewed(
            guard,
            &env,
            request,
            move |approval| {
                let _ = approval_app.emit(TOOL_APPROVAL_REQUESTED, approval);
            },
            Some(move |review: gate::ReviewRequest| {
                let _ = review_app.emit(TOOL_REVIEW_REQUESTED, review);
            }),
        )
        .await;
    // Calls from Claude Code have no webview tool loop to clear their prompt when they end (the
    // reply was stopped, the connection dropped), so say so here for every call.
    if !duplicate {
        let _ = app.emit(TOOL_APPROVAL_SETTLED, invocation_id);
    }
    // A page the assistant just made opens beside the chat (the window decides whether to).
    if let Some(made) = artifacts::take_created(&chat_key) {
        if outcome.status == gate::OutcomeStatus::Ok {
            let _ = app.emit(artifacts::CREATED_EVENT, made);
        }
    }
    Ok(outcome)
}

/// Run one tool call through the permission gate (the webview's tool loop).
#[tauri::command]
async fn tool_call(
    app: tauri::AppHandle,
    request: gate::CallRequest,
) -> Result<gate::Outcome, String> {
    run_tool_call(&app, request).await
}

/// A helper's chat takes on what its parent chat approved for internet tools.
#[tauri::command]
fn share_approvals(
    state: tauri::State<'_, AppState>,
    from: String,
    to: String,
) -> Result<(), String> {
    // Only a helper's chat next to the one it came from takes on approvals.
    let is_helper = {
        let guard = lock(&state.guard)?;
        libraries::is_helper_of(&guard, &from, &to)
    };
    if !is_helper {
        return Err("That chat isn't a helper of this one.".into());
    }
    state.gate.inherit_first_use(&from, &to);
    Ok(())
}

/// The user's answer to an approval prompt.
#[tauri::command]
fn answer_tool_approval(
    state: tauri::State<'_, AppState>,
    invocation_id: String,
    allow: bool,
    reason: Option<String>,
    remember: Option<String>,
) -> Result<(), String> {
    // What the prompt offered is read here, never taken from the webview, so an answer can't ask
    // for more than the prompt showed.
    let offers = state
        .gate
        .pending_offers(&invocation_id)
        .unwrap_or_default();
    let mcp_tool = || {
        state
            .gate
            .pending_tool(&invocation_id)
            .and_then(|name| state.mcp.find(&name))
    };
    let (answer, remembered) = gate::parse_answer(&offers, allow, remember.as_deref(), reason)?;
    match remembered {
        gate::Remembered::Nothing => {}
        // A command pattern the gate offered for this command.
        gate::Remembered::Pattern(pattern) => add_command_pattern(&state, &pattern)?,
        // "Always allow this tool in Accept edits" (MCP tools, task 6.3).
        gate::Remembered::AlwaysTool => {
            let (server_id, tool) = mcp_tool().ok_or("That tool isn't available any more")?;
            set_tool_pref(&state, &server_id, &tool, None, Some(true))?;
        }
        // Turn the MCP tool off, which Settings › Permissions undoes.
        gate::Remembered::NeverTool => {
            let (server_id, tool) = mcp_tool().ok_or("That tool isn't available any more")?;
            set_tool_pref(&state, &server_id, &tool, Some(false), Some(false))?;
        }
    }
    state.gate.answer(&invocation_id, answer)
}

/// Saves a command pattern the user chose "Always allow" for. Only the patterns the gate can
/// trust (`gate::command_pattern_for`) are ever offered, and none else is saved.
fn add_command_pattern(state: &AppState, pattern: &str) -> Result<(), String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    if !settings.tools.command_patterns.iter().any(|p| p == pattern) {
        settings.tools.command_patterns.push(pattern.to_string());
        store.save(&settings)?;
    }
    Ok(())
}

/// What the user trusted or turned off for good, for Settings › Permissions.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ApprovalsGiven {
    command_patterns: Vec<String>,
    mcp_always: Vec<McpToolRef>,
    mcp_never: Vec<McpToolRef>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct McpToolRef {
    server_id: String,
    server_name: String,
    tool: String,
}

#[tauri::command]
fn list_approvals(state: tauri::State<'_, AppState>) -> Result<ApprovalsGiven, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let refs = |pick: fn(&settings::McpServerConfig) -> &Vec<String>| {
        settings
            .mcp_servers
            .iter()
            .flat_map(|s| {
                pick(s).iter().map(|tool| McpToolRef {
                    server_id: s.id.clone(),
                    server_name: s.name.clone(),
                    tool: tool.clone(),
                })
            })
            .collect::<Vec<_>>()
    };
    Ok(ApprovalsGiven {
        command_patterns: settings.tools.command_patterns.clone(),
        mcp_always: refs(|s| &s.trusted_tools),
        mcp_never: refs(|s| &s.disabled_tools),
    })
}

/// Takes back a command pattern.
#[tauri::command]
fn remove_command_pattern(
    state: tauri::State<'_, AppState>,
    pattern: String,
) -> Result<(), String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings.tools.command_patterns.retain(|p| *p != pattern);
    store.save(&settings)
}

/// Asks in a native window, which the page can't answer or click for itself, before a setting
/// that lets the assistant do more on this computer is saved. Returns whether you agreed.
async fn confirm_widening(
    app: &tauri::AppHandle,
    title: &str,
    message: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    let dialog = app.clone();
    let title = title.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        dialog
            .dialog()
            .message(message)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Allow".into(),
                "Cancel".into(),
            ))
            .blocking_show()
    })
    .await
    .map_err(|e| e.to_string())
}

/// Adds an app to the list the assistant may open without asking, after you confirm. Returns
/// false when you cancelled.
#[tauri::command]
async fn add_open_app(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    name: String,
) -> Result<bool, String> {
    let name = name.trim().to_string();
    if !open_app::valid_app_name(&name) {
        return Err("Type just the app's name, such as Obsidian".into());
    }
    let listed = |s: &settings::Settings| {
        s.tools
            .open_apps
            .iter()
            .any(|a| a.eq_ignore_ascii_case(&name))
    };
    {
        let store = lock(&state.settings)?;
        if listed(&store.load().map_err(|e| e.to_string())?.settings) {
            return Ok(true);
        }
    }
    let ok = confirm_widening(
        &app,
        "Open this app without asking?",
        format!(
            "The assistant will be able to open {name} without asking you first, in Accept edits and Auto."
        ),
    )
    .await?;
    if !ok {
        return Ok(false);
    }
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    if !listed(&settings) {
        settings.tools.open_apps.push(name);
        store.save(&settings)?;
    }
    Ok(true)
}

/// Whether a new choice for opening apps lets the assistant do more than the saved one.
fn open_apps_widen(old: &settings::ToolSettings, on: bool, trusted: bool, any: bool) -> bool {
    on && (!old.open_apps_on
        || (trusted && !old.open_apps_trusted)
        || (trusted && any && !old.open_apps_any))
}

/// Turns app opening on or off, whether it runs without asking, and whether that is for any app
/// or only the listed ones. Turning it on, letting it run without asking, or choosing any app,
/// asks you first. Returns false when you cancelled.
#[tauri::command]
async fn set_open_apps(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    on: bool,
    trusted: bool,
    any: bool,
) -> Result<bool, String> {
    let (trusted, any) = (on && trusted, on && trusted && any);
    let old = {
        let store = lock(&state.settings)?;
        store.load().map_err(|e| e.to_string())?.settings.tools
    };
    if open_apps_widen(&old, on, trusted, any) {
        let message = if any {
            "The assistant will be able to open any app on this computer without asking you first, in Accept edits and Auto."
        } else if trusted {
            "The assistant will be able to open the apps you list without asking you first, in Accept edits and Auto."
        } else {
            "The assistant will be able to open apps. It will ask you each time."
        };
        if !confirm_widening(&app, "Let the assistant open apps?", message.into()).await? {
            return Ok(false);
        }
    }
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings.tools.open_apps_on = on;
    settings.tools.open_apps_trusted = trusted;
    settings.tools.open_apps_any = any;
    store.save(&settings)?;
    Ok(true)
}

/// Whether a new choice for one group of Mac actions lets the assistant do more than the saved
/// one: turning it on, or letting it run without asking.
fn mac_action_widens(old: settings::MacActionSetting, on: bool, trusted: bool) -> bool {
    on && (!old.on || (trusted && !old.trusted))
}

/// The groups of Mac actions, for Settings.
#[tauri::command]
fn list_mac_action_groups() -> &'static [mac_actions::Group] {
    mac_actions::GROUPS
}

/// Turns one group of Mac actions on or off, and whether it runs without asking. Turning one on,
/// or letting it run without asking, asks you first. Returns false when you cancelled.
#[tauri::command]
async fn set_mac_action(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    group: String,
    on: bool,
    trusted: bool,
) -> Result<bool, String> {
    let Some(info) = mac_actions::GROUPS.iter().find(|g| g.id == group) else {
        return Err(format!("There is no group called {group}"));
    };
    let trusted = on && trusted;
    let old = {
        let store = lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        settings
            .tools
            .mac_actions
            .get(&group)
            .copied()
            .unwrap_or_default()
    };
    if mac_action_widens(old, on, trusted) {
        let message = if trusted {
            format!(
                "The assistant will be able to do this without asking you first, in Accept edits and Auto: {}.",
                info.label
            )
        } else {
            format!(
                "The assistant will be able to use this: {}. {} It still asks first, except where you choose \"Without asking\".",
                info.label, info.description
            )
        };
        if !confirm_widening(&app, "Let the assistant do this?", message).await? {
            return Ok(false);
        }
    }
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings
        .tools
        .mac_actions
        .insert(group, settings::MacActionSetting { on, trusted });
    store.save(&settings)?;
    Ok(true)
}

/// Takes an app off that list.
#[tauri::command]
fn remove_open_app(state: tauri::State<'_, AppState>, name: String) -> Result<(), String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings
        .tools
        .open_apps
        .retain(|a| !a.eq_ignore_ascii_case(&name));
    store.save(&settings)
}

/// The AI reviewer's verdict for a call waiting on review (Auto, task 7.2): "allow", "deny" or
/// anything else for ask. Only settles a call Rust sent for review; it can't answer a prompt.
#[tauri::command]
fn answer_tool_review(
    state: tauri::State<'_, AppState>,
    invocation_id: String,
    decision: String,
    reason: Option<String>,
) -> Result<(), String> {
    state
        .gate
        .answer_review(&invocation_id, gate::ReviewAnswer::parse(&decision, reason))
}

/// The user chose Auto for a chat: if it had switched to Manual after too many reviewer denials,
/// Auto applies again with a fresh run of denials (task 7.4). Returns whether it had fallen back.
#[tauri::command]
fn resume_auto(state: tauri::State<'_, AppState>, chat_key: String) -> bool {
    let fell = state.gate.fell_back(&chat_key);
    state.gate.resume_auto(&chat_key);
    fell
}

/// The native dialog that must be confirmed before Bypass applies to a chat (D5).
pub const BYPASS_TITLE: &str = "Turn on Bypass for this chat?";
pub const BYPASS_WARNING: &str = "In Bypass mode the assistant creates, edits, moves and deletes \
     notes, runs commands and uses MCP tools, without asking you first.\n\nThe hard limits still \
     apply: nothing outside your approved folders, never .obsidian. Bypass lasts until you turn \
     it off or quit the app.";

/// Turn Bypass on for one chat, for this session, after the user confirms in a native dialog
/// (D5). The webview can ask for it but can't answer the dialog, so it can't turn Bypass on alone.
#[tauri::command]
async fn enable_bypass(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    chat_key: String,
) -> Result<bool, String> {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    let dialog = app.clone();
    let confirmed = tauri::async_runtime::spawn_blocking(move || {
        dialog
            .dialog()
            .message(BYPASS_WARNING)
            .title(BYPASS_TITLE)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Turn on Bypass".into(),
                "Cancel".into(),
            ))
            .blocking_show()
    })
    .await
    .map_err(|e| e.to_string())?;
    if confirmed {
        state.gate.confirm_bypass(&chat_key);
    }
    Ok(confirmed)
}

#[tauri::command]
fn disable_bypass(state: tauri::State<'_, AppState>, chat_key: String) {
    state.gate.revoke_bypass(&chat_key);
}

#[tauri::command]
fn bypass_enabled(state: tauri::State<'_, AppState>, chat_key: String) -> bool {
    state.gate.bypass_confirmed(&chat_key)
}

// ── MCP servers (task 6.1) ───────────────────────────────────────────────────────────────

/// A server's environment values and headers, from the secret store.
fn mcp_secrets(secrets: &SecretStore, id: &str) -> mcp::McpSecrets {
    secrets
        .get(&mcp::env_key(id))
        .ok()
        .flatten()
        .map(|json| mcp::McpSecrets::from_json(&json))
        .unwrap_or_default()
}

fn store_mcp_secrets(
    secrets: &SecretStore,
    id: &str,
    values: &mcp::McpSecrets,
) -> Result<(), String> {
    if values.is_empty() {
        secrets.delete(&mcp::env_key(id))
    } else {
        let json = serde_json::to_string(values).map_err(|e| e.to_string())?;
        secrets.set(&mcp::env_key(id), &json)
    }
}

/// The secret store, for the OAuth code that refreshes tokens on its own.
struct AppSecrets(tauri::AppHandle);

impl mcp_oauth::SecretAccess for AppSecrets {
    fn get(&self, name: &str) -> Option<String> {
        self.0.state::<AppState>().secrets.get(name).ok().flatten()
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        self.0.state::<AppState>().secrets.set(name, value)
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        self.0.state::<AppState>().secrets.delete(name)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct McpServerView {
    #[serde(flatten)]
    config: settings::McpServerConfig,
    status: Option<mcp::ServerStatus>,
}

fn mcp_view(state: &AppState) -> Result<Vec<McpServerView>, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let status = state.mcp.status();
    Ok(settings
        .mcp_servers
        .into_iter()
        .map(|config| {
            let status = status.iter().find(|s| s.id == config.id).cloned();
            McpServerView { config, status }
        })
        .collect())
}

#[tauri::command]
fn list_mcp_servers(state: tauri::State<'_, AppState>) -> Result<Vec<McpServerView>, String> {
    mcp_view(&state)
}

/// Add a server. Its environment values and header values go to the secret store; then it is
/// started (or reached, for a URL).
#[tauri::command]
async fn add_mcp_server(
    state: tauri::State<'_, AppState>,
    input: mcp::ServerInput,
) -> Result<Vec<McpServerView>, String> {
    add_server(&state, input).await
}

async fn add_server(
    state: &AppState,
    input: mcp::ServerInput,
) -> Result<Vec<McpServerView>, String> {
    let values = mcp::McpSecrets {
        env: input.env.clone().unwrap_or_default(),
        headers: input.headers.clone().unwrap_or_default(),
    };
    let id = mcp::new_server_id();
    let config = mcp::build_config(
        &id,
        &input,
        values.env.keys().cloned().collect(),
        values.headers.keys().cloned().collect(),
    )?;
    // Checked before anything is stored: a name already in use would leave this one with no tools.
    {
        let store = lock(&state.settings)?;
        let settings = store.load().map_err(|e| e.to_string())?.settings;
        mcp::check_unique_name(&settings.mcp_servers, &id, &config.name)?;
    }
    store_mcp_secrets(&state.secrets, &id, &values)?;
    {
        let store = lock(&state.settings)?;
        let mut settings = store.load().map_err(|e| e.to_string())?.settings;
        settings.mcp_servers.push(config.clone());
        if let Err(e) = store.save(&settings) {
            let _ = state.secrets.delete(&mcp::env_key(&id));
            return Err(e);
        }
    }
    state.mcp.connect(&config, &values).await;
    mcp_view(state)
}

/// Edit a server; without `env` or `headers`, the stored values stay. Then it is restarted.
#[tauri::command]
async fn update_mcp_server(
    state: tauri::State<'_, AppState>,
    id: String,
    input: mcp::ServerInput,
) -> Result<Vec<McpServerView>, String> {
    update_server(&state, id, input).await
}

async fn update_server(
    state: &AppState,
    id: String,
    input: mcp::ServerInput,
) -> Result<Vec<McpServerView>, String> {
    let (config, values) = {
        let store = lock(&state.settings)?;
        let mut settings = store.load().map_err(|e| e.to_string())?.settings;
        mcp::check_unique_name(&settings.mcp_servers, &id, input.name.trim())?;
        let slot = settings
            .mcp_servers
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| format!("There is no MCP server \"{id}\""))?;
        let stored = mcp_secrets(&state.secrets, &id);
        let old_url = slot.url.clone();
        let (config, values) = mcp::apply_update(slot, &input, stored)?;
        if config.url != old_url {
            // Tokens belong to the address they were issued for.
            state.secrets.delete(&mcp_oauth::oauth_key(&id))?;
        }
        store_mcp_secrets(&state.secrets, &id, &values)?;
        *slot = config.clone();
        store.save(&settings)?;
        (config, values)
    };
    state.mcp.connect(&config, &values).await;
    mcp_view(state)
}

#[tauri::command]
fn remove_mcp_server(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<McpServerView>, String> {
    {
        let store = lock(&state.settings)?;
        let mut settings = store.load().map_err(|e| e.to_string())?.settings;
        let before = settings.mcp_servers.len();
        settings.mcp_servers.retain(|s| s.id != id);
        if settings.mcp_servers.len() == before {
            return Err(format!("There is no MCP server \"{id}\""));
        }
        store.save(&settings)?;
    }
    state.mcp.forget(&id);
    state.secrets.delete(&mcp_oauth::oauth_key(&id))?;
    state.secrets.delete(&mcp_oauth::client_key(&id))?;
    state.secrets.delete(&mcp::env_key(&id))?;
    mcp_view(&state)
}

#[tauri::command]
async fn reconnect_mcp_server(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<McpServerView>, String> {
    let config = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .mcp_servers
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| format!("There is no MCP server \"{id}\""))?;
    let values = mcp_secrets(&state.secrets, &id);
    state.mcp.connect(&config, &values).await;
    mcp_view(&state)
}

/// Sign in to a server reached by URL: opens its sign-in page in the browser, waits for the
/// redirect, then reconnects with the saved tokens.
#[tauri::command]
async fn sign_in_mcp_server(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
    client: Option<mcp_oauth::PresetClient>,
) -> Result<Vec<McpServerView>, String> {
    let config = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .mcp_servers
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| format!("There is no MCP server \"{id}\""))?;
    let url = config
        .url
        .clone()
        .ok_or("Only a server reached by URL can be signed in to")?;
    let access = state
        .mcp
        .secret_access()
        .ok_or("The secret store isn't ready yet")?;
    mcp_oauth::sign_in(access, &id, &url, client, |page| {
        let page = links::checked_link(page)?;
        links::open(&app, &page).map_err(|e| format!("Couldn't open the browser: {e}"))
    })
    .await?;
    let values = mcp_secrets(&state.secrets, &id);
    state.mcp.connect(&config, &values).await;
    mcp_view(&state)
}

/// Whether Interfacer may read your calendars (macOS): "full-access", "denied", "not-determined"...
#[tauri::command]
fn calendar_access_status() -> &'static str {
    calendar_access::status()
}

/// Asks macOS to let Interfacer read your calendars (it shows its dialog the first time) and says
/// where that stands. Runs off the main thread, because it waits for you to answer.
#[tauri::command]
async fn request_calendar_access() -> Result<&'static str, String> {
    tauri::async_runtime::spawn_blocking(calendar_access::request)
        .await
        .map_err(|e| e.to_string())
}

/// Opens System Settings at Privacy & Security › Calendars.
#[tauri::command]
fn open_calendar_privacy_settings() -> Result<(), String> {
    calendar_access::open_privacy_settings()
}

/// Stops a sign-in that is waiting for the browser (the Connect card's Cancel).
#[tauri::command]
fn cancel_mcp_sign_in(id: String) {
    mcp_oauth::cancel(&id);
}

/// A catalog service that signs in with a device code, and its registered app.
fn device_entry(id: &str) -> Result<(connections::Entry, device_auth::DeviceConfig), String> {
    let entry = connections::catalog()
        .into_iter()
        .find(|e| e.id == id)
        .ok_or_else(|| format!("There's no service \"{id}\" to connect"))?;
    let cfg = entry
        .device()
        .ok_or_else(|| format!("{} doesn't sign in with a code", entry.name))?;
    Ok((entry, cfg))
}

/// Device sign-in, step 1: get a code from the service and open its page in the browser. The
/// card shows the code; `device_sign_in_finish` waits for the user to enter it.
#[tauri::command]
async fn device_sign_in_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<device_auth::Shown, String> {
    let (_, cfg) = device_entry(&id)?;
    let started = device_auth::start(&state.http, &cfg).await?;
    let shown = device_auth::Shown::from(&started);
    let page = links::checked_link(&shown.verification_uri)?;
    let previous = lock(&state.device)?.insert(
        id,
        DeviceSignIn {
            started,
            cancel: Arc::new(tokio::sync::Notify::new()),
        },
    );
    if let Some(previous) = previous {
        previous.cancel.notify_one();
    }
    links::open(&app, &page).map_err(|e| format!("Couldn't open the browser: {e}"))?;
    Ok(shown)
}

/// Device sign-in, step 2: wait until the user approves, then save the token as the server's
/// header (it never leaves Rust) and connect, adding the server if it isn't there yet.
#[tauri::command]
async fn device_sign_in_finish(
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<Vec<McpServerView>, String> {
    let (entry, cfg) = device_entry(&id)?;
    let (started, cancel) = {
        let waiting = lock(&state.device)?;
        let w = waiting.get(&id).ok_or("Start the sign-in first")?;
        (w.started.clone(), w.cancel.clone())
    };
    let http = state.http.clone();
    let device_code = started.device_code.clone();
    let result = device_auth::wait_for_token(
        &started,
        cancel.clone(),
        std::time::Duration::from_secs(1),
        || {
            let (http, cfg, code) = (http.clone(), cfg.clone(), device_code.clone());
            async move { device_auth::poll_once(&http, &cfg, &code).await }
        },
    )
    .await;
    {
        let mut waiting = lock(&state.device)?;
        if waiting
            .get(&id)
            .is_some_and(|w| Arc::ptr_eq(&w.cancel, &cancel))
        {
            waiting.remove(&id);
        }
    }
    let token = result?;
    let (header, prefix) = entry.token_header();
    let input = mcp::ServerInput {
        name: entry.name.clone(),
        command: String::new(),
        args: Vec::new(),
        env: None,
        url: entry.url.clone(),
        headers: Some(std::collections::BTreeMap::from([(
            header,
            format!("{prefix}{token}"),
        )])),
        enabled: true,
    };
    let existing = {
        let settings = lock(&state.settings)?
            .load()
            .map_err(|e| e.to_string())?
            .settings;
        connections::saved_id(&entry, &settings.mcp_servers)
    };
    match existing {
        Some(server) => update_server(&state, server, input).await,
        None => add_server(&state, input).await,
    }
}

/// Stop waiting for a device sign-in (the card's Cancel).
#[tauri::command]
fn device_sign_in_cancel(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    if let Some(waiting) = lock(&state.device)?.remove(&id) {
        waiting.cancel.notify_one();
    }
    Ok(())
}

/// "Don't suggest this" on a Connect card: the assistant won't offer this service again
/// (it still can when the user asks for it).
#[tauri::command]
fn stop_connection_suggestion(state: tauri::State<'_, AppState>, id: String) -> Result<(), String> {
    if !connections::catalog().iter().any(|e| e.id == id) {
        return Err(format!("There's no service \"{id}\" to connect"));
    }
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    if !settings.connection_suggestions_off.contains(&id) {
        settings.connection_suggestions_off.push(id);
        store.save(&settings)?;
    }
    Ok(())
}

/// The Tasks view's choices: where new tasks go, which sources and repositories or teams are
/// hidden, and whether the checklist is kept in step with Task App. Each one given replaces the stored value. Plain settings updates leave them alone.
#[tauri::command]
fn save_task_view(
    state: tauri::State<'_, AppState>,
    add_to: Option<String>,
    hidden_sources: Option<Vec<String>>,
    hidden_scopes: Option<Vec<String>>,
    checklist_sync: Option<bool>,
) -> Result<(), String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    if let Some(value) = add_to {
        settings
            .extra
            .insert("taskAddTo".into(), serde_json::Value::String(value));
    }
    if let Some(list) = hidden_sources {
        settings
            .extra
            .insert("taskSourcesHidden".into(), serde_json::json!(list));
    }
    if let Some(list) = hidden_scopes {
        settings
            .extra
            .insert("taskScopesHidden".into(), serde_json::json!(list));
    }
    if let Some(on) = checklist_sync {
        settings
            .extra
            .insert("taskChecklistSync".into(), serde_json::Value::Bool(on));
    }
    store.save(&settings)
}

/// Which calendars Home and the floating window leave out. Plain settings updates leave it alone.
#[tauri::command]
fn save_hidden_calendars(
    state: tauri::State<'_, AppState>,
    hidden: Vec<String>,
) -> Result<(), String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings
        .extra
        .insert("calendarsHidden".into(), serde_json::json!(hidden));
    store.save(&settings)
}

/// The folder a Connect card asks for (the Task App's), picked in the native dialog.
#[tauri::command]
async fn pick_connection_folder(
    app: tauri::AppHandle,
    title: String,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().set_title(title).blocking_pick_folder()
    })
    .await
    .map_err(|e| e.to_string())?;
    match picked {
        None => Ok(None),
        Some(p) => Ok(Some(
            p.into_path()
                .map_err(|e| e.to_string())?
                .to_string_lossy()
                .into_owned(),
        )),
    }
}

/// Save one MCP tool's switches in settings and apply them to the running server.
fn set_tool_pref(
    state: &AppState,
    server_id: &str,
    tool: &str,
    enabled: Option<bool>,
    trusted: Option<bool>,
) -> Result<(), String> {
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    let server = settings
        .mcp_servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| format!("There is no MCP server \"{server_id}\""))?;
    let set = |list: &mut Vec<String>, on: bool| {
        list.retain(|t| t != tool);
        if on {
            list.push(tool.to_string());
        }
    };
    if let Some(e) = enabled {
        set(&mut server.disabled_tools, !e);
    }
    if let Some(t) = trusted {
        set(&mut server.trusted_tools, t);
    }
    store.save(&settings)?;
    state.mcp.set_tool(server_id, tool, enabled, trusted);
    Ok(())
}

/// Turn one MCP tool on or off, or take back (or give) "always allow in Accept edits".
#[tauri::command]
fn set_mcp_tool(
    state: tauri::State<'_, AppState>,
    server_id: String,
    tool: String,
    enabled: Option<bool>,
    trusted: Option<bool>,
) -> Result<Vec<McpServerView>, String> {
    set_tool_pref(&state, &server_id, &tool, enabled, trusted)?;
    mcp_view(&state)
}

/// Look for MCP servers in Claude Desktop, Claude Code, Cursor, Windsurf and VS Code. Only the
/// names of their environment variables and headers are returned; the values stay here until
/// the user imports the server.
#[tauri::command]
fn scan_mcp_imports(state: tauri::State<'_, AppState>) -> Result<mcp_import::Scan, String> {
    let home = std::env::var("HOME").map_err(|_| "No home folder".to_string())?;
    let existing = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .mcp_servers;
    let (scan, found) = mcp_import::scan(std::path::Path::new(&home), &existing);
    *lock(&state.mcp_found)? = found;
    Ok(scan)
}

/// The agent folder's library id: the chosen one, if it is still a library.
fn agent_library_id(state: &AppState) -> Result<String, String> {
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    settings
        .extra
        .get("agentLibrary")
        .and_then(|v| v.as_str())
        .filter(|id| settings.libraries.iter().any(|l| l.id == *id))
        .map(str::to_string)
        .ok_or_else(|| "Choose an agent folder first".to_string())
}

fn home_folder() -> Result<std::path::PathBuf, String> {
    std::env::var("HOME")
        .map(std::path::PathBuf::from)
        .map_err(|_| "No home folder".to_string())
}

/// Skills and memory other tools have, to import into the agent folder. Only lists them.
#[tauri::command]
async fn scan_agent_import(app: tauri::AppHandle) -> Result<agent_import::Scan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let library = agent_library_id(&state)?;
        Ok(agent_import::scan(&home_folder()?, &state.guard, &library))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Copy the skills the user picked (by id from the scan) into the agent folder.
#[tauri::command]
async fn import_agent_skills(
    app: tauri::AppHandle,
    ids: Vec<String>,
) -> Result<Vec<agent_import::Imported>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let library = agent_library_id(&state)?;
        Ok(agent_import::import_skills(
            &home_folder()?,
            &state.guard,
            &library,
            &ids,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What "Check setup" needs from the file system and the OS: whether each library's folder is
/// there and can be read and written, the versions, and the usage log's size. Looks only.
#[tauri::command]
async fn doctor_probe(app: tauri::AppHandle) -> Result<doctor::Probe, String> {
    let state = app.state::<AppState>();
    let libraries: Vec<(String, std::path::PathBuf)> = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .libraries
        .iter()
        .map(|l| (l.id.clone(), std::path::PathBuf::from(&l.path)))
        .collect();
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let version = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || doctor::Probe {
        app_version: version,
        os: doctor::os_name(),
        libraries: libraries
            .iter()
            .map(|(id, path)| doctor::probe_library(id, path))
            .collect(),
        usage_log_bytes: doctor::usage_log_bytes(&dir),
    })
    .await
    .map_err(|e| e.to_string())
}

/// Adds one model call to the local usage log (tokens only; see usage.rs). Failing to log never
/// matters to the caller.
#[tauri::command]
fn record_usage(
    app: tauri::AppHandle,
    provider: String,
    model: String,
    input: Option<u64>,
    output: Option<u64>,
    purpose: String,
) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    usage::record(&dir, now, &provider, &model, input, output, &purpose)
}

/// Totals for today, the last 7 and 30 days, and each of the last 30 days. `starts` are the
/// page's local midnights (31 of them), so days end at the user's midnight.
#[tauri::command]
async fn usage_summary(app: tauri::AppHandle, starts: Vec<u64>) -> Result<usage::Summary, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || usage::summary(&dir, &starts))
        .await
        .map_err(|e| e.to_string())?
}

/// Turn the usage log on or off.
#[tauri::command]
fn set_usage_log(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    usage::set_enabled(&dir, on)
}

/// Delete everything in the usage log.
#[tauri::command]
fn clear_usage_log(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    usage::clear(&dir)
}

/// Whether Claude Code has a subscription sign-in, and for which plan. Asks nothing of Anthropic.
#[tauri::command]
async fn claude_plan_sign_in() -> Result<Option<plan_limits::SignIn>, String> {
    plan_limits::sign_in().await
}

/// How much of your Claude plan is used (see plan_limits.rs). `None` without a subscription
/// sign-in in Claude Code.
#[tauri::command]
async fn claude_plan_limits() -> Result<Option<plan_limits::PlanLimits>, String> {
    plan_limits::fetch().await
}

/// The Code page is in the main window only, and session text can hold anything, so no other
/// window may ask for it.
fn code_chats_root(window: &tauri::Window) -> Result<PathBuf, String> {
    if window.label() != "main" {
        return Err("Code chats are only shown in the main window.".into());
    }
    code_chats::projects_dir().ok_or_else(|| "Couldn't find your home folder.".into())
}

/// Home lists code chats in its Needs you widget, so it may see which there are and what they
/// are doing, and open one in the app you chose. Reading what was said, and every change, stays
/// with the main window.
fn may_list_code_chats(label: &str) -> bool {
    label == "main" || label == home::LABEL
}

fn code_chats_listing_root(window: &tauri::Window) -> Result<PathBuf, String> {
    if !may_list_code_chats(window.label()) {
        return Err("Code chats aren't shown in this window.".into());
    }
    code_chats::projects_dir().ok_or_else(|| "Couldn't find your home folder.".into())
}

/// Where the pins and projects you give code chats are kept.
fn code_chat_marks_file(window: &tauri::Window) -> Result<PathBuf, String> {
    code_chats_root(window)?;
    let dir = window.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("code-chats.json"))
}

#[tauri::command]
async fn code_chats_marks(
    window: tauri::Window,
) -> Result<std::collections::HashMap<String, code_chats::Mark>, String> {
    code_chats_listing_root(&window)?;
    let dir = window.path().app_config_dir().map_err(|e| e.to_string())?;
    let file = dir.join("code-chats.json");
    tauri::async_runtime::spawn_blocking(move || code_chats::marks(&file))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn code_chats_mark(
    window: tauri::Window,
    id: String,
    mark: code_chats::Mark,
) -> Result<(), String> {
    let file = code_chat_marks_file(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::set_mark(&file, &id, mark))
        .await
        .map_err(|e| e.to_string())?
}

/// Your Claude Code sessions, newest first (see code_chats.rs).
#[tauri::command]
async fn code_chats_list(window: tauri::Window) -> Result<Vec<code_chats::Summary>, String> {
    let root = code_chats_listing_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::list(&root))
        .await
        .map_err(|e| e.to_string())
}

/// The latest messages of one session, or those before `before`.
#[tauri::command]
async fn code_chats_read(
    window: tauri::Window,
    id: String,
    before: Option<usize>,
) -> Result<code_chats::Session, String> {
    let root = code_chats_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::read(&root, &id, before))
        .await
        .map_err(|e| e.to_string())?
}

/// Continues a session in the Claude app or a terminal. You pressed the button.
#[tauri::command]
async fn code_chats_open(
    window: tauri::Window,
    id: String,
    target: code_chats::Target,
) -> Result<(), String> {
    let root = code_chats_listing_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::open(&root, &id, target))
        .await
        .map_err(|e| e.to_string())?
}

/// The sessions with a message holding every word of the query.
#[tauri::command]
async fn code_chats_search(
    window: tauri::Window,
    query: String,
) -> Result<Vec<code_chats::Hit>, String> {
    let root = code_chats_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::search(&root, &query))
        .await
        .map_err(|e| e.to_string())
}

/// When each idle session last finished working.
#[tauri::command]
async fn code_chats_finished(
    window: tauri::Window,
) -> Result<std::collections::HashMap<String, i64>, String> {
    let root = code_chats_listing_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::finished(&root))
        .await
        .map_err(|e| e.to_string())
}

/// The finished sessions whose last reply asks you something.
#[tauri::command]
async fn code_chats_asking(window: tauri::Window) -> Result<Vec<String>, String> {
    let root = code_chats_listing_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::asking(&root))
        .await
        .map_err(|e| e.to_string())
}

/// Which sessions are running now, and what each is doing.
#[tauri::command]
async fn code_chats_status(
    window: tauri::Window,
) -> Result<std::collections::HashMap<String, String>, String> {
    let root = code_chats_listing_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::statuses(&root))
        .await
        .map_err(|e| e.to_string())
}

/// Starts a new session in a folder you chose, in the Claude app or a terminal.
#[tauri::command]
async fn code_chats_new(
    window: tauri::Window,
    folder: String,
    target: code_chats::Target,
) -> Result<(), String> {
    code_chats_root(&window)?;
    tauri::async_runtime::spawn_blocking(move || code_chats::start_new(&folder, target))
        .await
        .map_err(|e| e.to_string())?
}

/// The skills in a GitHub repository or folder the user pasted. Only lists them.
#[tauri::command]
async fn skill_hub_find(app: tauri::AppHandle, input: String) -> Result<skill_hub::Found, String> {
    let state = app.state::<AppState>();
    let library = agent_library_id(&state)?;
    skill_hub::find(&input, &state.guard, &library).await
}

/// A skill's SKILL.md as it would be installed, for the preview.
#[tauri::command]
async fn skill_hub_text(
    repository: String,
    commit: String,
    path: String,
) -> Result<String, String> {
    skill_hub::skill_text(&repository, &commit, &path).await
}

/// Install the skills the user picked from the last listing, at the commit it showed.
#[tauri::command]
async fn skill_hub_install(
    app: tauri::AppHandle,
    repository: String,
    git_ref: Option<String>,
    commit: String,
    paths: Vec<String>,
) -> Result<Vec<agent_import::Imported>, String> {
    let state = app.state::<AppState>();
    let library = agent_library_id(&state)?;
    skill_hub::install(
        &repository,
        git_ref,
        &commit,
        &paths,
        &state.guard,
        &library,
    )
    .await
}

/// Where an installed skill came from, when it was installed from GitHub.
#[tauri::command]
fn skill_hub_source(
    state: tauri::State<'_, AppState>,
    library: String,
    folder: String,
) -> Result<Option<skill_hub::SourceInfo>, String> {
    skill_hub::source_info(&*lock(&state.guard)?, &library, &folder)
}

/// Ask GitHub whether an installed skill has a newer version, and whether it was changed here.
#[tauri::command]
async fn skill_hub_check(
    app: tauri::AppHandle,
    library: String,
    folder: String,
) -> Result<skill_hub::UpdateStatus, String> {
    let state = app.state::<AppState>();
    skill_hub::check_update(&state.guard, &library, &folder).await
}

/// Replace an installed skill with the newest version, if nothing in it was changed here.
#[tauri::command]
async fn skill_hub_update(
    app: tauri::AppHandle,
    library: String,
    folder: String,
    commit: String,
) -> Result<String, String> {
    let state = app.state::<AppState>();
    skill_hub::update(&state.guard, &library, &folder, &commit).await
}

/// The text of a memory file from the scan, for the assistant to merge into its memory.
#[tauri::command]
async fn read_agent_import_memory(id: String) -> Result<agent_import::MemoryText, String> {
    tauri::async_runtime::spawn_blocking(move || agent_import::read_memory(&home_folder()?, &id))
        .await
        .map_err(|e| e.to_string())?
}

/// Add the servers the user picked on the confirmation screen, and start them.
#[tauri::command]
async fn import_mcp_servers(
    state: tauri::State<'_, AppState>,
    ids: Vec<String>,
) -> Result<Vec<McpServerView>, String> {
    let picked = mcp_import::pick(&*lock(&state.mcp_found)?, &ids)?;
    {
        let store = lock(&state.settings)?;
        let mut settings = store.load().map_err(|e| e.to_string())?.settings;
        for (config, values) in &picked {
            store_mcp_secrets(&state.secrets, &config.id, values)?;
            settings.mcp_servers.push(config.clone());
        }
        store.save(&settings)?;
    }
    lock(&state.mcp_found)?.clear();
    for (config, values) in &picked {
        state.mcp.connect(config, values).await;
    }
    mcp_view(&state)
}

/// Stop a call that is waiting for approval; it ends as cancelled.
#[tauri::command]
fn cancel_tool_call(state: tauri::State<'_, AppState>, invocation_id: String) {
    state.gate.cancel(&invocation_id);
}

/// Opens a link from a message in the system browser (or mail app). The webview gets no opener
/// permission of its own; this command checks the link first.
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let url = links::checked_link(&url)?;
    links::open(&app, &url).map_err(|e| format!("Couldn't open the link: {e}"))
}

/// What a start of the app asks for, read from its command line.
#[cfg(any(target_os = "linux", test))]
#[derive(Debug, PartialEq, Eq)]
enum StartRequest {
    /// Open or close the launcher (`--launcher`).
    Launcher,
    /// Open or close the floating window on its notes view (`--note`).
    Note,
    /// Start dictating, or send what was heard (`--dictate`).
    Dictate,
    /// Run without showing a window (`--hidden`), for starting at login.
    Hidden,
    /// Show the main window.
    Window,
}

#[cfg(any(target_os = "linux", test))]
fn start_request(args: &[String]) -> StartRequest {
    let has = |flag: &str| args.iter().skip(1).any(|a| a == flag);
    if has("--launcher") {
        StartRequest::Launcher
    } else if has("--note") {
        StartRequest::Note
    } else if has("--dictate") {
        StartRequest::Dictate
    } else if has("--hidden") {
        StartRequest::Hidden
    } else {
        StartRequest::Window
    }
}

/// Closes Home (Esc or its close button).
#[tauri::command]
fn home_close(app: tauri::AppHandle) {
    home::close(&app);
}

/// Keeps Home open while a sign-in waits on your browser. Only Home itself can ask.
#[tauri::command]
fn home_hold(app: tauri::AppHandle, window: tauri::WebviewWindow, hold: bool) {
    if window.label() == home::LABEL {
        home::hold(&app, hold);
    }
}

/// Hides the launcher (Esc, or after an app opens).
#[tauri::command]
fn launcher_hide(app: tauri::AppHandle) {
    launcher::hide(&app);
}

/// Fits the launcher's height to its search box and results.
#[tauri::command]
fn launcher_set_height(app: tauri::AppHandle, height: f64) {
    launcher::set_height(&app, height);
}

/// Installed apps that match what you typed in the floating window's search.
#[tauri::command]
async fn search_apps(query: String) -> Result<Vec<apps::AppEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || apps::search(&query))
        .await
        .map_err(|e| format!("Couldn't search apps: {e}"))
}

/// System actions (shut down, log out, settings pages) that match what you typed in the launcher.
#[tauri::command]
async fn search_system_actions(query: String) -> Result<Vec<system_actions::SystemAction>, String> {
    tauri::async_runtime::spawn_blocking(move || system_actions::search(&query))
        .await
        .map_err(|e| format!("Couldn't search system actions: {e}"))
}

/// Runs one of the actions `search_system_actions` offers; any other id is refused.
#[tauri::command]
async fn run_system_action(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || system_actions::run(&id))
        .await
        .map_err(|e| format!("Couldn't run the action: {e}"))?
}

/// An installed app's icon as a PNG data URL, or none if it has no icon file to read.
#[tauri::command]
async fn app_icon(app: tauri::AppHandle, path: String) -> Result<Option<String>, String> {
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("app-icons");
    tauri::async_runtime::spawn_blocking(move || apps::icon(&cache, &path))
        .await
        .map_err(|e| format!("Couldn't read the icon: {e}"))?
}

/// Opens an installed app chosen from the search results.
#[tauri::command]
async fn open_app(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || apps::open(&path))
        .await
        .map_err(|e| format!("Couldn't open the app: {e}"))?
}

fn launcher_settings(
    state: &tauri::State<'_, AppState>,
) -> Result<launcher_extras::LauncherSettings, String> {
    let store = lock(&state.settings)?;
    let loaded = store
        .load()
        .map_err(|e| format!("Couldn't read settings: {e}"))?;
    Ok(loaded.settings.launcher)
}

fn library_roots(state: &tauri::State<'_, AppState>) -> Result<Vec<PathBuf>, String> {
    let store = lock(&state.settings)?;
    let settings = store.load().map_err(|e| e.to_string())?.settings;
    Ok(settings
        .libraries
        .iter()
        .map(|l| PathBuf::from(&l.path))
        .collect())
}

/// Notes (Markdown files that aren't chats) whose name matches.
#[tauri::command(async)]
fn launcher_search_notes(
    state: tauri::State<'_, AppState>,
    query: String,
) -> Result<Vec<launcher_extras::FileHit>, String> {
    Ok(launcher_extras::search_notes(
        library_roots(&state)?,
        &query,
    ))
}

#[tauri::command]
async fn launcher_open_note(state: tauri::State<'_, AppState>, path: String) -> Result<(), String> {
    let roots = library_roots(&state)?;
    tauri::async_runtime::spawn_blocking(move || launcher_extras::open_note(&roots, &path))
        .await
        .map_err(|e| format!("Couldn't open the note: {e}"))?
}

/// Shows a chat found in the launcher in the main window.
#[tauri::command]
fn launcher_open_chat(app: tauri::AppHandle, chat_key: String) -> Result<(), String> {
    voice::show_main(&app, Some(&chat_key))
}

/// Files in your home folder whose name matches; nothing while file search is off.
#[tauri::command(async)]
fn launcher_search_files(
    state: tauri::State<'_, AppState>,
    query: String,
) -> Result<Vec<launcher_extras::FileHit>, String> {
    if !launcher_settings(&state)?.file_search {
        launcher_extras::forget_files();
        return Ok(Vec::new());
    }
    let roots = library_roots(&state)?;
    Ok(launcher_extras::search_files(&roots, &query))
}

#[tauri::command]
async fn launcher_open_file(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || launcher_extras::open_found_file(&path))
        .await
        .map_err(|e| format!("Couldn't open the file: {e}"))?
}

/// Searches a saved quicklink for the words typed after its keyword.
#[tauri::command]
async fn open_quicklink(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    keyword: String,
    query: String,
) -> Result<(), String> {
    let link = launcher_settings(&state)?
        .quicklinks
        .into_iter()
        .find(|l| l.keyword.eq_ignore_ascii_case(&keyword))
        .ok_or("There is no quicklink with that keyword")?;
    let chosen = {
        let store = lock(&state.settings)?;
        store.load().map_err(|e| e.to_string())?.settings.web
    };
    let url = web::search_url(
        &web::WebSettings {
            engine: web::CUSTOM.into(),
            custom_url: link.url,
            ..web::WebSettings::default()
        },
        &query,
    )?;
    open_in_chosen_browser(app, chosen.browser, url).await
}

#[tauri::command]
async fn currency_rates() -> Result<launcher_extras::Rates, String> {
    launcher_extras::currency_rates().await
}

/// What the launcher's web search settings can choose from.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WebOptions {
    engines: Vec<web::Engine>,
    /// Installed web browsers; the system's own is always the first choice on the page.
    browsers: Vec<apps::AppEntry>,
}

#[tauri::command]
async fn web_options() -> Result<WebOptions, String> {
    tauri::async_runtime::spawn_blocking(|| WebOptions {
        engines: web::engines(),
        browsers: web::installed_browsers(),
    })
    .await
    .map_err(|e| format!("Couldn't list browsers: {e}"))
}

/// Chooses the browser that opens web search results: none for the system's, or an installed app.
/// It is its own command because it names an app the app starts.
#[tauri::command]
async fn set_web_browser(
    state: tauri::State<'_, AppState>,
    browser: Option<String>,
) -> Result<Settings, String> {
    let to_check = browser.clone();
    tauri::async_runtime::spawn_blocking(move || web::check_browser(to_check.as_deref()))
        .await
        .map_err(|e| format!("Couldn't check the browser: {e}"))??;
    let store = lock(&state.settings)?;
    let mut settings = store.load().map_err(|e| e.to_string())?.settings;
    settings.web.browser = browser;
    store.save(&settings)?;
    Ok(settings)
}

/// Searches the web for what you typed in the launcher, with the engine and browser you chose.
#[tauri::command]
async fn web_search(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    query: String,
) -> Result<(), String> {
    let web = {
        let store = lock(&state.settings)?;
        store
            .load()
            .map_err(|e| format!("Couldn't read settings: {e}"))?
            .settings
            .web
    };
    let url = web::search_url(&web, &query)?;
    open_in_chosen_browser(app, web.browser, url).await
}

/// Opens a web address in the browser chosen for the launcher, or the system's.
async fn open_in_chosen_browser(
    app: tauri::AppHandle,
    chosen: Option<String>,
    url: String,
) -> Result<(), String> {
    // A chosen browser that has since been uninstalled falls back to the system's.
    let browser =
        tauri::async_runtime::spawn_blocking(move || chosen.filter(|path| web::is_installed(path)))
            .await
            .map_err(|e| format!("Couldn't open the browser: {e}"))?;
    match browser {
        Some(browser) => tauri::async_runtime::spawn_blocking(move || web::open_in(&browser, &url))
            .await
            .map_err(|e| format!("Couldn't open the browser: {e}"))?,
        None => links::open(&app, &url).map_err(|e| format!("Couldn't open the browser: {e}")),
    }
}

/// A widget as the Widgets page shows it: what it declares and what you've allowed.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WidgetView {
    id: String,
    name: String,
    version: String,
    entry: String,
    tools: Vec<WidgetToolView>,
    /// The size it would like on the Dashboard, if it says.
    #[serde(skip_serializing_if = "Option::is_none")]
    size: Option<widgets::Size>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WidgetToolView {
    connection: String,
    tool: String,
    /// You've allowed this widget to run it without asking.
    granted: bool,
    /// The connection is set up and offers the tool right now.
    available: bool,
    /// The user hid this connector's Connect card on the widget.
    prompt_hidden: bool,
}

#[derive(serde::Serialize)]
struct WidgetList {
    widgets: Vec<WidgetView>,
    /// One line for each folder that isn't a usable widget.
    problems: Vec<String>,
}

fn widgets_dir_of(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(widgets::widgets_dir(&config))
}

/// Adds the example calendar and projects widgets, or only the one named, from the Dashboard
/// or Home.
#[tauri::command]
fn add_starter_widgets(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    only: Option<String>,
) -> Result<(), String> {
    let connectors: Vec<String> = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .mcp_servers
        .into_iter()
        .map(|server| server.name)
        .collect();
    widgets::add_starters(&widgets_dir_of(&app)?, &connectors, only.as_deref())
}

/// The widgets installed in the app's config folder, with their tool grants.
#[tauri::command]
fn list_widgets(app: tauri::AppHandle) -> Result<WidgetList, String> {
    let dir = widgets_dir_of(&app)?;
    let (manifests, problems) = widgets::load_all(&dir);
    let grants = widgets::Grants::load(&dir);
    let hidden = widgets::HiddenPrompts::load(&dir);
    let state = app.state::<AppState>();
    let offered: std::collections::HashSet<String> =
        state.gate.list().into_iter().map(|t| t.name).collect();
    let servers = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .mcp_servers;
    let widgets = manifests
        .into_iter()
        .map(|m| WidgetView {
            tools: m
                .tools
                .iter()
                .map(|t| WidgetToolView {
                    granted: grants.of(&m.id).contains(t),
                    available: widgets::qualified_for(&servers, t)
                        .is_some_and(|name| offered.contains(&name)),
                    prompt_hidden: hidden.is_hidden(&m.id, &t.connection),
                    connection: t.connection.clone(),
                    tool: t.tool.clone(),
                })
                .collect(),
            id: m.id,
            name: m.name,
            version: m.version,
            entry: m.entry,
            size: m.size,
        })
        .collect();
    Ok(WidgetList { widgets, problems })
}

/// Sets which of a widget's declared tools it may run without asking. Anything the widget
/// doesn't declare is dropped.
#[tauri::command]
fn set_widget_grants(
    app: tauri::AppHandle,
    widget_id: String,
    tools: Vec<widgets::ToolRef>,
) -> Result<(), String> {
    let dir = widgets_dir_of(&app)?;
    let manifest = widgets::load_one(&dir, &widget_id)?;
    // Read, change and write as one step, so two changes at once can't lose one.
    let _one_at_a_time = widgets::GRANTS_LOCK
        .lock()
        .map_err(|_| "internal lock poisoned".to_string())?;
    let mut grants = widgets::Grants::load(&dir);
    grants.set(&manifest, tools);
    grants.save(&dir)
}

/// The Dashboard's saved layout (which widgets, in what order and size).
#[tauri::command]
fn get_dashboard_layout(app: tauri::AppHandle) -> Result<Vec<dashboard::Tile>, String> {
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let _one_at_a_time = dashboard::LOCK
        .lock()
        .map_err(|_| "internal lock poisoned".to_string())?;
    Ok(dashboard::load(&config))
}

/// Saves the Dashboard's layout; what comes back is what was kept, with sizes in range.
#[tauri::command]
fn set_dashboard_layout(
    app: tauri::AppHandle,
    tiles: Vec<dashboard::Tile>,
) -> Result<Vec<dashboard::Tile>, String> {
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let _one_at_a_time = dashboard::LOCK
        .lock()
        .map_err(|_| "internal lock poisoned".to_string())?;
    dashboard::save(&config, tiles)
}

/// Hides or shows a widget's Connect card for one connector. Only the card: nothing else about the
/// widget or the connector changes.
#[tauri::command]
fn set_widget_prompt_hidden(
    app: tauri::AppHandle,
    widget_id: String,
    connection: String,
    hidden: bool,
) -> Result<(), String> {
    let dir = widgets_dir_of(&app)?;
    let manifest = widgets::load_one(&dir, &widget_id)?;
    let _one_at_a_time = widgets::HIDDEN_LOCK
        .lock()
        .map_err(|_| "internal lock poisoned".to_string())?;
    let mut prompts = widgets::HiddenPrompts::load(&dir);
    prompts.set(&manifest, &connection, hidden);
    prompts.save(&dir)
}

static WIDGET_CALLS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// A widget's request for data: one MCP tool it declared and you allowed. The grant is checked
/// here against the widget's own manifest, and the gate still applies the hard limits.
#[tauri::command]
async fn widget_tool_call(
    app: tauri::AppHandle,
    widget_id: String,
    connection: String,
    tool: String,
    input: serde_json::Value,
) -> Result<gate::Outcome, String> {
    let dir = widgets_dir_of(&app)?;
    let manifest = widgets::load_one(&dir, &widget_id)?;
    let grants = widgets::Grants::load(&dir);
    let call = widgets::ToolRef { connection, tool };
    widgets::may_call(&manifest, &grants, &call)?;
    let state = app.state::<AppState>();
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let hidden = widgets::hidden_calendars(&settings);
    let name = widgets::qualified_for(&settings.mcp_servers, &call).ok_or_else(|| {
        format!(
            "There is no connector named \"{}\". Add it in Settings › Integrations.",
            call.connection
        )
    })?;
    // Held until the call is over.
    let _slot = widgets::LIMITER.start(&widget_id, std::time::Instant::now())?;
    let id = format!(
        "widget-{}",
        WIDGET_CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    );
    let mut outcome = state
        .gate
        .call_granted(&state.guard, &gate::ToolEnv::default(), &id, &name, &input)
        .await;
    outcome.result = outcome
        .result
        .map(|text| widgets::without_calendars(&call.tool, widgets::data_only(text), &hidden));
    Ok(outcome)
}

/// A connector tool the floating window's views can use, and that is connected right now.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FloatingTool {
    connection: String,
    tool: String,
    granted: bool,
    available: bool,
}

/// Which of the floating window's tools your connectors offer, so the Tasks and Calendar views
/// know what they can read and where a task can be added.
#[tauri::command]
fn floating_sources(app: tauri::AppHandle) -> Result<Vec<FloatingTool>, String> {
    let state = app.state::<AppState>();
    let offered: std::collections::HashSet<String> =
        state.gate.list().into_iter().map(|t| t.name).collect();
    let servers = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings
        .mcp_servers;
    Ok(floating::sources(&servers, &offered)
        .into_iter()
        .map(|(connection, tool)| FloatingTool {
            connection,
            tool,
            granted: true,
            available: true,
        })
        .collect())
}

/// One call from the floating window's Tasks or Calendar view. Only the tools in `floating.rs`
/// run, and the gate still applies its hard limits.
#[tauri::command]
async fn floating_tool_call(
    app: tauri::AppHandle,
    connection: String,
    tool: String,
    input: serde_json::Value,
) -> Result<gate::Outcome, String> {
    let state = app.state::<AppState>();
    let settings = lock(&state.settings)?
        .load()
        .map_err(|e| e.to_string())?
        .settings;
    let hidden = widgets::hidden_calendars(&settings);
    let name = floating::resolve(&settings.mcp_servers, &connection, &tool)?;
    // Held until the call is over.
    let _slot = widgets::LIMITER.start(floating::LIMIT_ID, std::time::Instant::now())?;
    let id = format!(
        "floating-{}",
        WIDGET_CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    );
    let mut outcome = state
        .gate
        .call_granted(&state.guard, &gate::ToolEnv::default(), &id, &name, &input)
        .await;
    outcome.result = outcome
        .result
        .map(|text| widgets::without_calendars(&tool, widgets::data_only(text), &hidden));
    Ok(outcome)
}

/// The View menu's Reload item.
const RELOAD_MENU_ID: &str = "reload-page";

/// Adds "Reload" (⌘R) to the top of the View menu, which otherwise only toggles full screen.
/// If the menu or its View submenu isn't there, nothing is added.
fn add_reload_item(app: &tauri::App) {
    let Some(menu) = app.menu() else { return };
    let Ok(items) = menu.items() else { return };
    for item in items {
        let MenuItemKind::Submenu(view) = item else {
            continue;
        };
        if view.text().ok().as_deref() != Some("View") {
            continue;
        }
        if let (Ok(reload), Ok(line)) = (
            MenuItem::with_id(app, RELOAD_MENU_ID, "Reload", true, Some("CmdOrCtrl+R")),
            PredefinedMenuItem::separator(app),
        ) {
            let _ = view.insert(&line, 0);
            let _ = view.insert(&reload, 0);
        }
        return;
    }
}

/// Reloads the page in the window that has the keyboard (or the first one, if none does).
fn reload_focused_window(app: &tauri::AppHandle) {
    let windows = app.webview_windows();
    let target = windows
        .values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| windows.values().next());
    if let Some(window) = target {
        let _ = window.eval("location.reload()");
    }
}

/// The app's configuration as built, with what has to change before any window exists.
fn context() -> tauri::Context {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(target_os = "linux")]
    window_fit::prepare(&mut context);
    context
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // On Linux the desktop's own shortcuts run `local-chat --launcher`, so a second start hands
    // its request to the app that is already running. This plugin has to be the first one added.
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        let done = match start_request(&args) {
            StartRequest::Launcher => launcher::toggle(app),
            StartRequest::Note => voice::toggle_floating_view(app, "notes"),
            StartRequest::Dictate => voice::toggle_dictation(app),
            StartRequest::Hidden => Ok(()),
            StartRequest::Window => voice::show_main(app, None),
        };
        if let Err(e) = done {
            eprintln!("{e}");
        }
    }));
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_uri_scheme_protocol(widgets::SCHEME, |ctx, request| {
            // Without the config folder there is nothing to serve; never fall back to some other
            // folder.
            let Ok(dir) = widgets_dir_of(ctx.app_handle()) else {
                return tauri::http::Response::builder()
                    .status(500)
                    .body(Vec::new())
                    .unwrap_or_default();
            };
            let served = widgets::serve(&dir, request.uri().path());
            let origin = widgets::origin_of(
                request.uri().scheme_str(),
                request.uri().authority().map(|a| a.as_str()),
            )
            .unwrap_or_else(|| format!("{}://localhost", widgets::SCHEME));
            let mut response = tauri::http::Response::builder()
                .status(served.status)
                .header("Content-Type", served.content_type);
            for (name, value) in widgets::headers(&origin) {
                response = response.header(name, value);
            }
            response.body(served.body).unwrap_or_default()
        })
        .register_uri_scheme_protocol(artifacts::SCHEME, |ctx, request| {
            let state = ctx.app_handle().state::<AppState>();
            let served = match state.guard.lock() {
                Ok(guard) => artifacts::serve(&guard, request.uri().path()),
                Err(_) => widgets::Served {
                    status: 500,
                    content_type: "text/plain; charset=utf-8",
                    body: Vec::new(),
                },
            };
            let mut response = tauri::http::Response::builder()
                .status(served.status)
                .header("Content-Type", served.content_type);
            for (name, value) in artifacts::headers() {
                response = response.header(name, value);
            }
            response.body(served.body).unwrap_or_default()
        })
        .on_window_event(|window, event| {
            // The quick-chat panel goes away when you click elsewhere, like Raycast's window.
            // Coming back to the app (say, after allowing it in System Settings) is the moment to
            // start listening for the talk key if it couldn't before.
            if let tauri::WindowEvent::Focused(true) = event {
                voice::ensure_listener(window.app_handle());
            }
            // Dragged by the user: the pill comes back where they left it.
            if let (window_label, tauri::WindowEvent::Moved(pos)) = (window.label(), event) {
                if window_label == voice::pill::LABEL {
                    voice::pill::on_moved(pos.x, pos.y);
                }
            }
            let Some(kind) = voice::panel::Kind::from_label(window.label()) else {
                return;
            };
            match event {
                // The close button hides the window; it comes back with its shortcut or key.
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    voice::panel::hide(window.app_handle(), kind);
                }
                // Home stays open under this window; leaving both closes it.
                tauri::WindowEvent::Focused(false) => home::close_if_left(window.app_handle()),
                // Dragged by the user: remember where.
                tauri::WindowEvent::Moved(pos) if kind == voice::panel::Kind::Chat => {
                    voice::panel::on_moved(window.app_handle(), pos.x, pos.y);
                }
                // Resized by the user: remember the size for next time.
                tauri::WindowEvent::Resized(size) => {
                    voice::panel::on_resized(window.app_handle(), kind, size.width, size.height);
                    if kind == voice::panel::Kind::Chat {
                        float_browser::on_resized(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == RELOAD_MENU_ID {
                reload_focused_window(app);
            }
        })
        .setup(|app| {
            add_reload_item(app);
            let config_dir = app.path().app_config_dir()?;
            let procs = background::Procs::default();
            {
                let handle = app.handle().clone();
                procs.set_on_change(move || {
                    let _ = handle.emit("processes-changed", ());
                });
            }
            let browser_host = browser::BrowserHost::new(&config_dir);
            // The built-in browser answers on its own loopback port, in a window made on demand.
            // If the port can't be bound, the tools say the built-in browser isn't ready.
            if let Ok(bound) = webkit_browser::bind() {
                browser_host.set_builtin(bound.base.clone());
                let settings_handle = app.handle().clone();
                let pane = webkit_browser::WindowPane::new(app.handle().clone(), move || {
                    let state = settings_handle.state::<AppState>();
                    lock(&state.settings)
                        .ok()
                        .and_then(|s| s.load().ok())
                        .is_some_and(|l| l.settings.tools.browser_mobile)
                });
                app.manage(pane.clone());
                bound.serve(pane);
            }
            app.manage(float_browser::FloatBrowser::default());
            let settings = SettingsStore::new(&config_dir);
            // Load once at startup so a corrupt file is moved aside before anything saves.
            let loaded = settings.load();
            let (warnings, current) = match loaded {
                Ok(l) => (l.warnings, l.settings),
                Err(e) => (vec![e.to_string()], Settings::default()),
            };
            let mut guard = PathGuard::new(vec![config_dir.clone()]);
            let problems = libraries::register_all(&current, &mut guard);
            obsidian::sync(&current.obsidian, &mut guard);
            let search_index = Arc::new(Mutex::new(search::SearchIndex::default()));
            let mcp_manager = mcp::McpManager::new();
            mcp_manager.set_secret_access(Arc::new(AppSecrets(app.handle().clone())));
            app.manage(AppState {
                settings: Mutex::new(settings),
                settings_warnings: Mutex::new(warnings),
                secrets: SecretStore::open_default(&config_dir),
                guard: Mutex::new(guard),
                library_problems: Mutex::new(problems),
                watcher: Mutex::new(None),
                http: provider_http::client(),
                requests: Mutex::new(HashMap::new()),
                voice: voice::VoiceState::default(),
                redactions: Mutex::new(HashMap::new()),
                offers: connections::Offers::default(),
                loaded_connectors: Mutex::default(),
                device: Mutex::new(HashMap::new()),
                search: search_index.clone(),
                mcp: mcp_manager.clone(),
                mcp_found: Mutex::new(std::collections::BTreeMap::new()),
                browser: browser_host.clone(),
                procs: procs.clone(),
                gate: {
                    let mut gate = gate::Gate::default();
                    gate.set_dynamic(mcp_manager.clone());
                    for tool in vault_tools::vault_tools() {
                        gate.register(tool);
                    }
                    gate.register(Box::new(chat_search::SearchChats(search_index.clone())));
                    gate.register(Box::new(shell_tool::RunCommand));
                    for tool in code_tools::tools() {
                        gate.register(tool);
                    }
                    gate.register(Box::new(todo::TodoTool));
                    gate.register(Box::new(open_app::OpenApp));
                    for tool in mac_actions::tools() {
                        gate.register(tool);
                    }
                    gate.register(Box::new(background::ProcessStart(procs.clone())));
                    gate.register(Box::new(background::ProcessRead(procs.clone())));
                    gate.register(Box::new(background::ProcessList(procs.clone())));
                    gate.register(Box::new(background::ProcessStop(procs.clone())));
                    gate.register(Box::new(web_search::WebSearch));
                    let handle = browser::Handle {
                        host: browser_host.clone(),
                        attach: None,
                    };
                    gate.register(Box::new(browser::BrowserOpen(handle.clone())));
                    gate.register(Box::new(browser::BrowserRead(handle.clone())));
                    gate.register(Box::new(browser::BrowserClick(handle.clone())));
                    gate.register(Box::new(browser::BrowserType(handle)));
                    gate
                },
            });
            let state = app.state::<AppState>();
            if let Err(e) = restart_watcher(app.handle(), &state) {
                eprintln!("{e}");
            }
            voice::init(app.handle());
            // Scheduled tasks: a hidden window's timers can be throttled, a thread's are not, so
            // the app wakes the scheduler itself.
            let ticker = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(30));
                let _ = ticker.emit("schedule-tick", ());
            });
            if let Err(e) = launcher::create(app.handle()) {
                eprintln!("{e}");
            }
            #[cfg(target_os = "linux")]
            {
                let args: Vec<String> = std::env::args().collect();
                let request = start_request(&args);
                if request != StartRequest::Window {
                    if let Some(main) = app.get_window("main") {
                        let _ = main.hide();
                    }
                }
                // `--dictate` only starts the app here: nothing is ready to listen yet.
                let shown = match request {
                    StartRequest::Launcher => launcher::show(app.handle()),
                    StartRequest::Note => voice::toggle_floating_view(app.handle(), "notes"),
                    _ => Ok(()),
                };
                if let Err(e) = shown {
                    eprintln!("{e}");
                }
            }
            let show_icon = {
                let state = app.state::<AppState>();
                lock(&state.settings)
                    .ok()
                    .and_then(|s| s.load().ok())
                    .is_none_or(|l| l.settings.menu_bar_icon)
            };
            tray::sync(app.handle(), show_icon);
            window_fit::open(app.handle());
            // Start the MCP servers in the background; their status shows in Settings.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<AppState>();
                let Ok(settings) =
                    lock(&state.settings).and_then(|s| s.load().map_err(|e| e.to_string()))
                else {
                    return;
                };
                let settings = settings.settings;
                // macOS lists an app under Privacy & Security › Calendars only once it has asked.
                // With Apple Calendar set up and the question never asked, ask now (in the
                // background: the dialog waits for you, and the other connectors needn't).
                let wants_calendar = settings
                    .mcp_servers
                    .iter()
                    .any(|s| s.enabled && calendar_access::is_apple_calendar(&s.name, &s.args));
                if wants_calendar && calendar_access::status() == "not-determined" {
                    tauri::async_runtime::spawn_blocking(calendar_access::request);
                }
                state
                    .mcp
                    .connect_all(&settings, |id| mcp_secrets(&state.secrets, id))
                    .await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_fit::title_bar_merged,
            window_fit::window_control,
            browser_program_path,
            browser_pane_bounds,
            updates::check_for_update,
            updates::install_update,
            browser_pane_hide,
            float_browser::float_browser_layout,
            float_browser::float_browser_hide,
            float_browser::float_browser_go,
            float_browser::float_browser_nav,
            float_browser::float_browser_url,
            float_browser::float_browser_search,
            float_browser::float_browser_tint,
            float_browser::float_browser_agent,
            float_browser::float_browser_wide,
            test_searxng,
            searxng_docker_status,
            set_up_searxng_docker,
            choose_browser_program,
            app_version,
            get_settings,
            save_settings,
            secret_storage_status,
            set_api_key,
            has_api_key,
            delete_api_key,
            choose_library_folder,
            code_folders::choose_code_folder,
            code_folders::code_folder_info,
            default_chat_folder,
            use_default_chat_folder,
            remove_library,
            relabel_library,
            list_chats,
            search_chats,
            read_chat,
            write_chat,
            create_chat,
            rename_chat,
            move_chat,
            trash_chat,
            provider_request,
            claude_code_request,
            claude_code_status,
            detect_local_servers,
            claude_code_sign_in,
            service_icon,
            obsidian_vaults,
            obsidian_set_approved,
            obsidian_notes,
            obsidian_set_new_note_folder,
            obsidian_create_note,
            claude_code_redacted,
            provider_cancel,
            add_provider,
            update_provider,
            remove_provider,
            open_link,
            home_close,
            home_hold,
            launcher_hide,
            launcher_set_height,
            search_apps,
            search_system_actions,
            run_system_action,
            open_app,
            web_options,
            web_search,
            set_web_browser,
            launcher_search_notes,
            launcher_open_note,
            launcher_open_chat,
            launcher_search_files,
            launcher_open_file,
            open_quicklink,
            currency_rates,
            app_icon,
            list_widgets,
            add_starter_widgets,
            get_dashboard_layout,
            set_dashboard_layout,
            set_widget_grants,
            set_widget_prompt_hidden,
            widget_tool_call,
            floating_sources,
            floating_tool_call,
            choose_attachments,
            add_pasted_attachment,
            canvas_read,
            canvas_write,
            canvas_add_image,
            canvas_read_image,
            canvas_remove_image,
            list_artifacts,
            list_reports,
            trash_artifact,
            read_attachment,
            remove_attachment,
            list_tools,
            list_processes,
            stop_process,
            end_chat_processes,
            move_chat_processes,
            tool_call,
            answer_tool_approval,
            answer_tool_review,
            list_projects,
            read_project,
            write_project,
            open_project_file,
            create_project,
            read_reference_file,
            list_skills,
            list_schedules,
            share_approvals,
            list_approvals,
            remove_command_pattern,
            add_open_app,
            set_open_apps,
            set_mac_action,
            list_mac_action_groups,
            remove_open_app,
            write_schedule,
            delete_schedule,
            create_skill,
            read_skill,
            read_skill_file,
            list_library_notes,
            resume_auto,
            cancel_tool_call,
            enable_bypass,
            disable_bypass,
            bypass_enabled,
            list_mcp_servers,
            add_mcp_server,
            update_mcp_server,
            remove_mcp_server,
            reconnect_mcp_server,
            sign_in_mcp_server,
            cancel_mcp_sign_in,
            calendar_access_status,
            request_calendar_access,
            list_claude_code_tools,
            open_calendar_privacy_settings,
            stop_connection_suggestion,
            save_task_view,
            save_hidden_calendars,
            device_sign_in_start,
            device_sign_in_finish,
            device_sign_in_cancel,
            pick_connection_folder,
            scan_mcp_imports,
            scan_agent_import,
            import_agent_skills,
            read_agent_import_memory,
            doctor_probe,
            record_usage,
            usage_summary,
            set_usage_log,
            clear_usage_log,
            claude_plan_sign_in,
            claude_plan_limits,
            code_chats_list,
            code_chats_marks,
            code_chats_mark,
            code_chats_read,
            code_chats_open,
            code_chats_search,
            code_chats_status,
            code_chats_finished,
            code_chats_asking,
            code_chats_new,
            skill_hub_find,
            skill_hub_text,
            skill_hub_install,
            skill_hub_source,
            skill_hub_check,
            skill_hub_update,
            import_mcp_servers,
            set_mcp_tool,
            voice::voice_status,
            voice::voice_request_permission,
            voice::voice_request_speech_permission,
            voice::voice_request_accessibility,
            voice::voice_pause_shortcut,
            voice::voice_download_model,
            voice::voice_delete_model,
            voice::voice_start_main,
            voice::voice_main_input_focus,
            voice::voice_note_focus,
            voice::voice_note_open,
            voice::voice_reset_permissions,
            voice::voice_restart_app,
            voice::voice_stop,
            voice::voice_cancel,
            voice::quick_show,
            voice::quick_hide,
            voice::continue_in_floating,
            voice::quick_ask,
            voice::open_in_floating,
            voice::quick_set_height,
            voice::quick_set_expanded,
            voice::quick_showing,
            voice::open_route_in_main_window,
            voice::open_in_main_window
        ])
        .build(context())
        .expect("error while building the Tauri application")
        .run(|app, event| match event {
            // Quitting stops the MCP servers the app started.
            tauri::RunEvent::Exit => {
                if let Some(state) = app.try_state::<AppState>() {
                    state.mcp.shutdown_all();
                    state.browser.kill_now();
                    state.procs.kill_all();
                }
            }
            // Clicking the Dock icon brings the main window back when it was closed, or when
            // nothing is showing (the floating windows keep the app running without it).
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen {
                has_visible_windows,
                ..
            } if !has_visible_windows || app.get_window("main").is_none() => {
                let _ = voice::show_main(app, None);
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_wider_choice_asks_first() {
        use settings::{MacActionSetting as M, ToolSettings};
        let off = ToolSettings::default();
        let on = ToolSettings {
            open_apps_on: true,
            ..Default::default()
        };
        let quiet = ToolSettings {
            open_apps_on: true,
            open_apps_trusted: true,
            ..Default::default()
        };
        assert!(open_apps_widen(&off, true, false, false));
        assert!(open_apps_widen(&on, true, true, false));
        assert!(open_apps_widen(&quiet, true, true, true));
        assert!(!open_apps_widen(&on, true, false, false));
        assert!(!open_apps_widen(&quiet, true, true, false));
        assert!(!open_apps_widen(&quiet, true, false, false));
        assert!(!open_apps_widen(&off, false, false, false));
        let m = |on, trusted| M { on, trusted };
        assert!(mac_action_widens(m(false, false), true, false));
        assert!(mac_action_widens(m(true, false), true, true));
        assert!(!mac_action_widens(m(true, true), true, true));
        assert!(!mac_action_widens(m(true, true), true, false));
        assert!(!mac_action_widens(m(true, true), false, false));
    }

    #[test]
    fn start_flags_say_what_to_show() {
        let ask =
            |args: &[&str]| start_request(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>());
        assert_eq!(ask(&["local-chat"]), StartRequest::Window);
        assert_eq!(ask(&["local-chat", "--hidden"]), StartRequest::Hidden);
        assert_eq!(ask(&["local-chat", "--launcher"]), StartRequest::Launcher);
        assert_eq!(ask(&["local-chat", "--note"]), StartRequest::Note);
        assert_eq!(ask(&["local-chat", "--dictate"]), StartRequest::Dictate);
    }

    #[test]
    fn background_tools_follow_the_switch_but_stay_while_one_runs() {
        let shown = process_tool_shown;
        // Other tools are never held back by this switch.
        assert!(shown("run_command", false, false));
        assert!(shown("read_note", false, false));
        // Switch on (which also needs the shell switch): all four.
        for tool in [
            "process_start",
            "process_read",
            "process_list",
            "process_stop",
        ] {
            assert!(shown(tool, true, false), "{tool} on");
        }
        // Switch off and nothing running: none of them.
        for tool in [
            "process_start",
            "process_read",
            "process_list",
            "process_stop",
        ] {
            assert!(!shown(tool, false, false), "{tool} off, idle");
        }
        // Switch off with one running: it can be read, listed and stopped, but no new one starts.
        assert!(!shown("process_start", false, true));
        for tool in ["process_read", "process_list", "process_stop"] {
            assert!(shown(tool, false, true), "{tool} off, running");
        }
    }

    #[test]
    fn version_matches_cargo_manifest() {
        // Compare against tauri.conf.json rather than a literal, so a version bump
        // can't break CI, while the two files still can't drift apart.
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["version"], app_version());
    }

    #[test]
    fn the_bypass_warning_says_what_bypass_does_and_what_still_holds() {
        // Security review (9.4): the native dialog is the only way to turn Bypass on.
        for must in [
            "without asking you first",
            "deletes",
            "runs commands",
            "MCP tools",
            "hard limits still apply",
            "approved folders",
            ".obsidian",
            "until you turn it off or quit",
        ] {
            assert!(BYPASS_WARNING.contains(must), "{must}");
        }
        assert_eq!(BYPASS_TITLE, "Turn on Bypass for this chat?");
        assert!(
            !BYPASS_WARNING.contains("  "),
            "line continuation left double spaces"
        );
    }
}

#[cfg(test)]
mod code_chat_window_tests {
    use super::may_list_code_chats;

    #[test]
    fn home_may_list_code_chats_but_the_small_windows_may_not() {
        assert!(may_list_code_chats("main"));
        assert!(may_list_code_chats(super::home::LABEL));
        for label in ["quick", "action", "launcher", "pill"] {
            assert!(!may_list_code_chats(label));
        }
    }
}
