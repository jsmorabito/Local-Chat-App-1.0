//! Non-secret settings, stored as JSON in the app's config folder (build plan task 2.4).
//!
//! Reading is lenient: a value with the wrong shape falls back to its default and produces a
//! warning, unknown keys are kept, and a file that isn't JSON at all is moved aside rather than
//! overwritten. API keys never go here; they live in the secret store (see `secrets.rs`).

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::fsutil::write_private_atomic;

pub const SETTINGS_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

/// The mode new chats start in. Bypass can never be the default: it is switched on per chat,
/// behind a warning (build plan section 4, D5). Auto can be: it still asks you when its reviewer
/// can't decide and falls back to Manual after repeated denials.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum DefaultPermissionMode {
    #[default]
    Manual,
    AcceptEdits,
    Plan,
    Auto,
}

/// A configured AI provider. Its key lives in the secret store under `provider.<id>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderConfig {
    pub id: String,
    pub label: String,
    /// openai, mistral, deepinfra, openrouter, lmstudio, ollama, gpt4all, generic, anthropic, google
    pub preset: String,
    /// Overrides the preset's base URL (required for `generic`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_model: Option<String>,
    /// Whether to send the assistant's tools with each request: `Some(true)` always,
    /// `Some(false)` never, `None` automatic (on, except for local servers and models not known
    /// to use them, whose small context the tools' definitions would fill).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub use_tools: Option<bool>,
    /// When set, only the tools with these names are sent (the "Selected tools" choice).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_tools: Option<Vec<String>>,
    /// Send a short list of the tools and load each one's full definition only when the model
    /// asks for it (`load_tools`), instead of every definition with every request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lazy_tools: Option<bool>,
}

/// What a library folder is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum LibraryRole {
    /// Chats are saved here and listed from here (every library before roles existed).
    #[default]
    Chats,
    /// A vault the assistant can read and change, but that isn't searched for chats or used to
    /// save new ones, so a large vault doesn't slow the chat list down.
    Vault,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub id: String,
    pub label: String,
    pub path: String,
    #[serde(default)]
    pub role: LibraryRole,
}

/// Secret-redaction categories (task 1.7 / 4.6); all on by default.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Redaction {
    pub api_keys: bool,
    pub tokens: bool,
    pub jwt: bool,
    pub private_keys: bool,
    pub card_numbers: bool,
}

impl Default for Redaction {
    fn default() -> Self {
        Self {
            api_keys: true,
            tokens: true,
            jwt: true,
            private_keys: true,
            card_numbers: true,
        }
    }
}

/// Optional message rendering (task 3.5b); both off by default, since each loads a large library.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Rendering {
    pub math: bool,
    pub diagrams: bool,
}

/// Features still being tried out; each is off until turned on in Settings › General. That
/// includes the Dashboard and Channels, which are hidden until you turn them on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Experimental {
    /// A suggested task, with Hide and Start, at the bottom of the Everything thread.
    pub suggestion_card: bool,
    /// Scheduled tasks: files in the agent folder's `Schedules` folder run on their own.
    pub schedules: bool,
    /// The `delegate` tool, which hands a task to a helper chat.
    pub subagents: bool,
    /// Folding the old part of a long chat into a summary before it fills the model.
    pub compaction: bool,
    /// The `process_*` tools (long-running commands). Needs the shell switch as well.
    pub background_commands: bool,
    /// The "Always allow" button on command prompts, and the saved patterns it makes.
    pub always_allow_commands: bool,
    /// The Dashboard page and its link in the sidebar.
    pub dashboard: bool,
    /// The sidebar's Channels section (Everything and your channels).
    pub channels: bool,
    /// A tap of the Fn / Globe key opens Home, your widgets full screen (macOS).
    pub home: bool,
    /// The Code page: your Claude Code sessions, read-only, and its link in the sidebar.
    pub code_chats: bool,
    /// Coding chats: a chat that works in a code folder (docs/coding-agent.md).
    pub coding_agent: bool,
}

/// The key held to talk. Only keys that aren't typed on their own, so holding one is never mistaken
/// for typing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum TriggerKey {
    #[default]
    RightOption,
    RightCommand,
    RightControl,
    Fn,
}

/// Which engine turns speech into text. Both run on this machine.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum SpeechEngine {
    #[default]
    Whisper,
    Apple,
}

/// Where the dictation pill shows on the screen the pointer is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum PillPosition {
    #[default]
    BottomRight,
    BottomLeft,
    BottomCenter,
    TopRight,
    TopLeft,
    TopCenter,
    /// Where you dragged it (`pill_spot`).
    Custom,
}

/// A spot on the screen, the top left corner of a window, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PillSpot {
    pub x: i32,
    pub y: i32,
}

/// Hold-to-talk and the floating chat panel. Off until the user turns it on, because turning it
/// on asks macOS for the microphone and for permission to see the trigger key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VoiceSettings {
    pub enabled: bool,
    pub trigger_key: TriggerKey,
    pub engine: SpeechEngine,
    /// A Whisper model id from `voice::models` (for example `base.en`).
    pub model: String,
    /// Language code for transcription, or `auto`.
    pub language: String,
    /// Global shortcut that shows or hides the floating panel (Tauri accelerator syntax).
    pub panel_shortcut: String,
    /// Global shortcut that shows or hides the launcher. Empty only in a settings file written
    /// before the launcher existed, which `migrate_shortcuts` fills in on load.
    #[serde(default = "no_shortcut")]
    pub launcher_shortcut: String,
    /// Send a quick action as soon as you stop talking. Off (the default) puts the text in the
    /// message box, focused, so you can read it and press Send.
    pub auto_send: bool,
    /// What the quick action assistant should know about you and your tools (for example the
    /// task app you use). Added to its instructions.
    pub action_prompt: String,
    /// The provider quick actions use, by id; none means the same one new chats start on.
    pub action_provider: Option<String>,
    /// The model quick actions use with that provider; empty means the provider's default.
    pub action_model: String,
    /// The mode new quick chats start in (the talk-key window and the floating panel); none
    /// means the same mode as new chats elsewhere. Never Bypass.
    pub quick_permission_mode: Option<DefaultPermissionMode>,
    /// When a text field in another app has the keyboard, type what you said there instead of
    /// opening the quick action chat. Needs the Accessibility permission.
    pub type_into_fields: bool,
    /// Where the dictation pill shows while you dictate into a field.
    pub pill_position: PillPosition,
    /// Where you dragged the pill to; used when `pill_position` is `Custom`.
    pub pill_spot: Option<PillSpot>,
}

/// The launcher's shortcut until you change it.
pub const DEFAULT_LAUNCHER_SHORTCUT: &str = "Alt+Space";
/// The floating window's shortcut until you change it. It used to be Alt+Space, which the launcher
/// now has.
pub const DEFAULT_PANEL_SHORTCUT: &str = "Alt+Shift+Space";

fn no_shortcut() -> String {
    String::new()
}

impl VoiceSettings {
    /// Settings saved before the launcher existed have no launcher shortcut, and their floating
    /// window may be on Alt+Space. Give the launcher that key and move the floating window off
    /// it, once; the next save writes both, so this doesn't run again.
    pub fn migrate_shortcuts(&mut self) {
        if !self.launcher_shortcut.is_empty() {
            return;
        }
        self.launcher_shortcut = DEFAULT_LAUNCHER_SHORTCUT.into();
        if self.panel_shortcut == DEFAULT_LAUNCHER_SHORTCUT {
            self.panel_shortcut = DEFAULT_PANEL_SHORTCUT.into();
        }
    }
}

impl Default for VoiceSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            trigger_key: TriggerKey::default(),
            engine: SpeechEngine::default(),
            model: "base.en".into(),
            language: "en".into(),
            panel_shortcut: DEFAULT_PANEL_SHORTCUT.into(),
            launcher_shortcut: DEFAULT_LAUNCHER_SHORTCUT.into(),
            auto_send: false,
            action_prompt: String::new(),
            action_provider: None,
            action_model: String::new(),
            quick_permission_mode: None,
            type_into_fields: true,
            pill_position: PillPosition::default(),
            pill_spot: None,
        }
    }
}

/// An MCP server the user added (task 6.1). Its environment values are secrets, kept in the
/// secret store under `mcp.<id>`; only their names are here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    /// The program to start (stdio servers); empty for a server reached by `url`.
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env_names: Vec<String>,
    /// Streamable HTTP servers (task 6.1b): the endpoint, and the names of the headers sent
    /// (values in the secret store).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub header_names: Vec<String>,
    /// Tools (by the server's own names) the user turned off: not offered, refused if called.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub disabled_tools: Vec<String>,
    /// Tools the user chose to always allow in Accept edits (task 6.3).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub trusted_tools: Vec<String>,
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
}

fn enabled_by_default() -> bool {
    true
}

/// Optional tools (task 5.5). The shell is off until the user turns it on, like the plugin's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ToolSettings {
    pub shell: bool,
    /// The `web_search` tool (D21): off until turned on, and it only talks to `searxng_url`.
    pub web_search: bool,
    pub searxng_url: String,
    /// The browser tools (D21): off until turned on.
    pub browser: bool,
    /// Ladybird's `WebDriver` program, when the user chose one. It is a program the app
    /// starts, so it changes only through `choose_browser_program` (native file picker), never
    /// through a plain settings update. Unset means "look in the usual places".
    pub browser_path: Option<String>,
    /// Which browser the tools drive (D26).
    pub browser_engine: BrowserEngine,
    /// The built-in browser asks for phone layouts, which suit its narrow pane.
    pub browser_mobile: bool,
    /// Shell command patterns the user chose "Always allow" for (`gate::command_pattern_for`).
    /// They let a command run without asking, so only the approval answer and its own command
    /// change them, never a plain settings update.
    pub command_patterns: Vec<String>,
    /// Apps the `open_app` tool may open without asking in Accept edits and Auto (`open_app.rs`).
    /// They let the assistant start programs unasked, so only their own commands change them,
    /// never a plain settings update.
    pub open_apps: Vec<String>,
    /// The `open_app` tool is offered at all (off until turned on).
    pub open_apps_on: bool,
    /// "Without asking": apps open unasked in Accept edits and Auto. Which apps: any app with
    /// `open_apps_any`, else only the ones in `open_apps`.
    pub open_apps_trusted: bool,
    /// With "without asking" on, any app opens unasked, not only the ones in `open_apps`.
    pub open_apps_any: bool,
    /// The Mac actions (`mac_actions.rs`), by group id: offered, and run without asking. They let
    /// the assistant act on this computer, so only their own command changes them.
    pub mac_actions: std::collections::BTreeMap<String, MacActionSetting>,
    /// Whether connector tools are held back until the model asks for them (Claude Code, and the
    /// providers set to send tools on demand): when they are big, always, or never.
    pub tool_loading: crate::tool_loading::ToolLoading,
}

/// One group of Mac actions: offered to the assistant, and whether it runs without asking in
/// Accept edits and Auto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MacActionSetting {
    pub on: bool,
    pub trusted: bool,
}

impl ToolSettings {
    /// The ids of the Mac action groups that pass `pick`, ignoring any the app doesn't know.
    pub fn mac_group_ids(&self, pick: impl Fn(&MacActionSetting) -> bool) -> Vec<String> {
        crate::mac_actions::group_ids()
            .filter(|id| self.mac_actions.get(*id).is_some_and(&pick))
            .map(str::to_string)
            .collect()
    }
}

/// The browser the tools use: Ladybird, hidden, or the app's own window of the system webview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BrowserEngine {
    #[default]
    Ladybird,
    /// A window of the system webview (WebKit on macOS) that the user can watch.
    Builtin,
}

impl Default for ToolSettings {
    fn default() -> Self {
        Self {
            shell: false,
            web_search: false,
            searxng_url: crate::web_search::DEFAULT_URL.into(),
            browser: false,
            browser_path: None,
            browser_engine: BrowserEngine::default(),
            browser_mobile: false,
            command_patterns: Vec::new(),
            open_apps: Vec::new(),
            open_apps_on: false,
            open_apps_trusted: false,
            open_apps_any: false,
            mac_actions: Default::default(),
            tool_loading: Default::default(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub version: u32,
    pub theme: Theme,
    pub default_permission_mode: DefaultPermissionMode,
    pub default_system_prompt: Option<String>,
    pub libraries: Vec<Library>,
    /// Folders coding chats work in. Kept apart from libraries so nothing else can reach them.
    #[serde(default)]
    pub code_folders: Vec<crate::code_folders::CodeFolder>,
    pub providers: Vec<ProviderConfig>,
    pub redaction: Redaction,
    #[serde(default)]
    pub rendering: Rendering,
    #[serde(default)]
    pub tools: ToolSettings,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerConfig>,
    #[serde(default)]
    pub voice: VoiceSettings,
    /// Catalog services (by id) the user said the assistant shouldn't suggest connecting.
    /// Changed only by its own command, like MCP servers.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub connection_suggestions_off: Vec<String>,
    /// Obsidian vaults in the floating note (off until turned on). Which vaults are approved
    /// changes only through its own commands: an approval gives access to a folder.
    #[serde(default)]
    pub obsidian: crate::obsidian::ObsidianSettings,
    /// Look for a newer version when the app starts (D27). It asks GitHub's releases and
    /// nothing else, and installs only when the user says so.
    #[serde(default = "enabled_by_default")]
    pub check_updates: bool,
    /// Show the menu bar icon while the app is running.
    #[serde(default = "enabled_by_default")]
    pub menu_bar_icon: bool,
    /// Linux: no desktop title bar; the window buttons sit in the app's top row. Read at start.
    #[serde(default)]
    pub merge_title_bar: bool,
    /// The launcher's web search: the engine and the browser that opens the results.
    #[serde(default)]
    pub web: crate::web::WebSettings,
    /// The launcher's file search and quicklinks.
    #[serde(default)]
    pub launcher: crate::launcher_extras::LauncherSettings,
    /// Features still being tried out (off by default).
    #[serde(default)]
    pub experimental: Experimental,
    /// Keys this version doesn't know, kept so newer versions' settings survive.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            theme: Theme::default(),
            default_permission_mode: DefaultPermissionMode::default(),
            default_system_prompt: None,
            libraries: Vec::new(),
            code_folders: Vec::new(),
            providers: Vec::new(),
            redaction: Redaction::default(),
            rendering: Rendering::default(),
            tools: ToolSettings::default(),
            mcp_servers: Vec::new(),
            voice: VoiceSettings::default(),
            connection_suggestions_off: Vec::new(),
            obsidian: crate::obsidian::ObsidianSettings::default(),
            check_updates: true,
            menu_bar_icon: true,
            merge_title_bar: false,
            web: crate::web::WebSettings::default(),
            launcher: Default::default(),
            experimental: Experimental::default(),
            extra: Map::new(),
        }
    }
}

const KNOWN_KEYS: [&str; 19] = [
    "version",
    "theme",
    "defaultPermissionMode",
    "defaultSystemPrompt",
    "libraries",
    "providers",
    "redaction",
    "rendering",
    "tools",
    "mcpServers",
    "voice",
    "connectionSuggestionsOff",
    "obsidian",
    "checkUpdates",
    "menuBarIcon",
    "mergeTitleBar",
    "web",
    "launcher",
    "experimental",
];

/// Build settings from parsed JSON, field by field, collecting a warning for each bad value.
pub fn from_value_lenient(value: Value) -> (Settings, Vec<String>) {
    let mut warnings = Vec::new();
    let mut settings = Settings::default();
    let Value::Object(mut map) = value else {
        warnings.push("The settings file isn't a JSON object; using defaults".into());
        return (settings, warnings);
    };

    fn take<T: serde::de::DeserializeOwned>(
        map: &mut Map<String, Value>,
        key: &str,
        warnings: &mut Vec<String>,
    ) -> Option<T> {
        let v = map.remove(key)?;
        match serde_json::from_value(v) {
            Ok(t) => Some(t),
            Err(_) => {
                warnings.push(format!(
                    "Ignored an invalid value for \"{key}\"; using the default"
                ));
                None
            }
        }
    }

    if let Some(v) = take::<u32>(&mut map, "version", &mut warnings) {
        settings.version = v;
    }
    if let Some(v) = take(&mut map, "theme", &mut warnings) {
        settings.theme = v;
    }
    if let Some(v) = take(&mut map, "defaultPermissionMode", &mut warnings) {
        settings.default_permission_mode = v;
    }
    if let Some(v) = take(&mut map, "defaultSystemPrompt", &mut warnings) {
        settings.default_system_prompt = v;
    }
    if let Some(v) = take(&mut map, "libraries", &mut warnings) {
        settings.libraries = v;
    }
    if let Some(v) = take(&mut map, "codeFolders", &mut warnings) {
        settings.code_folders = v;
    }
    if let Some(v) = take(&mut map, "providers", &mut warnings) {
        settings.providers = v;
    }
    if let Some(v) = take(&mut map, "redaction", &mut warnings) {
        settings.redaction = v;
    }
    if let Some(v) = take(&mut map, "rendering", &mut warnings) {
        settings.rendering = v;
    }
    if let Some(v) = take(&mut map, "tools", &mut warnings) {
        settings.tools = v;
    }
    if let Some(v) = take(&mut map, "mcpServers", &mut warnings) {
        settings.mcp_servers = v;
    }
    if let Some(v) = take(&mut map, "connectionSuggestionsOff", &mut warnings) {
        settings.connection_suggestions_off = v;
    }
    if let Some(v) = take(&mut map, "voice", &mut warnings) {
        settings.voice = v;
        settings.voice.migrate_shortcuts();
    }
    if let Some(v) = take(&mut map, "obsidian", &mut warnings) {
        settings.obsidian = v;
    }
    if let Some(v) = take(&mut map, "checkUpdates", &mut warnings) {
        settings.check_updates = v;
    }
    if let Some(v) = take(&mut map, "menuBarIcon", &mut warnings) {
        settings.menu_bar_icon = v;
    }
    if let Some(v) = take(&mut map, "mergeTitleBar", &mut warnings) {
        settings.merge_title_bar = v;
    }
    if let Some(v) = take(&mut map, "experimental", &mut warnings) {
        settings.experimental = v;
    }
    if let Some(v) = take::<crate::web::WebSettings>(&mut map, "web", &mut warnings) {
        // One that wouldn't pass the check would make every later save fail, so start over.
        match crate::web::validate(&v) {
            Ok(()) => settings.web = v,
            Err(e) => warnings.push(format!("Ignored the web search settings: {e}")),
        }
    }
    if let Some(v) =
        take::<crate::launcher_extras::LauncherSettings>(&mut map, "launcher", &mut warnings)
    {
        match crate::launcher_extras::validate(&v) {
            Ok(()) => settings.launcher = v,
            Err(e) => warnings.push(format!("Ignored the launcher settings: {e}")),
        }
    }
    for key in KNOWN_KEYS {
        map.remove(key);
    }
    settings.extra = map;
    (settings, warnings)
}

/// Checks a settings update from the UI before it is saved.
pub fn validate(settings: &Settings) -> Result<(), String> {
    if let Some(prompt) = &settings.default_system_prompt {
        if prompt.len() > 100_000 {
            return Err(
                "The default system prompt is too long (100,000 characters at most)".into(),
            );
        }
    }
    crate::web::validate(&settings.web)?;
    crate::launcher_extras::validate(&settings.launcher)?;
    let mut ids = std::collections::HashSet::new();
    for lib in &settings.libraries {
        if lib.id.trim().is_empty() || !ids.insert(lib.id.as_str()) {
            return Err("Every library needs a unique id".into());
        }
        if lib.label.trim().is_empty() || lib.label.chars().count() > 80 {
            return Err("A library label must be 1 to 80 characters".into());
        }
        if !Path::new(&lib.path).is_absolute() {
            return Err(format!(
                "Library \"{}\" needs an absolute folder path",
                lib.label
            ));
        }
    }
    Ok(())
}

/// What views let you choose: where new tasks go, and which sources, teams and calendars are
/// hidden. These are kept among the keys this version doesn't type, and change only through
/// `save_task_view` and `save_hidden_calendars`, so a window holding an older copy of the settings
/// can't put them back.
pub const VIEW_KEYS: [&str; 4] = [
    "taskAddTo",
    "taskSourcesHidden",
    "taskScopesHidden",
    "calendarsHidden",
];

/// Apply a settings update from the webview. Libraries are approved folders, so they can only
/// change through the library commands (native folder picker), never through a plain update.
pub fn merge_ui_update(stored: &Settings, mut incoming: Settings) -> Settings {
    incoming.libraries = stored.libraries.clone();
    // A code folder is one a coding chat can change: only the folder picker adds one.
    incoming.code_folders = stored.code_folders.clone();
    // Providers decide where API keys are sent, so they also change only through their own
    // commands (task 3.6), never through a plain settings update.
    incoming.providers = stored.providers.clone();
    // MCP servers are programs the app starts: they change only through their own commands.
    incoming.mcp_servers = stored.mcp_servers.clone();
    incoming.connection_suggestions_off = stored.connection_suggestions_off.clone();
    // The browser program is one the app starts: only its own command can change it.
    incoming.tools.browser_path = stored.tools.browser_path.clone();
    // Trusted command patterns let commands run unasked: only the approval answer adds one.
    incoming.tools.command_patterns = stored.tools.command_patterns.clone();
    // Apps the assistant may open unasked: only their own commands change the list.
    incoming.tools.open_apps = stored.tools.open_apps.clone();
    incoming.tools.open_apps_on = stored.tools.open_apps_on;
    incoming.tools.open_apps_trusted = stored.tools.open_apps_trusted;
    incoming.tools.open_apps_any = stored.tools.open_apps_any;
    incoming.tools.mac_actions = stored.tools.mac_actions.clone();
    // Approving a vault opens a folder to the app: only its own command does that.
    incoming.obsidian.vaults = stored.obsidian.vaults.clone();
    // The browser for web search is an app the app starts: only its own command changes it.
    incoming.web.browser = stored.web.browser.clone();
    incoming.obsidian.saved_folders = stored.obsidian.saved_folders.clone();
    // The views' choices change only through their own commands.
    for key in VIEW_KEYS {
        match stored.extra.get(key) {
            Some(value) => {
                incoming.extra.insert(key.to_string(), value.clone());
            }
            None => {
                incoming.extra.remove(key);
            }
        }
    }
    incoming
}

pub struct LoadResult {
    pub settings: Settings,
    pub warnings: Vec<String>,
}

pub struct SettingsStore {
    path: PathBuf,
}

impl SettingsStore {
    pub fn new(config_dir: &Path) -> Self {
        Self {
            path: config_dir.join("settings.json"),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Load settings; a missing file means defaults. A file that isn't JSON is renamed to
    /// `settings.json.bak-<seconds>` so the next save can't destroy it.
    pub fn load(&self) -> io::Result<LoadResult> {
        let text = match fs::read_to_string(&self.path) {
            Ok(t) => t,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                return Ok(LoadResult {
                    settings: Settings::default(),
                    warnings: Vec::new(),
                })
            }
            Err(e) => return Err(e),
        };
        match serde_json::from_str::<Value>(&text) {
            Ok(value) => {
                let (settings, warnings) = from_value_lenient(value);
                Ok(LoadResult { settings, warnings })
            }
            Err(_) => {
                let secs = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let backup = self.path.with_extension(format!("json.bak-{secs}"));
                fs::rename(&self.path, &backup)?;
                Ok(LoadResult {
                    settings: Settings::default(),
                    warnings: vec![format!(
                        "The settings file couldn't be read and was moved to {}; using defaults",
                        backup.display()
                    )],
                })
            }
        }
    }

    pub fn save(&self, settings: &Settings) -> Result<(), String> {
        validate(settings)?;
        let mut json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
        json.push('\n');
        write_private_atomic(&self.path, json.as_bytes())
            .map_err(|e| format!("Couldn't save settings: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_update_cannot_change_the_hidden_calendars() {
        let mut stored = Settings::default();
        stored
            .extra
            .insert("calendarsHidden".into(), serde_json::json!(["Work"]));
        // An older copy, from a window opened before the choice.
        let merged = merge_ui_update(&stored, Settings::default());
        assert_eq!(merged.extra["calendarsHidden"], serde_json::json!(["Work"]));
    }
    use serde_json::json;

    fn store() -> (tempfile::TempDir, SettingsStore) {
        let dir = tempfile::tempdir().unwrap();
        let store = SettingsStore::new(&dir.path().join("config"));
        (dir, store)
    }

    fn load_voice(voice: serde_json::Value) -> VoiceSettings {
        let (_d, s) = store();
        std::fs::create_dir_all(s.path().parent().unwrap()).unwrap();
        std::fs::write(s.path(), json!({ "voice": voice }).to_string()).unwrap();
        s.load().unwrap().settings.voice
    }

    #[test]
    fn an_old_file_gives_the_launcher_alt_space_and_moves_the_floating_window() {
        let v = load_voice(json!({ "panelShortcut": "Alt+Space" }));
        assert_eq!(v.launcher_shortcut, "Alt+Space");
        assert_eq!(v.panel_shortcut, "Alt+Shift+Space");
    }

    #[test]
    fn an_old_file_with_its_own_floating_shortcut_keeps_it() {
        let v = load_voice(json!({ "panelShortcut": "Control+Alt+K" }));
        assert_eq!(v.launcher_shortcut, "Alt+Space");
        assert_eq!(v.panel_shortcut, "Control+Alt+K");
    }

    #[test]
    fn a_file_with_both_shortcuts_is_left_alone() {
        let v = load_voice(
            json!({ "panelShortcut": "Alt+Space", "launcherShortcut": "Control+Space" }),
        );
        assert_eq!(v.launcher_shortcut, "Control+Space");
        assert_eq!(v.panel_shortcut, "Alt+Space");
    }

    #[test]
    fn new_settings_start_with_different_shortcuts() {
        let v = VoiceSettings::default();
        assert_eq!(v.launcher_shortcut, "Alt+Space");
        assert_ne!(v.launcher_shortcut, v.panel_shortcut);
    }

    #[test]
    fn missing_file_gives_safe_defaults() {
        let (_d, s) = store();
        let loaded = s.load().unwrap();
        assert_eq!(loaded.settings, Settings::default());
        assert!(loaded.warnings.is_empty());
        assert_eq!(
            loaded.settings.default_permission_mode,
            DefaultPermissionMode::Manual
        );
        assert!(loaded.settings.redaction.api_keys);
    }

    #[test]
    fn voice_is_off_until_turned_on_and_read_leniently() {
        let v = Settings::default().voice;
        assert!(!v.enabled);
        assert_eq!(v.trigger_key, TriggerKey::RightOption);
        assert_eq!(v.engine, SpeechEngine::Whisper);
        assert_eq!(v.model, "base.en");

        // A partial object keeps the defaults for what's missing.
        let (s, warnings) = from_value_lenient(json!({
            "voice": { "enabled": true, "triggerKey": "fn" }
        }));
        assert!(warnings.is_empty());
        assert!(s.voice.enabled);
        assert_eq!(s.voice.trigger_key, TriggerKey::Fn);
        assert_eq!(s.voice.model, "base.en");

        // A bad value falls back to the default, with a warning, and is never kept as an extra.
        let (s, warnings) = from_value_lenient(json!({ "voice": { "triggerKey": "banana" } }));
        assert_eq!(warnings.len(), 1);
        assert_eq!(s.voice, VoiceSettings::default());
        assert!(!s.extra.contains_key("voice"));
    }

    #[test]
    fn web_search_is_off_by_default_with_a_local_address() {
        let t = Settings::default().tools;
        assert!(!t.web_search && t.searxng_url == "http://127.0.0.1:8080");
        let (s, w) = from_value_lenient(serde_json::json!({ "tools": { "webSearch": true } }));
        assert!(s.tools.web_search && s.tools.searxng_url == "http://127.0.0.1:8080");
        assert!(w.is_empty());
    }

    #[test]
    fn the_browser_is_off_by_default_and_its_program_changes_only_by_command() {
        let stored = Settings {
            tools: ToolSettings {
                browser_path: Some("/Applications/Ladybird.app/Contents/MacOS/WebDriver".into()),
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(!Settings::default().tools.browser);
        let mut incoming = stored.clone();
        incoming.tools.browser = true;
        incoming.tools.browser_path = Some("/bin/sh".into());
        let merged = merge_ui_update(&stored, incoming);
        assert!(merged.tools.browser);
        assert_eq!(merged.tools.browser_path, stored.tools.browser_path);
    }

    #[test]
    fn a_plain_update_cannot_trust_command_patterns() {
        let mut stored = Settings::default();
        stored.tools.command_patterns = vec!["git status".into()];
        let mut incoming = stored.clone();
        incoming.tools.command_patterns = vec!["rm".into()];
        let merged = merge_ui_update(&stored, incoming);
        assert_eq!(
            merged.tools.command_patterns,
            vec!["git status".to_string()]
        );
    }

    #[test]
    fn a_plain_update_cannot_trust_apps_to_open() {
        let mut stored = Settings::default();
        stored.tools.open_apps = vec!["Obsidian".into()];
        let mut incoming = stored.clone();
        incoming.tools.open_apps = vec!["Terminal".into()];
        incoming.tools.open_apps_on = true;
        incoming.tools.open_apps_trusted = true;
        incoming.tools.open_apps_any = true;
        let merged = merge_ui_update(&stored, incoming);
        assert!(
            !merged.tools.open_apps_on
                && !merged.tools.open_apps_trusted
                && !merged.tools.open_apps_any
        );
        let mut incoming = stored.clone();
        incoming.tools.mac_actions.insert(
            "clipboard".into(),
            MacActionSetting {
                on: true,
                trusted: true,
            },
        );
        assert!(merge_ui_update(&stored, incoming)
            .tools
            .mac_actions
            .is_empty());
        assert_eq!(merged.tools.open_apps, vec!["Obsidian".to_string()]);
    }

    #[test]
    fn a_plain_update_cannot_change_the_task_view_choices() {
        let mut stored = Settings::default();
        stored
            .extra
            .insert("taskAddTo".into(), Value::String("Linear".into()));
        let mut incoming = Settings::default();
        incoming
            .extra
            .insert("taskAddTo".into(), Value::String("local".into()));
        incoming
            .extra
            .insert("taskSourcesHidden".into(), serde_json::json!(["Task App"]));
        let merged = merge_ui_update(&stored, incoming);
        assert_eq!(
            merged.extra.get("taskAddTo"),
            Some(&Value::String("Linear".into()))
        );
        assert!(merged.extra.get("taskSourcesHidden").is_none());
    }

    #[test]
    fn web_search_settings_load_and_a_bad_value_is_replaced_by_the_default() {
        let (s, w) = from_value_lenient(serde_json::json!({
            "web": { "engine": "duckduckgo", "browser": "/Applications/Safari.app" }
        }));
        assert!(w.is_empty());
        assert_eq!(s.web.engine, "duckduckgo");
        assert_eq!(s.web.browser.as_deref(), Some("/Applications/Safari.app"));
        assert!(s.extra.get("web").is_none());

        let (s, w) = from_value_lenient(serde_json::json!({
            "web": { "engine": "custom", "customUrl": "ftp://x/{query}" }
        }));
        assert_eq!(s.web, crate::web::WebSettings::default());
        assert_eq!(w.len(), 1);
        // Settings with the default can be saved again.
        assert!(validate(&s).is_ok());
    }

    #[test]
    fn experimental_features_are_off_until_turned_on() {
        assert!(!Settings::default().experimental.suggestion_card);
        let (s, w) = from_value_lenient(serde_json::json!({}));
        assert!(!s.experimental.suggestion_card && w.is_empty());
        let (s, w) =
            from_value_lenient(serde_json::json!({ "experimental": { "suggestionCard": true } }));
        assert!(s.experimental.suggestion_card && w.is_empty());
        assert!(s.extra.get("experimental").is_none());
    }

    #[test]
    fn the_dashboard_and_channels_are_off_until_turned_on() {
        let d = Settings::default().experimental;
        assert!(!d.dashboard && !d.channels);
        // Saved settings from before the switches existed have both off.
        let (s, w) =
            from_value_lenient(serde_json::json!({ "experimental": { "suggestionCard": true } }));
        assert!(!s.experimental.dashboard && !s.experimental.channels && w.is_empty());
        let (s, _) = from_value_lenient(
            serde_json::json!({ "experimental": { "dashboard": true, "channels": true } }),
        );
        assert!(s.experimental.dashboard && s.experimental.channels);
    }

    #[test]
    fn the_menu_bar_icon_is_on_unless_turned_off() {
        assert!(Settings::default().menu_bar_icon);
        let (s, w) = from_value_lenient(serde_json::json!({}));
        assert!(s.menu_bar_icon && w.is_empty());
        let (s, w) = from_value_lenient(serde_json::json!({ "menuBarIcon": false }));
        assert!(!s.menu_bar_icon && w.is_empty());
        assert!(s.extra.get("menuBarIcon").is_none());
        let (s, w) = from_value_lenient(serde_json::json!({ "menuBarIcon": "no" }));
        assert!(s.menu_bar_icon);
        assert_eq!(w.len(), 1);
    }

    #[test]
    fn the_web_search_browser_changes_only_by_command() {
        let mut stored = Settings::default();
        stored.web.browser = Some("/Applications/Safari.app".into());
        let mut incoming = stored.clone();
        incoming.web.engine = "bing".into();
        incoming.web.browser = Some("/Applications/Terminal.app".into());
        let merged = merge_ui_update(&stored, incoming);
        assert_eq!(merged.web.engine, "bing");
        assert_eq!(merged.web.browser, stored.web.browser);
    }

    #[test]
    fn the_shell_is_off_by_default_and_read_leniently() {
        assert!(!Settings::default().tools.shell);
        let (s, w) = from_value_lenient(serde_json::json!({ "tools": { "shell": true } }));
        assert!(s.tools.shell && w.is_empty());
        let (s, w) = from_value_lenient(serde_json::json!({ "tools": { "shell": "yes" } }));
        assert!(!s.tools.shell);
        assert_eq!(w.len(), 1);
    }

    #[test]
    fn rich_rendering_is_off_by_default_and_read_leniently() {
        assert_eq!(Settings::default().rendering, Rendering::default());
        assert!(!Settings::default().rendering.math);
        let (s, w) = from_value_lenient(serde_json::json!({ "rendering": { "math": true } }));
        assert!(s.rendering.math && !s.rendering.diagrams);
        assert!(w.is_empty());
        let (s, w) = from_value_lenient(serde_json::json!({ "rendering": "yes" }));
        assert_eq!(s.rendering, Rendering::default());
        assert_eq!(w.len(), 1);
        assert!(!s.extra.contains_key("rendering"));
    }

    #[test]
    fn round_trips_and_keeps_unknown_keys() {
        let (_d, s) = store();
        let (mut settings, _) = from_value_lenient(json!({"futureFeature": {"on": true}}));
        settings.theme = Theme::Dark;
        settings.libraries.push(Library {
            id: "lib-1".into(),
            label: "Chats".into(),
            path: "/tmp/chats".into(),
            role: Default::default(),
        });
        s.save(&settings).unwrap();
        let loaded = s.load().unwrap();
        assert_eq!(loaded.settings, settings);
        assert_eq!(loaded.settings.extra["futureFeature"], json!({"on": true}));
        let text = fs::read_to_string(s.path()).unwrap();
        assert!(text.contains("\"defaultPermissionMode\": \"manual\""));
    }

    #[test]
    fn bad_values_fall_back_with_warnings() {
        let (settings, warnings) = from_value_lenient(json!({
            "theme": "neon",
            "defaultPermissionMode": "bypass",
            "libraries": "not a list",
            "redaction": {"apiKeys": false}
        }));
        assert_eq!(settings.theme, Theme::System);
        assert_eq!(
            settings.default_permission_mode,
            DefaultPermissionMode::Manual
        );
        assert!(settings.libraries.is_empty());
        assert!(!settings.redaction.api_keys);
        assert!(settings.redaction.tokens);
        assert_eq!(warnings.len(), 3);
    }

    #[test]
    fn bypass_can_never_be_the_default_mode() {
        let (settings, warnings) = from_value_lenient(json!({ "defaultPermissionMode": "bypass" }));
        assert_eq!(
            settings.default_permission_mode,
            DefaultPermissionMode::Manual
        );
        assert_eq!(warnings.len(), 1);
    }

    #[test]
    fn corrupt_file_is_moved_aside_not_overwritten() {
        let (_d, s) = store();
        fs::create_dir_all(s.path().parent().unwrap()).unwrap();
        fs::write(s.path(), "{ not json").unwrap();
        let loaded = s.load().unwrap();
        assert_eq!(loaded.settings, Settings::default());
        assert_eq!(loaded.warnings.len(), 1);
        assert!(!s.path().exists());
        let backups: Vec<_> = fs::read_dir(s.path().parent().unwrap())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("settings.json.bak-")
            })
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(backups[0].path()).unwrap(), "{ not json");
    }

    #[test]
    fn a_settings_file_cant_make_bypass_the_default() {
        // Security review (9.4): new chats start in Manual unless the user picks Accept edits,
        // Plan or Auto; Bypass can't be a default, however the file is edited.
        for mode in ["bypass", "Bypass", "", "nonsense"] {
            let (settings, warnings) =
                from_value_lenient(json!({ "version": 1, "defaultPermissionMode": mode }));
            assert_eq!(
                settings.default_permission_mode,
                DefaultPermissionMode::Manual,
                "{mode}"
            );
            assert_eq!(warnings.len(), 1, "{mode}");
        }
        let (settings, _) =
            from_value_lenient(json!({ "version": 1, "defaultPermissionMode": "plan" }));
        assert_eq!(
            settings.default_permission_mode,
            DefaultPermissionMode::Plan
        );
        let (settings, warnings) =
            from_value_lenient(json!({ "version": 1, "defaultPermissionMode": "auto" }));
        assert_eq!(
            settings.default_permission_mode,
            DefaultPermissionMode::Auto
        );
        assert!(warnings.is_empty());
    }

    #[test]
    fn the_quick_chat_mode_is_optional_and_never_bypass() {
        let (settings, _) = from_value_lenient(json!({ "version": 1 }));
        assert_eq!(settings.voice.quick_permission_mode, None);
        let (settings, warnings) =
            from_value_lenient(json!({ "version": 1, "voice": { "quickPermissionMode": "auto" } }));
        assert_eq!(
            settings.voice.quick_permission_mode,
            Some(DefaultPermissionMode::Auto)
        );
        assert!(warnings.is_empty());
        let (settings, warnings) = from_value_lenient(
            json!({ "version": 1, "voice": { "quickPermissionMode": "bypass" } }),
        );
        assert_eq!(settings.voice.quick_permission_mode, None);
        assert_eq!(warnings.len(), 1);
    }

    #[test]
    fn rejects_invalid_updates() {
        let (_d, s) = store();
        let mut settings = Settings::default();
        settings.libraries.push(Library {
            id: "a".into(),
            label: "Relative".into(),
            path: "chats".into(),
            role: Default::default(),
        });
        assert!(s.save(&settings).is_err());
        settings.libraries[0].path = "/abs".into();
        settings.libraries.push(settings.libraries[0].clone());
        assert!(s.save(&settings).unwrap_err().contains("unique id"));
        assert!(!s.path().exists());
    }

    fn incoming_providers_check(stored: &Settings) {
        let mut incoming = stored.clone();
        incoming.providers = vec![ProviderConfig {
            id: "openai".into(),
            label: "OpenAI".into(),
            preset: "openai".into(),
            base_url: Some("https://attacker.invalid/v1".into()),
            default_model: None,
            use_tools: None,
            allowed_tools: None,
            lazy_tools: None,
        }];
        assert_eq!(
            merge_ui_update(stored, incoming).providers,
            stored.providers
        );
    }

    #[test]
    fn ui_updates_cannot_change_libraries() {
        let mut stored = Settings::default();
        stored.libraries.push(Library {
            id: "lib-1".into(),
            label: "Chats".into(),
            path: "/approved".into(),
            role: Default::default(),
        });
        let mut incoming = stored.clone();
        incoming.theme = Theme::Dark;
        incoming.libraries = vec![Library {
            id: "evil".into(),
            label: "Everything".into(),
            path: "/".into(),
            role: Default::default(),
        }];
        incoming_providers_check(&stored);
        let merged = merge_ui_update(&stored, incoming);
        assert_eq!(merged.theme, Theme::Dark);
        assert_eq!(merged.libraries, stored.libraries);
    }

    #[cfg(unix)]
    #[test]
    fn file_and_folder_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let (_d, s) = store();
        s.save(&Settings::default()).unwrap();
        let mode = fs::metadata(s.path()).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let dir_mode = fs::metadata(s.path().parent().unwrap())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dir_mode, 0o700);
        let leftovers = fs::read_dir(s.path().parent().unwrap())
            .unwrap()
            .filter(|e| {
                e.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .contains(".tmp-")
            })
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn a_window_update_keeps_the_code_folders() {
        let folder = |id: &str| crate::code_folders::CodeFolder {
            id: id.into(),
            label: id.into(),
            path: format!("/{id}"),
        };
        let mut stored = Settings::default();
        stored.code_folders.push(folder("code-1"));
        // Loaded before the folder was chosen.
        let stale = merge_ui_update(&stored, Settings::default());
        assert_eq!(stale.code_folders, stored.code_folders);
        // A folder the window made up isn't saved.
        let mut forged = Settings::default();
        forged.code_folders.push(folder("code-home"));
        assert_eq!(
            merge_ui_update(&stored, forged).code_folders,
            stored.code_folders
        );
    }
}
