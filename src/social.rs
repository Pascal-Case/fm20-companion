//! Fictional club news. Only the native save watcher can queue automatic API calls.
//! Keep every published line immutable so references refer to what fans actually said.
use crate::{fixtures::Fixture, management::iso, savegame::Snapshot, sources::Sources};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{path::Path, sync::mpsc};

#[path = "social_activity.rs"]
mod activity;
#[path = "social_ai.rs"]
mod ai;
#[path = "social_community.rs"]
mod community;
#[path = "social_edition.rs"]
mod edition;
#[path = "social_match.rs"]
mod match_topics;
#[path = "social_moves.rs"]
mod moves;
#[path = "social_polls.rs"]
mod polls;
#[path = "social_replies.rs"]
mod replies;
#[path = "social_settings.rs"]
mod settings;
#[path = "social_supporters.rs"]
mod supporters_log;

#[cfg(test)]
#[path = "social_tests.rs"]
mod tests;

#[derive(Deserialize)]
#[serde(tag = "social", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Feed {
        id: u32,
        revision: u64,
    },
    Original {
        id: u32,
        revision: u64,
        branch: i64,
        event: String,
        line: Option<i64>,
    },
    Preferences {
        id: u32,
        revision: u64,
        branch: i64,
        settings: Box<settings::Settings>,
    },
}

impl Request {
    pub fn id(&self) -> u32 {
        match self {
            Self::Feed { id, .. } | Self::Original { id, .. } | Self::Preferences { id, .. } => *id,
        }
    }
}

pub fn worker(dir: &Path, results: mpsc::Sender<Value>) -> mpsc::SyncSender<Request> {
    let dir = dir.to_owned();
    let (tx, jobs) = mpsc::sync_channel::<Request>(1);
    std::thread::spawn(move || {
        for job in jobs {
            let id = job.id();
            let mut reply = handle(&dir, job).unwrap_or_else(|e| json!({"error":e.to_string()}));
            reply["id"] = json!(id);
            if results.send(json!({"social":reply})).is_err() {
                break;
            }
        }
    });
    tx
}

#[path = "social_accounts.rs"]
mod accounts;
pub(crate) use accounts::profiles as world_profiles;
use accounts::{FANS, Fan};
pub(crate) use settings::{supporters, world_roster};
#[path = "social_budget.rs"]
mod budget;
#[path = "social_news.rs"]
mod news;
pub(crate) use news::competitive;
#[path = "social_series.rs"]
mod series;
pub(crate) use series::scope as series_scope;

#[derive(Serialize, Deserialize, Clone)]
struct Player {
    uid: u32,
    name: String,
    goals: u8,
    assists: u8,
}

#[derive(Serialize, Deserialize, Clone)]
struct Match {
    opponent: String,
    opponent_logo: Option<u32>,
    home: bool,
    competition: String,
    scored: u8,
    conceded: u8,
    shots: u8,
    against: u8,
}

#[derive(Serialize, Deserialize, Clone)]
struct Event {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    story: Option<news::Story>,
    key: String,
    date: String,
    club: String,
    logo: Option<u32>,
    game: Option<Match>,
    transfer: Option<moves::Kind>,
    players: Vec<Player>,
    // Only confirmed session names, never the manager's custom plan name.
    sessions: Vec<String>,
    recovery: usize,
}

impl Event {
    fn fixture(f: &Fixture) -> Self {
        let us = &f.sides[f.us];
        let them = &f.sides[1 - f.us];
        let mut players: Vec<_> = f
            .lineup
            .iter()
            .filter(|p| p.played)
            .map(|p| Player {
                uid: p.uid,
                name: p.name.clone(),
                goals: p.goals,
                assists: p.assists,
            })
            .collect();
        players.sort_by_key(|p| std::cmp::Reverse((p.goals, p.assists)));
        players.truncate(3);
        Self {
            story: None,
            key: format!(
                "{}-m-{}-{}-{}-{}",
                f.date, f.id, them.id, us.score, them.score
            ),
            date: f.date.clone(),
            club: us.name.clone(),
            logo: us.club_uid,
            transfer: None,
            game: Some(Match {
                opponent: them.name.clone(),
                opponent_logo: them.club_uid,
                home: f.us == 0,
                competition: f.competition.clone(),
                scored: us.score,
                conceded: them.score,
                shots: us.shots,
                against: them.shots,
            }),
            players,
            sessions: vec![],
            recovery: 0,
        }
    }

    fn subject(&self) -> String {
        if let Some(story) = &self.story {
            return story.subject();
        }
        if let Some(kind) = self.transfer {
            return format!("{} · {}", kind.label(), self.players[0].name);
        }
        self.game.as_ref().map_or_else(
            || "주간 훈련".into(),
            |g| format!("{}전 {}–{}", g.opponent, g.scored, g.conceded),
        )
    }

    fn caption(&self) -> String {
        if let Some(kind) = self.transfer {
            return kind.caption(&self.players[0].name, &self.club);
        }
        if let Some(g) = &self.game {
            let line = match g.scored.cmp(&g.conceded) {
                std::cmp::Ordering::Greater if g.conceded == 0 => {
                    "무실점 승리! 끝까지 함께해 주신 팬 여러분, 감사합니다."
                }
                std::cmp::Ordering::Greater => "이겼습니다! 마지막까지 보내주신 응원 덕분입니다.",
                std::cmp::Ordering::Equal => {
                    "승부를 가리지 못했습니다. 다음 경기를 준비하겠습니다."
                }
                std::cmp::Ordering::Less => {
                    "아쉬운 결과로 경기를 마쳤습니다. 응원해 주신 팬 여러분께 감사드립니다."
                }
            };
            format!("{}전 종료. {line}", g.opponent)
        } else {
            let focus = self.sessions.join(" · ");
            if focus.is_empty() {
                return "이번 주 1군 훈련 일정을 전합니다.".into();
            }
            format!("이번 주 훈련 계획을 공개합니다. {focus} 세션을 준비하고 있습니다.")
        }
    }
}

fn session_label(n: u16) -> Option<&'static str> {
    Some(match n {
        2 => "공격",
        3 => "점유율",
        4 => "수비",
        5 => "전술",
        6 => "신체",
        16 => "골키퍼",
        100 => "경기 전술",
        101 => "팀워크",
        102 => "수비 형태",
        103 => "공격 시 움직임",
        104 => "실전 연습",
        200 => "측면 공격",
        201 => "신중한 공격",
        202 => "다이렉트 공격",
        203 => "압박 수비",
        204 => "수비 재정비",
        205 => "측면 수비",
        208 => "마무리 시도",
        209 => "기회 창출",
        211 => "볼 배급",
        212 => "공수전환 압박",
        214 => "땅볼 수비",
        215 => "공중볼 수비",
        222 => "수비 진영에서 플레이",
        300 => "세트 플레이 방식",
        302 => "코너킥 공격",
        _ => return None,
    })
}

fn season_start(save: &Snapshot, today: &str) -> String {
    let year = save.year - u16::from(&today[5..7] < "07");
    let july = format!("{year}-07-01");
    let august = format!("{year}-08-01");
    // Exclude a competition continuing from June if a July preseason follows.
    save.history
        .iter()
        .flat_map(|h| &h.matches)
        .filter(|f| f.date >= july && f.date < august && f.date.as_str() <= today)
        .filter(|f| {
            [
                "친선",
                "테스트모니얼",
                "기념 경기",
                "friendly",
                "testimonial",
            ]
            .iter()
            .any(|s| f.competition.to_lowercase().contains(s))
        })
        .map(|f| f.date.clone())
        .min()
        .unwrap_or(july)
}

fn events(save: &Snapshot, club: u32, today: &str, start: &str) -> Vec<Event> {
    let mut list = Vec::new();
    if let Some(h) = &save.history {
        for f in h.matches.iter().filter(|f| {
            f.us < 2
                && f.sides[f.us].id == club
                && f.date.as_str() >= start
                && f.date.as_str() <= today
        }) {
            list.push(Event::fixture(f));
        }
    }
    let first = list.first();
    let name = first.map_or_else(|| "우리 구단".to_owned(), |e| e.club.clone());
    let logo = first.and_then(|e| e.logo);
    if let Some(plan) = save.management.as_ref().and_then(|m| m.training.as_ref()) {
        let squad: Vec<_> = save.players.iter().filter(|p| p.team_id == club).collect();
        for w in plan
            .weeks
            .iter()
            .rev()
            .filter(|w| w.start.as_str() >= start && w.start.as_str() <= today)
        {
            // A squad feature, not an assertion about who was at a session.
            let shift = w.start.bytes().map(usize::from).sum::<usize>() % squad.len().max(1);
            let players = squad
                .iter()
                .cycle()
                .skip(shift)
                .take(3.min(squad.len()))
                .map(|p| Player {
                    uid: p.uid,
                    name: p.name.clone(),
                    goals: 0,
                    assists: 0,
                })
                .collect();
            let mut sessions = vec![];
            for name in w
                .sessions
                .iter()
                .flatten()
                .filter_map(|n| session_label(*n))
            {
                if !sessions.iter().any(|s| s == name) {
                    sessions.push(name.to_owned());
                }
                if sessions.len() == 3 {
                    break;
                }
            }
            list.push(Event {
                story: None,
                key: format!("{}-t", w.start),
                date: w.start.clone(),
                club: name.clone(),
                logo,
                transfer: None,
                game: None,
                players,
                sessions,
                recovery: w.sessions.iter().flatten().filter(|&&n| n == 10).count(),
            });
        }
    }
    list.sort_by(|a, b| a.key.cmp(&b.key));
    list
}

#[derive(Serialize, Deserialize, Clone)]
struct Memory {
    date: String,
    subject: String,
    text: String,
}

#[derive(Serialize, Deserialize)]
struct Post {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    quote: Option<edition::Quote>,
    author: String,
    reply: bool,
    // Zero-based index in this batch. A club reply has no parent index.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent: Option<usize>,
    text: String,
    recall: Option<Memory>,
}

#[derive(Default, Serialize, Deserialize)]
struct Batch {
    caption: String,
    posts: Vec<Post>,
    usage: Option<[u64; 2]>,
}

#[derive(Serialize, Deserialize)]
struct Thread {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    edition: Option<edition::Edition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    follow: Option<Batch>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    earlier: Vec<Batch>,
    event: Event,
    local: Batch,
    extra: Option<Batch>,
}

fn history<'a>(prior: &'a [Thread], event: &Event, fan: &Fan) -> Vec<(&'a Event, Memory)> {
    let mut items = prior
        .iter()
        .rev()
        .filter(|t| t.event.date < event.date)
        .filter_map(|t| {
            let post = t
                .follow
                .iter()
                .chain(&t.extra)
                .chain(t.earlier.iter().rev())
                .chain([&t.local])
                .flat_map(|b| b.posts.iter().rev())
                .find(|p| p.author == fan.handle)?;
            Some((
                &t.event,
                Memory {
                    date: t.event.date.clone(),
                    subject: t.event.subject(),
                    text: post.text.clone(),
                },
            ))
        })
        .collect::<Vec<_>>();
    // Prefer the previous meeting, then the latest post about the same kind of event.
    items.sort_by_key(|(e, _)| match (&e.game, &event.game) {
        _ if e.story.is_some() || event.story.is_some() => {
            if e.story.as_ref().map(news::Story::author)
                == event.story.as_ref().map(news::Story::author)
            {
                0
            } else {
                2
            }
        }
        (Some(a), Some(b)) if a.opponent == b.opponent => 0,
        (Some(_), Some(_)) => 1,
        (None, None) if e.transfer.is_some() == event.transfer.is_some() => 1,
        _ => 2,
    });
    items.truncate(2);
    items
}

fn local(event: Event) -> Thread {
    if event.story.is_some() {
        return news::local(event);
    }
    Thread {
        edition: None,
        follow: None,
        earlier: vec![],
        local: Batch {
            caption: event.caption(),
            ..Default::default()
        },
        event,
        extra: None,
    }
}

fn local_posts(event: &Event, prior: &[Thread], speakers: &[&Fan]) -> Vec<Post> {
    let mut posts = vec![];
    for (index, fan) in speakers.iter().take(4).enumerate() {
        let past = history(prior, event, fan).into_iter().next();
        let last = past.as_ref().and_then(|(e, _)| e.game.as_ref());
        let player = event.players.first();
        let text = if let Some(kind) = event.transfer {
            kind.reaction(index, &event.players[0].name)
        } else if let Some(g) = &event.game {
            let won = g.scored > g.conceded;
            match index {
                0 if won && last.is_some_and(|l| l.scored <= l.conceded) => {
                    "지난번엔 아쉬웠는데 드디어 웃는다! 오늘은 목 쉬어도 돼 ㅋㅋ".into()
                }
                0 if won => format!(
                    "{} 상대로 {}골! 이 맛에 응원하러 오지.",
                    g.opponent, g.scored
                ),
                0 if g.scored == g.conceded => {
                    format!("{}전 한 골만 더 넣었으면… 다음엔 꼭 이기자.", g.opponent)
                }
                0 => format!(
                    "{}전은 잊고 다시 가자. 다음 경기에도 내 자리는 그대로야.",
                    g.opponent
                ),
                1 if last.is_some() => format!(
                    "슈팅 {}개에 {}골. 지난 {}전은 슈팅 {}개에 {}골이었어요.",
                    g.shots,
                    g.scored,
                    last.unwrap().opponent,
                    last.unwrap().shots,
                    last.unwrap().scored
                ),
                1 => format!(
                    "슈팅 수는 {} 대 {}. 결과만큼이나 이 숫자도 눈에 들어오네요.",
                    g.shots, g.against
                ),
                2 if g.conceded == 0 && last.is_some_and(|l| l.conceded > 0) => {
                    "지난 경기와 달리 오늘은 깔끔하게 막았네. 이게 보고 싶었어.".into()
                }
                2 if g.conceded == 0 => format!(
                    "{}한테 슈팅은 {}개 내줬어도 실점은 0. 수비진 박수 받아라.",
                    g.opponent, g.against
                ),
                2 => format!(
                    "{}실점은 다시 돌려봐야 해. 상대가 슈팅 {}개나 했잖아.",
                    g.conceded, g.against
                ),
                _ => match player {
                    Some(p) if p.goals > 0 => format!(
                        "{} 오늘 {}골이면 다음 경기 선발도 기대해 봐도 되죠?",
                        p.name, p.goals
                    ),
                    Some(p) => format!(
                        "다음 경기에는 {} 선수가 어떤 역할로 나올지 궁금하네요.",
                        p.name
                    ),
                    None => "다음 경기 선발은 얼마나 바뀔까요?".into(),
                },
            }
        } else {
            let focus = event.sessions.first().map_or("팀 훈련", String::as_str);
            match index {
                0 => format!("이번 주도 시작이네. {focus} 잘 준비하고 경기장에서 보자!"),
                1 if past
                    .as_ref()
                    .is_some_and(|(e, _)| e.game.is_none() && e.transfer.is_none()) =>
                {
                    format!(
                        "지난 훈련표엔 회복이 {}회였고 이번엔 {}회네요.",
                        past.as_ref().unwrap().0.recovery,
                        event.recovery
                    )
                }
                1 => format!(
                    "이번 주 일정에서 회복 세션은 {}회로 잡혀 있네요.",
                    event.recovery
                ),
                2 => {
                    format!("{focus}도 중요하지만 세컨드 볼 놓치지 않게 수비 간격도 꼭 좀 봐주길.")
                }
                _ => player.map_or_else(
                    || "이번 주엔 벤치 선수들도 기회를 받으면 좋겠어요.".into(),
                    |p| {
                        format!(
                            "{} 선수도 다음 명단에서 보고 싶어요. 이번 주 잘 준비하길!",
                            p.name
                        )
                    },
                ),
            }
        };
        posts.push(Post {
            quote: None,
            author: fan.handle.into(),
            reply: index % 2 == 0,
            parent: None,
            text,
            recall: past.map(|(_, m)| m),
        });
    }
    posts
}

// The second speaker presents the statistics that a later speaker replies to.
fn local_discussion(thread: &mut Thread) {
    let e = &thread.event;
    let (author, question, answer) = match (&e.game, e.transfer) {
        (Some(g), _) if g.shots > 0 && g.scored > 0 => (
            "shotmap",
            format!(
                "{}개 중에 {}골이면 비율로는 얼마나 돼요?",
                g.shots, g.scored
            ),
            format!(
                "슈팅 대비 득점률은 {:.1}%예요. 슈팅 위치도 같이 볼 수 있으면 좋겠네요.",
                100.0 * f64::from(g.scored) / f64::from(g.shots)
            ),
        ),
        (Some(g), _) => (
            "watchtwice",
            format!(
                "{}전 다시 보려는데 상대 슈팅도 같이 세어 보셨어요?",
                g.opponent
            ),
            format!(
                "네, 상대 슈팅은 {}개예요. 그중 어디서 기회를 허용했는지 궁금하네요.",
                g.against
            ),
        ),
        (_, Some(moves::Kind::Goodbye)) => (
            "familyrow",
            "숫자로 남는 기록 말고 기억에 남는 날도 하나 골라 주실래요?".into(),
            format!(
                "저라면 {} 이름이 처음 명단에 오른 날을 찾아볼 것 같아요.",
                e.players[0].name
            ),
        ),
        (_, Some(moves::Kind::Return)) => (
            "loanwatch",
            "임대에서 돌아온 뒤엔 선발이랑 교체를 나눠 보는 게 어떨까요?".into(),
            "그렇게 봐야겠어요. 출전 횟수가 같아도 실제로 뛴 시간은 많이 다를 수 있으니까요."
                .into(),
        ),
        (_, Some(moves::Kind::Welcome)) => (
            "longseason",
            "첫 다섯 경기로 적응 여부를 판단하기엔 좀 이르지 않을까요?".into(),
            "저도 동의해요. 첫 다섯 경기는 나중에 얼마나 달라졌는지 볼 때 비교하려고요.".into(),
        ),
        _ => (
            "runagain",
            "회복이 몇 번인지도 중요한데, 그것만 보면 이번 주 강도를 알 수 있나요?".into(),
            format!(
                "회복 {}회는 계획표에 적힌 횟수예요. 실제로 얼마나 힘들지는 선수별로 봐야겠죠.",
                e.recovery
            ),
        ),
    };
    let posts = &mut thread.local.posts;
    let child = posts.len();
    posts.push(Post {
        quote: None,
        author: author.into(),
        reply: false,
        parent: Some(1),
        text: question,
        recall: None,
    });
    posts.push(Post {
        quote: None,
        author: posts[1].author.clone(),
        reply: false,
        parent: Some(child),
        text: answer,
        recall: None,
    });
}

#[cfg(test)]
fn archive(
    db: &mut Connection,
    scope: &str,
    today: &str,
    list: Vec<Event>,
    queue: bool,
) -> Result<Vec<Thread>> {
    publish_events(db, scope, today, list, queue, &edition::Context::default())
}
fn publish_events(
    db: &mut Connection,
    scope: &str,
    today: &str,
    list: Vec<Event>,
    queue: bool,
    ctx: &edition::Context<'_>,
) -> Result<Vec<Thread>> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS threads(
        scope TEXT NOT NULL, event TEXT NOT NULL, date TEXT NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(scope,event));
        CREATE TABLE IF NOT EXISTS social_jobs(
        scope TEXT NOT NULL, event TEXT NOT NULL, state TEXT NOT NULL, error TEXT,
        PRIMARY KEY(scope,event))",
    )?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    budget::init(&tx)?;
    series::import(&tx, scope)?;
    tx.execute_batch(edition::SCHEMA)?;
    tx.execute_batch(supporters_log::SCHEMA)?;
    let cfg = settings::load(&tx, scope)?;
    let desk = edition::Desk {
        db: &tx,
        scope,
        cfg: &cfg,
        ctx,
    };
    if ctx.version > 0 {
        for f in &ctx.games {
            tx.execute(
                "INSERT OR IGNORE INTO social_seen VALUES(?,?,?)",
                params![scope, f.id, ctx.version],
            )?;
        }
    }
    let outcomes = polls::close(&tx, scope, ctx, today)?;
    let mut threads = load_threads(&tx, scope, today)?;
    // Index legacy lines once, without inferring when they were published.
    let mut missing=tx.prepare("SELECT body FROM threads t WHERE scope=? AND date<=? AND NOT EXISTS(SELECT 1 FROM social_lines l WHERE l.scope=t.scope AND l.event=t.event) AND json_array_length(body,'$.local.posts')>0")?;
    for row in missing.query_map(params![scope, today], |r| r.get::<_, String>(0))? {
        let t: Thread = serde_json::from_str(&row?)?;
        edition::index(&tx, scope, &t, 0)?;
    }
    drop(missing);
    // Importing an unfamiliar career should never bill a season of old matches.
    let since: String = tx.query_row(
        "SELECT COALESCE(MAX(date),?) FROM threads WHERE scope=?",
        params![today, scope],
        |r| r.get(0),
    )?;
    // A divergent playthrough may repeat the same news on its first day.
    // Its first import stays local, without copying another branch's paid posts.
    let new_branch = threads.is_empty() && scope.contains("/branch/");
    let mut list = list;
    list.sort_by(|a, b| a.key.cmp(&b.key));
    let gap: Vec<_> = list
        .iter()
        .filter(|e| {
            e.game.is_some()
                && e.date >= since
                && e.date.as_str() <= today
                && !threads.iter().any(|t| t.event.key == e.key)
        })
        .collect();
    let returning = !threads.is_empty() && gap.len() > 1;
    let digest = if returning && cfg.catchup == 2 {
        let lines = gap.iter().map(|e| e.subject()).collect::<Vec<_>>();
        gap.last().map(|e| {
            (
                e.key.clone(),
                format!("지난 {}경기 · {}", lines.len(), lines.join(" / ")),
            )
        })
    } else {
        None
    };
    let end = gap.last().map(|e| e.date.clone());
    for e in list {
        // The same upcoming fixture, weekly rumour or form update may be seen
        // on several consecutive in-game days. Keep its first publication date.
        if threads.iter().any(|t| {
            t.event.key == e.key
                || (e.story.is_some()
                    && t.event.story.is_some()
                    && t.event.key.get(10..) == e.key.get(10..))
        }) {
            continue;
        }
        let tag = if e.story.is_some() {
            &e.key[10..]
        } else {
            e.key.as_str()
        };
        let important = edition::major(&e) || outcomes.contains_key(&e.key);
        let freq = cfg.frequency(&e);
        let played = matches!(&e.story,Some(news::Story::Lineup{kickoff,..}) if ctx.games.iter().any(|g|g.date==*kickoff));
        let skip = played
            || freq == 0
            || freq == 1 && !important
            || e.story.as_ref().is_some_and(|s| !cfg.enabled(s.author()));
        if skip {
            tx.execute(
                "INSERT OR IGNORE INTO social_skip VALUES(?,?)",
                params![scope, tag],
            )?;
            continue;
        }
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM social_skip WHERE scope=? AND event=?)",
            params![scope, tag],
            |r| r.get::<_, bool>(0),
        )? {
            continue;
        }
        let gap_event = returning
            && e.date >= since
            && e.story.is_none()
            && end.as_ref().is_some_and(|d| e.date <= *d);
        let summary = digest.as_ref().filter(|(key, _)| *key == e.key);
        let compact = gap_event
            && (cfg.catchup == 1 && !important
                || cfg.catchup == 2 && summary.is_none() && !outcomes.contains_key(&e.key));
        let mut headline = summary.map(|(_, s)| s.clone()).unwrap_or_default();
        if headline.is_empty()
            && let Some(f) = ctx
                .games
                .iter()
                .find(|f| e.game.is_some() && e.date == f.date && Event::fixture(f).key == e.key)
            && let Some(p) = f.lineup.iter().find(|a| {
                a.played
                    && a.goals > 0
                    && a.uid > 0
                    && !ctx
                        .games
                        .iter()
                        .filter(|g| g.date < f.date)
                        .any(|g| g.lineup.iter().any(|q| q.uid == a.uid && q.goals > 0))
            })
        {
            headline = format!("{} · 보관된 경기에서 처음 확인한 득점", p.name);
        }
        let opened = polls::Ballot::open(&e, ctx.version, &cfg, &tx, scope)?;
        let ballot = opened.as_ref().or_else(|| outcomes.get(&e.key));
        let mut thread = local(e);
        desk.compose(&mut thread, &threads, ballot, compact, headline)?;
        if let Some(ed) = thread.edition.as_mut() {
            ed.digest = summary.is_some()
        }
        activity::context(&tx, scope, &mut thread)?;
        let auto = queue
            && !new_branch
            && thread.event.date >= since
            && !compact
            && (!gap_event || cfg.catchup_ai)
            && thread.edition.as_ref().is_some_and(|d| !d.cast.is_empty());
        let inserted = tx.execute(
            "INSERT OR IGNORE INTO threads(scope,event,date,body) VALUES (?,?,?,?)",
            params![
                scope,
                thread.event.key,
                thread.event.date,
                serde_json::to_string(&thread)?
            ],
        )?;
        if inserted == 0 {
            continue;
        }
        if let Some(p) = opened {
            polls::store(&tx, scope, &p)?;
        }
        edition::index(&tx, scope, &thread, ctx.version)?;
        supporters_log::record(&desk, &thread)?;
        if auto {
            tx.execute(
                "INSERT INTO social_jobs(scope,event,state) VALUES (?,?,'pending')",
                params![scope, thread.event.key],
            )?;
        }
        threads.push(thread);
        threads.sort_by(|a, b| a.event.key.cmp(&b.event.key));
    }
    if ctx.version > 0 {
        supporters_log::close_seasons(&tx, scope, today)?;
    }
    tx.commit()?;
    Ok(threads)
}

pub(crate) fn has_changes(previous: &Snapshot, save: &Snapshot) -> bool {
    previous.file_modified_unix_ms != save.file_modified_unix_ms
        && save.club_id.is_some_and(|club| {
            iso(save.year, save.day_code)
                .is_some_and(|date| !moves::changes(previous, save, club, &date).is_empty())
        })
}

pub(crate) fn record_changes(dir: &Path, save: &Snapshot) {
    if dir.join("social.sqlite3").is_file() {
        let _ = timeline(dir, save, ai::key(dir).is_some());
    }
}

fn handle(dir: &Path, job: Request) -> Result<Value> {
    let save = Sources::open(dir)
        .snapshot
        .context("저장된 경기와 훈련 자료가 필요합니다.")?;
    let revision = match &job {
        Request::Feed { revision, .. }
        | Request::Original { revision, .. }
        | Request::Preferences { revision, .. } => *revision,
    };
    ensure!(
        revision == save.imported_unix_ms,
        "저장본이 바뀌었습니다. SNS를 새로 고쳐 주세요."
    );
    match job {
        Request::Feed { .. } => {
            let feed = reader(dir, &save, None)?;
            view(dir, &save, feed, ai::key(dir).is_some())
        }
        Request::Original {
            branch,
            event,
            line,
            ..
        } => {
            let feed = reader(dir, &save, Some(branch))?;
            original(
                &feed,
                &event,
                line,
                &iso(save.year, save.day_code).context("날짜 오류")?,
                branch,
            )
        }
        Request::Preferences {
            branch, settings, ..
        } => settings::write(dir, &save, branch, &settings),
    }
}

pub fn command(dir: &Path, args: &[String]) -> Result<()> {
    let event = match args {
        [arg] if arg == "--social-sync" => None,
        [arg, event] if arg == "--social-generate" => Some(event.clone()),
        _ => anyhow::bail!("--social-sync 또는 --social-generate <게시물 ID>"),
    };
    let folder = crate::documents()?;
    let src = crate::savegame::Source::latest(&folder).context("세이브 없음")?;
    // Process the collector cache before replacing it. Otherwise a CLI sync
    // after a save-as would skip the predecessor and bypass branch checks.
    let mut active = Sources::open(dir);
    if let (Some(cached), Some(squad)) = (active.snapshot.as_ref(), active.current())
        && !src.matches(cached)
    {
        crate::terraces::observe(dir, &folder, squad, cached, u64::MAX);
    }
    active.refresh(dir, &folder, true, None);
    let save = active
        .snapshot
        .as_ref()
        .filter(|s| src.matches(s))
        .context("최신 저장본을 자동 수집하지 못해 기존 SNS 기록을 유지했습니다.")?;
    let squad = active.current().context("선수단 기준 자료가 없습니다.")?;
    crate::terraces::observe(dir, &folder, squad, save, u64::MAX);
    let report = feed(dir, save, event)?;
    let summary = report["threads"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| {
            json!({
                "event":t["event"]["key"],"usage":t["extra"]["usage"]
            })
        })
        .collect::<Vec<_>>();
    println!(
        "{}",
        json!({"ready":report["ready"],"budget":report["budget"],"events":summary,"jobs":report["jobs"]})
    );
    Ok(())
}

struct Timeline {
    db: Connection,
    scope: String,
    start: String,
    threads: Vec<Thread>,
}

fn load_threads(db: &Connection, scope: &str, today: &str) -> Result<Vec<Thread>> {
    let mut select = db.prepare(
        "SELECT body FROM threads WHERE scope=? AND date<=? ORDER BY event DESC LIMIT 360",
    )?;
    let mut threads = Vec::new();
    for row in select.query_map([scope, today], |r| r.get::<_, String>(0))? {
        threads.push(serde_json::from_str(&row?)?);
    }
    threads.reverse();
    Ok(threads)
}

// Opening the dashboard or following an old quotation must never enqueue a job.
fn reader(dir: &Path, save: &Snapshot, branch: Option<i64>) -> Result<Timeline> {
    let club = save
        .club_id
        .or_else(|| save.history.as_ref().map(|h| h.team_id))
        .filter(|&c| c != 0)
        .context("구단을 확인할 수 없습니다.")?;
    let today = iso(save.year, save.day_code).context("날짜 오류")?;
    let (scope, version) = crate::terraces::archive_version(dir, save)?
        .unwrap_or_else(|| (series::scope(club, &save.source), 0));
    if let Some(b) = branch {
        ensure!(b > 0 && b == version, "현재 경력의 원문만 열 수 있습니다.")
    }
    let db = Connection::open_with_flags(
        dir.join("social.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .context("경기 소식을 수집 중입니다.")?;
    db.execute_batch("BEGIN")?;
    let threads = if branch.is_none() {
        load_threads(&db, &scope, &today)?
    } else {
        vec![]
    };
    Ok(Timeline {
        db,
        scope,
        start: season_start(save, &today),
        threads,
    })
}

fn original(
    feed: &Timeline,
    event: &str,
    line: Option<i64>,
    today: &str,
    branch: i64,
) -> Result<Value> {
    ensure!(
        !event.is_empty() && event.len() <= 512,
        "잘못된 게시물입니다."
    );
    let body:String=feed.db.query_row("SELECT body FROM threads WHERE scope=?1 AND event=?2 AND date<=?3
        AND (?4 IS NULL OR EXISTS(SELECT 1 FROM social_lines WHERE scope=?1 AND event=?2 AND id=?4 AND day<=?3 AND version<=?5))",
        params![feed.scope,event,today,line,branch],|r|r.get(0)).context("현재 경력에서 원문을 찾지 못했습니다.")?;
    let t: Thread = serde_json::from_str(&body)?;
    ensure!(
        t.event.key == event
            && t.event.date.as_str() <= today
            && !t
                .edition
                .as_ref()
                .is_some_and(|e| e.muted || e.version > branch),
        "열 수 없는 원문입니다."
    );
    Ok(json!({"original":t,"version":branch}))
}

fn timeline(dir: &Path, save: &Snapshot, queue: bool) -> Result<Timeline> {
    let club = save
        .club_id
        .or_else(|| save.history.as_ref().map(|h| h.team_id))
        .filter(|&n| n != 0)
        .context("구단을 확인할 수 없습니다.")?;
    let today = iso(save.year, save.day_code).context("게임 날짜를 확인할 수 없습니다.")?;
    let (scope, version) = crate::terraces::archive_version(dir, save)?
        .unwrap_or_else(|| (series::scope(club, &save.source), 0));
    let ctx = edition::Context::new(save, club, &today, version);
    let mut db =
        Connection::open(dir.join("social.sqlite3")).context("SNS 기록을 열 수 없습니다.")?;
    let start = season_start(save, &today);
    let mut list = events(save, club, &today, &start);
    moves::append(dir, save, club, &today, &start, &mut list)?;
    news::append(save, club, &today, &start, &mut list);
    let threads = publish_events(&mut db, &scope, &today, list, queue, &ctx)
        .context("SNS 기록을 읽거나 저장하지 못했습니다.")?;
    Ok(Timeline {
        db,
        scope,
        start,
        threads,
    })
}

impl Timeline {
    fn publish(&mut self, i: usize, extra: Batch, reservation: i64) -> Result<()> {
        let t = &mut self.threads[i];
        let tx = self.db.transaction()?;
        budget::settle(&tx, reservation, extra.usage)?;
        t.extra = Some(extra);
        edition::index(
            &tx,
            &self.scope,
            t,
            t.edition.as_ref().map_or(0, |ed| ed.version),
        )?;
        if t.edition
            .as_ref()
            .is_some_and(|ed| ed.second && ed.cast.len() > 1)
            && t.extra.as_ref().is_some_and(|b| !b.posts.is_empty())
        {
            tx.execute(
                "INSERT OR IGNORE INTO social_replies(scope,event,state) VALUES(?,?,'pending')",
                params![self.scope, t.event.key],
            )?;
        }
        let changed = tx.execute(
            "UPDATE threads SET body=? WHERE scope=? AND event=?",
            params![serde_json::to_string(t)?, self.scope, t.event.key],
        )?;
        ensure!(changed == 1, "AI 반응을 저장할 소식이 없습니다.");
        tx.execute(
            "DELETE FROM social_jobs WHERE scope=? AND event=?",
            params![self.scope, t.event.key],
        )?;
        tx.commit()?;
        Ok(())
    }

    fn jobs(&self) -> Result<Value> {
        let mut stmt = self
            .db
            .prepare("SELECT event,error FROM social_jobs WHERE scope=?1 AND event>=?2
                UNION ALL SELECT event,error FROM social_replies WHERE scope=?1 AND event>=?2 AND error IS NOT NULL")?;
        let mut jobs = json!({});
        for row in stmt.query_map(params![self.scope, self.start], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?))
        })? {
            let (event, error) = row?;
            jobs[event] = json!(error);
        }
        Ok(jobs)
    }

    #[cfg(test)]
    fn generate_pending(
        &mut self,
        generate: impl Fn(&Thread, &[Thread]) -> Result<Batch>,
        mut updated: impl FnMut() -> bool,
    ) -> Result<()> {
        self.run_pending(generate, &mut updated, None)
    }

    fn run_pending(
        &mut self,
        generate: impl Fn(&Thread, &[Thread]) -> Result<Batch>,
        mut updated: impl FnMut() -> bool,
        native: Option<(&Path, u64)>,
    ) -> Result<()> {
        let jobs = self.jobs()?;
        for i in 0..self.threads.len() {
            let t = &self.threads[i];
            let event = &t.event.key;
            if t.extra.is_some() || !jobs.get(event).is_some_and(Value::is_null) {
                continue;
            }
            if let Some((dir, revision)) = native
                && !replies::current(dir, revision)
            {
                break;
            }
            if let Some(news::Story::Lineup{kickoff,..})=&t.event.story && self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM social_polls WHERE scope=?1 AND event=?2 AND settled<>0)
                 OR EXISTS(SELECT 1 FROM threads WHERE scope=?1 AND date>=?3 AND event LIKE '%-m-%')",params![self.scope,event,kickoff],|r|r.get::<_,bool>(0))?{
                self.db.execute("DELETE FROM social_jobs WHERE scope=? AND event=? AND state='pending'",params![self.scope,event])?;
                continue;
            }
            // Claim and reserve atomically. Never hold a SQLite lock over the network.
            let tx = self
                .db
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if tx.execute("UPDATE social_jobs SET state='running' WHERE scope=? AND event=? AND state='pending'",
                params![self.scope,event])? == 0 {
                continue;
            }
            let Some(reservation) = budget::reserve(&tx, &t.event.date)? else {
                tx.execute(
                    "UPDATE social_jobs SET state='budget',error=? WHERE scope=? AND event=?",
                    params![budget::PAUSED, self.scope, event],
                )?;
                tx.commit()?;
                if !updated() {
                    break;
                }
                continue;
            };
            tx.commit()?;
            match generate(t, &self.threads[..i]) {
                Ok(extra)
                    if matches!(t.event.story, Some(news::Story::Lineup { .. }))
                        && native.is_some_and(|(dir, rev)| !replies::current(dir, rev)) =>
                {
                    let tx = self.db.transaction()?;
                    budget::settle(&tx, reservation, extra.usage)?;
                    tx.execute(
                        "INSERT OR IGNORE INTO social_late VALUES(?,?,?)",
                        params![self.scope, event, serde_json::to_string(&extra)?],
                    )?;
                    tx.execute("UPDATE social_jobs SET state='late',error='저장본 변경 후 도착한 예측은 보관만 했습니다.' WHERE scope=? AND event=?",params![self.scope,event])?;
                    tx.commit()?;
                }
                Ok(extra) => self
                    .publish(i, extra, reservation)
                    .context("AI 반응 저장에 실패했습니다. 요청 비용이 발생했을 수 있습니다.")?,
                Err(e) => {
                    self.db.execute(
                        "UPDATE social_jobs SET state='failed',error=? WHERE scope=? AND event=?",
                        params![e.to_string(), self.scope, event],
                    )?;
                }
            }
            if !updated() {
                break;
            }
        }
        Ok(())
    }
}

// Paid work originates from the native collector, never a WebView message.
// The dashboard holds collector.lock, so a running job at startup was interrupted.
pub fn watch(dir: &Path, results: mpsc::Sender<Value>) -> mpsc::SyncSender<()> {
    let dir = dir.to_owned();
    let (tx, jobs) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut first = true;
        for () in jobs {
            let Some(save) = Sources::open(&dir).snapshot else {
                continue;
            };
            let revision = save.imported_unix_ms;
            let key = ai::key(&dir);
            let result = timeline(&dir, &save, key.is_some()).and_then(|mut feed| {
                if first {
                    feed.db.execute(
                        "UPDATE social_jobs SET state='failed',error=? WHERE state='running'",
                        ["이전 요청이 중단되어 중복 결제를 막기 위해 재요청하지 않았습니다."],
                    )?;
                    feed.db.execute("UPDATE social_replies SET state='failed',error='중단된 인용 요청' WHERE state='running'",[])?;
                    first = false;
                }
                let notify = || results.send(json!({"social":{"updated":revision}})).is_ok();
                if let Some(today)=iso(save.year,save.day_code)
                    && let Some((scope,_))=crate::terraces::archive_version(&dir,&save)?
                    && scope==feed.scope
                    && let Ok(stats)=supporters_log::report(&feed.db,&scope,&today,&save){
                    let _=results.send(json!({"community":stats}));
                }
                notify();
                if let Some(key) = key {
                    feed.run_pending(|t,prior|ai::generate(&key,t,prior),notify,Some((&dir,revision)))?;
                    feed.follow_up(|t,prior,q|ai::request(&key,t,prior,Some(q)),||replies::current(&dir,revision),notify)?;
                }
                Ok(())
            });
            if let Err(e) = result
                && results
                    .send(json!({"social":{"updated":revision,"error":e.to_string()}}))
                    .is_err()
            {
                break;
            }
        }
    });
    tx
}

fn feed(dir: &Path, save: &Snapshot, generate: Option<String>) -> Result<Value> {
    let key = ai::key(dir);
    let mut feed = timeline(dir, save, key.is_some())?;
    // Retain explicit CLI generation for old or failed items. CLI holds collector.lock.
    if let Some(event) = generate {
        let index = feed
            .threads
            .iter()
            .position(|t| t.event.date >= feed.start && t.event.key == event)
            .context("선택한 게시물이 없습니다.")?;
        if feed.threads[index].extra.is_none() {
            let key = key
                .as_deref()
                .context(".env에 OPENAI_API_KEY를 설정해 주세요.")?;
            let tx = feed
                .db
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let reservation =
                budget::reserve(&tx, &feed.threads[index].event.date)?.context(budget::PAUSED)?;
            tx.execute(
                "INSERT OR REPLACE INTO social_jobs(scope,event,state) VALUES (?,?,'running')",
                params![feed.scope, event],
            )?;
            tx.commit()?;
            let extra = ai::generate(key, &feed.threads[index], &feed.threads[..index])?;
            feed.publish(index, extra, reservation)
                .context("AI 반응을 저장하지 못했습니다. 요청 비용이 발생했을 수 있습니다.")?;
        }
    }
    view(dir, save, feed, key.is_some())
}

fn view(dir: &Path, save: &Snapshot, mut feed: Timeline, ready: bool) -> Result<Value> {
    let jobs = feed.jobs()?;
    let budget = budget::summary(&feed.db, &feed.start)?;
    let cfg = settings::load(&feed.db, &feed.scope)?;
    let version = crate::terraces::archive_version(dir, save)?
        .filter(|(scope, _)| *scope == feed.scope)
        .map(|x| x.1);
    let today = iso(save.year, save.day_code).context("날짜 오류")?;
    let community = if version.is_some() {
        supporters_log::report(&feed.db, &feed.scope, &today, save)?
    } else {
        Value::Null
    };
    let analytics = polls::report(&feed.db, &feed.scope, &today)?;
    let profiles = cfg.profiles(settings::chelsea(save));
    let activity = activity::report(&feed.db, &feed.scope, &today, &feed.threads, &cfg)?;
    feed.threads
        .retain(|t| t.event.date >= feed.start && !t.edition.as_ref().is_some_and(|d| d.muted));
    feed.threads.reverse();
    Ok(
        json!({"threads":feed.threads,"jobs":jobs,"fans":profiles,"settings":cfg,"version":version,"analytics":analytics,"activity":activity,"budget":budget,"community":community,"ready":ready,"model":ai::MODEL,"start":feed.start}),
    )
}
