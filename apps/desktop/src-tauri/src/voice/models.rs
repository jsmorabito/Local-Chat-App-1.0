//! Whisper model files: the catalog, where they live, and downloading one.
//!
//! Models are plain `ggml-*.bin` files from the whisper.cpp project on Hugging Face. Nothing is
//! bundled: the user picks a model in Settings and the app downloads it once. The server reports
//! each file's SHA-256 (the `x-linked-etag` header of Hugging Face's LFS files), and the download
//! is checked against it, so a truncated or corrupted file is never loaded. This does not defend
//! against a compromised host; it is a check for a bad download.

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::Emitter;

const BASE_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";

/// Event while a model downloads (payload: `DownloadProgress`).
pub const MODEL_PROGRESS: &str = "voice-model-progress";

pub struct ModelSpec {
    pub id: &'static str,
    pub label: &'static str,
    pub file: &'static str,
    /// Approximate size, for the picker (the real size comes from the download).
    pub megabytes: u32,
    pub english_only: bool,
    pub note: &'static str,
}

pub const CATALOG: &[ModelSpec] = &[
    ModelSpec {
        id: "tiny.en",
        label: "Tiny (English)",
        file: "ggml-tiny.en.bin",
        megabytes: 75,
        english_only: true,
        note: "Fastest, least accurate.",
    },
    ModelSpec {
        id: "tiny.en-q8_0",
        label: "Tiny (English, compressed)",
        file: "ggml-tiny.en-q8_0.bin",
        megabytes: 42,
        english_only: true,
        note: "Fastest on older processors.",
    },
    ModelSpec {
        id: "base.en",
        label: "Base (English)",
        file: "ggml-base.en.bin",
        megabytes: 142,
        english_only: true,
        note: "Fast and good for dictation.",
    },
    ModelSpec {
        id: "base.en-q8_0",
        label: "Base (English, compressed)",
        file: "ggml-base.en-q8_0.bin",
        megabytes: 78,
        english_only: true,
        note: "Much faster than Base on older processors.",
    },
    ModelSpec {
        id: "small.en",
        label: "Small (English)",
        file: "ggml-small.en.bin",
        megabytes: 466,
        english_only: true,
        note: "More accurate; a little slower.",
    },
    ModelSpec {
        id: "small",
        label: "Small (multilingual)",
        file: "ggml-small.bin",
        megabytes: 466,
        english_only: false,
        note: "Many languages.",
    },
    ModelSpec {
        id: "large-v3-turbo-q5_0",
        label: "Large v3 Turbo (multilingual, compressed)",
        file: "ggml-large-v3-turbo-q5_0.bin",
        megabytes: 547,
        english_only: false,
        note: "Best accuracy that still runs quickly on Apple Silicon.",
    },
];

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    CATALOG.iter().find(|m| m.id == id)
}

pub fn models_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("models")
}

/// Where a catalog model's file goes. Only catalog ids are accepted, so a model id from the
/// webview can never name a path.
pub fn model_path(config_dir: &Path, id: &str) -> Option<PathBuf> {
    spec(id).map(|m| models_dir(config_dir).join(m.file))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: &'static str,
    pub label: &'static str,
    pub megabytes: u32,
    pub english_only: bool,
    pub note: &'static str,
    pub downloaded: bool,
}

pub fn list(config_dir: &Path) -> Vec<ModelInfo> {
    CATALOG
        .iter()
        .map(|m| ModelInfo {
            id: m.id,
            label: m.label,
            megabytes: m.megabytes,
            english_only: m.english_only,
            note: m.note,
            downloaded: models_dir(config_dir).join(m.file).is_file(),
        })
        .collect()
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub id: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    /// "downloading", "verifying", "done" or "failed".
    pub phase: &'static str,
    pub error: Option<String>,
}

/// The file's SHA-256 as the server reports it, or `None` if it doesn't.
async fn checksum_for(url: &str) -> Result<Option<String>, reqwest::Error> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let head = client.head(url).send().await?;
    Ok(head
        .headers()
        .get("x-linked-etag")
        .and_then(|v| v.to_str().ok())
        .and_then(sha_from_etag))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A lowercase 64-digit hex string from an ETag such as `"abc…"` (quotes and weak marks removed).
pub fn sha_from_etag(etag: &str) -> Option<String> {
    let t = etag.trim().trim_start_matches("W/").trim_matches('"');
    (t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())).then(|| t.to_ascii_lowercase())
}

/// Downloads a catalog model into the models folder. The file appears under its final name only
/// after its checksum matched.
pub async fn download(
    app: &tauri::AppHandle,
    http: &reqwest::Client,
    config_dir: &Path,
    id: &str,
) -> Result<(), String> {
    let spec = spec(id).ok_or("That model isn't in the list.")?;
    let dir = models_dir(config_dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create the models folder: {e}"))?;
    let target = dir.join(spec.file);
    let part = dir.join(format!("{}.part", spec.file));
    let emit = |p: DownloadProgress| {
        let _ = app.emit(MODEL_PROGRESS, p);
    };
    let fail = |message: String| {
        emit(DownloadProgress {
            id: id.into(),
            downloaded: 0,
            total: None,
            phase: "failed",
            error: Some(message.clone()),
        });
        message
    };

    let url = format!("{BASE_URL}/{}", spec.file);
    // The checksum is on the first response (the redirect to the CDN), not the file's own, so
    // read it from a request that doesn't follow redirects.
    let expected = checksum_for(&url)
        .await
        .map_err(|e| fail(format!("Couldn't reach the model server: {e}")))?;
    let response = http
        .get(&url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| fail(format!("Couldn't download the model: {e}")))?;
    let total = response.content_length();

    let mut file = std::fs::File::create(&part)
        .map_err(|e| fail(format!("Couldn't write the model file: {e}")))?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut last_report = 0u64;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = match chunk {
            Ok(c) => c,
            Err(e) => {
                let _ = std::fs::remove_file(&part);
                return Err(fail(format!("The download was interrupted: {e}")));
            }
        };
        hasher.update(&chunk);
        if let Err(e) = file.write_all(&chunk) {
            let _ = std::fs::remove_file(&part);
            return Err(fail(format!("Couldn't write the model file: {e}")));
        }
        downloaded += chunk.len() as u64;
        if downloaded - last_report >= 1_000_000 {
            last_report = downloaded;
            emit(DownloadProgress {
                id: id.into(),
                downloaded,
                total,
                phase: "downloading",
                error: None,
            });
        }
    }
    drop(file);

    emit(DownloadProgress {
        id: id.into(),
        downloaded,
        total,
        phase: "verifying",
        error: None,
    });
    let actual = hex(&hasher.finalize());
    match expected {
        Some(expected) if expected != actual => {
            let _ = std::fs::remove_file(&part);
            return Err(fail(
                "The downloaded model failed its checksum, so it was discarded. Try again.".into(),
            ));
        }
        None => {
            let _ = std::fs::remove_file(&part);
            return Err(fail(
                "The server didn't give a checksum for this model, so it wasn't kept.".into(),
            ));
        }
        _ => {}
    }
    std::fs::rename(&part, &target).map_err(|e| fail(format!("Couldn't save the model: {e}")))?;
    emit(DownloadProgress {
        id: id.into(),
        downloaded,
        total,
        phase: "done",
        error: None,
    });
    Ok(())
}

pub fn remove(config_dir: &Path, id: &str) -> Result<(), String> {
    let path = model_path(config_dir, id).ok_or("That model isn't in the list.")?;
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Couldn't delete the model: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_catalog_ids_become_paths() {
        let dir = Path::new("/cfg");
        assert!(model_path(dir, "base.en")
            .unwrap()
            .ends_with("models/ggml-base.en.bin"));
        assert!(model_path(dir, "../../etc/passwd").is_none());
        assert!(model_path(dir, "").is_none());
    }

    #[test]
    fn catalog_ids_and_files_are_unique() {
        let mut ids: Vec<_> = CATALOG.iter().map(|m| m.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
        for m in CATALOG {
            assert!(
                m.file.starts_with("ggml-") && m.file.ends_with(".bin"),
                "{}",
                m.file
            );
            assert!(!m.file.contains('/'));
        }
    }

    #[test]
    fn etags_become_checksums() {
        let sha = "a".repeat(64);
        assert_eq!(sha_from_etag(&format!("\"{sha}\"")), Some(sha.clone()));
        assert_eq!(sha_from_etag(&format!("W/\"{sha}\"")), Some(sha));
        assert_eq!(sha_from_etag("\"not-a-hash\""), None);
    }

    #[test]
    fn list_marks_downloaded_models() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(models_dir(dir.path())).unwrap();
        std::fs::write(models_dir(dir.path()).join("ggml-tiny.en.bin"), b"x").unwrap();
        let listed = list(dir.path());
        assert!(
            listed
                .iter()
                .find(|m| m.id == "tiny.en")
                .unwrap()
                .downloaded
        );
        assert!(
            !listed
                .iter()
                .find(|m| m.id == "base.en")
                .unwrap()
                .downloaded
        );
    }
}
