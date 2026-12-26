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

#[path = "roster.rs"]
pub(crate) mod roster;
#[path = "savecopy.rs"]
mod savecopy;
#[path = "youth.rs"]
pub mod youth;

pub const PLAYER_SCHEMA: u8 = 2;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Player {
    #[serde(skip)]
    pub person_reference: Option<u32>,
    pub name: String,
    pub uid: u32,
    pub team_id: u32,
    pub birth_year: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub birth_day: Option<u16>,
    pub ca: u16,
    pub pa: u16,
    #[serde(default)]
    pub previous_ca: Option<u16>,
    // These raw values are intentionally not presented as verified percentages.
    pub condition_candidate: u16,
    pub sharpness_candidate: u16,
    #[serde(default)]
    pub management: Option<crate::management::PlayerState>,
    #[serde(default)]
    pub identity: Option<Identity>,
    #[serde(default)]
    pub profile: Option<crate::profile::Profile>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Identity {
    pub full_name: String,
    pub common_name: Option<String>,
    pub baseline: bool,
    pub linked_teams: Vec<u32>,
    pub relation: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Snapshot {
    #[serde(default)]
    pub management: Option<crate::management::Report>,
    #[serde(default)]
    pub tactical_settings: Option<crate::tactics::Book>,
    #[serde(default)]
    pub player_schema: u8,
    #[serde(default)]
    pub club_id: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub departures: Vec<u32>,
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
        let mut matches = self.players.iter().filter(|p| p.name == name);
        let first = matches.next()?;
        matches.next().is_none().then_some(first)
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
        Self::available(dir)
            .ok()?
            .into_iter()
            .filter(|s| !s.name().to_lowercase().contains("overwrite backup"))
            .max_by_key(|s| s.modified)
    }
    pub fn available(dir: &Path) -> Result<Vec<Self>> {
        Ok(fs::read_dir(dir.join("games"))?
            .flatten()
            .filter(|e| {
                e.path()
                    .extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("fm"))
                    && e.file_type().is_ok_and(|t| t.is_file())
            })
            .filter_map(|e| Self::read(&e.path()).ok())
            .collect())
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
pub(crate) fn short(b: &[u8], p: usize) -> u16 {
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
    fn directory(file: &mut File) -> Result<([u8; 26], Vec<u8>)> {
        file.rewind()?;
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
        Ok((head, inflate(file, 32 * 1024 * 1024)?))
    }
    fn open(mut file: File) -> Result<Self> {
        let (head, buf) = Self::directory(&mut file)?;
        let offset = u64::from_le_bytes(head[9..17].try_into()?);
        let len = file.metadata()?.len();
        let mut s = &buf[..];
        string(&mut s)?;
        let count = word(&mut s)?;
        ensure!(count <= 200000, "목차가 너무 큼");
        let mut entries = HashMap::new();
        for _ in 0..count {
            let name = string(&mut s)?;
            let ext = string(&mut s)?;
            let meta = take(&mut s, 40)?;
            let expected_ext = if name == b"injury_histories_dt" {
                b".cmt"
            } else {
                b".dat"
            };
            if ext != expected_ext
                || !matches!(
                    name,
                    b"game_db"
                        | b"game_info"
                        | b"save_game_summary"
                        | b"match_stats_cfg"
                        | b"tactics_man"
                        | b"training_man"
                        | b"injury_manager"
                        | b"injury_histories_ls"
                        | b"injury_histories_dt"
                        | b"interaction_manager"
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
        let magic = if name == "injury_histories_dt" {
            b"\x02\x01tmc."
        } else {
            b"\x02\x01tad."
        };
        ensure!(
            buf.len() == e.plain && buf.starts_with(magic),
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
fn parse_players(
    data: &[u8],
    year: u16,
    base: &Squad,
    prior: Option<&roster::Tracker>,
) -> Result<(Vec<Player>, Option<u32>, Vec<u32>)> {
    let d = dictionary(data)?;
    let mut wanted = HashMap::new();
    if prior.is_none() {
        for row in &base.players {
            let name = &row["이름"];
            let age = row.get("나이").and_then(|s| s.parse::<u16>().ok());
            wanted
                .entry(key(name))
                .and_modify(|v| *v = None)
                .or_insert(Some((name, age)));
        }
    }
    let mut found = Vec::new();
    let mut pending = Vec::new();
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
            parse_identity(&data[start..h], year, &d, &wanted, &mut found, &mut pending);
        }
    }
    if let Some(start) = header {
        parse_identity(&data[start..], year, &d, &wanted, &mut found, &mut pending)
    }
    if let Some(prior) = prior {
        // All candidates went to pending. Never rejoin a new signing to a
        // previous export by name, or reject a player for having a birthday.
        return prior.resolve(pending);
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
    let club = infer_club(&found);
    if let Some(id) = club {
        let mut extra_ids = HashMap::new();
        for v in &pending {
            *extra_ids.entry(num(v.record, 4)).or_insert(0usize) += 1;
        }
        for v in pending {
            let uid = num(v.record, 4);
            if ids.contains(&uid) || extra_ids[&uid] != 1 {
                continue;
            }
            if num(v.record, 34) == id || v.links.contains(&id) {
                found.push(v.player(None));
            }
        }
        for player in &mut found {
            if let Some(info) = &mut player.identity {
                info.relation = relation(id, player.team_id, &info.linked_teams).into();
            }
        }
    }
    found.sort_by_key(|p| p.uid);
    Ok((found, club, vec![]))
}
// Contract references can include the parent, loan and future teams.
// They must repeat THIS player's ordinal. Never label every link as employment.
fn links(record: &[u8], surname: usize) -> Vec<u32> {
    let ordinal = (num(record, 0) + 1).to_le_bytes();
    // A parent contract may precede a long series of loan agreements.
    let start = surname.saturating_sub(16 * 1024);
    let mut result = vec![];
    for dx in memmem::find_iter(&record[start..surname - 4], &ordinal) {
        let i = start + dx;
        if i >= 4
            && i + 14 <= surname - 12
            && record[i - 4..i] == [1, 0, 108, 7]
            && record[i + 12..i + 14] == [1, 0]
        {
            let team = num(record, i + 4);
            if team != u32::MAX && !result.contains(&team) {
                result.push(team)
            }
        }
    }
    result
}
fn infer_club(players: &[Player]) -> Option<u32> {
    let mut votes = HashMap::new();
    for p in players {
        for &team in &p.identity.as_ref()?.linked_teams {
            *votes.entry(team).or_insert(0usize) += 1;
        }
    }
    let mut eligible = votes.into_iter().filter(|&(team, n)| {
        n * 2 > players.len() && players.iter().filter(|p| p.team_id == team).count() >= 4
    });
    let (id, _) = eligible.next()?;
    eligible.next().is_none().then_some(id)
}
fn relation(club: u32, team: u32, links: &[u32]) -> &'static str {
    if team == club {
        "first_team"
    } else if team != u32::MAX && links == [club] {
        "other_squad_candidate"
    } else if links.first() == Some(&club) && links.contains(&team) {
        "loan_out_candidate"
    } else if links.last() == Some(&club) {
        "future_link_candidate"
    } else if links.contains(&club) {
        "external_link"
    } else {
        "baseline_only"
    }
}

struct Candidate<'a> {
    record: &'a [u8],
    surname: usize,
    full: String,
    alias: Option<String>,
    links: Vec<u32>,
}
impl Candidate<'_> {
    fn player(self, baseline: Option<&str>) -> Player {
        let record = self.record;
        Player {
            person_reference: num(record, 0).checked_add(1),
            name: baseline
                .or(self.alias.as_deref())
                .unwrap_or(&self.full)
                .to_string(),
            uid: num(record, 4),
            team_id: num(record, 34),
            ca: short(record, 19),
            pa: short(record, 21),
            previous_ca: None,
            birth_year: short(record, self.surname + 14),
            birth_day: Some(short(record, self.surname + 12) & 511)
                .filter(|n| (1..=366).contains(n)),
            condition_candidate: short(record, 116),
            sharpness_candidate: short(record, 120),
            management: Some(crate::management::PlayerState::read(record, self.surname)),
            identity: Some(Identity {
                full_name: self.full,
                common_name: self.alias,
                baseline: baseline.is_some(),
                linked_teams: self.links,
                relation: "unknown".into(),
            }),
            profile: crate::profile::Profile::read(record, self.surname),
        }
    }
}
type Wanted<'a> = HashMap<String, Option<(&'a String, Option<u16>)>>;
fn parse_identity<'a>(
    record: &'a [u8],
    year: u16,
    d: &Dictionary<'_>,
    wanted: &Wanted<'_>,
    out: &mut Vec<Player>,
    pending: &mut Vec<Candidate<'a>>,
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
        if a.is_empty() || z.is_empty() {
            continue;
        }
        // A new contract can put the ordinal beyond the usual 256 bytes.
        // Only accept that layout with a structured contract reference and
        // a complete, unique training relationship at this identity.
        let nearby = memmem::find(&record[p.saturating_sub(256)..p - 4], &next).is_some();
        if !nearby && crate::training::satisfaction(&record[p..]).is_none() {
            continue;
        }
        let teams = links(record, p);
        if !nearby && teams.is_empty() {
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
        let common = d
            .first
            .get(alias)
            .copied()
            .filter(|name| !name.trim().is_empty());
        if who.is_none()
            && let Some(label) = common
            && let Some(Some((name, age))) = wanted.get(&key(label))
            && accepted(year, *age, birth)
        {
            who = Some(*name);
        }
        let (condition_candidate, sharpness_candidate) = (short(record, 116), short(record, 120));
        if condition_candidate > 10000 || sharpness_candidate > 10000 {
            continue;
        }
        let entry = Candidate {
            record,
            surname: p,
            full: format!("{a} {z}"),
            alias: common.map(str::to_owned),
            links: teams,
        };
        if let Some(name) = who {
            out.push(entry.player(Some(name)))
        } else {
            pending.push(entry)
        }
        return;
    }
}

// The summary stores the playable date. game_info can still point at the last
// processed day. Walk the strings because league and manager names vary in size.
fn summary_day(summary: &[u8], info_year: u16, info_day: u16) -> Option<(u16, u16)> {
    crate::management::version(summary, 16)?;
    let mut b = summary.get(9..)?;
    string(&mut b).ok()?;
    if string(&mut b).ok()? != b"20.4.4" {
        return None;
    }
    let leagues = word(&mut b).ok()?;
    if leagues > 1024 {
        return None;
    }
    for _ in 0..leagues {
        string(&mut b).ok()?;
    }
    let manager = take(&mut b, 6).ok()?;
    if manager[0] != 1 || manager[5] != 1 {
        return None;
    }
    string(&mut b).ok()?;
    string(&mut b).ok()?;
    let packed = take(&mut b, 4).ok()?;
    crate::management::date(packed, 0)?;
    let year = short(packed, 2);
    let day = short(packed, 0) & 511;
    let same_year = year == info_year && (day == info_day || day == info_day.checked_add(1)?);
    let rollover = year == info_year.checked_add(1)?
        && day == 1
        && info_day == crate::management::year_days(info_year);
    (same_year || rollover).then_some((year, day))
}

fn open_source(src: &Source) -> Result<Archive> {
    use std::os::windows::fs::OpenOptionsExt;
    // Keep FM free to write, replace or delete its own save while we are reading it.
    let file = File::options().read(true).share_mode(7).open(&src.path)?;
    Archive::open(file)
}

const MAX_GAME_DB: usize = 384 * 1024 * 1024;

fn database(archive: &mut Archive) -> Result<(Vec<u8>, u16, u16, bool)> {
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
    let summary_date = summary_day(&summary, year, day_code);
    let (year, day_code) = summary_date.unwrap_or((year, day_code));
    let data = archive.get("game_db", MAX_GAME_DB)?;
    ensure!(
        data.get(6..9) == Some(&[0xd5, 10, 0]),
        "지원하지 않는 FM 데이터 형식"
    );
    Ok((data, year, day_code, summary_date.is_some()))
}

pub fn read(
    src: &Source,
    base: &Squad,
    window: Option<crate::fixtures::Window>,
) -> Result<Snapshot> {
    read_tracked(src, base, window, None)
}

pub(crate) fn read_tracked(
    src: &Source,
    base: &Squad,
    window: Option<crate::fixtures::Window>,
    prior: Option<&roster::Tracker>,
) -> Result<Snapshot> {
    let mut archive = open_source(src)?;
    let (data, year, day_code, has_summary_date) = database(&mut archive)?;
    let (mut players, club_id, departures) = parse_players(&data, year, base, prior)?;
    drop(data);
    let tactical_settings = club_id.and_then(|team| {
        let table = archive.get("tactics_man", 32 * 1024 * 1024).ok()?;
        crate::tactics::manager(&table, team, &players)
    });
    let history = archive
        .get("match_stats_cfg", 96 * 1024 * 1024)
        .and_then(|table| {
            crate::fixtures::parse(&table, base, &players, year, club_id, window.as_ref())
        })
        .unwrap_or_else(|e| crate::fixtures::Report::unavailable(e.to_string()));
    let mut management =
        crate::management::read(&mut players, club_id, year, day_code, &history, |key| {
            archive.get(key, 32 * 1024 * 1024).ok()
        });
    management.as_of_source = Some(
        if has_summary_date {
            "save_game_summary"
        } else {
            "game_info"
        }
        .into(),
    );
    ensure!(&Source::read(&src.path)? == src, "저장 중 · 다시 확인 예정");
    let mut unmatched = Vec::new();
    let (mut ca_differences, mut pa_differences) = (0, 0);
    for row in &base.players {
        if let Some(p) = players
            .iter()
            .find(|p| p.name == row["이름"] && p.identity.as_ref().is_some_and(|i| i.baseline))
        {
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
        departures,
        management: Some(management),
        tactical_settings,
        player_schema: PLAYER_SCHEMA,
        club_id,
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
    fn long_loan_chain_keeps_the_parent_club() {
        let mut record = [0u8; 3200];
        record[..4].copy_from_slice(&400u32.to_le_bytes());
        for (i, team) in [(420, 542u32), (2900, 1903)] {
            record[i - 4..i].copy_from_slice(&[1, 0, 108, 7]);
            record[i..i + 4].copy_from_slice(&401u32.to_le_bytes());
            record[i + 4..i + 8].copy_from_slice(&team.to_le_bytes());
            record[i + 12] = 1;
        }
        let clubs = links(&record, 3000);
        assert_eq!(clubs, [542, 1903]);
        assert_eq!(relation(542, 1903, &clubs), "loan_out_candidate");
        assert_eq!(relation(542, u32::MAX, &[542]), "future_link_candidate");
    }

    #[test]
    fn distant_ordinal_requires_both_contract_and_training_record() {
        let mut b = [0u8; 450];
        b[..4].copy_from_slice(&400u32.to_le_bytes());
        b[46..50].copy_from_slice(&[1, 0, 108, 7]);
        b[50..54].copy_from_slice(&401u32.to_le_bytes());
        b[54..58].copy_from_slice(&71u32.to_le_bytes());
        b[62] = 1;
        let p = 325;
        b[p + 14..p + 16].copy_from_slice(&2002u16.to_le_bytes());
        b[p + 16] = 255;
        b[p + 19] = 1;
        b[p + 37] = 1;
        let d = Dictionary {
            first: vec!["First"],
            last: vec!["Last"],
            alias: vec![],
            start: 0,
        };
        let found = |bytes: &[u8]| {
            let mut pending = Vec::new();
            parse_identity(
                bytes,
                2025,
                &d,
                &HashMap::new(),
                &mut Vec::new(),
                &mut pending,
            );
            pending.len()
        };
        assert_eq!(found(&b), 0);
        b[p + 38] = 1;
        b[p + 39..p + 51].copy_from_slice(&[255, 255, 255, 255, 0, 0, 0, 71, 25, 0, 3, 255]);
        assert_eq!(found(&b), 1);
        b[46] = 0;
        assert_eq!(found(&b), 0);
    }

    #[test]
    fn new_signing_uses_display_name_and_keeps_original_identity() {
        let mut b = [0u8; 350];
        b[..4].copy_from_slice(&400u32.to_le_bytes());
        b[4..8].copy_from_slice(&1_200_000u32.to_le_bytes());
        b[34..38].copy_from_slice(&71u32.to_le_bytes());
        let d = Dictionary {
            first: vec!["First", "Alias"],
            last: vec!["Last"],
            alias: vec![],
            start: 0,
        };
        // A different player's reference and two valid contract entries.
        for (i, ordinal, team) in [(50, 402u32, 23u32), (90, 401, 12), (140, 401, 71)] {
            b[i - 4..i].copy_from_slice(&[1, 0, 108, 7]);
            b[i..i + 4].copy_from_slice(&ordinal.to_le_bytes());
            b[i + 4..i + 8].copy_from_slice(&team.to_le_bytes());
            b[i + 12] = 1;
        }
        b[204] = 1;
        b[214..216].copy_from_slice(&2002u16.to_le_bytes());
        b[216] = 255;
        let (mut found, mut pending) = (Vec::new(), Vec::new());
        parse_identity(&b, 2025, &d, &HashMap::new(), &mut found, &mut pending);
        assert!(found.is_empty());
        assert_eq!(pending.len(), 1);
        let new = pending.pop().unwrap().player(None);
        assert_eq!(new.name, "Alias");
        assert_eq!(new.uid, 1_200_000);
        let info = new.identity.unwrap();
        assert_eq!(info.full_name, "First Last");
        assert!(!info.baseline);
        assert_eq!(info.linked_teams, [12, 71]);
        assert_eq!(
            relation(12, new.team_id, &info.linked_teams),
            "loan_out_candidate"
        );
        assert_eq!(relation(71, new.team_id, &info.linked_teams), "first_team");
        assert_eq!(relation(71, 44, &[71]), "other_squad_candidate");
        assert_eq!(relation(71, 44, &[44, 71]), "future_link_candidate");
        assert_eq!(relation(71, 44, &[44]), "baseline_only");
        assert_eq!(relation(71, 44, &[33, 71, 44]), "external_link");
    }
    #[test]
    fn club_requires_majority_and_first_team_confirmation() {
        let record = [0u8; 200];
        let make = |team, links: Vec<u32>| {
            let mut player = Candidate {
                record: &record,
                surname: 160,
                full: "example".into(),
                alias: None,
                links,
            }
            .player(Some("example"));
            player.team_id = team;
            player
        };
        let mut group = vec![make(7, vec![7]); 4];
        group.extend(vec![make(8, vec![7]); 6]);
        assert_eq!(infer_club(&group), Some(7));
        group[0].team_id = 8;
        assert_eq!(infer_club(&group), None);
        let split = [vec![make(7, vec![7]); 4], vec![make(8, vec![8]); 4]].concat();
        assert_eq!(infer_club(&split), None);
    }
    #[test]
    fn rejects_truncated_and_oversized_names() {
        assert!(names(&mut &[1, 0, 0, 0, 1, 0][..]).is_err());
        assert!(names(&mut &[255; 20][..]).is_err());
        assert!(dictionary(b"invalid").is_err());
    }
    #[test]
    fn playable_date_requires_a_complete_and_consistent_summary() {
        let mut b = b"\x02\x01tad.\x10\0\0".to_vec();
        let push_string = |b: &mut Vec<u8>, s: &str| {
            b.extend((s.len() as u32).to_le_bytes());
            b.extend(s.as_bytes());
        };
        push_string(&mut b, "data");
        push_string(&mut b, "20.4.4");
        b.extend(1u32.to_le_bytes());
        push_string(&mut b, "리그");
        b.extend([1, 2, 3, 4, 5, 1]);
        push_string(&mut b, "Manager");
        push_string(&mut b, "구단");
        let pos = b.len();
        b.extend([15, 0x12, 0x45, 8]);
        assert_eq!(summary_day(&b, 2117, 14), Some((2117, 15)));
        assert_eq!(summary_day(&b, 2117, 15), Some((2117, 15)));
        assert_eq!(summary_day(&b, 2117, 13), None);
        for n in 0..b.len() {
            assert_eq!(summary_day(&b[..n], 2117, 14), None);
        }
        b[pos] = 1;
        assert_eq!(summary_day(&b, 2116, 366), Some((2117, 1)));
        assert_eq!(summary_day(&b, 2116, 365), None);
    }
    #[test]
    fn date_checks() {
        assert!(!accepted(2024, Some(24), 2025));
        assert!(!accepted(2024, Some(22), 2004));
        assert!(accepted(2024, Some(22), 2001));
    }
}
