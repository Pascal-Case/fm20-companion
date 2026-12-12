//! Match positions are tactical slots. A substitution can change the occupant
//! without changing the team's formation. Never infer a shape from a preset name.
use crate::fixtures::label;
use memchr::{memchr_iter, memmem};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};

pub const SCHEMA: u8 = 1;
const TICKS_PER_MINUTE: u32 = 240;
// Approximate delay between a period break and the restart in these match records.
const RESTART: u32 = 56;

pub struct Slot {
    pub uid: u32,
    pub start: u32,
    pub end: u32,
    pub on: u8,
    pub off: u8,
}

#[derive(Default, Debug, Clone, Serialize, Deserialize)]
pub struct Timeline {
    pub opening: Option<Shape>,
    pub closing: Option<Shape>,
    pub changes: Vec<Change>,
    pub reconciled: bool,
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
fn order<'a>(b: &'a [u8], side: u8, players: &[Slot]) -> Option<(u32, &'a [u8])> {
    let tick = num(b, 1)?;
    if !(1..=40_000).contains(&tick) || *b.get(5)? != side || *b.get(6)? != 2 {
        return None;
    }
    let count = *b.get(7)? as usize;
    if !(1..=players.len()).contains(&count) {
        return None;
    }
    let rows = b.get(8..8 + 45 * count)?;
    let mut seen = 0u32;
    for r in rows.chunks_exact(45) {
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
    breaks: Vec<u32>,
    substitutions: BTreeMap<u32, u8>,
}
impl Clock {
    fn from_records(tail: &[u8], side: u8, players: &[Slot]) -> Self {
        let mut clock = Self::default();
        for i in memchr_iter(7, tail) {
            let Some((tick, rows)) = order(&tail[i..], side, players) else {
                continue;
            };
            // Changes during the interval can set some non-default player flags.
            // Identify an interval by the full set of eleven distinct positions.
            if rows.len() == 45 * 11
                && shape(rows.chunks_exact(45).filter_map(|row| num(row, 39))).is_some()
            {
                clock.breaks.push(tick);
            } else if rows.len() < 45 * 11 && rows.chunks_exact(45).all(|r| r[44] != 127) {
                let minute = players[rows[43] as usize].on;
                if (1..=150).contains(&minute)
                    && rows
                        .chunks_exact(45)
                        .all(|r| players[r[43] as usize].on == minute)
                {
                    clock.substitutions.insert(tick, minute);
                }
            }
        }
        clock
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
        // If the local clock disagrees with any independent substitution,
        // keep the sequence but withhold its inferred times.
        for (&time, &minute) in &self.substitutions {
            if self.estimate(time)?.0.abs_diff(minute) > 1 {
                return None;
            }
        }
        self.estimate(tick)
    }
}

#[derive(Default)]
struct Edit {
    patches: BTreeMap<usize, u32>,
    label: Option<String>,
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
        if let Some(edit) = updates.get_mut(&num(tail, p + 1)?)
            && let Some(s) = label(tail, p + 6)
        {
            edit.label = Some(s.to_owned())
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
    if updates.is_empty() {
        return out;
    }
    let clock = Clock::from_records(tail, side, players);
    let mut changes = Vec::new();
    for (tick, edit) in updates {
        for (idx, value) in edit.patches {
            slots[idx] = value
        }
        let Some(next) = shape(slots.iter().copied()) else {
            return out;
        };
        if next == previous {
            continue;
        }
        previous = next.clone();
        let time = clock.minute(tick);
        changes.push(Change {
            minute: time.map(|v| v.0),
            added: time.map_or(0, |v| v.1),
            tactic: edit.label,
            shape: next,
        })
    }
    // Unverified partial sequences must not be used to assign goals.
    out.reconciled = out.closing.as_ref() == Some(&previous)
        && !changes.is_empty()
        && changes.iter().all(|e| e.minute.is_some())
        && changes
            .windows(2)
            .all(|p| (p[0].minute, p[0].added) <= (p[1].minute, p[1].added));
    if out.closing.is_none() {
        // A sending-off can leave stale positions. Require a second signal
        // at the same instant and never assign goals to a partial sequence.
        changes.retain(|change| change.tactic.is_some());
        out.changes = changes;
    } else if out.closing.as_ref() == Some(&previous) {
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
            start: m,
            end: m,
            off: 0,
            on: 0,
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
