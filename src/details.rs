//! FM20 20.4.4. The team's fixed statistics block follows two variable
//! shot histograms. A corrupt extension must not discard the old scorecard.
use crate::fixtures::Appearance;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PlayerStats {
    pub penalties: u8,
    pub penalties_scored: u8,
    pub blocked_shots: u8,
    pub clear_cut_chances: u8,
    pub half_chances: u8,
    pub woodwork: u8,
    pub fouls: u8,
    pub fouls_won: u8,
    pub offsides: u8,
    pub yellow_cards: u8,
    pub red_cards: u8,
    pub key_passes: u8,
    pub crosses: u8,
    pub crosses_completed: u8,
    pub tackles: u8,
    pub tackles_won: u8,
    pub headers: u8,
    pub headers_won: u8,
    pub interceptions: u8,
}
impl PlayerStats {
    pub fn read(row: &[u8]) -> Option<Self> {
        let p = row.get(..85)?;
        Some(Self {
            penalties: p[25],
            penalties_scored: p[26],
            blocked_shots: p[30],
            clear_cut_chances: p[32],
            half_chances: p[33],
            woodwork: p[34],
            fouls: p[47],
            fouls_won: p[48],
            offsides: p[49],
            yellow_cards: p[50],
            red_cards: p[51],
            key_passes: p[75],
            crosses: p[76],
            crosses_completed: p[77],
            tackles: p[78],
            tackles_won: p[79],
            headers: p[81],
            headers_won: p[82],
            interceptions: p[84],
        })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TeamStats {
    pub own_goals_for: u8,
    pub penalties: u8,
    pub penalties_scored: u8,
    pub shots_by_period: [u8; 4],
    pub blocked_shots: u8,
    pub clear_cut_chances: u8,
    pub half_chances: u8,
    pub woodwork: u8,
    pub corners: u8,
    pub free_kicks: u8,
    pub throw_ins: u8,
    pub fouls: u8,
    pub offsides: u8,
    pub yellow_cards: u8,
    pub red_cards: u8,
    pub tackles: u16,
    pub tackles_won: u16,
    pub headers: u16,
    pub headers_won: u16,
    pub interceptions: u16,
    pub crosses: u16,
    pub crosses_completed: u16,
    pub key_passes: u16,
    pub player_headers: u16,
    pub mismatches: Vec<String>,
    pub possession_ticks: Option<u32>,
    pub possession_pct_estimate: Option<f64>,
    pub shot_codes: Vec<[u16; 2]>,
    pub goal_codes: Vec<[u16; 2]>,
}

fn histogram(rows: &[u8], total: u8) -> Option<Vec<[u16; 2]>> {
    let (&n, data) = rows.split_first()?;
    if data.len() != usize::from(n) * 3 {
        return None;
    }
    let mut out = Vec::new();
    let mut sum = 0u16;
    for r in data.chunks_exact(3) {
        sum += u16::from(r[2]);
        out.push([u16::from_le_bytes([r[0], r[1]]), u16::from(r[2])]);
    }
    (sum == u16::from(total)).then_some(out)
}
pub fn read(
    b: &[u8],
    at: usize,
    second: usize,
    stats: usize,
    players: &[Appearance],
    own_goals_for: u8,
) -> Option<TeamStats> {
    let a = b.get(at..at + 20)?;
    let s = b.get(stats..stats + 56)?;
    let word = |i: usize| u16::from_le_bytes([s[i], s[i + 1]]);
    let ticks = |i: usize| u32::from_le_bytes([s[i], s[i + 1], s[i + 2], s[i + 3]]);
    let mut mismatches = vec![];
    let periods: [u8; 4] = s[..4].try_into().ok()?;
    if periods.iter().map(|&x| u16::from(x)).sum::<u16>() != a[18] as u16 {
        return None;
    }
    let rows = players
        .iter()
        .map(|p| p.detail.as_ref())
        .collect::<Option<Vec<_>>>()?;
    let sum = |f: fn(&PlayerStats) -> u8| rows.iter().map(|p| u16::from(f(p))).sum::<u16>();
    let mut result = TeamStats {
        own_goals_for,
        penalties: a[12],
        penalties_scored: a[13],
        shots_by_period: periods,
        blocked_shots: s[4],
        clear_cut_chances: s[5],
        half_chances: s[6],
        woodwork: s[7],
        corners: s[17],
        free_kicks: s[18],
        throw_ins: s[19],
        fouls: s[20],
        offsides: s[21],
        yellow_cards: s[22],
        red_cards: s[23],
        tackles: word(30),
        tackles_won: word(32),
        headers: word(34),
        headers_won: word(36),
        interceptions: word(38),
        crosses: sum(|p| p.crosses),
        crosses_completed: sum(|p| p.crosses_completed),
        key_passes: sum(|p| p.key_passes),
        player_headers: sum(|p| p.headers),
        mismatches: vec![],
        possession_ticks: (ticks(40) > 0
            && u64::from(ticks(40))
                == [44, 48, 52]
                    .map(|i| u64::from(ticks(i)))
                    .iter()
                    .sum::<u64>())
        .then(|| ticks(40)),
        possession_pct_estimate: None,
        shot_codes: histogram(b.get(at + 20..second)?, a[18]).unwrap_or_else(|| {
            mismatches.push("shot_codes".into());
            vec![]
        }),
        goal_codes: histogram(b.get(second..stats)?, a[9].checked_sub(own_goals_for)?)
            .unwrap_or_else(|| {
                mismatches.push("goal_codes".into());
                vec![]
            }),
    };
    macro_rules! compare {
        ($($field:ident),+) => {
            $(if u16::from(result.$field) != sum(|p| p.$field) {
                mismatches.push(stringify!($field).into());
            })+
        };
    }
    compare!(
        penalties,
        penalties_scored,
        blocked_shots,
        clear_cut_chances,
        half_chances,
        woodwork,
        fouls,
        offsides,
        yellow_cards,
        red_cards,
        tackles,
        tackles_won,
        headers,
        headers_won,
        interceptions
    );
    if result.crosses_completed > result.crosses
        || result.tackles_won > result.tackles
        || result.headers_won > result.headers
    {
        mismatches.push("won_exceeds_attempts".into());
    }
    result.mismatches = mismatches;
    Some(result)
}

pub fn possession(sides: &mut [crate::fixtures::Side; 2]) {
    let [Some(a), Some(b)] = sides
        .each_ref()
        .map(|s| s.detail.as_ref().and_then(|d| d.possession_ticks))
    else {
        return;
    };
    let total = f64::from(a) + f64::from(b);
    if total > 0.0 {
        for (s, ticks) in sides.iter_mut().zip([a, b]) {
            if let Some(d) = s.detail.as_mut() {
                d.possession_pct_estimate = Some((1000.0 * f64::from(ticks) / total).round() / 10.0)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shot_codes_require_lengths_and_matching_counts() {
        assert_eq!(
            histogram(&[2, 16, 4, 2, 0, 1, 3], 5),
            Some(vec![[1040, 2], [256, 3]])
        );
        assert_eq!(histogram(&[0], 0), Some(vec![]));
        assert!(histogram(&[2, 16, 4, 2], 2).is_none());
        assert!(histogram(&[1, 16, 4, 2], 1).is_none());
    }
    #[test]
    fn fixed_fields_do_not_read_past_the_row() {
        let mut r = [0u8; 85];
        r[32] = 3;
        r[76] = 12;
        r[77] = 5;
        r[84] = 4;
        assert!(PlayerStats::read(&r[..84]).is_none());
        let v = PlayerStats::read(&r).unwrap();
        assert_eq!(
            (
                v.clear_cut_chances,
                v.crosses,
                v.crosses_completed,
                v.interceptions
            ),
            (3, 12, 5, 4)
        );
        assert!(read(&r[..40], 0, 21, 22, &[], 0).is_none());
    }
    #[test]
    fn own_goals_do_not_require_a_shot() {
        let mut b = [0; 78];
        b[9] = 1;
        let stats = read(&b, 0, 21, 22, &[], 1).unwrap();
        assert!(stats.mismatches.is_empty());
        assert!(stats.goal_codes.is_empty());
        assert!(read(&b, 0, 21, 22, &[], 2).is_none());
    }
}
