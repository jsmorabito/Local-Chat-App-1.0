//! Updates from inside the app (D27). The app reads its platform's update feed on GitHub
//! (`latest-<platform>-<arch>.json` on the `update-feeds` release), which lists the newest version
//! for that platform and a signed archive; copies built before the feeds read the latest release's
//! `latest.json`, and this one falls back to it. Tauri's updater checks the archive's
//! signature against the public key in `tauri.conf.json` before anything is replaced, so a
//! changed or forged download is refused.
//!
//! Nothing is downloaded or installed until the user says so (`install_update`), and the check
//! can be turned off in Settings › General.

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

/// What the check found.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    /// The version running now.
    pub current: String,
    /// The newer version, when there is one.
    pub version: Option<String>,
    /// What changed in it (the release notes).
    pub notes: Option<String>,
}

/// Looks for a newer version.
#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let update = app
        .updater()
        .map_err(|e| format!("Couldn't check for updates: {e}"))?
        .check()
        .await
        .map_err(|e| format!("Couldn't check for updates: {e}"))?;
    Ok(match update {
        Some(u) => UpdateInfo {
            current,
            version: Some(u.version),
            notes: u.body,
        },
        None => UpdateInfo {
            current,
            version: None,
            notes: None,
        },
    })
}

/// Downloads the newer version, checks its signature, replaces the app and restarts it.
/// Progress goes to the main window as `update-progress` (`{downloaded, total}`).
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let update = app
        .updater()
        .map_err(|e| format!("Couldn't update: {e}"))?
        .check()
        .await
        .map_err(|e| format!("Couldn't update: {e}"))?
        .ok_or("You already have the newest version")?;
    let mut downloaded: u64 = 0;
    let progress = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = progress.emit_to(
                    "main",
                    "update-progress",
                    serde_json::json!({"downloaded": downloaded, "total": total}),
                );
            },
            || {},
        )
        .await
        .map_err(|e| format!("Couldn't update: {e}"))?;
    // The new copy sets up its own AppImage environment; starting it with this copy's would leave
    // both mounts' folders in it, and the programs it starts would fail.
    crate::child_env::clean_own();
    app.restart()
}
