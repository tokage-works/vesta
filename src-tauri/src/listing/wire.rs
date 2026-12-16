//! The compact form `list_folder` sends to the frontend. Decoded by `src/api/wire.ts`.
//!
//! A large folder is mostly repeated text: every entry carried its full path and its type
//! name. Here an entry is a JSON array, its location is left out when it is just
//! `<fs_path>\<name>`, and type names are sent once in a table.
//!
//! An entry: `[name, flags, size, modified, created, accessed, attributes, type, location?]`
//! - `flags`: bit 0 folder, 1 link, 2 hidden, 3 system; bits 4-5 sync state
//!   (0 none, 1 pinned, 2 available, 3 online only)
//! - `type`: index into `types`
//! - `location`: only when it is not `<fs_path>\<name>`

use std::collections::HashMap;

use serde::Serialize;
use serde::ser::{SerializeSeq, Serializer};

use crate::types::{FolderInfo, Listing, SyncState};

pub const FOLDER: u8 = 1;
pub const LINK: u8 = 2;
pub const HIDDEN: u8 = 4;
pub const SYSTEM: u8 = 8;
pub const SYNC_SHIFT: u8 = 4;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WireListing {
    pub folder: FolderInfo,
    pub types: Vec<String>,
    pub entries: Vec<WireEntry>,
    pub elapsed_ms: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub struct WireEntry {
    pub name: String,
    pub flags: u8,
    pub size: Option<u64>,
    pub modified: Option<i64>,
    pub created: Option<i64>,
    pub accessed: Option<i64>,
    pub attributes: Option<u32>,
    pub type_index: u32,
    pub location: Option<String>,
}

impl Serialize for WireEntry {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let mut seq = s.serialize_seq(Some(if self.location.is_some() { 9 } else { 8 }))?;
        seq.serialize_element(&self.name)?;
        seq.serialize_element(&self.flags)?;
        seq.serialize_element(&self.size)?;
        seq.serialize_element(&self.modified)?;
        seq.serialize_element(&self.created)?;
        seq.serialize_element(&self.accessed)?;
        seq.serialize_element(&self.attributes)?;
        seq.serialize_element(&self.type_index)?;
        if let Some(loc) = &self.location {
            seq.serialize_element(loc)?;
        }
        seq.end()
    }
}

fn sync_bits(s: Option<SyncState>) -> u8 {
    let n = match s {
        None => 0,
        Some(SyncState::Pinned) => 1,
        Some(SyncState::Available) => 2,
        Some(SyncState::OnlineOnly) => 3,
    };
    n << SYNC_SHIFT
}

/// Whether `location` is `<base>\<name>` (`base` without a trailing backslash).
fn is_child_path(location: &str, base: &str, name: &str) -> bool {
    location.len() == base.len() + 1 + name.len()
        && location.starts_with(base)
        && location.as_bytes()[base.len()] == b'\\'
        && location.ends_with(name)
}

pub fn encode(listing: Listing) -> WireListing {
    let base = listing
        .folder
        .fs_path
        .as_deref()
        .map(|p| p.trim_end_matches('\\').to_string());
    let mut types: Vec<String> = Vec::new();
    let mut type_of: HashMap<String, u32> = HashMap::new();
    let entries = listing
        .entries
        .into_iter()
        .map(|e| {
            let type_index = match type_of.get(&e.type_name) {
                Some(&i) => i,
                None => {
                    let i = types.len() as u32;
                    types.push(e.type_name.clone());
                    type_of.insert(e.type_name, i);
                    i
                }
            };
            let implied = base.as_deref().is_some_and(|b| is_child_path(&e.location, b, &e.name));
            WireEntry {
                flags: (if e.is_folder { FOLDER } else { 0 })
                    | (if e.is_link { LINK } else { 0 })
                    | (if e.hidden { HIDDEN } else { 0 })
                    | (if e.system { SYSTEM } else { 0 })
                    | sync_bits(e.sync_state),
                size: e.size,
                modified: e.modified,
                created: e.created,
                accessed: e.accessed,
                attributes: e.attributes,
                type_index,
                location: if implied { None } else { Some(e.location) },
                name: e.name,
            }
        })
        .collect();
    WireListing {
        folder: listing.folder,
        types,
        entries,
        elapsed_ms: listing.elapsed_ms,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Entry;

    fn folder(fs_path: Option<&str>) -> FolderInfo {
        FolderInfo {
            location: fs_path.unwrap_or("::{X}").to_string(),
            display_name: "x".into(),
            fs_path: fs_path.map(String::from),
            parent: None,
            sync_root: false,
            sync_root_path: None,
        }
    }

    fn entry(name: &str, location: &str, type_name: &str) -> Entry {
        Entry {
            name: name.into(),
            location: location.into(),
            is_folder: false,
            is_link: false,
            size: Some(5),
            modified: Some(1),
            created: None,
            accessed: Some(3),
            attributes: Some(0x20),
            type_name: type_name.into(),
            hidden: false,
            system: false,
            sync_state: None,
        }
    }

    #[test]
    fn leaves_out_locations_under_the_folder_and_shares_type_names() {
        let mut dir = entry("sub", "C:\\a\\sub", "フォルダー");
        dir.is_folder = true;
        dir.hidden = true;
        dir.sync_state = Some(SyncState::OnlineOnly);
        let l = Listing {
            folder: folder(Some("C:\\a")),
            entries: vec![
                entry("x.txt", "C:\\a\\x.txt", "テキスト"),
                entry("y.txt", "C:\\a\\y.txt", "テキスト"),
                dir,
                // Not a child path (another folder, another case): sent as is.
                entry("z.txt", "C:\\b\\z.txt", "テキスト"),
                entry("w.txt", "C:\\a\\W.txt", "テキスト"),
            ],
            elapsed_ms: 7,
        };
        let w = encode(l);
        assert_eq!(w.types, vec!["テキスト", "フォルダー"]);
        assert_eq!(w.entries[0].location, None);
        assert_eq!(w.entries[1].type_index, 0);
        assert_eq!(w.entries[2].flags, FOLDER | HIDDEN | (3 << SYNC_SHIFT));
        assert_eq!(w.entries[2].type_index, 1);
        assert_eq!(w.entries[3].location.as_deref(), Some("C:\\b\\z.txt"));
        assert_eq!(w.entries[4].location.as_deref(), Some("C:\\a\\W.txt"));

        let json = serde_json::to_value(&w).unwrap();
        assert_eq!(json["elapsedMs"], 7);
        assert_eq!(
            json["entries"][0],
            serde_json::json!(["x.txt", 0, 5, 1, null, 3, 32, 0])
        );
        assert_eq!(json["entries"][3][8], "C:\\b\\z.txt");
    }

    #[test]
    fn drive_root_and_virtual_folders() {
        // A drive root's path ends with a backslash; its children do not double it.
        let l = Listing {
            folder: folder(Some("C:\\")),
            entries: vec![entry("x.txt", "C:\\x.txt", "t")],
            elapsed_ms: 0,
        };
        assert_eq!(encode(l).entries[0].location, None);
        // Virtual folders have no file system path: every location is sent.
        let l = Listing {
            folder: folder(None),
            entries: vec![entry("C:", "C:\\", "t")],
            elapsed_ms: 0,
        };
        assert_eq!(encode(l).entries[0].location.as_deref(), Some("C:\\"));
    }
}
