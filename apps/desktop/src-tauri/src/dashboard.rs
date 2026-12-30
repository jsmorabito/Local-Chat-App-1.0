//! The Dashboard's layout: which widgets are on it, on which page, in what order, and how big. Kept in
//! `dashboard.json` in the app's config folder. The page works the layout out and sends it
//! here; this keeps what it sends within bounds, so a bad file or a bad call can't break the grid.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::Mutex;

const FILE: &str = "dashboard.json";
/// Same bounds as `lib/dashboardLayout.ts`.
const MIN_COLS: u32 = 2;
const MAX_COLS: u32 = 12;
const MIN_ROWS: u32 = 2;
const MAX_ROWS: u32 = 8;
const MAX_TILES: usize = 100;
/// A page for every tile is the most there can be.
const MAX_PAGE: u32 = MAX_TILES as u32 - 1;

/// Saved and read as a whole, so changes are applied one at a time.
pub static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tile {
    pub id: String,
    pub cols: u32,
    pub rows: u32,
    /// Removed from the grid. Its size is kept for when you add it back.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// The page it is on, 0 first. Layouts saved before there were pages don't have it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<u32>,
}

/// The tiles with sizes in range, a widget only once (its first place), only ids a widget can
/// have, and no more than a hundred.
pub fn clean(tiles: Vec<Tile>) -> Vec<Tile> {
    let mut seen = HashSet::new();
    tiles
        .into_iter()
        .filter(|t| crate::widgets::valid_id(&t.id) && seen.insert(t.id.clone()))
        .take(MAX_TILES)
        .map(|t| Tile {
            cols: t.cols.clamp(MIN_COLS, MAX_COLS),
            rows: t.rows.clamp(MIN_ROWS, MAX_ROWS),
            page: t.page.map(|p| p.min(MAX_PAGE)),
            ..t
        })
        .collect()
}

/// The saved layout, or none if there isn't one or the file can't be read.
pub fn load(config_dir: &Path) -> Vec<Tile> {
    fs::read_to_string(config_dir.join(FILE))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<Tile>>(&text).ok())
        .map(clean)
        .unwrap_or_default()
}

pub fn save(config_dir: &Path, tiles: Vec<Tile>) -> Result<Vec<Tile>, String> {
    let tiles = clean(tiles);
    fs::create_dir_all(config_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&tiles).map_err(|e| e.to_string())?;
    crate::fsutil::write_private_atomic(&config_dir.join(FILE), text.as_bytes())
        .map_err(|e| e.to_string())?;
    Ok(tiles)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile(id: &str, cols: u32, rows: u32) -> Tile {
        Tile {
            id: id.into(),
            cols,
            rows,
            hidden: false,
            page: None,
        }
    }

    #[test]
    fn sizes_are_put_in_range_and_a_widget_is_listed_once() {
        let out = clean(vec![
            tile("calendar", 99, 0),
            tile("calendar", 3, 3),
            tile("projects", 1, 99),
        ]);
        assert_eq!(out, vec![tile("calendar", 12, 2), tile("projects", 2, 8)]);
    }

    #[test]
    fn only_ids_a_widget_can_have_are_kept() {
        let out = clean(vec![
            tile("../etc", 6, 4),
            tile("", 6, 4),
            tile("Has Caps", 6, 4),
            tile("ok-1", 6, 4),
        ]);
        assert_eq!(out, vec![tile("ok-1", 6, 4)]);
    }

    #[test]
    fn no_more_than_a_hundred_tiles() {
        let many: Vec<Tile> = (0..150).map(|i| tile(&format!("w{i}"), 4, 4)).collect();
        assert_eq!(clean(many).len(), MAX_TILES);
    }

    #[test]
    fn a_saved_layout_comes_back_and_survives_a_reload() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(load(tmp.path()).is_empty());
        let saved = save(tmp.path(), vec![tile("a", 6, 4), tile("b", 12, 8)]).unwrap();
        assert_eq!(load(tmp.path()), saved);
        // Private to the user, like the other files kept here.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(tmp.path().join(FILE))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }
    }

    #[test]
    fn a_removed_widget_stays_removed_after_a_reload() {
        let tmp = tempfile::tempdir().unwrap();
        let removed = Tile {
            hidden: true,
            ..tile("a", 6, 4)
        };
        save(tmp.path(), vec![removed.clone()]).unwrap();
        assert_eq!(load(tmp.path()), vec![removed]);
    }

    #[test]
    fn a_widget_keeps_its_page_and_an_old_layout_has_none() {
        let tmp = tempfile::tempdir().unwrap();
        let on = |page| Tile {
            page: Some(page),
            ..tile("a", 6, 4)
        };
        save(tmp.path(), vec![on(2)]).unwrap();
        assert_eq!(load(tmp.path()), vec![on(2)]);
        assert_eq!(clean(vec![on(5000)]), vec![on(MAX_PAGE)]);

        fs::write(tmp.path().join(FILE), r#"[{"id":"a","cols":6,"rows":4}]"#).unwrap();
        assert_eq!(load(tmp.path()), vec![tile("a", 6, 4)]);
    }

    #[test]
    fn a_damaged_file_is_treated_as_no_layout() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join(FILE), "{ not json").unwrap();
        assert!(load(tmp.path()).is_empty());
        fs::write(
            tmp.path().join(FILE),
            r#"[{"id":"a","cols":"wide","rows":4}]"#,
        )
        .unwrap();
        assert!(load(tmp.path()).is_empty());
    }
}
