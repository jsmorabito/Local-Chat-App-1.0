//! API key storage (build plan task 2.4). This module is the only code that touches the OS
//! keychain (build plan section 3). Keys go to the macOS Keychain or the Linux Secret Service;
//! when Linux has no Secret Service, they go to a file readable only by the user (0600) and the
//! app shows a warning. No command returns a key to the webview.

use keyring_core::{CredentialStore, Error as KeyringError};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use crate::fsutil::write_private_atomic;

/// Keychain service name for this app's entries.
pub const SERVICE: &str = "app.localchat.desktop";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum BackendKind {
    Keychain,
    SecretService,
    File,
    Memory,
}

pub trait SecretBackend: Send + Sync {
    fn kind(&self) -> BackendKind;
    fn get(&self, name: &str) -> Result<Option<String>, String>;
    fn set(&self, name: &str, value: &str) -> Result<(), String>;
    fn delete(&self, name: &str) -> Result<(), String>;
}

/// Names are provider ids and similar: short, lowercase, no paths or separators.
pub fn validate_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.');
    if ok {
        Ok(())
    } else {
        Err("A key name must be 1-64 characters of a-z, 0-9, '-' or '.'".into())
    }
}

fn keyring_message(e: &KeyringError) -> String {
    // Never include secret material; keyring errors carry none, but keep messages generic.
    match e {
        KeyringError::NoStorageAccess(_) => "The system keychain is locked or unavailable".into(),
        KeyringError::PlatformFailure(_) => "The system keychain reported an error".into(),
        other => format!("Keychain error: {other}"),
    }
}

/// A backend on top of a keyring-core credential store (Keychain or Secret Service).
pub struct KeyringBackend {
    store: Arc<CredentialStore>,
    kind: BackendKind,
    service: String,
}

impl KeyringBackend {
    pub fn new(store: Arc<CredentialStore>, kind: BackendKind, service: &str) -> Self {
        Self {
            store,
            kind,
            service: service.to_string(),
        }
    }

    fn entry(&self, name: &str) -> Result<keyring_core::Entry, String> {
        self.store
            .build(&self.service, name, None)
            .map_err(|e| keyring_message(&e))
    }
}

impl SecretBackend for KeyringBackend {
    fn kind(&self) -> BackendKind {
        self.kind
    }
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        match self.entry(name)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(KeyringError::NoEntry) => Ok(None),
            Err(e) => Err(keyring_message(&e)),
        }
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        self.entry(name)?
            .set_password(value)
            .map_err(|e| keyring_message(&e))
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
            Err(e) => Err(keyring_message(&e)),
        }
    }
}

/// Fallback for Linux without a Secret Service: a JSON file with mode 0600.
pub struct FileBackend {
    path: PathBuf,
    lock: Mutex<()>,
}

impl FileBackend {
    pub fn new(config_dir: &Path) -> Self {
        Self::named(config_dir, "secrets.json")
    }

    /// A key file with its own name, so a development build's keys stay apart from the app's.
    pub fn named(config_dir: &Path, file: &str) -> Self {
        Self {
            path: config_dir.join(file),
            lock: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn read(&self) -> Result<BTreeMap<String, String>, String> {
        match fs::read_to_string(&self.path) {
            Ok(text) => {
                serde_json::from_str(&text).map_err(|_| "The key file is damaged".to_string())
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(e) => Err(format!("Couldn't read the key file: {e}")),
        }
    }

    fn write(&self, map: &BTreeMap<String, String>) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(map).map_err(|e| e.to_string())?;
        write_private_atomic(&self.path, &json)
            .map_err(|e| format!("Couldn't write the key file: {e}"))
    }
}

impl SecretBackend for FileBackend {
    fn kind(&self) -> BackendKind {
        BackendKind::File
    }
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        let _g = self.lock.lock().map_err(|_| "key file lock poisoned")?;
        Ok(self.read()?.get(name).cloned())
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        let _g = self.lock.lock().map_err(|_| "key file lock poisoned")?;
        let mut map = self.read()?;
        map.insert(name.to_string(), value.to_string());
        self.write(&map)
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        let _g = self.lock.lock().map_err(|_| "key file lock poisoned")?;
        let mut map = self.read()?;
        if map.remove(name).is_some() {
            self.write(&map)?;
        }
        Ok(())
    }
}

/// In-memory backend for tests.
#[derive(Default)]
pub struct MemoryBackend {
    map: Mutex<BTreeMap<String, String>>,
}

impl SecretBackend for MemoryBackend {
    fn kind(&self) -> BackendKind {
        BackendKind::Memory
    }
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        Ok(self.map.lock().unwrap().get(name).cloned())
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        self.map.lock().unwrap().insert(name.into(), value.into());
        Ok(())
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        self.map.lock().unwrap().remove(name);
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStatus {
    pub backend: BackendKind,
    /// Shown in the UI when keys aren't in a system keychain.
    pub warning: Option<String>,
}

pub struct SecretStore {
    backend: Box<dyn SecretBackend>,
    warning: Option<String>,
}

const PROBE: &str = "probe.availability";

/// Set to `1` to make a development build use the system keychain like the released app.
pub const DEV_KEYCHAIN_VAR: &str = "INTERFACER_DEV_KEYCHAIN";
/// Where a development build keeps its keys.
const DEV_KEY_FILE: &str = "secrets.dev.json";

/// Whether this run keeps keys in a file. Only debug builds ever do: macOS asks again for the
/// keychain password after every rebuild of an app it can't identify by a developer team, so a
/// build run from the source folder uses its own file unless asked not to. A released build never
/// looks at the setting, so it can't be switched off from the environment.
fn dev_uses_file(keychain_var: Option<&str>) -> bool {
    cfg!(debug_assertions) && keychain_var != Some("1")
}

impl SecretStore {
    pub fn with_backend(backend: Box<dyn SecretBackend>, warning: Option<String>) -> Self {
        Self { backend, warning }
    }

    /// Use `primary` if it can be created and answers a read; otherwise fall back to the 0600
    /// file in `config_dir`, with a warning the UI shows.
    pub fn choose(primary: Result<Box<dyn SecretBackend>, String>, config_dir: &Path) -> Self {
        let failure = match primary {
            Ok(backend) => match backend.get(PROBE) {
                Ok(_) => return Self::with_backend(backend, None),
                Err(e) => e,
            },
            Err(e) => e,
        };
        let file = FileBackend::new(config_dir);
        let warning = format!(
            "No system keychain is available ({failure}). API keys are stored in {}, readable only by your user account.",
            file.path().display()
        );
        Self::with_backend(Box::new(file), Some(warning))
    }

    /// The platform's store: Keychain on macOS, Secret Service on Linux, else the file fallback.
    /// A development build uses its own key file instead (see `dev_uses_file`).
    pub fn open_default(config_dir: &Path) -> Self {
        if dev_uses_file(std::env::var(DEV_KEYCHAIN_VAR).ok().as_deref()) {
            let file = FileBackend::named(config_dir, DEV_KEY_FILE);
            let warning = format!(
                "Development build: keys are kept in {}, not the system keychain, so rebuilding doesn't ask for your password each time. Set {DEV_KEYCHAIN_VAR}=1 to use the keychain.",
                file.path().display()
            );
            return Self::with_backend(Box::new(file), Some(warning));
        }
        Self::choose(platform_backend(), config_dir)
    }

    pub fn status(&self) -> StorageStatus {
        StorageStatus {
            backend: self.backend.kind(),
            warning: self.warning.clone(),
        }
    }

    pub fn set(&self, name: &str, value: &str) -> Result<(), String> {
        validate_name(name)?;
        if value.is_empty() {
            return Err("The key is empty".into());
        }
        if value.len() > 8192 {
            return Err("The key is too long".into());
        }
        self.backend.set(name, value)
    }

    pub fn has(&self, name: &str) -> Result<bool, String> {
        validate_name(name)?;
        Ok(self.backend.get(name)?.is_some())
    }

    /// Read a key. Only Rust code calls this (for provider requests); it is never a command.
    pub fn get(&self, name: &str) -> Result<Option<String>, String> {
        validate_name(name)?;
        self.backend.get(name)
    }

    pub fn delete(&self, name: &str) -> Result<(), String> {
        validate_name(name)?;
        self.backend.delete(name)
    }
}

#[cfg(target_os = "macos")]
fn platform_backend() -> Result<Box<dyn SecretBackend>, String> {
    let store =
        apple_native_keyring_store::keychain::Store::new().map_err(|e| keyring_message(&e))?;
    Ok(Box::new(KeyringBackend::new(
        store,
        BackendKind::Keychain,
        SERVICE,
    )))
}

#[cfg(target_os = "linux")]
fn platform_backend() -> Result<Box<dyn SecretBackend>, String> {
    let store = zbus_secret_service_keyring_store::Store::new().map_err(|e| keyring_message(&e))?;
    Ok(Box::new(KeyringBackend::new(
        store,
        BackendKind::SecretService,
        SERVICE,
    )))
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn platform_backend() -> Result<Box<dyn SecretBackend>, String> {
    Err("this platform has no supported keychain".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A backend that can be told to fail, standing in for an unavailable Secret Service.
    struct Broken;
    impl SecretBackend for Broken {
        fn kind(&self) -> BackendKind {
            BackendKind::SecretService
        }
        fn get(&self, _: &str) -> Result<Option<String>, String> {
            Err("no Secret Service on the session bus".into())
        }
        fn set(&self, _: &str, _: &str) -> Result<(), String> {
            Err("unavailable".into())
        }
        fn delete(&self, _: &str) -> Result<(), String> {
            Err("unavailable".into())
        }
    }

    #[test]
    fn a_development_build_uses_a_file_unless_it_is_asked_for_the_keychain() {
        // Tests are debug builds.
        assert!(dev_uses_file(None));
        assert!(dev_uses_file(Some("0")));
        assert!(!dev_uses_file(Some("1")));
    }

    #[test]
    fn the_development_key_file_is_apart_from_the_apps() {
        let dir = tempfile::tempdir().unwrap();
        let dev = FileBackend::named(dir.path(), DEV_KEY_FILE);
        dev.set("k", "v").unwrap();
        assert_eq!(FileBackend::new(dir.path()).get("k").unwrap(), None);
        assert_eq!(dev.get("k").unwrap(), Some("v".into()));
    }

    #[test]
    fn uses_the_keychain_when_it_answers() {
        let dir = tempfile::tempdir().unwrap();
        let store = SecretStore::choose(Ok(Box::new(MemoryBackend::default())), dir.path());
        assert_eq!(store.status().backend, BackendKind::Memory);
        assert!(store.status().warning.is_none());
        store.set("openai", "sk-test").unwrap();
        assert!(store.has("openai").unwrap());
        assert!(!dir.path().join("secrets.json").exists());
    }

    #[test]
    fn falls_back_to_a_private_file_with_a_warning_when_the_keychain_fails() {
        let dir = tempfile::tempdir().unwrap();
        for primary in [
            Err::<Box<dyn SecretBackend>, String>("couldn't connect to D-Bus".into()),
            Ok(Box::new(Broken) as Box<dyn SecretBackend>),
        ] {
            let store = SecretStore::choose(primary, dir.path());
            let status = store.status();
            assert_eq!(status.backend, BackendKind::File);
            let warning = status.warning.unwrap();
            assert!(warning.contains("readable only by your user account"));
            assert!(warning.contains("secrets.json"));
        }
    }

    #[test]
    fn file_backend_round_trips_and_is_private() {
        let dir = tempfile::tempdir().unwrap();
        let store = SecretStore::choose(Err("none".into()), &dir.path().join("cfg"));
        assert!(!store.has("anthropic").unwrap());
        store.set("anthropic", "sk-ant-test-1").unwrap();
        store.set("openai", "sk-test-2").unwrap();
        assert_eq!(
            store.get("anthropic").unwrap().as_deref(),
            Some("sk-ant-test-1")
        );
        store.set("anthropic", "sk-ant-test-3").unwrap();
        assert_eq!(
            store.get("anthropic").unwrap().as_deref(),
            Some("sk-ant-test-3")
        );
        store.delete("anthropic").unwrap();
        store.delete("anthropic").unwrap();
        assert!(!store.has("anthropic").unwrap());
        assert!(store.has("openai").unwrap());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let path = dir.path().join("cfg").join("secrets.json");
            assert_eq!(
                fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
            assert_eq!(
                fs::metadata(dir.path().join("cfg"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o700
            );
        }
    }

    #[test]
    fn a_damaged_key_file_is_an_error_not_an_empty_store() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("secrets.json"), "{oops").unwrap();
        let store = SecretStore::choose(Err("none".into()), dir.path());
        assert!(store.has("openai").is_err());
        assert!(store.set("openai", "x").is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join("secrets.json")).unwrap(),
            "{oops"
        );
    }

    #[test]
    fn rejects_bad_names_and_values() {
        let store = SecretStore::with_backend(Box::new(MemoryBackend::default()), None);
        for name in ["", "OpenAI", "../etc/passwd", "a b", &"x".repeat(65)] {
            assert!(store.set(name, "v").is_err(), "{name}");
            assert!(store.has(name).is_err());
        }
        assert!(store.set("openai", "").is_err());
        assert!(store.set("openai", &"k".repeat(9000)).is_err());
        assert!(store.set("openai-compatible.deepinfra", "v").is_ok());
    }

    /// Writes to and deletes from the real system keychain, so it only runs on request:
    /// `cargo test -- --ignored real_keychain`.
    #[test]
    #[ignore]
    fn real_keychain_round_trip() {
        let backend = platform_backend().expect("platform keychain");
        let test_service = format!("{SERVICE}.test");
        #[cfg(target_os = "macos")]
        let backend = {
            let _ = backend;
            KeyringBackend::new(
                apple_native_keyring_store::keychain::Store::new().unwrap(),
                BackendKind::Keychain,
                &test_service,
            )
        };
        #[cfg(target_os = "linux")]
        let backend = {
            let _ = backend;
            KeyringBackend::new(
                zbus_secret_service_keyring_store::Store::new().unwrap(),
                BackendKind::SecretService,
                &test_service,
            )
        };
        let name = "roundtrip-probe";
        backend.delete(name).unwrap();
        assert_eq!(backend.get(name).unwrap(), None);
        backend.set(name, "not-a-real-key").unwrap();
        assert_eq!(
            backend.get(name).unwrap().as_deref(),
            Some("not-a-real-key")
        );
        backend.delete(name).unwrap();
        assert_eq!(backend.get(name).unwrap(), None);
    }
}
