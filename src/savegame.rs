//! Read a stable local FM20 archive. All offsets below refer to serialized files.
//! Inflate only the selected tables, releasing the player database before match analysis.
use crate::{
    millis, now,
    squad::{Squad, key},
};
use anyhow::{Context, Result, bail, ensure};
use flate2::read::ZlibDecoder;
use memchr::{memchr_iter, memmem};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Player {
    pub name: String,
    pub uid: u32,
    pub team_id: u32,
    pub birth_year: u16,
    pub ca: u16,
    pub pa: u16,
    #[serde(default)]
    pub previous_ca: Option<u16>,
    // These raw values are intentionally not presented as verified percentages.
    pub condition_candidate: u16,
    pub sharpness_candidate: u16,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Snapshot {
    pub source: String,
    pub source_size: u64,
    pub file_modified_unix_ms: u64,
    pub imported_unix_ms: u64,
    pub baseline: String,
    pub baseline_modified_unix_ms: u64,
    pub year: u16,
    pub day_code: u16,
    #[serde(default)]
    pub compared_save_unix_ms: Option<u64>,
    pub players: Vec<Player>,
    pub unmatched: Vec<String>,
    pub ca_differences: usize,
    pub pa_differences: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<crate::fixtures::Report>,
}
impl Snapshot {
    pub fn find(&self, name: &str) -> Option<&Player> {
        self.players.iter().find(|p| p.name == name)
    }
    pub fn same_baseline(&self, s: &Squad) -> bool {
        self.baseline == s.source && self.baseline_modified_unix_ms == s.file_modified_unix_ms
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub modified: u64,
    pub size: u64,
    pub path: PathBuf,
}
impl Source {
    pub fn read(path: &Path) -> Result<Self> {
        let m = path.metadata()?;
        ensure!(m.is_file(), "저장 파일 아님");
        Ok(Self {
            modified: millis(m.modified()?),
            size: m.len(),
            path: path.to_owned(),
        })
    }
    pub fn latest(dir: &Path) -> Option<Self> {
        fs::read_dir(dir.join("games"))
            .ok()?
            .flatten()
            .filter(|e| {
                e.path()
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("fm"))
                    && !e
                        .file_name()
                        .to_string_lossy()
                        .to_lowercase()
                        .contains("overwrite backup")
                    && e.file_type().is_ok_and(|t| t.is_file())
            })
            .filter_map(|e| Self::read(&e.path()).ok())
            .max_by_key(|s| s.modified)
    }
    pub fn name(&self) -> String {
        self.path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    }
    pub fn matches(&self, s: &Snapshot) -> bool {
        self.modified == s.file_modified_unix_ms
            && self.size == s.source_size
            && self.name() == s.source
    }
}

fn num(b: &[u8], p: usize) -> u32 {
    u32::from_le_bytes(b[p..p + 4].try_into().unwrap())
}
fn short(b: &[u8], p: usize) -> u16 {
    u16::from_le_bytes(b[p..p + 2].try_into().unwrap())
}
fn take<'a>(data: &mut &'a [u8], n: usize) -> Result<&'a [u8]> {
    let (head, rest) = data.split_at_checked(n).context("잘린 FM20 데이터")?;
    *data = rest;
    Ok(head)
}
fn word(s: &mut &[u8]) -> Result<usize> {
    Ok(num(take(s, 4)?, 0) as usize)
}
fn string<'a>(s: &mut &'a [u8]) -> Result<&'a [u8]> {
    let n = word(s)?;
    ensure!(n <= 4096, "항목 길이 초과");
    take(s, n)
}
fn inflate(reader: impl Read, max: usize) -> Result<Vec<u8>> {
    let mut buf = Vec::with_capacity(max.min(256 * 1024 * 1024));
    ZlibDecoder::new(reader)
        .take(max as u64 + 1)
        .read_to_end(&mut buf)?;
    ensure!(buf.len() <= max, "압축 해제 상한 초과");
    Ok(buf)
}

#[derive(Clone, Copy)]
struct Entry {
    offset: u64,
    packed: u64,
    plain: usize,
}
struct Archive {
    file: File,
    entries: HashMap<String, Entry>,
}
impl Archive {
    fn open(file: File) -> Result<Self> {
        let mut file = file;
        let len = file.metadata()?.len();
        let mut head = [0; 26];
        file.read_exact(&mut head)?;
        ensure!(
            &head[..9] == b"\x02\x01fmf.\x07\0\0" && head[25] == 1,
            "지원하지 않는 FM 아카이브"
        );
        let offset = u64::from_le_bytes(head[9..17].try_into()?);
        ensure!(
            offset < len && len - offset > 18 && len - offset <= 16_777_216,
            "FM 저장 진행 중 또는 잘못된 목차"
        );
        file.seek(SeekFrom::Start(offset + 9))?;
        let mut marker = [0; 9];
        file.read_exact(&mut marker)?;
        ensure!(marker == head[..9], "목차 표식 불일치");
        let buf = inflate(&mut file, 32 * 1024 * 1024)?;
        let mut s = &buf[..];
        string(&mut s)?;
        let count = word(&mut s)?;
        ensure!(count <= 200000, "목차가 너무 큼");
        let mut entries = HashMap::new();
        for _ in 0..count {
            let name = string(&mut s)?;
            let ext = string(&mut s)?;
            let meta = take(&mut s, 40)?;
            if ext != b".dat"
                || !matches!(
                    name,
                    b"game_db" | b"game_info" | b"save_game_summary" | b"match_stats_cfg"
                )
            {
                continue;
            }
            let a = u64::from_le_bytes(meta[..8].try_into()?);
            let packed = u64::from_le_bytes(meta[8..16].try_into()?);
            let plain = u64::from_le_bytes(meta[16..24].try_into()?) as usize;
            ensure!(
                a < len && packed <= len - a && a + packed <= offset.saturating_sub(17),
                "저장 항목 범위 오류"
            );
            let name = std::str::from_utf8(name)?.to_owned();
            ensure!(
                entries
                    .insert(
                        name,
                        Entry {
                            offset: a + 26,
                            packed,
                            plain
                        }
                    )
                    .is_none(),
                "중복 항목"
            );
        }
        Ok(Self { file, entries })
    }
    fn get(&mut self, name: &str, limit: usize) -> Result<Vec<u8>> {
        let e = self.entries.get(name).context("필수 저장 항목 없음")?;
        ensure!(
            e.plain <= limit && e.packed <= limit as u64,
            "저장 항목 크기 초과"
        );
        self.file.seek(SeekFrom::Start(e.offset))?;
        let buf = inflate((&mut self.file).take(e.packed), e.plain)?;
        ensure!(
            buf.len() == e.plain && buf.starts_with(b"\x02\x01tad."),
            "저장 항목 검증 실패"
        );
        Ok(buf)
    }
}

// The three consecutive name tables contain a count and (index, byte length, UTF-8) rows.
struct Dictionary<'a> {
    first: Vec<&'a str>,
    last: Vec<&'a str>,
    alias: Vec<&'a str>,
    start: usize,
}
fn names<'a>(s: &mut &'a [u8]) -> Result<Vec<&'a str>> {
    let n = word(s)?;
    ensure!(
        (1..=2_000_000).contains(&n) && n <= s.len() / 8,
        "이름 표 크기 오류"
    );
    let mut table = vec![""; n];
    for _ in 0..n {
        let id = word(s)?;
        let Some(item) = table.get_mut(id) else {
            bail!("이름 표 인덱스 오류")
        };
        let v = string(s)?;
        *item = std::str::from_utf8(v).unwrap_or("");
    }
    Ok(table)
}
fn dictionary(data: &[u8]) -> Result<Dictionary<'_>> {
    let tag = b"\xc8\0\0\0\x32\0\0\0\x90\x01\0\0\0\0\0";
    for at in memmem::find_iter(data, tag).take(32) {
        let mut s = &data[at + tag.len()..];
        if let Ok(first) = names(&mut s)
            && let Ok(last) = names(&mut s)
            && let Ok(alias) = names(&mut s)
        {
            return Ok(Dictionary {
                first,
                last,
                alias,
                start: data.len() - s.len(),
            });
        }
    }
    bail!("FM20 이름 표를 확인하지 못했습니다")
}

fn accepted(year: u16, age: Option<u16>, birth: u16) -> bool {
    let Some(years) = year.checked_sub(birth) else {
        return false;
    };
    (13..=60).contains(&years) && age.is_none_or(|age| years >= age && years - age <= 2)
}

// Join using names and age, never using CA or PA as the matching key.
fn parse_players(data: &[u8], year: u16, base: &Squad) -> Result<Vec<Player>> {
    let d = dictionary(data)?;
    let mut wanted = HashMap::new();
    for row in &base.players {
        let name = &row["이름"];
        let age = row.get("나이").and_then(|s| s.parse::<u16>().ok());
        wanted
            .entry(key(name))
            .and_modify(|v| *v = None)
            .or_insert(Some((name, age)));
    }
    let mut found = Vec::new();
    let mut header = None;
    // A player record starts with an ordinal, a repeated unique ID and type 2.
    // Join the identity block only if the record's own ordinal is repeated nearby.
    for pos in memchr_iter(2, &data[d.start..]) {
        let pos = pos + d.start;
        if pos + 130 >= data.len() {
            break;
        }
        let h = pos - 12;
        let uid = num(data, h + 4);
        if uid < 1_000_000
            || uid == u32::MAX
            || uid != num(data, h + 8)
            || num(data, h) >= 10_000_000
        {
            continue;
        }
        let ca = short(data, h + 19);
        let pa = short(data, h + 21);
        if !(1..=200).contains(&ca) || !(ca..=200).contains(&pa) {
            continue;
        }
        if let Some(start) = header.replace(h) {
            parse_identity(&data[start..h], year, &d, &wanted, &mut found);
        }
    }
    if let Some(start) = header {
        parse_identity(&data[start..], year, &d, &wanted, &mut found)
    }
    // Multiple players with the same name and age may exist in the world.
    // Prefer a verified group of teammates. Never break a tie using ability.
    let mut teams = HashMap::new();
    let mut counts = HashMap::new();
    for p in &found {
        *counts.entry(p.name.clone()).or_insert(0usize) += 1;
    }
    for p in &found {
        if counts[&p.name] == 1 && p.team_id != u32::MAX {
            *teams.entry(p.team_id).or_insert(0usize) += 1;
        }
    }
    found.retain(|p| counts[&p.name] == 1 || teams.get(&p.team_id).copied().unwrap_or(0) >= 4);
    counts.clear();
    let mut ids = HashSet::new();
    for p in &found {
        *counts.entry(p.name.clone()).or_insert(0) += 1;
    }
    found.retain(|p| counts[&p.name] == 1 && ids.insert(p.uid));
    ensure!(
        found.len() >= 5
            && found.len() * 4 >= base.players.len() * 3
            && teams.values().any(|n| *n >= 4),
        "세이브와 선수단의 일치율이 낮아 갱신을 보류합니다 ({}명)",
        found.len()
    );
    found.sort_by_key(|p| p.uid);
    Ok(found)
}
type Wanted<'a> = HashMap<String, Option<(&'a String, Option<u16>)>>;
fn parse_identity(
    record: &[u8],
    year: u16,
    d: &Dictionary<'_>,
    wanted: &Wanted<'_>,
    out: &mut Vec<Player>,
) {
    if record.len() < 160 {
        return;
    }
    let index = num(record, 0);
    let next = (index + 1).to_le_bytes();
    let end = record.len().min(96 * 1024);
    for ix in memchr_iter(0xff, &record[140..end - 20]) {
        let p = ix + 140 - 16;
        if num(record, p + 8) != 0 || short(record, p + 12) > 366 || num(record, p + 21) > 2048 {
            continue;
        }
        let birth = short(record, p + 14);
        if !accepted(year, None, birth) {
            continue;
        }
        let Some(&a) = d.first.get(num(record, p - 4) as usize) else {
            continue;
        };
        let Some(&z) = d.last.get(num(record, p) as usize) else {
            continue;
        };
        if a.is_empty()
            || z.is_empty()
            || memmem::find(&record[p.saturating_sub(256)..p - 4], &next).is_none()
        {
            continue;
        }
        let mut who = None;
        for text in [format!("{a}{z}"), format!("{z}{a}")] {
            if let Some(Some((name, age))) = wanted.get(&key(&text))
                && accepted(year, *age, birth)
            {
                who = Some(*name);
                break;
            }
        }
        let alias = num(record, p + 4) as usize;
        if who.is_none() && alias != u32::MAX as usize {
            for field in [&d.first, &d.last, &d.alias] {
                if let Some(&v) = field.get(alias)
                    && (v == a || v == z)
                    && let Some(Some((name, age))) = wanted.get(&key(v))
                    && accepted(year, *age, birth)
                {
                    who = Some(*name);
                    break;
                }
            }
        }
        let Some(name) = who else { continue };
        let (condition_candidate, sharpness_candidate) = (short(record, 116), short(record, 120));
        if condition_candidate > 10000 || sharpness_candidate > 10000 {
            continue;
        }
        out.push(Player {
            name: name.clone(),
            uid: num(record, 4),
            team_id: num(record, 34),
            ca: short(record, 19),
            pa: short(record, 21),
            previous_ca: None,
            birth_year: birth,
            condition_candidate,
            sharpness_candidate,
        });
        return;
    }
}

pub fn read(src: &Source, base: &Squad) -> Result<Snapshot> {
    use std::os::windows::fs::OpenOptionsExt;
    // Keep FM free to write, replace or delete its own save while we are reading it.
    let file = File::options().read(true).share_mode(7).open(&src.path)?;
    let mut archive = Archive::open(file)?;
    let info = archive.get("game_info", 8192)?;
    let summary = archive.get("save_game_summary", 8 * 1024 * 1024)?;
    ensure!(
        info.len() == 190
            && info.get(13..21) == Some(b"20.4.0-0")
            && memmem::find(&summary[..summary.len().min(1024)], b"20.4.4").is_some(),
        "FM20 20.4.4 저장 형식만 지원합니다"
    );
    let year = short(&info, 158);
    let day_code = short(&info, 156) & 511;
    ensure!(
        (2019..=2500).contains(&year) && day_code <= 366,
        "세이브 연도 확인 실패"
    );
    let data = archive.get("game_db", 384 * 1024 * 1024)?;
    ensure!(
        data.get(6..9) == Some(&[0xd5, 10, 0]),
        "지원하지 않는 FM 데이터 형식"
    );
    let players = parse_players(&data, year, base)?;
    drop(data);
    let history = archive
        .get("match_stats_cfg", 96 * 1024 * 1024)
        .and_then(|table| crate::fixtures::parse(&table, base, &players, year))
        .unwrap_or_else(|e| crate::fixtures::Report::unavailable(e.to_string()));
    ensure!(&Source::read(&src.path)? == src, "저장 중 · 다시 확인 예정");
    let mut unmatched = Vec::new();
    let (mut ca_differences, mut pa_differences) = (0, 0);
    for row in &base.players {
        if let Some(p) = players.iter().find(|p| p.name == row["이름"]) {
            if row["현재 기량"].parse::<u16>().is_ok_and(|x| x != p.ca) {
                ca_differences += 1
            }
            if row["잠재 기량"].parse::<u16>().is_ok_and(|x| x != p.pa) {
                pa_differences += 1
            }
        } else {
            unmatched.push(row["이름"].clone());
        }
    }
    Ok(Snapshot {
        source: src.name(),
        source_size: src.size,
        file_modified_unix_ms: src.modified,
        imported_unix_ms: now(),
        baseline: base.source.clone(),
        baseline_modified_unix_ms: base.file_modified_unix_ms,
        year,
        day_code,
        compared_save_unix_ms: None,
        players,
        unmatched,
        ca_differences,
        pa_differences,
        history: Some(history),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_truncated_and_oversized_names() {
        assert!(names(&mut &[1, 0, 0, 0, 1, 0][..]).is_err());
        assert!(names(&mut &[255; 20][..]).is_err());
        assert!(dictionary(b"invalid").is_err());
    }
    #[test]
    fn date_checks() {
        assert!(!accepted(2024, Some(24), 2025));
        assert!(!accepted(2024, Some(22), 2004));
        assert!(accepted(2024, Some(22), 2001));
    }
}
