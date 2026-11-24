//! Microphone capture. A recording runs on its own thread, because a `cpal` stream can't move
//! between threads, and ends with mono 16 kHz samples, the format Whisper wants.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::SampleFormat;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

/// What Whisper expects.
pub const TARGET_RATE: u32 = 16_000;
/// A recording stops by itself after this long, so a stuck key can't fill memory.
pub const MAX_SECONDS: u32 = 180;

/// The open stream, the samples it fills, and the device's sample rate.
type Opened = (cpal::Stream, Arc<Mutex<Vec<f32>>>, u32);

/// A recording in progress. `finish` ends it and returns the audio.
pub struct Recording {
    level: Level,
    so_far: SoFar,
    stop: Sender<()>,
    thread: JoinHandle<Result<Vec<f32>, String>>,
}

/// The audio a recording has captured so far, readable from another thread while it runs (for a
/// live transcript).
#[derive(Clone)]
pub struct SoFar {
    buffer: Arc<Mutex<Vec<f32>>>,
    rate: u32,
}

impl SoFar {
    /// Everything captured until now, as mono 16 kHz samples.
    pub fn read(&self) -> Vec<f32> {
        let raw = self.buffer.lock().map(|b| b.clone()).unwrap_or_default();
        resample(&raw, self.rate, TARGET_RATE)
    }
}

/// How loud the last bit of audio was (0 to 1), updated by the microphone thread, for a live
/// waveform. Shared so another thread can read it while the recording runs.
pub type Level = Arc<AtomicU32>;

/// Maps the loudness of speech (RMS around 0.01 to 0.2) onto 0 to 1 for drawing.
pub fn display_level(rms: f32) -> f32 {
    (rms * 8.0).clamp(0.0, 1.0).sqrt()
}

impl Recording {
    /// A handle for reading the live level (0 to 1) while recording.
    pub fn level(&self) -> Level {
        self.level.clone()
    }

    /// A handle for reading the audio captured so far while recording.
    pub fn so_far(&self) -> SoFar {
        self.so_far.clone()
    }

    pub fn read_level(level: &Level) -> f32 {
        f32::from_bits(level.load(Ordering::Relaxed))
    }

    /// Starts recording from the default microphone. Fails quickly if there is none or macOS
    /// denied access, so the caller can say so.
    pub fn start() -> Result<Recording, String> {
        let (stop, stopped) = mpsc::channel::<()>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<SoFar, String>>();
        let level: Level = Arc::new(AtomicU32::new(0));
        let thread_level = level.clone();
        let thread = std::thread::Builder::new()
            .name("voice-capture".into())
            .spawn(move || capture(stopped, ready_tx, thread_level))
            .map_err(|e| format!("Couldn't start recording: {e}"))?;
        match ready_rx.recv() {
            Ok(Ok(so_far)) => Ok(Recording {
                level,
                so_far,
                stop,
                thread,
            }),
            Ok(Err(message)) => {
                let _ = thread.join();
                Err(message)
            }
            Err(_) => Err("Recording stopped before it started.".into()),
        }
    }

    pub fn finish(self) -> Result<Vec<f32>, String> {
        let _ = self.stop.send(());
        self.thread
            .join()
            .map_err(|_| "Recording failed unexpectedly.".to_string())?
    }
}

fn capture(
    stopped: Receiver<()>,
    ready: Sender<Result<SoFar, String>>,
    level: Level,
) -> Result<Vec<f32>, String> {
    // Set by the stream if the device fails mid-recording (for example it is unplugged).
    let failed: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let setup = || -> Result<Opened, String> {
        let host = cpal::default_host();
        let device = host
            .default_input_device()
            .ok_or("No microphone was found.")?;
        let supported = device.default_input_config().map_err(|e| {
            format!("Couldn't open the microphone (is access allowed in System Settings?): {e}")
        })?;
        let format = supported.sample_format();
        let config = supported.config();
        let channels = usize::from(config.channels).max(1);
        let rate = config.sample_rate;
        let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
        let cap = (rate as usize) * (MAX_SECONDS as usize);
        let sink = buffer.clone();
        let on_error = {
            let failed = failed.clone();
            move |e: cpal::Error| {
                if let Ok(mut f) = failed.lock() {
                    *f = Some(format!("The microphone stopped: {e}"));
                }
            }
        };
        // Each callback gets interleaved frames; keep their mono average.
        let push = move |frames: &mut dyn Iterator<Item = f32>| {
            let Ok(mut out) = sink.lock() else { return };
            let mut frame = Vec::with_capacity(channels);
            let (mut energy, mut count) = (0.0f32, 0u32);
            for sample in frames {
                frame.push(sample);
                if frame.len() == channels {
                    let mono = frame.iter().sum::<f32>() / channels as f32;
                    energy += mono * mono;
                    count += 1;
                    if out.len() < cap {
                        out.push(mono);
                    }
                    frame.clear();
                }
            }
            if count > 0 {
                let rms = (energy / count as f32).sqrt();
                level.store(display_level(rms).to_bits(), Ordering::Relaxed);
            }
        };
        let stream = match format {
            SampleFormat::F32 => device.build_input_stream(
                config,
                move |data: &[f32], _: &cpal::InputCallbackInfo| push(&mut data.iter().copied()),
                on_error,
                None,
            ),
            SampleFormat::I16 => device.build_input_stream(
                config,
                move |data: &[i16], _: &cpal::InputCallbackInfo| {
                    push(&mut data.iter().map(|s| f32::from(*s) / 32768.0))
                },
                on_error,
                None,
            ),
            SampleFormat::U16 => device.build_input_stream(
                config,
                move |data: &[u16], _: &cpal::InputCallbackInfo| {
                    push(&mut data.iter().map(|s| (f32::from(*s) - 32768.0) / 32768.0))
                },
                on_error,
                None,
            ),
            other => {
                return Err(format!(
                    "This microphone's format ({other:?}) isn't supported."
                ))
            }
        }
        .map_err(|e| format!("Couldn't start the microphone: {e}"))?;
        stream
            .play()
            .map_err(|e| format!("Couldn't start the microphone: {e}"))?;
        Ok((stream, buffer, rate))
    };

    match setup() {
        Err(message) => {
            let _ = ready.send(Err(message.clone()));
            Err(message)
        }
        Ok((stream, buffer, rate)) => {
            let _ = ready.send(Ok(SoFar {
                buffer: buffer.clone(),
                rate,
            }));
            // Wait for the stop signal (or for the sender to drop).
            let _ = stopped.recv();
            drop(stream);
            let samples = buffer.lock().map(|b| b.clone()).unwrap_or_default();
            if samples.is_empty() {
                if let Some(message) = failed.lock().ok().and_then(|f| f.clone()) {
                    return Err(message);
                }
            }
            Ok(resample(&samples, rate, TARGET_RATE))
        }
    }
}

/// Converts mono audio between sample rates. Going down averages each output sample's span of
/// input (a box filter, enough to avoid harsh aliasing for speech); going up interpolates.
pub fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if input.is_empty() || from == 0 || to == 0 {
        return Vec::new();
    }
    if from == to {
        return input.to_vec();
    }
    let ratio = f64::from(from) / f64::from(to);
    let out_len = ((input.len() as f64) / ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let start = i as f64 * ratio;
        let end = ((i + 1) as f64 * ratio).min(input.len() as f64);
        if ratio > 1.0 {
            let (a, b) = (
                start.floor() as usize,
                (end.ceil() as usize).min(input.len()),
            );
            let slice = &input[a..b.max(a + 1).min(input.len())];
            out.push(slice.iter().sum::<f32>() / slice.len() as f32);
        } else {
            let a = start.floor() as usize;
            let b = (a + 1).min(input.len() - 1);
            let frac = (start - a as f64) as f32;
            out.push(input[a] * (1.0 - frac) + input[b] * frac);
        }
    }
    out
}

/// Loudness of the audio (root mean square), to tell speech from silence.
pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_rate_is_unchanged() {
        assert_eq!(resample(&[0.1, 0.2], 16_000, 16_000), vec![0.1, 0.2]);
    }

    #[test]
    fn downsampling_halves_the_length_and_averages() {
        let out = resample(&[0.0, 1.0, 0.0, 1.0], 32_000, 16_000);
        assert_eq!(out, vec![0.5, 0.5]);
    }

    #[test]
    fn forty_eight_to_sixteen_keeps_a_third() {
        let input = vec![0.25; 4800];
        let out = resample(&input, 48_000, 16_000);
        assert_eq!(out.len(), 1600);
        assert!(out.iter().all(|s| (*s - 0.25).abs() < 1e-6));
    }

    #[test]
    fn upsampling_interpolates() {
        let out = resample(&[0.0, 1.0], 8_000, 16_000);
        assert_eq!(out.len(), 4);
        assert!((out[1] - 0.5).abs() < 1e-6);
    }

    #[test]
    fn empty_input_gives_empty_output() {
        assert!(resample(&[], 48_000, 16_000).is_empty());
    }

    #[test]
    fn the_display_level_stays_between_zero_and_one() {
        assert_eq!(display_level(0.0), 0.0);
        assert_eq!(display_level(5.0), 1.0);
        let quiet = display_level(0.01);
        let loud = display_level(0.1);
        assert!(0.0 < quiet && quiet < loud && loud <= 1.0);
    }

    #[test]
    fn silence_is_quiet_and_speech_is_not() {
        assert!(rms(&[0.0; 100]) < 1e-6);
        assert!(rms(&[0.3, -0.3, 0.3, -0.3]) > 0.2);
    }
}
