//! FM20 20.4.4. Slot order is the order of the eleven positions in the preset.
//! Takers are stored once in the manager header and use one-based ordinals.
use crate::{savegame::Player, tactics::Position};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Routine {
    flank: String,
    kind: String,
    attacking: bool,
    number: u8,
    name: String,
    delivery_code: Option<u8>,
    delivery_hint: Option<String>,
    assignments: Vec<Assignment>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Assignment {
    position: String,
    code: u8,
    hint: Option<String>,
    parameters: [u8; 2],
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Priority {
    flank: String,
    kind: String,
    takers: Vec<Taker>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Taker {
    reference: u32,
    uid: Option<u32>,
    name: Option<String>,
}
const KINDS: [&str; 6] = [
    "corner",
    "direct_free_kick",
    "throw_in",
    "indirect_1",
    "indirect_2",
    "indirect_3",
];
const FLANKS: [&str; 2] = ["left", "right"];

fn take<'a>(data: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
    let (v, tail) = data.split_at_checked(n)?;
    *data = tail;
    Some(v)
}
fn count(data: &mut &[u8], limit: usize) -> Option<usize> {
    let n = u32::from_le_bytes(take(data, 4)?.try_into().ok()?) as usize;
    (n <= limit).then_some(n)
}
fn duty(kind: &str, code: u8) -> Option<String> {
    Some(
        match (kind, code) {
            ("corner" | "throw_in", 2) => "stay_back",
            ("corner", 3) => "stay_back_if_needed",
            ("corner" | "throw_in", 5) => "attack_near",
            ("corner" | "throw_in", 6) => "attack_far",
            ("corner", 7) => "attack_from_edge",
            ("corner", 9) => "lurk_far",
            ("corner", 10) => "lurk_edge",
            _ => return None,
        }
        .into(),
    )
}

pub fn routines(mut data: &[u8], positions: &[Position]) -> Option<Vec<Routine>> {
    if positions.len() != 11 || take(&mut data, 1)? != [1] {
        return None;
    }
    let refs = count(&mut data, 64)?;
    take(&mut data, refs * 8)?;
    for _ in 0..count(&mut data, 64)? {
        take(&mut data, 4)?;
        let n = count(&mut data, 128)?;
        take(&mut data, n * 6)?;
    }
    let mut out = Vec::new();
    for flank in FLANKS {
        for kinds in KINDS.chunks_exact(3) {
            // Three defence/attack templates precede each named routine list.
            take(&mut data, 3 * 81)?;
            for &kind in kinds {
                for attacking in [false, true] {
                    for number in 1..=count(&mut data, 8)? {
                        let delivery_code = if attacking {
                            Some(take(&mut data, 1)?[0])
                        } else {
                            None
                        };
                        let delivery_hint = match (kind, delivery_code) {
                            ("corner", Some(2)) => Some("near_post".into()),
                            ("corner", Some(3)) => Some("far_post".into()),
                            ("throw_in", Some(2)) => Some("long".into()),
                            _ => None,
                        };
                        let mut assignments = Vec::new();
                        for p in positions {
                            let row = take(&mut data, 3)?;
                            if row[0] > 64 {
                                return None;
                            }
                            assignments.push(Assignment {
                                position: p.position.clone(),
                                code: row[0],
                                hint: if attacking { duty(kind, row[0]) } else { None },
                                parameters: [row[1], row[2]],
                            });
                        }
                        take(&mut data, 3)?;
                        let len = count(&mut data, 180)?;
                        let name = std::str::from_utf8(take(&mut data, len)?).ok()?;
                        if name.chars().any(char::is_control) {
                            return None;
                        }
                        out.push(Routine {
                            flank: flank.into(),
                            kind: kind.into(),
                            attacking,
                            number: number as u8,
                            name: name.into(),
                            delivery_code,
                            delivery_hint,
                            assignments,
                        });
                    }
                }
            }
        }
    }
    (!out.is_empty()).then_some(out)
}
fn priorities(mut data: &[u8], players: &[Player]) -> Option<Vec<Priority>> {
    let mut out = Vec::new();
    for idx in [0, 1, 3, 4, 5, 2] {
        for flank in FLANKS {
            let mut takers = Vec::new();
            for _ in 0..count(&mut data, 32)? {
                let r = take(&mut data, 9)?;
                if r[0] != 1 || r[5..] != [0; 4] {
                    return None;
                }
                let reference = u32::from_le_bytes(r[1..5].try_into().ok()?);
                let mut found = players
                    .iter()
                    .filter(|p| p.person_reference == Some(reference));
                let p = found.next();
                if found.next().is_some() {
                    return None;
                }
                takers.push(Taker {
                    reference,
                    uid: p.map(|x| x.uid),
                    name: p.map(|x| x.name.clone()),
                });
            }
            out.push(Priority {
                flank: flank.into(),
                kind: KINDS[idx].into(),
                takers,
            });
        }
    }
    data.is_empty().then_some(out)
}
pub fn takers(header: &[u8], players: &[Player]) -> Option<Vec<Priority>> {
    memchr::memmem::rfind_iter(header, &[6, 2]).find_map(|i| priorities(&header[i + 2..], players))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn taker_lists_must_end_at_the_slot_header() {
        let mut raw = vec![6, 2, 1, 0, 0, 0, 1, 42, 0, 0, 0, 0, 0, 0, 0];
        raw.extend([0; 44]);
        let v = takers(&raw, &[]).unwrap();
        assert_eq!(v.len(), 12);
        assert_eq!(v[0].takers[0].reference, 42);
        assert!(v[0].takers[0].uid.is_none());
        assert!(takers(&raw[..raw.len() - 1], &[]).is_none());
        raw[2] = 99;
        assert!(takers(&raw, &[]).is_none());
    }
    #[test]
    fn three_byte_position_rows_and_variable_names() {
        let ps = (0..11)
            .map(|i| Position {
                position: i.to_string(),
                role_code: String::new(),
                role_hint: None,
                duty_code: 0,
                duty_hint: None,
                instruction_bits: None,
                instruction_hints: vec![],
            })
            .collect::<Vec<_>>();
        let mut b = vec![1, 0, 0, 0, 0, 0, 0, 0, 0];
        for k in 0..4 {
            b.extend([0; 243]);
            for i in 0..6 {
                if k == 0 && i == 1 {
                    b.extend([1, 0, 0, 0, 2]);
                    b.extend([5, 255, 255].repeat(11));
                    b.extend([0, 255, 7, 4, 0, 0, 0]);
                    b.extend("왼1".as_bytes());
                } else {
                    b.extend([0; 4]);
                }
            }
        }
        let v = routines(&b, &ps).unwrap();
        assert_eq!(v[0].name, "왼1");
        assert_eq!(v[0].assignments[10].hint.as_deref(), Some("attack_near"));
        assert!(routines(&b[..b.len() - 1], &ps).is_none());
    }
}
