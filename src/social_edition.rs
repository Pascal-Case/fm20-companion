//! Publish the cast, sources and local conversation together. A later model
//! response cannot re-roll the vote, change the cast or edit a prior post.
use super::*;
use rusqlite::OptionalExtension;
use settings::{Settings, hash};
use std::collections::BTreeMap;

pub(super) const SCHEMA:&str="
CREATE TABLE IF NOT EXISTS social_seen(scope TEXT,fixture INTEGER,version INTEGER,PRIMARY KEY(scope,fixture));
CREATE TABLE IF NOT EXISTS social_skip(scope TEXT,event TEXT,PRIMARY KEY(scope,event));
CREATE TABLE IF NOT EXISTS social_lines(id INTEGER PRIMARY KEY,scope TEXT,event TEXT,sequence INTEGER,idx INTEGER,
version INTEGER,day TEXT,author TEXT,display TEXT,body TEXT,target TEXT,UNIQUE(scope,event,sequence,idx));
CREATE INDEX IF NOT EXISTS social_author ON social_lines(scope,author,day);
CREATE TABLE IF NOT EXISTS social_polls(scope TEXT,event TEXT,day TEXT,kind TEXT,body TEXT,game TEXT,settled INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(scope,event));
CREATE UNIQUE INDEX IF NOT EXISTS lineup_day ON social_polls(scope,day) WHERE kind='lineup';
CREATE TABLE IF NOT EXISTS social_replies(scope TEXT,event TEXT,state TEXT,body TEXT,error TEXT,PRIMARY KEY(scope,event));
CREATE TABLE IF NOT EXISTS social_late(scope TEXT,event TEXT,body TEXT,PRIMARY KEY(scope,event));";

#[derive(Default)]
pub(super) struct Context<'a> {
    pub snapshot: Option<&'a Snapshot>,
    pub version: i64,
    pub games: Vec<&'a Fixture>,
    pub blues: bool,
}
impl<'a> Context<'a> {
    pub fn new(s: &'a Snapshot, club: u32, today: &str, version: i64) -> Self {
        let games = s
            .history
            .iter()
            .flat_map(|h| &h.matches)
            .filter(|f| f.us < 2 && f.sides[f.us].id == club && f.date.as_str() <= today)
            .collect();
        Self {
            snapshot: Some(s),
            games,
            version,
            blues: settings::chelsea(s),
        }
    }
    pub fn known_before(
        &self,
        db: &Connection,
        scope: &str,
        id: u32,
        version: i64,
    ) -> Result<bool> {
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM social_seen WHERE scope=? AND fixture=? AND version<=?)",
            params![scope, id, version],
            |r| r.get(0),
        )?)
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub(super) struct Quote {
    #[serde(default)]
    pub event: String,
    pub id: i64,
    pub date: String,
    pub author: String,
    pub name: String,
    pub text: String,
}
#[derive(Serialize, Deserialize, Default)]
pub(super) struct Edition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub community: Option<community::Card>,
    pub version: i64,
    pub names: BTreeMap<String, String>,
    pub voices: BTreeMap<String, String>,
    pub heat: BTreeMap<String, u8>,
    pub cast: Vec<String>,
    pub depth: u8,
    pub arguments: u8,
    pub recall: u8,
    pub second: bool,
    pub headline: String,
    pub assigned: BTreeMap<String, String>,
    pub context: Vec<String>,
    pub digest: bool,
    pub muted: bool,
}

pub(super) fn index(db: &Connection, scope: &str, t: &Thread, version: i64) -> Result<()> {
    let mut insert=db.prepare("INSERT OR IGNORE INTO social_lines(scope,event,sequence,idx,version,day,author,display,body,target) VALUES(?,?,?,?,?,?,?,?,?,?)")?;
    for (n, b) in std::iter::once(&t.local)
        .chain(&t.earlier)
        .chain(&t.extra)
        .chain(&t.follow)
        .enumerate()
    {
        for (i, p) in b.posts.iter().enumerate() {
            let name = t
                .edition
                .as_ref()
                .and_then(|ed| ed.names.get(&p.author))
                .map(String::as_str)
                .or_else(|| accounts::find(&p.author).map(|f| f.name))
                .unwrap_or(&p.author);
            let parent = p
                .parent
                .and_then(|j| b.posts.get(j))
                .map(|p| p.author.as_str())
                .or_else(|| p.quote.as_ref().map(|q| q.author.as_str()));
            insert.execute(params![
                scope,
                t.event.key,
                n as i64,
                i as i64,
                version,
                t.event.date,
                p.author,
                name,
                p.text,
                parent
            ])?;
        }
    }
    Ok(())
}

pub(super) fn quote(
    db: &Connection,
    scope: &str,
    key: &str,
    author: &str,
    before: i64,
) -> Result<Option<Quote>> {
    if before == 0 {
        return Ok(None);
    }
    Ok(db.query_row("SELECT id,day,author,display,body,event FROM social_lines WHERE scope=? AND event=? AND author=? AND sequence=0 AND version>0 AND version<? ORDER BY id LIMIT 1",
        params![scope,key,author,before],read_quote).optional()?)
}
pub fn read_quote(r: &rusqlite::Row<'_>) -> rusqlite::Result<Quote> {
    Ok(Quote {
        id: r.get(0)?,
        date: r.get(1)?,
        author: r.get(2)?,
        name: r.get(3)?,
        text: r.get(4)?,
        event: r.get(5)?,
    })
}

pub(super) fn major(e: &Event) -> bool {
    e.transfer.is_some()
        || e.sessions.len() >= 3
        || matches!(
            &e.story,
            Some(
                news::Story::Manager {
                    mood: news::Mood::Out,
                    ..
                } | news::Story::Lineup {
                    alternative: Some(_),
                    ..
                } | news::Story::Rumour { starts: 0, .. }
            )
        )
        || e.game.as_ref().is_some_and(|g| {
            g.scored <= g.conceded
                || g.scored >= 4
                || g.conceded >= 3
                || ["결승", "Final", "챔피언스", "Champions League"]
                    .iter()
                    .any(|s| g.competition.contains(s))
                || [
                    "아스널",
                    "아스날",
                    "토트넘",
                    "리버풀",
                    "맨유",
                    "Arsenal",
                    "Liverpool",
                    "Tottenham",
                    "Manchester United",
                ]
                .contains(&g.opponent.as_str())
        })
}

fn say(f: &Fan, text: String, parent: Option<usize>) -> Post {
    Post {
        author: f.handle.into(),
        text,
        parent,
        reply: false,
        recall: None,
        quote: None,
    }
}
fn heat_line(heat: u8) -> &'static str {
    [
        "",
        " ㅎㅎ",
        " ㅋㅋ",
        " 진짜 이게 맞나 ㅋㅋ",
        " 와 미쳤다 ㅋㅋㅋ",
    ][heat.min(4) as usize]
}

fn panel(e: &Event, cfg: &Settings, prior: &[Thread]) -> Vec<&'static Fan> {
    let Some(g) = &e.game else { return vec![] };
    let big = major(e);
    if cfg.legends == 0 || cfg.legends == 1 && !big {
        return vec![];
    }
    let mut all: Vec<_> = FANS
        .iter()
        .filter(|f| f.role == "legend" && cfg.enabled(f.handle))
        .collect();
    let seed = hash(&e.key);
    let mut order = vec![];
    if g.scored >= 3 {
        order.push("blue_drogba")
    }
    if g.conceded >= 2 {
        order.push("blue_terry")
    }
    if g.conceded == 0 {
        order.push("blue_cech")
    }
    if g.shots >= 15 && g.scored <= 1 {
        order.push("blue_hasselbaink")
    }
    all.sort_by_key(|f| {
        let recent = prior
            .iter()
            .rev()
            .filter(|t| t.event.date <= e.date && t.event.game.is_some())
            .take(3)
            .filter(|t| t.local.posts.iter().any(|p| p.author == f.handle))
            .count();
        let priority = if cfg.accounts.get(f.handle).is_some_and(|p| p.often) {
            0
        } else {
            order.iter().position(|h| *h == f.handle).unwrap_or(4)
        };
        (
            priority + recent * 4,
            hash(&format!("{}{}", f.handle, e.key)),
        )
    });
    all.truncate(if big { 2 + seed % 3 } else { seed % 3 });
    all
}

fn opinion(f: &Fan, g: &Match) -> String {
    let opp = &g.opponent;
    match f.handle {
        "blue_drogba" => format!(
            "{opp}전 {}골. 오늘은 마무리한 선수들부터 얘기합시다.",
            g.scored
        ),
        "blue_terry" if g.conceded > 0 => format!(
            "그러면 {}실점은요? 수비 라인에서 누가 먼저 소리쳤는지 궁금하네요.",
            g.conceded
        ),
        "blue_terry" => format!("{opp}전 무실점. 뒤에서 조율한 선수들도 박수를 받아야죠."),
        "blue_cech" => format!(
            "상대 슈팅 {}개, 실점 {}개. 골키퍼 앞에서 얼마나 공간을 줬는지도 봅시다.",
            g.against, g.conceded
        ),
        "blue_cudicini" => format!("{opp}전을 벤치에서 본 골키퍼라면 어떤 장면을 따로 공부할까요?"),
        "blue_carvalho" => {
            format!("{opp}이 슈팅하기 전에 두 센터백 사이가 얼마나 벌어졌는지부터 궁금합니다.")
        }
        "blue_cole" => format!("{opp}전에는 풀백이 올라간 뒤를 누가 메웠을까요?"),
        "blue_ivanovic" => format!("다음에 {opp}을 만나면 세트피스 때 먼 쪽을 노려 보고 싶어요."),
        "blue_azpi" => {
            format!("{opp}전 명단에서 자기 자리를 양보하고 다른 역할도 맡을 선수, 누가 떠오르나요?")
        }
        "blue_wise" => format!("{opp}전 끝나고 제일 먼저 동료를 안아 주고 싶은 선수는 누구입니까?"),
        "blue_makelele" => {
            format!("{opp}전 공격 숫자보다 공을 잃는 순간 뒤에 몇 명이 있었는지가 궁금해요.")
        }
        "blue_essien" => format!("다음 {opp}전에는 중원에서 잡자마자 전진하는 걸 더 보고 싶네요."),
        "blue_kante" => format!(
            "{opp} 상대로 슈팅을 {}개 허용했네요. 앞에서부터 같이 막아 줘야죠.",
            g.against
        ),
        "blue_ballack" => format!(
            "{opp}전 {}–{}. 중원에서 경기 템포를 바꿀 때를 잘 골랐는지 돌아봅시다.",
            g.scored, g.conceded
        ),
        "blue_lampard" => format!(
            "{opp} 상대로 슈팅 {}개. 그중 얼마나 중원에서 나왔는지 궁금하네요.",
            g.shots
        ),
        "blue_fabregas" => format!("{opp} 수비 뒤에 공을 보낸다면 어떤 두 선수를 짝지으시겠어요?"),
        "blue_joecole" => format!("{opp} 상대로 일대일을 걸어 볼 선수 한 명, 누구를 고르시겠어요?"),
        "blue_zola" => {
            format!("{opp}전에서 한 장면만 다시 본다면 전 공격이 시작된 순간을 고르겠어요.")
        }
        "blue_hazard" => format!("다음 {opp}전엔 측면에서 하고 싶은 대로 한번 해 보게 두죠!"),
        "blue_hasselbaink" => format!(
            "슈팅 {}회에서 {}골. 골잡이라면 놓친 기회부터 떠올립니다.",
            g.shots, g.scored
        ),
        _ => format!("{opp} 수비수한테 오늘 제일 상대하기 싫었던 선수가 누군지 물어보고 싶네요."),
    }
}

pub(super) struct Desk<'a> {
    pub db: &'a Connection,
    pub scope: &'a str,
    pub cfg: &'a Settings,
    pub ctx: &'a Context<'a>,
}

impl Desk<'_> {
    fn returning(
        &self,
        e: &Event,
        prior: &[Thread],
        ballot: Option<&polls::Ballot>,
    ) -> Result<Option<(Quote, String)>> {
        if self.ctx.version == 0 {
            return Ok(None);
        }
        if let Some(p) = ballot
            && let Some(out) = p.result.as_ref().filter(|o| o.pick.is_some())
        {
            let mut claims: Vec<_> = p
                .votes
                .iter()
                .filter(|(a, _)| self.cfg.enabled(a))
                .collect();
            claims.sort_by_key(|(_, v)| Some(**v) != out.pick);
            for (h, v) in claims {
                if let Some(q) = quote(self.db, self.scope, &p.event, h, self.ctx.version)? {
                    let line = match out.pick {
                        Some(w) if w == *v => format!(
                            "{} 쪽에 한 표 던졌는데 맞혔네요. 명단 뜨자마자 이 자리부터 봤어요!",
                            p.labels[w]
                        ),
                        Some(w) => format!(
                            "{} 쪽으로 봤는데 이번엔 {}였네요. 제 예상은 빗나갔습니다.",
                            p.labels[*v],
                            out.actual.as_deref().unwrap_or(&p.labels[w])
                        ),
                        None => "명단은 확인했는데 이 자리 예측은 채점하기 어렵겠네요.".into(),
                    };
                    return Ok(Some((q, line)));
                }
            }
        }
        let fixture = self
            .ctx
            .games
            .iter()
            .find(|f| e.game.is_some() && Event::fixture(f).key == e.key);
        for t in prior.iter().rev().filter(|t| t.event.date < e.date) {
            let old = &t.event;
            if old.game.is_some()
                || old.players.is_empty()
                || (!matches!(old.story, Some(news::Story::Rumour { .. })) && old.story.is_some())
            {
                continue;
            }
            if let Some(f) = fixture {
                if matches!(old.transfer, Some(moves::Kind::Goodbye)) {
                    continue;
                }
                let in_team = |g: &Fixture| {
                    g.lineup.iter().any(|p| {
                        p.uid == old.players[0].uid
                            && if old.transfer.is_some() {
                                p.played
                            } else {
                                p.started
                            }
                    })
                };
                if !in_team(f) {
                    continue;
                }
                if self
                    .ctx
                    .games
                    .iter()
                    .any(|g| g.date > old.date && g.date < f.date && in_team(g))
                {
                    continue;
                }
            } else if e.transfer.is_none()
                || e.players.first().map(|p| p.uid) != Some(old.players[0].uid)
            {
                continue;
            }
            if let Some(a) = t
                .local
                .posts
                .iter()
                .find(|p| self.cfg.enabled(&p.author) && p.text.contains(&old.players[0].name))
                && let Some(q) = quote(self.db, self.scope, &old.key, &a.author, self.ctx.version)?
            {
                let name = &old.players[0].name;
                let line = if e.transfer.is_some() {
                    format!("{name} 소식, 이제 구단 글로 보네요. 이때 이야기했던 게 떠올라요.")
                } else if old.transfer.is_some() {
                    format!("{name} 뛰는 걸 기다렸는데 드디어 명단에 출전 기록이 올라왔네요!")
                } else {
                    format!("오늘 선발 명단에 {name}! 지난번에 얘기했던 선수라 더 반갑네요.")
                };
                return Ok(Some((q, line)));
            }
        }
        Ok(None)
    }

    pub(super) fn size(&self, e: &Event) -> usize {
        let mut size = usize::from(self.cfg.people).min(self.cfg.pool().len());
        match self.cfg.frequency(e) {
            0 => 0,
            2 if !major(e) => {
                size -= size / 4;
                size
            }
            _ => size,
        }
    }

    pub fn compose(
        &self,
        t: &mut Thread,
        prior: &[Thread],
        ballot: Option<&polls::Ballot>,
        compact: bool,
        headline: String,
    ) -> Result<()> {
        let e = &t.event;
        let cfg = self.cfg;
        let mut ed = Edition {
            version: self.ctx.version,
            depth: cfg.depth,
            arguments: cfg.arguments,
            recall: cfg.recall,
            second: cfg.second && major(e) && cfg.depth > 0 && e.game.is_some(),
            headline,
            muted: compact,
            ..Default::default()
        };
        let seed = hash(&e.key);
        let mut pool = cfg.pool();
        let fixture = match_topics::fixture(self.ctx, e).filter(|_| !compact);
        let topics = fixture
            .map(|f| match_topics::select(self.ctx, f, prior, ballot))
            .unwrap_or_default();
        let returning_fans = if let Some(topic) = topics.first() {
            supporters_log::regulars(self, topic, e)?
        } else {
            Vec::new()
        };
        let mut speakers = pool
            .iter()
            .copied()
            .filter(|f| f.role == "fan")
            .collect::<Vec<_>>();
        let same = |p: &&Thread| {
            p.event.date <= e.date
                && p.event.game.is_some() == e.game.is_some()
                && p.event.transfer.is_some() == e.transfer.is_some()
                && p.event.story.as_ref().map(news::Story::author)
                    == e.story.as_ref().map(news::Story::author)
        };
        let previous = prior.iter().rev().find(same);
        let ballot_result = ballot.and_then(|p| p.result.as_ref());
        if let Some(out) = ballot_result
            && ed.headline.is_empty()
        {
            ed.headline = out.summary.clone()
        }
        let returning = if compact {
            None
        } else {
            self.returning(e, prior, ballot)?
        };
        let last = returning.as_ref().map(|(q, _)| q.author.as_str());
        let partner = if let Some(h) = last {
            self.db.query_row("SELECT CASE WHEN author=?1 THEN target ELSE author END FROM social_lines
                WHERE scope=?2 AND (author=?1 OR target=?1) AND target<>author AND day<=?3 AND version>0 AND version<?4
                ORDER BY day DESC,id DESC LIMIT 1",params![h,self.scope,e.date,self.ctx.version],|r|r.get::<_,String>(0)).optional()?
        } else {
            None
        };
        let rank = |f: &&Fan| {
            let pref = cfg.accounts.get(f.handle);
            let focus = pref.is_some_and(|p| {
                let interest = p.interest.trim().to_lowercase();
                let topic = p.topic.trim();
                !interest.is_empty()
                    && e.players
                        .iter()
                        .any(|a| a.name.to_lowercase().contains(&interest))
                    || !topic.is_empty()
                        && (e.subject().contains(topic) || t.local.caption.contains(topic))
            });
            let main = if Some(f.handle) == last {
                0
            } else if partner.as_deref() == Some(f.handle) {
                1
            } else if focus
                || topics.first().is_some_and(|topic| {
                    pref.is_some_and(|p| {
                        !p.interest.trim().is_empty()
                            && topic
                                .name
                                .to_lowercase()
                                .contains(&p.interest.trim().to_lowercase())
                    })
                })
            {
                2
            } else if returning_fans.iter().any(|id| id == f.handle) {
                3
            } else if pref.is_some_and(|p| p.often) {
                4
            } else if topics
                .first()
                .is_some_and(|topic| topic.interest().iter().any(|kw| cfg.voice(f).contains(kw)))
            {
                5
            } else {
                6
            };
            let recent = prior
                .iter()
                .rev()
                .filter(|t| t.event.date <= e.date)
                .take(4)
                .filter(|t| t.local.posts.iter().any(|p| p.author == f.handle))
                .count();
            let repeat = previous
                .is_some_and(|t| t.local.posts.first().is_some_and(|p| p.author == f.handle));
            (
                if repeat && main > 1 { 7 } else { main },
                recent,
                hash(&format!("{}-{}", f.handle, seed)),
            )
        };
        speakers.sort_by_key(rank);
        pool.sort_by_key(rank);
        let size = if compact { 0 } else { self.size(e) };
        let guests = if fixture.is_some() {
            community::guest_count(cfg, size)
        } else {
            0
        };
        if cfg.frequency(e) == 3 && cfg.arguments > 0 {
            ed.arguments = ed.arguments.saturating_add(25).min(100)
        }
        let nr = (size * usize::from(cfg.rivals) + 50) / 100;
        let visitors: Vec<_> = pool
            .iter()
            .copied()
            .filter(|f| f.role == "rival")
            .take(nr)
            .collect();
        speakers.truncate(size.saturating_sub(visitors.len() + guests));
        let panel = if self.ctx.blues && !compact {
            panel(e, cfg, prior)
        } else {
            vec![]
        };
        if e.story.is_none() {
            t.local.posts = local_posts(e, prior, &speakers);
        }
        let mut local = Vec::new();
        if let Some(p) = ballot.filter(|p| p.result.is_none() && !p.votes.is_empty()) {
            if !p.xi.is_empty() {
                t.local.caption = format!("{} 예상 선발입니다. {}", p.kickoff, p.question)
            }
            speakers.retain(|f| p.votes.contains_key(f.handle));
            if let Some(first) = speakers.first()
                && let Some(pos) = speakers
                    .iter()
                    .position(|f| p.votes[f.handle] != p.votes[first.handle])
            {
                speakers.swap(1, pos);
            }
            for (i, f) in speakers.iter().enumerate() {
                let choice = &p.labels[p.votes[f.handle]];
                ed.assigned.insert(f.handle.into(), choice.clone());
                if i >= 2 {
                    continue;
                }
                let text = if p.xi.is_empty() {
                    match p.votes[f.handle] {
                        0 => "저는 지지합니다. 지금까지 맞춰 온 호흡을 더 보고 싶어요.".to_owned(),
                        1 => "더 지켜보자에 한 표. 다음 경기 선발까지 보고 판단할게요.".to_owned(),
                        _ => "변화 필요에 한 표. 선수 조합부터 다시 짜야 한다고 봐요.".to_owned(),
                    }
                } else if i == 0 {
                    format!("{} 선발은 {choice} 쪽에 걸어 봅니다.", p.slots[p.contest])
                } else {
                    format!("제 예상은 {choice}. 이번 명단에서 제일 먼저 확인할 자리네요.")
                };
                local.push(say(f, text, (i == 1 && cfg.depth > 0).then_some(0)));
            }
        } else if let Some((q, line)) = returning
            && let Some(f) = speakers.first().filter(|f| f.handle == q.author)
        {
            let mut p = say(f, line, None);
            p.quote = Some(q);
            local.push(p);
            if cfg.depth > 0 && speakers.len() > 1 {
                let answer = ballot_result.map_or_else(
                    || "다음 명단에서는 어떤 역할을 맡을까요?".to_owned(),
                    |r| format!("명단은 {}명 맞혔네요. 자리도 같이 봐야겠어요.", r.xi),
                );
                local.push(say(speakers[1], answer, Some(0)));
                if cfg.depth >= 2 {
                    let text = match ballot_result {
                        Some(r) if r.xi == 11 => {
                            "명단은 다 맞아도 어디 서느냐에 따라 경기가 달라지죠.".into()
                        }
                        Some(r) => format!(
                            "{}명이나 예상 밖이었으니 다음엔 조합부터 다시 봐야겠어요.",
                            11 - r.xi
                        ),
                        None => "저는 선발로 얼마나 꾸준히 나오는지부터 보려고요.".into(),
                    };
                    local.push(say(f, text, Some(1)))
                }
            }
        } else {
            for (i, p) in t.local.posts.drain(..).enumerate() {
                if let Some(f) = speakers.get(if p.parent == Some(1) { 0 } else { i }) {
                    if p.parent
                        .is_some_and(|j| j >= local.len() || i > usize::from(cfg.depth))
                    {
                        continue;
                    }
                    let mut p = p;
                    p.author = f.handle.to_string();
                    p.recall = if hash(&format!("{seed}/{}", f.handle)) % 100 < cfg.recall as usize
                    {
                        history(prior, e, f).into_iter().next().map(|(_, m)| m)
                    } else {
                        None
                    };
                    if e.game.is_some() && i == 0 {
                        p.text.push_str(heat_line(cfg.heat(f, &e.key)))
                    }
                    if !p.reply && cfg.depth == 0 {
                        p.parent = None
                    }
                    local.push(p)
                }
            }
            if e.story.is_none()
                && speakers.len() > 4
                && cfg.depth > 0
                && local.len() >= 4
                && cfg.arguments > 0
            {
                t.local.posts = local;
                local_discussion(t);
                local = std::mem::take(&mut t.local.posts);
                local[4].author = speakers[4].handle.into();
                if cfg.depth < 2 {
                    local.truncate(5)
                }
            }
        }
        t.local.posts = local;
        if let Some(g) = t.event.game.clone() {
            let mut column = std::mem::take(&mut t.local.posts);
            news::match_column(t);
            let extra = std::mem::take(&mut t.local.posts);
            if !compact {
                let mut reporter = extra.into_iter();
                if let Some(mut p) = reporter.next()
                    && cfg.enabled("pressbox")
                {
                    if let Some(f) = accounts::find("pressbox")
                        && cfg.heat(f, &t.event.key) >= 3
                    {
                        p.text.push_str(" 결과만 보고 넘어갈 경기는 아니죠.");
                    }
                    column.push(p)
                }
                if let Some(v) = visitors.first() {
                    let root = column.len();
                    if let Some(mut p) = reporter.next() {
                        if p.author != v.handle {
                            p.text = format!(
                                "{}전 {}–{}라니. 다음에도 이 흐름일까?",
                                g.opponent, g.scored, g.conceded
                            )
                        }
                        p.author = v.handle.into();
                        column.push(p);
                        if cfg.depth > 0
                            && let Some(f) = speakers.first()
                        {
                            let line = if g.scored > g.conceded {
                                format!(
                                    "{}전 승리부터 즐기고 올게요. 다음에도 지켜봐 주세요!",
                                    g.opponent
                                )
                            } else if g.scored == g.conceded {
                                format!(
                                    "{} 상대로 한 골만 더 넣었으면 여기 못 오셨을 텐데요.",
                                    g.opponent
                                )
                            } else {
                                format!("{}전은 아쉬웠죠. 다음 경기 끝나고 또 봅시다.", g.opponent)
                            };
                            column.push(say(f, line, Some(root)))
                        }
                    }
                }
            }
            let first = column.len();
            for (i, f) in panel.iter().enumerate() {
                let mut text = opinion(f, &g);
                let mut source = None;
                if f.handle == "blue_cech"
                    && g.conceded == 0
                    && self.ctx.version > 0
                    && let Some(old) = prior
                        .iter()
                        .rev()
                        .filter(|old| old.event.date < t.event.date && old.event.game.is_some())
                        .take(3)
                        .find(|t| {
                            t.event.game.as_ref().is_some_and(|m| m.conceded >= 2)
                                && t.local.posts.iter().any(|p| p.author == "blue_terry")
                        })
                {
                    source = quote(
                        self.db,
                        self.scope,
                        &old.event.key,
                        "blue_terry",
                        self.ctx.version,
                    )?;
                    if source.is_some() {
                        text = format!(
                            "지난번 실점 얘기가 떠오르네요. 오늘은 {} 상대로 끝까지 무실점이었습니다.",
                            g.opponent
                        );
                    }
                }
                text.push_str(heat_line(cfg.heat(f, &t.event.key)));
                let mut p = say(
                    f,
                    text,
                    (i > 0 && cfg.depth > 0 && source.is_none()).then_some(first),
                );
                p.quote = source;
                column.push(p);
            }
            if !panel.is_empty()
                && cfg.depth > 0
                && let Some(f) = speakers.last()
            {
                column.push(say(
                    f,
                    format!("{} 얘기 나오니까 하이라이트 다시 보고 싶네요.", g.opponent),
                    Some(first),
                ))
            }
            t.local.posts = column;
        }
        let e = &t.event;
        for f in speakers.iter().chain(&visitors).chain(&panel) {
            ed.cast.push(f.handle.into());
        }
        for f in FANS.iter().filter(|f| {
            ed.cast.iter().any(|h| h == f.handle)
                || t.local.posts.iter().any(|p| p.author == f.handle)
                || e.story.as_ref().map(news::Story::author) == Some(f.handle)
        }) {
            ed.names.insert(f.handle.into(), cfg.name(f).into());
            ed.heat.insert(f.handle.into(), cfg.heat(f, &e.key));
            ed.voices.insert(f.handle.into(), cfg.voice(f));
        }
        if let Some(prev) = previous
            && let Some(p) = prev.local.posts.first()
            && self.ctx.version > 0
            && prev
                .edition
                .as_ref()
                .is_some_and(|d| d.version > 0 && d.version < self.ctx.version)
        {
            ed.context
                .push(format!("{} @{} · {}", prev.event.date, p.author, p.text));
        }
        // If a stock reaction was just published by this same person, omit the
        // whole repeated exchange. Keep stored quotes and ballot choices intact.
        if ballot.is_none() {
            let mut positions = vec![None; t.local.posts.len()];
            let mut keep = Vec::new();
            for (i, mut post) in t.local.posts.drain(..).enumerate() {
                if let Some(parent) = post.parent {
                    let Some(index) = positions.get(parent).copied().flatten() else {
                        continue;
                    };
                    post.parent = Some(index);
                }
                if post.quote.is_none()
                    && prior
                        .iter()
                        .rev()
                        .filter(|t| t.event.date <= e.date)
                        .take(12)
                        .flat_map(|t| &t.local.posts)
                        .any(|p| p.author == post.author && p.text == post.text)
                {
                    continue;
                }
                positions[i] = Some(keep.len());
                keep.push(post)
            }
            t.local.posts = keep;
        }
        if let Some(f) = fixture {
            ed.community = Some(community::compose(
                self, t, f, topics, &speakers, prior, ballot,
            )?);
        }
        t.edition = Some(ed);
        Ok(())
    }
}
