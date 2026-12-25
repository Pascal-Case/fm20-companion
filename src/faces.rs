//! Paired, local player photos. The save UID and the graphics UID are different
//! namespaces. Only the installer's explicit crosswalk can link them.
use crate::logos::png;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, btree_map::Entry},
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::SystemTime,
};

const MAX_CSV: u64 = 1024 * 1024;
const MAX_PORTRAIT: usize = 2 * 1024 * 1024;
const MAX_HEADS: usize = 12 * 1024 * 1024;

#[derive(Deserialize)]
struct Row {
    #[serde(rename = "선수명")]
    name: String,
    #[serde(rename = "게임UID")]
    game: u32,
    #[serde(rename = "세이브내부ID", default)]
    save: Option<u32>,
}

fn rows(path: &Path) -> Vec<Row> {
    let Ok(file) = fs::File::open(path) else {
        return vec![];
    };
    csv::Reader::from_reader(file.take(MAX_CSV))
        .into_deserialize::<Row>()
        .flatten()
        .filter(|p| p.game > 0 && !p.name.trim().is_empty() && p.name.len() <= 256)
        .take(1024)
        .collect()
}

#[derive(Default, PartialEq)]
struct Sources {
    links: Vec<(PathBuf, SystemTime)>,
    packs: Vec<(PathBuf, SystemTime)>,
    portraits: Vec<(PathBuf, SystemTime)>,
}

impl Sources {
    // Directory timestamps detect atomic portrait swaps without enumerating photos.
    fn discover(folder: &Path) -> Self {
        let mut sources = Self::default();
        for (dir, paired) in [
            (folder.to_owned(), false),
            (folder.join("Graphics/faces"), true),
        ] {
            let Ok(entries) = fs::read_dir(dir) else {
                continue;
            };
            for item in entries.take(256).flatten() {
                if !item.file_type().is_ok_and(|t| t.is_dir()) {
                    continue;
                }
                let root = item.path();
                if paired {
                    if !root.join("cutouts").is_dir() || !root.join("profiles").is_dir() {
                        continue;
                    }
                } else if !item
                    .file_name()
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .contains("facepack")
                {
                    continue;
                }
                let file = root.join("players.csv");
                let Ok(meta) = fs::symlink_metadata(&file) else {
                    continue;
                };
                if meta.is_file()
                    && meta.len() <= MAX_CSV
                    && let Ok(time) = meta.modified()
                {
                    let list = if paired {
                        let profiles = root.join("profiles");
                        if let Ok(time) = fs::metadata(&profiles).and_then(|m| m.modified()) {
                            sources.portraits.push((profiles, time));
                        }
                        &mut sources.packs
                    } else {
                        &mut sources.links
                    };
                    list.push((file, time));
                }
            }
        }
        sources.links.sort();
        sources.packs.sort();
        sources.portraits.sort();
        sources
    }
}

#[derive(Default)]
pub struct Pack {
    sources: Sources,
    revision: u32,
    profiles: BTreeMap<u32, PathBuf>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub struct Request {
    face_revision: u32,
    portrait: u32,
}

impl Request {
    pub fn reply(&self, pack: Option<&Pack>) -> Value {
        let mut budget = MAX_PORTRAIT;
        let data = pack
            .filter(|p| p.revision == self.face_revision)
            .and_then(|p| p.profiles.get(&self.portrait))
            .and_then(|path| png(path, MAX_PORTRAIT, &mut budget));
        json!({"face_revision":self.face_revision,"portrait":self.portrait,"data":data})
    }
}

impl Pack {
    pub fn refresh(&mut self, folder: &Path) -> Option<Value> {
        let sources = Sources::discover(folder);
        if sources == self.sources {
            return None;
        }
        self.sources = sources;
        self.profiles.clear();
        self.revision += 1;
        let mut links = BTreeMap::new();
        // Older installers keep the save ID in a second CSV. Join by BOTH
        // graphics ID and name; never guess by filename, name or a fixed offset.
        for (path, _) in &self.sources.links {
            for row in rows(path) {
                let entry = links.entry((row.game, row.name)).or_insert(row.save);
                if *entry != row.save {
                    *entry = None;
                }
            }
        }
        let mut budget = MAX_HEADS;
        let mut players = BTreeMap::new();
        for (path, _) in &self.sources.packs {
            let root = path.parent()?;
            for row in rows(path) {
                let uid = row
                    .save
                    .or_else(|| links.get(&(row.game, row.name.clone())).copied().flatten());
                let Some(uid) = uid.filter(|id| *id > 0) else {
                    continue;
                };
                let entry = match players.entry(uid) {
                    Entry::Vacant(place) => place,
                    Entry::Occupied(mut conflict) => {
                        // Mark conflicting mappings as unusable even on a third hit.
                        conflict.insert(Value::Null);
                        self.profiles.remove(&uid);
                        continue;
                    }
                };
                let file = format!("{}.png", row.game);
                let cutout = png(&root.join("cutouts").join(&file), 256 * 1024, &mut budget);
                self.profiles.insert(uid, root.join("profiles").join(file));
                entry.insert(json!({"name":row.name,"cutout":cutout}));
            }
        }
        players.retain(|_, v| !v.is_null());
        Some(json!({"face_revision":self.revision,"faces":players}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};

    const PIXEL: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    #[test]
    fn paired_faces_use_explicit_join_and_refresh_without_stale_portraits() {
        let base =
            std::env::temp_dir().join(format!("fm20-face-{}-{}", std::process::id(), crate::now()));
        let root = base.join("Graphics/faces/001local");
        let links = base.join("Local Facepack");
        fs::create_dir_all(&links).unwrap();
        for dir in ["profiles", "cutouts"] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(
                root.join(dir).join("88.png"),
                STANDARD.decode(PIXEL).unwrap(),
            )
            .unwrap();
        }
        let mut pack = Pack::default();
        assert!(pack.refresh(&base).is_none());
        fs::write(
            links.join("players.csv"),
            "\u{feff}선수명,게임UID,세이브내부ID\n\"A, B\",88,46\nOther,89,88\n",
        )
        .unwrap();
        fs::write(
            root.join("players.csv"),
            "\"선수명\",\"게임UID\"\n\"A, B\",\"88\"\nWrong,89\nX,../../33\n",
        )
        .unwrap();
        let data = pack.refresh(&base).unwrap();
        assert_eq!(data["faces"], json!({"46":{"name":"A, B","cutout":PIXEL}}));
        assert!(pack.refresh(&base).is_none());
        let request = Request {
            face_revision: 1,
            portrait: 46,
        };
        assert_eq!(request.reply(Some(&pack))["data"], PIXEL);
        assert!(
            Request {
                face_revision: 1,
                portrait: 88
            }
            .reply(Some(&pack))["data"]
                .is_null()
        );
        assert!(
            serde_json::from_str::<Request>(r#"{"face_revision":1,"portrait":46,"path":"x"}"#)
                .is_err()
        );
        // A second mapping with the same internal ID is ambiguous.
        let other = base.join("Graphics/faces/second");
        for dir in ["profiles", "cutouts"] {
            fs::create_dir_all(other.join(dir)).unwrap();
        }
        fs::write(
            other.join("players.csv"),
            "선수명,게임UID,세이브내부ID\nB,7,46\nC,8,48\n",
        )
        .unwrap();
        fs::write(other.join("cutouts/8.png"), b"<svg/>").unwrap();
        let fresh = pack.refresh(&base).unwrap();
        assert_eq!(fresh["faces"], json!({"48":{"name":"C","cutout":null}}));
        assert!(request.reply(Some(&pack))["data"].is_null());
        assert!(
            Request {
                face_revision: 2,
                portrait: 46
            }
            .reply(Some(&pack))["data"]
                .is_null()
        );
        fs::remove_dir_all(&base).unwrap();
        assert_eq!(pack.refresh(&base).unwrap()["faces"], json!({}));
    }
}
