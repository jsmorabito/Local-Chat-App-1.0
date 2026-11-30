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
        system.attribute("AXFocusedUIElement")
    }

    /// The text field in another app that had the keyboard when the talk key went down.
    pub struct Target(Owned);

    impl Target {
        /// The focused element, if it is an editable text field in another app.
        pub fn capture() -> Option<Target> {
            if !trusted() {
                return None;
            }
            let focused = focused_element()?;
            let mut pid = 0;
            // SAFETY: a live element and a valid out pointer.
            if unsafe { AXUIElementGetPid(focused.0, &mut pid) } != AX_SUCCESS {
                return None;
            }
            // This app's own windows have their own message boxes and keep the quick chat.
            if u32::try_from(pid).ok() == Some(std::process::id()) {
                return None;
            }
            let role = focused.attribute("AXRole")?.string()?;
            if !TEXT_ROLES.contains(&role.as_str()) {
                return None;
            }
            // Never type speech into a password field.
            let subrole = focused.attribute("AXSubrole").and_then(|s| s.string());
            if subrole.as_deref() == Some("AXSecureTextField") {
                return None;
            }
            // Read-only text (a message being read, a selectable label) reports the same roles
            // but can't take typing; leave those to the quick chat.
            if !(focused.settable("AXValue") || focused.settable("AXSelectedText")) {
                return None;
            }
            Some(Target(focused))
        }

        /// Whether this field still has the keyboard; if so, the character just before its
        /// cursor (when the app says).
        pub fn still_focused(&self) -> Option<Option<char>> {
            let now = focused_element()?;
            // SAFETY: two live CF objects.
            if !unsafe { CFEqual(now.0, self.0 .0) } {
                return None;
            }
            Some(char_before_cursor(&now))
        }
    }

    fn char_before_cursor(element: &Owned) -> Option<char> {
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
        if !ok || r.location <= 0 {
            return None;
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
        Some(char::from_u32(u32::from(unit)).unwrap_or('x'))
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
}

#[cfg(target_os = "macos")]
pub use mac::{request, trusted, type_text, wait_for_release, Target};

#[cfg(not(target_os = "macos"))]
pub struct Target;
#[cfg(not(target_os = "macos"))]
impl Target {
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
