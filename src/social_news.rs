//! Independent fictional reporters. Predictions use only data known at publication.
use super::{Batch, Event, Fixture, Player, Post, Snapshot, Thread, iso};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum Story {
    Lineup {
        kickoff: String,
        slots: Vec<String>,
        contest: usize,
        alternative: Option<Player>,
    },
    Rumour {
        games: usize,
        starts: usize,
    },
    Manager {
        form: Vec<char>,
        mood: Mood,
    },
}

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub(super) enum Mood {
    Backed,
    Divided,
    Out,
}

impl Story {
    pub fn author(&self) -> &'static str {
        match self {
            Self::Lineup { .. } => "teamdesk",
            Self::Rumour { .. } => "marketdesk",
            Self::Manager { .. } => "clubcolumn",
        }
    }
    pub fn subject(&self) -> String {
        match self {
            Self::Lineup { kickoff, .. } => format!("{} 예상 선발", &kickoff[5..]),
            Self::Rumour { .. } => "이적설 · 미확인".into(),
            Self::Manager { .. } => "감독을 향한 팬 여론".into(),
        }
    }
    pub fn facts(&self, e: &Event) -> Value {
        match self {
            Self::Lineup {
                kickoff,
                slots,
                contest,
                alternative,
            } => json!({
                "predicted_only":kickoff,"xi":slots.iter().zip(&e.players).map(|(s,p)|(s,&p.name)).collect::<Vec<_>>(),
                "debate":e.players[*contest].name,"alternative":alternative.as_ref().map(|p|&p.name),
                "rule":"최근 선발을 토대로 한 예상이다. 선발 유지와 교체 주장을 맞세워라. 다음 상대와 감독 의중은 모른다."}),
            Self::Rumour { games, starts } => {
                json!({"speculation":e.players[0].name,"recent_games":games,"starts":starts,
                "rule":"가상 이적설이다. 임대나 이적 가능성을 가정으로만 논하고 접촉, 제안, 구단, 본인 의사를 만들어내지 않는다."})
            }
            Self::Manager { form, mood } => json!({"form_oldest_first":form,"fan_mood":mood,
                "rule":"최근 공식전으로 감독을 평가한다. out이면 경질론과 유임론이 논쟁한다. backed면 지지 위주, divided면 비판과 옹호를 섞는다. 실제 경질, 구단 결정, 여론조사 결과를 꾸미지 않는다."}),
        }
    }
}

// Day offsets cross the new year without relying on the machine's calendar.
fn day(save: &Snapshot, offset: i32) -> Option<String> {
    let mut y = save.year;
    let mut n = i32::from(save.day_code) + offset;
    if n < 1 {
        y -= 1;
        n += i32::from(crate::management::year_days(y))
    }
    if n > i32::from(crate::management::year_days(y)) {
        n -= i32::from(crate::management::year_days(y));
        y += 1
    }
    iso(y, n as u16)
}

fn fixture_day(save: &Snapshot, games: &[&Fixture]) -> Option<String> {
    let weeks = &save.management.as_ref()?.training.as_ref()?.weeks;
    for offset in 0..=5 {
        let date = day(save, offset)?;
        if games.iter().any(|f| f.date == date) {
            continue;
        }
        for i in 0..7 {
            let start = day(save, offset - i)?;
            if weeks.iter().any(|w| {
                w.start == start && w.sessions[i as usize].iter().any(|&c| matches!(c, 13 | 14))
            }) {
                return Some(date);
            }
        }
    }
    None
}

fn player(p: &crate::savegame::Player) -> Player {
    Player {
        uid: p.uid,
        name: p.name.clone(),
        goals: 0,
        assists: 0,
    }
}
type Squad<'a> = HashMap<u32, &'a crate::savegame::Player>;

// Preserve the shape of the latest complete XI. Each slot votes independently,
// with recent starts weighted higher and no player allowed to occupy two slots.
fn predicted(
    games: &[&Fixture],
    squad: &Squad<'_>,
    kickoff: String,
) -> Option<(Story, Vec<Player>)> {
    let starters = |f: &Fixture| {
        f.lineup
            .iter()
            .filter(|p| p.started && p.starting_slot.is_some())
            .count()
    };
    let template = games.iter().find(|f| starters(f) == 11)?;
    let slots: Vec<_> = template
        .lineup
        .iter()
        .filter(|p| p.started)
        .filter_map(|p| p.starting_slot.clone())
        .collect();
    let mut players = vec![];
    let mut used = HashSet::new();
    let mut challengers = vec![];
    for (idx, slot) in slots.iter().enumerate() {
        let mut weights = HashMap::<u32, usize>::new();
        for (n, f) in games.iter().take(8).enumerate() {
            for p in f.lineup.iter().filter(|p| {
                p.started && p.starting_slot.as_ref() == Some(slot) && squad.contains_key(&p.uid)
            }) {
                *weights.entry(p.uid).or_default() += 8 - n;
            }
        }
        let mut order: Vec<_> = weights
            .into_iter()
            .filter(|(id, _)| !used.contains(id))
            .collect();
        order.sort_by_key(|&(id, score)| (std::cmp::Reverse(score), id));
        let &(id, score) = order.first()?;
        players.push(player(squad[&id]));
        used.insert(id);
        for &(other, s) in order.iter().skip(1) {
            challengers.push((score - s, idx, other))
        }
    }
    challengers.sort_unstable();
    let (contest, alternative) = challengers
        .into_iter()
        .find(|(_, _, id)| !used.contains(id))
        .map_or((10, None), |(_, idx, id)| (idx, Some(player(squad[&id]))));
    Some((
        Story::Lineup {
            kickoff,
            slots,
            contest,
            alternative,
        },
        players,
    ))
}

pub(super) fn mood(form: &[char]) -> Mood {
    let losses = form.iter().filter(|&&x| x == 'L').count();
    let wins = form.iter().filter(|&&x| x == 'W').count();
    if losses >= 3 || (form.len() >= 4 && wins == 0 && losses >= 2) {
        Mood::Out
    } else if losses >= 2 || wins * 2 < form.len() {
        Mood::Divided
    } else {
        Mood::Backed
    }
}

pub(crate) fn competitive(f: &Fixture) -> bool {
    let name = f.competition.to_lowercase();
    ![
        "친선",
        "테스트모니얼",
        "기념 경기",
        "friendly",
        "testimonial",
    ]
    .iter()
    .any(|s| name.contains(s))
}

pub(super) fn append(save: &Snapshot, club: u32, today: &str, start: &str, list: &mut Vec<Event>) {
    let mut games: Vec<_> = save
        .history
        .iter()
        .flat_map(|h| &h.matches)
        .filter(|f| f.us < 2 && f.sides[f.us].id == club && f.date.as_str() <= today)
        .collect();
    games.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| b.id.cmp(&a.id)));
    let Some(latest) = games.first() else { return };
    let us = &latest.sides[latest.us];
    let squad: Squad<'_> = save
        .players
        .iter()
        .filter(|p| p.team_id == club)
        .map(|p| (p.uid, p))
        .collect();
    let story = |key: String, story: Story, players: Vec<Player>| Event {
        key,
        date: today.into(),
        club: us.name.clone(),
        logo: us.club_uid,
        game: None,
        transfer: None,
        players,
        sessions: vec![],
        recovery: 0,
        story: Some(story),
    };
    if let Some(kickoff) = fixture_day(save, &games)
        && let Some((preview, xi)) = predicted(&games, &squad, kickoff.clone())
    {
        list.push(story(format!("{today}-v-{kickoff}"), preview, xi));
    }
    let recent: Vec<_> = games
        .iter()
        .filter(|f| !f.lineup.is_empty() && f.date.as_str() >= start)
        .take(6)
        .collect();
    if matches!(&today[5..7], "07" | "08" | "01") && recent.len() >= 3 {
        // A speculation piece per week, restricted to current players actually in recent squads.
        let week = (save.day_code - 1) / 7;
        let mut options: Vec<_> = squad
            .values()
            .filter_map(|p| {
                let selected: Vec<_> = recent
                    .iter()
                    .filter_map(|f| f.lineup.iter().find(|a| a.uid == p.uid))
                    .collect();
                let starts = selected.iter().filter(|p| p.started).count();
                let just_signed = list.iter().any(|e| {
                    e.transfer.is_some()
                        && e.players.first().is_some_and(|a| a.uid == p.uid)
                        && e.date >= recent.last().unwrap().date
                });
                (selected.len() >= 2 && starts * 3 <= recent.len() && !just_signed)
                    .then_some((starts, p.uid))
            })
            .collect();
        options.sort_unstable();
        if !options.is_empty() {
            let (starts, id) = options[week as usize % options.len().min(4)];
            list.push(story(
                format!("{today}-u-{}-{week:02}", save.year),
                Story::Rumour {
                    games: recent.len(),
                    starts,
                },
                vec![player(squad[&id])],
            ));
        }
    }
    let official: Vec<_> = games
        .iter()
        .filter(|f| f.date.as_str() >= start && competitive(f))
        .collect();
    if let Some(last) = official.first()
        && !last.lineup.is_empty()
    {
        let form: Vec<_> = official
            .iter()
            .take(6)
            .rev()
            .map(
                |f| match f.sides[f.us].score.cmp(&f.sides[1 - f.us].score) {
                    std::cmp::Ordering::Greater => 'W',
                    std::cmp::Ordering::Equal => 'D',
                    _ => 'L',
                },
            )
            .collect();
        let current = &form[form.len().saturating_sub(5)..];
        let rating = mood(current);
        if official.len() <= 2
            || official.len() % 5 == 0
            || rating != mood(&form[..form.len() - 1])
            || rating == Mood::Out
        {
            list.push(story(
                format!("{today}-s-{}", last.id),
                Story::Manager {
                    form: current.to_vec(),
                    mood: rating,
                },
                vec![],
            ));
        }
    }
    list.sort_by(|a, b| a.key.cmp(&b.key));
}

fn post(author: &str, text: String, reply: bool, parent: Option<usize>) -> Post {
    Post {
        quote: None,
        author: author.into(),
        reply,
        parent,
        text,
        recall: None,
    }
}

pub(super) fn local(event: Event) -> Thread {
    let (caption, fan, opening, other, counter, answer) = match event.story.as_ref().unwrap() {
        Story::Lineup {
            contest,
            alternative,
            slots,
            ..
        } => {
            let starter = &event.players[*contest].name;
            let slot = &slots[*contest];
            let challenger = alternative
                .as_ref()
                .map_or_else(|| "벤치 멤버".to_owned(), |p| p.name.clone());
            (
                format!(
                    "다음 경기 예상 선발입니다. 최근 선발 기록을 보면 {slot} 자리는 {starter} 쪽으로 기웁니다. 여러분의 선택은요?"
                ),
                "paperplane",
                format!(
                    "내 전술판엔 {starter} 그대로. 이 자리까지 바꾸면 옆 선수랑 합은 언제 맞춰요?"
                ),
                "rotationlab",
                format!("전 {challenger} 쪽이요. 선발 기회가 있어야 호흡도 맞춰 보죠."),
                format!(
                    "그럼 전반은 {starter}, 후반에 바꿔 보는 건 어때요? 두 조합을 다 볼 수 있잖아요."
                ),
            )
        }
        Story::Rumour { games, starts } => {
            let name = &event.players[0].name;
            (format!("최근 {games}경기 선발 {starts}회인 {name}. 출전 시간을 찾아 임대나 이적을 택할 가능성은 어떨까요? 확인된 제안은 없습니다."),
            "footnotes",format!("{name} 선발 횟수만으로 떠난다고 볼 수는 없죠. 지금은 어디까지나 추측입니다."),
            "loanwatch","나간다고 단정하진 않아요. 그래도 벤치에 앉기보다 임대로 꾸준히 뛰는 게 낫지 않을까요?".into(),
            "출전 기회가 보장된다면요. 다른 팀 벤치로 옮기는 건 의미가 없을 테니까요.".into())
        }
        Story::Manager { form, mood } => {
            let count = |c: char| form.iter().filter(|&&v| v == c).count();
            let record = format!(
                "최근 공식전 {}승 {}무 {}패",
                count('W'),
                count('D'),
                count('L')
            );
            let (topic, a, b, c) = match mood {
                Mood::Out => (
                    "경질론이 고개를 드는 지금, 교체와 유임 중 어느 쪽입니까?",
                    "이제 감독 바꿔야지. 매번 다음 경기까지만 보자고 할 거야?",
                    "당장 바꿔서 누가 수습하는데? 난 일단 선발부터 바꿔 보자는 쪽이야.",
                    "선발 바꿔서 반등하면 인정할게. 또 같은 결과면 그땐 결단 내려야지.",
                ),
                Mood::Divided => (
                    "감독에게 더 시간을 줘야 할까요?",
                    "지금처럼 가면 감독 책임도 물어야죠. 다음 경기엔 뭐가 달라질까요?",
                    "결과가 아쉽다고 감독부터 바꿀 순 없죠. 선수 조합을 더 찾아볼 만해요.",
                    "그럼 다음 경기엔 최소한 선발 변화는 보고 싶네요.",
                ),
                Mood::Backed => (
                    "지금의 감독 체제를 지지하는 이유는 무엇인가요?",
                    "이 성적이면 감독한테 힘 실어 줘야지. 난 지금처럼 갔으면 좋겠어.",
                    "나도 유임 쪽인데 주전만 믿다 일정 몰리면 어쩌려고?",
                    "그건 동의해. 이번에 후보들한테 기회 주는지도 같이 보자.",
                ),
            };
            (
                format!("{record}. {topic}"),
                if *mood == Mood::Backed {
                    "keepfaith"
                } else {
                    "resetbench"
                },
                a.into(),
                if *mood == Mood::Backed {
                    "benchview"
                } else {
                    "keepfaith"
                },
                b.into(),
                c.into(),
            )
        }
    };
    let posts = vec![
        post(fan, opening, false, None),
        post(other, counter, false, Some(0)),
        post(fan, answer, false, Some(1)),
    ];
    Thread {
        edition: None,
        follow: None,
        event,
        local: Batch {
            caption,
            posts,
            usage: None,
        },
        earlier: vec![],
        extra: None,
    }
}

// A match column and visiting supporter thread remain available in local mode,
// including when opening older seasons' original posts.
pub(super) fn match_column(t: &mut Thread) {
    let Some(g) = &t.event.game else { return };
    let posts = &mut t.local.posts;
    if posts.iter().any(|p| p.author == "pressbox") {
        return;
    }
    let reporter = format!(
        "{}–{}로 끝난 {}전. 슈팅은 {} 대 {}였습니다. {}",
        g.scored,
        g.conceded,
        g.opponent,
        g.shots,
        g.against,
        if g.scored > g.conceded && g.conceded == 0 {
            "득점과 무실점을 함께 챙겼습니다."
        } else if g.scored <= g.conceded && g.shots > g.against {
            "슈팅 우위를 승리로 연결하지 못했습니다."
        } else if g.scored == g.conceded {
            "승부를 가리지 못했습니다."
        } else {
            "다음 경기의 선발 변화가 관전 포인트입니다."
        }
    );
    posts.push(post("pressbox", reporter, false, None));
    let opponent = match g.opponent.as_str() {
        "아스널" | "아스날" | "Arsenal" => Some("cannonseat"),
        "토트넘" | "Tottenham" => Some("lilywhite"),
        "리버풀" | "Liverpool" => Some("kopvisitor"),
        "맨유" | "Manchester United" => Some("trafford"),
        _ => None,
    };
    let id = t.event.key.bytes().map(usize::from).sum::<usize>() % 8;
    let visitor = opponent.unwrap_or(super::FANS[super::accounts::HOME + id].handle);
    let (remark, reply) = if g.scored >= 4 && opponent.is_some() && g.conceded == 0 {
        (
            format!(
                "우리 팀 슈팅이 {}개인데 너희 득점이 {}골이네. 오늘은 할 말 없다. 다음엔 꼭 갚는다.",
                g.against, g.scored
            ),
            format!(
                "다음 얘기는 다음에 하자 ㅋㅋ 오늘은 {} 대 0 전광판만 보고 있을래.",
                g.scored
            ),
        )
    } else if g.scored > g.conceded && g.shots > g.scored.saturating_mul(15) {
        (
            format!(
                "{} 상대로 {}번이나 찼는데 {}골이면 기뻐하기만 할 일은 아닌데?",
                g.opponent, g.shots, g.scored
            ),
            format!(
                "마무리는 아쉽지. 근데 우리도 슈팅 {}개밖에 안 내줬어. 수비는 칭찬 좀 해 줘.",
                g.against
            ),
        )
    } else if g.scored > g.conceded && g.scored == 1 {
        (
            format!("{}전 한 골 차면 마지막까지 마음 졸였겠는데?", g.opponent),
            "심장 열 번은 떨어진 듯 ㅋㅋ 그래도 이 한 골이 그렇게 좋더라.".into(),
        )
    } else if g.scored > g.conceded && t.event.players.first().is_some_and(|p| p.goals >= 3) {
        let p = &t.event.players[0];
        (
            format!(
                "{} 혼자 {}골이라고? 우리 만날 땐 좀 쉬었으면 좋겠네.",
                p.name, p.goals
            ),
            format!(
                "그건 너희 감독한테 물어봐야지 ㅋㅋ {} 막을 방법 찾아 오겠대?",
                p.name
            ),
        )
    } else if g.scored > g.conceded {
        (
            format!(
                "{}골은 인정. 그래도 다음에 만날 때는 이렇게 쉽게 안 풀릴걸?",
                g.scored
            ),
            format!(
                "그럼 다음에도 지켜봐 줘 ㅋㅋ 오늘은 {}전 승리 좀 즐길게.",
                g.opponent
            ),
        )
    } else if g.scored == g.conceded {
        (
            "비겼는데 여기 팬들은 이 결과에 만족해?".into(),
            "한 골이 아쉽지. 그래도 다음번에 웃으면 되잖아.".into(),
        )
    } else {
        (
            format!(
                "{}한테 {}골을 내줬네. 다음 경기 수비는 그대로 가도 되려나?",
                g.opponent, g.conceded
            ),
            "그건 나도 궁금하다. 다음엔 무실점으로 이 글 다시 보러 올게.".into(),
        )
    };
    let parent = posts.len();
    posts.push(post(visitor, remark, false, None));
    posts.push(post("endstand", reply, false, Some(parent)));
}
