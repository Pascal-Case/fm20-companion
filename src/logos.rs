//! The user-installed FM graphics pack stays in the game documents folder.
//! Resolve only numeric UIDs present in this snapshot. Never enumerate all PNGs.
use crate::savegame::Snapshot;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Default, Serialize)]
pub struct Logos {
    clubs: BTreeMap<u32, String>,
    competitions: BTreeMap<u32, String>,
}

const MAX_FILE: usize = 256 * 1024;
const MAX_TOTAL: usize = 4 * 1024 * 1024;

fn pack_roots(graphics: &Path) -> Vec<PathBuf> {
    // Packs may be below an automatic install directory. Skip face packs,
    // which can have hundreds of thousands of files.
    let mut roots = vec![graphics.to_owned()];
    let mut pending = vec![(graphics.to_owned(), 0)];
    while let Some((dir, depth)) = pending.pop() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.take(128).flatten() {
            if !entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name.contains("logo") {
                roots.push(entry.path());
            } else if depth < 2
                && !name.contains("face")
                && !matches!(
                    name.as_str(),
                    "normal" | "small" | "clubs" | "competitions" | "kits" | "pictures"
                )
                && pending.len() < 64
            {
                pending.push((entry.path(), depth + 1));
            }
        }
    }
    roots.sort();
    roots
}

pub(crate) fn png(path: &Path, limit: usize, budget: &mut usize) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    let metadata = file.metadata().ok()?;
    let size = usize::try_from(metadata.len()).ok()?;
    if !metadata.is_file() || !(45..=limit.min(*budget)).contains(&size) {
        return None;
    }
    let mut bytes = Vec::with_capacity(size);
    file.take(size as u64).read_to_end(&mut bytes).ok()?;
    if bytes.len() != size
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        || !bytes.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82")
    {
        return None;
    }
    for &edge in bytes[16..24].as_chunks::<4>().0 {
        if !(1..=1024).contains(&u32::from_be_bytes(edge)) {
            return None;
        }
    }
    *budget -= size;
    Some(STANDARD.encode(bytes))
}

fn lookup(
    roots: &[PathBuf],
    kind: &str,
    ids: impl Iterator<Item = u32>,
    budget: &mut usize,
) -> BTreeMap<u32, String> {
    let mut dirs = Vec::new();
    for size in ["normal", "", "small"] {
        for root in roots {
            let dir = root.join(size).join(kind);
            if dir.is_dir() {
                dirs.push(dir)
            }
            if !size.is_empty() {
                let dir = root.join(kind).join(size);
                if dir.is_dir() {
                    dirs.push(dir)
                }
            }
        }
    }
    let mut result = BTreeMap::new();
    let mut seen = BTreeSet::new();
    for id in ids {
        if *budget < 45 || seen.len() >= 256 || dirs.is_empty() {
            break;
        }
        if !seen.insert(id) {
            continue;
        }
        let file = format!("{id}.png");
        if let Some(data) = dirs
            .iter()
            .find_map(|d| png(&d.join(&file), MAX_FILE, budget))
        {
            result.insert(id, data);
        }
    }
    result
}

pub fn load(folder: &Path, save: Option<&Snapshot>) -> Logos {
    let Some(history) = save.and_then(|s| s.history.as_ref()) else {
        return Logos::default();
    };
    let roots = pack_roots(&folder.join("Graphics"));
    let mut budget = MAX_TOTAL;
    let clubs = history
        .matches
        .iter()
        .flat_map(|m| &m.sides)
        .filter_map(|t| t.club_uid);
    let competitions = history.matches.iter().filter_map(|m| m.competition_uid);
    Logos {
        clubs: lookup(&roots, "clubs", clubs, &mut budget),
        competitions: lookup(&roots, "competitions", competitions, &mut budget),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn load_only_requested_pngs_once_and_keep_both_namespaces_separate() {
        let root =
            std::env::temp_dir().join(format!("fm20-logo-{}-{}", std::process::id(), crate::now()));
        let dir = root
            .join("auto")
            .join("standardlogos.zip")
            .join("normal")
            .join("clubs");
        fs::create_dir_all(&dir).unwrap();
        const PIXEL: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
        let pixel = STANDARD.decode(PIXEL).unwrap();
        fs::write(dir.join("2.png"), &pixel).unwrap();
        fs::write(dir.join("3.png"), b"<svg/>").unwrap();
        fs::write(dir.join("4.png"), &pixel).unwrap();
        let roots = pack_roots(&root);
        let mut budget = pixel.len() * 2 - 1;
        let ids = [1, 2, 2, 3];
        let icons = lookup(&roots, "clubs", ids.into_iter(), &mut budget);
        assert_eq!(icons, BTreeMap::from([(2, PIXEL.to_owned())]));
        assert_eq!(budget, pixel.len() - 1);
        assert!(lookup(&roots, "clubs", [4].into_iter(), &mut budget).is_empty());
        let mut fresh = MAX_TOTAL;
        assert!(lookup(&roots, "competitions", ids.into_iter(), &mut fresh).is_empty());
        assert!(lookup(&roots, "clubs", [3].into_iter(), &mut fresh).is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
