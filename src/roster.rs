//! Track one already identified club across saves. The HTML remains an
//! immutable source of optional columns, never a whitelist for new signings.
use super::{Candidate, PLAYER_SCHEMA, Player, Snapshot, Squad, num, relation, short};
use crate::management::iso;
use anyhow::{Result, ensure};
use std::collections::{HashMap, HashSet};

struct Known {
    year: u16,
    day: Option<u16>,
    full_name: String,
    label: Option<String>,
}

pub(crate) struct Tracker {
    club: u32,
    known: HashMap<u32, Known>,
}

impl Tracker {
    pub(crate) fn new(previous: &Snapshot) -> Option<Self> {
        let club = previous.club_id?;
        let mut known = HashMap::new();
        for p in &previous.players {
            let info = p.identity.as_ref()?;
            known.insert(
                p.uid,
                Known {
                    year: p.birth_year,
                    day: p.birth_day,
                    full_name: info.full_name.clone(),
                    label: info.baseline.then(|| p.name.clone()),
                },
            );
        }
        (known.len() >= 5).then_some(Self { club, known })
    }

    pub(super) fn resolve(
        &self,
        candidates: Vec<Candidate<'_>>,
    ) -> Result<(Vec<Player>, Option<u32>, Vec<u32>)> {
        let mut seen = HashSet::new();
        let mut identified = HashSet::new();
        let mut matches = 0;
        let mut first = 0;
        // Youth team indices are career-specific. Only promote a team index
        // when several players there have this club as their sole contract.
        let mut votes = HashMap::new();
        for c in &candidates {
            let team = num(c.record, 34);
            if team != u32::MAX && team != self.club && c.links == [self.club] {
                *votes.entry(team).or_insert(0usize) += 1;
            }
        }
        let mut players = vec![];
        let mut departures = vec![];
        for c in candidates {
            let team = num(c.record, 34);
            let academy = votes.get(&team).is_some_and(|n| *n >= 4);
            let uid = num(c.record, 4);
            let old = self.known.get(&uid);
            if let Some(k) = old {
                ensure!(
                    identified.insert(uid)
                        && k.year == short(c.record, c.surname + 14)
                        && k.day
                            .is_none_or(|d| d == short(c.record, c.surname + 12) & 511)
                        && k.full_name == c.full,
                    "선수 신원 불일치 · 기존 명단 유지"
                );
            }
            if team != self.club && !academy && !c.links.contains(&self.club) {
                // A known ID now has an external contract or no team. Missing
                // identities and loans are deliberately not departures.
                if old.is_some()
                    && (c.links.contains(&team) || (team == u32::MAX && c.links.is_empty()))
                {
                    departures.push(uid);
                }
                continue;
            }
            ensure!(seen.insert(uid), "선수 ID 중복 · 기존 명단 유지");
            matches += usize::from(old.is_some());
            if team == self.club {
                first += 1
            }
            let role = if academy {
                "other_squad_candidate"
            } else {
                relation(self.club, team, &c.links)
            };
            let mut player = c.player(old.and_then(|v| v.label.as_deref()));
            if let Some(ref mut info) = player.identity {
                info.relation = role.to_owned();
            }
            players.push(player);
        }
        // Even players who have left the club should normally be present in
        // the database. Reject a truncated read that retained only a few IDs.
        ensure!(
            identified.len() * 4 >= self.known.len() * 3
                && first >= 4
                && matches >= 5
                && matches * 4 >= self.known.len().min(players.len()) * 3,
            "같은 경력의 선수단인지 확인할 수 없어 기존 명단 유지"
        );
        players.sort_by_key(|p| p.uid);
        Ok((players, Some(self.club), departures))
    }
}

pub(crate) fn member(p: &Player) -> bool {
    p.identity.as_ref().is_some_and(|info| {
        matches!(
            info.relation.as_str(),
            "first_team" | "other_squad_candidate" | "loan_out_candidate"
        )
    })
}

fn age(p: &Player, date: &str, year: u16) -> Option<u16> {
    let birth = iso(p.birth_year, p.birth_day?)?;
    year.checked_sub(p.birth_year)?
        .checked_sub(u16::from(date[5..] < birth[5..]))
}

fn positions(p: &Player) -> Option<String> {
    let list = &p.profile.as_ref()?.positions;
    let best = *list.values().max()?;
    let labels: Vec<_> = list
        .iter()
        .filter(|&(_, v)| *v >= best.min(15))
        .map(|(k, _)| k.as_str())
        .collect();
    (!labels.is_empty()).then(|| labels.join(", "))
}

/// A newer live export can contain changes that haven't yet been saved.
/// Such an export remains authoritative until a matching or later game date.
pub(crate) fn project(base: &Squad, save: &Snapshot) -> Option<Squad> {
    let date = iso(save.year, save.day_code)?;
    let club = save.club_id?;
    if save.player_schema != PLAYER_SCHEMA
        || !save.same_baseline(base)
        || base.date_hint.as_ref().is_some_and(|d| d > &date)
        || (base.file_modified_unix_ms > save.file_modified_unix_ms
            && base.date_hint.as_ref().is_none_or(|d| d >= &date))
    {
        return None;
    }
    let mut current = Squad {
        players: vec![],
        save_uids: vec![],
        source: base.source.clone(),
        date_hint: base.date_hint.clone(),
        file_modified_unix_ms: base.file_modified_unix_ms,
        imported_unix_ms: base.imported_unix_ms,
    };
    let mut members: Vec<_> = save.players.iter().filter(|p| member(p)).collect();
    // Keep first-team players ahead of reserves and loans in the default list.
    members.sort_by_key(|p| (p.team_id != club, std::cmp::Reverse(p.ca), p.uid));
    for p in members {
        let info = p.identity.as_ref()?;
        let mut row = if info.baseline {
            base.players
                .iter()
                .find(|row| row["이름"] == p.name)
                .cloned()
                .unwrap_or_default()
        } else {
            Default::default()
        };
        row.insert("이름".into(), p.name.clone());
        if let Some(value) = age(p, &date, save.year) {
            row.insert("나이".into(), value.to_string());
        }
        if let Some(value) = positions(p) {
            row.insert("포지션".into(), value);
        }
        current.players.push(row);
        current.save_uids.push(p.uid);
    }
    (!current.players.is_empty()).then_some(current)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn track_contracts_across_transfers_and_reject_partial_or_conflicting_ids() {
        let tracker = Tracker {
            club: 1,
            known: (1..=10)
                .map(|uid| {
                    (
                        uid,
                        Known {
                            year: 2000,
                            day: Some(10),
                            full_name: format!("Full {uid}"),
                            label: Some(format!("Label {uid}")),
                        },
                    )
                })
                .collect(),
        };
        let mut records = [[0u8; 420]; 14];
        for (i, record) in records.iter_mut().enumerate() {
            let uid = i as u32 + 1;
            let team: u32 = match uid {
                1..=5 => 1,
                6..=9 | 11 => 2,
                _ => 3,
            };
            record[4..8].copy_from_slice(&uid.to_le_bytes());
            record[34..38].copy_from_slice(&team.to_le_bytes());
            record[212..214].copy_from_slice(&10u16.to_le_bytes());
            record[214..216].copy_from_slice(&2000u16.to_le_bytes());
        }
        let candidates = || {
            records
                .iter()
                .map(|record| {
                    let uid = num(record, 4);
                    Candidate {
                        record,
                        surname: 200,
                        full: format!("Full {uid}"),
                        alias: None,
                        links: match uid {
                            10 => vec![3],
                            11 => vec![3, 2],
                            12 => vec![1, 3],
                            13 => vec![3, 1],
                            14 => vec![],
                            _ => vec![1],
                        },
                    }
                })
                .collect::<Vec<_>>()
        };
        let (players, club, departures) = tracker.resolve(candidates()).unwrap();
        assert_eq!(departures, [10]);
        assert_eq!(club, Some(1));
        assert_eq!(players[0].name, "Label 1");
        assert_eq!(
            players
                .iter()
                .filter(|p| member(p))
                .map(|p| p.uid)
                .collect::<Vec<_>>(),
            [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12]
        );
        assert_eq!(players.last().unwrap().uid, 13);
        let mut partial = candidates();
        partial.truncate(5);
        assert!(tracker.resolve(partial).is_err());
        let mut conflict = candidates();
        conflict[0].full = "Other player".into();
        assert!(tracker.resolve(conflict).is_err());
    }
}
