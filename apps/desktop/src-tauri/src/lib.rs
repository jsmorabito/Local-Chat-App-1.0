//! Tauri backend for Local Chat. Every file access and tool call will go through the Rust
//! permission gate (build plan section 3); the webview gets no filesystem or shell plugins.

/// The app's version, exposed to the frontend as a first, harmless command.
#[tauri::command]
fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![app_version])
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
