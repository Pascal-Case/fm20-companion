//! Match positions are tactical slots. A substitution can change the occupant
//! without changing the team's formation. Never infer a shape from a preset name.
use crate::fixtures::label;
use memchr::{memchr_iter, memmem};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

const TICKS_PER_MINUTE: u32 = 240;
// Four ticks per second. The second half shot clock restarts 58 ticks
// after the interval marker (including when the entire XI is replaced).
const RESTART: u32 = 58;

pub struct Slot {
    pub uid: u32,
    pub played: bool,
    pub start: u32,
    pub end: u32,
    pub on: u8,
    pub off: u8,
    pub sent_off: bool,
    pub entered: u32,
    pub left: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CutReason {
    Dismissal,
    Unreplaced,
    Unnamed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cut {
    pub tick: u32,
    pub reason: CutReason,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoOrders {
    pub interval_sub_tick: Option<u32>,
    pub same_slots: bool,
}

// Evidence about the save format, not a flag identifying who managed a game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayMode {
    Direct,
    Instant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamOrder {
    pub tick: u32,
    pub setting_14_code: u32,
    pub mentality_code: u32,
    pub team_bits: Vec<u8>,
    pub named: bool,
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
pub struct Timeline {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub play_mode_hint: Option<PlayMode>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub team_orders: Vec<TeamOrder>,
    pub opening: Option<Shape>,
    pub closing: Option<Shape>,
    pub changes: Vec<Change>,
    // A name in an order is evidence, not a verified change in instructions.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub preset_candidates: Vec<PresetCandidate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock: Option<MatchClock>,
    #[serde(default)]
    pub missing_period_records: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub no_orders: Option<NoOrders>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cut: Option<Cut>,
    pub reconciled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchClock {
    pub half_tick: u32,
    pub restart_tick: u32,
    pub end_tick: u32,
    #[serde(default)]
    pub half_time_subs: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresetCandidate {
    pub tick: u32,
    pub minute: Option<u8>,
    pub added: u8,
    pub tactic: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Shape {
    pub name: String,
    // Defence, wing backs / defensive midfield, midfield, attacking midfield, forwards.
    pub lines: [u8; 5],
    pub roles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Change {
    #[serde(default)]
    pub tick: u32,
    pub minute: Option<u8>,
    pub added: u8,
    pub tactic: Option<String>,
    pub shape: Shape,
}

pub fn role(mask: u32) -> Option<&'static str> {
    let pos = mask & !0x30_0000;
    if mask & 0x30_0000 == 0x30_0000
        || (pos != mask && !matches!(pos, 16 | 128 | 1024 | 8192 | 16384))
    {
        return None;
    }
    Some(match pos {
        1 => "GK",
        4 => "DR",
        8 => "DL",
        16 => "DC",
        32 => "WBR",
        64 => "WBL",
        128 => "DM",
        256 => "MR",
        512 => "ML",
        1024 => "MC",
        2048 => "AMR",
        4096 => "AML",
        8192 => "AMC",
        16384 => "ST",
        _ => return None,
    })
}

fn shape(masks: impl Iterator<Item = u32>) -> Option<Shape> {
    let mut unique = HashSet::new();
    let mut roles = Vec::new();
    let mut lines = [0u8; 5];
    for mask in masks {
        if !unique.insert(mask) {
            return None;
        }
        let role = role(mask)?;
        let line = match role {
            "GK" => continue,
            "DR" | "DL" | "DC" => 0,
            "WBR" | "WBL" | "DM" => 1,
            "MR" | "ML" | "MC" => 2,
            "AMR" | "AML" | "AMC" => 3,
            "ST" => 4,
            _ => return None,
        };
        lines[line] += 1;
        roles.push(role.to_owned());
    }
    if unique.len() != 11 || !unique.contains(&1) || lines[0] == 0 {
        return None;
    }
    roles.sort();
    let name = lines
        .iter()
        .filter(|&&n| n > 0)
        .map(u8::to_string)
        .collect::<Vec<_>>()
        .join("-");
    Some(Shape { name, lines, roles })
}

fn num(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

// A period marker and substitution orders use the same typed player rows.
// Verify references against this side's roster, not just the number of rows.
fn order<'a>(b: &'a [u8], side: u8, players: &[Slot]) -> Option<(u32, &'a [[u8; 45]])> {
    let tick = num(b, 1)?;
    if !(1..=40_000).contains(&tick) || *b.get(5)? != side || *b.get(6)? != 2 {
        return None;
    }
    let count = *b.get(7)? as usize;
    if !(1..=players.len()).contains(&count) {
        return None;
    }
    let rows = b.get(8..8 + 45 * count)?.as_chunks::<45>().0;
    let mut seen = 0u32;
    for r in rows {
        let index = r[43] as usize;
        let person = players.get(index)?;
        let bit = 1u32.checked_shl(index as u32)?;
        if seen & bit != 0
            || r[0] != 1
            || num(r, 1)?.checked_sub(1)? != person.uid
            || num(r, 5)? != 0
            || r[38] != 2
        {
            return None;
        }
        seen |= bit;
    }
    Some((tick, rows))
}

#[derive(Default)]
struct Clock {
    half_time_subs: u8,
    breaks: Vec<u32>,
    finishes: Vec<u32>,
    substitutions: BTreeMap<u32, u8>,
    entries: HashSet<(u32, u8)>,
}
// FM clears the position of each player taken off at the break. A zero can
// also appear after a dismissal, so verify both sides of the substitution.
fn half_time_substitutions(tick: u32, rows: &[[u8; 45]], players: &[Slot]) -> bool {
    if !(10_800..=15_600).contains(&tick) || rows.len() != 11 {
        return false;
    }
    let mut kept = HashSet::new();
    let mut outgoing = 0;
    for row in rows {
        let player = &players[row[43] as usize];
        if row[44] != 127 || !player.played || player.on >= 45 {
            return false;
        }
        match num(row, 39) {
            Some(0) if player.off == 45 => outgoing += 1,
            Some(mask) if player.off == 0 || player.off > 45 => {
                if role(mask).is_none() || !kept.insert(mask) {
                    return false;
                }
            }
            _ => return false,
        }
    }
    outgoing > 0
        && outgoing == players.iter().filter(|p| p.played && p.off == 45).count()
        && outgoing
            == players
                .iter()
                .skip(11)
                .filter(|p| p.played && p.on == 45)
                .count()
}

// Compare exact entry and exit ticks. A red card can leave both a stale
// position and a zero in the player's displayed substitution minute.
fn unmatched_exit(players: &[Slot]) -> Option<usize> {
    let mut balance = BTreeMap::<u32, i32>::new();
    for (i, p) in players.iter().enumerate().filter(|(_, p)| p.played) {
        if i >= 11 {
            if !(1..=40000).contains(&p.entered) || p.entered >= p.left {
                return None;
            }
            *balance.entry(p.entered).or_default() -= 1;
        }
        if p.left != u32::MAX {
            if !(1..=40000).contains(&p.left) || (!p.sent_off && !(1..=150).contains(&p.off)) {
                return None;
            }
            *balance.entry(p.left).or_default() += 1;
        }
    }
    balance.retain(|_, n| *n != 0);
    let (&tick, &1) = balance.first_key_value()? else {
        return None;
    };
    let mut out = players
        .iter()
        .enumerate()
        .filter(|(_, p)| p.played && p.left == tick);
    let (index, _) = out.next()?;
    (balance.len() == 1 && out.next().is_none()).then_some(index)
}

fn ten_players(rows: &[[u8; 45]], exit: usize, tick: u32, players: &[Slot]) -> bool {
    let mut slots = HashSet::new();
    players[exit].left < tick
        && rows.iter().all(|r| {
            let i = r[43] as usize;
            let p = &players[i];
            let mask = num(r, 39).unwrap_or_default();
            r[44] == 127
                && p.played
                && (i < 11 || p.entered <= tick)
                && if p.left <= tick {
                    mask == 0
                } else {
                    role(mask).is_some() && slots.insert(mask)
                }
        })
        && slots.len() == 10
        && slots.contains(&1)
        && rows.iter().any(|r| r[43] as usize == exit)
}

impl Clock {
    // Some final rosters contain the XI at the interval and later substitutes.
    // Accept omitted starters only if their first-half replacements are
    // independently confirmed by the command, both player ticks and the XI.
    fn finish_after_early_sub(
        &self,
        rows: &[[u8; 45]],
        players: &[Slot],
        interval: &[[u8; 45]],
    ) -> bool {
        let &[half] = self.breaks.as_slice() else {
            return false;
        };
        let has = |list: &[[u8; 45]], i: usize| list.iter().any(|r| r[43] as usize == i);
        if !(10_800..=15_600).contains(&half)
            || interval.len() != 11
            || rows.len() < 11
            || !rows
                .iter()
                .all(|r| num(r, 39) == Some(players[r[43] as usize].end))
            || !interval.iter().all(|r| has(rows, r[43] as usize))
        {
            return false;
        }
        players.iter().enumerate().all(|(i, p)| {
            !p.played
                || has(rows, i)
                || (i < 11
                    && !p.sent_off
                    && p.end == 0
                    && p.left < half
                    && self.substitutions.get(&p.left) == Some(&p.off)
                    && players
                        .iter()
                        .filter(|q| q.played && q.left == p.left)
                        .count()
                        == 1
                    && players
                        .iter()
                        .enumerate()
                        .skip(11)
                        .filter(|(j, q)| {
                            q.played
                                && q.entered == p.left
                                && q.on == p.off
                                && has(interval, *j)
                                && self.entries.contains(&(p.left, *j as u8))
                        })
                        .count()
                        == 1)
        })
    }

    fn from_records(tail: &[u8], side: u8, players: &[Slot], exit: Option<usize>) -> Self {
        let mut clock = Self::default();
        let mut interval: &[[u8; 45]] = &[];
        for i in memchr_iter(7, tail) {
            let Some((tick, rows)) = order(&tail[i..], side, players) else {
                continue;
            };
            if tick >= 21_600
                && (rows.len() == players.iter().filter(|p| p.played).count()
                    || (exit.is_none() && clock.finish_after_early_sub(rows, players, interval)))
                && exit.is_none_or(|i| ten_players(rows, i, tick, players))
                && rows
                    .iter()
                    .all(|r| r[44] == 127 && players[r[43] as usize].played)
            {
                clock.finishes.push(tick);
                continue;
            }
            if half_time_substitutions(tick, rows, players) {
                clock.half_time_subs = rows.iter().filter(|r| num(*r, 39) == Some(0)).count() as u8;
                clock.breaks.push(tick);
            } else if rows.len() == 11
                && (shape(rows.iter().filter_map(|row| num(row, 39))).is_some()
                    || exit.is_some_and(|i| ten_players(rows, i, tick, players)))
            {
                interval = rows;
                clock.breaks.push(tick);
            } else if rows.len() < 11 && rows.iter().all(|r| r[44] != 127) {
                let minute = players[rows[0][43] as usize].on;
                if (1..=150).contains(&minute)
                    && rows.iter().all(|r| players[r[43] as usize].on == minute)
                {
                    clock.substitutions.insert(tick, minute);
                    clock.entries.extend(rows.iter().map(|r| (tick, r[43])));
                }
            }
        }
        clock
    }

    fn regulation(&self) -> Option<MatchClock> {
        let (&[half_tick], &[end_tick]) = (self.breaks.as_slice(), self.finishes.as_slice()) else {
            return None;
        };
        let restart_tick = half_tick + RESTART;
        if !(10_800..=15_600).contains(&half_tick) {
            return None;
        }
        self.verify_substitutions()?;
        (10_800..=15_600)
            .contains(&end_tick.checked_sub(restart_tick)?)
            .then_some(MatchClock {
                half_tick,
                restart_tick,
                end_tick,
                half_time_subs: self.half_time_subs,
            })
    }

    fn estimate(&self, tick: u32) -> Option<(u8, u8)> {
        let first = *self.breaks.first()?;
        if !(10_800..=15_600).contains(&first) || self.breaks.len() > 2 {
            return None;
        }
        let (base, duration, origin) = if tick < first {
            (0, 45, 0)
        } else if let Some(&second) = self.breaks.get(1)
            && tick >= second
        {
            // Extra time has no independently confirmed interval clock here.
            return self.substitutions.get(&tick).map(|v| (*v, 0));
        } else {
            (45, 45, first + RESTART)
        };
        let minute = 1 + tick.saturating_sub(origin) / TICKS_PER_MINUTE;
        if minute > duration + 20 {
            return None;
        }
        Some((
            (base + minute.min(duration)) as u8,
            minute.saturating_sub(duration) as u8,
        ))
    }
    fn minute(&self, tick: u32) -> Option<(u8, u8)> {
        if let Some(&m) = self.substitutions.get(&tick) {
            return Some((m, 0));
        }
        self.verify_substitutions()?;
        self.estimate(tick)
    }

    // If the local clock disagrees with any independent substitution,
    // keep the sequence but withhold its inferred times.
    fn verify_substitutions(&self) -> Option<()> {
        for (&time, &minute) in &self.substitutions {
            if self.estimate(time)?.0.abs_diff(minute) > 1 {
                return None;
            }
        }
        Some(())
    }
}

#[derive(Default)]
struct Edit {
    patches: BTreeMap<usize, u32>,
    label: Option<String>,
    team: Option<TeamOrder>,
    ambiguous: bool,
}

// The settings block in a 0x0d command repeats the opening preset's
// settings and style. A 0x08 name, if present, is a separate command.
fn team_order(row: &[u8], side: u8) -> Option<TeamOrder> {
    if row.first() != Some(&13) || row.get(5..7)? != [side, 3] || row.get(15..18)? != [1, 2, 3] {
        return None;
    }
    let tick = num(row, 1)?;
    let mentality_code = num(row, 11)?;
    let len = num(row, 31)? as usize;
    if !(1..=40_000).contains(&tick)
        || !(1..=7).contains(&mentality_code)
        || len > 256
        || std::str::from_utf8(row.get(35..35 + len)?).is_err()
        || !row
            .get(35 + len..39 + len)?
            .iter()
            .all(u8::is_ascii_uppercase)
    {
        return None;
    }
    Some(TeamOrder {
        tick,
        setting_14_code: num(row, 7)?,
        mentality_code,
        team_bits: crate::tactics::bits(row.get(18..30)?),
        named: false,
    })
}

fn edits(tail: &[u8], side: u8) -> Option<BTreeMap<u32, Edit>> {
    let mut updates = BTreeMap::<u32, Edit>::new();
    for p in memmem::find_iter(tail, b"\x21\x00\x02") {
        let Some(i) = p.checked_sub(7) else { continue };
        if tail[i] != 1 || tail[i + 5] != side || tail[i + 6] >= 11 {
            continue;
        }
        let tick = num(tail, i + 1)?;
        if !(1..=40_000).contains(&tick) {
            continue;
        }
        let value = num(tail, p + 3)?;
        role(value)?;
        let slot = tail[i + 6] as usize;
        if updates
            .entry(tick)
            .or_default()
            .patches
            .insert(slot, value)
            .is_some()
            || updates.len() > 64
        {
            return None;
        }
    }
    for p in memchr_iter(8, tail) {
        if tail.get(p + 5) != Some(&side) {
            continue;
        }
        if let Some(tick @ 1..=40_000) = num(tail, p + 1)
            && let Some(s) = label(tail, p + 6)
        {
            let edit = updates.entry(tick).or_default();
            if edit.label.as_deref().is_some_and(|old| old != s) {
                edit.ambiguous = true;
                edit.label = None;
            } else if !edit.ambiguous {
                edit.label = Some(s.to_owned());
            }
            if updates.len() > 64 {
                return None;
            }
        }
    }
    for p in memchr_iter(13, tail) {
        if let Some(mut order) = team_order(&tail[p..], side) {
            let edit = updates.entry(order.tick).or_default();
            order.named = edit.label.is_some();
            if edit.team.as_ref().is_some_and(|old| old != &order) {
                return None;
            }
            edit.team = Some(order);
            if updates.len() > 64 {
                return None;
            }
        }
    }
    Some(updates)
}

pub fn timeline(b: &[u8], side: u8, players: &[Slot]) -> Timeline {
    let mut out = Timeline::default();
    if !(11..=32).contains(&players.len()) {
        return out;
    }
    let mut slots: Vec<_> = players[..11].iter().map(|p| p.start).collect();
    out.opening = shape(slots.iter().copied());
    out.closing = shape(
        players
            .iter()
            .filter(|p| p.off == 0 && p.end != 0)
            .map(|p| p.end),
    );
    let Some(mut previous) = out.opening.clone() else {
        return out;
    };
    let tail = &b[b.len().saturating_sub(64 * 1024).max(b.len() / 2)..];
    let Some(updates) = edits(tail, side) else {
        return out;
    };
    let exit = unmatched_exit(players);
    let clock = Clock::from_records(tail, side, players, exit);
    out.missing_period_records = clock.breaks.is_empty() && clock.finishes.is_empty();
    // A paired roster survives even when extra time or a substitution
    // prevents a reliable 90-minute clock. A lone marker is insufficient.
    if clock.breaks.iter().any(|t| (10_800..=15_600).contains(t)) && !clock.finishes.is_empty() {
        out.play_mode_hint = Some(PlayMode::Direct);
    }
    // This compact trailer lacks the order stream. It is not evidence that
    // the opening preset remained active, even if all eleven slots match.
    if out.missing_period_records
        && updates.is_empty()
        && clock.substitutions.is_empty()
        && tail.ends_with(&[0, 0, 0, 0, 0, 0, 0, 33, 0])
        && !memchr_iter(7, tail).any(|i| order(&tail[i..], side, players).is_some())
    {
        out.play_mode_hint = Some(PlayMode::Instant);
        let interval_sub_tick = players
            .iter()
            .filter(|p| p.played && p.off == 45 && (10800..=15600).contains(&p.left))
            .map(|p| p.left)
            .find(|&t| {
                players
                    .iter()
                    .skip(11)
                    .any(|p| p.played && p.on == 45 && p.entered == t)
            });
        let final_slots = players
            .iter()
            .filter(|p| p.played && p.left == u32::MAX)
            .map(|p| p.end)
            .collect::<Vec<_>>();
        out.no_orders = Some(NoOrders {
            interval_sub_tick,
            same_slots: out.closing.is_some()
                && final_slots.len() == 11
                && slots.iter().all(|p| final_slots.contains(p)),
        });
        return out;
    }
    let mut cut = exit.map(|i| Cut {
        tick: players[i].left,
        reason: if players[i].sent_off {
            CutReason::Dismissal
        } else {
            CutReason::Unreplaced
        },
    });
    let mut changes = Vec::new();
    let mut candidates = Vec::new();
    let mut ambiguous = false;
    for (tick, edit) in updates {
        // Retain the other labels for inspection, but do not time conflicting orders.
        ambiguous |= edit.ambiguous;
        if let Some(order) = edit.team {
            out.team_orders.push(order);
        }
        for (idx, value) in edit.patches {
            slots[idx] = value
        }
        let Some(next) = shape(slots.iter().copied()) else {
            return out;
        };
        if next == previous {
            if let Some(tactic) = edit.label {
                let time = clock.minute(tick);
                candidates.push(PresetCandidate {
                    tick,
                    minute: time.map(|v| v.0),
                    added: time.map_or(0, |v| v.1),
                    tactic,
                });
            }
            continue;
        }
        previous = next.clone();
        if edit.label.is_none() && cut.as_ref().is_none_or(|c| tick < c.tick) {
            cut = Some(Cut {
                tick,
                reason: CutReason::Unnamed,
            });
        }
        let time = clock.minute(tick);
        changes.push(Change {
            tick,
            minute: time.map(|v| v.0),
            added: time.map_or(0, |v| v.1),
            tactic: edit.label,
            shape: next,
        })
    }
    // Shape reconciliation and the named portion of the timeline are separate.
    out.reconciled = out.closing.as_ref() == Some(&previous)
        && !changes.is_empty()
        && changes.iter().all(|e| e.minute.is_some())
        && changes
            .windows(2)
            .all(|p| (p[0].minute, p[0].added) <= (p[1].minute, p[1].added));
    let complete = out.closing.as_ref() == Some(&previous);
    let exit_verified = exit.is_some_and(|i| {
        let p = &players[i];
        clock
            .estimate(p.left)
            .is_some_and(|(m, _)| p.sent_off || m.abs_diff(p.off) <= 1)
    });
    if !ambiguous
        && (exit_verified || (exit.is_none() && complete && (changes.is_empty() || out.reconciled)))
        && let Some(verified) = clock.regulation()
        && cut
            .as_ref()
            .is_none_or(|c| c.tick < verified.end_tick && clock.estimate(c.tick).is_some())
    {
        out.cut = cut;
        out.clock = Some(verified);
    }
    if complete || out.clock.is_some() {
        out.preset_candidates = candidates;
    }
    if out.closing.is_none() {
        changes.retain(|change| change.tactic.is_some());
        out.changes = changes;
    } else if complete || out.clock.is_some() {
        out.changes = changes;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn roster() -> Vec<Slot> {
        [
            1, 4, 0x20_0010, 0x10_0010, 8, 256, 0x20_0400, 0x10_0400, 512, 0x20_4000, 0x10_4000,
        ]
        .into_iter()
        .enumerate()
        .map(|(i, m)| Slot {
            uid: 100 + i as u32,
            played: true,
            start: m,
            end: m,
            off: 0,
            on: 0,
            sent_off: false,
            entered: u32::MAX,
            left: u32::MAX,
        })
        .collect()
    }
    fn patch(raw: &mut Vec<u8>, tick: u32, slot: u8, value: u32) {
        raw.push(1);
        raw.extend(tick.to_le_bytes());
        raw.extend([1, slot, 33, 0, 2]);
        raw.extend(value.to_le_bytes())
    }
    fn half(players: &[Slot]) -> Vec<u8> {
        let mut raw = vec![0; 1200];
        raw.push(7);
        raw.extend(11300u32.to_le_bytes());
        raw.extend([1, 2, 11]);
        for (index, p) in players.iter().enumerate() {
            let mut row = [0; 45];
            row[0] = 1;
            row[1..5].copy_from_slice(&(p.uid + 1).to_le_bytes());
            row[38] = 2;
            row[39..43].copy_from_slice(&p.start.to_le_bytes());
            row[43] = index as u8;
            row[44] = if index == 1 { 12 } else { 127 };
            raw.extend(row);
        }
        raw
    }
    fn half_time_rosters(count: usize) -> (Vec<Slot>, Vec<u8>) {
        let mut p = roster();
        for player in p.iter_mut().take(count) {
            player.off = 45;
            player.end = 0;
        }
        p.extend(roster().into_iter().take(count).map(|player| Slot {
            uid: player.uid + 100,
            on: 45,
            start: 0,
            ..player
        }));
        let mut b = vec![0; 4200];
        for (tick, n) in [(11304u32, 11), (22909, p.len() as u8)] {
            b.push(7);
            b.extend(tick.to_le_bytes());
            b.extend([1, 2, n]);
            for (i, player) in p.iter().take(n as usize).enumerate() {
                let mut r = [0; 45];
                r[0] = 1;
                r[1..5].copy_from_slice(&(player.uid + 1).to_le_bytes());
                r[38] = 2;
                r[39..43].copy_from_slice(&player.end.to_le_bytes());
                r[43] = i as u8;
                r[44] = 127;
                b.extend(r);
            }
        }
        (p, b)
    }
    #[test]
    fn dismissals_and_unreplaced_exits_require_matching_roster_and_time() {
        for (tick, red) in [(10156, true), (17661, false)] {
            let (mut p, mut b) = half_time_rosters(0);
            p[1].left = tick;
            p[1].sent_off = red;
            if !red {
                p[1].off = 72;
                p[1].end = 0;
            }
            let interval = 4208 + 45 + 39;
            let finish = interval + 11 * 45 + 8;
            if red {
                b[interval..interval + 4].fill(0);
            }
            b[finish..finish + 4].fill(0);
            let t = timeline(&b, 1, &p);
            assert!(t.clock.is_some());
            let cut = t.cut.unwrap();
            assert_eq!(cut.tick, tick);
            assert_eq!(matches!(cut.reason, CutReason::Dismissal), red);
            b[finish] = 4;
            assert!(timeline(&b, 1, &p).clock.is_none());
            b[finish] = 0;
            p[1].sent_off = false;
            p[1].off = 0;
            assert!(timeline(&b, 1, &p).clock.is_none());
        }
    }
    #[test]
    fn unnamed_shape_cuts_only_a_reconciled_timeline() {
        let (mut p, mut b) = half_time_rosters(0);
        patch(&mut b, 16978, 5, 2048);
        assert!(timeline(&b, 1, &p).clock.is_none());
        p[5].end = 2048;
        let t = timeline(&b, 1, &p);
        assert!(t.reconciled && t.clock.is_some());
        assert!(matches!(
            t.cut,
            Some(Cut {
                tick: 16978,
                reason: CutReason::Unnamed
            })
        ));
    }
    #[test]
    fn missing_starter_requires_a_verified_early_substitution_and_matching_final_slots() {
        let (mut p, mut b) = half_time_rosters(0);
        let mask = p[8].end;
        p[8].off = 2;
        p[8].left = 298;
        p[8].end = 0;
        p.push(Slot {
            uid: 120,
            played: true,
            start: 0,
            end: mask,
            on: 2,
            off: 0,
            entered: 298,
            left: u32::MAX,
            sent_off: false,
        });
        let first = 4208 + 8 * 45;
        let last = first + 11 * 45 + 8;
        for i in [first, last] {
            b[i + 1..i + 5].copy_from_slice(&121u32.to_le_bytes());
            b[i + 43] = 11;
        }
        assert!(timeline(&b, 1, &p).clock.is_none());
        let mut sub = b[first..first + 45].to_vec();
        sub[44] = 9;
        b[4000..4008].copy_from_slice(&[7, 42, 1, 0, 0, 1, 2, 1]);
        b[4008..4053].copy_from_slice(&sub);
        let t = timeline(&b, 1, &p);
        assert_eq!(t.play_mode_hint, Some(PlayMode::Direct));
        assert_eq!(t.clock.unwrap().end_tick, 22909);
        p[8].left += 1;
        assert!(timeline(&b, 1, &p).clock.is_none());
        p[8].left -= 1;
        b[last + 39] ^= 1;
        assert!(timeline(&b, 1, &p).clock.is_none());
    }
    #[test]
    fn play_mode_needs_a_pair_of_rosters_or_the_verified_compact_format() {
        let (p, b) = half_time_rosters(0);
        let t = timeline(&b, 1, &p);
        assert_eq!(t.play_mode_hint, Some(PlayMode::Direct));
        assert!(t.preset_candidates.is_empty() && t.changes.is_empty());
        assert_eq!(timeline(&half(&p), 1, &p).play_mode_hint, None);
        assert_eq!(timeline(&[], 1, &p).play_mode_hint, None);
        let mut extra = b;
        let end = extra.len() - 11 * 45 - 7;
        extra[end..end + 4].copy_from_slice(&30_000u32.to_le_bytes());
        let t = timeline(&extra, 1, &p);
        assert_eq!(t.play_mode_hint, Some(PlayMode::Direct));
        assert!(t.clock.is_none());
    }
    fn team_command(tick: u32, mentality: u8) -> Vec<u8> {
        let mut b = vec![13];
        b.extend(tick.to_le_bytes());
        b.extend([1, 3, 2, 0, 0, 0, mentality, 0, 0, 0, 1, 2, 3]);
        b.extend([32, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128]);
        b.extend([255, 0, 0, 0, 0]);
        b.extend(b"LLUN");
        b
    }
    #[test]
    fn team_settings_use_all_twelve_bytes_and_match_labels_only_at_the_same_tick() {
        let (p, mut b) = half_time_rosters(0);
        b.extend(team_command(7000, 7));
        b.extend(team_command(3300, 6));
        b.push(8);
        b.extend(3300u32.to_le_bytes());
        b.extend([1, 4, 0, 0, 0]);
        b.extend(b"Wide");
        let mut other = team_command(4300, 5);
        other[5] = 0;
        b.extend(other);
        let t = timeline(&b, 1, &p);
        assert_eq!(t.team_orders.len(), 2);
        assert_eq!(t.team_orders[0].tick, 3300);
        assert!(t.team_orders[0].named);
        assert_eq!(t.team_orders[1].team_bits, [5, 95]);
        assert_eq!(t.team_orders[1].mentality_code, 7);
        assert!(!t.team_orders[1].named);
        assert_eq!(t.preset_candidates.len(), 1);
        b.extend(team_command(7000, 4));
        assert!(timeline(&b, 1, &p).clock.is_none());
    }
    #[test]
    fn malformed_commands_are_ignored_and_valid_ones_rule_out_instant() {
        let cmd = team_command(9000, 6);
        for end in 0..cmd.len() {
            assert!(team_order(&cmd[..end], 1).is_none());
        }
        for i in [0, 5, 6, 11, 15, 32, 37] {
            let mut bad = cmd.clone();
            bad[i] = 255;
            assert!(team_order(&bad, 1).is_none());
        }
        let mut b = vec![0; 512];
        b.extend(cmd);
        b.extend([0, 0, 0, 0, 0, 0, 0, 33, 0]);
        let t = timeline(&b, 1, &roster());
        assert!(t.play_mode_hint.is_none() && t.no_orders.is_none());
    }
    #[test]
    fn compact_trailer_is_not_a_clock_and_does_not_override_orders() {
        let (mut p, _) = half_time_rosters(1);
        p[0].left = 11300;
        p[11].entered = 11300;
        let mut b = vec![0; 512];
        assert!(timeline(&b, 1, &p).no_orders.is_none());
        b.extend([33, 0]);
        let t = timeline(&b, 1, &p);
        assert!(t.clock.is_none());
        assert_eq!(t.play_mode_hint, Some(PlayMode::Instant));
        let info = t.no_orders.unwrap();
        assert!(info.same_slots);
        assert_eq!(info.interval_sub_tick, Some(11300));
        p[11].entered += 1;
        p[11].end = 2048;
        let info = timeline(&b, 1, &p).no_orders.unwrap();
        assert!(!info.same_slots);
        assert_eq!(info.interval_sub_tick, None);
        patch(&mut b, 5500, 5, 2048);
        b.extend([0, 0, 0, 0, 0, 0, 0, 33, 0]);
        assert!(timeline(&b, 1, &p).no_orders.is_none());
    }
    #[test]
    fn partial_half_time_changes_require_matching_off_and_on_times_and_unique_positions() {
        for count in 1..11 {
            let (mut p, mut b) = half_time_rosters(count);
            let t = timeline(&b, 1, &p);
            assert_eq!(t.clock.unwrap().half_time_subs, count as u8);
            assert!(!t.missing_period_records);
            assert!(timeline(&[], 1, &p).missing_period_records);
            p[11].on = 46;
            assert!(timeline(&b, 1, &p).clock.is_none());
            p[11].on = 45;
            p[0].off = 44;
            assert!(timeline(&b, 1, &p).clock.is_none());
            p[0].off = 45;
            let last = 4208 + 10 * 45 + 39;
            b[last..last + 4].copy_from_slice(&p[9].end.to_le_bytes());
            assert!(timeline(&b, 1, &p).clock.is_none());
        }
    }
    #[test]
    fn whole_xi_at_half_time_restores_both_halves_only_with_matching_rosters() {
        let (mut p, mut b) = half_time_rosters(11);
        assert!(timeline(&b, 1, &p).clock.is_some());
        for tick in [2264u32, 6125, 14047, 15161, 17150, 20013] {
            b.push(8);
            b.extend(tick.to_le_bytes());
            b.extend([1, 4, 0, 0, 0]);
            b.extend(b"Wide");
        }
        let t = timeline(&b, 1, &p);
        let clock = t.clock.unwrap();
        assert_eq!(
            (clock.half_tick, clock.restart_tick, clock.end_tick),
            (11304, 11362, 22909)
        );
        assert_eq!(
            t.preset_candidates
                .iter()
                .map(|x| x.minute.unwrap())
                .collect::<Vec<_>>(),
            [10, 26, 57, 61, 70, 82]
        );
        assert!(t.changes.is_empty());
        p[19].on = 46;
        assert!(timeline(&b, 1, &p).clock.is_none());
        p[19].on = 45;
        p[1].off = 44;
        assert!(timeline(&b, 1, &p).clock.is_none());
        p[1].off = 45;
        b[4208 + 39] = 1;
        assert!(timeline(&b, 1, &p).clock.is_none());
        b[4208 + 39] = 0;
        b[4208 + 45 + 43] = 0;
        assert!(timeline(&b, 1, &p).clock.is_none());
    }
    #[test]
    fn unpaired_preset_names_stay_out_of_shape_intervals() {
        let p = roster();
        let mut b = half(&p);
        let name = |b: &mut Vec<u8>, tick: u32, text: &str| {
            b.push(8);
            b.extend(tick.to_le_bytes());
            b.push(1);
            b.extend((text.len() as u32).to_le_bytes());
            b.extend(text.as_bytes());
        };
        name(&mut b, 0, "Opening");
        name(&mut b, 7200, "Direct");
        name(&mut b, 7200, "Direct");
        patch(&mut b, 12000, 2, p[3].start);
        patch(&mut b, 12000, 3, p[2].start);
        name(&mut b, 12000, "Same shape");
        name(&mut b, 14000, "Ambiguous");
        name(&mut b, 14000, "Other");
        name(&mut b, 15000, "Truncated");
        b.pop();
        let t = timeline(&b, 1, &p);
        assert!(!t.reconciled && t.changes.is_empty());
        assert_eq!(t.preset_candidates.len(), 2);
        // Tick 7200 starts the displayed 31st minute.
        assert_eq!(t.preset_candidates[0].minute, Some(31));
        assert_eq!(t.preset_candidates[0].tick, 7200);
        assert_eq!(t.preset_candidates[1].tactic, "Same shape");
        assert!(timeline(&b, 0, &p).preset_candidates.is_empty());
        b[1209] ^= 1;
        assert_eq!(timeline(&b, 1, &p).preset_candidates[0].minute, None);
    }
    #[test]
    fn time_and_side_must_match_and_player_swap_is_not_a_new_shape() {
        let mut p = roster();
        let mut b = half(&p);
        patch(&mut b, 12000, 2, p[3].start);
        patch(&mut b, 12000, 3, p[2].start);
        patch(&mut b, 14000, 5, 2048);
        patch(&mut b, 14000, 8, 4096);
        b.push(8);
        b.extend(14000u32.to_le_bytes());
        b.push(1);
        b.extend(4u32.to_le_bytes());
        b.extend(b"Wide");
        p[5].end = 2048;
        p[8].end = 4096;
        let r = timeline(&b, 1, &p);
        assert!(r.reconciled);
        assert_eq!(r.opening.unwrap().name, "4-4-2");
        assert_eq!(r.changes.len(), 1);
        assert_eq!(r.changes[0].shape.name, "4-2-2-2");
        assert_eq!(r.changes[0].minute, Some(57));
        assert_eq!(r.changes[0].tactic.as_deref(), Some("Wide"));
        assert!(timeline(&b, 0, &p).changes.is_empty());
        p[7].end = 0;
        patch(&mut b, 15000, 5, 256);
        let partial = timeline(&b, 1, &p);
        assert!(!partial.reconciled && partial.closing.is_none());
        assert_eq!(partial.changes.len(), 1);
        b[1209] ^= 1;
        assert_eq!(timeline(&b, 1, &p).changes[0].minute, None);
    }
    #[test]
    fn contradictory_shapes_and_partial_records_do_not_create_intervals() {
        let p = roster();
        let mut b = half(&p);
        patch(&mut b, 5500, 5, 2048);
        assert!(timeline(&b, 1, &p).changes.is_empty());
        patch(&mut b, 5600, 6, 1);
        assert!(timeline(&b, 1, &p).changes.is_empty());
        for end in (0..b.len()).step_by(13) {
            assert!(!timeline(&b[..end], 1, &p).reconciled)
        }
        assert!(shape([1u32; 11].into_iter()).is_none());
        assert!(role(0x30_0400).is_none());
    }
    #[test]
    fn stoppage_and_extra_time_do_not_wrap_around() {
        let mut c = Clock {
            breaks: vec![11400, 23300],
            ..Default::default()
        };
        assert_eq!(c.minute(11000), Some((45, 1)));
        assert_eq!(c.minute(23200), Some((90, 4)));
        assert_eq!(c.minute(24000), None);
        c.substitutions.insert(24000, 94);
        assert_eq!(c.minute(24000), Some((94, 0)));
    }
}
