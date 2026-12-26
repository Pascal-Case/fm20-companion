//! Squad announcements use observation dates, not guessed contract terms or fees.
use super::{Event, Player, Snapshot, iso};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::Path};

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(super) enum Kind {
    Welcome,
    Return,
    Goodbye,
}

impl Kind {
    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Welcome => "WELCOME",
            Self::Return => "WELCOME BACK",
            Self::Goodbye => "THANK YOU",
        }
    }
    pub(super) fn caption(self, name: &str, club: &str) -> String {
        match self {
            Self::Welcome => {
                format!("WELCOME, {name}! {club} 유니폼을 입고 함께할 새로운 여정을 응원해 주세요.")
            }
            Self::Return => {
                format!("WELCOME BACK, {name}! 임대를 마치고 돌아온 우리 선수를 환영해 주세요.")
            }
            Self::Goodbye => format!(
                "THANK YOU, {name}. 우리와 함께한 시간과 헌신에 감사드립니다. 앞으로의 여정도 응원하겠습니다."
            ),
        }
    }
    pub(super) fn reaction(self, i: usize, name: &str) -> String {
        match (self, i) {
            (Self::Goodbye, 0) => format!("{name}, 어디서든 응원할게. 고마웠어!"),
            (Self::Goodbye, 1) => format!("{name}의 기록을 다시 찾아보게 되는 날이네요."),
            (Self::Goodbye, 2) => format!("{name} 빈자리는 누가 채우려나. 조직력부터 챙기자."),
            (Self::Goodbye, _) => {
                format!("{name} 떠나니까 다른 선수들에게도 기회가 오겠네요. 그래도 아쉽다.")
            }
            (Self::Return, 0) => format!("우리 {name} 돌아왔다! 다시 볼 날 기다렸다 ㅠㅠ"),
            (Self::Return, 1) => {
                format!("{name} 임대 전후로 출전 시간이 어떻게 달라질지 궁금해요.")
            }
            (Self::Return, 2) => format!("{name} 복귀 환영! 수비할 때 호흡도 얼른 맞추자."),
            (Self::Return, _) => format!("이제 {name} 선발로 한번 보고 싶은데요."),
            (Self::Welcome, 0) => format!("{name} 환영해! 홈에서 이름 크게 불러줄게."),
            (Self::Welcome, 1) => format!("{name}의 첫 다섯 경기 기록부터 챙겨 봐야겠어요."),
            (Self::Welcome, 2) => format!("{name}, 공 없을 때 움직임이 기대되네."),
            (Self::Welcome, _) => format!("{name} 바로 선발로 쓸까요, 교체로 시작할까요?"),
        }
    }
}

#[derive(Deserialize)]
pub(super) struct Notice {
    date: String,
    uid: u32,
    name: String,
    pub(super) kind: Kind,
}

#[derive(Deserialize)]
struct Import {
    source: String,
    club: u32,
    notices: Vec<Notice>,
}

pub(super) fn changes(old: &Snapshot, save: &Snapshot, club: u32, date: &str) -> Vec<Notice> {
    let mut out = vec![];
    if super::series::family(&old.source) != super::series::family(&save.source)
        || old.club_id != Some(club)
        || save.club_id != Some(club)
        || (old.year, old.day_code) > (save.year, save.day_code)
        || old.player_schema != save.player_schema
        || old.players.len() < 5
    {
        return out;
    }
    let before: HashMap<_, _> = old.players.iter().map(|p| (p.uid, p)).collect();
    let after: HashMap<_, _> = save.players.iter().map(|p| (p.uid, p)).collect();
    let overlap = save
        .players
        .iter()
        .filter(|p| {
            before
                .get(&p.uid)
                .is_some_and(|q| q.birth_year == p.birth_year)
        })
        .count();
    if overlap * 4 < old.players.len().max(save.players.len()) * 3 {
        return out;
    }
    for p in save
        .players
        .iter()
        .filter(|p| p.team_id == club && p.ca >= 150)
    {
        let Some(info) = &p.identity else { continue };
        if info.linked_teams != [club] {
            continue;
        }
        let kind = match before.get(&p.uid) {
            None => Kind::Welcome,
            Some(q) if q.birth_year == p.birth_year => {
                match q.identity.as_ref().map(|v| v.relation.as_str()) {
                    Some("loan_out_candidate") => Kind::Return,
                    Some("future_link_candidate" | "baseline_only") => Kind::Welcome,
                    _ => continue,
                }
            }
            _ => continue,
        };
        out.push(Notice {
            date: date.into(),
            uid: p.uid,
            name: p.name.clone(),
            kind,
        });
    }
    for p in old
        .players
        .iter()
        .filter(|p| p.team_id == club && p.ca >= 150)
    {
        // A missing name alone could be a changed export, loan, or failed match.
        let left = match after.get(&p.uid) {
            Some(q) => {
                q.birth_year == p.birth_year
                    && q.team_id != club
                    && q.identity.as_ref().is_some_and(|i| {
                        i.linked_teams.contains(&q.team_id) && !i.linked_teams.contains(&club)
                    })
            }
            None => save.departures.contains(&p.uid),
        };
        if left {
            out.push(Notice {
                date: date.into(),
                uid: p.uid,
                name: p.name.clone(),
                kind: Kind::Goodbye,
            });
        }
    }
    out
}

pub(super) fn append(
    dir: &Path,
    save: &Snapshot,
    club: u32,
    today: &str,
    start: &str,
    list: &mut Vec<Event>,
) -> Result<()> {
    let mut items = vec![];
    let current = crate::terraces::archive_scope(dir, save)?;
    // Optional local history for transfers that predate the first linked snapshot.
    let file = dir.join("social_moves.json");
    if file.is_file() && !current.as_deref().is_some_and(|x| x.contains("/branch/")) {
        let import: Import = serde_json::from_slice(&fs::read(file)?)
            .context("social_moves.json 형식을 확인해 주세요.")?;
        if super::series::family(&import.source) == super::series::family(&save.source)
            && import.club == club
        {
            items = import.notices;
        }
    }
    if let Some(prev) = fs::read(dir.join("previous_save_squad.json"))
        .ok()
        .and_then(|v| serde_json::from_slice::<Snapshot>(&v).ok())
        && iso(prev.year, prev.day_code).is_some_and(|date| date.as_str() >= start)
        && (current.is_none()
            || crate::terraces::archive_scope(dir, &prev).ok().flatten() == current)
    {
        items.extend(changes(&prev, save, club, today));
    }
    let Some(latest) = list.last() else {
        return Ok(());
    };
    let name = latest.club.clone();
    let logo = latest.logo;
    for n in items {
        if n.date.as_str() < start
            || n.date.as_str() > today
            || !crate::fixtures::valid_date(&n.date)
            || n.uid == 0
            || n.name.trim().is_empty()
            || n.name.len() > 200
            || n.name.chars().any(char::is_control)
        {
            continue;
        }
        let key = format!("{}-a-{}", n.date, n.uid);
        if list.iter().any(|e| e.key == key) {
            continue;
        }
        list.push(Event {
            story: None,
            key,
            date: n.date,
            club: name.clone(),
            logo,
            game: None,
            transfer: Some(n.kind),
            players: vec![Player {
                uid: n.uid,
                name: n.name,
                goals: 0,
                assists: 0,
            }],
            sessions: vec![],
            recovery: 0,
        });
    }
    list.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(())
}
