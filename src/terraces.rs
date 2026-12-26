//! Save-local match stories. These records never enter the paid SNS queue or prompt.
use crate::{fixtures::Fixture, management::iso, savegame::Snapshot, squad::Squad};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::Path,
};

#[path = "terraces_journal.rs"]
mod journal;
#[cfg(test)]
#[path = "terraces_tests.rs"]
mod tests;

#[derive(Default, Serialize)]
pub struct Board {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) social_roster: Option<Vec<serde_json::Value>>,
    stories: BTreeMap<u32, Card>,
    echoes: BTreeMap<u32, Card>,
    awards: BTreeMap<u16, Card>,
    alias: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    archive: Option<ArchiveInfo>,
}

#[derive(Serialize)]
struct ArchiveInfo {
    branch: i64,
    saves: i64,
    files: i64,
    games: usize,
    extra: usize,
    since: String,
    pending: bool,
    separate: bool,
    recent: Vec<(String, String)>,
}

pub(crate) use journal::{archive_scope, archive_version};

#[derive(Clone, Serialize, Deserialize)]
struct Card {
    event: String,
    title: String,
    text: String,
    evidence: Vec<u32>,
    lines: Vec<Line>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Line {
    handle: String,
    name: String,
    text: String,
    date: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    photo: Option<String>,
}

fn line(f: &Fixture, handle: &str, name: &str, text: impl Into<String>) -> Line {
    Line {
        handle: handle.into(),
        name: name.into(),
        text: text.into(),
        date: f.date.clone(),
        photo: None,
    }
}

fn key(f: &Fixture) -> String {
    let them = &f.sides[1 - f.us];
    format!(
        "{}-m-{}-{}-{}-{}",
        f.date, f.id, them.id, f.sides[f.us].score, them.score
    )
}

fn stamp(date: &str) -> i32 {
    let year = date[..4].parse::<i32>().unwrap_or_default() - 1;
    let m = date[5..7].parse::<usize>().unwrap_or_default();
    let d = date[8..].parse::<i32>().unwrap_or_default();
    year * 365 + year / 4 - year / 100
        + year / 400
        + [0, 0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][m]
        + d
        + i32::from(m > 2 && crate::management::year_days((year + 1) as u16) == 366)
}

type Scorers = BTreeMap<u32, Vec<String>>;

fn scoreboard(f: &Fixture) -> bool {
    f.goals
        .iter()
        .all(|g| g.side < 2 && g.minute > 0 && g.minute <= 120)
        && f.sides.iter().enumerate().all(|(i, s)| {
            s.score as usize == f.goals.iter().filter(|g| g.side as usize == i).count()
        })
}

pub(crate) fn scorers(f: &Fixture) -> Option<Scorers> {
    let mut ids = HashSet::new();
    if !scoreboard(f)
        || f.lineup.iter().filter(|p| p.started).count() != 11
        || f.lineup
            .iter()
            .any(|p| p.uid == 0 || !ids.insert(p.uid) || ((p.started || p.goals > 0) && !p.played))
    {
        return None;
    }
    let mut out = Scorers::new();
    let mut goals: Vec<_> = f.goals.iter().filter(|g| g.side as usize == f.us).collect();
    goals.sort_by_key(|g| (g.minute, g.added));
    for g in goals {
        let id = g.scorer_uid?;
        if !ids.contains(&id)
            || f.lineup.iter().any(|p| {
                p.uid == id
                    && p.on_minute
                        .is_some_and(|on| on > g.minute.saturating_add(g.added))
            })
        {
            return None;
        }
        out.entry(id).or_default().push(if g.added > 0 {
            format!("{}+{}′", g.minute, g.added)
        } else {
            format!("{}′", g.minute)
        });
    }
    f.lineup
        .iter()
        .all(|p| out.get(&p.uid).map_or(0, Vec::len) == p.goals as usize)
        .then_some(out)
}

fn first30(f: &Fixture) -> Option<[usize; 4]> {
    let shots = f.shot_events.as_ref()?;
    if !scoreboard(f)
        || shots.iter().any(|s| s.side > 1)
        || f.sides
            .iter()
            .enumerate()
            .any(|(i, s)| shots.iter().filter(|x| x.side as usize == i).count() != s.shots as usize)
    {
        return None;
    }
    let goals = |side| {
        f.goals
            .iter()
            .filter(|g| g.side as usize == side && g.minute <= 30)
            .count()
    };
    let tries = |side| {
        shots
            .iter()
            .filter(|s| s.side as usize == side && s.minute_zero_based < 30)
            .count()
    };
    Some([goals(f.us), goals(1 - f.us), tries(f.us), tries(1 - f.us)])
}

fn echo(a: &Fixture, b: &Fixture) -> Option<Card> {
    let [gf, ga, shots, allowed] = first30(a)?;
    let now = first30(b)?;
    let outcome = |f: &Fixture| f.sides[f.us].score.cmp(&f.sides[1 - f.us].score);
    if now[..3] != [gf, ga, shots] || outcome(a) == outcome(b) {
        return None;
    }
    let end = |f: &Fixture, n| {
        format!(
            "{} {} · 허용 {}개 → {}–{}",
            &f.date[5..],
            if f.us == 0 { "홈" } else { "원정" },
            n,
            f.sides[f.us].score,
            f.sides[1 - f.us].score
        )
    };
    Some(Card {
        event: key(b),
        title: format!("{}전의 기시감", b.sides[1 - b.us].name),
        text: format!(
            "두 경기 모두 30분에 {gf}–{ga}, 우리 슈팅 {shots}개. {} / {}",
            end(a, allowed),
            end(b, now[3])
        ),
        evidence: vec![a.id, b.id],
        lines: vec![line(
            b,
            "watchtwice",
            "다시보기 중",
            format!("슈팅 {shots}개까지는 같은 경기 다시 보는 줄 알았어요. 결말은 딴판이네요."),
        )],
    })
}

struct Match<'a> {
    f: &'a Fixture,
    goals: Option<Scorers>,
    ordered: bool,
    complete_history: bool,
}
impl Match<'_> {
    fn supersubs(&self) -> impl Iterator<Item = &crate::fixtures::Appearance> {
        self.f.lineup.iter().filter(|p| {
            self.ordered && self.goals.is_some() && p.played && !p.started && p.goals >= 2
        })
    }
}

fn matches(s: &Snapshot) -> Vec<Match<'_>> {
    let Some(h) = &s.history else { return vec![] };
    let club = s.club_id.unwrap_or(h.team_id);
    let Some(today) = iso(s.year, s.day_code) else {
        return vec![];
    };
    let games: Vec<_> = h
        .matches
        .iter()
        .filter(|f| {
            f.us < 2
                && club != 0
                && f.sides[f.us].id == club
                && f.date <= today
                && crate::fixtures::valid_date(&f.date)
                && crate::social::competitive(f)
        })
        .collect();
    ordered_games(games, h.skipped == 0)
}

fn ordered_games(mut games: Vec<&Fixture>, complete: bool) -> Vec<Match<'_>> {
    games.sort_by(|a, b| a.date.cmp(&b.date));
    // A skipped record could have been another meeting with the same opponent.
    // Two individual achievements remain verifiable, a consecutive run does not.
    let complete_history = complete
        && games.iter().all(|f| {
            let other = f.sides[1 - f.us].id;
            other != 0 && other != f.sides[f.us].id
        });
    let mut dates = HashMap::new();
    let mut ids = HashMap::new();
    for f in &games {
        *dates.entry(f.date.as_str()).or_insert(0) += 1;
        *ids.entry(f.id).or_insert(0) += 1;
    }
    games
        .into_iter()
        .map(|f| Match {
            f,
            goals: scorers(f),
            complete_history,
            ordered: dates[f.date.as_str()] == 1 && ids[&f.id] == 1 && f.id != 0,
        })
        .collect()
}

fn pair(a: &Match<'_>, b: &Match<'_>, c: &Match<'_>) -> Option<Card> {
    let (a0, b0, c0) = (a.goals.as_ref()?, b.goals.as_ref()?, c.goals.as_ref()?);
    let mut both: Vec<_> =
        c.f.lineup
            .iter()
            .filter_map(|p| {
                let n = a0.get(&p.uid)?.len() + b0.get(&p.uid)?.len() + c0.get(&p.uid)?.len();
                Some((n, p))
            })
            .collect();
    both.sort_by_key(|(n, p)| (std::cmp::Reverse(*n), p.uid));
    let &[(x, p), (y, q), ..] = both.as_slice() else {
        return None;
    };
    let opponent = &c.f.sides[1 - c.f.us].name;
    Some(Card {
        event: key(c.f),
        title: format!("{opponent} 전담반"),
        text: format!(
            "맞대결 3경기 연속 동반 득점. {} {x}골, {} {y}골로 둘이 {}골.",
            p.name,
            q.name,
            x + y
        ),
        evidence: vec![a.f.id, b.f.id, c.f.id],
        lines: vec![line(
            c.f,
            "thirdman",
            "세 번째 움직임",
            format!("저 둘은 {opponent} 만나면 출석 체크를 골로 하네."),
        )],
    })
}

fn analyse(games: &[Match<'_>]) -> Board {
    let mut out = Board::default();
    let mut opponents: HashMap<u32, Vec<usize>> = HashMap::new();
    let mut subs = HashMap::<u32, usize>::new();
    for (i, m) in games.iter().enumerate() {
        let f = m.f;
        let other = &f.sides[1 - f.us];
        if !m.ordered {
            opponents.remove(&other.id);
            subs.clear();
            continue;
        }
        let prev = opponents.entry(other.id).or_default();
        if other.id != 0 && other.id != f.sides[f.us].id {
            if let Some(&j) = prev.last()
                && let Some(card) = echo(games[j].f, f)
            {
                out.echoes.insert(f.id, card.clone());
                out.stories.insert(f.id, card);
            }
            if m.complete_history
                && let [.., a, b] = prev.as_slice()
                && let Some(card) = pair(&games[*a], &games[*b], m)
            {
                out.stories.insert(f.id, card);
            }
            prev.push(i);
        }
        for p in m.supersubs() {
            let Some(j) = subs.insert(p.uid, i) else {
                continue;
            };
            let a = &games[j];
            let days = stamp(&f.date) - stamp(&a.f.date);
            let times = |g: &Match<'_>| g.goals.as_ref().unwrap()[&p.uid].join("·");
            let two = format!(
                "{}전 {}, {}전 {}. {}의 교체 멀티골 두 경기.",
                a.f.sides[1 - a.f.us].name,
                times(a),
                other.name,
                times(m),
                p.name
            );
            if out.stories.get(&f.id).is_none_or(|c| c.evidence.len() < 3) {
                out.stories.insert(
                    f.id,
                    Card {
                        event: key(f),
                        title: format!("{days}일 만에 다시"),
                        text: two,
                        evidence: vec![a.f.id, f.id],
                        lines: vec![line(
                            f,
                            "secondhalf",
                            "후반전부터 진짜",
                            format!("{} 벤치에 있으면 이제 상대가 더 긴장하겠는데요?", p.name),
                        )],
                    },
                );
            }
        }
    }
    out
}

pub fn observe(dir: &Path, folder: &Path, squad: &Squad, s: &Snapshot, started: u64) -> Board {
    let games = matches(s);
    if !games.is_empty() {
        // Only a committed journal may supply a quote, alias or first-fan post.
        if let Ok(board) = journal::record(dir, folder, squad, s, &games, started) {
            return board;
        }
    }
    analyse(&games)
}
