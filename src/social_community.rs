//! Fan opinions and the opposing end are local, frozen parts of a single match.
use super::*;
use match_topics::{Kind, Topic};
use settings::{Settings, hash};

#[derive(Serialize, Deserialize, Debug)]
pub(super) struct Guest {
    pub handle: String,
    pub name: String,
    pub text: String,
    pub parent: Option<usize>,
}
#[derive(Serialize, Deserialize, Debug)]
pub(super) struct View {
    pub index: usize,
    pub stance: i8,
    pub nickname: Option<String>,
    pub up: usize,
    pub turnout: usize,
    #[serde(skip)]
    pub votes: Vec<(String, i8)>,
}
#[derive(Serialize, Deserialize, Debug)]
pub(super) struct Card {
    pub rule: u8,
    pub fixture: u32,
    pub opponent: u32,
    pub prediction: Option<String>,
    pub official: bool,
    pub topics: Vec<Topic>,
    pub visitors: Vec<Guest>,
    pub opinions: Vec<View>,
    pub primary: Option<usize>,
    pub popular: bool,
    pub minority: Option<usize>,
    pub meme: Option<String>,
}

pub(super) fn guest_count(cfg: &Settings, size: usize) -> usize {
    let n = size.min(cfg.pool().len());
    if n < 2 || cfg.rivals == 0 {
        return 0;
    }
    (n * usize::from(cfg.rivals))
        .div_ceil(100)
        .min(3)
        .min(n / 2)
}

fn previous_score(desk: &edition::Desk<'_>, f: &Fixture) -> Option<(String, u8, u8)> {
    if let Some(p) = match_topics::other_meeting(desk.ctx, f) {
        return Some((p.date.clone(), p.sides[1 - p.us].score, p.sides[p.us].score));
    }
    let team = &f.sides[1 - f.us];
    if !competitive(f) || team.id == 0 {
        return None;
    }
    // Search beyond the rolling save history. Only use the same opponent
    // from earlier verified versions of this branch, never a future rematch.
    let mut query = desk
        .db
        .prepare(
            "SELECT body FROM threads WHERE scope=? AND date<?
        AND json_extract(body,'$.edition.version') BETWEEN 1 AND ?
        AND json_extract(body,'$.edition.community.official')=1
        AND json_extract(body,'$.edition.community.opponent')=? ORDER BY date DESC LIMIT 2",
        )
        .ok()?;
    let mut rows = query
        .query(params![desk.scope, f.date, desk.ctx.version - 1, team.id])
        .ok()?;
    let load = |row: &rusqlite::Row<'_>| {
        serde_json::from_str::<Thread>(&row.get::<_, String>(0).ok()?).ok()
    };
    let last = load(rows.next().ok()??)?.event;
    if let Some(other) = rows.next().ok()?
        && load(other)?.event.date == last.date
    {
        return None;
    }
    let g = last.game?;
    (g.opponent_logo == team.club_uid && g.opponent == team.name)
        .then_some((last.date, g.conceded, g.scored))
}

fn visiting(desk: &edition::Desk<'_>, f: &Fixture, e: &Event, t: Option<&Topic>) -> Vec<Guest> {
    let cfg = desk.cfg;
    let count = guest_count(cfg, desk.size(e));
    if count == 0 {
        return vec![];
    }
    let them = &f.sides[1 - f.us];
    let us = &f.sides[f.us];
    let team = if them.id > 0 {
        format!("team{}_{}", them.id, them.club_uid.unwrap_or_default())
    } else {
        format!("match{}", f.id)
    };
    let seed = hash(&format!("{}/{}", desk.scope, team));
    let turn = hash(&e.key);
    let lead = match t.map(|x| x.kind) {
        Some(Kind::Early) => format!(
            "{} 상대로 그렇게 고생했는데, 결국 빼 준 건 저쪽 벤치네.",
            t.unwrap().name
        ),
        Some(Kind::Late) if them.score < us.score => {
            "끝이 보였는데 거기서 놓치다니. 오늘 잠은 다 잤다.".into()
        }
        Some(Kind::Impact) => format!(
            "벤치에서 나온 {}한테 골까지 내준 게 아쉽네요.",
            t.unwrap().name
        ),
        Some(Kind::Bench) => format!(
            "{} 빠진 선발표 보고 우리한테 기회라고 생각했는데.",
            t.unwrap().name
        ),
        _ if them.score > us.score => format!(
            "{} 상대로 {}골! 오늘은 우리 얘기 좀 합시다.",
            us.name, them.score
        ),
        _ if them.score == us.score => format!(
            "{}전 {}–{}. 이 정도면 잘 버틴 거야, 아니면 놓친 거야?",
            us.name, them.score, us.score
        ),
        _ if them.shots > us.shots => format!(
            "우리가 슈팅은 {} 대 {}로 앞섰는데 결과가 이렇다니.",
            them.shots, us.shots
        ),
        _ => format!(
            "{}한테 {}골이나 내줬네. 우리 수비에서 어디부터 손봐야 할까?",
            us.name, us.score
        ),
    };
    let ours = f
        .goals
        .iter()
        .filter(|g| g.side as usize != f.us)
        .min_by_key(|g| (g.minute, g.added));
    let own = if let Some(g) = ours.filter(|_| crate::terraces::scorers(f).is_some()) {
        let at = if g.added > 0 {
            format!("{}+{}분", g.minute, g.added)
        } else {
            format!("{}분", g.minute)
        };
        if them.score < us.score {
            format!(
                "{at}에 한 골 넣을 땐 희망이 보였는데. 결국 {}실점이 너무 컸어.",
                us.score
            )
        } else {
            format!("난 {at}에 넣은 우리 골부터 다시 볼래. 그때가 제일 좋았어.")
        }
    } else if them.score == 0 {
        format!(
            "우리 슈팅 {}개로 한 골도 못 넣었어. 다음엔 누가 마무리할지부터 얘기하자.",
            them.shots
        )
    } else {
        format!(
            "우리도 슈팅 {}개에 {}골이야. 잘한 건 잘했다고 해 주자.",
            them.shots, them.score
        )
    };
    let memory = previous_score(desk, f).map(|(date, scored, conceded)| {
        format!(
            "{} 맞대결은 우리 기준 {}–{}였지. 오늘은 {}–{}네.",
            date, scored, conceded, them.score, us.score
        )
    });
    let mut lines = vec![lead, own];
    if let Some(memory) = memory {
        if count == 2 {
            lines[1].push(' ');
            lines[1].push_str(&memory)
        } else {
            lines.push(memory)
        }
    } else if count >= 3 {
        lines.push(format!(
            "다음 {}전엔 우리 선발을 얼마나 바꿔야 할까?",
            us.name
        ));
    }
    let names = [
        "골대 뒤",
        "원정길",
        "목도리",
        "매표소",
        "전술 노트",
        "낡은 유니폼",
        "토요일",
        "동네 펍",
    ];
    lines
        .into_iter()
        .take(count)
        .enumerate()
        .map(|(i, text)| {
            let id = (turn % 4 + i) % 4;
            let tone = match (seed % 4 + id) % 4 {
                0 => "내 생각엔 ",
                1 => "솔직히 ",
                2 => "다들 어떻게 봤어? ",
                _ => "",
            };
            Guest {
                parent: (i > 0 && cfg.depth > 0).then_some(0),
                handle: format!("stand_{team}_{id}"),
                name: format!("{} {}", them.name, names[(seed % 8 + id) % 8]),
                text: format!("{tone}{text}"),
            }
        })
        .collect()
}

// Opinions concern one named subject and one issue. A view about managing
// minutes never becomes a verdict about a player's finishing.
fn line(t: &Topic, n: usize, salt: usize) -> (i8, String, Option<String>) {
    let name = &t.name;
    let (stance, text) = match (t.kind, n) {
        (Kind::Early, 0)
            if t.fact.contains('·')
                && t.fact
                    .split(" 득점")
                    .next()
                    .is_some_and(|s| s.matches('′').count() == 2) =>
        {
            (
                1,
                format!(
                    "{name}, 해트트릭 하려면 대체 몇 분 안에 해야 돼? 한 골 더 노려 봐도 됐잖아."
                ),
            )
        }
        (Kind::Early, 0) => (
            1,
            format!("{name} 골까지 넣었는데 전반에 빼기엔 아깝지 않나? 난 더 보고 싶었어."),
        ),
        (Kind::Early, 1) => (
            -1,
            format!("나는 {name} 일찍 빼는 쪽. 다음 경기에도 얘가 필요하잖아."),
        ),
        (Kind::Early, 2) => (
            0,
            format!("{name} 교체가 맞았는지는 다음 선발까지 보고 판단할게요."),
        ),
        (Kind::Early, 3) => (
            1,
            format!("그래도 오늘 {name} 발끝이 좋을 때 조금만 더 맡겨 보지."),
        ),
        (Kind::Early, 4) => (
            -1,
            format!("오늘은 {name} 말고 다른 선수한테 시간 주는 게 더 좋았어요."),
        ),
        (Kind::Early, _) => (
            1,
            format!("나라면 {name} 후반까지 뒀다. 기회가 매번 오는 것도 아니고."),
        ),
        (Kind::Bench, 0) => (
            1,
            format!("직전 경기 보고 {name} 선발 확신했는데. 이 정도 활약하고도 벤치야?"),
        ),
        (Kind::Bench, 1) => (
            -1,
            format!("직전 활약은 인정해도 매번 {name}부터 선발표에 쓸 순 없죠."),
        ),
        (Kind::Bench, 2) => (0, format!("{name} 기용은 다음 경기까지 묶어서 볼래요.")),
        (Kind::Bench, 3) => (
            1,
            format!("다른 조합도 좋지만 {name} 잘할 때 한 번 더 써야지."),
        ),
        (Kind::Bench, 4) => (
            -1,
            format!("저는 {name} 교체 카드로 두는 게 더 무서운데요."),
        ),
        (Kind::Bench, _) => (1, format!("다음 명단에는 {name} 이름부터 넣고 시작합시다.")),
        (Kind::Rotation, 0) => (
            1,
            "난 이번 선발 쪽이 더 좋아. 매번 비슷하게 바꾸면 상대도 다 읽잖아.".into(),
        ),
        (Kind::Rotation, 1) => (
            -1,
            "전 지난번 조합을 한 번 더 보고 싶었어요. 호흡 맞출 시간도 필요하죠.".into(),
        ),
        (Kind::Rotation, _) => (
            0,
            "다음 명단도 이렇게 나오는지 봐야 평소 선택이 달라진 건지 알겠지.".into(),
        ),
        (Kind::Creator, 0) => (
            1,
            format!("도움 칸만 보면 {name} 오늘 뭐 했냐고 하겠네. 난 키패스부터 봤어."),
        ),
        (Kind::Creator, 1) => (
            -1,
            format!(
                "난 {name}한테 더 바랐어. 패스가 슈팅으로 이어져도 얼마나 좋은 기회였는지는 또 다른 얘기잖아."
            ),
        ),
        (Kind::Creator, 2) => (
            0,
            format!("{name} 패스는 기회가 어디서 났는지까지 보고 얘기하자."),
        ),
        (Kind::Creator, 3) => (
            1,
            format!("오늘 골 넣은 선수만큼 {name}한테도 박수 좀 쳐 줍시다."),
        ),
        (Kind::Creator, 4) => (
            1,
            format!("기회를 만드는 게 일이면 {name} 오늘 제 몫 했죠."),
        ),
        (Kind::Creator, _) => (
            -1,
            format!("{name}한테 기대했던 건 결정적인 마지막 패스였어. 그게 아쉽네."),
        ),
        (Kind::Impact, 0) => (
            1,
            format!("{name} 이렇게 벤치에서 나와 골까지 넣으면 다음엔 선발 줘야죠?"),
        ),
        (Kind::Impact, 1) => (
            -1,
            format!("난 {name} 지금처럼 교체로 남겨 두고 싶어. 뒤에 쓸 카드도 있어야지."),
        ),
        (Kind::Impact, 2) => (
            0,
            format!("{name} 선발은 상대 보고 정하자. 오늘 한 경기로 결정하긴 일러."),
        ),
        (Kind::Impact, 3) => (
            1,
            format!("처음부터 {name} 내보내면 어떨지 궁금하지 않아요? 난 찬성."),
        ),
        (Kind::Impact, 4) => (-1, format!("선발보다 교체로 들어오는 {name} 쪽에 한 표요.")),
        (Kind::Impact, _) => (1, format!("{name}, 이제 긴 시간 맡겨 봐도 되겠네요.")),
        (Kind::Late, 0) => (
            1,
            format!("{name} 결국 해냈네. 끝까지 기대하고 본 보람이 있다."),
        ),
        (Kind::Late, 1) => (
            0,
            format!("그 골은 좋은데 {name} 한 방만 기다리기엔 심장이 못 버텨."),
        ),
        (Kind::Late, 2) => (1, format!("진짜 마지막까지 믿을 건 {name} 마무리였어.")),
        (Kind::Late, 3) => (1, format!("다음에도 이런 순간엔 {name}한테 맡기고 싶다.")),
        (Kind::Late, 4) => (
            0,
            format!("{name} 그 골 말고 경기 전체는 어땠는지도 보고 싶어요."),
        ),
        (Kind::Late, _) => (
            1,
            format!("오늘 끝까지 본 사람들한테 {name} 한 방이 선물이었죠."),
        ),
        (Kind::Finishing, 0) => (
            -1,
            format!("{name} 슈팅을 그렇게 가져가고 한 골도 못 넣은 건 아쉽다."),
        ),
        (Kind::Finishing, 1) => (
            1,
            format!("골대까지 맞혔잖아. 난 다음에도 {name}한테 맡길래."),
        ),
        (Kind::Finishing, 2) => (0, format!("{name} 슈팅 위치를 더 보고 판단하고 싶네요.")),
        (Kind::Finishing, 3) => (-1, format!("{name} 혼자 마무리하는 대신 옆도 한번 봤으면.")),
        (Kind::Finishing, 4) => (1, format!("그래도 난 {name} 계속 찬스 잡는 게 더 반갑다.")),
        (Kind::Finishing, _) => (-1, format!("오늘 {name} 결정력은 좀 더 냉정하게 봐야죠.")),
        (Kind::Shape, 0) => (
            1,
            "경기 도중 대형을 바꾼 선택이 마음에 들어요. 다음에도 보고 싶네요.".into(),
        ),
        (Kind::Shape, 1) => (-1, "나 같으면 처음에 나온 대형을 유지했을 것 같아.".into()),
        (Kind::Shape, _) => (
            0,
            "모양이 바뀐 건 보이는데 어느 쪽이 더 나았는지는 아직 모르겠네요.".into(),
        ),
    };
    let nickname = match (t.kind, n) {
        (Kind::Creator, 0 | 4) => Some("숨은 설계자"),
        (Kind::Impact, 1 | 4) => Some("벤치의 한 방"),
        (Kind::Late, 0 | 3) => Some("마지막 해결사"),
        _ => None,
    };
    let text = if let Some(alias) = nickname {
        format!("‘{alias}’ {text}")
    } else if salt.is_multiple_of(3) {
        format!("솔직히 {text}")
    } else {
        text
    };
    (stance, text, nickname.map(str::to_owned))
}

// Prefer the fan's stated view when assigning a local line. The opponent
// and the shirt number alone never establish a player's identity.
fn preference(cfg: &Settings, fan: &Fan, t: &Topic) -> Option<i8> {
    if cfg.accounts.get(fan.handle).is_some_and(|p| {
        !p.interest.trim().is_empty()
            && t.name
                .to_lowercase()
                .contains(&p.interest.trim().to_lowercase())
    }) {
        return Some(1);
    }
    let voice = cfg.voice(fan);
    let mentions = |words: &[&str]| words.iter().any(|w| voice.contains(w));
    match t.kind {
        Kind::Early if mentions(&["일찍 빼면", "더 보고"]) => Some(1),
        Kind::Early | Kind::Bench | Kind::Impact
            if mentions(&["체력", "로테이션", "돌아가며", "교체 카드"]) =>
        {
            Some(-1)
        }
        Kind::Bench | Kind::Impact if mentions(&["다음 선발", "투입 선수를 응원"]) => {
            Some(1)
        }
        Kind::Creator if mentions(&["키패스", "창조성"]) => Some(1),
        Kind::Finishing if mentions(&["한 번 더 기회"]) => Some(1),
        Kind::Finishing if mentions(&["기대가 높다"]) => Some(-1),
        Kind::Rotation if mentions(&["익숙한 호흡"]) => {
            Some(if t.title.contains("유지") { 1 } else { -1 })
        }
        _ => None,
    }
}

fn vote(
    cfg: &Settings,
    f: &Fan,
    t: &Topic,
    stance: i8,
    event: &str,
    author: &str,
    prior: Option<i8>,
) -> i8 {
    let key = hash(&format!("{event}/{author}/{}", f.handle));
    if key % 100 >= 72 {
        return 0;
    }
    let voice = cfg.voice(f);
    let tilt = if let Some(old) = prior.or_else(|| preference(cfg, f, t)) {
        old
    } else {
        let lean = hash(&format!("{}/{}/{}", f.handle, t.subject(), voice)) % 10;
        match t.kind {
            Kind::Early | Kind::Creator | Kind::Late if lean < 7 => 1,
            Kind::Finishing if lean < 6 => -1,
            _ if lean < 4 => 1,
            _ if lean > 5 => -1,
            _ => 0,
        }
    };
    if stance == 0 && tilt != 0 {
        return if key.is_multiple_of(11) { 1 } else { 0 };
    }
    if tilt == stance || key % 7 == 1 {
        1
    } else if stance * tilt < 0 && !key.is_multiple_of(5) {
        -1
    } else {
        0
    }
}

pub(super) fn minority(ballot: &polls::Ballot, posts: &[Post]) -> Option<usize> {
    let verdict = ballot.result.as_ref()?;
    let w = verdict.pick?;
    if !verdict.official || verdict.slots.is_none() || w >= ballot.candidates.len() {
        return None;
    }
    let n = ballot.votes.len();
    let won = ballot.votes.values().filter(|&&v| v == w).count();
    let counts = ballot.view()["counts"]
        .as_array()?
        .iter()
        .filter_map(|n| n.as_u64())
        .collect::<Vec<_>>();
    if n < 10
        || won == 0
        || won * 4 > n
        || counts
            .iter()
            .filter(|v| Some(*v) == counts.iter().max())
            .count()
            != 1
    {
        return None;
    }
    posts.iter().position(|p| {
        p.quote.as_ref().is_some_and(|q| {
            q.event == ballot.event
                && q.author == p.author
                && ballot.votes.get(&q.author) == Some(&w)
                && q.text.contains(&ballot.labels[w])
        })
    })
}

pub(super) fn compose(
    desk: &edition::Desk<'_>,
    t: &mut Thread,
    f: &Fixture,
    topics: Vec<Topic>,
    speakers: &[&Fan],
    prior: &[Thread],
    ballot: Option<&polls::Ballot>,
) -> Result<Card> {
    let cfg = desk.cfg;
    let e = &t.event;
    let topic = topics.first();
    let visitors = visiting(desk, f, e, topic);
    let mut card = Card {
        rule: 1,
        fixture: f.id,
        opponent: f.sides[1 - f.us].id,
        prediction: ballot
            .and_then(|p| p.result.as_ref())
            .filter(|r| r.pick.is_some() && r.slots.is_some())
            .map(|r| r.summary.clone()),
        official: competitive(f),
        topics: vec![],
        visitors,
        opinions: vec![],
        primary: None,
        popular: false,
        minority: ballot.and_then(|p| minority(p, &t.local.posts)),
        meme: None,
    };
    let had_quote = t.local.posts.first().is_some_and(|p| p.quote.is_some());
    let mode = if topic.is_some_and(|p| p.before.is_some()) {
        Some("compare")
    } else if ballot.is_some_and(|p| {
        card.prediction.is_some()
            && t.local
                .posts
                .iter()
                .any(|post| post.quote.as_ref().is_some_and(|q| q.event == p.event))
    }) {
        Some("poll")
    } else {
        None
    };
    if cfg.memes > 0
        && !speakers.is_empty()
        && (cfg.memes != 1 || edition::major(e))
        && let Some(mode) = mode
        && !prior
            .iter()
            .rev()
            .filter(|p| p.event.date <= e.date)
            .filter_map(|p| p.edition.as_ref()?.community.as_ref())
            .take(5)
            .any(|c| c.meme.as_deref() == Some(mode))
    {
        card.meme = Some(mode.into());
    }
    let Some(topic) = topic else { return Ok(card) };
    let mut posts = Vec::new();
    let pool = cfg.pool();
    let known = supporters_log::positions(desk, topic, e)?;
    let mut best = None;
    let mut score = 0i64;

    let size = if topic.uid == 0 || cfg.depth == 0 || cfg.arguments == 0 {
        3
    } else {
        6
    };
    let mut candidates = speakers
        .iter()
        .copied()
        .filter(|fan| !had_quote || fan.handle != t.local.posts[0].author)
        .collect::<Vec<_>>();
    for i in 0..size {
        // Give a returning supporter a chance to keep their position. A
        // different selection is possible when the new evidence changes.
        let (stance, example, _) = line(topic, i, 0);
        let formal = example.ends_with("요.") || example.ends_with("죠.");
        let Some((pos, fan)) = candidates
            .iter()
            .enumerate()
            .min_by_key(|(pos, fan)| {
                let follows = known.get(fan.handle) == Some(&stance)
                    && !hash(&format!("{}-{}", fan.handle, e.key)).is_multiple_of(4);
                let lean = preference(cfg, fan, topic);
                let opposed = lean.is_some_and(|v| v * stance < 0);
                let style = cfg.voice(fan);
                let polite = style.contains("존댓말");
                (
                    opposed,
                    !follows,
                    lean != Some(stance),
                    polite && !formal,
                    *pos,
                )
            })
            .map(|(pos, f)| (pos, *f))
        else {
            break;
        };
        candidates.remove(pos);
        let salt = hash(&format!("{}-{}", fan.handle, e.key));
        let (stance, mut text, alias) = line(topic, i, salt);
        if cfg.voice(fan).contains("날짜와 상대")
            && let Some(game) = &e.game
        {
            text = format!("{} {}전. {text}", &e.date[5..], game.opponent);
        }
        if cfg.heat(fan, &e.key) >= 2 {
            text.push_str(if cfg.heat(fan, &e.key) >= 4 {
                " ㅋㅋㅋ"
            } else {
                " ㅋㅋ"
            })
        }
        let old = prior
            .iter()
            .rev()
            .filter(|p| p.event.date < e.date)
            .take(12);
        if old
            .flat_map(|p| &p.local.posts)
            .any(|p| p.author == fan.handle && p.text == text)
        {
            let who = &topic.name;
            text = match (topic.kind, stance) {
                (Kind::Early, 1) => format!(
                    "{}전처럼 {who} 골 넣고 나올 때마다 나는 한 골 더 보고 싶어져.",
                    e.game.as_ref().unwrap().opponent
                ),
                (Kind::Early, -1) => {
                    format!("오늘도 {who} 더 뛰어야 한다고? 난 지금 바꿔도 충분했다고 봐.")
                }
                (_, 0) => format!(
                    "{who} 얘기는 {}전 한 경기만 보고 결론 내리긴 어렵지.",
                    e.game.as_ref().unwrap().opponent
                ),
                _ => continue,
            };
            if prior
                .iter()
                .rev()
                .take(12)
                .flat_map(|p| &p.local.posts)
                .any(|p| p.text == text)
            {
                continue;
            }
        }
        let mut view = View {
            index: posts.len(),
            stance,
            nickname: alias,
            up: 0,
            turnout: 0,
            votes: vec![],
        };
        let parent = if i >= 3 && cfg.depth > 0 {
            best.or((!posts.is_empty()).then_some(0))
        } else {
            None
        };
        if i < 3 {
            let mut net = 0;
            for voter in pool
                .iter()
                .filter(|v| v.role == "fan" && v.handle != fan.handle)
            {
                let value = vote(
                    cfg,
                    voter,
                    topic,
                    stance,
                    &e.key,
                    fan.handle,
                    known.get(voter.handle).copied(),
                );
                if value > 0 {
                    view.up += 1
                }
                if value != 0 {
                    view.turnout += 1
                }
                view.votes.push((voter.handle.into(), value));
                net += i64::from(value);
            }
            let rank = net * 1000 + view.up as i64;
            if view.turnout >= 5 && net > 0 && rank > score {
                score = rank;
                best = Some(view.index)
            }
        }
        let quote = if topic.uid > 0 && stance != 0 && salt % 100 < usize::from(cfg.recall) {
            supporters_log::changed(desk, e, topic, fan.handle, stance)?
        } else {
            None
        };
        if quote.is_some() {
            text = format!("이전 글을 다시 봤어요. 이번엔 생각이 달라졌네요. {text}")
        }

        posts.push(Post {
            author: fan.handle.into(),
            text,
            parent,
            reply: false,
            recall: None,
            quote,
        });
        card.opinions.push(view);
    }
    card.primary = best.or((!posts.is_empty()).then_some(0));
    card.popular = best.is_some();
    let mut mapped = vec![None; t.local.posts.len()];
    for (i, mut p) in t.local.posts.drain(..).enumerate() {
        if let Some(j) = p.parent {
            let Some(idx) = mapped.get(j).copied().flatten() else {
                continue;
            };
            p.parent = Some(idx)
        } else if accounts::find(&p.author).is_some_and(|a| a.role == "fan") && p.quote.is_none() {
            continue;
        }
        mapped[i] = Some(posts.len());
        posts.push(p);
    }
    card.minority = card.minority.and_then(|i| mapped.get(i).copied().flatten());
    t.local.posts = posts;
    card.topics = topics;
    Ok(card)
}
