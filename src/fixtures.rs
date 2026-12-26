//! Read the detailed match records in FM20 20.4.4 match_stats_cfg.dat.
//! Each pks table has an index of independently compressed records. Reject a
//! record if the teams, mirrored score or player totals contradict the header.
use crate::{formation, savegame::Player, squad::Squad};
use anyhow::{Result, ensure};
use flate2::read::ZlibDecoder;
use memchr::{memchr_iter, memmem};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    io::Read,
};

// Bump when a cached fixture needs to be read from its original save again.
pub const SCHEMA: u8 = 9;

#[derive(Deserialize)]
pub struct Window {
    source: String,
    team_id: u32,
    from: String,
}
impl Window {
    pub fn load(dir: &std::path::Path, source: &str) -> Result<Option<Self>> {
        let raw = match std::fs::read(dir.join("history_from.json")) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let rule: Self = serde_json::from_slice(&raw)?;
        ensure!(valid_date(&rule.from), "history_from.json 날짜 오류");
        Ok((rule.source == source).then_some(rule))
    }
    pub fn for_team(&self, id: u32) -> Option<&str> {
        (self.team_id == id).then_some(self.from.as_str())
    }
}
pub(crate) fn valid_date(s: &str) -> bool {
    let parts: Vec<_> = s.split('-').collect();
    if parts.len() != 3 || s.len() != 10 || !s.bytes().all(|b| b == b'-' || b.is_ascii_digit()) {
        return false;
    }
    let [y, m, d] = [0, 1, 2].map(|i| parts[i].parse::<u32>().unwrap_or(0));
    if !(1900..=2500).contains(&y) || parts[1].len() != 2 || parts[2].len() != 2 {
        return false;
    }
    let days = match m {
        2 if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        1..=12 => 31,
        _ => return false,
    };
    (1..=days).contains(&d)
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
pub struct Report {
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub excluded_before: usize,
    #[serde(default, alias = "tactics_schema")]
    pub schema: u8,
    pub team_id: u32,
    pub matches: Vec<Fixture>,
    pub skipped: usize,
    pub warning: Option<String>,
}
impl Report {
    pub fn unavailable(why: String) -> Self {
        Self {
            schema: SCHEMA,
            warning: Some(why),
            ..Self::default()
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fixture {
    #[serde(default)]
    pub shot_events: Option<Vec<crate::events::Shot>>,
    #[serde(default)]
    pub chance_events: Option<Vec<crate::events::Chance>>,
    #[serde(default)]
    pub recorded_preset: Option<crate::tactics::Tactic>,
    #[serde(default)]
    pub preset_matches_opening: Option<bool>,
    pub id: u32,
    pub date: String,
    pub competition: String,
    #[serde(default)]
    pub competition_uid: Option<u32>,
    pub sides: [Side; 2],
    pub us: usize,
    pub goals: Vec<Goal>,
    pub lineup: Vec<Appearance>,
    pub tactics: Vec<String>,
    #[serde(default)]
    pub formations: [formation::Timeline; 2],
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Side {
    #[serde(default)]
    pub detail: Option<crate::details::TeamStats>,
    pub id: u32,
    #[serde(default)]
    pub club_uid: Option<u32>,
    pub name: String,
    pub score: u8,
    pub shots: u8,
    pub on_target: Option<u8>,
    pub passes: u16,
    pub completed: u16,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Goal {
    #[serde(default)]
    pub event_tick: Option<u32>,
    #[serde(default)]
    pub path: Option<crate::events::GoalPath>,
    #[serde(default)]
    pub scorer_uid: Option<u32>,
    pub minute: u8,
    pub added: u8,
    pub side: u8,
    pub scorer: Option<String>,
    pub kind: u8,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Appearance {
    #[serde(skip)]
    pub row_offset: usize,
    #[serde(default)]
    pub starting_slot: Option<String>,
    #[serde(default)]
    pub last_slot: Option<String>,
    #[serde(default)]
    pub detail: Option<crate::details::PlayerStats>,
    pub uid: u32,
    pub name: String,
    pub started: bool,
    pub played: bool,
    pub goals: u8,
    pub assists: u8,
    pub shots: u8,
    pub on_target: u8,
    pub passes: u8,
    pub completed: u8,
    pub condition: Option<u8>,
    #[serde(default)]
    pub starting_role: Option<String>,
    #[serde(default)]
    pub last_role: Option<String>,
    #[serde(default)]
    pub on_minute: Option<u8>,
    #[serde(default)]
    pub off_minute: Option<u8>,
}
fn u32at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}
fn graphic_uid(b: &[u8], at: usize) -> Option<u32> {
    u32at(b, at).filter(|&id| id != 0 && id != u32::MAX)
}

// The team index used for the squad is save-specific. A first-team reference
// also carries the persistent identifier twice. Ignore ambiguous references.
fn club_uid(reference: &[u8]) -> Option<u32> {
    let uid = graphic_uid(reference, 11)?;
    (reference.starts_with(&[2, 1]) && u32at(reference, 26) == Some(uid)).then_some(uid)
}

fn u16at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}
pub(crate) fn label(b: &[u8], at: usize) -> Option<&str> {
    let len = u32at(b, at)? as usize;
    if !(1..=180).contains(&len) {
        return None;
    }
    let s = std::str::from_utf8(b.get(at + 4..at + 4 + len)?).ok()?;
    (!s.trim().is_empty() && !s.chars().any(char::is_control)).then_some(s)
}
// Kickoff is stored in minutes from the start of year 1. Keep its calendar
// day as game time. Converting to the PC timezone changes some fixtures.
fn fixture_date(minutes: u32, year: u16) -> Option<String> {
    let day = minutes / 1440;
    for y in year.saturating_sub(4) as u32..=year as u32 {
        if y < 1900 {
            continue;
        }
        let before = y - 1;
        let first = before * 365 + before / 4 - before / 100 + before / 400;
        let mut remaining = day.checked_sub(first)?;
        let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
        for (m, count) in [
            31,
            if leap { 29 } else { 28 },
            31,
            30,
            31,
            30,
            31,
            31,
            30,
            31,
            30,
            31,
        ]
        .into_iter()
        .enumerate()
        {
            if remaining < count {
                return Some(format!("{y}-{:02}-{:02}", m + 1, remaining + 1));
            }
            remaining -= count;
        }
    }
    None
}

fn team_name(b: &[u8], reference: &[u8]) -> Option<(String, usize)> {
    // Team colour and kit sections vary in length. Require the repeated full
    // team reference and *both* length-prefixed labels before accepting one.
    for hit in memmem::find_iter(b.get(13000..)?, reference).take(10) {
        let start = 13000 + hit;
        // Referees and individual players also carry a team reference.
        // Only the team block contains a palette of opaque kit colours.
        if b.get(start + 42..start + 135)?
            .iter()
            .filter(|&&v| v == 255)
            .count()
            < 15
        {
            continue;
        }
        for i in (start + 220..start + 455).step_by(13) {
            if let Some(full) = label(b, i)
                && let Some(short) = label(b, i + 4 + full.len())
                && full.chars().any(char::is_alphabetic)
                && short.chars().any(char::is_alphabetic)
            {
                return Some((short.to_string(), start));
            }
        }
    }
    None
}

struct Identity {
    uid: u32,
    name: String,
}
fn identities(b: &[u8], roster: &HashMap<u32, &str>) -> HashMap<u32, Identity> {
    let mut names = HashMap::new();
    for hit in memmem::find_iter(b, b"\x07\x01").take(1600) {
        let at = hit + 2;
        if b.get(at + 4..at + 9) != Some(&[0, 0, 0, 0, 1])
            || b.get(at + 13..at + 18) != Some(&[0, 0, 0, 0, 1])
            || b.get(at + 18..at + 26) != Some(&[255; 8])
        {
            continue;
        }
        let (Some(idx), Some(uid), Some(first)) = (
            u32at(b, at),
            u32at(b, at + 9).and_then(|v| v.checked_sub(1)),
            label(b, at + 26),
        ) else {
            continue;
        };
        let Some(last) = label(b, at + 30 + first.len()) else {
            continue;
        };
        let name = roster
            .get(&uid)
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("{first} {last}"));
        names.insert(idx, Identity { uid, name });
    }
    names
}

fn parse_side(
    b: &[u8],
    at: usize,
    side: usize,
    names: &HashMap<u32, Identity>,
    name: String,
    reference: &[u8],
    own_goals_for: u8,
) -> Option<(Side, Vec<Appearance>, Vec<formation::Slot>)> {
    let count = *b.get(at + 8)? as usize;
    if !(11..=32).contains(&count) {
        return None;
    }
    let second = at + 21 + *b.get(at + 20)? as usize * 3;
    let stats = second + 1 + 3 * (*b.get(second)? as usize);
    let mut team = Side {
        detail: None,
        id: u32at(b, at)?,
        club_uid: club_uid(reference),
        name,
        score: b[at + 9],
        shots: b[at + 18],
        on_target: Some(b[at + 19]),
        passes: u16at(b, stats + 24)?,
        completed: u16at(b, stats + 26)?,
    };
    let mut ps = Vec::with_capacity(count);
    let mut slots = Vec::with_capacity(count);
    let mut seen = HashSet::new();
    let start = at + 150;
    for i in memchr_iter(1, b.get(start..(at + 7000).min(b.len()))?) {
        let p = start + i + 1;
        let raw = b.get(p..p + 95)?;
        if raw[4..8] != [0; 4] || raw[9] != side as u8 || raw[10] != 2 {
            continue;
        }
        let Some(person) = names.get(&u32at(raw, 0)?) else {
            continue;
        };
        if !seen.insert(person.uid) {
            return None;
        }
        let started = ps.len() < 11;
        let played = started || u16at(raw, 69)? > 0;
        let slot = formation::Slot {
            uid: person.uid,
            played,
            start: u32at(raw, 11)?,
            end: u32at(raw, 16)?,
            off: raw[54],
            on: raw[58],
            sent_off: raw[51] == 1,
            entered: u32at(raw, 87)?,
            left: u32at(raw, 91)?,
        };
        ps.push(Appearance {
            row_offset: p,
            starting_slot: started.then(|| crate::tactics::slot(slot.start)).flatten(),
            last_slot: played.then(|| crate::tactics::slot(slot.end)).flatten(),
            detail: b.get(p..p + 85).and_then(crate::details::PlayerStats::read),
            starting_role: started
                .then(|| formation::role(slot.start))
                .flatten()
                .map(str::to_owned),
            last_role: played
                .then(|| formation::role(slot.end))
                .flatten()
                .map(str::to_owned),
            on_minute: (played && !started && (1..=150).contains(&slot.on)).then_some(slot.on),
            off_minute: (played && (1..=150).contains(&slot.off)).then_some(slot.off),
            name: person.name.clone(),
            uid: person.uid,
            played,
            started,
            goals: raw[23],
            assists: raw[43],
            shots: raw[28],
            on_target: raw[29],
            passes: raw[73],
            completed: raw[74],
            condition: (raw[21] <= 100).then_some(raw[21]),
        });
        slots.push(slot);
        if ps.len() == count {
            break;
        }
    }
    let sum = |f: fn(&Appearance) -> u8| ps.iter().map(|p| f(p) as u16).sum::<u16>();
    if ps.len() != count
        || team.completed > team.passes
        || team.score > 40
        || sum(|p| p.shots) != team.shots as u16
        || sum(|p| p.passes) != team.passes
        || sum(|p| p.completed) != team.completed
    {
        return None;
    }
    if team
        .on_target
        .is_some_and(|v| v > team.shots || sum(|p| p.on_target) != v as u16)
    {
        team.on_target = None
    }
    team.detail = crate::details::read(b, at, second, stats, &ps, own_goals_for);
    Some((team, ps, slots))
}

fn details(
    b: &[u8],
    id: u32,
    year: u16,
    us: usize,
    refpos: usize,
    roster: &HashMap<u32, &str>,
) -> Option<Fixture> {
    let date = fixture_date(u32at(b, 11)?, year)?;
    let competition = label(b, 56)?.to_owned();
    let at = 300 + memmem::find(b.get(300..2000)?, &id.to_le_bytes())?;
    let count = u32at(b, at + 32)? as usize;
    if count > 64 {
        return None;
    }
    let people = identities(b, roster);
    let mut goals = Vec::new();
    for ev in b.get(at + 36..at + 36 + 8 * count)?.as_chunks::<8>().0 {
        if ev[5] == 3 {
            continue;
        }
        if ev[4] > 1 || ev[5] > 2 || ev[6] > 150 {
            return None;
        }
        goals.push(Goal {
            event_tick: None,
            path: None,
            scorer_uid: people.get(&u32at(ev, 0)?).map(|p| p.uid),
            minute: ev[6],
            added: ev[7],
            side: ev[4],
            kind: ev[5],
            scorer: people.get(&u32at(ev, 0)?).map(|p| p.name.clone()),
        });
    }
    let mut lineups = [Vec::new(), Vec::new()];
    let mut sides = Vec::new();
    let mut tactics = Vec::new();
    let mut recorded_preset = None;
    let mut formations = [
        formation::Timeline::default(),
        formation::Timeline::default(),
    ];
    let mut mirrored = [0; 2];
    for side in 0..2 {
        let x = refpos + side * 30;
        let reference = b.get(x..x + 30)?;
        let (name, team) = team_name(b, reference)?;
        let tag = &reference[1..10];
        let begin = at + 36 + 8 * count;
        let pos = memmem::find_iter(b.get(begin..21500.min(b.len()))?, tag)
            .map(|p| begin + p + 1)
            .find(|&p| b.get(p + 8).is_some_and(|n| (11..=32).contains(n)))?;
        let own_goals_for = goals
            .iter()
            .filter(|g| g.side as usize == side && g.kind == 1)
            .count() as u8;
        let (record, players, slots) =
            parse_side(b, pos, side, &people, name, reference, own_goals_for)?;
        formations[side] = formation::timeline(b, side as u8, &slots);
        mirrored[1 - side] = b[pos + 11];
        if goals.iter().filter(|g| g.side as usize == side).count() != record.score as usize {
            return None;
        }
        sides.push(record);
        lineups[side] = players;
        if side == us {
            // Read the named preset only inside this team's block, before the fallback presets.
            let part = b.get(team..(team + 6800).min(b.len()))?;
            recorded_preset = crate::tactics::match_preset(&b[team..]);
            if let Some(t) =
                memmem::find(part, b"\x22\x21\x00\xf8\x07").and_then(|p| label(part, p + 6))
            {
                tactics.push(t.to_string())
            }
        }
    }
    if sides[0].id == sides[1].id || mirrored != [sides[0].score, sides[1].score] {
        return None;
    }
    let mut sides = sides.try_into().ok()?;
    crate::details::possession(&mut sides);
    let events = crate::events::read(b, &lineups, &sides, &mut goals);
    let lineup = std::mem::take(&mut lineups[us]);
    let preset_matches_opening = recorded_preset.as_ref().and_then(|preset| {
        let actual = lineup
            .iter()
            .filter(|a| a.started)
            .map(|a| a.starting_slot.as_deref())
            .collect::<Option<HashSet<_>>>()?;
        Some(
            actual.len() == 11
                && preset
                    .positions
                    .iter()
                    .all(|p| actual.contains(p.position.as_str())),
        )
    });
    Some(Fixture {
        shot_events: events.shots,
        chance_events: events.chances,
        preset_matches_opening,
        recorded_preset,
        id,
        date,
        competition,
        competition_uid: graphic_uid(b, 39),
        sides,
        us,
        goals,
        lineup,
        tactics,
        formations,
    })
}

fn refs(b: &[u8]) -> Option<usize> {
    // A pair of typed team references follows the stadium label.
    memmem::find_iter(b.get(140..540)?, b"\x02\x01")
        .map(|x| x + 140)
        .find(|&x| {
            b.get(x + 30..x + 32) == Some(&[2, 1]) && b.get(x + 6..x + 11) == Some(&[0, 0, 0, 0, 1])
        })
}

pub fn parse(
    table: &[u8],
    base: &Squad,
    players: &[Player],
    year: u16,
    club_id: Option<u32>,
    window: Option<&Window>,
) -> Result<Report> {
    let mut counts: HashMap<u32, (usize, usize)> = HashMap::new();
    for (n, row) in base.players.iter().enumerate() {
        if let Some(p) = players
            .iter()
            .find(|p| p.name == row["이름"] && p.team_id != u32::MAX)
        {
            let entry = counts.entry(p.team_id).or_default();
            entry.0 += 1;
            entry.1 += usize::from(n < 18);
        }
    }
    let fallback = counts
        .into_iter()
        .filter(|(_, n)| n.0 >= 5)
        .max_by_key(|(id, n)| (n.0, n.1, std::cmp::Reverse(*id)))
        .map(|x| x.0);
    let team_id = club_id
        .or(fallback)
        .ok_or_else(|| anyhow::anyhow!("주요 소속 팀 확인 불가"))?;
    let roster = players.iter().map(|p| (p.uid, p.name.as_str())).collect();
    let mut report = Report {
        from: window.and_then(|w| w.for_team(team_id)).map(str::to_owned),
        schema: SCHEMA,
        team_id,
        ..Default::default()
    };
    let mut seen = HashSet::new();
    let mut budget = 384 * 1024 * 1024usize;
    for a in memmem::find_iter(table, b"pks_").take(12) {
        let Some(n) = u32at(table, a + 11).filter(|&n| n > 0 && n <= 30000) else {
            continue;
        };
        let base = a + 15;
        let data = base + n as usize * 12 + 13;
        let Some(index) = table.get(base..data - 13) else {
            continue;
        };
        for row in index.as_chunks::<12>().0.iter().rev() {
            let id = u32at(row, 0).unwrap();
            let start = data + u32at(row, 4).unwrap() as usize;
            let len = u32at(row, 8).unwrap() as usize;
            if !(12000..=2_000_000).contains(&len) || seen.contains(&id) {
                continue;
            }
            let Some(input) = table.get(start..start + len) else {
                continue;
            };
            // Most entries belong to other clubs. Only inflate their first
            // 600 bytes, before considering player and match details.
            let mut decoder = ZlibDecoder::new(input);
            let mut b = vec![0; 600];
            if decoder.read_exact(&mut b).is_err() {
                continue;
            }
            let Some(x) = refs(&b) else { continue };
            let Some(us) = (0..2).find(|&s| u32at(&b, x + s * 30 + 2) == Some(team_id)) else {
                continue;
            };
            if let Some(from) = report.from.as_deref()
                && let Some(date) = u32at(&b, 11).and_then(|t| fixture_date(t, year))
                && date.as_str() < from
            {
                seen.insert(id);
                report.excluded_before += 1;
                continue;
            }
            ensure!(budget >= 2_000_000, "경기 분석 용량 한도");
            let ok = decoder.take(2_000_000).read_to_end(&mut b).is_ok();
            budget = budget.saturating_sub(b.len());
            if ok
                && b.len() < 2_000_000
                && let Some(fix) = details(&b, id, year, us, x, &roster)
            {
                seen.insert(id);
                report.matches.push(fix);
            } else {
                report.skipped += 1;
            }
        }
    }
    report
        .matches
        .sort_by(|a, b| (&b.date, b.id).cmp(&(&a.date, a.id)));
    if report.matches.is_empty() {
        report.warning = Some("일치하는 상세 경기 기록 없음".into())
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_window_is_team_specific_and_uses_sortable_dates() {
        let w = Window {
            source: "test.fm".into(),
            team_id: 2,
            from: "2116-09-12".into(),
        };
        assert_eq!(w.for_team(2), Some("2116-09-12"));
        assert_eq!(w.for_team(1), None);
        assert!(valid_date("2116-02-29"));
        for date in [
            "2116-9-12",
            "2100-02-29",
            "2117-02-29",
            "2116-13-01",
            "2116-04-31",
            "2116-01-00",
        ] {
            assert!(!valid_date(date));
        }
    }
    #[test]
    fn club_crest_needs_matching_persistent_identifiers() {
        let mut r = [0u8; 30];
        r[..2].copy_from_slice(&[2, 1]);
        r[2..6].copy_from_slice(&19u32.to_le_bytes());
        r[11..15].copy_from_slice(&72u32.to_le_bytes());
        assert_eq!(club_uid(&r), None);
        r[26..30].copy_from_slice(&72u32.to_le_bytes());
        assert_eq!(club_uid(&r), Some(72));
        assert_eq!(club_uid(&r[..29]), None);
        assert_eq!(graphic_uid(&[255; 4], 0), None);
        assert_eq!(graphic_uid(&[0; 4], 0), None);
    }
    #[test]
    fn minute_dates() {
        // Synthetic kickoffs around leap day, one minute apart.
        let march = (2023_u32 * 365 + 2023 / 4 - 2023 / 100 + 2023 / 400 + 60) * 1440;
        assert_eq!(fixture_date(march - 1, 2024).as_deref(), Some("2024-02-29"));
        assert_eq!(fixture_date(march, 2024).as_deref(), Some("2024-03-01"));
        assert_eq!(fixture_date(0, 2024), None);
    }
    #[test]
    fn short_records() {
        for n in 0..550 {
            let b = vec![0; n];
            assert!(refs(&b).is_none());
            assert!(label(&b, 1).is_none());
        }
    }
}
