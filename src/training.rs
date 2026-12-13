//! FM20 individual assignments and the club training calendar.
use crate::management::{Person, Roster, count, date, person, short, version, word};
use serde::{Deserialize, Serialize};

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
    weeks: Vec<Week>,
    groups: Option<Groups>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Week {
    start: String,
    name: String,
    // Seven consecutive days, three slots per day.
    sessions: [[u16; 3]; 7],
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

pub fn plan(b: &[u8], club: u32, roster: &Roster) -> Option<Plan> {
    version(b, 25)?;
    if word(b, 34)? != club || *b.get(38)? != 1 {
        return None;
    }
    let mut p = 43 + count(b, 39, 1024)? * 15;
    let num = count(b, p, 150)?;
    p += 4;
    let mut weeks = Vec::new();
    for _ in 0..num {
        if *b.get(p)? != 11 || *b.get(p + 5)? != 1 {
            return None;
        }
        let start = date(b, p + 1)?;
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
        assert!(plan(&b, 9, &roster).is_none());
        let t = plan(&b, 8, &roster).unwrap();
        assert_eq!(t.weeks[0].sessions[6], [302, 11, 105]);
        assert!(t.groups.unwrap().mentoring[0].members[0].uid.is_none());
        b.pop();
        assert!(plan(&b, 8, &roster).unwrap().groups.is_none());
    }
}
