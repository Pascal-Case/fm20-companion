//! FM20 individual assignments and the club training calendar.
use crate::management::{Person, Roster, count, date, person, short, version, word};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Complaint {
    Current,
    Past,
    PastRequest,
    Uncertain,
}

/// A saved reason can outlive the complaint. Resolve its timing only after
/// joining the recovery table, since FM may show "Injured" in place of a reason.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Satisfaction {
    pub score_raw: i8,
    #[serde(default)]
    grade_hint: Option<String>,
    #[serde(default)]
    complaint_hint: Option<Complaint>,
    reason_code_raw: u8,
    reason_hint: Option<String>,
    state_raw: u8,
    modifier_raw: i16,
    #[serde(default)]
    pub previous_score_raw: Option<i8>,
}

// The English player list distinguishes Content, Happy and Pleased.
// Interpolate only within observed bands and leave untested boundaries open.
fn player_grade(score: i8) -> Option<&'static str> {
    match score {
        -38..=-34 => Some("불만"),
        -33..=25 => Some("무난"),
        27..=50 => Some("만족"),
        54..=100 => Some("매우 만족"),
        _ => None,
    }
}

impl Satisfaction {
    pub fn classify(&mut self, reason_visible: bool) {
        let grade = player_grade(self.score_raw);
        self.grade_hint = grade.map(str::to_owned);
        // Both current and past complaints occur with state_raw == 0.
        self.complaint_hint = match (grade, self.reason_code_raw) {
            (Some("불만"), _) => Some(Complaint::Current),
            (None, 31 | 52) => Some(Complaint::Uncertain),
            (_, 31 | 52) if !reason_visible => Some(Complaint::Uncertain),
            (_, 52) => Some(Complaint::Past),
            (_, 31) => Some(Complaint::PastRequest),
            _ => None,
        };
    }
}

pub fn satisfaction(identity: &[u8]) -> Option<Satisfaction> {
    // The caller has already validated this surname index, DOB and player ID.
    // Version 1 has a byte count, then fixed 12-byte relationships. Do not
    // search for marker bytes in unrelated data or past the declared table.
    if *identity.get(16)? != 0xff || *identity.get(19)? != 1 || identity.get(35..38)? != [0, 0, 1] {
        return None;
    }
    let count = usize::from(*identity.get(38)?);
    let mut found = None;
    for row in identity.get(39..39 + 12 * count)?.chunks_exact(12) {
        if row[11] != 0xff {
            return None;
        }
        if row[6..8] != [0, 0x47] {
            continue;
        }
        let score = row[8] as i8;
        if found.is_some() || row[..4] != [0xff; 4] || !(-100..=100).contains(&score) {
            return None;
        }
        found = Some(Satisfaction {
            score_raw: score,
            grade_hint: None,
            complaint_hint: None,
            reason_code_raw: row[9],
            reason_hint: match row[9] {
                4 => Some("골키퍼 기술 전담 코치에 만족".into()),
                31 => Some("수비 전술 훈련 추가 요청".into()),
                52 => Some("훈련 수준 낮음".into()),
                71 => Some("최근 훈련 세션에 만족".into()),
                _ => None,
            },
            state_raw: row[10],
            modifier_raw: i16::from_le_bytes([row[4], row[5]]),
            previous_score_raw: None,
        });
    }
    found
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Individual {
    role_hint: Option<Role>,
    role_records: Vec<Role>,
    focus_code: u8,
    focus_hint: Option<String>,
    changes: Vec<Change>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Role {
    code: String,
    label_hint: Option<String>,
    since: Option<String>,
    last_date: Option<String>,
    flags: [u8; 2],
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Change {
    date: String,
    flag: u8,
    value_raw: u32,
}

fn role(code: &str) -> Option<String> {
    Some(
        match code {
            "31db" => "GK 스위퍼 키퍼 · 지원",
            "75bd" => "DC 공격형 수비수 · 수비",
            "33f9" => "D (C) - 플레이 포지션",
            "b538" => "DC 중앙 수비수 · 커버",
            "02fa" => "AMR 윙 · 공격",
            "bfd9" => "MC 중앙 미드필더 · 지원",
            "bfb9" => "MC 중앙 미드필더 · 수비",
            "ffbb" => "MC 후방 플레이메이커 · 수비",
            "44fa" => "AMC 공격형 미드필더 · 공격",
            "44da" => "AMC 공격형 미드필더 · 지원",
            "fdf9" => "MR 측면 미드필더 · 공격",
            "c9fa" => "ST 전진형 포워드 · 공격",
            "89da" => "ST 딥라잉 포워드 · 지원",
            "01da" => "ML 윙 · 지원",
            "06da" => "AML 윙 · 지원",
            "c2e1" => "AMR 라움도이터 · 공격",
            _ => return None,
        }
        .into(),
    )
}
fn focus(code: u8) -> Option<String> {
    Some(
        match code {
            255 => "없음",
            4 => "일반 재활",
            6 => "코너킥",
            8 => "장거리 스로인",
            9 => "신속함",
            11 => "몸싸움",
            13 => "수비 위치 선정",
            14 => "공격 시 움직임",
            15 => "슈팅",
            16 => "패스",
            17 => "상대 팀 진영",
            26 => "골키퍼 배급(짧은 패스)",
            _ => return None,
        }
        .into(),
    )
}
pub fn individual(b: &[u8]) -> Option<Individual> {
    let n = count(b, 141, 32)?;
    if n == 0 || *b.get(149 + n)? != 5 {
        return None;
    }
    let mut p = 160 + n;
    let mut role_records = Vec::new();
    match b.get(p)? {
        0 => p += 1,
        1 if *b.get(p + 1)? == 1 => {
            let roles = *b.get(p + 2)? as usize;
            p += 3;
            for r in b.get(p..p + roles * 24)?.chunks_exact(24) {
                if r[..2] != [3, 2] {
                    return None;
                }
                let code = format!("{:02x}{:02x}", r[2], r[3]);
                role_records.push(Role {
                    label_hint: role(&code),
                    code,
                    since: date(r, 4),
                    last_date: date(r, 20),
                    flags: [r[17], r[18]],
                });
            }
            p += roles * 24;
        }
        _ => return None,
    }
    // Secondary roles also appear here. Prefer the latest dated assignment with the
    // specific pair of flags observed for the training role, never the first row.
    let role_hint = role_records
        .iter()
        .filter(|r| r.flags == [0, 59] && r.since.is_some())
        .max_by_key(|r| &r.since)
        .cloned();
    let mut changes = Vec::new();
    let rows = count(b, p, 1024)?;
    p += 4;
    for r in b.get(p..p + rows * 16)?.chunks_exact(16) {
        if matches!(r[3], 64 | 128)
            && let Some(date) = date(r, 4)
        {
            changes.push(Change {
                date,
                flag: r[3],
                value_raw: word(r, 8)?,
            });
        }
    }
    p += rows * 16;
    p += 4 + count(b, p, 1024)? * 2;
    p += match b.get(p)? {
        0 => 1,
        1 => 8,
        _ => return None,
    };
    if b.get(p..p + 2)? != [1, 2] || *b.get(p + 12)? != 2 {
        return None;
    }
    let focus_code = b[p + 2];
    Some(Individual {
        role_hint,
        role_records,
        focus_code,
        focus_hint: focus(focus_code),
        changes,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Plan {
    pub(crate) weeks: Vec<Week>,
    groups: Option<Groups>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct Week {
    pub(crate) start: String,
    name: String,
    // Seven consecutive days, three slots per day.
    pub(crate) sessions: [[u16; 3]; 7],
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Groups {
    added_units: Vec<Unit>,
    mentoring: Vec<Group>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Unit {
    unit_hint: String,
    members: Vec<Person>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Group {
    id: u32,
    name: String,
    members: Vec<Person>,
}

fn label(b: &[u8], p: &mut usize) -> Option<String> {
    let size = count(b, *p, 1024)?;
    *p += 4;
    let s = std::str::from_utf8(b.get(*p..*p + size)?).ok()?;
    *p += size;
    Some(s.to_owned())
}
fn members(b: &[u8], p: &mut usize, roster: &Roster) -> Option<Vec<Person>> {
    let n = count(b, *p, 512)?;
    *p += 4;
    let mut members = Vec::new();
    for _ in 0..n {
        let id = word(b, *p)?;
        if id == 0 || id == u32::MAX {
            return None;
        }
        members.push(person(roster, id));
        *p += 4;
    }
    Some(members)
}
fn groups(b: &[u8], roster: &Roster) -> Option<Groups> {
    let mut p = 0;
    let mut added_units = Vec::new();
    for (id, unit) in ["attack", "defence", "goalkeeper"].iter().enumerate() {
        if b.get(p..p + 10)? != [1, 0, 0, 0, 0, id as u8, 0, 0, 0, 0] {
            return None;
        }
        p += 10;
        added_units.push(Unit {
            unit_hint: unit.to_string(),
            members: members(b, &mut p, roster)?,
        });
    }
    let mut mentoring = Vec::new();
    while *b.get(p)? == 1 {
        if mentoring.len() >= 128 || *b.get(p + 5)? != 4 {
            return None;
        }
        let id = word(b, p + 1)?;
        if mentoring.iter().any(|g: &Group| g.id == id) {
            return None;
        }
        p += 6;
        mentoring.push(Group {
            id,
            name: label(b, &mut p)?,
            members: members(b, &mut p, roster)?,
        });
    }
    (*b.get(p)? == 0).then_some(Groups {
        added_units,
        mentoring,
    })
}

pub fn plan(b: &[u8], club: u32, roster: &Roster) -> Result<Plan, &'static str> {
    version(b, 25).ok_or("지원하지 않는 훈련 자료 버전")?;
    // Only these two prefix layouts have been checked against in-game calendars.
    let offset = match word(b, 27) {
        Some(0) => 34,
        Some(1) if b.get(31) == Some(&1) => 47,
        Some(_) => return Err("지원하지 않는 훈련 자료 구조"),
        None => return Err("훈련 자료 헤더 누락"),
    };
    if word(b, offset).ok_or("훈련 자료 구단 번호 누락")? != club {
        return Err("훈련 자료의 구단 불일치");
    }
    let calendar = read_calendar(b, offset, roster).ok_or("훈련 주차 손상 또는 날짜 불일치")?;
    if calendar.weeks.is_empty() {
        return Err("저장된 훈련 주차 없음");
    }
    Ok(calendar)
}

fn read_calendar(b: &[u8], offset: usize, roster: &Roster) -> Option<Plan> {
    if *b.get(offset + 4)? != 1 {
        return None;
    }
    let mut p = offset + 9 + count(b, offset + 5, 1024)? * 15;
    let num = count(b, p, 150)?;
    p += 4;
    let mut weeks = Vec::new();
    let mut expected = None;
    for _ in 0..num {
        if *b.get(p)? != 11 || *b.get(p + 5)? != 1 {
            return None;
        }
        let start = date(b, p + 1)?;
        let day = short(b, p + 1)? & 511;
        let year = short(b, p + 3)?;
        if expected.is_some_and(|next| next != (year, day)) {
            return None;
        }
        let days = crate::management::year_days(year);
        expected = Some(if day + 7 > days {
            (year + 1, day + 7 - days)
        } else {
            (year, day + 7)
        });
        p += 6;
        let mut sessions = [[0; 3]; 7];
        for day in &mut sessions {
            if *b.get(p)? != 1 {
                return None;
            }
            *day = [short(b, p + 1)?, short(b, p + 3)?, short(b, p + 5)?];
            p += 7;
        }
        let name = label(b, &mut p)?;
        b.get(p..p + 14)?;
        p += 14;
        weeks.push(Week {
            start,
            name,
            sessions,
        });
    }
    let tail = b.get(p..)?;
    let groups = memchr::memmem::find_iter(
        &tail[..tail.len().min(410)],
        &[1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    )
    .find_map(|i| groups(&tail[i..], roster));
    Some(Plan { weeks, groups })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn relationship_sample() -> Vec<u8> {
        let mut identity = vec![0; 39];
        identity[16] = 255;
        identity[19] = 1;
        identity[37] = 1;
        identity[38] = 2;
        identity.extend([1, 0, 0, 0, 5, 0, 3, 1, 10, 0, 0, 255]);
        identity.extend([255, 255, 255, 255, 246, 255, 0, 0x47, 218, 52, 0, 255]);
        identity
    }

    #[test]
    fn satisfaction_keeps_signed_values_and_distinguishes_persistent_reason_codes() {
        let mut data = relationship_sample();
        let first = satisfaction(&data).unwrap();
        assert_eq!((first.score_raw, first.modifier_raw), (-38, -10));
        assert_eq!(first.reason_hint.as_deref(), Some("훈련 수준 낮음"));
        data[59] = 236;
        data[61] = 3;
        let later = satisfaction(&data).unwrap();
        assert_eq!((later.score_raw, later.state_raw), (-20, 3));
        assert_eq!(later.reason_hint, first.reason_hint);
        data[60] = 71;
        data[59] = 40;
        let other = satisfaction(&data).unwrap();
        assert_eq!((other.score_raw, other.reason_code_raw), (40, 71));
        assert_eq!(other.reason_hint.as_deref(), Some("최근 훈련 세션에 만족"));
    }

    #[test]
    fn player_grades_do_not_extrapolate_and_reasons_are_independent() {
        for (score, expected) in [
            (-100, None),
            (-39, None),
            (-38, Some("불만")),
            (-34, Some("불만")),
            (-33, Some("무난")),
            (25, Some("무난")),
            (26, None),
            (27, Some("만족")),
            (50, Some("만족")),
            (51, None),
            (53, None),
            (54, Some("매우 만족")),
            (100, Some("매우 만족")),
        ] {
            assert_eq!(player_grade(score), expected);
        }
        let mut data = relationship_sample();
        data[59] = (-33i8) as u8;
        for (code, reason) in [
            (0, None),
            (4, Some("골키퍼 기술 전담 코치에 만족")),
            (31, Some("수비 전술 훈련 추가 요청")),
            (52, Some("훈련 수준 낮음")),
            (71, Some("최근 훈련 세션에 만족")),
            (255, None),
        ] {
            data[60] = code;
            for state in [0, 3] {
                data[61] = state;
                let mut v = satisfaction(&data).unwrap();
                v.classify(true);
                assert_eq!(v.grade_hint.as_deref(), Some("무난"));
                assert_eq!(v.reason_hint.as_deref(), reason);
                assert_eq!(v.state_raw, state);
            }
        }
    }

    #[test]
    fn complaint_timing_uses_the_overall_grade_and_visible_reason() {
        use Complaint::*;
        let mut data = relationship_sample();
        for (score, code, visible, expected) in [
            (-34i8, 52, true, Some(Current)),
            (-33, 52, true, Some(Past)),
            (-20, 52, true, Some(Past)),
            (-24, 31, true, Some(PastRequest)),
            (-38, 0, true, Some(Current)),
            (-37, 52, false, Some(Current)),
            (-39, 52, true, Some(Uncertain)),
            (26, 52, true, Some(Uncertain)),
            (52, 31, true, Some(Uncertain)),
            (0, 52, false, Some(Uncertain)),
            (-24, 31, false, Some(Uncertain)),
            (0, 71, true, None),
            (25, 4, true, None),
            (60, 0, true, None),
            (30, 255, true, None),
        ] {
            data[59] = score as u8;
            data[60] = code;
            for state in [0, 3] {
                data[61] = state;
                let mut item = satisfaction(&data).unwrap();
                item.classify(visible);
                assert_eq!(item.complaint_hint, expected, "{score} {code} {state}");
            }
        }
    }

    #[test]
    fn training_comparison_preserves_the_previous_score_on_reparse() {
        use crate::management::PlayerState;
        let mut player = vec![0; 170];
        player.extend(relationship_sample());
        let first = PlayerState::read(&player, 170);
        player[170 + 59] = 20;
        let mut next = PlayerState::read(&player, 170);
        next.compare_training(&first, false);
        let mut again = PlayerState::read(&player, 170);
        again.compare_training(&next, true);
        let current = again.training_satisfaction_hint.unwrap();
        assert_eq!(
            (current.previous_score_raw, current.score_raw),
            (Some(-38), 20)
        );
    }

    #[test]
    fn satisfaction_requires_one_complete_relationship_in_the_declared_table() {
        let mut data = relationship_sample();
        for end in 0..data.len() {
            assert!(satisfaction(&data[..end]).is_none());
        }
        for (i, value) in [
            (37, 2),
            (38, 1),
            (50, 0),
            (51, 1),
            (58, 0),
            (59, 101),
            (62, 0),
        ] {
            let mut invalid = data.clone();
            invalid[i] = value;
            assert!(satisfaction(&invalid).is_none());
        }
        data.extend_from_within(51..63);
        data[38] = 3;
        assert!(satisfaction(&data).is_none());
    }

    #[test]
    fn playing_position_and_general_rehab() {
        assert_eq!(role("33f9").as_deref(), Some("D (C) - 플레이 포지션"));
        assert_eq!(focus(4).as_deref(), Some("일반 재활"));
    }
    #[test]
    fn assignment_preserves_unknown_codes_and_ignores_secondary_role() {
        let mut b = vec![0; 172];
        b[141] = 12;
        b[161] = 5;
        b.extend([1, 1, 3]);
        for (code, day, flags) in [
            ([0x31, 0xdb], 1, [0, 59]),
            ([0xc9, 0xfa], 2, [0, 59]),
            ([0, 1], 3, [1, 20]),
        ] {
            let mut r = [0; 24];
            r[..8].copy_from_slice(&[3, 2, code[0], code[1], day, 0, 0x44, 8]);
            r[17..19].copy_from_slice(&flags);
            b.extend(r);
        }
        b.extend([0; 9]);
        b.extend([1, 2, 231, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
        let t = individual(&b).unwrap();
        assert_eq!(t.role_hint.unwrap().code, "c9fa");
        assert_eq!(t.focus_code, 231);
        assert!(t.focus_hint.is_none());
        for n in 0..b.len() {
            assert!(individual(&b[..n]).is_none())
        }
    }
    #[test]
    fn calendar_checks_club_and_keeps_unresolved_members() {
        let mut b = b"\x02\x01tad.\x19\0\0".to_vec();
        b.resize(47, 0);
        b[34] = 8;
        b[38] = 1;
        b[43] = 1;
        b.extend([11, 1, 0, 0x45, 8, 1]);
        for _ in 0..7 {
            b.extend([1, 46, 1, 11, 0, 105, 0]);
        }
        b.extend([1, 0, 0, 0, b'A']);
        b.extend([0; 14]);
        for id in 0..3 {
            b.extend([1, 0, 0, 0, 0, id, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        b.extend([
            1, 4, 0, 0, 0, 4, 1, 0, 0, 0, b'B', 1, 0, 0, 0, 42, 0, 0, 0, 0,
        ]);
        let roster = Roster::new();
        assert_eq!(plan(&b, 9, &roster).unwrap_err(), "훈련 자료의 구단 불일치");
        let t = plan(&b, 8, &roster).unwrap();
        assert_eq!(t.weeks[0].sessions[6], [302, 11, 105]);
        assert!(t.groups.unwrap().mentoring[0].members[0].uid.is_none());
        b.pop();
        assert!(plan(&b, 8, &roster).unwrap().groups.is_none());
    }

    #[test]
    fn extended_header_and_new_year_are_checked_before_accepting_weeks() {
        let mut b = b"\x02\x01tad.\x19\0\0".to_vec();
        b.resize(60, 0);
        b[27] = 1;
        b[31] = 1;
        b[47] = 5;
        b[51] = 1;
        b[56] = 2;
        for (day, year) in [(365u16, 2116u16), (6, 2117)] {
            b.push(11);
            b.extend((day | 0x8000).to_le_bytes());
            b.extend(year.to_le_bytes());
            b.push(1);
            for _ in 0..7 {
                b.extend([1, 255, 255, 11, 0, 14, 0]);
            }
            b.extend([0; 18]);
        }
        let roster = Roster::new();
        let t = plan(&b, 5, &roster).unwrap();
        assert_eq!(t.weeks[1].start, "2117-01-06");
        assert_eq!(t.weeks[1].sessions[0][0], u16::MAX);
        for len in 0..b.len() {
            assert!(plan(&b[..len], 5, &roster).is_err());
        }
        b[134] = 7;
        assert!(plan(&b, 5, &roster).is_err());
        b[27] = 2;
        assert_eq!(
            plan(&b, 5, &roster).unwrap_err(),
            "지원하지 않는 훈련 자료 구조"
        );
    }
}
