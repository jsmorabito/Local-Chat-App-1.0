//! Links clicked in messages open in the system browser, never in the app window. Message text
//! can't be trusted, so only plain web and mail links are opened.

/// Opens a checked link in the system browser (or mail app).
#[cfg(target_os = "linux")]
pub fn open<R: tauri::Runtime>(_app: &tauri::AppHandle<R>, url: &str) -> Result<(), String> {
    let status = opener_command(url).status().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("The system couldn't open it".into())
    }
}

/// `gio open` without the AppImage's library paths. With them the browser it starts loads the
/// app's bundled libraries and can crash before it shows anything.
#[cfg(target_os = "linux")]
fn opener_command(url: &str) -> std::process::Command {
    let mut command = std::process::Command::new("gio");
    crate::child_env::apply(&mut command);
    command
        .arg("open")
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    command
}

/// Opens a checked link in the system browser (or mail app).
#[cfg(not(target_os = "linux"))]
pub fn open<R: tauri::Runtime>(app: &tauri::AppHandle<R>, url: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Checks a link from a message and returns it normalized, or why it won't be opened.
pub fn checked_link(raw: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| "That link isn't valid".to_string())?;
    match url.scheme() {
        "http" | "https" => {
            if url.host_str().unwrap_or("").is_empty() {
                return Err("That link has no host".into());
            }
            if !url.username().is_empty() || url.password().is_some() {
                return Err("Links with a user name or password aren't opened".into());
            }
        }
        "mailto" => {}
        other => return Err(format!("Links of type \"{other}:\" aren't opened")),
    }
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_web_and_mail_links_only() {
        assert_eq!(
            checked_link("https://example.com/a b").unwrap(),
            "https://example.com/a%20b"
        );
        assert!(checked_link("mailto:someone@example.com").is_ok());
        for bad in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "tauri://localhost/",
            "data:text/html,hi",
            "https://user:pw@example.com/",
            "not a url",
            "/relative",
        ] {
            assert!(checked_link(bad).is_err(), "{bad} should be refused");
        }
    }
}
