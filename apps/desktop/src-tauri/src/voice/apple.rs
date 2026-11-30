//! Apple's speech recognition (the Speech framework), always on this Mac: every request sets
//! `requiresOnDeviceRecognition`, so audio is never sent to Apple. The language must have its
//! on-device model installed (macOS downloads it when Dictation is turned on for that language).

use super::engine::Transcriber;
use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::NSObjectProtocol;
use objc2::{sel, AllocAnyThread};
use objc2_avf_audio::{AVAudioFormat, AVAudioPCMBuffer};
use objc2_foundation::{NSError, NSLocale, NSOperationQueue, NSString};
use objc2_speech::{
    SFSpeechAudioBufferRecognitionRequest, SFSpeechRecognitionResult, SFSpeechRecognitionTaskHint,
    SFSpeechRecognizer, SFSpeechRecognizerAuthorizationStatus,
};
use std::sync::mpsc;
use std::time::Duration;

const SAMPLE_RATE: f64 = 16_000.0;
/// The framework's "no speech detected" error; not a failure, just nothing to send.
const NO_SPEECH_DOMAIN: &str = "kAFAssistantErrorDomain";
const NO_SPEECH_CODE: isize = 1110;
/// How long the final transcript may take, and a live-preview pass (which must stay out of the
/// final transcript's way, since both use the same engine).
const FINAL_TIMEOUT: Duration = Duration::from_secs(60);
const PREVIEW_TIMEOUT: Duration = Duration::from_secs(8);
const DENIED: &str = "Local Chat isn't allowed to use speech recognition. Turn it on in System Settings › Privacy & Security › Speech Recognition, or choose Whisper in Settings › Voice.";
const UNANSWERED: &str = "macOS is still waiting for you to allow speech recognition. Answer its prompt, or allow it in Settings › Voice, then try again.";

/// Whether the app may use speech recognition, as the settings screen shows it.
pub fn authorization() -> &'static str {
    // SAFETY: a class method with no arguments.
    match unsafe { SFSpeechRecognizer::authorizationStatus() } {
        SFSpeechRecognizerAuthorizationStatus::Authorized => "authorized",
        SFSpeechRecognizerAuthorizationStatus::Denied => "denied",
        SFSpeechRecognizerAuthorizationStatus::Restricted => "restricted",
        _ => "not-determined",
    }
}

/// Asks macOS for permission (it shows its dialog the first time only) and waits for the answer.
pub fn request_authorization() -> &'static str {
    if authorization() != "not-determined" {
        return authorization();
    }
    let (tx, rx) = mpsc::channel();
    let handler = RcBlock::new(move |status: SFSpeechRecognizerAuthorizationStatus| {
        let _ = tx.send(status);
    });
    // SAFETY: the handler is retained by the framework until it has been called.
    unsafe { SFSpeechRecognizer::requestAuthorization(&handler) };
    // The dialog waits on the user; give them a few minutes.
    let _ = rx.recv_timeout(Duration::from_secs(300));
    authorization()
}

/// Picks the recognizer locale for a language setting ("en", "pt-BR", "auto") from the ones the
/// framework supports, given the Mac's own region code (such as "GB"). `None` means use the
/// system's default.
pub fn pick_locale(language: &str, supported: &[String], region: Option<&str>) -> Option<String> {
    let norm = |s: &str| s.replace('_', "-").to_lowercase();
    let want = norm(language.trim());
    if want.is_empty() || want == "auto" {
        return None;
    }
    let supported: Vec<(String, String)> = supported.iter().map(|s| (norm(s), s.clone())).collect();
    let find = |target: &str| {
        supported
            .iter()
            .find(|(n, _)| n == target)
            .map(|(_, s)| s.clone())
    };
    if let Some(exact) = find(&want) {
        return Some(exact);
    }
    let prefix = format!("{want}-");
    // The user's own region first (en with a British Mac is en-GB), then the language's home
    // region (fr-FR), then US English, then any.
    if let Some(region) = region.map(str::to_lowercase).filter(|r| !r.is_empty()) {
        if let Some(s) = find(&format!("{want}-{region}")) {
            return Some(s);
        }
    }
    if let Some(s) =
        find(&format!("{want}-{want}")).or_else(|| (want == "en").then(|| find("en-us")).flatten())
    {
        return Some(s);
    }
    let mut rest: Vec<&(String, String)> = supported
        .iter()
        .filter(|(n, _)| n.starts_with(&prefix))
        .collect();
    rest.sort();
    rest.first().map(|(_, s)| s.clone())
}

fn recognizer(language: &str) -> Result<Retained<SFSpeechRecognizer>, String> {
    // SAFETY: plain property reads and initialisers.
    unsafe {
        let supported: Vec<String> = SFSpeechRecognizer::supportedLocales()
            .allObjects()
            .iter()
            .map(|l| l.localeIdentifier().to_string())
            .collect();
        // `regionCode` is macOS 14+; `countryCode` is the same value on every version.
        #[allow(deprecated)]
        let region = NSLocale::currentLocale()
            .countryCode()
            .map(|c| c.to_string());
        let made = match pick_locale(language, &supported, region.as_deref()) {
            Some(id) => {
                let locale = NSLocale::localeWithLocaleIdentifier(&NSString::from_str(&id));
                SFSpeechRecognizer::initWithLocale(SFSpeechRecognizer::alloc(), &locale)
            }
            None if language.trim().is_empty() || language.trim() == "auto" => {
                SFSpeechRecognizer::init(SFSpeechRecognizer::alloc())
            }
            None => None,
        };
        made.ok_or_else(|| {
            format!("Apple speech recognition doesn't support the language \"{language}\". Set another language, or choose Whisper.")
        })
    }
}

/// Apple's on-device recognizer. Holds nothing between dictations: a recognizer is cheap to make
/// and the language may change.
pub struct AppleEngine;

impl Transcriber for AppleEngine {
    fn transcribe(&mut self, samples: &[f32], language: &str) -> Result<String, String> {
        match request_authorization() {
            "authorized" => {}
            "restricted" => return Err("Speech recognition is restricted on this Mac.".into()),
            "denied" => return Err(DENIED.into()),
            _ => return Err(UNANSWERED.into()),
        }
        recognize(samples, language, FINAL_TIMEOUT)
    }

    /// Never asks for permission (that would put a dialog up mid-recording and hold the engine
    /// while it waits), and gives up quickly.
    fn preview(&mut self, samples: &[f32], language: &str) -> Result<String, String> {
        if authorization() != "authorized" {
            return Err("Speech recognition isn't allowed yet.".into());
        }
        recognize(samples, language, PREVIEW_TIMEOUT)
    }
}

fn recognize(samples: &[f32], language: &str, timeout: Duration) -> Result<String, String> {
    let recognizer = recognizer(language)?;
    // SAFETY: the Speech and AVFAudio calls below are made with valid, retained objects; the
    // buffer is written within its capacity before its length is set.
    unsafe {
        let locale = recognizer.locale().localeIdentifier().to_string();
        if !recognizer.supportsOnDeviceRecognition() {
            return Err(format!(
                    "Apple's on-device speech model for {locale} isn't on this Mac. Turn on Dictation for that language in System Settings › Keyboard to download it, or choose Whisper."
                ));
        }
        if !recognizer.isAvailable() {
            return Err(
                "Apple speech recognition isn't available right now. Try again in a moment.".into(),
            );
        }
        // Results arrive on this queue rather than the main thread, which runs the app.
        recognizer.setQueue(&NSOperationQueue::new());

        let frames = u32::try_from(samples.len()).map_err(|_| "The recording is too long.")?;
        let format = AVAudioFormat::initStandardFormatWithSampleRate_channels(
            AVAudioFormat::alloc(),
            SAMPLE_RATE,
            1,
        )
        .ok_or("Couldn't prepare the audio for speech recognition.")?;
        let buffer = AVAudioPCMBuffer::initWithPCMFormat_frameCapacity(
            AVAudioPCMBuffer::alloc(),
            &format,
            frames,
        )
        .ok_or("Couldn't prepare the audio for speech recognition.")?;
        let channel = (*buffer.floatChannelData()).as_ptr();
        std::ptr::copy_nonoverlapping(samples.as_ptr(), channel, samples.len());
        buffer.setFrameLength(frames);

        let request = SFSpeechAudioBufferRecognitionRequest::new();
        request.setRequiresOnDeviceRecognition(true);
        request.setShouldReportPartialResults(false);
        // Punctuation is macOS 13+; older versions don't know the setting at all.
        if request.respondsToSelector(sel!(setAddsPunctuation:)) {
            request.setAddsPunctuation(true);
        }
        request.setTaskHint(SFSpeechRecognitionTaskHint::Dictation);
        request.appendAudioPCMBuffer(&buffer);
        request.endAudio();

        let (tx, rx) = mpsc::channel::<Result<String, String>>();
        let handler = RcBlock::new(
            move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
                if let Some(error) = error.as_ref() {
                    let no_speech = error.code() == NO_SPEECH_CODE
                        && error.domain().to_string() == NO_SPEECH_DOMAIN;
                    let outcome = if no_speech {
                        Ok(String::new())
                    } else {
                        Err(format!(
                            "Apple speech recognition failed: {}",
                            error.localizedDescription()
                        ))
                    };
                    let _ = tx.send(outcome);
                } else if let Some(result) = result.as_ref() {
                    if result.isFinal() {
                        let text = result.bestTranscription().formattedString().to_string();
                        let _ = tx.send(Ok(text));
                    }
                }
            },
        );
        let task = recognizer.recognitionTaskWithRequest_resultHandler(&request, &handler);
        let outcome = rx.recv_timeout(timeout).unwrap_or_else(|_| {
            task.cancel();
            Err("Apple speech recognition took too long.".into())
        });
        outcome.map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::pick_locale;

    fn ids() -> Vec<String> {
        [
            "en-US", "en-GB", "en_AU", "fr-FR", "fr-CA", "pt-BR", "pt-PT", "zh-CN",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect()
    }

    #[test]
    fn auto_uses_the_system_default() {
        assert_eq!(pick_locale("auto", &ids(), Some("US")), None);
        assert_eq!(pick_locale("", &ids(), Some("US")), None);
    }

    #[test]
    fn an_exact_locale_wins() {
        assert_eq!(
            pick_locale("pt_br", &ids(), Some("US")).as_deref(),
            Some("pt-BR")
        );
    }

    #[test]
    fn a_bare_language_prefers_the_users_region() {
        assert_eq!(
            pick_locale("en", &ids(), Some("GB")).as_deref(),
            Some("en-GB")
        );
        assert_eq!(
            pick_locale("fr", &ids(), Some("CA")).as_deref(),
            Some("fr-CA")
        );
    }

    #[test]
    fn then_its_home_region_or_us_english() {
        assert_eq!(
            pick_locale("fr", &ids(), Some("US")).as_deref(),
            Some("fr-FR")
        );
        assert_eq!(
            pick_locale("en", &ids(), Some("DE")).as_deref(),
            Some("en-US")
        );
        assert_eq!(
            pick_locale("zh", &ids(), Some("US")).as_deref(),
            Some("zh-CN")
        );
    }

    #[test]
    fn a_missing_region_skips_to_the_home_region() {
        assert_eq!(pick_locale("en", &ids(), None).as_deref(), Some("en-US"));
        assert_eq!(
            pick_locale("fr", &ids(), Some("")).as_deref(),
            Some("fr-FR")
        );
    }

    #[test]
    fn unsupported_languages_find_nothing() {
        assert_eq!(pick_locale("xx", &ids(), Some("US")), None);
    }
}
