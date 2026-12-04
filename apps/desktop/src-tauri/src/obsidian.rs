//! Obsidian vaults for the floating note: off until turned on in Settings. With it on, the app
//! reads Obsidian's own list of vaults, and a vault is opened only after you approve it there.
//! An approved vault becomes a guarded folder (`obsidian:<id>`), so every read and write goes
//! through the path guard (never `.obsidian`, never outside the vault). It is not a chat folder:
//! chats aren't kept in it, the chat list and search don't see it, and the assistant's tools
//! don't reach it. The page can't name a folder: vaults come only from Obsidian's list.

use crate::pathguard::PathGuard;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const GUARD_PREFIX: &str = "obsidian:";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ObsidianSettings {
    pub enabled: bool,
    /// Vaults the user approved, by Obsidian's own id for each.
    pub vaults: Vec<ApprovedVault>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ApprovedVault {
    pub id: String,
    pub path: String,
}

/// A vault Obsidian knows about, as Settings and the note chooser show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub approved: bool,
    /// The guard folder id its notes are read and written under.
    pub root_id: String,
}

pub fn root_id(vault: &str) -> String {
    format!("{GUARD_PREFIX}{vault}")
}

/// Where Obsidian keeps its list of vaults, for this system.
fn config_files(home: &Path) -> Vec<PathBuf> {
    vec![
        home.join("Library/Application Support/obsidian/obsidian.json"),
        home.join(".config/obsidian/obsidian.json"),
        home.join(".var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json"),
        home.join("snap/obsidian/current/.config/obsidian/obsidian.json"),
    ]
}

/// The vaults in Obsidian's `obsidian.json` (`{"vaults": {"<id>": {"path": "...", "ts": 1}}}`),
/// most recently opened first.
pub fn parse_vaults(json: &str) -> Vec<(String, String)> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(json) else {
        return Vec::new();
    };
    let Some(map) = value.get("vaults").and_then(|v| v.as_object()) else {
        return Vec::new();
    };
    let mut found: Vec<(i64, String, String)> = map
        .iter()
        .filter_map(|(id, v)| {
            let path = v.get("path")?.as_str()?.to_string();
            let ts = v.get("ts").and_then(|t| t.as_i64()).unwrap_or(0);
            // An id becomes part of a guard id and a setting: keep it plain.
            (!id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric())).then_some((
                ts,
                id.clone(),
                path,
            ))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    found.into_iter().map(|(_, id, path)| (id, path)).collect()
}

/// The vaults Obsidian lists that still exist on disk, with whether each is approved.
pub fn detect(home: &Path, settings: &ObsidianSettings) -> Vec<VaultInfo> {
    let mut seen = Vec::new();
    for file in config_files(home) {
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        for (id, path) in parse_vaults(&text) {
            let p = Path::new(&path);
            if !p.is_absolute() || !p.is_dir() || seen.iter().any(|v: &VaultInfo| v.id == id) {
                continue;
            }
            let name = p
                .file_name()
                .map_or_else(|| path.clone(), |n| n.to_string_lossy().into_owned());
            seen.push(VaultInfo {
                approved: settings.vaults.iter().any(|a| a.id == id && a.path == path),
                root_id: root_id(&id),
                id,
                name,
                path,
            });
        }
    }
    seen
}

/// Make the guard's Obsidian folders match the settings: the approved vaults when it is on, none
/// when it is off. Returns the vault ids that couldn't be opened.
pub fn sync(settings: &ObsidianSettings, guard: &mut PathGuard) -> Vec<String> {
    let stale: Vec<String> = guard
        .roots()
        .map(|r| r.id.clone())
        .filter(|id| id.starts_with(GUARD_PREFIX))
        .collect();
    for id in stale {
        guard.remove_root(&id);
    }
    if !settings.enabled {
        return Vec::new();
    }
    settings
        .vaults
        .iter()
        .filter(|v| guard.add_root(&root_id(&v.id), Path::new(&v.path)).is_err())
        .map(|v| v.id.clone())
        .collect()
}

/// The notes in an approved vault (Markdown only), relative to it.
pub fn notes(guard: &PathGuard, vault: &str) -> Vec<String> {
    crate::vault_tools::walk(guard, &root_id(vault), "")
        .into_iter()
        .filter(|p| p.to_ascii_lowercase().ends_with(".md"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault_json(path: &str) -> String {
        format!(
            r#"{{"vaults":{{"abc123":{{"path":"{path}","ts":5}},"old1":{{"path":"/nowhere/x","ts":1}},"bad id":{{"path":"{path}","ts":9}}}}}}"#
        )
    }

    #[test]
    fn it_reads_obsidians_vault_list_and_skips_odd_ids() {
        let found = parse_vaults(&vault_json("/v"));
        assert_eq!(
            found,
            vec![
                ("abc123".to_string(), "/v".to_string()),
                ("old1".to_string(), "/nowhere/x".to_string())
            ]
        );
        assert!(parse_vaults("not json").is_empty());
        assert!(parse_vaults("{}").is_empty());
    }

    #[test]
    fn only_vaults_that_exist_are_found_and_approval_needs_the_same_path() {
        let home = tempfile::tempdir().unwrap();
        let vault = tempfile::tempdir().unwrap();
        let conf = home.path().join(".config/obsidian");
        std::fs::create_dir_all(&conf).unwrap();
        std::fs::write(
            conf.join("obsidian.json"),
            vault_json(&vault.path().display().to_string()),
        )
        .unwrap();
        let none = detect(home.path(), &ObsidianSettings::default());
        assert_eq!(none.len(), 1);
        assert!(!none[0].approved);
        assert_eq!(none[0].root_id, "obsidian:abc123");
        let approved = ObsidianSettings {
            enabled: true,
            vaults: vec![ApprovedVault {
                id: "abc123".into(),
                path: vault.path().display().to_string(),
            }],
        };
        assert!(detect(home.path(), &approved)[0].approved);
        // The same id pointing somewhere else isn't the vault that was approved.
        let moved = ObsidianSettings {
            enabled: true,
            vaults: vec![ApprovedVault {
                id: "abc123".into(),
                path: "/elsewhere".into(),
            }],
        };
        assert!(!detect(home.path(), &moved)[0].approved);
    }

    #[test]
    fn approved_vaults_are_guarded_folders_only_while_it_is_on() {
        let config = tempfile::tempdir().unwrap();
        let vault = tempfile::tempdir().unwrap();
        std::fs::write(vault.path().join("Idea.md"), "hello").unwrap();
        std::fs::write(vault.path().join("pic.png"), "x").unwrap();
        std::fs::create_dir(vault.path().join(".obsidian")).unwrap();
        std::fs::write(vault.path().join(".obsidian/app.json"), "{}").unwrap();
        let mut guard = PathGuard::new(vec![config.path().to_path_buf()]);
        let mut settings = ObsidianSettings {
            enabled: true,
            vaults: vec![ApprovedVault {
                id: "abc123".into(),
                path: vault.path().display().to_string(),
            }],
        };
        assert!(sync(&settings, &mut guard).is_empty());
        assert_eq!(notes(&guard, "abc123"), vec!["Idea.md".to_string()]);
        let file = crate::chats::read_chat(&guard, "obsidian:abc123", "Idea.md").unwrap();
        assert_eq!(file.text, "hello");
        assert!(crate::chats::read_chat(&guard, "obsidian:abc123", ".obsidian/app.json").is_err());
        settings.enabled = false;
        sync(&settings, &mut guard);
        assert!(crate::chats::read_chat(&guard, "obsidian:abc123", "Idea.md").is_err());
    }
}
