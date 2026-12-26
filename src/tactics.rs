//! Serialized FM20 tactics. Only read the club's first manager block and
//! the requested side's match block. Later presets can be old copies.
use crate::fixtures::label;
use crate::formation;
use memchr::memmem;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const HEADER: &[u8] = b"\x22\x21\x00\xf8\x07";
const DUTIES: u64 = 0x04e0_0000;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Book {
    #[serde(default)]
    pub set_piece_takers: Option<Vec<crate::setpieces::Priority>>,
    pub team_id: u32,
    pub selected_index_hint: Option<u8>,
    pub slots: Vec<Tactic>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Tactic {
    #[serde(default)]
    pub set_pieces: Option<Vec<crate::setpieces::Routine>>,
    pub name: String,
    pub mentality_code: u32,
    pub mentality_hint: Option<String>,
    pub setting_14_code: u32,
    pub team_bits: Vec<u8>,
    pub team_hints: Vec<String>,
    pub positions: Vec<Position>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Position {
    pub position: String,
    pub role_code: String,
    pub role_hint: Option<String>,
    pub duty_code: u8,
    pub duty_hint: Option<String>,
    pub instruction_bits: Option<Vec<u8>>,
    pub instruction_hints: Vec<String>,
}

fn num(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}
fn wide(b: &[u8], i: usize) -> Option<u64> {
    Some(u64::from_le_bytes(b.get(i..i + 8)?.try_into().ok()?))
}
pub(crate) fn bits(b: &[u8]) -> Vec<u8> {
    (0..b.len() * 8)
        .filter(|&i| b[i / 8] & (1 << (i % 8)) != 0)
        .map(|i| i as u8)
        .collect()
}
fn role(mask: u64) -> Option<String> {
    Some(
        match mask {
            0x1000 => "SK",
            2 => "CD",
            0x1000000 => "BPD",
            0x40 => "WM",
            0x80 => "W",
            0x8000 => "DLP",
            0x200 => "AM",
            0x20 => "CM",
            0x400 => "DLF",
            0x800 => "AF",
            0x20000000000 => "SS",
            0x200000000000 => "RMD",
            _ => return None,
        }
        .into(),
    )
}
fn team_flag(i: u8) -> Option<String> {
    Some(
        match i {
            3 => "shorter_passing",
            5 => "pass_into_space",
            6 => "play_out_of_defence",
            7 => "hit_early_crosses",
            9 => "whipped_crosses",
            10 => "low_crosses",
            11 => "run_at_defence",
            54 => "higher_defensive_line",
            57 => "much_higher_engagement",
            58 => "higher_engagement",
            61 => "maximum_press",
            62 => "more_urgent_press",
            _ => return None,
        }
        .into(),
    )
}
fn personal_flag(i: u8) -> Option<String> {
    Some(
        match i {
            3 => "take_more_risks",
            4 => "take_fewer_risks",
            8 => "cross_from_byline",
            9 => "aim_near_post",
            10 => "aim_far_post",
            13 => "dribble_more",
            14 => "dribble_less",
            16 => "cut_inside",
            18 => "shoot_more",
            19 => "shoot_less",
            22 => "get_further_forward",
            24 => "roam",
            25 => "stay_wider",
            30 => "press_less",
            _ => return None,
        }
        .into(),
    )
}
pub fn slot(mask: u32) -> Option<String> {
    let base = formation::role(mask)?;
    let side = match mask & 0x300000 {
        0x100000 => "L",
        0x200000 => "R",
        _ => "",
    };
    let base = if base == "ST" && !side.is_empty() {
        "STC"
    } else {
        base
    };
    Some(format!("{base}{side}"))
}
fn position(d: &[u8]) -> Option<(Position, usize)> {
    if !d.starts_with(&[33, 0, 2]) {
        return None;
    }
    let position = slot(num(d, 3)?)?;
    let selected = wide(d, 7)?;
    let role_code = selected & !DUTIES;
    let duty_code = ((selected & DUTIES) >> 21) as u8;
    let duty = match duty_code {
        1 => Some("defend"),
        2 => Some("support"),
        4 => Some("attack"),
        32 => Some("cover"),
        _ => None,
    };
    let n = num(d, 17)? as usize;
    if !(1..=64).contains(&n) {
        return None;
    }
    let end = 21 + 24 * n;
    let mut flags = None;
    for r in d.get(21..end)?.chunks_exact(24) {
        if wide(r, 0)? == role_code {
            if flags.is_some() {
                return None;
            }
            flags = Some(bits(&r[11..19]));
        }
    }
    // Optional extra rows follow the list of role-specific instructions.
    let extra = num(d, end)? as usize;
    if extra > 32 {
        return None;
    }
    let next = end + 6 + extra * 12;
    d.get(..next)?;
    let instruction_hints = flags
        .iter()
        .flatten()
        .filter_map(|&i| personal_flag(i))
        .collect();
    Some((
        Position {
            position,
            role_code: format!("0x{role_code:x}"),
            role_hint: role(role_code),
            duty_code,
            duty_hint: duty.map(String::from),
            instruction_bits: flags,
            instruction_hints,
        },
        next,
    ))
}
fn parse(b: &[u8]) -> Option<Tactic> {
    if !b.starts_with(HEADER) || *b.get(5)? > 1 {
        return None;
    }
    let name = label(b, 6)?;
    let h = b.get(10 + name.len()..)?;
    let mentality_code = num(h, 18)?;
    let setting_14_code = num(h, 14)?;
    if h.get(22..25)? != [1, 2, 3] || !(1..=7).contains(&mentality_code) {
        return None;
    }
    let team_bits = bits(h.get(25..37)?);
    let team_hints = team_bits.iter().filter_map(|&i| team_flag(i)).collect();
    let style_len = num(h, 38)? as usize;
    if style_len > 256
        || !h
            .get(42 + style_len..46 + style_len)?
            .iter()
            .all(u8::is_ascii_uppercase)
    {
        return None;
    }
    let mut pos = 46 + style_len;
    let mut positions = Vec::with_capacity(11);
    let mut seen = HashSet::new();
    for _ in 0..11 {
        let (row, size) = position(h.get(pos..)?)?;
        if !seen.insert(row.position.clone()) {
            return None;
        }
        positions.push(row);
        pos += size;
    }
    if !seen.contains("GK") {
        return None;
    }
    Some(Tactic {
        set_pieces: crate::setpieces::routines(h.get(pos..)?, &positions),
        name: name.to_owned(),
        setting_14_code,
        mentality_code,
        mentality_hint: match mentality_code {
            5 => Some("positive".into()),
            6 => Some("attacking".into()),
            _ => None,
        },
        team_bits,
        team_hints,
        positions,
    })
}

pub fn match_preset(block: &[u8]) -> Option<Tactic> {
    let at = memmem::find(&block[..6800.min(block.len())], HEADER)?;
    parse(&block[at..block.len().min(at + 16384)])
}

pub fn manager(b: &[u8], team_id: u32, players: &[crate::savegame::Player]) -> Option<Book> {
    if !b.starts_with(b"\x02\x01tad.\x17\x00\x00") || num(b, 20)? != team_id {
        return None;
    }
    let part = &b[..b.len().min(65536)];
    let mut markers = memmem::find_iter(part, HEADER);
    let first = markers.next()?;
    if !(24..=8192).contains(&first) {
        return None;
    }
    let count = u16::from_le_bytes(part[first - 2..first].try_into().ok()?) as usize;
    if !(1..=3).contains(&count) {
        return None;
    }
    let index = num(part, first - 6)? as usize;
    let mut slots = vec![];
    let mut start = first;
    for i in 0..count {
        let next = markers.next().unwrap_or(part.len());
        if i + 1 < count
            && (next == part.len() || next - start > 16384 || part.get(next - 6..next)? != [0; 6])
        {
            return None;
        }
        slots.push(parse(&part[start..next])?);
        start = next;
    }
    Some(Book {
        set_piece_takers: crate::setpieces::takers(&part[..first - 6], players),
        team_id,
        selected_index_hint: (index < count).then_some(index as u8),
        slots,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn manager(b: &[u8], team: u32) -> Option<Book> {
        super::manager(b, team, &[])
    }
    fn fixture() -> Vec<u8> {
        let mut b = vec![0; 40];
        b[..9].copy_from_slice(b"\x02\x01tad.\x17\x00\x00");
        b[20] = 12;
        b[38] = 1;
        b.extend(HEADER);
        b.push(0);
        b.extend(1u32.to_le_bytes());
        b.push(b'x');
        let mut h = [0; 46];
        h[18] = 6;
        h[22..25].copy_from_slice(&[1, 2, 3]);
        h[32] = 4;
        h[42..].copy_from_slice(b"LLUN");
        b.extend(h);
        for mask in [
            1u32, 16, 0x100010, 0x200010, 256, 512, 0x100400, 0x200400, 8192, 0x104000, 0x204000,
        ] {
            let mut p = [0; 75];
            p[..3].copy_from_slice(&[33, 0, 2]);
            p[3..7].copy_from_slice(&mask.to_le_bytes());
            p[7..15].copy_from_slice(&0x400400u64.to_le_bytes());
            p[17] = 2;
            p[21] = 2;
            p[45..53].copy_from_slice(&0x400u64.to_le_bytes());
            p[58] = 8;
            b.extend(p);
        }
        b
    }
    #[test]
    fn only_selected_role_is_read() {
        let b = fixture();
        let book = manager(&b, 12).unwrap();
        assert_eq!(book.slots.len(), 1);
        let t = &book.slots[0];
        assert_eq!(t.team_bits, [58]);
        let p = &t.positions[10];
        assert_eq!(p.position, "STCR");
        assert_eq!(p.role_hint.as_deref(), Some("DLF"));
        assert_eq!(p.duty_hint.as_deref(), Some("support"));
        assert_eq!(p.instruction_hints, ["shoot_less"]);
    }
    #[test]
    fn extra_rows_do_not_shift_following_positions() {
        let mut b = fixture();
        b[45] = 1;
        let at = 40 + 11 + 46 + 21 + 48;
        b[at] = 1;
        b.splice(at + 4..at + 4, [0u8; 12]);
        assert!(manager(&b, 12).is_some());
    }
    #[test]
    fn refuses_other_teams_duplicates_truncation_and_missing_slots() {
        let mut b = fixture();
        assert!(manager(&b, 42).is_none());
        assert!(manager(&b[..b.len() - 50], 12).is_none());
        b[38] = 2;
        assert!(manager(&b, 12).is_none());
        b[38] = 1;
        b[40 + 11 + 46 + 75 + 3] = 1;
        assert!(manager(&b, 12).is_none());
        assert!(position(&[33, 0, 2]).is_none());
    }
}
