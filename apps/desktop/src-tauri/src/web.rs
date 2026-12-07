//! Web search from the launcher: which search engine to use, which browser opens the results, and
//! the checks that keep both safe. A search engine is a URL with `{query}` in it. A browser is an
//! installed app, and only one that is in the installed list is ever started.

use serde::{Deserialize, Serialize};

/// The search engines you can pick: id, name and the address with `{query}` where the words go.
pub const ENGINES: [(&str, &str, &str); 7] = [
    (
        "google",
        "Google",
        "https://www.google.com/search?q={query}",
    ),
    (
        "duckduckgo",
        "DuckDuckGo",
        "https://duckduckgo.com/?q={query}",
    ),
    ("bing", "Bing", "https://www.bing.com/search?q={query}"),
    (
        "brave",
        "Brave Search",
        "https://search.brave.com/search?q={query}",
    ),
    (
        "ecosia",
        "Ecosia",
        "https://www.ecosia.org/search?q={query}",
    ),
    (
        "startpage",
        "Startpage",
        "https://www.startpage.com/do/search?q={query}",
    ),
    ("kagi", "Kagi", "https://kagi.com/search?q={query}"),
];

/// The id that means "use the address in `custom_url`".
pub const CUSTOM: &str = "custom";

/// The longest search text sent to an engine.
const MAX_QUERY: usize = 500;

/// Apps that are web browsers, by name, so the settings can offer the ones that are installed.
const BROWSERS: [&str; 14] = [
    "Safari",
    "Google Chrome",
    "Google Chrome Canary",
    "Chromium",
    "Firefox",
    "Firefox Developer Edition",
    "Arc",
    "Brave Browser",
    "Microsoft Edge",
    "Opera",
    "Vivaldi",
    "Orion",
    "Zen",
    "DuckDuckGo",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WebSettings {
    /// An id from `ENGINES`, or `custom`.
    pub engine: String,
    /// The address for `custom`, with `{query}` where the words go.
    pub custom_url: String,
    /// The browser app's path. Empty means the browser the system uses for links.
    pub browser: Option<String>,
}

impl Default for WebSettings {
    fn default() -> Self {
        Self {
            engine: ENGINES[0].0.into(),
            custom_url: String::new(),
            browser: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Engine {
    pub id: &'static str,
    pub name: &'static str,
}

/// The engines to choose from.
pub fn engines() -> Vec<Engine> {
    ENGINES
        .iter()
        .map(|(id, name, _)| Engine { id, name })
        .collect()
}

/// Whether `template` is an address a search can be sent to: a web address with `{query}` in it.
fn check_template(template: &str) -> Result<(), String> {
    let template = template.trim();
    if !template.contains("{query}") {
        return Err("The search address needs {query} where the words go".into());
    }
    // Check the address as it will look with some words in it.
    let url = fill(template, "test");
    crate::links::checked_link(&url)
        .map_err(|e| format!("The search address isn't usable: {e}"))
        .and_then(|checked| {
            if checked.starts_with("http") {
                Ok(())
            } else {
                Err("The search address must start with http:// or https://".into())
            }
        })
}

/// Checks the settings from the page before they are saved.
pub fn validate(web: &WebSettings) -> Result<(), String> {
    if web.engine == CUSTOM {
        // Picking "custom" comes before typing the address, so an empty one is saved; it is
        // refused when a search is made. A typed address must be usable.
        if !web.custom_url.trim().is_empty() {
            check_template(&web.custom_url)?;
        }
    } else if !ENGINES.iter().any(|(id, _, _)| *id == web.engine) {
        return Err("That search engine isn't one of the choices".into());
    }
    if let Some(path) = &web.browser {
        if !path.ends_with(".app") || path.len() > 1000 {
            return Err("The browser must be an app".into());
        }
    }
    Ok(())
}

/// `text` as it can appear in a query string: everything but letters, digits and `-._~` is
/// written as `%XX` (a space too, so the words stay one value).
fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn fill(template: &str, query: &str) -> String {
    template.trim().replace("{query}", &encode(query))
}

/// The address that searches for `query` with the chosen engine.
pub fn search_url(web: &WebSettings, query: &str) -> Result<String, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Type something to search for".into());
    }
    if query.chars().count() > MAX_QUERY {
        return Err(format!("Search for {MAX_QUERY} characters or fewer"));
    }
    let template = if web.engine == CUSTOM {
        if web.custom_url.trim().is_empty() {
            return Err("Set a search address in Settings › Launcher first".into());
        }
        check_template(&web.custom_url)?;
        web.custom_url.as_str()
    } else {
        ENGINES
            .iter()
            .find(|(id, _, _)| *id == web.engine)
            .map(|(_, _, template)| *template)
            .ok_or("That search engine isn't one of the choices")?
    };
    crate::links::checked_link(&fill(template, query))
}

/// The installed apps that are web browsers.
pub fn installed_browsers() -> Vec<crate::apps::AppEntry> {
    let mut found: Vec<_> = crate::apps::all()
        .into_iter()
        .filter(|app| {
            BROWSERS
                .iter()
                .any(|name| app.name.eq_ignore_ascii_case(name))
        })
        .collect();
    found.sort_by_key(|app| app.name.to_lowercase());
    found
}

/// Whether the app at `path` is an installed app, so it can be started.
pub fn is_installed(path: &str) -> bool {
    crate::apps::ensure_installed(path).is_ok()
}

/// Checks a browser chosen on the settings page: none (the system's), or an installed app.
pub fn check_browser(browser: Option<&str>) -> Result<(), String> {
    match browser {
        None => Ok(()),
        Some(path) => {
            crate::apps::ensure_installed(path).map_err(|_| "That browser isn't installed".into())
        }
    }
}

/// Opens `url` in the browser app at `browser`, if that app is installed.
pub fn open_in(browser: &str, url: &str) -> Result<(), String> {
    crate::apps::ensure_installed(browser)?;
    launch(browser, &crate::links::checked_link(url)?)
}

#[cfg(target_os = "macos")]
fn launch(browser: &str, url: &str) -> Result<(), String> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg("-a")
        .arg(browser)
        // `--` so the address can't be read as an option.
        .arg("--")
        .arg(url)
        .status()
        .map_err(|e| format!("Couldn't open the browser: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Couldn't open the browser".into())
    }
}

#[cfg(not(target_os = "macos"))]
fn launch(_browser: &str, _url: &str) -> Result<(), String> {
    Err("Choosing a browser works on macOS only".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn web(engine: &str) -> WebSettings {
        WebSettings {
            engine: engine.into(),
            ..WebSettings::default()
        }
    }

    #[test]
    fn every_engine_is_a_web_address_with_a_slot_for_the_words() {
        for (id, _, template) in ENGINES {
            assert!(check_template(template).is_ok(), "{id}");
        }
    }

    #[test]
    fn the_words_are_encoded_into_one_value() {
        let url = search_url(&web("google"), "rust & c++ #1?").unwrap();
        assert_eq!(
            url,
            "https://www.google.com/search?q=rust%20%26%20c%2B%2B%20%231%3F"
        );
        let url = search_url(&web("duckduckgo"), "café").unwrap();
        assert_eq!(url, "https://duckduckgo.com/?q=caf%C3%A9");
    }

    #[test]
    fn nothing_typed_or_too_much_is_refused() {
        assert!(search_url(&web("google"), "   ").is_err());
        assert!(search_url(&web("google"), &"a".repeat(501)).is_err());
        assert!(search_url(&web("google"), &"a".repeat(500)).is_ok());
    }

    #[test]
    fn a_custom_address_needs_a_web_address_with_the_slot() {
        let mut custom = web(CUSTOM);
        custom.custom_url = "https://example.com/find?term={query}&x=1".into();
        assert!(validate(&custom).is_ok());
        assert_eq!(
            search_url(&custom, "a b").unwrap(),
            "https://example.com/find?term=a%20b&x=1"
        );
        for bad in [
            "https://example.com/find",
            "javascript:alert({query})",
            "file:///etc/{query}",
            "https://user:pw@example.com/?q={query}",
            "ftp://example.com/{query}",
            "not a url {query}",
        ] {
            custom.custom_url = bad.into();
            assert!(validate(&custom).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_custom_engine_with_no_address_yet_is_saved_but_cannot_search() {
        let custom = web(CUSTOM);
        assert!(validate(&custom).is_ok());
        assert!(search_url(&custom, "x")
            .unwrap_err()
            .contains("Set a search address"));
    }

    #[test]
    fn a_browser_must_be_none_or_installed() {
        assert!(check_browser(None).is_ok());
        assert!(check_browser(Some("/Applications/Not A Real Browser.app")).is_err());
        assert!(check_browser(Some("/bin/sh")).is_err());
        assert!(!is_installed("/Applications/Not A Real Browser.app"));
    }

    #[test]
    fn the_words_cannot_change_where_the_search_goes() {
        let mut custom = web(CUSTOM);
        custom.custom_url = "https://example.com/?q={query}".into();
        let url = search_url(&custom, "x@evil.com/../ \"> <script>").unwrap();
        assert!(url.starts_with("https://example.com/?q="));
        assert!(!url.contains(' ') && !url.contains('<') && !url.contains('"'));
    }

    #[test]
    fn an_unknown_engine_or_a_browser_that_is_not_an_app_is_refused() {
        assert!(validate(&web("nope")).is_err());
        let mut w = web("google");
        w.browser = Some("/usr/bin/curl".into());
        assert!(validate(&w).is_err());
        w.browser = Some("/Applications/Safari.app".into());
        assert!(validate(&w).is_ok());
    }

    #[test]
    fn a_browser_that_is_not_installed_is_not_started() {
        assert!(open_in(
            "/Applications/Not A Real Browser.app",
            "https://example.com/"
        )
        .is_err());
        assert!(open_in("/bin/sh", "https://example.com/").is_err());
    }

    #[test]
    fn an_old_file_without_these_settings_gets_google_and_the_system_browser() {
        let w: WebSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(w, WebSettings::default());
        assert_eq!(w.engine, "google");
        assert_eq!(w.browser, None);
    }
}
