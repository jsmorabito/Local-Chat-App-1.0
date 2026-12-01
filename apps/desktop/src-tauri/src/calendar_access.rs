//! Access to the user's calendars on macOS. macOS lists an app under Privacy & Security ›
//! Calendars only after the app has asked, so Local Chat asks itself, before the Apple Calendar
//! connector (a program Local Chat starts, which macOS treats as acting for Local Chat) is used.
//! The usage text macOS shows is in `Info.plist`.

/// Where access stands, as the app shows it: "full-access", "write-only", "denied",
/// "restricted", "not-determined", or "unsupported" (not on a Mac).
pub type Status = &'static str;

#[cfg(target_os = "macos")]
mod mac {
    use super::Status;
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::Bool;
    use objc2::AllocAnyThread;
    use objc2_event_kit::{EKAuthorizationStatus, EKEntityType, EKEventStore};
    use objc2_foundation::NSError;
    use std::sync::mpsc;
    use std::time::Duration;

    /// A status as the app shows it.
    pub fn label(status: EKAuthorizationStatus) -> Status {
        match status {
            EKAuthorizationStatus::FullAccess => "full-access",
            EKAuthorizationStatus::WriteOnly => "write-only",
            EKAuthorizationStatus::Denied => "denied",
            EKAuthorizationStatus::Restricted => "restricted",
            _ => "not-determined",
        }
    }

    pub fn status() -> Status {
        // SAFETY: a class method taking a plain value.
        label(unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) })
    }

    /// Asks macOS for full access to events (its dialog shows the first time only) and waits for
    /// the answer.
    pub fn request() -> Status {
        if status() != "not-determined" {
            return status();
        }
        let (tx, rx) = mpsc::channel();
        let handler = RcBlock::new(move |granted: Bool, _error: *mut NSError| {
            let _ = tx.send(granted.as_bool());
        });
        // SAFETY: the store is kept alive until the answer arrives, and the handler is retained
        // by the framework until it has been called.
        let store: Retained<EKEventStore> = unsafe { EKEventStore::init(EKEventStore::alloc()) };
        unsafe { store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&handler)) };
        // The dialog waits on the user; give them a few minutes.
        let _ = rx.recv_timeout(Duration::from_secs(300));
        status()
    }
}

/// Where access to calendars stands.
pub fn status() -> Status {
    #[cfg(target_os = "macos")]
    return mac::status();
    #[cfg(not(target_os = "macos"))]
    "unsupported"
}

/// Asks macOS for access, and says where it stands afterwards. Waits for the user, so it must not
/// run where it would hold up the app's window.
pub fn request() -> Status {
    #[cfg(target_os = "macos")]
    return mac::request();
    #[cfg(not(target_os = "macos"))]
    "unsupported"
}

/// Whether a saved connector is Apple Calendar: from the catalog (by its name) or added by hand
/// (by the program it starts).
pub fn is_apple_calendar(name: &str, args: &[String]) -> bool {
    name.trim().eq_ignore_ascii_case("Apple Calendar")
        || args.iter().any(|a| a.contains("mcp-server-apple-events"))
}

/// Opens System Settings at Privacy & Security › Calendars.
pub fn open_privacy_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")
            .status()
            .map_err(|e| format!("Couldn't open System Settings: {e}"))
            .and_then(|s| {
                s.success()
                    .then_some(())
                    .ok_or_else(|| "Couldn't open System Settings".to_string())
            })
    }
    #[cfg(not(target_os = "macos"))]
    Err("This is only on a Mac".into())
}

#[cfg(test)]
mod name_tests {
    use super::is_apple_calendar;

    #[test]
    fn apple_calendar_is_found_by_name_or_by_the_program_it_starts() {
        assert!(is_apple_calendar("Apple Calendar", &[]));
        assert!(is_apple_calendar("  apple calendar ", &[]));
        assert!(is_apple_calendar(
            "My calendar",
            &["-y".into(), "mcp-server-apple-events".into()]
        ));
        assert!(!is_apple_calendar("Linear", &["-y".into(), "other".into()]));
        assert!(!is_apple_calendar("Google Calendar", &[]));
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use objc2_event_kit::EKAuthorizationStatus;

    #[test]
    fn each_answer_macos_can_give_has_a_word() {
        assert_eq!(mac::label(EKAuthorizationStatus::FullAccess), "full-access");
        assert_eq!(mac::label(EKAuthorizationStatus::WriteOnly), "write-only");
        assert_eq!(mac::label(EKAuthorizationStatus::Denied), "denied");
        assert_eq!(mac::label(EKAuthorizationStatus::Restricted), "restricted");
        assert_eq!(
            mac::label(EKAuthorizationStatus::NotDetermined),
            "not-determined"
        );
    }

    #[test]
    fn the_status_is_always_one_of_the_known_words() {
        // Asking for the status never shows a dialog, so it is safe to run here.
        let known = [
            "full-access",
            "write-only",
            "denied",
            "restricted",
            "not-determined",
        ];
        assert!(known.contains(&status()), "{}", status());
    }
}
