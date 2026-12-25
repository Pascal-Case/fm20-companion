//! Current recovery windows and completed injury records are separate save tables.
use crate::{
    management::{count, date, short, version, word, year_days},
    savegame::Player,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Record {
    #[serde(skip)]
    index: Option<u32>,
    last_type_code: Option<u16>,
    history: Option<Vec<Injury>>,
    completed_12m: Option<Totals>,
    recovery_hint: Option<Recovery>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Injury {
    type_code: u32,
    type_name_hint: Option<String>,
    start: String,
    days: u16,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
struct Totals {
    events: u32,
    days: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Recovery {
    type_name_hint: Option<String>,
    stage_hint: Option<String>,
    context_hint: Option<String>,
    severity_hint: Option<String>,
    remaining_days_hint: Option<[u32; 2]>,
    start_hint: Option<String>,
    earliest_hint: String,
    latest_hint: String,
    list_index: u8,
}

// Only codes matched to medical centre or player history entries in FM20 20.4.4.
fn injury_name(code: u32) -> Option<String> {
    Some(
        match code {
            1 => "유행성 독감",
            5 => "발목 염좌",
            6 | 11 => "발목 인대가 늘어남",
            16 => "정강이뼈 타박상",
            22 => "무릎 인대가 늘어남",
            28 => "오금 근육이 늘어남",
            29 => "대퇴부 타박상",
            36 => "엉덩이 부상",
            38 => "갈비뼈 타박상",
            60 => "쇄골 골절",
            77 => "스포츠 탈장",
            83 => "물집",
            84 => "발목 타박상",
            87 => "발 타박상",
            88 => "사타구니 부상",
            89 => "사타구니 근육이 늘어남",
            90 => "무릎 타박상",
            91 => "무릎 염좌",
            92 => "장딴지 부상",
            95 => "허벅지 부상",
            101 => "등 근육이 늘어남",
            _ => return None,
        }
        .into(),
    )
}

// Input dates have already passed management::date. For the prior anniversary
// of a leap day use the last day of February.
fn day_number(iso: &str, years_back: u16) -> Option<u32> {
    let mut parts = iso.split('-');
    let year = parts.next()?.parse::<u16>().ok()?.checked_sub(years_back)?;
    let month = parts.next()?.parse::<usize>().ok()?.checked_sub(1)?;
    let day = parts.next()?.parse::<u16>().ok()?;
    let months = [
        31,
        year_days(year) - 337,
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
    ];
    let ordinal = months.get(..month)?.iter().sum::<u16>() + day.min(*months.get(month)?);
    let y = u32::from(year.checked_sub(1)?);
    Some(365 * y + y / 4 - y / 100 + y / 400 + u32::from(ordinal))
}

fn completed_12m(history: &[Injury], today: &str) -> Option<Totals> {
    let from = day_number(today, 1)?;
    let end = day_number(today, 0)?;
    let mut total = Totals::default();
    for injury in history {
        let start = day_number(&injury.start, 0)?;
        let stop = start + u32::from(injury.days);
        let days = stop.min(end).saturating_sub(start.max(from));
        if days > 0 {
            total.events += 1;
            total.days += days;
        }
    }
    Some(total)
}

fn remaining(earliest: &str, latest: &str, today: &str) -> Option<[u32; 2]> {
    let now = day_number(today, 0)?;
    let lo = day_number(earliest, 0)?.saturating_sub(now);
    let hi = day_number(latest, 0)?.checked_sub(now)?;
    (hi > 0 && lo <= hi).then_some([lo.max(1), hi])
}

impl Record {
    pub fn is_recovering(&self) -> bool {
        self.recovery_hint.is_some()
    }

    pub fn read(b: &[u8]) -> Self {
        // Search only the suffix before this player's name block. Reject ambiguous matches.
        let mut offsets = (b.len().saturating_sub(2200).max(140)..b.len().saturating_sub(68))
            .filter(|&i| {
                b[i + 63..i + 67] == [1, 0, 108, 7]
                    && (word(b, i + 4) == Some(u32::MAX) || word(b, i + 4) == word(b, i))
                    && word(b, i + 22) == Some(3)
                    && b[i + 26] == 1
                    && b[i + 32] == 1
                    && b[i + 38] == 1
            });
        let Some(i) = offsets.next() else {
            return Self::default();
        };
        if offsets.next().is_some() {
            return Self::default();
        }
        Self {
            index: word(b, i + 18),
            last_type_code: short(b, i + 44).filter(|&v| v != u16::MAX),
            ..Self::default()
        }
    }
}

fn rows<'a>(b: &'a [u8], p: &mut usize, stride: usize) -> Option<&'a [u8]> {
    let len = count(b, *p, 2_000_000)? * stride;
    *p += 4;
    let out = b.get(*p..*p + len)?;
    *p += len;
    Some(out)
}
fn windows(b: &[u8], wanted: &HashSet<u32>, today: &str) -> Option<HashMap<u32, Recovery>> {
    version(b, 7)?;
    if word(b, 9)? != 0 {
        return None;
    }
    let mut p = 13;
    let mut result = HashMap::new();
    for list_index in 0..2 {
        for r in rows(b, &mut p, 14)?.chunks_exact(14) {
            if r[0] != 1 {
                return None;
            }
            let id = word(r, 9)?;
            if !wanted.contains(&id) {
                continue;
            }
            let earliest_hint = date(r, 1)?;
            let latest_hint = date(r, 5)?;
            if earliest_hint > latest_hint || result.contains_key(&id) {
                return None;
            }
            result.insert(
                id,
                Recovery {
                    type_name_hint: None,
                    stage_hint: Some(if list_index == 0 { "치료" } else { "재활" }.into()),
                    context_hint: None,
                    severity_hint: None,
                    remaining_days_hint: remaining(&earliest_hint, &latest_hint, today),
                    start_hint: None,
                    earliest_hint,
                    latest_hint,
                    list_index,
                },
            );
        }
    }
    rows(b, &mut p, 13)?;
    for r in rows(b, &mut p, 15)?.chunks_exact(15) {
        if r[0] != 1 {
            return None;
        }
        let Some(window) = result.get_mut(&word(r, 5)?) else {
            continue;
        };
        let Some(start) = date(r, 1) else { continue };
        if start.as_str() <= today
            && start <= window.latest_hint
            && window.start_hint.as_ref().is_none_or(|v| v < &start)
        {
            window.start_hint = Some(start);
            window.context_hint = ["훈련", "경기"].get(r[13] as usize).map(|s| s.to_string());
            window.severity_hint = ["경미함", "가벼움", "보통", "심각"]
                .get(r[14] as usize)
                .map(|s| s.to_string());
        }
    }
    Some(result)
}
pub fn recovery(players: &mut [Player], b: &[u8], today: &str) -> Option<()> {
    let wanted = players.iter().filter_map(|p| p.person_reference).collect();
    let mut current = windows(b, &wanted, today)?;
    for player in players {
        if let (Some(id), Some(s)) = (player.person_reference, &mut player.management) {
            s.medical.recovery_hint = current.remove(&id).map(|mut w| {
                w.type_name_hint = s
                    .medical
                    .last_type_code
                    .and_then(|v| injury_name(u32::from(v)));
                w
            });
        }
    }
    Some(())
}

fn events(offsets: &[u8], data: &[u8]) -> Option<Vec<Injury>> {
    let mut history: Vec<Injury> = Vec::new();
    for offset in offsets.chunks_exact(4) {
        let i = word(offset, 0)? as usize;
        if !i.is_multiple_of(18) {
            return None;
        }
        let r = data.get(i..i + 18)?;
        let start = date(r, 10)?;
        if history.last().is_some_and(|v| v.start > start) {
            return None;
        }
        let type_code = word(r, 0)?;
        history.push(Injury {
            type_code,
            type_name_hint: injury_name(type_code),
            start,
            days: short(r, 14)?,
        });
    }
    Some(history)
}
fn lookup<'a>(ls: &'a [u8], wanted: &HashSet<u32>) -> Option<HashMap<u32, &'a [u8]>> {
    version(ls, 3)?;
    let mut refs = HashMap::new();
    let mut p = 9;
    rows(ls, &mut p, 4)?;
    let total = count(ls, p, 2_000_000)?;
    p += 4;
    for id in 0..total as u32 {
        let offsets = rows(ls, &mut p, 4)?;
        if wanted.contains(&id) && offsets.len() <= 4096 * 4 {
            refs.insert(id, offsets);
        }
    }
    Some(refs)
}
pub fn histories(players: &mut [Player], ls: &[u8], dt: &[u8], today: Option<&str>) -> Option<()> {
    if !dt.starts_with(b"\x02\x01tmc.\x01\0\0") {
        return None;
    }
    let data = dt.get(9..)?;
    if !data.len().is_multiple_of(18) {
        return None;
    }
    let wanted = players
        .iter()
        .filter_map(|p| p.management.as_ref()?.medical.index)
        .collect();
    let refs = lookup(ls, &wanted)?;
    for p in players {
        let Some(record) = p.management.as_mut().map(|s| &mut s.medical) else {
            continue;
        };
        record.history = match record.index {
            Some(u32::MAX) => Some(Vec::new()),
            Some(id) => refs.get(&id).and_then(|offsets| events(offsets, data)),
            None => None,
        };
        record.completed_12m = record
            .history
            .as_deref()
            .and_then(|h| completed_12m(h, today?));
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn medical_periods_clip_old_injuries_and_expired_recovery_bounds() {
        let injury = Injury {
            type_code: 69,
            type_name_hint: injury_name(69),
            start: "2116-01-11".into(),
            days: 19,
        };
        assert_eq!(injury.type_name_hint, None);
        assert_eq!(
            completed_12m(&[injury], "2117-01-15"),
            Some(Totals {
                events: 1,
                days: 15
            })
        );
        assert_eq!(day_number("2116-02-29", 1), day_number("2115-02-28", 0));
        assert_eq!(
            remaining("2117-01-06", "2117-01-16", "2117-01-15"),
            Some([1, 1])
        );
        assert_eq!(remaining("2117-01-06", "2117-01-16", "2117-01-17"), None);
        assert_eq!(
            remaining("2117-01-01", "2117-01-04", "2116-12-31"),
            Some([1, 4])
        );
    }
    #[test]
    fn repeated_team_reference_is_valid_but_ambiguous_records_are_not() {
        let mut b = [0u8; 400];
        let r = &mut b[150..220];
        r[0] = 6;
        r[4] = 6;
        r[18] = 35;
        r[22] = 3;
        for i in [26, 32, 38] {
            r[i] = 1;
        }
        r[63..67].copy_from_slice(&[1, 0, 108, 7]);
        assert_eq!(Record::read(&b).index, Some(35));
        b[154] = 7;
        assert!(Record::read(&b).index.is_none());
        b[154..158].fill(255);
        assert_eq!(Record::read(&b).index, Some(35));
        b.copy_within(150..220, 250);
        assert!(Record::read(&b).index.is_none());
    }
    #[test]
    fn history_references_are_relative_and_aligned() {
        let mut ls = b"\x02\x01tad.\x03\0\0".to_vec();
        for n in [1u32, 99, 2, 0, 1, 18] {
            ls.extend(n.to_le_bytes());
        }
        let wanted = HashSet::from([1]);
        let refs = lookup(&ls, &wanted).unwrap();
        assert_eq!(refs.len(), 1);
        let mut data = [0; 36];
        data[18] = 9;
        data[28..34].copy_from_slice(&[1, 0, 0x45, 8, 7, 0]);
        let injury = &events(refs[&1], &data).unwrap()[0];
        assert_eq!(
            (injury.start.as_str(), injury.days, injury.type_code),
            ("2117-01-01", 7, 9)
        );
        assert!(events(&[1, 0, 0, 0], &data).is_none());
        assert!(events(&[36, 0, 0, 0], &data).is_none());
        ls.pop();
        assert!(lookup(&ls, &wanted).is_none());
    }
    #[test]
    fn only_current_lists_create_recovery_windows() {
        let mut b = b"\x02\x01tad.\x07\0\0".to_vec();
        b.extend([0; 8]);
        b.extend([1, 0, 0, 0, 1, 6, 0, 0x45, 8, 16, 0, 0x45, 8, 7, 0, 0, 0, 0]);
        b.extend([0; 4]);
        b.extend([2, 0, 0, 0]);
        for id in [8, 7] {
            b.extend([1, 103, 1, 0x44, 8, id, 0, 0, 0, 1, 0, 0, 0, 0, 2]);
        }
        let wanted = HashSet::from([7, 8]);
        let result = windows(&b, &wanted, "2117-01-09").unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[&7].start_hint.as_deref(), Some("2116-12-24"));
        assert_eq!(result[&7].latest_hint, "2117-01-16");
        assert_eq!(result[&7].stage_hint.as_deref(), Some("재활"));
        assert_eq!(result[&7].context_hint.as_deref(), Some("훈련"));
        assert_eq!(result[&7].severity_hint.as_deref(), Some("보통"));
        for i in 0..b.len() {
            assert!(windows(&b[..i], &wanted, "2117-01-09").is_none())
        }
    }
}
