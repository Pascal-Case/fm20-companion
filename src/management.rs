//! Optional save-only player management data. No in-game or dashboard writes.
use crate::{fixtures, medical, savegame::Player, training};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const SCHEMA: u8 = 6;

pub fn word(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}
pub fn short(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}
pub fn count(b: &[u8], i: usize, max: usize) -> Option<usize> {
    let n = word(b, i)? as usize;
    (n <= max).then_some(n)
}
pub fn version(b: &[u8], v: u8) -> Option<()> {
    (b.starts_with(b"\x02\x01tad.") && b.get(6..9)? == [v, 0, 0]).then_some(())
}

fn leap(y: u16) -> bool {
    y.is_multiple_of(4) && (!y.is_multiple_of(100) || y.is_multiple_of(400))
}
pub fn year_days(y: u16) -> u16 {
    365 + u16::from(leap(y))
}
pub(crate) fn iso(y: u16, mut d: u16) -> Option<String> {
    if !(1900..=2500).contains(&y) || d == 0 {
        return None;
    }
    for (i, days) in [
        31,
        28 + u16::from(leap(y)),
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
        if d <= days {
            return Some(format!("{y}-{:02}-{d:02}", i + 1));
        }
        d -= days;
    }
    None
}
pub fn date(b: &[u8], i: usize) -> Option<String> {
    iso(short(b, i + 2)?, short(b, i)? & 511)
}

fn percent(v: u16) -> Option<u8> {
    (v <= 10000).then(|| ((v + 50) / 100) as u8)
}
fn morale_label(v: u8) -> Option<String> {
    Some(
        match v {
            18 => "최상",
            19 => "특출남",
            20 => "완벽함",
            _ => return None,
        }
        .into(),
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlayerState {
    condition_pct: Option<u8>,
    sharpness_pct: Option<u8>,
    morale_raw: Option<u8>,
    morale_label: Option<String>,
    sharpness_raw_hint: u16,
    fatigue_raw_hint: i16,
    condition_raw_hint: u16,
    training: Option<training::Individual>,
    #[serde(default)]
    pub training_satisfaction_hint: Option<training::Satisfaction>,
    pub medical: medical::Record,
    club_appearances: Option<Appearances>,
}
impl PlayerState {
    pub fn compare_training(&mut self, prior: &Self, same_file: bool) {
        if let (Some(current), Some(old)) = (
            &mut self.training_satisfaction_hint,
            &prior.training_satisfaction_hint,
        ) {
            current.previous_score_raw = if same_file {
                old.previous_score_raw
            } else {
                Some(old.score_raw)
            };
        }
    }

    pub fn read(r: &[u8], surname: usize) -> Self {
        // The core player parser already checked these words and both 0..10000 ranges.
        let morale_raw = r.get(111).copied().filter(|v| (1..=20).contains(v));
        let sharpness_raw_hint = crate::savegame::short(r, 116);
        let condition_raw_hint = crate::savegame::short(r, 120);
        Self {
            sharpness_pct: percent(sharpness_raw_hint),
            condition_pct: percent(condition_raw_hint),
            morale_raw,
            morale_label: morale_raw.and_then(morale_label),
            sharpness_raw_hint,
            fatigue_raw_hint: crate::savegame::short(r, 118) as i16,
            condition_raw_hint,
            training: training::individual(r.get(..surname).unwrap_or_default()),
            training_satisfaction_hint: r.get(surname..).and_then(training::satisfaction),
            medical: medical::Record::read(r.get(..surname).unwrap_or_default()),
            club_appearances: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct Appearances {
    last_played: Option<String>,
    played_7d: usize,
    starts_7d: usize,
    played_14d: usize,
    starts_14d: usize,
    played_28d: usize,
    starts_28d: usize,
}
fn appearances(
    players: &mut [Player],
    history: &fixtures::Report,
    mut year: u16,
    mut day: u16,
) -> Option<usize> {
    let mut days = HashMap::new();
    for age in 0..28 {
        days.insert(iso(year, day)?, age);
        if day == 1 {
            year -= 1;
            day = year_days(year);
        } else {
            day -= 1;
        }
    }
    let mut totals: HashMap<u32, Appearances> = HashMap::new();
    let mut matches = 0;
    for game in &history.matches {
        let Some(&age) = days.get(&game.date) else {
            continue;
        };
        matches += 1;
        for a in game.lineup.iter().filter(|a| a.played) {
            let t = totals.entry(a.uid).or_default();
            if t.last_played.as_ref().is_none_or(|d| d < &game.date) {
                t.last_played = Some(game.date.clone());
            }
            let start = usize::from(a.started);
            if age < 7 {
                t.played_7d += 1;
                t.starts_7d += start;
            }
            if age < 14 {
                t.played_14d += 1;
                t.starts_14d += start;
            }
            t.played_28d += 1;
            t.starts_28d += start;
        }
    }
    if matches > 0 {
        for p in players {
            if let Some(s) = &mut p.management {
                s.club_appearances = Some(totals.remove(&p.uid).unwrap_or_default());
            }
        }
    }
    Some(matches)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Person {
    reference: u32,
    pub uid: Option<u32>,
    name: Option<String>,
}
pub type Roster = HashMap<u32, Person>;
pub fn person(roster: &Roster, reference: u32) -> Person {
    roster.get(&reference).cloned().unwrap_or(Person {
        reference,
        uid: None,
        name: None,
    })
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Interaction {
    player: Person,
    counterpart: Person,
    start: String,
    end: String,
    code_raw: u16,
}
fn interactions(b: &[u8], club: u32, roster: &Roster) -> Option<Vec<Interaction>> {
    version(b, 41)?;
    let mut result = Vec::new();
    // Require two independent club links and a known player, never infer unhappiness.
    for i in memchr::memchr_iter(2, b) {
        let Some(r) = b.get(i..i + 29) else { break };
        if r[17] != 0 || r[22] != 0 || word(r, 18)? != club || word(r, 23)? != club {
            continue;
        }
        let Some(player) = roster.get(&word(r, 9)?) else {
            continue;
        };
        let (Some(start), Some(end)) = (date(r, 1), date(r, 5)) else {
            continue;
        };
        if start > end {
            continue;
        }
        if result.len() >= 4096 {
            return None;
        }
        result.push(Interaction {
            player: player.clone(),
            counterpart: person(roster, word(r, 13)?),
            start,
            end,
            code_raw: short(r, 27)?,
        });
    }
    Some(result)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Report {
    pub schema: u8,
    #[serde(default)]
    parser_version: String,
    as_of: Option<String>,
    pub as_of_source: Option<String>,
    club_matches_28d: Option<usize>,
    pub(crate) training: Option<training::Plan>,
    #[serde(default)]
    training_error: Option<String>,
    recovery_table_read: bool,
    injury_history_table_read: bool,
    interaction_candidates: Option<Vec<Interaction>>,
    complaints_available: bool,
}

impl Report {
    pub fn classify_training(&self, players: &mut [Player]) {
        for p in players {
            if let Some(state) = &mut p.management
                && let Some(item) = &mut state.training_satisfaction_hint
            {
                item.classify(self.recovery_table_read && !state.medical.is_recovering());
            }
        }
    }
}

pub fn read(
    players: &mut [Player],
    club: Option<u32>,
    year: u16,
    day: u16,
    history: &fixtures::Report,
    mut table: impl FnMut(&str) -> Option<Vec<u8>>,
) -> Report {
    let roster = players
        .iter()
        .filter_map(|p| {
            let reference = p.person_reference?;
            Some((
                reference,
                Person {
                    reference,
                    uid: Some(p.uid),
                    name: Some(p.name.clone()),
                },
            ))
        })
        .collect();
    let as_of = iso(year, day);
    let calendar = club.ok_or("구단 식별 불가").and_then(|c| {
        let data = table("training_man").ok_or("팀 훈련 자료 없음 또는 읽기 실패")?;
        training::plan(&data, c, &roster)
    });
    let (training, training_error) = match calendar {
        Ok(plan) => (Some(plan), None),
        Err(reason) => (None, Some(reason.to_owned())),
    };
    let interaction_candidates =
        club.and_then(|c| interactions(&table("interaction_manager")?, c, &roster));
    let recovery_table_read = table("injury_manager")
        .and_then(|b| medical::recovery(players, &b, as_of.as_deref()?))
        .is_some();
    let injury_history_table_read = table("injury_histories_ls")
        .and_then(|ls| {
            medical::histories(
                players,
                &ls,
                &table("injury_histories_dt")?,
                as_of.as_deref(),
            )
        })
        .is_some();
    let club_matches_28d = club
        .filter(|c| *c == history.team_id)
        .and_then(|_| appearances(players, history, year, day));
    let report = Report {
        schema: SCHEMA,
        parser_version: env!("CARGO_PKG_VERSION").into(),
        as_of_source: None,
        as_of,
        club_matches_28d,
        training,
        training_error,
        recovery_table_read,
        injury_history_table_read,
        interaction_candidates,
        // A training reason candidate may outlive the complaint itself.
        complaints_available: false,
    };
    report.classify_training(players);
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn player_display_values_are_distinct_and_unknown_morale_is_unlabelled() {
        let mut r = [0; 160];
        r[111] = 19;
        r[116..118].copy_from_slice(&7896u16.to_le_bytes());
        r[120..122].copy_from_slice(&9152u16.to_le_bytes());
        let p = PlayerState::read(&r, 150);
        assert_eq!((p.sharpness_pct, p.condition_pct), (Some(79), Some(92)));
        assert_eq!(p.morale_label.as_deref(), Some("특출남"));
        assert_eq!(morale_label(17), None);
        assert_eq!(percent(10001), None);
        r[111] = 255;
        assert_eq!(PlayerState::read(&r, 150).morale_raw, None);
    }
    #[test]
    fn packed_dates_reject_invalid_days() {
        assert_eq!(
            date(&[0x6e, 0xfb, 0x44, 8], 0).as_deref(),
            Some("2116-12-31")
        );
        assert_eq!(iso(2100, 60).as_deref(), Some("2100-03-01"));
        assert_eq!(iso(2117, 366), None);
        assert_eq!(iso(2117, 0), None);
        assert_eq!(date(&[1, 0], 0), None);
    }
    #[test]
    fn interaction_needs_both_club_links_and_ordered_dates() {
        let roster = HashMap::from([(1, person(&HashMap::new(), 1))]);
        let mut b = b"\x02\x01tad.\x29\0\0".to_vec();
        b.extend([
            2, 1, 0, 0x44, 8, 2, 0, 0x44, 8, 1, 0, 0, 0, 9, 0, 0, 0, 0, 3, 0, 0, 0, 0, 3, 0, 0, 0,
            67, 0,
        ]);
        let entries = interactions(&b, 3, &roster).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].counterpart.uid.is_none());
        b[10] = 4;
        assert!(interactions(&b, 3, &roster).unwrap().is_empty());
        b[10] = 1;
        b[32] = 4;
        assert!(interactions(&b, 3, &roster).unwrap().is_empty());
    }
}
