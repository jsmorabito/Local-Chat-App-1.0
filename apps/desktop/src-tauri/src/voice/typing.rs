//! Dictating straight into another app: when a text field in some other app has the keyboard
//! as you press the talk key, what you say is typed there instead of opening the quick action
//! chat.
//!
//! macOS: the Accessibility API says which element has focus and whether it takes text, and the
//! words are typed as ordinary keyboard events. Both need the Accessibility permission; without
//! it nothing is detected and the talk key opens the quick action chat as before.

/// Splits text into pieces of at most `max` UTF-16 units, never between the two halves of a
/// surrogate pair (one keyboard event carries a limited number of characters).
pub fn utf16_chunks(text: &str, max: usize) -> Vec<Vec<u16>> {
    let mut chunks = Vec::new();
    let mut current: Vec<u16> = Vec::new();
    for ch in text.chars() {
        let mut buf = [0u16; 2];
        let units = ch.encode_utf16(&mut buf);
        if current.len() + units.len() > max.max(2) {
            chunks.push(std::mem::take(&mut current));
        }
        current.extend_from_slice(units);
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    chunks
}

/// The text to type, with a space in front when it would otherwise run into the word before
/// the cursor.
pub fn with_spacing(text: &str, before: Option<char>) -> String {
    let text = text.trim();
    match before {
        Some(c) if !c.is_whitespace() && !text.is_empty() => format!(" {text}"),
        _ => text.to_string(),
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use core_foundation::base::{CFRange, CFRelease, CFTypeRef, TCFType};
    use core_foundation::boolean::CFBoolean;
    use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
    use core_foundation::string::{CFString, CFStringRef};
    use std::ffi::c_void;
    use std::time::{Duration, Instant};

    type AXUIElementRef = *const c_void;
    type AXError = i32;
    const AX_SUCCESS: AXError = 0;
    /// `kAXValueCFRangeType`.
    const AX_VALUE_CF_RANGE: u32 = 4;
    /// `kCGEventSourceStateHIDSystemState`: the keys physically down right now.
    const HID_SYSTEM_STATE: i32 = 1;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCreateApplication(pid: i32) -> AXUIElementRef;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> AXError;
        fn AXUIElementIsAttributeSettable(
            element: AXUIElementRef,
            attribute: CFStringRef,
            settable: *mut u8,
        ) -> AXError;
        fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> AXError;
        fn AXUIElementSetAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: CFTypeRef,
        ) -> AXError;
        fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, seconds: f32) -> AXError;
        fn AXValueGetValue(value: CFTypeRef, kind: u32, out: *mut c_void) -> bool;
        static kAXTrustedCheckOptionPrompt: CFStringRef;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceFlagsState(state: i32) -> u64;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFEqual(a: CFTypeRef, b: CFTypeRef) -> bool;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFStringGetLength(s: CFStringRef) -> isize;
        fn CFStringGetCharacterAtIndex(s: CFStringRef, index: isize) -> u16;
    }

    /// A Core Foundation object this code owns (released when dropped).
    struct Owned(CFTypeRef);

    // SAFETY: Core Foundation reference counting is thread-safe, and the Accessibility API may be
    // called from any thread; the element is only ever read.
    unsafe impl Send for Owned {}
    unsafe impl Sync for Owned {}

    impl Drop for Owned {
        fn drop(&mut self) {
            // SAFETY: created by a Create/Copy call, so this code holds one reference.
            unsafe { CFRelease(self.0) }
        }
    }

    impl Owned {
        fn new(ptr: CFTypeRef) -> Option<Self> {
            (!ptr.is_null()).then_some(Self(ptr))
        }

        fn attribute(&self, name: &str) -> Option<Owned> {
            let name = CFString::new(name);
            let mut value: CFTypeRef = std::ptr::null();
            // SAFETY: `self.0` is a live AXUIElement and `value` receives an owned reference.
            let err = unsafe {
                AXUIElementCopyAttributeValue(self.0, name.as_concrete_TypeRef(), &mut value)
            };
            if err == AX_SUCCESS {
                Owned::new(value)
            } else {
                None
            }
        }

        fn settable(&self, name: &str) -> bool {
            let name = CFString::new(name);
            let mut settable = 0u8;
            // SAFETY: a live element and a valid out pointer.
            let err = unsafe {
                AXUIElementIsAttributeSettable(self.0, name.as_concrete_TypeRef(), &mut settable)
            };
            err == AX_SUCCESS && settable != 0
        }

        fn is_string(&self) -> bool {
            // SAFETY: plain type checks on a live object.
            unsafe { CFGetTypeID(self.0) == CFStringGetTypeID() }
        }

        fn string(&self) -> Option<String> {
            self.is_string().then(|| {
                // SAFETY: checked to be a CFString; the get rule leaves our reference alone.
                unsafe { CFString::wrap_under_get_rule(self.0 as CFStringRef) }.to_string()
            })
        }
    }

    pub fn trusted() -> bool {
        // SAFETY: a plain system call with no arguments.
        unsafe { AXIsProcessTrusted() }
    }

    /// Asks macOS for the Accessibility permission (it opens System Settings' prompt).
    pub fn request() -> bool {
        // SAFETY: the key is a framework constant; the dictionary lives across the call.
        let key = unsafe { CFString::wrap_under_get_rule(kAXTrustedCheckOptionPrompt) };
        let options = CFDictionary::from_CFType_pairs(&[(
            key.as_CFType(),
            CFBoolean::true_value().as_CFType(),
        )]);
        unsafe { AXIsProcessTrustedWithOptions(options.as_concrete_TypeRef()) }
    }

    /// Roles that take typed text. Web pages report their inputs and editable areas with these too.
    const TEXT_ROLES: [&str; 3] = ["AXTextField", "AXTextArea", "AXComboBox"];

    /// The element that has the keyboard, anywhere on the system.
    fn focused_element() -> Option<Owned> {
        // SAFETY: returns an owned reference (or null).
        let system = Owned::new(unsafe { AXUIElementCreateSystemWide() })?;
        // A hung app must not hold up the talk key.
        // SAFETY: a live element.
        unsafe { AXUIElementSetMessagingTimeout(system.0, 0.25) };
        if let Some(found) = system.attribute("AXFocusedUIElement") {
            return Some(found);
        }
        // Chromium and Electron apps often don't answer the system-wide question, but they do
        // answer when asked directly.
        frontmost_app()?.attribute("AXFocusedUIElement")
    }

    /// The app in front, as an accessibility element.
    fn frontmost_app() -> Option<Owned> {
        let pid = objc2_app_kit::NSWorkspace::sharedWorkspace()
            .frontmostApplication()?
            .processIdentifier();
        // SAFETY: returns an owned reference (or null).
        let app = Owned::new(unsafe { AXUIElementCreateApplication(pid) })?;
        // SAFETY: a live element.
        unsafe { AXUIElementSetMessagingTimeout(app.0, 0.25) };
        Some(app)
    }

    enum Found {
        Field(Target),
        /// Focus is somewhere that never takes typing (our own window, a password, read-only text).
        No,
        /// Nothing usable is reported yet; a web app may still be building its tree.
        NotYet,
    }

    fn find_field() -> Found {
        let Some(focused) = focused_element() else {
            return Found::NotYet;
        };
        let mut pid = 0;
        // SAFETY: a live element and a valid out pointer.
        if unsafe { AXUIElementGetPid(focused.0, &mut pid) } != AX_SUCCESS {
            return Found::NotYet;
        }
        // This app's own windows have their own message boxes and keep the quick chat.
        if u32::try_from(pid).ok() == Some(std::process::id()) {
            return Found::No;
        }
        let Some(role) = focused.attribute("AXRole").and_then(|r| r.string()) else {
            return Found::NotYet;
        };
        if !TEXT_ROLES.contains(&role.as_str()) {
            return Found::NotYet;
        }
        // Never type speech into a password field.
        let subrole = focused.attribute("AXSubrole").and_then(|s| s.string());
        if subrole.as_deref() == Some("AXSecureTextField") {
            return Found::No;
        }
        // Chromium and Electron apps (Claude, Slack, VS Code, browsers) get the text pasted, as
        // dictation apps do: their editors take a paste reliably, and what they report about
        // the field (settable or not, same element each time) is not dependable.
        if is_web_app(pid) {
            return Found::Field(Target {
                element: focused,
                pid,
                paste: true,
            });
        }
        // Read-only text (a message being read, a selectable label) reports the same roles
        // but can't take typing; leave those to the quick chat.
        if !(focused.settable("AXValue")
            || focused.settable("AXSelectedText")
            || focused.settable("AXSelectedTextRange"))
        {
            return Found::No;
        }
        Found::Field(Target {
            element: focused,
            pid,
            paste: false,
        })
    }

    /// Whether the app is built on Chromium (they answer to `AXManualAccessibility`).
    fn is_web_app(pid: i32) -> bool {
        // SAFETY: returns an owned reference (or null).
        let Some(app) = Owned::new(unsafe { AXUIElementCreateApplication(pid) }) else {
            return false;
        };
        // SAFETY: a live element.
        unsafe { AXUIElementSetMessagingTimeout(app.0, 0.25) };
        app.attribute("AXManualAccessibility").is_some()
    }

    /// Asks the app that has the keyboard to expose its interface to accessibility. Chromium
    /// and Electron apps do nothing for it until told. True when this just switched it on, so
    /// the caller should give the app a moment.
    fn wake_web_app() -> bool {
        // SAFETY: returns an owned reference (or null).
        let Some(system) = Owned::new(unsafe { AXUIElementCreateSystemWide() }) else {
            return false;
        };
        // SAFETY: a live element.
        unsafe { AXUIElementSetMessagingTimeout(system.0, 0.25) };
        let Some(app) = system
            .attribute("AXFocusedApplication")
            .or_else(frontmost_app)
        else {
            return false;
        };
        let mut pid = 0;
        // SAFETY: a live element and a valid out pointer.
        if unsafe { AXUIElementGetPid(app.0, &mut pid) } != AX_SUCCESS
            || u32::try_from(pid).ok() == Some(std::process::id())
        {
            return false;
        }
        // Only Chromium and Electron apps have this attribute; leave every other app alone (the
        // second switch below changes how native apps animate and how window managers move them).
        let Some(current) = app.attribute("AXManualAccessibility") else {
            return false;
        };
        // SAFETY: two live CF objects.
        if unsafe { CFEqual(current.0, CFBoolean::true_value().as_CFTypeRef()) } {
            return false;
        }
        let name = CFString::new("AXManualAccessibility");
        // SAFETY: a live element, a string key and a boolean; apps that don't know the
        // attribute return an error, which is fine.
        let err = unsafe {
            AXUIElementSetAttributeValue(
                app.0,
                name.as_concrete_TypeRef(),
                CFBoolean::true_value().as_CFTypeRef(),
            )
        };
        // Electron apps look for this older switch too; Claude needs it.
        let name2 = CFString::new("AXEnhancedUserInterface");
        // SAFETY: as above.
        unsafe {
            AXUIElementSetAttributeValue(
                app.0,
                name2.as_concrete_TypeRef(),
                CFBoolean::true_value().as_CFTypeRef(),
            )
        };
        err == AX_SUCCESS
    }

    /// The text field in another app that had the keyboard when the talk key went down.
    pub struct Target {
        element: Owned,
        pid: i32,
        /// Insert by pasting rather than typing.
        paste: bool,
    }

    impl Target {
        /// The focused element, if it is an editable text field in another app.
        ///
        /// Chromium and Electron apps (Claude, Slack, VS Code, browsers) only build the tree this
        /// reads once something asks for accessibility, which takes a moment, so the first try in
        /// such an app is repeated briefly.
        pub fn capture() -> Option<Target> {
            if !trusted() {
                return None;
            }
            let woke = wake_web_app();
            let mut retries = if woke { 6 } else { 0 };
            loop {
                match find_field() {
                    Found::Field(target) => return Some(target),
                    Found::No => return None,
                    Found::NotYet if retries == 0 => return None,
                    Found::NotYet => {
                        retries -= 1;
                        std::thread::sleep(Duration::from_millis(150));
                    }
                }
            }
        }

        /// Puts the text into the field: pasted in web apps, typed elsewhere. Typing is also the
        /// fallback when the clipboard can't be restored after a paste.
        pub fn insert(&self, text: &str) -> Result<(), String> {
            if self.paste {
                match paste_text(text) {
                    Ok(()) => {
                        if let Ok(mut last) = LAST_PASTE.lock() {
                            *last = Some((self.pid, Instant::now()));
                        }
                        return Ok(());
                    }
                    Err(PasteError::Unrestorable) => {}
                    Err(PasteError::Failed(message)) => return Err(message),
                }
            }
            type_text(text)
        }

        /// Whether this field still has the keyboard; if so, the character just before its
        /// cursor (when the app says).
        pub fn still_focused(&self) -> Option<Option<char>> {
            let now = focused_element()?;
            if self.paste {
                // Web apps may hand out a new element each time; the same app will do.
                let mut pid = 0;
                // SAFETY: a live element and a valid out pointer.
                let err = unsafe { AXUIElementGetPid(now.0, &mut pid) };
                if err != AX_SUCCESS || pid != self.pid {
                    return None;
                }
                return Some(match cursor_context(&now) {
                    Some(before) => before,
                    // The app doesn't say what is before the cursor: if the last dictation went
                    // in here a moment ago, this one continues it.
                    None => recently_pasted(self.pid).then_some('x'),
                });
            }
            // SAFETY: two live CF objects.
            if !unsafe { CFEqual(now.0, self.element.0) } {
                return None;
            }
            Some(char_before_cursor(&now))
        }
    }

    fn char_before_cursor(element: &Owned) -> Option<char> {
        cursor_context(element).flatten()
    }

    /// What is before the cursor: `None` when the app doesn't say, `Some(None)` at the start of
    /// the field, otherwise the character.
    fn cursor_context(element: &Owned) -> Option<Option<char>> {
        let range = element.attribute("AXSelectedTextRange")?;
        let mut r = CFRange {
            location: 0,
            length: 0,
        };
        // SAFETY: `range` is an AXValue; `r` is the CFRange it is asked to fill.
        let ok = unsafe {
            AXValueGetValue(
                range.0,
                AX_VALUE_CF_RANGE,
                (&mut r as *mut CFRange).cast::<c_void>(),
            )
        };
        if !ok {
            return None;
        }
        if r.location <= 0 {
            return Some(None);
        }
        let value = element.attribute("AXValue")?;
        if !value.is_string() {
            return None;
        }
        let s = value.0 as CFStringRef;
        // SAFETY: a live CFString, and the index is checked against its length.
        let unit = unsafe {
            if r.location > CFStringGetLength(s) {
                return None;
            }
            CFStringGetCharacterAtIndex(s, r.location - 1)
        };
        // Half of a surrogate pair (an emoji, say) isn't whitespace either.
        Some(Some(char::from_u32(u32::from(unit)).unwrap_or('x')))
    }

    /// How long the focused field's text is, when the app says (used to see a paste land).
    fn focused_value_len() -> Option<isize> {
        let value = focused_element()?.attribute("AXValue")?;
        if !value.is_string() {
            return None;
        }
        // SAFETY: checked to be a live CFString.
        Some(unsafe { CFStringGetLength(value.0 as CFStringRef) })
    }

    /// The app and time of the last paste, so a second dictation in an app that doesn't report
    /// its cursor still gets a space in front.
    static LAST_PASTE: std::sync::Mutex<Option<(i32, Instant)>> = std::sync::Mutex::new(None);

    fn recently_pasted(pid: i32) -> bool {
        LAST_PASTE
            .lock()
            .ok()
            .and_then(|g| *g)
            .is_some_and(|(p, at)| p == pid && at.elapsed() < Duration::from_secs(120))
    }

    /// Waits (up to `limit`) until none of the modifier bits in `mask` are physically down, so
    /// typed text can't be read as a shortcut of the talk key.
    pub fn wait_for_release(mask: u64, limit: Duration) {
        let deadline = Instant::now() + limit;
        // SAFETY: a plain query of the keyboard state.
        while unsafe { CGEventSourceFlagsState(HID_SYSTEM_STATE) } & mask != 0
            && Instant::now() < deadline
        {
            std::thread::sleep(Duration::from_millis(15));
        }
    }

    /// Types the text into whatever has the keyboard, as keyboard events carrying the characters
    /// (no clipboard involved). Nothing is typed if the events can't be made.
    pub fn type_text(text: &str) -> Result<(), String> {
        use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation};
        use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
        let failed = || "Couldn't type into the other app.".to_string();
        let source = CGEventSource::new(CGEventSourceStateID::Private).map_err(|()| failed())?;
        // Make every event first, so a failure types nothing rather than half the text.
        let mut events = Vec::new();
        for chunk in super::utf16_chunks(text, 20) {
            let mut pair = Vec::with_capacity(2);
            for down in [true, false] {
                let event =
                    CGEvent::new_keyboard_event(source.clone(), 0, down).map_err(|()| failed())?;
                // No modifiers: plain text, not a shortcut.
                event.set_flags(CGEventFlags::CGEventFlagNull);
                event.set_string_from_utf16_unchecked(&chunk);
                pair.push(event);
            }
            events.push(pair);
        }
        for pair in events {
            for event in pair {
                event.post(CGEventTapLocation::HID);
            }
            // Give the app a moment, so a slow one doesn't drop or reorder pieces.
            std::thread::sleep(Duration::from_millis(4));
        }
        Ok(())
    }

    enum PasteError {
        /// The clipboard holds something that can't be put back (files, lazily made data).
        Unrestorable,
        Failed(String),
    }

    /// Pastes the text into whatever has the keyboard: it goes on the clipboard, ⌘V is pressed,
    /// and the clipboard is put back as it was (unless you copied something meanwhile). When the
    /// app reports its text, the clipboard is only put back once the text has shown up, and a
    /// paste that never lands is an error.
    fn paste_text(text: &str) -> Result<(), PasteError> {
        use core_graphics::event::{CGEvent, CGEventFlags, CGEventTapLocation};
        use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
        use objc2::rc::Retained;
        use objc2::runtime::ProtocolObject;
        use objc2_app_kit::{
            NSPasteboard, NSPasteboardItem, NSPasteboardTypeString, NSPasteboardWriting,
        };
        use objc2_foundation::{NSArray, NSString};
        let failed = || PasteError::Failed("Couldn't paste into the other app.".to_string());
        const V_KEY: u16 = 9;

        let source = CGEventSource::new(CGEventSourceStateID::Private).map_err(|()| failed())?;
        let mut keys = Vec::new();
        for down in [true, false] {
            let event =
                CGEvent::new_keyboard_event(source.clone(), V_KEY, down).map_err(|()| failed())?;
            event.set_flags(CGEventFlags::CGEventFlagCommand);
            keys.push(event);
        }

        // SAFETY: plain AppKit pasteboard calls, made with objc2's typed wrappers.
        unsafe {
            let board = NSPasteboard::generalPasteboard();
            // Everything on the clipboard now, to put back afterwards.
            let mut saved = Vec::new();
            if let Some(items) = board.pasteboardItems() {
                for item in items.iter() {
                    let copy = NSPasteboardItem::new();
                    for kind in item.types().iter() {
                        // Data that isn't there yet (copied files, promised images) can't be
                        // kept, so don't touch the clipboard: type the text instead.
                        let Some(data) = item.dataForType(&kind) else {
                            return Err(PasteError::Unrestorable);
                        };
                        copy.setData_forType(&data, &kind);
                    }
                    saved.push(copy);
                }
            }
            board.clearContents();
            let item = NSPasteboardItem::new();
            item.setString_forType(&NSString::from_str(text), NSPasteboardTypeString);
            // Clipboard managers skip what is marked transient.
            item.setString_forType(
                &NSString::new(),
                &NSString::from_str("org.nspasteboard.TransientType"),
            );
            let ours: Retained<NSArray<ProtocolObject<dyn NSPasteboardWriting>>> =
                NSArray::from_retained_slice(&[ProtocolObject::from_retained(item)]);
            if !board.writeObjects(&ours) {
                return Err(failed());
            }
            let count = board.changeCount();

            let before = focused_value_len();
            for event in keys {
                event.post(CGEventTapLocation::HID);
            }
            let landed = match before {
                // The app doesn't report its text, so there is nothing to watch: give it time.
                None => {
                    std::thread::sleep(Duration::from_millis(1000));
                    true
                }
                Some(len) => {
                    let deadline = Instant::now() + Duration::from_millis(2000);
                    let mut seen = false;
                    while Instant::now() < deadline {
                        std::thread::sleep(Duration::from_millis(50));
                        if focused_value_len().is_some_and(|now| now != len) {
                            seen = true;
                            break;
                        }
                    }
                    if seen {
                        // A moment for the app to finish reading the clipboard.
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    seen
                }
            };

            if board.changeCount() == count {
                board.clearContents();
                if !saved.is_empty() {
                    let back: Vec<_> = saved
                        .into_iter()
                        .map(ProtocolObject::<dyn NSPasteboardWriting>::from_retained)
                        .collect();
                    board.writeObjects(&NSArray::from_retained_slice(&back));
                }
            }
            if !landed {
                return Err(PasteError::Failed(
                    "The other app didn't take the paste.".to_string(),
                ));
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
pub use mac::{request, trusted, type_text, wait_for_release, Target};

#[cfg(not(target_os = "macos"))]
pub struct Target;
#[cfg(not(target_os = "macos"))]
impl Target {
    pub fn insert(&self, _text: &str) -> Result<(), String> {
        Err("Typing into other apps is only on macOS.".into())
    }
    pub fn capture() -> Option<Target> {
        None
    }
    pub fn still_focused(&self) -> Option<Option<char>> {
        None
    }
}
#[cfg(not(target_os = "macos"))]
pub fn trusted() -> bool {
    false
}
#[cfg(not(target_os = "macos"))]
pub fn request() -> bool {
    false
}
#[cfg(not(target_os = "macos"))]
pub fn wait_for_release(_mask: u64, _limit: std::time::Duration) {}
#[cfg(not(target_os = "macos"))]
pub fn type_text(_text: &str) -> Result<(), String> {
    Err("Typing into other apps is only on macOS.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunks_stay_under_the_limit_and_keep_surrogate_pairs_whole() {
        let text = "ab😀cd😀😀e";
        let chunks = utf16_chunks(text, 3);
        assert!(chunks.iter().all(|c| c.len() <= 3));
        for c in &chunks {
            assert!(String::from_utf16(c).is_ok(), "{c:?}");
        }
        let joined: Vec<u16> = chunks.concat();
        assert_eq!(String::from_utf16(&joined).unwrap(), text);
        assert!(utf16_chunks("", 20).is_empty());
    }

    #[test]
    fn a_space_goes_in_only_after_a_word() {
        assert_eq!(with_spacing("hello", Some('d')), " hello");
        assert_eq!(with_spacing(" hello ", Some(' ')), "hello");
        assert_eq!(with_spacing("hello", Some('\n')), "hello");
        assert_eq!(with_spacing("hello", None), "hello");
        assert_eq!(with_spacing("", Some('d')), "");
    }
}
