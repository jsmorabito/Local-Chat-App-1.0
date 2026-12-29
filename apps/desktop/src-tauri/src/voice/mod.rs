//! Hold-to-talk dictation and the floating quick-chat panel.
//!
//! Holding the trigger key (Right Option by default) records the microphone; letting go
//! transcribes it on this machine and hands the text to the quick-chat panel, which sends it as
//! a chat message. Audio is kept in memory only: it is never written to disk or sent anywhere.
//! When a text field in another app has the keyboard, the text is typed there instead.

#[cfg(target_os = "macos")]
pub mod apple;
pub mod audio;
pub mod engine;
pub mod keys;
pub mod models;
pub mod panel;
pub mod pill;
pub mod typing;

use crate::settings::{SpeechEngine, VoiceSettings};
use crate::{lock, AppState};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Event with the current stage (payload: `StateEvent`).
pub const VOICE_STATE: &str = "voice-state";
/// Event telling the floating chat to open a chat (payload: its "<library id>/<path>" key).
pub const FLOATING_OPEN_CHAT: &str = "floating-open-chat";
/// Sent to the floating window to switch it to one of its views (payload: the view's name).
pub const FLOATING_OPEN_MODE: &str = "floating-open-mode";
/// Event with the live microphone level, 0 to 1, about 20 times a second while listening.
pub const VOICE_LEVEL: &str = "voice-level";
/// Event with finished text, ready to send (payload: `TranscriptEvent`).
pub const VOICE_TRANSCRIPT: &str = "voice-transcript";
/// Event with finished text from dictation for a window's own text box (the main window's message
/// box, from its mic button or the talk key while it has focus, or the floating window's note,
/// from the talk key); payload `TranscriptEvent`. Only that window gets it, not the quick chat.
pub const VOICE_MAIN_TRANSCRIPT: &str = "voice-main-transcript";
/// Event telling a window that the talk key started dictation for its own text box (it had the
/// keyboard), so it shows the listening state as it does for the main window's mic button.
pub const VOICE_MAIN_KEY: &str = "voice-main-key";
/// Whether the app hears a key being held: macOS watches the chosen key, and on Linux KDE reports
/// the app's own shortcut.
const HAS_TALK_KEY: bool = cfg!(any(target_os = "macos", target_os = "linux"));
/// The main window's label.
const MAIN_LABEL: &str = "main";

/// `VoiceState::direct`: where the recording in progress goes.
const DIRECT_NONE: u8 = 0;
const DIRECT_MAIN: u8 = 1;
const DIRECT_NOTE: u8 = 2;
/// Event asking a small window to close itself (payload: its label).
pub const QUICK_CLOSE: &str = "quick-close-requested";
/// The tool that lets the model close the small window its chat is in.
pub const CLOSE_WINDOW_TOOL: &str = "close_window";

/// Event with a live transcript of what has been said so far, while listening (payload:
/// `TranscriptEvent`). Each one replaces the last; the finished text comes as `VOICE_TRANSCRIPT`.
pub const VOICE_PARTIAL: &str = "voice-partial";
/// How long to wait between live transcripts (after each one finishes).
const PREVIEW_GAP: Duration = Duration::from_millis(800);
/// The most recent audio a live transcript covers (one Whisper window).
const PREVIEW_SECONDS: u32 = 25;

/// A press shorter than this is a tap: it starts hands-free listening instead of push-to-talk.
const TAP_MAX: Duration = Duration::from_millis(300);
/// Shorter than this is a stray tap, not speech.
const MIN_SPEECH: Duration = Duration::from_millis(400);
/// Quieter than this (RMS) is silence.
const MIN_LEVEL: f32 = 0.002;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StateEvent {
    /// "idle", "listening", "transcribing" or "error".
    pub state: &'static str,
    /// Why it went idle without text ("too-short", "silence", "cancelled"), or the error.
    pub detail: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct TranscriptEvent {
    pub text: String,
}

/// Where a recording's text goes.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Dest {
    /// The talk key: the quick action window (or a text field in another app).
    Action,
    /// The main window's message box: from its mic button, or the talk key while that window
    /// has focus. The quick window stays hidden.
    Main,
    /// The floating window's note, while that window has focus and the note has the keyboard.
    Note,
}

enum Session {
    Idle,
    /// Recording. The flag is true once a quick tap has "latched" it on (hands-free), so it
    /// keeps going after the key is released.
    Listening(audio::Recording, Instant, bool),
    Busy,
}

pub struct VoiceState {
    key: keys::SharedKey,
    listener_running: AtomicBool,
    /// Whether a tap of Fn opens Home (Settings › General › Experimental).
    home_key: AtomicBool,
    listener_error: Mutex<Option<String>>,
    /// A setup problem to show in Settings (the panel couldn't be created, a shortcut was taken).
    problem: Mutex<Option<String>>,
    session: Mutex<Session>,
    engine: Mutex<Option<(String, Box<dyn engine::Transcriber>)>>,
    downloading: Mutex<HashSet<String>>,
    /// The spots the app recently put the panel at, to tell its own moves from the user's. Move
    /// events arrive late, so several recent spots count, not just the last.
    placed: Mutex<Vec<(i32, i32)>>,
    /// Where the user dragged the panel to, if they have.
    moved: Mutex<Option<(i32, i32)>>,
    /// The size the user dragged the floating chat to, if they have.
    chat_size: Mutex<Option<panel::PanelSize>>,
    /// The size the user dragged the quick action window's chat to, if they have.
    action_size: Mutex<Option<panel::PanelSize>>,
    /// The sizes the app recently gave each window itself, to tell its resizes from the user's.
    chat_sized: Mutex<Vec<(i32, i32)>>,
    action_sized: Mutex<Vec<(i32, i32)>>,
    /// The recording in progress is for one window's own text box (`DIRECT_*`), not the quick
    /// action window.
    direct: AtomicU8,
    /// The main window's message box has the keyboard (as that window last said), so the talk
    /// key dictates into it while the window has focus.
    main_input_focused: AtomicBool,
    /// The floating window's note has the keyboard (as that window last said), so the talk key
    /// dictates into it while the window has focus.
    note_focused: AtomicBool,
    /// The floating window shows its note (it can take the text). When it has gone by the time a
    /// transcript is ready, the text goes to the quick action chat instead of being lost.
    note_open: AtomicBool,
    /// The quick action window shows its chat (resizable) rather than its listening card.
    action_expanded: AtomicBool,
    /// The quick action window was already on screen when this recording started, so typing
    /// into another app leaves it up rather than hiding it.
    action_was_visible: AtomicBool,
    /// The text field in another app that had the keyboard when this recording started, if any:
    /// where the words are typed instead of going to the quick action chat.
    target: Mutex<Option<typing::Target>>,
    /// How many captures of the focused field are still running (the talk key can be released
    /// before one finishes).
    capturing: AtomicUsize,
    /// The chat each small window shows, by window label, so the model in that chat can close it.
    showing: Mutex<HashMap<String, String>>,
}

impl Default for VoiceState {
    fn default() -> Self {
        Self {
            key: keys::SharedKey::new(crate::settings::TriggerKey::default()),
            listener_running: AtomicBool::new(false),
            home_key: AtomicBool::new(false),
            listener_error: Mutex::new(None),
            problem: Mutex::new(None),
            session: Mutex::new(Session::Idle),
            direct: AtomicU8::new(DIRECT_NONE),
            main_input_focused: AtomicBool::new(false),
            note_focused: AtomicBool::new(false),
            note_open: AtomicBool::new(false),
            engine: Mutex::new(None),
            downloading: Mutex::new(HashSet::new()),
            placed: Mutex::new(Vec::new()),
            moved: Mutex::new(None),
            chat_size: Mutex::new(None),
            action_size: Mutex::new(None),
            chat_sized: Mutex::new(Vec::new()),
            action_sized: Mutex::new(Vec::new()),
            action_expanded: AtomicBool::new(false),
            action_was_visible: AtomicBool::new(false),
            target: Mutex::new(None),
            capturing: AtomicUsize::new(0),
            showing: Mutex::new(HashMap::new()),
        }
    }
}

fn voice_state(app: &AppHandle) -> Option<tauri::State<'_, AppState>> {
    app.try_state::<AppState>()
}

fn set_problem(app: &AppHandle, message: Option<String>) {
    if let Some(state) = voice_state(app) {
        if let Ok(mut p) = state.voice.problem.lock() {
            *p = message;
        }
    }
}

fn emit_state(app: &AppHandle, state: &'static str, detail: Option<String>) {
    let typed = detail.as_deref() == Some("typed");
    emit_voice(app, VOICE_STATE, StateEvent { state, detail });
    // The pill follows the recording: it goes once the words are typed (after a tick) or the
    // recording ends some other way, and an error is shown in the quick action window instead.
    match state {
        "idle" if typed => pill::hide_soon(app),
        "idle" => pill::hide(app),
        "error" if pill::is_visible(app) => {
            pill::hide(app);
            let _ = panel::show_inactive(app, panel::Kind::Action);
        }
        _ => {}
    }
}

/// The window whose own text box the recording in progress is for, if any.
fn direct_label(app: &AppHandle) -> Option<&'static str> {
    match voice_state(app)?.voice.direct.load(Ordering::SeqCst) {
        DIRECT_MAIN => Some(MAIN_LABEL),
        DIRECT_NOTE => Some(panel::LABEL),
        _ => None,
    }
}

/// Sends a dictation event to the windows following this recording: just the window whose own
/// text box it is for (the main window's message box, or the floating note: by its mic button or
/// the talk key while it has focus), every window otherwise. The quick action window reacts to
/// every event it gets, so it mustn't see those.
fn emit_voice<S: Serialize + Clone>(app: &AppHandle, event: &str, payload: S) {
    let _ = match direct_label(app) {
        Some(label) => app.emit_to(label, event, payload),
        None => app.emit(event, payload),
    };
}

fn current_settings(app: &AppHandle) -> Option<VoiceSettings> {
    let state = voice_state(app)?;
    let store = lock(&state.settings).ok()?;
    store.load().ok().map(|l| l.settings.voice)
}

fn config_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok()
}

/// Checks voice settings before they are saved.
pub fn validate(voice: &VoiceSettings) -> Result<(), String> {
    let language_ok = voice.language == "auto"
        || ((2..=8).contains(&voice.language.len())
            && voice
                .language
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-'));
    if !language_ok {
        return Err("The language must be a code such as en, or auto.".into());
    }
    if voice.action_prompt.len() > 4000 {
        return Err(
            "The quick action instructions are too long (4,000 characters at most).".into(),
        );
    }
    if voice.action_model.chars().count() > 200 || voice.action_model.chars().any(char::is_control)
    {
        return Err("A model id must be at most 200 characters, on one line.".into());
    }
    if voice
        .action_provider
        .as_deref()
        .is_some_and(|id| id.is_empty() || id.len() > 100 || id.chars().any(char::is_control))
    {
        return Err("That isn't a valid provider.".into());
    }
    if models::spec(&voice.model).is_none() {
        return Err("Choose one of the listed speech models.".into());
    }
    let launcher = voice
        .launcher_shortcut
        .parse::<Shortcut>()
        .map_err(|e| format!("That isn't a valid shortcut: {e}"))?;
    let panel = voice
        .panel_shortcut
        .parse::<Shortcut>()
        .map_err(|e| format!("That isn't a valid shortcut: {e}"))?;
    if launcher == panel {
        return Err("The launcher and the floating window need different shortcuts.".into());
    }
    Ok(())
}

/// Builds the panel window and applies the saved settings. Called once at startup.
pub fn init(app: &AppHandle) {
    for kind in [panel::Kind::Chat, panel::Kind::Action] {
        if let Err(e) = panel::create(app, kind) {
            set_problem(app, Some(e));
        }
    }
    // Made now, hidden, so it appears at once when you dictate into a field.
    // Without it, dictating into a field still works; the quick action window shows instead.
    let _ = pill::create(app);
    // Remember where the user left the panel last time.
    if let (Some(state), Some(spot)) = (voice_state(app), panel::load_position(app)) {
        if let Ok(mut moved) = state.voice.moved.lock() {
            *moved = Some(spot);
        }
    }
    // And the sizes they gave both windows.
    for kind in [panel::Kind::Chat, panel::Kind::Action] {
        if let Some(size) = panel::load_size(app, kind) {
            panel::remember_size(app, kind, size);
        }
    }
    if let Some(voice) = current_settings(app) {
        apply(app, &voice);
    }
}

/// The registration problems as one message, one per line (none when there are none), so each
/// Settings page can show the line about its own shortcut.
fn join_problems(problems: Vec<String>) -> Option<String> {
    if problems.is_empty() {
        None
    } else {
        Some(problems.join("\n"))
    }
}

/// Registers the shortcuts that show or hide the launcher and the floating window, replacing any
/// registered before. They work with hold-to-talk off too: both windows are useful on their own.
fn register_panel_shortcut(app: &AppHandle, voice: &VoiceSettings) {
    let shortcuts = app.global_shortcut();
    let _ = shortcuts.unregister_all();
    let mut problems = Vec::new();
    if let Ok(shortcut) = voice.launcher_shortcut.parse::<Shortcut>() {
        let handle = app.clone();
        if let Err(e) = shortcuts.on_shortcut(shortcut, move |_app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let _ = crate::launcher::toggle(&handle);
            }
        }) {
            problems.push(format!(
                "Couldn't use the launcher shortcut (another app may have it): {e}"
            ));
        }
    }
    if let Ok(shortcut) = voice.panel_shortcut.parse::<Shortcut>() {
        let handle = app.clone();
        if let Err(e) = shortcuts.on_shortcut(shortcut, move |_app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let _ = panel::toggle(&handle, panel::Kind::Chat);
            }
        }) {
            problems.push(format!(
                "Couldn't use the floating window shortcut (another app may have it): {e}"
            ));
        }
    }
    set_problem(app, join_problems(problems));
}

/// Lets Settings record a new shortcut: while it listens, the current one is switched off so
/// pressing it reaches the page like any other keys.
#[tauri::command]
pub fn voice_pause_shortcut(app: AppHandle, paused: bool) {
    if paused {
        let _ = app.global_shortcut().unregister_all();
    } else if let Some(voice) = current_settings(&app) {
        register_panel_shortcut(&app, &voice);
    }
}

/// Starts or updates the key listener and the panel shortcut to match the settings.
pub fn apply(app: &AppHandle, voice: &VoiceSettings) {
    let Some(state) = voice_state(app) else {
        return;
    };
    state.voice.key.set(voice.trigger_key);
    let home = home_key_on(app);
    state.voice.home_key.store(home, Ordering::SeqCst);

    register_panel_shortcut(app, voice);

    preload(app, voice);

    // The hold-to-talk key and the Home key. With one on and the permission missing, ask for it
    // now, so macOS shows its prompt (and lists the app under Input Monitoring) instead of failing
    // silently.
    let listens = voice.enabled || home;
    if listens && !keys::permission::granted() {
        keys::permission::request();
    }
    if HAS_TALK_KEY && listens && !state.voice.listener_running.load(Ordering::SeqCst) {
        start_listener(app);
    }
}

fn home_key_on(app: &AppHandle) -> bool {
    voice_state(app)
        .and_then(|state| lock(&state.settings).ok()?.load().ok())
        .is_some_and(|loaded| loaded.settings.experimental.home)
}

/// A tap of Fn: opens or closes Home, unless Fn is your talk key, which dictation keeps.
fn on_fn_tap(app: &AppHandle) {
    let Some(state) = voice_state(app) else {
        return;
    };
    if !state.voice.home_key.load(Ordering::SeqCst) {
        return;
    }
    if current_settings(app)
        .is_some_and(|v| v.enabled && v.trigger_key == crate::settings::TriggerKey::Fn)
    {
        return;
    }
    // Off the key listener's thread: making the window mustn't hold up your typing.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Nowhere to say it failed from here; tapping again tries again.
        let _ = crate::home::toggle(&app);
    });
}

/// Starts the key listener if voice or the Home key is on and it isn't running. Called whenever a window gains
/// focus, so allowing the app under Input Monitoring in System Settings and switching back is
/// enough, without relaunching it. A no-op when it is already running.
pub fn ensure_listener(app: &AppHandle) {
    let Some(state) = voice_state(app) else {
        return;
    };
    if state.voice.listener_running.load(Ordering::SeqCst) {
        return;
    }
    if HAS_TALK_KEY
        && (state.voice.home_key.load(Ordering::SeqCst)
            || current_settings(app).is_some_and(|v| v.enabled))
    {
        start_listener(app);
    }
}

fn start_listener(app: &AppHandle) {
    let Some(state) = voice_state(app) else {
        return;
    };
    let handle = app.clone();
    let tapped = app.clone();
    let result = keys::start(
        state.voice.key.clone(),
        move |edge| on_edge(&handle, edge),
        move || on_fn_tap(&tapped),
    );
    match result {
        Ok(()) => {
            state.voice.listener_running.store(true, Ordering::SeqCst);
            if let Ok(mut e) = state.voice.listener_error.lock() {
                *e = None;
            }
        }
        Err(message) => {
            if let Ok(mut e) = state.voice.listener_error.lock() {
                *e = Some(message);
            }
        }
    }
}

fn on_edge(app: &AppHandle, edge: keys::KeyEdge) {
    let Some(voice) = current_settings(app) else {
        return;
    };
    if !voice.enabled {
        return;
    }
    match (edge, listening_state(app)) {
        // Tapping the key while hands-free listening is on sends what you said.
        (keys::KeyEdge::Down, Some((true, _))) => finish(app, voice),
        (keys::KeyEdge::Down, _) => begin(app, &voice, key_dest(app), Trigger::TalkKey),
        // Releasing after a quick tap keeps listening (hands-free); after a hold, it sends.
        (keys::KeyEdge::Up, Some((false, held))) if held < TAP_MAX => latch(app),
        (keys::KeyEdge::Up, Some((false, _))) => finish(app, voice),
        (keys::KeyEdge::Up, _) => {}
        (keys::KeyEdge::Cancel, _) => cancel(app),
    }
}

/// `--dictate`: starts listening hands-free, or sends what was heard when already listening.
/// It goes where the talk key's dictation would. Linux has no talk key, so a desktop shortcut
/// runs this instead.
#[cfg(target_os = "linux")]
pub fn toggle_dictation(app: &AppHandle) -> Result<(), String> {
    let voice = current_settings(app).ok_or("The app isn't ready.")?;
    if !voice.enabled {
        show_action_panel(app, Dest::Action);
        emit_state(
            app,
            "error",
            Some("Turn on dictation in Settings › Voice first.".into()),
        );
    } else if listening_state(app).is_some() {
        finish(app, voice);
    } else {
        begin(app, &voice, key_dest(app), Trigger::Command);
    }
    Ok(())
}

/// While recording: whether it is latched on, and how long it has been going.
fn listening_state(app: &AppHandle) -> Option<(bool, Duration)> {
    let state = voice_state(app)?;
    let session = state.voice.session.lock().ok()?;
    match &*session {
        Session::Listening(_, started, latched) => Some((*latched, started.elapsed())),
        _ => None,
    }
}

fn latch(app: &AppHandle) {
    let Some(state) = voice_state(app) else {
        return;
    };
    let mut recording_level = None;
    if let Ok(mut session) = state.voice.session.lock() {
        if let Session::Listening(recording, _, latched) = &mut *session {
            *latched = true;
            recording_level = Some(recording.level());
        }
    }
    emit_state(app, "listening", Some("latched".into()));
    if let Some(level) = recording_level {
        spawn_latch_timeout(app, level);
    }
}

/// Hands-free listening ends by itself after `audio::MAX_SECONDS` (the most audio that is kept),
/// sending what was heard, so a forgotten tap can't leave the microphone on.
fn spawn_latch_timeout(app: &AppHandle, level: audio::Level) {
    let app = app.clone();
    std::thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(u64::from(audio::MAX_SECONDS));
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_secs(1));
            let Some(state) = voice_state(&app) else {
                return;
            };
            let still_this_recording = state
                .voice
                .session
                .lock()
                .map(|s| {
                    matches!(&*s, Session::Listening(r, _, true) if Arc::ptr_eq(&r.level(), &level))
                })
                .unwrap_or(false);
            if !still_this_recording {
                return;
            }
        }
        if let Some(voice) = current_settings(&app) {
            finish(&app, voice);
        }
    });
}

/// Where the talk key's dictation goes: the main window's message box, or the floating note,
/// while it has the keyboard (the window has focus and so does its box), so talking there types
/// into it; the quick action window otherwise.
fn key_dest(app: &AppHandle) -> Dest {
    let focused = |flag: fn(&VoiceState) -> &AtomicBool, label: &str| {
        voice_state(app).is_some_and(|s| flag(&s.voice).load(Ordering::SeqCst))
            && app
                .get_window(label)
                .is_some_and(|w| w.is_focused().unwrap_or(false))
    };
    choose_dest(
        focused(|v| &v.main_input_focused, MAIN_LABEL),
        focused(|v| &v.note_focused, panel::LABEL),
    )
}

/// The main window's message box wins over the floating note, which wins over the quick action
/// window (only one window has the keyboard, so both being true is a stale flag).
fn choose_dest(main_box_focused: bool, note_focused: bool) -> Dest {
    if main_box_focused {
        Dest::Main
    } else if note_focused {
        Dest::Note
    } else {
        Dest::Action
    }
}

/// Where a finished transcript goes: to the window it was recorded for, unless that is the
/// floating note and the note has gone (the window switched to chat meanwhile), when the text
/// goes to the quick action chat so it isn't lost.
fn transcript_target(direct: Option<&'static str>, note_open: bool) -> Option<&'static str> {
    match direct {
        Some(label) if label == panel::LABEL && !note_open => None,
        other => other,
    }
}

/// What started a recording.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Trigger {
    /// The talk key, held down.
    TalkKey,
    /// The main window's mic button: hands-free, and that window already shows it is listening.
    MicButton,
    /// `--dictate` (Linux): hands-free, until it is run again.
    #[cfg(target_os = "linux")]
    Command,
}

/// Starts a recording for `dest`.
fn begin(app: &AppHandle, voice: &VoiceSettings, dest: Dest, trigger: Trigger) {
    let latched = trigger != Trigger::TalkKey;
    let Some(state) = voice_state(app) else {
        return;
    };
    {
        let Ok(session) = state.voice.session.lock() else {
            return;
        };
        if !matches!(*session, Session::Idle) {
            return;
        }
    }
    // Before anything is emitted, so even an early error goes only to the window that asked.
    let direct = match dest {
        Dest::Action => DIRECT_NONE,
        Dest::Main => DIRECT_MAIN,
        Dest::Note => DIRECT_NOTE,
    };
    state.voice.direct.store(direct, Ordering::SeqCst);
    // Into a window's own box from outside it: tell it first, so it follows this recording's
    // events.
    if trigger != Trigger::MicButton {
        if let Some(label) = direct_label(app) {
            let _ = app.emit_to(label, VOICE_MAIN_KEY, ());
        }
    }
    // Say so before recording if the speech model isn't there yet.
    if voice.engine == SpeechEngine::Whisper {
        let ready = config_dir(app)
            .and_then(|d| models::model_path(&d, &voice.model))
            .is_some_and(|p| p.is_file());
        if !ready {
            show_action_panel(app, dest);
            emit_state(
                app,
                "error",
                Some("Download a speech model in Settings › Voice first.".into()),
            );
            return;
        }
    }
    if voice.engine == SpeechEngine::Apple {
        if let Some(message) = apple_blocked() {
            show_action_panel(app, dest);
            emit_state(app, "error", Some(message.into()));
            return;
        }
    }
    let was_visible = app
        .get_window(panel::ACTION_LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    state
        .voice
        .action_was_visible
        .store(was_visible, Ordering::SeqCst);
    if let Ok(mut target) = state.voice.target.lock() {
        *target = None;
    }
    match audio::Recording::start() {
        Ok(recording) => {
            spawn_level_meter(app, recording.level());
            spawn_preview(app, voice.clone(), recording.level(), recording.so_far());
            let level = recording.level();
            if let Ok(mut session) = state.voice.session.lock() {
                *session = Session::Listening(recording, Instant::now(), latched);
            }
            let into_fields = voice.type_into_fields && dest == Dest::Action;
            // With a field to look for, start with the small pill; the quick action window
            // takes over if there turns out to be none (or it was already open).
            let pill_first = into_fields && !was_visible && typing::trusted();
            if pill_first {
                pill::show(app);
            } else {
                show_action_panel(app, dest);
            }
            if into_fields {
                spawn_capture_target(app, level.clone(), pill_first);
            }
            if latched {
                emit_state(app, "listening", Some("latched".into()));
                spawn_latch_timeout(app, level);
            } else {
                emit_state(app, "listening", None);
            }
        }
        Err(message) => {
            show_action_panel(app, dest);
            emit_state(app, "error", Some(message));
        }
    }
}

/// Recordings for the quick action window show there; the main window's show the listening
/// state and any error itself.
fn show_action_panel(app: &AppHandle, dest: Dest) {
    if dest == Dest::Action {
        let _ = panel::show_inactive(app, panel::Kind::Action);
    }
}

/// Takes the recording out of the session if one is in progress, leaving `next` in its place.
/// A transcription still running (`Busy`) is never disturbed.
fn take_recording(state: &AppState, next: Session) -> Option<(audio::Recording, Instant)> {
    let mut session = state.voice.session.lock().ok()?;
    match std::mem::replace(&mut *session, Session::Idle) {
        Session::Listening(recording, started, _) => {
            *session = next;
            Some((recording, started))
        }
        other => {
            *session = other;
            None
        }
    }
}

/// Sends the microphone level to the panel while this recording is the one in progress.
fn spawn_level_meter(app: &AppHandle, level: audio::Level) {
    let app = app.clone();
    std::thread::spawn(move || {
        // The recording joins the session just after this starts; give it a moment.
        std::thread::sleep(Duration::from_millis(50));
        loop {
            let Some(state) = voice_state(&app) else {
                return;
            };
            let mine = state
                .voice
                .session
                .lock()
                .map(|s| matches!(&*s, Session::Listening(r, _, _) if Arc::ptr_eq(&r.level(), &level)))
                .unwrap_or(false);
            if !mine {
                return;
            }
            emit_voice(&app, VOICE_LEVEL, audio::Recording::read_level(&level));
            std::thread::sleep(Duration::from_millis(50));
        }
    });
}

/// Whether the recording with this level handle is still the one in progress.
fn is_current(app: &AppHandle, level: &audio::Level) -> bool {
    voice_state(app).is_some_and(|state| {
        state.voice.session.lock().is_ok_and(
            |s| matches!(&*s, Session::Listening(r, _, _) if Arc::ptr_eq(&r.level(), level)),
        )
    })
}

/// Transcribes what has been said so far, again and again while this recording runs, and sends
/// each result to the window as a live preview. It never holds up the final transcript: a pass
/// starts only when the engine is free, and nothing is sent once the recording has ended.
fn spawn_preview(app: &AppHandle, voice: VoiceSettings, level: audio::Level, so_far: audio::SoFar) {
    // Until Apple's engine is allowed, the final transcript asks; previews would only fail.
    if voice.engine == SpeechEngine::Apple && apple_authorization() != "authorized" {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let (Some(state), Some(dir)) = (voice_state(&app), config_dir(&app)) else {
            return;
        };
        loop {
            std::thread::sleep(PREVIEW_GAP);
            if !is_current(&app, &level) {
                return;
            }
            let mut samples = so_far.read();
            // Only the last stretch is transcribed again, so each pass stays quick however long
            // you talk (and the final transcript, which waits for a pass in progress, isn't held
            // up); earlier words show as "…" until the final text replaces them.
            let tail = (audio::TARGET_RATE * PREVIEW_SECONDS) as usize;
            let cut = samples.len() > tail;
            if cut {
                samples.drain(..samples.len() - tail);
            }
            // Too little, or too quiet, to be speech yet.
            if samples.len() < (audio::TARGET_RATE as usize) / 2 || audio::rms(&samples) < MIN_LEVEL
            {
                continue;
            }
            let text = {
                let Ok(mut slot) = state.voice.engine.try_lock() else {
                    continue;
                };
                if ensure_engine(&mut slot, &dir, &voice).is_err() {
                    return;
                }
                match slot.as_mut() {
                    Some((_, t)) => t.preview(&samples, &voice.language),
                    None => return,
                }
            };
            if let (Ok(text), true) = (text, is_current(&app, &level)) {
                if !text.is_empty() {
                    let text = if cut { format!("… {text}") } else { text };
                    emit_voice(&app, VOICE_PARTIAL, TranscriptEvent { text });
                }
            }
        }
    });
}

fn cancel(app: &AppHandle) {
    let Some(state) = voice_state(app) else {
        return;
    };
    if let Some((recording, _)) = take_recording(&state, Session::Idle) {
        std::thread::spawn(move || {
            let _ = recording.finish();
        });
        emit_state(app, "idle", Some("cancelled".into()));
    }
}

fn finish(app: &AppHandle, voice: VoiceSettings) {
    let Some(state) = voice_state(app) else {
        return;
    };
    let Some((recording, started)) = take_recording(&state, Session::Busy) else {
        return;
    };
    let held = started.elapsed();
    let app = app.clone();
    emit_state(&app, "transcribing", None);
    std::thread::spawn(move || {
        let outcome = recording
            .finish()
            .and_then(|samples| transcribe(&app, &voice, held, &samples));
        // The note can close while this runs; then its words go to the quick action chat.
        let note_open = voice_state(&app).is_some_and(|s| s.voice.note_open.load(Ordering::SeqCst));
        let direct = transcript_target(direct_label(&app), note_open);
        if direct.is_none() {
            if let Some(state) = voice_state(&app) {
                state.voice.direct.store(DIRECT_NONE, Ordering::SeqCst);
            }
        }
        // Typing happens while the session is still busy, so the talk key can't start another
        // recording until it's done (its events would land out of order).
        let typed = match &outcome {
            Ok(Some(text)) if voice.type_into_fields && direct.is_none() => {
                type_into_target(&app, &voice, text)
            }
            _ => false,
        };
        if let Some(state) = voice_state(&app) {
            if let Ok(mut s) = state.voice.session.lock() {
                *s = Session::Idle;
            }
        }
        match outcome {
            Ok(Some(_)) if typed => {
                emit_state(&app, "idle", Some("typed".into()));
                let was_visible = voice_state(&app)
                    .is_some_and(|s| s.voice.action_was_visible.load(Ordering::SeqCst));
                if !was_visible {
                    panel::hide(&app, panel::Kind::Action);
                }
            }
            Ok(Some(text)) if direct.is_some() => {
                if let Some(label) = direct {
                    let _ = app.emit_to(label, VOICE_MAIN_TRANSCRIPT, TranscriptEvent { text });
                }
                emit_state(&app, "idle", None);
            }
            Ok(Some(text)) => {
                let _ = panel::show(&app, panel::Kind::Action);
                let _ = app.emit(VOICE_TRANSCRIPT, TranscriptEvent { text });
                emit_state(&app, "idle", None);
            }
            Ok(None) => emit_state(&app, "idle", Some("silence".into())),
            Err(message) => emit_state(&app, "error", Some(message)),
        }
    });
}

/// Notes which text field in another app has the keyboard as the talk key goes down (off the
/// key listener's thread, since asking another app can take a moment).
///
/// `pill_shown`: the pill stands in for the quick action window until this finds out whether
/// there is a field; with none, the quick action window opens in its place.
fn spawn_capture_target(app: &AppHandle, level: audio::Level, pill_shown: bool) {
    if let Some(state) = voice_state(app) {
        state.voice.capturing.fetch_add(1, Ordering::SeqCst);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let target = typing::Target::capture();
        if let Some(state) = voice_state(&app) {
            if is_current(&app, &level) {
                if pill_shown && target.is_none() {
                    pill::hide(&app);
                    let _ = panel::show_inactive(&app, panel::Kind::Action);
                }
                if let Ok(mut slot) = state.voice.target.lock() {
                    *slot = target;
                }
            }
            state.voice.capturing.fetch_sub(1, Ordering::SeqCst);
        }
    });
}

/// Types the text into the field that had the keyboard when you started talking, if it still
/// has it. False when there's no such field or typing failed, so the text goes to the quick
/// action chat instead and nothing is lost.
fn type_into_target(app: &AppHandle, voice: &VoiceSettings, text: &str) -> bool {
    let take = || voice_state(app).and_then(|s| s.voice.target.lock().ok()?.take());
    let target = match take() {
        Some(target) => target,
        None => {
            // A short press can end before the field has been found; give the search a moment.
            let waiting =
                voice_state(app).is_some_and(|s| s.voice.capturing.load(Ordering::SeqCst) > 0);
            if !waiting {
                return false;
            }
            for _ in 0..60 {
                std::thread::sleep(Duration::from_millis(25));
                if voice_state(app).is_none_or(|s| s.voice.capturing.load(Ordering::SeqCst) == 0) {
                    break;
                }
            }
            let Some(target) = take() else {
                return false;
            };
            target
        }
    };
    let Some(before) = target.still_focused() else {
        return false;
    };
    // Hands-free listening is sent by pressing the talk key; let it go up first so the text
    // can't be read as a shortcut with that modifier.
    let (_, mask) = keys::key_spec(voice.trigger_key);
    typing::wait_for_release(mask, Duration::from_secs(2));
    let text = typing::with_spacing(text, before);
    target.insert(&text).is_ok()
}

/// Loads the configured engine into `slot` unless it is already there.
fn ensure_engine(
    slot: &mut Option<(String, Box<dyn engine::Transcriber>)>,
    dir: &std::path::Path,
    voice: &VoiceSettings,
) -> Result<(), String> {
    let key = format!("{:?}:{}", voice.engine, voice.model);
    if slot.as_ref().map(|(k, _)| k.as_str()) == Some(key.as_str()) {
        return Ok(());
    }
    *slot = None;
    let loaded = match voice.engine {
        SpeechEngine::Whisper => {
            let path = models::model_path(dir, &voice.model)
                .filter(|p| p.is_file())
                .ok_or("Download a speech model in Settings › Voice first.")?;
            engine::load_whisper(&path)?
        }
        SpeechEngine::Apple => engine::load_apple()?,
    };
    *slot = Some((key, loaded));
    Ok(())
}

/// Loads the speech model in the background so the first dictation doesn't wait for it (the
/// first load compiles GPU code and takes several seconds).
fn preload(app: &AppHandle, voice: &VoiceSettings) {
    if !voice.enabled || voice.engine != SpeechEngine::Whisper {
        return;
    }
    let (app, voice) = (app.clone(), voice.clone());
    std::thread::spawn(move || {
        let (Some(state), Some(dir)) = (voice_state(&app), config_dir(&app)) else {
            return;
        };
        let guard = state.voice.engine.lock();
        if let Ok(mut slot) = guard {
            // A missing model is reported when the user tries to dictate, not here.
            let _ = ensure_engine(&mut slot, &dir, &voice);
        }
    });
}

/// `Ok(None)` means there was nothing to say.
fn transcribe(
    app: &AppHandle,
    voice: &VoiceSettings,
    held: Duration,
    samples: &[f32],
) -> Result<Option<String>, String> {
    if held < MIN_SPEECH || samples.len() < (audio::TARGET_RATE as usize) * 2 / 5 {
        return Ok(None);
    }
    if audio::rms(samples) < MIN_LEVEL {
        return Ok(None);
    }
    let state = voice_state(app).ok_or("The app isn't ready.")?;
    let dir = config_dir(app).ok_or("Couldn't find the app's folder.")?;
    let mut slot = state
        .voice
        .engine
        .lock()
        .map_err(|_| "internal lock poisoned".to_string())?;
    ensure_engine(&mut slot, &dir, voice)?;
    let (_, transcriber) = slot.as_mut().ok_or("The speech engine isn't loaded.")?;
    let text = transcriber.transcribe(samples, &voice.language)?;
    Ok((!text.is_empty()).then_some(text))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    /// This build can listen for the key (macOS only for now).
    pub supported: bool,
    /// Dictation can be started and stopped with `--dictate` (Linux).
    pub command: bool,
    pub key_permission: bool,
    pub listener_running: bool,
    pub error: Option<String>,
    pub whisper_built_in: bool,
    /// Apple speech recognition permission: "authorized", "denied", "restricted",
    /// "not-determined", or "unsupported" off macOS.
    pub apple_speech: String,
    /// Allowed to see which text field has focus and type into it (Accessibility).
    pub accessibility: bool,
    pub models: Vec<models::ModelInfo>,
    pub downloading: Vec<String>,
}

fn status(app: &AppHandle) -> Result<VoiceStatus, String> {
    let state = voice_state(app).ok_or("The app isn't ready.")?;
    let dir = config_dir(app).ok_or("Couldn't find the app's folder.")?;
    let error = lock(&state.voice.listener_error)?
        .clone()
        .or(lock(&state.voice.problem)?.clone());
    let downloading = lock(&state.voice.downloading)?.iter().cloned().collect();
    Ok(VoiceStatus {
        supported: cfg!(target_os = "macos"),
        command: cfg!(target_os = "linux"),
        key_permission: keys::permission::granted(),
        listener_running: state.voice.listener_running.load(Ordering::SeqCst),
        error,
        whisper_built_in: cfg!(feature = "whisper"),
        apple_speech: apple_authorization().into(),
        accessibility: typing::trusted(),
        models: models::list(&dir),
        downloading,
    })
}

#[tauri::command]
pub fn voice_status(app: AppHandle) -> Result<VoiceStatus, String> {
    status(&app)
}

/// Asks macOS to allow watching the trigger key, then tries to start the listener.
#[tauri::command]
pub fn voice_request_permission(app: AppHandle) -> Result<VoiceStatus, String> {
    keys::permission::request();
    if let Some(state) = voice_state(&app) {
        if !state.voice.listener_running.load(Ordering::SeqCst) {
            start_listener(&app);
        }
    }
    status(&app)
}

/// Asks macOS to let the app see the focused text field and type into it (Accessibility). macOS
/// shows its prompt, which leads to System Settings; the answer comes later, so this returns the
/// status as it is now.
#[tauri::command]
pub fn voice_request_accessibility(app: AppHandle) -> Result<VoiceStatus, String> {
    typing::request();
    status(&app)
}

/// Forgets what macOS has recorded for this app under Input Monitoring and Accessibility, then
/// asks for both again. A grant belongs to the app's code signature; after an update the old
/// entry can still show as on while it no longer applies, and only starting it over clears
/// that. The key listener keeps running with the old state until the app restarts.
#[tauri::command]
pub fn voice_reset_permissions(app: AppHandle) -> Result<VoiceStatus, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    if !is_bundled(&exe) {
        return Err("Run Fix permissions from the installed Interfacer app. Started from a terminal or editor, macOS gives the permissions to that program, so there is nothing of this app's to reset.".into());
    }
    reset_permissions(&app.config().identifier)?;
    keys::permission::request();
    typing::request();
    status(&app)
}

/// Event telling every window the app is about to restart, so one with text it hasn't saved yet
/// (the floating note saves a moment after you stop typing) saves it first.
pub const APP_WILL_RESTART: &str = "app-will-restart";
/// How long windows get to save before the app restarts.
const RESTART_GRACE: Duration = Duration::from_millis(800);

/// Restarts the app, so the key listener starts over with the permissions as they now are.
#[tauri::command]
pub fn voice_restart_app(app: AppHandle) {
    let _ = app.emit(APP_WILL_RESTART, ());
    std::thread::spawn(move || {
        std::thread::sleep(RESTART_GRACE);
        app.restart();
    });
}

/// Whether the program is the one inside an app bundle (not a development build run from a
/// terminal).
fn is_bundled(exe: &std::path::Path) -> bool {
    exe.to_string_lossy().contains(".app/Contents/MacOS/")
}

#[cfg(target_os = "macos")]
fn reset_permissions(bundle_id: &str) -> Result<(), String> {
    for service in ["ListenEvent", "Accessibility"] {
        let done = std::process::Command::new("/usr/bin/tccutil")
            .args(["reset", service, bundle_id])
            .output()
            .map_err(|e| format!("Couldn't reset the {service} permission: {e}"))?;
        if !done.status.success() {
            return Err(format!("Couldn't reset the {service} permission."));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn reset_permissions(_bundle_id: &str) -> Result<(), String> {
    Err("Permissions are only managed on macOS.".into())
}

fn apple_authorization() -> &'static str {
    #[cfg(target_os = "macos")]
    return apple::authorization();
    #[cfg(not(target_os = "macos"))]
    return "unsupported";
}

/// Why Apple speech recognition can't run before recording starts, if it can't. Not asked yet
/// is fine: the first dictation asks.
fn apple_blocked() -> Option<&'static str> {
    match apple_authorization() {
        "denied" => Some("Interfacer isn't allowed to use speech recognition. Turn it on in System Settings › Privacy & Security › Speech Recognition."),
        "restricted" => Some("Speech recognition is restricted on this Mac."),
        "unsupported" => Some("Apple speech recognition is only on macOS. Choose Whisper in Settings › Voice."),
        _ => None,
    }
}

/// Asks macOS to allow speech recognition (Apple's engine) and waits for the answer.
#[tauri::command]
pub async fn voice_request_speech_permission(app: AppHandle) -> Result<VoiceStatus, String> {
    #[cfg(target_os = "macos")]
    tauri::async_runtime::spawn_blocking(apple::request_authorization)
        .await
        .map_err(|e| e.to_string())?;
    status(&app)
}

#[tauri::command]
pub async fn voice_download_model(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let dir = config_dir(&app).ok_or("Couldn't find the app's folder.")?;
    {
        let mut busy = lock(&state.voice.downloading)?;
        if !busy.insert(id.clone()) {
            return Err("That model is already downloading.".into());
        }
    }
    let result = models::download(&app, &state.http, &dir, &id).await;
    lock(&state.voice.downloading)?.remove(&id);
    result
}

#[tauri::command]
pub fn voice_delete_model(
    app: AppHandle,
    state: tauri::State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let dir = config_dir(&app).ok_or("Couldn't find the app's folder.")?;
    // Unload it first so the file isn't in use.
    *lock(&state.voice.engine)? = None;
    models::remove(&dir, &id)
}

/// Starts hands-free dictation for the main window's mic button. The text comes back as
/// `VOICE_MAIN_TRANSCRIPT` once `voice_stop` is called; the quick window stays hidden.
#[tauri::command]
pub fn voice_start_main(app: AppHandle) -> Result<(), String> {
    let voice = current_settings(&app).ok_or("The app isn't ready.")?;
    if !voice.enabled {
        return Err("Turn on dictation in Settings › Voice first.".into());
    }
    let idle = voice_state(&app)
        .is_some_and(|state| matches!(lock(&state.voice.session).as_deref(), Ok(Session::Idle)));
    if !idle {
        return Err("Dictation is already running.".into());
    }
    // The mic button is hands-free from the start: it listens until Done.
    begin(&app, &voice, Dest::Main, Trigger::MicButton);
    Ok(())
}

/// The main window says whether its message box has the keyboard. Other windows' boxes don't
/// count: the talk key already dictates into the quick action window.
#[tauri::command]
pub fn voice_main_input_focus(
    window: tauri::Window,
    state: tauri::State<'_, AppState>,
    focused: bool,
) {
    if window.label() == MAIN_LABEL {
        state
            .voice
            .main_input_focused
            .store(focused, Ordering::SeqCst);
    }
}

/// The floating window says whether its note has the keyboard. Only then does the talk key
/// dictate into the note instead of the quick action window.
#[tauri::command]
pub fn voice_note_focus(window: tauri::Window, state: tauri::State<'_, AppState>, focused: bool) {
    if window.label() == panel::LABEL {
        state.voice.note_focused.store(focused, Ordering::SeqCst);
    }
}

/// The floating window says whether it shows its note (it can take the dictated text).
#[tauri::command]
pub fn voice_note_open(window: tauri::Window, state: tauri::State<'_, AppState>, open: bool) {
    if window.label() == panel::LABEL {
        state.voice.note_open.store(open, Ordering::SeqCst);
    }
}

/// Sends what hands-free listening has heard (the panel's Done button).
#[tauri::command]
pub fn voice_stop(app: AppHandle) {
    if let Some(voice) = current_settings(&app) {
        finish(&app, voice);
    }
}

/// Throws away the current recording (the panel's Cancel button and Esc).
#[tauri::command]
pub fn voice_cancel(app: AppHandle) {
    cancel(&app);
}

/// Opens the floating window on one of its views (`notes`, `chat`, ...), or hides it when it is
/// already open and has the keyboard.
#[cfg(target_os = "linux")]
pub fn toggle_floating_view(app: &AppHandle, view: &str) -> Result<(), String> {
    let label = panel::Kind::Chat.label();
    let open = app
        .get_window(label)
        .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false));
    if open {
        panel::hide(app, panel::Kind::Chat);
        return Ok(());
    }
    panel::show(app, panel::Kind::Chat)?;
    app.emit_to(label, FLOATING_OPEN_MODE, view)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn quick_show(app: AppHandle) -> Result<(), String> {
    panel::show(&app, panel::Kind::Chat)
}

/// Hides the window that asked (the floating chat or the quick action window).
#[tauri::command]
pub fn quick_hide(app: AppHandle, window: tauri::Window) {
    if let Some(kind) = panel::Kind::from_label(window.label()) {
        panel::hide(&app, kind);
    }
}

/// The quick action window switches between its listening card (fitted to its content) and its
/// chat (resizable, at the size you last gave it).
#[tauri::command]
pub fn quick_set_expanded(app: AppHandle, expanded: bool) {
    panel::set_expanded(&app, expanded);
}

/// Fits the quick action window's listening card to its content (the floating chat, and the
/// quick action's chat, keep the size you give them).
#[tauri::command]
pub fn quick_set_height(app: AppHandle, window: tauri::Window, height: f64) {
    if let (true, Some(kind)) = (height.is_finite(), panel::Kind::from_label(window.label())) {
        panel::set_height(&app, kind, height);
    }
}

/// The asking small window now shows this chat (none: a new chat not saved yet).
#[tauri::command]
pub fn quick_showing(
    state: tauri::State<'_, AppState>,
    window: tauri::Window,
    chat_key: Option<String>,
) {
    if panel::Kind::from_label(window.label()).is_none() {
        return;
    }
    if let Ok(mut showing) = state.voice.showing.lock() {
        match chat_key {
            Some(key) => showing.insert(window.label().to_string(), key),
            None => showing.remove(window.label()),
        };
    }
}

/// The label of the small window showing this chat, if one is on screen. A hidden window still
/// remembers its chat, but there's nothing to close, and the chat may be open in the main window.
pub fn window_showing<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    chat_key: &str,
) -> Option<String> {
    let state = app.try_state::<AppState>()?;
    let label = {
        let showing = state.voice.showing.lock().ok()?;
        showing
            .iter()
            .find(|(_, key)| key.as_str() == chat_key)
            .map(|(label, _)| label.clone())?
    };
    let visible = app
        .get_window(&label)
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    visible.then_some(label)
}

/// The close-window tool, offered only to a chat that a small window shows. It needs no approval:
/// it changes nothing but what's on screen, and the chat stays saved.
pub fn close_window_tool() -> crate::gate::ToolInfo {
    crate::gate::ToolInfo {
        name: CLOSE_WINDOW_TOOL.into(),
        description: "Close the small window this chat is open in (the floating chat or the quick action window). Use it when the user asks you to close the window or says they're done. The chat stays saved, and the window comes back with its shortcut or the talk key.".into(),
        input_schema: serde_json::json!({ "type": "object", "properties": {} }),
        kind: crate::gate::ToolKind::Read,
    }
}

/// Asks the small window showing this chat to close; what the model is told.
pub fn request_close<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    chat_key: &str,
) -> crate::gate::Outcome {
    let label = window_showing(app, chat_key);
    let (status, text) = match label {
        Some(label) => {
            let _ = app.emit(QUICK_CLOSE, label.clone());
            let which = if label == panel::ACTION_LABEL {
                "quick action window"
            } else {
                "floating chat"
            };
            (
                crate::gate::OutcomeStatus::Ok,
                format!("Closed the {which}. This chat is saved; you can finish your reply, which the user can read when they open it again."),
            )
        }
        None => (
            crate::gate::OutcomeStatus::Error,
            "This chat isn't open in the floating chat or the quick action window, so there's no window to close.".to_string(),
        ),
    };
    crate::gate::Outcome {
        status,
        result: Some(text),
        reason: None,
        review: None,
        fallback: false,
    }
}

/// A string made safe to drop into a URL path and a script: everything but letters, digits and
/// `-_.~` becomes `%XX` (the same set `encodeURIComponent` leaves alone).
fn percent_encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            other => format!("%{other:02X}"),
        })
        .collect()
}

/// Shows the main window, opening it again if it was closed (the floating windows keep the app
/// running without it), and optionally on one chat. Used by the floating windows' "open in app"
/// buttons and by clicking the Dock icon.
pub fn show_main(app: &AppHandle, chat_key: Option<&str>) -> Result<(), String> {
    open_main(app, chat_key, None)
}

/// Shows the main window on a page of the app (`route` is the page's hash, like `#/settings`).
/// A window that has to be opened again starts on that page; one already open is sent there.
pub fn show_main_at(app: &AppHandle, route: &str) -> Result<(), String> {
    if !route.starts_with("#/") {
        return Err("That isn't a page of the app.".into());
    }
    open_main(app, None, Some(route))
}

fn open_main(app: &AppHandle, chat_key: Option<&str>, route: Option<&str>) -> Result<(), String> {
    if let Some(main) = app.get_window("main") {
        main.show().map_err(|e| e.to_string())?;
        main.unminimize().map_err(|e| e.to_string())?;
        // The screen may have changed since it was last shown.
        crate::window_fit::fit(&main, false);
        main.set_focus().map_err(|e| e.to_string())?;
        if let Some(key) = chat_key {
            let _ = app.emit_to("main", "open-chat", key);
        }
        if let Some(route) = route {
            let _ = app.emit_to("main", "open-route", route);
        }
        return Ok(());
    }
    // It was closed: make a new one from the app's window settings. A new window can't be told
    // what to open once it is running, so its first page is set before the app's scripts start.
    let mut config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or("The main window isn't set up.")?;
    crate::window_fit::fit_new(app, &mut config);
    let mut builder = tauri::WebviewWindowBuilder::from_config(app, &config)
        .map_err(|e| format!("Couldn't reopen the main window: {e}"))?;
    if let Some(key) = chat_key {
        builder = builder.initialization_script(format!(
            "if (!window.location.hash || window.location.hash === '#/') {{ window.location.hash = '#/chat/{}'; }}",
            percent_encode(key)
        ));
    }
    if let Some(route) = route {
        // The route is written into the script as a JSON string, so it can't break out of it.
        let literal = serde_json::to_string(route).map_err(|e| e.to_string())?;
        builder = builder.initialization_script(format!("window.location.hash = {literal};"));
    }
    let main = builder
        .build()
        .map_err(|e| format!("Couldn't reopen the main window: {e}"))?;
    main.set_focus().map_err(|e| e.to_string())
}

/// Brings the main window forward on a given chat (the "open in app" button).
#[tauri::command]
pub fn open_in_main_window(
    app: AppHandle,
    window: tauri::Window,
    chat_key: Option<String>,
) -> Result<(), String> {
    show_main(&app, chat_key.as_deref())?;
    if let Some(kind) = panel::Kind::from_label(window.label()) {
        panel::hide(&app, kind);
    }
    Ok(())
}

/// A small window's link to another page of the app (a settings section): shown in the main
/// window, with the small window hidden. `route` is the page's hash, as the app writes it.
#[tauri::command]
pub fn open_route_in_main_window(
    app: AppHandle,
    window: tauri::Window,
    route: String,
) -> Result<(), String> {
    if !route.starts_with("#/") {
        return Err("That isn't a page of the app.".into());
    }
    show_main(&app, None)?;
    let _ = app.emit_to("main", "open-route", route);
    if let Some(kind) = panel::Kind::from_label(window.label()) {
        panel::hide(&app, kind);
    }
    Ok(())
}

/// The quick action's "Continue in floating chat": closes the quick action window and opens that
/// chat in the floating chat.
#[tauri::command]
pub fn continue_in_floating(app: AppHandle, chat_key: String) -> Result<(), String> {
    panel::hide(&app, panel::Kind::Action);
    open_in_floating(app, chat_key)
}

/// A question typed into Home's Ask box: the quick action window opens over Home and sends it.
#[tauri::command]
pub fn quick_ask(app: AppHandle, text: String) -> Result<(), String> {
    panel::show(&app, panel::Kind::Action)?;
    app.emit_to(panel::ACTION_LABEL, "quick-ask", text)
        .map_err(|e| e.to_string())
}

/// Shows a chat in the floating chat (from the sidebar's menu). Leaves the quick action window
/// alone, since it may be waiting on an approval.
#[tauri::command]
pub fn open_in_floating(app: AppHandle, chat_key: String) -> Result<(), String> {
    panel::show(&app, panel::Kind::Chat)?;
    let _ = app.emit_to(panel::LABEL, FLOATING_OPEN_CHAT, chat_key);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_main_box_beats_the_note_beats_the_quick_action_window() {
        use super::{choose_dest, Dest};
        assert_eq!(choose_dest(true, true), Dest::Main);
        assert_eq!(choose_dest(true, false), Dest::Main);
        assert_eq!(choose_dest(false, true), Dest::Note);
        assert_eq!(choose_dest(false, false), Dest::Action);
    }

    #[test]
    fn a_note_that_has_gone_hands_its_words_to_the_quick_chat() {
        use super::{panel, transcript_target, MAIN_LABEL};
        assert_eq!(
            transcript_target(Some(panel::LABEL), true),
            Some(panel::LABEL)
        );
        assert_eq!(transcript_target(Some(panel::LABEL), false), None);
        // The main window's box doesn't depend on the note.
        assert_eq!(transcript_target(Some(MAIN_LABEL), false), Some(MAIN_LABEL));
        assert_eq!(transcript_target(None, false), None);
    }

    #[test]
    fn only_a_program_inside_an_app_bundle_can_reset_its_permissions() {
        use super::is_bundled;
        use std::path::Path;
        assert!(is_bundled(Path::new(
            "/Applications/Interfacer.app/Contents/MacOS/local-chat"
        )));
        assert!(!is_bundled(Path::new(
            "/Users/me/src/target/debug/local-chat"
        )));
    }

    use super::*;

    #[test]
    fn chat_keys_are_made_safe_for_a_url_and_a_script() {
        assert_eq!(percent_encode("lib-1/My chat.md"), "lib-1%2FMy%20chat.md");
        // Nothing that could end a script string or start another statement survives.
        let evil = percent_encode("x'; alert(1); //\"</script>");
        assert!(
            evil.chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_.~%".contains(c)),
            "{evil}"
        );
        // Non-ASCII is encoded byte by byte, as encodeURIComponent does.
        assert_eq!(percent_encode("é"), "%C3%A9");
    }

    #[test]
    fn default_settings_are_valid() {
        assert!(validate(&VoiceSettings::default()).is_ok());
    }

    #[test]
    fn every_shortcut_the_recorder_can_produce_is_accepted() {
        // Keep in step with `keyName` and the modifiers in src/lib/accelerator.ts.
        let mut keys: Vec<String> = ('A'..='Z').map(String::from).collect();
        keys.extend((0..=9).map(|d| d.to_string()));
        keys.extend((1..=24).map(|n| format!("F{n}")));
        keys.extend(
            [
                "Space",
                "Enter",
                "Tab",
                "Backspace",
                "Delete",
                "Home",
                "End",
                "PageUp",
                "PageDown",
                "Up",
                "Down",
                "Left",
                "Right",
                "Minus",
                "Equal",
                "BracketLeft",
                "BracketRight",
                "Semicolon",
                "Quote",
                "Comma",
                "Period",
                "Slash",
                "Backslash",
                "Backquote",
            ]
            .map(String::from),
        );
        for key in keys {
            let accelerator = format!("Control+Alt+Shift+Command+{key}");
            assert!(
                accelerator.parse::<Shortcut>().is_ok(),
                "{accelerator} isn't accepted"
            );
        }
    }

    #[test]
    fn a_bad_shortcut_is_refused() {
        let v = VoiceSettings {
            panel_shortcut: "Banana+Nothing".into(),
            ..VoiceSettings::default()
        };
        assert!(validate(&v).is_err());
        let v = VoiceSettings {
            launcher_shortcut: "Banana+Nothing".into(),
            ..VoiceSettings::default()
        };
        assert!(validate(&v).is_err());
    }

    #[test]
    fn every_registration_problem_is_kept_one_per_line() {
        assert_eq!(join_problems(vec![]), None);
        assert_eq!(join_problems(vec!["a".into()]), Some("a".into()));
        assert_eq!(
            join_problems(vec!["a".into(), "b".into()]),
            Some("a\nb".into())
        );
    }

    #[test]
    fn the_launcher_and_the_floating_window_cannot_share_a_shortcut() {
        let v = VoiceSettings {
            launcher_shortcut: "Alt+Space".into(),
            panel_shortcut: "alt+space".into(),
            ..VoiceSettings::default()
        };
        assert!(validate(&v).unwrap_err().contains("different shortcuts"));
        // An empty launcher shortcut (a file from before the launcher) isn't saved as it is.
        let v = VoiceSettings {
            launcher_shortcut: String::new(),
            ..VoiceSettings::default()
        };
        assert!(validate(&v).is_err());
    }

    #[test]
    fn quick_actions_wait_for_you_to_send_by_default_and_their_notes_are_capped() {
        let v = VoiceSettings::default();
        assert!(!v.auto_send);
        assert!(v.action_prompt.is_empty());
        assert_eq!(v.action_provider, None);
        assert!(v.action_model.is_empty());
        let bad_model = VoiceSettings {
            action_model: "a\nb".into(),
            ..VoiceSettings::default()
        };
        assert!(validate(&bad_model).is_err());
        let chosen = VoiceSettings {
            action_provider: Some("p-1".into()),
            action_model: "qwen3:8b".into(),
            ..VoiceSettings::default()
        };
        assert!(validate(&chosen).is_ok());
        let long = VoiceSettings {
            action_prompt: "x".repeat(4001),
            ..VoiceSettings::default()
        };
        assert!(validate(&long).is_err());
        let ok = VoiceSettings {
            action_prompt: "x".repeat(4000),
            ..VoiceSettings::default()
        };
        assert!(validate(&ok).is_ok());
    }

    #[test]
    fn an_unknown_model_is_refused() {
        let v = VoiceSettings {
            model: "../evil".into(),
            ..VoiceSettings::default()
        };
        assert!(validate(&v).is_err());
    }

    #[test]
    fn languages_are_short_codes_or_auto() {
        for good in ["en", "auto", "pt-BR"] {
            let v = VoiceSettings {
                language: good.into(),
                ..VoiceSettings::default()
            };
            assert!(validate(&v).is_ok(), "{good}");
        }
        for bad in ["", "e", "english language", "en;rm"] {
            let v = VoiceSettings {
                language: bad.into(),
                ..VoiceSettings::default()
            };
            assert!(validate(&v).is_err(), "{bad}");
        }
    }
}
