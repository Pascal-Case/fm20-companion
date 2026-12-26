//! Select evidence from the complete fixture, before choosing a speaker.
//! A minute identifies an interval, not the order of simultaneous events.
use super::*;
use crate::fixtures::Appearance;
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Kind {
    Early,
    Bench,
    Rotation,
    Creator,
    Late,
    Impact,
    Finishing,
    Shape,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub(super) struct Topic {
    pub kind: Kind,
    pub uid: u32,
    pub name: String,
    pub title: String,
    pub fact: String,
    pub before: Option<String>,
    pub source: Option<u32>,
}

impl Topic {
    fn new(
        kind: Kind,
        player: Option<&Appearance>,
        title: impl Into<String>,
        fact: String,
    ) -> Self {
        Self {
            kind,
            uid: player.map_or(0, |p| p.uid),
            name: player.map_or_else(String::new, |p| p.name.clone()),
            title: title.into(),
            fact,
            before: None,
            source: None,
        }
    }
    fn compared(mut self, g: &Fixture, text: String) -> Self {
        self.before = Some(text);
        self.source = Some(g.id);
        self
    }
    pub fn subject(&self) -> &'static str {
        match self.kind {
            Kind::Early | Kind::Bench | Kind::Impact => "기용",
            Kind::Rotation => "선발 변화",
            Kind::Creator => "기회 창출",
            Kind::Late | Kind::Finishing => "결정력",
            Kind::Shape => "대형 변화",
        }
    }
    pub fn interest(&self) -> &'static [&'static str] {
        match self.kind {
            Kind::Early => &["이른 교체", "일찍", "교체", "교체 시점"],
            Kind::Bench | Kind::Impact => &["선발", "후보", "벤치", "기회"],
            Kind::Rotation => &["조합", "로테이션", "체력", "선발"],
            Kind::Creator => &["패스", "키패스", "창조", "도움"],
            Kind::Late => &["늦은 득점", "마지막", "결승골"],
            Kind::Finishing => &["슈팅", "골대", "결정력"],
            Kind::Shape => &["전술", "포메이션", "대형"],
        }
    }
}

fn valid(f: &Fixture) -> bool {
    let mut ids = HashSet::new();
    f.us < 2
        && f.id > 0
        && f.sides[0].id != f.sides[1].id
        && f.lineup.iter().filter(|a| a.started).count() == 11
        && f.lineup.iter().all(|p| {
            p.uid > 0
                && ids.insert(p.uid)
                && (!(p.started || p.goals > 0 || p.assists > 0) || p.played)
        })
}
fn labels(f: &Fixture, p: &Appearance) -> String {
    if f.lineup.iter().filter(|x| x.name == p.name).count() > 1
        && let Some(slot) = &p.starting_slot
    {
        return format!("{} ({slot})", p.name);
    }
    p.name.clone()
}
fn minute(m: u8, a: u8) -> String {
    if a > 0 {
        format!("{m}+{a}′")
    } else {
        format!("{m}′")
    }
}
fn previous<'a>(ctx: &edition::Context<'a>, f: &Fixture) -> Vec<&'a Fixture> {
    let mut prev: Vec<_> = ctx
        .games
        .iter()
        .copied()
        .filter(|p| {
            p.us < 2 && p.sides[p.us].id == f.sides[f.us].id && p.date < f.date && competitive(p)
        })
        .collect();
    prev.sort_by(|a, b| b.date.cmp(&a.date));
    prev
}
fn early(f: &Fixture, p: &Appearance) -> Option<(u8, String)> {
    let off = p.off_minute?;
    if !p.started
        || off == 0
        || off >= 45
        || p.goals == 0
        || p.detail.as_ref()?.red_cards != 0
        || !f
            .lineup
            .iter()
            .any(|a| a.played && !a.started && a.on_minute == Some(off))
    {
        return None;
    }
    let mut times: Vec<_> = f
        .goals
        .iter()
        .filter(|g| g.side as usize == f.us && g.scorer_uid == Some(p.uid))
        .map(|g| (g.minute, g.added))
        .collect();
    if times.len() != p.goals as usize || times.iter().any(|(m, a)| *a > 0 || *m >= off) {
        return None;
    }
    times.sort_unstable();
    Some((
        off,
        times
            .into_iter()
            .map(|(m, a)| minute(m, a))
            .collect::<Vec<_>>()
            .join("·"),
    ))
}
fn changes(a: &Fixture, b: &Fixture) -> usize {
    a.lineup
        .iter()
        .filter(|p| p.started && !b.lineup.iter().any(|q| q.uid == p.uid && q.started))
        .count()
}

pub(super) fn fixture<'a>(ctx: &edition::Context<'a>, e: &Event) -> Option<&'a Fixture> {
    if ctx.version <= 0 || e.game.is_none() {
        return None;
    }
    let game = e.game.as_ref()?;
    let mut list = ctx.games.iter().copied().filter(|f| {
        f.us < 2
            && f.date == e.date
            && Event::fixture(f).key == e.key
            && game.home == (f.us == 0)
            && f.sides[f.us].name == e.club
            && f.sides[1 - f.us].name == game.opponent
            && f.sides[f.us].club_uid == e.logo
            && f.sides[1 - f.us].club_uid == game.opponent_logo
    });
    let f = list.next()?;
    (list.next().is_none() && valid(f) && ctx.games.iter().filter(|g| g.id == f.id).count() == 1)
        .then_some(f)
}

pub(super) fn other_meeting<'a>(ctx: &edition::Context<'a>, f: &Fixture) -> Option<&'a Fixture> {
    let them = &f.sides[1 - f.us];
    if them.id == 0 || !competitive(f) {
        return None;
    }
    let list = previous(ctx, f);
    let last = list.iter().find(|m| {
        let team = &m.sides[1 - m.us];
        team.id == them.id && team.club_uid == them.club_uid && team.name == them.name
    })?;
    (list.iter().filter(|m| m.date == last.date).count() == 1).then_some(*last)
}

pub(super) fn select(
    ctx: &edition::Context<'_>,
    f: &Fixture,
    prior: &[Thread],
    ballot: Option<&polls::Ballot>,
) -> Vec<Topic> {
    if !valid(f) || !competitive(f) {
        return Vec::new();
    }
    let prev = previous(ctx, f);
    let us = &f.sides[f.us];
    let complete = ctx
        .snapshot
        .and_then(|s| s.history.as_ref())
        .is_none_or(|h| h.skipped == 0)
        && ctx.games.iter().filter(|m| m.date == f.date).count() == 1;
    let consecutive = complete
        && prev
            .first()
            .is_some_and(|g| valid(g) && prev.get(1).is_none_or(|n| n.date != g.date));
    let mut list = vec![];
    let exact = crate::terraces::scorers(f).is_some();
    let mut goals = f.goals.iter().collect::<Vec<_>>();
    goals.sort_by_key(|g| (g.minute, g.added));
    let mut score = [0u8; 2];
    for g in goals.iter().filter(|_| exact) {
        let side = g.side as usize;
        let level = score[0] == score[1];
        score[side] += 1;
        if side != f.us
            || g.minute < 85
            || goals
                .iter()
                .filter(|q| (q.minute, q.added) == (g.minute, g.added))
                .count()
                != 1
        {
            continue;
        }
        let equal = score[0] == score[1];
        if !level && !equal {
            continue;
        }
        if let Some(p) = f.lineup.iter().find(|p| Some(p.uid) == g.scorer_uid) {
            let result = if equal { "동점" } else { "앞서가는 골" };
            list.push(Topic::new(
                Kind::Late,
                Some(p),
                format!("{}의 막판 한 방", labels(f, p)),
                format!(
                    "{} {} · {}–{}",
                    minute(g.minute, g.added),
                    result,
                    score[f.us],
                    score[1 - f.us]
                ),
            ));
        }
    }
    let mut shots: Vec<_> = f
        .lineup
        .iter()
        .filter(|p| p.played && p.shots >= 3 && p.goals == 0)
        .collect();
    shots.sort_by_key(|p| std::cmp::Reverse(p.shots));
    for p in f.lineup.iter().filter(|p| !p.name.trim().is_empty()) {
        let name = labels(f, p);
        if exact && let Some((off, times)) = early(f, p) {
            let old = prev
                .iter()
                .take(8)
                .filter(|g| {
                    complete && valid(g) && prev.iter().filter(|p| p.date == g.date).count() == 1
                })
                .find_map(|g| {
                    let q = g
                        .lineup
                        .iter()
                        .find(|q| q.uid == p.uid && q.name == p.name)?;
                    crate::terraces::scorers(g)?;
                    let (m, goals) = early(g, q)?;
                    Some((
                        *g,
                        format!(
                            "{} {}전 · {goals} 득점 → {m}′ 교체",
                            g.date,
                            g.sides[1 - g.us].name
                        ),
                    ))
                });
            if p.goals >= 2 || old.is_some() {
                let mut fact = format!("{times} 득점 → {off}′ 교체 아웃");
                if let Some(g) = goals
                    .iter()
                    .find(|g| g.minute > off && g.minute - off <= 10)
                {
                    fact.push_str(&format!(
                        " → {} {} 득점",
                        minute(g.minute, g.added),
                        f.sides[g.side as usize].name
                    ));
                }
                let mut t = Topic::new(
                    Kind::Early,
                    Some(p),
                    format!("{name}, 전반에 벌써 교체?"),
                    fact,
                );
                if let Some((old, text)) = old {
                    t = t.compared(old, text)
                }
                list.push(t);
            }
        }
        if !p.started
            && consecutive
            && let Some(old) = prev[0]
                .lineup
                .iter()
                .find(|q| q.uid == p.uid && q.name == p.name && q.played)
        {
            let n = old.goals.saturating_add(old.assists);
            if (n >= 4 || n == 3 && ballot.is_some_and(|b| b.xi.contains(&p.uid)))
                && n <= prev[0].sides[prev[0].us].score
            {
                let used = match (p.played, p.on_minute) {
                    (true, Some(m)) => format!(" · {m}′ 투입"),
                    _ => String::new(),
                };
                list.push(
                    Topic::new(
                        Kind::Bench,
                        Some(p),
                        format!("{name}, 이번엔 벤치"),
                        format!(
                            "직전 공식전 {}골 {}도움 → 선발 제외{used}",
                            old.goals, old.assists
                        ),
                    )
                    .compared(
                        prev[0],
                        format!(
                            "{} {}전 · {}골 {}도움",
                            prev[0].date,
                            prev[0].sides[1 - prev[0].us].name,
                            old.goals,
                            old.assists
                        ),
                    ),
                );
            }
        }
        if !p.played {
            continue;
        }
        if exact
            && !p.started
            && let Some(on) = p.on_minute
            && let Some(g) = goals
                .iter()
                .find(|g| g.side as usize == f.us && g.scorer_uid == Some(p.uid) && g.minute > on)
        {
            list.push(Topic::new(
                Kind::Impact,
                Some(p),
                format!("{name}, 벤치에서 골까지"),
                format!("{on}′ 투입 → {} 득점", minute(g.minute, g.added)),
            ));
        }
        if let Some(stats) = &p.detail {
            if stats.key_passes >= 4 && p.goals == 0 && p.assists == 0 && us.score <= 1 {
                let mut fact = format!("키패스 {}회 · 0골 0도움", stats.key_passes);
                if let [a, b, ..] = shots.as_slice()
                    && a.uid != p.uid
                    && b.uid != p.uid
                {
                    fact.push_str(&format!(
                        " · {}·{} 합계 {}슈팅 무득점",
                        a.name,
                        b.name,
                        u16::from(a.shots) + u16::from(b.shots)
                    ));
                }
                list.push(Topic::new(
                    Kind::Creator,
                    Some(p),
                    format!("{name}, 도움 없이도 빛났을까?"),
                    fact,
                ));
            }
            if p.goals == 0
                && p.shots >= 5
                && stats.woodwork > 0
                && stats.woodwork <= p.shots
                && us.score <= 1
            {
                list.push(Topic::new(
                    Kind::Finishing,
                    Some(p),
                    format!("{name}의 마무리, 어떻게 봤나요?"),
                    format!("슈팅 {}회 · 골대 {}회 · 무득점", p.shots, stats.woodwork),
                ));
            }
        }
    }
    if consecutive
        && prev.len() >= 9
        && prev[..9]
            .iter()
            .all(|g| valid(g) && budget::year(&g.date) == budget::year(&f.date))
        && prev[..9].windows(2).all(|a| a[0].date != a[1].date)
    {
        let mut counts = prev[..9]
            .windows(2)
            .map(|a| changes(a[0], a[1]))
            .collect::<Vec<_>>();
        counts.sort_unstable();
        let med = (counts[3] + counts[4]) as f32 / 2.0;
        let now = changes(f, prev[0]);
        if (med - now as f32).abs() >= 4.0 {
            let title = if med > now as f32 {
                "이번에는 선발을 꽤 유지했네요"
            } else {
                "이번에는 선발을 대폭 바꿨네요"
            };
            list.push(Topic::new(
                Kind::Rotation,
                None,
                title,
                format!("직전 공식전과 선발 {now}명 변경 · 앞선 8회 중앙값 {med}명"),
            ));
        }
    }
    let shape = &f.formations[f.us];
    if exact
        && shape.reconciled
        && !shape.missing_period_records
        && shape.cut.is_none()
        && let (Some(start), Some(end), Some(change)) =
            (&shape.opening, &shape.closing, shape.changes.last())
        && end == &change.shape
        && start.name != end.name
        && shape.changes.len() == 1
        && let Some(m) = change.minute
        && m > 0
        && goals.iter().all(|g| g.minute.abs_diff(m) > 1)
    {
        list.push(Topic::new(
            Kind::Shape,
            None,
            "경기 중 달라진 대형",
            format!(
                "{} → {} · {} 무렵",
                start.name,
                end.name,
                minute(m, change.added)
            ),
        ));
    }
    let recent = prior
        .iter()
        .rev()
        .filter(|t| t.event.date < f.date)
        .filter_map(|t| t.edition.as_ref()?.community.as_ref()?.topics.first())
        .take(3)
        .collect::<Vec<_>>();
    list.retain(|t| recent.iter().filter(|p| p.kind == t.kind).count() < 2);
    list.sort_by_key(|t| {
        (
            match t.kind {
                Kind::Early => 0,
                Kind::Bench => 1,
                Kind::Rotation => 2,
                Kind::Late => 3,
                Kind::Creator => 4,
                Kind::Impact => 5,
                Kind::Finishing => 6,
                Kind::Shape => 7,
            },
            !ballot.is_some_and(|b| b.candidates.contains(&t.uid)),
            t.uid,
        )
    });
    if let Some(first) = list.first().cloned() {
        let mut out = vec![first.clone()];
        if let Some(second) = list
            .into_iter()
            .find(|t| t.kind != first.kind && t.uid != first.uid)
        {
            out.push(second)
        }
        out
    } else {
        list
    }
}
