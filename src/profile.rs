//! FM20 20.4.4 player fields. Offsets are relative to a validated player
//! header or the first surname index, never an absolute database address.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const POSITIONS: [&str; 15] = [
    "GK", "SW", "DL", "DC", "DR", "DM", "ML", "MC", "MR", "AML", "AMC", "AMR", "ST", "WBL", "WBR",
];

// Keep offsets explicit. Unresolved bytes are deliberately not assigned names.
const ATTRIBUTES: &[(usize, &str)] = &[
    (53, "crossing"),
    (54, "dribbling"),
    (55, "finishing"),
    (56, "heading"),
    (57, "long_shots"),
    (58, "marking"),
    (59, "off_the_ball"),
    (60, "passing"),
    (61, "penalty_taking"),
    (62, "tackling"),
    (63, "vision"),
    (64, "handling"),
    (65, "aerial_reach"),
    (66, "command_of_area"),
    (67, "communication"),
    (68, "kicking"),
    (69, "throwing"),
    (70, "anticipation"),
    (71, "decisions"),
    (72, "one_on_ones"),
    (73, "positioning"),
    (74, "reflexes"),
    (75, "first_touch"),
    (76, "technique"),
    (77, "left_foot"),
    (78, "right_foot"),
    (79, "flair"),
    (80, "corners"),
    (81, "teamwork"),
    (82, "work_rate"),
    (83, "long_throws"),
    (84, "eccentricity"),
    (85, "rushing_out"),
    (86, "punching"),
    (87, "acceleration"),
    (88, "free_kick_taking"),
    (89, "strength"),
    (90, "stamina"),
    (91, "pace"),
    (92, "jumping_reach"),
    (93, "leadership"),
    (95, "balance"),
    (96, "bravery"),
    (97, "consistency"),
    (98, "aggression"),
    (99, "agility"),
    (100, "important_matches"),
    (101, "injury_proneness"),
    (103, "natural_fitness"),
    (104, "determination"),
    (105, "composure"),
    (106, "concentration"),
];

// Empirical labels only. Expose every set bit for later verification.
fn trait_hint(bit: u8) -> Option<&'static str> {
    Some(match bit {
        0 => "runs_with_ball_down_left",
        1 => "runs_with_ball_down_right",
        2 => "runs_with_ball_through_centre",
        5 => "gets_forward_whenever_possible",
        7 => "tries_killer_balls_often",
        8 => "shoots_from_distance",
        12 => "rounds_keeper",
        19 => "comes_deep_to_get_ball",
        20 => "plays_one_twos",
        24 => "looks_for_pass_rather_than_shot",
        25 => "rarely_plays_killer_balls",
        33 => "stays_back_at_all_times",
        34 => "avoids_weaker_foot",
        37 => "dives_into_tackles",
        40 => "hugs_line",
        43 => "tries_long_range_passes",
        51 => "runs_with_ball_often",
        55 => "starts_counter_with_long_throw",
        58 => "cuts_inside_from_right",
        _ => return None,
    })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Profile {
    pub positions: BTreeMap<String, u8>,
    pub attributes: BTreeMap<String, u8>,
    pub height_cm: Option<u16>,
    pub trait_bits: Vec<u8>,
    pub trait_hints: BTreeMap<String, String>,
}

impl Profile {
    pub fn read(record: &[u8], surname: usize) -> Option<Self> {
        let positions = POSITIONS
            .into_iter()
            .zip(record.get(38..53)?)
            .filter(|(_, v)| (1..=20).contains(*v))
            .map(|(key, &v)| (key.to_string(), v))
            .collect::<BTreeMap<_, _>>();
        let mut attributes = BTreeMap::new();
        for &(offset, key) in ATTRIBUTES {
            let raw = *record.get(offset)?;
            if (1..=100).contains(&raw) {
                attributes.insert(key.to_string(), ((raw + 2) / 5).max(1));
            }
        }
        if positions.len() != 15 || attributes.len() < 45 {
            return None;
        }
        let height = u16::from_le_bytes(record.get(130..132)?.try_into().ok()?);
        let mask = u64::from_le_bytes(
            record
                .get(surname.checked_sub(12)?..surname - 4)?
                .try_into()
                .ok()?,
        );
        let trait_bits: Vec<u8> = (0..64).filter(|bit| mask & (1u64 << bit) != 0).collect();
        let trait_hints = trait_bits
            .iter()
            .filter_map(|&bit| Some((bit.to_string(), trait_hint(bit)?.to_string())))
            .collect();
        Some(Self {
            positions,
            attributes,
            height_cm: (130..=230).contains(&height).then_some(height),
            trait_bits,
            trait_hints,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn profile_offsets_and_unresolved_traits() {
        let mut b = [0u8; 200];
        b[38..53].fill(1);
        b[50] = 20;
        b[53..107].fill(50);
        b[55] = 78;
        b[77] = 100;
        b[78] = 49;
        b[130] = 180;
        b[168..176].copy_from_slice(&((1u64 << 19) | (1u64 << 63)).to_le_bytes());
        let p = Profile::read(&b, 180).unwrap();
        assert_eq!(p.positions["ST"], 20);
        assert_eq!(p.attributes["finishing"], 16);
        assert_eq!(p.attributes["left_foot"], 20);
        assert_eq!(p.attributes["right_foot"], 10);
        assert_eq!(p.trait_bits, [19, 63]);
        assert_eq!(p.trait_hints.len(), 1);
        assert_eq!(p.trait_hints["19"], "comes_deep_to_get_ball");
        assert_eq!(p.attributes.len(), 52);
        assert_eq!(p.height_cm, Some(180));
        assert!(Profile::read(&b[..110], 180).is_none());
        assert!(Profile::read(&b, 3).is_none());
        b[53..107].fill(255);
        assert!(Profile::read(&b, 180).is_none());
    }
}
