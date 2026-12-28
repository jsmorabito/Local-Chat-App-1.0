//! The hold-to-talk key, watched system-wide.
//!
//! macOS: a listen-only event tap (it can't change or swallow any key) sees modifier key
//! changes in every app. It needs the Input Monitoring permission. Linux comes next.
//!
//! The press/release logic is a small state machine kept apart from the OS code, so it is tested
//! on every platform.

// The press-and-release logic and its types are shared with the macOS key listener and the
// tests; on other systems (the listener isn't written yet) only the tests use them.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use crate::settings::TriggerKey;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Arc;

/// What the user did with the trigger key.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyEdge {
    /// Pressed on its own: start listening.
    Down,
    /// Released: stop and transcribe.
    Up,
    /// Another key joined it (a shortcut like Option+E), so it wasn't a request to talk.
    Cancel,
}

/// macOS virtual key code and the device-specific flag bit for each trigger key.
pub fn key_spec(key: TriggerKey) -> (i64, u64) {
    match key {
        TriggerKey::RightOption => (61, 0x0000_0040),
        TriggerKey::RightCommand => (54, 0x0000_0010),
        TriggerKey::RightControl => (62, 0x0000_2000),
        // The Fn / Globe key has no device bit; it is the "secondary Fn" flag.
        TriggerKey::Fn => (63, 0x0080_0000),
    }
}

pub fn key_to_byte(key: TriggerKey) -> u8 {
    match key {
        TriggerKey::RightOption => 0,
        TriggerKey::RightCommand => 1,
        TriggerKey::RightControl => 2,
        TriggerKey::Fn => 3,
    }
}

fn key_from_byte(b: u8) -> TriggerKey {
    match b {
        1 => TriggerKey::RightCommand,
        2 => TriggerKey::RightControl,
        3 => TriggerKey::Fn,
        _ => TriggerKey::RightOption,
    }
}

/// The trigger key, changeable while the listener runs.
#[derive(Clone)]
pub struct SharedKey(Arc<AtomicU8>);

impl SharedKey {
    pub fn new(key: TriggerKey) -> Self {
        Self(Arc::new(AtomicU8::new(key_to_byte(key))))
    }
    pub fn set(&self, key: TriggerKey) {
        self.0.store(key_to_byte(key), Ordering::SeqCst);
    }
    pub fn get(&self) -> TriggerKey {
        key_from_byte(self.0.load(Ordering::SeqCst))
    }
}

/// Turns raw key events into `KeyEdge`s.
#[derive(Default)]
pub struct Machine {
    held: bool,
    cancelled: bool,
}

/// One raw event the OS reported.
#[derive(Debug, Clone, Copy)]
pub enum Raw {
    /// A modifier changed: which key, and the flags after the change.
    Modifier { keycode: i64, flags: u64 },
    /// An ordinary key went down.
    KeyDown,
}

impl Machine {
    pub fn feed(&mut self, trigger: TriggerKey, event: Raw) -> Option<KeyEdge> {
        let (code, mask) = key_spec(trigger);
        match event {
            Raw::Modifier { keycode, flags } if keycode == code => {
                let down = flags & mask != 0;
                match (self.held, down) {
                    (false, true) => {
                        self.held = true;
                        self.cancelled = false;
                        Some(KeyEdge::Down)
                    }
                    (true, false) => {
                        self.held = false;
                        // A cancel was already reported; the release has nothing left to do.
                        (!self.cancelled).then_some(KeyEdge::Up)
                    }
                    _ => None,
                }
            }
            // Another modifier or a typed key while held: a shortcut, not dictation.
            Raw::Modifier { .. } | Raw::KeyDown if self.held && !self.cancelled => {
                self.cancelled = true;
                Some(KeyEdge::Cancel)
            }
            _ => None,
        }
    }
}

/// The longest a press of Fn can last and still count as a tap.
const HOME_TAP_MAX: std::time::Duration = std::time::Duration::from_millis(400);
/// Shift, Control, Option and Command, in an event's flags.
const OTHER_MODIFIERS: u64 = 0x001E_0000;
/// The code some Macs send for the Globe key besides its modifier change. It isn't typing, so it
/// mustn't turn a press of Fn into a shortcut.
#[cfg(target_os = "macos")]
const GLOBE_KEYCODE: i64 = 179;

/// Spots a tap of Fn / Globe on its own, which opens Home: pressed and released quickly with
/// nothing else pressed. Holding it, or using it in a shortcut like Fn+Delete, does nothing.
#[derive(Default)]
pub struct FnTap {
    pressed: Option<std::time::Instant>,
}

impl FnTap {
    /// True when this event completes a tap.
    pub fn feed(&mut self, event: Raw, now: std::time::Instant) -> bool {
        let (code, mask) = key_spec(TriggerKey::Fn);
        match event {
            Raw::Modifier { keycode, flags } if keycode == code => {
                if flags & mask != 0 {
                    self.pressed = (flags & OTHER_MODIFIERS == 0).then_some(now);
                    false
                } else {
                    self.pressed
                        .take()
                        .is_some_and(|at| now.duration_since(at) <= HOME_TAP_MAX)
                }
            }
            _ => {
                self.pressed = None;
                false
            }
        }
    }
}

/// Whether the system has allowed watching keys. Asking can show the macOS prompt once.
#[cfg(target_os = "macos")]
pub mod permission {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightListenEventAccess() -> bool;
        fn CGRequestListenEventAccess() -> bool;
    }
    pub fn granted() -> bool {
        // SAFETY: plain system calls with no arguments.
        unsafe { CGPreflightListenEventAccess() }
    }
    pub fn request() -> bool {
        // SAFETY: as above.
        unsafe { CGRequestListenEventAccess() }
    }
}

#[cfg(not(target_os = "macos"))]
pub mod permission {
    pub fn granted() -> bool {
        false
    }
    pub fn request() -> bool {
        false
    }
}

/// Starts watching the trigger key, and taps of Fn, on a background thread. Returns an error when the system
/// won't allow it (permission missing); the caller can call again after the user allows it.
#[cfg(target_os = "macos")]
pub fn start(
    key: SharedKey,
    on_edge: impl Fn(KeyEdge) + Send + Sync + 'static,
    on_fn_tap: impl Fn() + Send + Sync + 'static,
) -> Result<(), String> {
    use core_foundation::runloop::{kCFRunLoopCommonModes, kCFRunLoopDefaultMode, CFRunLoop};
    use core_graphics::event::{
        CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventType,
        CallbackResult, EventField,
    };
    use std::sync::mpsc;
    use std::sync::Mutex;
    use std::time::Duration;

    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    std::thread::Builder::new()
        .name("voice-keys".into())
        .spawn(move || {
            let machine = Mutex::new((Machine::default(), FnTap::default()));
            let tap = CGEventTap::new(
                CGEventTapLocation::HID,
                CGEventTapPlacement::HeadInsertEventTap,
                CGEventTapOptions::ListenOnly,
                vec![CGEventType::FlagsChanged, CGEventType::KeyDown],
                move |_proxy, kind, event| {
                    let raw = match kind {
                        CGEventType::FlagsChanged => Raw::Modifier {
                            keycode: event
                                .get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE),
                            flags: event.get_flags().bits(),
                        },
                        CGEventType::KeyDown
                            if event
                                .get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE)
                                != GLOBE_KEYCODE =>
                        {
                            Raw::KeyDown
                        }
                        _ => return CallbackResult::Keep,
                    };
                    if let Ok(mut m) = machine.lock() {
                        let (talk, tap) = &mut *m;
                        if let Some(edge) = talk.feed(key.get(), raw) {
                            on_edge(edge);
                        }
                        if tap.feed(raw, std::time::Instant::now()) {
                            on_fn_tap();
                        }
                    }
                    CallbackResult::Keep
                },
            );
            let tap = match tap {
                Ok(t) => t,
                Err(()) => {
                    let _ = ready_tx.send(Err(
                        "macOS hasn't allowed Interfacer to watch the keyboard. Turn it on in System Settings › Privacy & Security › Input Monitoring."
                            .into(),
                    ));
                    return;
                }
            };
            let Ok(source) = tap.mach_port().create_runloop_source(0) else {
                let _ = ready_tx.send(Err("Couldn't watch the keyboard.".into()));
                return;
            };
            CFRunLoop::get_current().add_source(&source, unsafe { kCFRunLoopCommonModes });
            tap.enable();
            let _ = ready_tx.send(Ok(()));
            // macOS switches a tap off if it ever stalls; switching it back on is harmless.
            loop {
                CFRunLoop::run_in_mode(
                    unsafe { kCFRunLoopDefaultMode },
                    Duration::from_secs(2),
                    false,
                );
                tap.enable();
            }
        })
        .map_err(|e| format!("Couldn't watch the keyboard: {e}"))?;
    ready_rx
        .recv()
        .unwrap_or_else(|_| Err("Couldn't watch the keyboard.".into()))
}

/// Linux can't watch a modifier key everywhere, but KDE says when a global shortcut goes down and
/// comes back up. The app registers one, "Dictate" under Local Chat in System Settings, with no
/// keys until you give it some. It only tells apart press and release for shortcuts an app
/// registered itself, not for ones that run a command.
#[cfg(target_os = "linux")]
pub fn start(
    _key: SharedKey,
    on_edge: impl Fn(KeyEdge) + Send + Sync + 'static,
    _on_fn_tap: impl Fn() + Send + Sync + 'static,
) -> Result<(), String> {
    let (ready_tx, ready_rx) = std::sync::mpsc::channel();
    // Its own thread from the start: zbus's blocking calls mustn't run inside an async task.
    std::thread::Builder::new()
        .name("dictate-shortcut".into())
        .spawn(move || match kde::register() {
            Ok(signals) => {
                let _ = ready_tx.send(Ok(()));
                // One thread reads both signals, so a release can't overtake its press.
                for message in signals {
                    let header = message.header();
                    if let Some(edge) = header.member().and_then(|m| kde::edge(m.as_str())) {
                        on_edge(edge);
                    }
                }
            }
            Err(e) => {
                let _ = ready_tx.send(Err(e.to_string()));
            }
        })
        .map_err(|e| format!("Couldn't watch for the shortcut: {e}"))?;
    ready_rx
        .recv()
        .unwrap_or_else(|_| Err("the listener stopped".into()))
        .map_err(|e| format!("Couldn't register the dictation shortcut with KDE: {e}"))
}

#[cfg(target_os = "linux")]
mod kde {
    use super::KeyEdge;
    use zbus::blocking::{proxy::SignalIterator, Connection, Proxy};

    const SERVICE: &str = "org.kde.kglobalaccel";
    /// The component, action, and their names in System Settings. The component must not end in
    /// `.desktop`: KDE would treat it as a command to run and report no release.
    const ACTION: [&str; 4] = [
        "local-chat",
        "dictate",
        "Local Chat",
        "Dictate (tap or hold)",
    ];
    /// `setShortcut`'s "this action is here now". Without its "don't load" flag, the keys the
    /// user saved are kept.
    const SET_PRESENT: u32 = 2;

    pub fn register() -> zbus::Result<SignalIterator<'static>> {
        let bus = Connection::session()?;
        let accel = Proxy::new(&bus, SERVICE, "/kglobalaccel", "org.kde.KGlobalAccel")?;
        accel.call::<_, _, ()>("doRegister", &(&ACTION[..],))?;
        let _: Vec<i32> = accel.call(
            "setShortcut",
            &(&ACTION[..], Vec::<i32>::new(), SET_PRESENT),
        )?;
        let component = Proxy::new(
            &bus,
            SERVICE,
            "/component/local_chat",
            "org.kde.kglobalaccel.Component",
        )?;
        component.receive_all_signals()
    }

    /// A held key also repeats; only going down and coming up matter.
    pub fn edge(signal: &str) -> Option<KeyEdge> {
        match signal {
            "globalShortcutPressed" => Some(KeyEdge::Down),
            "globalShortcutReleased" => Some(KeyEdge::Up),
            _ => None,
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub fn start(
    _key: SharedKey,
    _on_edge: impl Fn(KeyEdge) + Send + Sync + 'static,
    _on_fn_tap: impl Fn() + Send + Sync + 'static,
) -> Result<(), String> {
    Err("Hold-to-talk isn't available on this system yet.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn only_press_and_release_are_edges() {
        assert_eq!(kde::edge("globalShortcutPressed"), Some(KeyEdge::Down));
        assert_eq!(kde::edge("globalShortcutReleased"), Some(KeyEdge::Up));
        assert_eq!(kde::edge("globalShortcutRepeated"), None);
    }

    /// Needs a KDE session: `cargo test kde_reports -- --ignored`.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn kde_reports_the_shortcut_to_the_app() {
        let (tx, rx) = std::sync::mpsc::channel();
        start(
            SharedKey::new(TriggerKey::RightOption),
            move |edge| {
                let _ = tx.send(edge);
            },
            || {},
        )
        .unwrap();
        let bus = zbus::blocking::Connection::session().unwrap();
        bus.call_method(
            Some("org.kde.kglobalaccel"),
            "/component/local_chat",
            Some("org.kde.kglobalaccel.Component"),
            "invokeShortcut",
            &("dictate",),
        )
        .unwrap();
        assert_eq!(
            rx.recv_timeout(std::time::Duration::from_secs(5)),
            Ok(KeyEdge::Down)
        );
    }

    const RIGHT_OPTION: i64 = 61;
    const LEFT_OPTION: i64 = 58;

    fn press(m: &mut Machine, code: i64, flags: u64) -> Option<KeyEdge> {
        m.feed(
            TriggerKey::RightOption,
            Raw::Modifier {
                keycode: code,
                flags,
            },
        )
    }

    #[test]
    fn holding_then_releasing_gives_down_then_up() {
        let mut m = Machine::default();
        assert_eq!(
            press(&mut m, RIGHT_OPTION, 0x40 | 0x80000),
            Some(KeyEdge::Down)
        );
        assert_eq!(press(&mut m, RIGHT_OPTION, 0), Some(KeyEdge::Up));
    }

    /// Feeds Fn changes and other events to a tap watcher, a number of milliseconds apart.
    fn tapped(events: &[(Raw, u64)]) -> bool {
        let mut tap = FnTap::default();
        let mut now = std::time::Instant::now();
        events.iter().fold(false, |seen, (event, after)| {
            now += std::time::Duration::from_millis(*after);
            tap.feed(*event, now) || seen
        })
    }

    fn modifier(keycode: i64, flags: u64) -> Raw {
        Raw::Modifier { keycode, flags }
    }

    #[test]
    fn a_quick_press_of_fn_is_a_tap() {
        assert!(tapped(&[
            (modifier(63, 0x80_0000), 0),
            (modifier(63, 0), 100)
        ]));
    }

    #[test]
    fn holding_fn_is_not_a_tap() {
        assert!(!tapped(&[
            (modifier(63, 0x80_0000), 0),
            (modifier(63, 0), 900)
        ]));
    }

    #[test]
    fn fn_used_in_a_shortcut_is_not_a_tap() {
        // A key typed while it is down.
        assert!(!tapped(&[
            (modifier(63, 0x80_0000), 0),
            (Raw::KeyDown, 50),
            (modifier(63, 0), 50)
        ]));
        // Command pressed while it is down, or already down before it.
        assert!(!tapped(&[
            (modifier(63, 0x80_0000), 0),
            (modifier(55, 0x90_0000), 50),
            (modifier(63, 0x10_0000), 50)
        ]));
        assert!(!tapped(&[
            (modifier(63, 0x90_0000), 0),
            (modifier(63, 0x10_0000), 50)
        ]));
    }

    #[test]
    fn repeats_while_held_are_ignored() {
        let mut m = Machine::default();
        press(&mut m, RIGHT_OPTION, 0x40);
        assert_eq!(press(&mut m, RIGHT_OPTION, 0x40), None);
    }

    #[test]
    fn the_left_option_key_is_not_the_trigger() {
        let mut m = Machine::default();
        assert_eq!(press(&mut m, LEFT_OPTION, 0x20 | 0x80000), None);
    }

    #[test]
    fn typing_while_held_cancels_once_and_the_release_is_silent() {
        let mut m = Machine::default();
        press(&mut m, RIGHT_OPTION, 0x40);
        assert_eq!(
            m.feed(TriggerKey::RightOption, Raw::KeyDown),
            Some(KeyEdge::Cancel)
        );
        assert_eq!(m.feed(TriggerKey::RightOption, Raw::KeyDown), None);
        assert_eq!(press(&mut m, RIGHT_OPTION, 0), None);
    }

    #[test]
    fn another_modifier_while_held_cancels() {
        let mut m = Machine::default();
        press(&mut m, RIGHT_OPTION, 0x40);
        assert_eq!(press(&mut m, 56, 0x2 | 0x40), Some(KeyEdge::Cancel));
    }

    #[test]
    fn typing_when_not_held_does_nothing() {
        let mut m = Machine::default();
        assert_eq!(m.feed(TriggerKey::RightOption, Raw::KeyDown), None);
    }

    #[test]
    fn a_new_press_after_a_cancel_works() {
        let mut m = Machine::default();
        press(&mut m, RIGHT_OPTION, 0x40);
        m.feed(TriggerKey::RightOption, Raw::KeyDown);
        press(&mut m, RIGHT_OPTION, 0);
        assert_eq!(press(&mut m, RIGHT_OPTION, 0x40), Some(KeyEdge::Down));
    }

    #[test]
    fn the_shared_key_round_trips() {
        let k = SharedKey::new(TriggerKey::RightOption);
        for t in [
            TriggerKey::RightCommand,
            TriggerKey::RightControl,
            TriggerKey::Fn,
            TriggerKey::RightOption,
        ] {
            k.set(t);
            assert_eq!(k.get(), t);
        }
    }
}
