//! FM20 20.4.4 has separate shot attempts, scoreboard events and goal
//! summaries. Their clocks differ by the travel time of the ball.
use crate::fixtures::{Appearance, Goal, Side};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Shot {
    pub(crate) side: u8,
    uid: u32,
    player: String,
    pub(crate) minute_zero_based: u8,
    second: u8,
    tick: u16,
    code: u16,
    goalmouth: Option<[f32; 2]>,
    goal_index: Option<usize>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct GoalPath {
    tick: u32,
    shot_index: Option<usize>,
    assist_uid: Option<u32>,
    assist: Option<String>,
    assist_code: Option<u8>,
    goal_code: Option<u16>,
    goalmouth: Option<[f32; 2]>,
    distance_hint: Option<u8>,
    flags: Vec<u8>,
    route_hint: Option<String>,
}

fn short(r: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([r[i], r[i + 1]])
}
fn tick(r: &[u8]) -> u32 {
    u32::from_le_bytes(r[4..8].try_into().unwrap())
}
fn point(r: &[u8]) -> Option<[f32; 2]> {
    let x = f32::from_le_bytes(r.get(..4)?.try_into().ok()?);
    let y = f32::from_le_bytes(r.get(4..8)?.try_into().ok()?);
    (x.abs() <= 60. && (0.0..=30.).contains(&y) && (x != 0. || y != 0.)).then_some([x, y])
}
// Priority inferred from comparisons with aggregate in-game reports.
// Preserve overlapping flags, even if no label can be assigned.
fn route(kind: u8, flags: &[u8]) -> Option<String> {
    if kind == 1 {
        return Some("own_goal".into());
    }
    if kind == 2 {
        return Some("penalty".into());
    }
    [
        (69, "corner"),
        (70, "free_kick"),
        (72, "cross"),
        (71, "short_pass"),
        (75, "error"),
        (76, "through_ball"),
    ]
    .into_iter()
    .find(|(n, _)| flags.contains(n))
    .map(|(_, s)| s.into())
}
type Histogram = BTreeMap<u16, u16>;
fn reconciles(counts: &Histogram, pairs: &[[u16; 2]]) -> bool {
    counts.len() == pairs.len() && pairs.iter().all(|[code, n]| counts.get(code) == Some(n))
}
fn attempts(b: &[u8], teams: &[Vec<Appearance>; 2], sides: &[Side; 2]) -> Option<Vec<Shot>> {
    let mut shots = Vec::new();
    for (side, team) in teams.iter().enumerate() {
        let mut counts = Histogram::new();
        for (i, p) in team.iter().enumerate() {
            let start = p.row_offset;
            let mut at = start + 127;
            let groups = *b.get(start + 126)?;
            if groups > p.shots {
                return None;
            }
            let mut remaining = p.shots;
            for _ in 0..groups {
                let head = b.get(at..at + 3)?;
                let code = short(head, 0);
                let n = head[2];
                if n == 0 {
                    return None;
                }
                remaining = remaining.checked_sub(n)?;
                *counts.entry(code).or_default() += u16::from(n);
                at += 3;
                for _ in 0..n {
                    let r = b.get(at..at + 12)?;
                    let time = short(r, 10);
                    if r[8] > 150 || r[9] >= 60 || time > 40000 {
                        return None;
                    }
                    shots.push(Shot {
                        side: side as u8,
                        uid: p.uid,
                        player: p.name.clone(),
                        minute_zero_based: r[8],
                        second: r[9],
                        tick: time,
                        code,
                        goalmouth: point(r),
                        goal_index: None,
                    });
                    at += 12;
                }
            }
            if remaining != 0
                || team
                    .get(i + 1)
                    .is_some_and(|next| next.row_offset != at + 2)
            {
                return None;
            }
        }
        if !reconciles(&counts, &sides[side].detail.as_ref()?.shot_codes) {
            return None;
        }
    }
    shots.sort_by_key(|s| s.tick);
    Some(shots)
}
const EVENT: usize = 48;
const SUMMARY: usize = 20;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Chance {
    side: u8,
    tick: u32,
    uid: u32,
}

pub struct Events {
    pub shots: Option<Vec<Shot>>,
    pub chances: Option<Vec<Chance>>,
}

// Event 47 also occurs when the chance does not lead to a shot. Reconcile
// independently with every player's total and both scoreboard totals.
fn chances(table: &[u8], teams: &[Vec<Appearance>; 2], sides: &[Side; 2]) -> Option<Vec<Chance>> {
    let mut result = Vec::new();
    let mut counts = [vec![0u8; teams[0].len()], vec![0u8; teams[1].len()]];
    for r in table.as_chunks::<EVENT>().0.iter().filter(|r| r[3] == 47) {
        let (side, index) = (usize::from(r[1]), usize::from(r[2]));
        let player = teams.get(side)?.get(index)?;
        if !player.played {
            return None;
        }
        counts[side][index] += 1;
        result.push(Chance {
            side: r[1],
            tick: tick(r),
            uid: player.uid,
        });
    }
    for (side, team) in teams.iter().enumerate() {
        if counts[side].iter().sum::<u8>() != sides[side].detail.as_ref()?.clear_cut_chances {
            return None;
        }
        for (p, &count) in team.iter().zip(&counts[side]) {
            if p.detail.as_ref()?.clear_cut_chances != count {
                return None;
            }
        }
    }
    result.sort_by_key(|e| e.tick);
    Some(result)
}

fn valid_event(r: &[u8], teams: &[Vec<Appearance>; 2]) -> bool {
    r[0] == 1
        && r[1] < 2
        && (usize::from(r[2]) < teams[usize::from(r[1])].len() || r[2] == 255)
        && (1..=80).contains(&r[3])
        && (1..=40000).contains(&tick(r))
        && (1..=150).contains(&r[8])
}
fn scores(table: &[u8]) -> impl Iterator<Item = &[u8; EVENT]> {
    table
        .as_chunks::<EVENT>()
        .0
        .iter()
        .filter(|r| (1..=3).contains(&r[3]))
}

// Scoring time is independent of whether a rebound can be linked to a
// unique attempt. Own goals are credited to the other team.
fn matches_goals(table: &[u8], teams: &[Vec<Appearance>; 2], goals: &[Goal]) -> bool {
    scores(table).count() == goals.len()
        && scores(table).zip(goals).all(|(v, g)| {
            teams[usize::from(v[1])]
                .get(usize::from(v[2]))
                .is_some_and(|p| g.scorer_uid == Some(p.uid))
                && g.kind + 1 == v[3]
                && g.side == (v[1] ^ u8::from(g.kind == 1))
                && [g.minute, g.added] == v[8..10]
        })
}

fn link(
    table: &[u8],
    summaries: &[u8],
    teams: &[Vec<Appearance>; 2],
    sides: &[Side; 2],
    goals: &[Goal],
    shots: &[Shot],
) -> Option<Vec<GoalPath>> {
    let mut paths = Vec::new();
    let mut assists = [BTreeMap::<u32, u8>::new(), BTreeMap::new()];
    let mut codes = [Histogram::new(), Histogram::new()];
    let mut used = std::collections::HashSet::new();
    for (g, v) in goals.iter().zip(scores(table)) {
        let side = usize::from(v[1]);
        let scorer = teams.get(side)?.get(usize::from(v[2]))?;
        let time = tick(v);
        let flags: Vec<_> = (0..96u8)
            .filter(|&j| v[14 + usize::from(j / 8)] & (1 << (j % 8)) != 0)
            .collect();
        let mut path = GoalPath {
            tick: time,
            shot_index: None,
            assist_uid: None,
            assist: None,
            assist_code: None,
            goal_code: None,
            goalmouth: None,
            distance_hint: None,
            route_hint: route(g.kind, &flags),
            flags,
        };
        if g.kind != 1 {
            let mut records = summaries.as_chunks::<SUMMARY>().0.iter().filter(|&r| {
                r[15] == 1 && r[13] == v[1] && r[12] == v[2] && u32::from(short(r, 18)) == time
            });
            let r = records.next()?;
            if records.next().is_some()
                || u16::from(r[16]) + 1 != u16::from(g.minute) + u16::from(g.added)
                || r[17] >= 60
            {
                return None;
            }
            let mut candidates = shots.iter().enumerate().filter(|(_, s)| {
                s.side == g.side
                    && s.uid == scorer.uid
                    && s.code == short(r, 8)
                    && time.checked_sub(u32::from(s.tick)).is_some_and(|d| d <= 10)
            });
            let (index, _) = candidates.next()?;
            if candidates.next().is_some() || !used.insert(index) {
                return None;
            }
            let code = short(r, 10);
            *codes[side].entry(code).or_default() += 1;
            path.shot_index = Some(index);
            path.goal_code = Some(code);
            path.goalmouth = point(r);
            path.distance_hint = (v[29] > 0 && v[29] <= 120).then_some(v[29]);
            let mut providers = table
                .as_chunks::<EVENT>()
                .0
                .iter()
                .filter(|&e| e[1] == g.side && matches!(e[3], 36 | 37) && tick(e) == time);
            if let Some(a) = providers.next() {
                if providers.next().is_some() || a[2] == v[2] {
                    return None;
                }
                let provider = teams[side].get(usize::from(a[2]))?;
                path.assist_uid = Some(provider.uid);
                path.assist = Some(provider.name.clone());
                path.assist_code = Some(a[3]);
                *assists[side].entry(provider.uid).or_default() += 1;
            }
        }
        paths.push(path);
    }
    for side in 0..2 {
        if !reconciles(&codes[side], &sides[side].detail.as_ref()?.goal_codes)
            || teams[side]
                .iter()
                .any(|p| assists[side].get(&p.uid).copied().unwrap_or(0) != p.assists)
        {
            return None;
        }
    }
    Some(paths)
}
fn scoreboard<'a>(
    b: &'a [u8],
    teams: &[Vec<Appearance>; 2],
    sides: &[Side; 2],
    goals: &[Goal],
) -> Option<(&'a [u8], &'a [u8])> {
    let start = teams
        .iter()
        .filter_map(|t| t.last())
        .map(|p| p.row_offset + 127)
        .max()?;
    let end = b.len().min(start + 20000);
    for hit in memchr::memchr_iter(1, b.get(start..end)?) {
        let i = start + hit;
        let count = usize::from(short(b, i - 2));
        if !(goals.len().max(1)..=128).contains(&count) {
            continue;
        }
        let tail = i + count * EVENT;
        let Some(table) = b.get(i..tail) else {
            continue;
        };
        if !table
            .as_chunks::<EVENT>()
            .0
            .iter()
            .all(|v| valid_event(v, teams))
        {
            continue;
        }
        let n = usize::from(*b.get(tail)?);
        let Some(summaries) = b.get(tail + 1..tail + 1 + n * SUMMARY) else {
            continue;
        };
        if matches_goals(table, teams, goals)
            && (!goals.is_empty() || chances(table, teams, sides).is_some())
        {
            return Some((table, summaries));
        }
    }
    None
}

pub fn read(
    b: &[u8],
    teams: &[Vec<Appearance>; 2],
    sides: &[Side; 2],
    goals: &mut [Goal],
) -> Events {
    let Some(mut shots) = attempts(b, teams, sides) else {
        return Events {
            shots: None,
            chances: None,
        };
    };
    let mut verified = chances(&[], teams, sides);
    if (!goals.is_empty() || verified.is_none())
        && let Some((table, summaries)) = scoreboard(b, teams, sides, goals)
    {
        verified = chances(table, teams, sides);
        for (goal, event) in goals.iter_mut().zip(scores(table)) {
            goal.event_tick = Some(tick(event));
        }
        if let Some(paths) = link(table, summaries, teams, sides, goals, &shots) {
            for (i, (goal, path)) in goals.iter_mut().zip(paths).enumerate() {
                if let Some(j) = path.shot_index {
                    shots[j].goal_index = Some(i)
                }
                goal.path = Some(path);
            }
        }
    }
    Events {
        shots: Some(shots),
        chances: verified,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn appearance(uid: u32, offset: usize, shots: u8, assists: u8) -> Appearance {
        let mut p: Appearance = serde_json::from_value(serde_json::json!({
            "uid":uid,"name":format!("p{uid}"),"started":true,"played":true,
            "goals":shots,"assists":assists,"shots":shots,"on_target":shots,
            "passes":0,"completed":0,"condition":null
        }))
        .unwrap();
        p.row_offset = offset;
        p
    }
    fn side(scored: bool) -> Side {
        let mut stats = [0u8; 84];
        let n = u8::from(scored);
        stats[9] = n;
        stats[18] = n;
        if scored {
            stats[20..29].copy_from_slice(&[1, 16, 4, 1, 1, 32, 4, 1, 1]);
        }
        let second = 21 + 3 * usize::from(n);
        Side {
            detail: crate::details::read(
                &stats,
                0,
                second,
                second + 1 + 3 * usize::from(n),
                &[],
                0,
            ),
            id: u32::from(n),
            club_uid: None,
            name: "team".into(),
            score: n,
            shots: n,
            on_target: Some(n),
            passes: 0,
            completed: 0,
        }
    }
    #[test]
    fn cross_check_shooter_scoring_tick_and_assist_before_linking() {
        let teams = [
            vec![appearance(77, 0, 1, 0), appearance(88, 144, 0, 1)],
            vec![appearance(99, 273, 0, 0)],
        ];
        let sides = [side(true), side(false)];
        let mut goals = [Goal {
            event_tick: None,
            minute: 1,
            added: 0,
            side: 0,
            scorer_uid: Some(77),
            scorer: Some("p77".into()),
            kind: 0,
            path: None,
        }];
        let mut b = vec![0; 402];
        b[126..130].copy_from_slice(&[1, 16, 4, 1]);
        b[130..134].copy_from_slice(&1.5f32.to_le_bytes());
        b[138..142].copy_from_slice(&[0, 5, 20, 0]);
        b.extend([2, 0]);
        let mut event = [0; EVENT];
        event[..9].copy_from_slice(&[1, 0, 0, 1, 23, 0, 0, 0, 1]);
        b.extend(event);
        event[2] = 1;
        event[3] = 36;
        b.extend(event);
        b.push(1);
        let mut summary = [0; SUMMARY];
        summary[8..].copy_from_slice(&[16, 4, 32, 4, 0, 0, 0, 1, 0, 5, 23, 0]);
        b.extend(summary);
        let mut missing = goals.clone();
        let shots = read(&b, &teams, &sides, &mut goals).shots.unwrap();
        assert_eq!(shots[0].goal_index, Some(0));
        let path = goals[0].path.as_ref().unwrap();
        assert_eq!(path.assist_uid, Some(88));
        assert_eq!(path.goal_code, Some(1056));
        for len in 0..b.len() {
            read(&b[..len], &teams, &sides, &mut missing);
            assert!(missing[0].path.is_none());
        }
        b[404 + EVENT + 4] += 1;
        assert_eq!(
            read(&b, &teams, &sides, &mut missing).shots.unwrap()[0].goal_index,
            None
        );
        assert!(missing[0].path.is_none());
        assert_eq!(missing[0].event_tick, Some(23));
        b[126] = 2;
        assert!(read(&b, &teams, &sides, &mut missing).shots.is_none());
    }
    #[test]
    fn goalless_clear_cut_chance_requires_team_and_player_agreement_without_a_shot() {
        let mut teams = [
            vec![appearance(77, 0, 0, 0)],
            vec![appearance(99, 129, 0, 0)],
        ];
        for team in &mut teams {
            team[0].detail = crate::details::PlayerStats::read(&[0; 85]);
        }
        let mut sides = [side(false), side(false)];
        let mut b = vec![0; 258];
        b.extend([1, 0]);
        let mut event = [0; EVENT];
        event[..9].copy_from_slice(&[1, 1, 0, 47, 228, 0, 0, 0, 1]);
        b.extend(event);
        b.push(0);
        sides[1].detail.as_mut().unwrap().clear_cut_chances = 1;
        assert!(read(&b, &teams, &sides, &mut []).chances.is_none());
        teams[1][0].detail.as_mut().unwrap().clear_cut_chances = 1;
        let result = read(&b, &teams, &sides, &mut []);
        assert!(result.shots.unwrap().is_empty());
        let events = result.chances.unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(
            (events[0].side, events[0].uid, events[0].tick),
            (1, 99, 228)
        );
        sides[1].detail.as_mut().unwrap().clear_cut_chances = 2;
        assert!(read(&b, &teams, &sides, &mut []).chances.is_none());
    }
    #[test]
    fn invalid_coordinates_are_not_zero_distance_shots() {
        assert_eq!(point(&[0; 8]), None);
        assert_eq!(point(&[0; 7]), None);
        assert_eq!(point(&[255; 8]), None);
        let p = [(-2.5f32).to_le_bytes(), 1.1f32.to_le_bytes()].concat();
        assert_eq!(point(&p), Some([-2.5, 1.1]));
    }
    #[test]
    fn overlapping_flags_use_one_label_and_unknowns_stay_unknown() {
        assert_eq!(route(0, &[69, 72]).as_deref(), Some("corner"));
        assert_eq!(route(0, &[75, 76]).as_deref(), Some("error"));
        assert_eq!(route(2, &[72]).as_deref(), Some("penalty"));
        assert_eq!(route(1, &[]).as_deref(), Some("own_goal"));
        assert!(route(0, &[77]).is_none());
    }
}
