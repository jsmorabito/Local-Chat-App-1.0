//! Tauri backend for Local Chat. Every file access and tool call will go through the Rust
//! permission gate (build plan section 3); the webview gets no filesystem or shell plugins.

mod fsutil;
pub mod pathguard;
pub mod secrets;
pub mod settings;

use secrets::{SecretStore, StorageStatus};
use serde::Serialize;
use settings::{Settings, SettingsStore};
use std::sync::Mutex;
use tauri::Manager;

pub struct AppState {
    settings: Mutex<SettingsStore>,
    /// Warnings from loading settings at startup, shown once in the UI.
    settings_warnings: Mutex<Vec<String>>,
    secrets: SecretStore,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsResponse {
    settings: Settings,
    warnings: Vec<String>,
}

/// The app's version, a first harmless command.
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[tauri::command]
fn get_settings(state: tauri::State<'_, AppState>) -> Result<SettingsResponse, String> {
    let store = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    let loaded = store
        .load()
        .map_err(|e| format!("Couldn't read settings: {e}"))?;
    let mut warnings = std::mem::take(
        &mut *state
            .settings_warnings
            .lock()
            .map_err(|_| "lock poisoned")?,
    );
    warnings.extend(loaded.warnings);
    Ok(SettingsResponse {
        settings: loaded.settings,
        warnings,
    })
}

#[tauri::command]
fn save_settings(
    state: tauri::State<'_, AppState>,
    settings: Settings,
) -> Result<Settings, String> {
    let store = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    store.save(&settings)?;
    Ok(settings)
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let settings = SettingsStore::new(&config_dir);
            // Load once at startup so a corrupt file is moved aside before anything saves.
            let warnings = settings
                .load()
                .map(|l| l.warnings)
                .unwrap_or_else(|e| vec![e.to_string()]);
            app.manage(AppState {
                settings: Mutex::new(settings),
                settings_warnings: Mutex::new(warnings),
                secrets: SecretStore::open_default(&config_dir),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_version,
            get_settings,
            save_settings,
            secret_storage_status,
            set_api_key,
            has_api_key,
            delete_api_key
        ])
        .run(tauri::generate_context!())
        .expect("error while running the Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_matches_cargo_manifest() {
        assert_eq!(app_version(), "0.0.0");
    }
}
