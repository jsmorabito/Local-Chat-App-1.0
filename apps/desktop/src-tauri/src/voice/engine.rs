//! Speech-to-text engines. Each takes 16 kHz mono samples and returns text; nothing leaves the
//! machine. Whisper (whisper.cpp) is built in; Apple's on-device speech (macOS) is the other.

use std::path::Path;

pub trait Transcriber: Send {
    fn transcribe(&mut self, samples: &[f32], language: &str) -> Result<String, String>;

    /// A live-preview pass while you're still talking. It shares the engine with the final
    /// transcript, so an engine that can block (on a permission prompt, say) must not here.
    fn preview(&mut self, samples: &[f32], language: &str) -> Result<String, String> {
        self.transcribe(samples, language)
    }
}

/// Whisper's own markers for "nothing was said", and its non-speech annotations, are noise to a
/// chat message. Removes bracketed or parenthesised annotations and tidies whitespace.
pub fn clean_transcript(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut depth = 0u32;
    let mut closer = ' ';
    for c in raw.chars() {
        match c {
            '[' | '(' if depth == 0 => {
                depth = 1;
                closer = if c == '[' { ']' } else { ')' };
            }
            c if depth > 0 => {
                if c == closer {
                    depth = 0;
                }
            }
            c => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(feature = "whisper")]
pub struct WhisperEngine {
    context: whisper_rs::WhisperContext,
}

#[cfg(feature = "whisper")]
impl WhisperEngine {
    pub fn load(model: &Path) -> Result<Self, String> {
        // whisper.cpp prints what it decodes (your words) to the terminal by default. With no
        // log backend enabled, this sends all of its output nowhere. Safe to call repeatedly.
        whisper_rs::install_logging_hooks();
        let path = model.to_str().ok_or("The model path isn't valid text.")?;
        let context = whisper_rs::WhisperContext::new_with_params(
            path,
            whisper_rs::WhisperContextParameters::default(),
        )
        .map_err(|e| format!("Couldn't load the speech model: {e}"))?;
        Ok(Self { context })
    }
}

#[cfg(feature = "whisper")]
impl Transcriber for WhisperEngine {
    fn transcribe(&mut self, samples: &[f32], language: &str) -> Result<String, String> {
        use whisper_rs::{FullParams, SamplingStrategy};
        let mut state = self
            .context
            .create_state()
            .map_err(|e| format!("Couldn't start transcribing: {e}"))?;
        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        if language == "auto" {
            params.set_language(None);
            params.set_detect_language(true);
        } else {
            params.set_language(Some(language));
        }
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        params.set_no_context(true);
        let threads = std::thread::available_parallelism()
            .map(|n| n.get().min(8))
            .unwrap_or(4);
        params.set_n_threads(threads as i32);
        state
            .full(params, samples)
            .map_err(|e| format!("Transcribing failed: {e}"))?;
        let mut text = String::new();
        for segment in state.as_iter() {
            text.push_str(&segment.to_string());
            text.push(' ');
        }
        Ok(clean_transcript(&text))
    }
}

/// Loads the engine for a model file.
#[cfg(feature = "whisper")]
pub fn load_whisper(model: &Path) -> Result<Box<dyn Transcriber>, String> {
    Ok(Box::new(WhisperEngine::load(model)?))
}

#[cfg(not(feature = "whisper"))]
pub fn load_whisper(_model: &Path) -> Result<Box<dyn Transcriber>, String> {
    Err("This build of the app doesn't include the Whisper engine.".into())
}

/// Apple's on-device speech recognition.
#[cfg(target_os = "macos")]
pub fn load_apple() -> Result<Box<dyn Transcriber>, String> {
    Ok(Box::new(super::apple::AppleEngine))
}

#[cfg(not(target_os = "macos"))]
pub fn load_apple() -> Result<Box<dyn Transcriber>, String> {
    Err("Apple speech recognition is only on macOS. Choose Whisper in Settings › Voice.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_markers_become_empty() {
        assert_eq!(clean_transcript(" [BLANK_AUDIO] "), "");
        assert_eq!(clean_transcript("(silence)"), "");
    }

    #[test]
    fn annotations_are_removed_from_speech() {
        assert_eq!(
            clean_transcript(" Hello [MUSIC]  there (laughs) friend. "),
            "Hello there friend."
        );
    }

    #[test]
    fn plain_text_is_only_tidied() {
        assert_eq!(
            clean_transcript("  what's   the plan?\n"),
            "what's the plan?"
        );
    }

    #[test]
    fn an_unclosed_annotation_drops_the_rest() {
        assert_eq!(clean_transcript("ok [unfinished"), "ok");
    }
}
