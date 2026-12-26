//! Derived records can only point at real, immutable posts in this career.
//! Neither AI text, a user's hearts, nor opposing fans cast a player vote.
use super::*;
use edition::{Desk, Quote};
use match_topics::Topic;
use rusqlite::OptionalExtension;
use std::collections::{BTreeMap, BTreeSet};

pub(super) const SCHEMA:&str="
CREATE TABLE IF NOT EXISTS terrace_reactions(
 scope TEXT NOT NULL,line INTEGER NOT NULL,voter TEXT NOT NULL,choice INTEGER NOT NULL CHECK(choice BETWEEN -1 AND 1),
 PRIMARY KEY(scope,line,voter)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS terrace_views(
 scope TEXT NOT NULL,line INTEGER NOT NULL,fixture INTEGER NOT NULL,season INTEGER NOT NULL,person TEXT NOT NULL,
 issue TEXT NOT NULL,stance INTEGER NOT NULL,nickname TEXT,against TEXT,summary TEXT NOT NULL,
 PRIMARY KEY(scope,line));
CREATE INDEX IF NOT EXISTS terrace_person ON terrace_views(scope,person,issue);
CREATE TABLE IF NOT EXISTS terrace_highlights(
 scope TEXT,event TEXT,season INTEGER,category TEXT,line INTEGER,weight INTEGER,
 PRIMARY KEY(scope,event,category));
CREATE TABLE IF NOT EXISTS terrace_awards(scope TEXT,season INTEGER,body TEXT,PRIMARY KEY(scope,season));";

fn identity(snapshot: Option<&Snapshot>, t: &Topic) -> Option<String> {
    if t.uid == 0 {
        return None;
    }
    let mut players = snapshot?.players.iter().filter(|p| p.uid == t.uid);
    let p = players.next()?;
    if players.next().is_some() || p.name != t.name || p.birth_year == 0 {
        return None;
    }
    Some(format!("{}/{}/{}", p.uid, p.birth_year, p.birth_day?))
}
fn line_id(d: &Desk<'_>, key: &str, i: usize) -> Result<i64> {
    Ok(d.db.query_row(
        "SELECT id FROM social_lines WHERE scope=? AND event=? AND sequence=0 AND idx=?",
        params![d.scope, key, i as i64],
        |r| r.get(0),
    )?)
}

pub(super) fn regulars(d: &Desk<'_>, topic: &Topic, e: &Event) -> Result<Vec<String>> {
    let Some(person) = identity(d.ctx.snapshot, topic) else {
        return Ok(vec![]);
    };
    let mut q=d.db.prepare("SELECT l.author FROM terrace_views v JOIN social_lines l ON l.scope=v.scope AND l.id=v.line
        WHERE v.scope=? AND v.person=? AND v.issue=? AND l.day<? AND l.version>0 AND l.version<?
        GROUP BY l.author ORDER BY MAX(l.day) DESC,COUNT(*) DESC,l.author LIMIT 3")?;
    Ok(q.query_map(
        params![d.scope, person, topic.subject(), e.date, d.ctx.version],
        |r| r.get(0),
    )?
    .collect::<rusqlite::Result<_>>()?)
}
// Use the last public position for each reader, within the last five
// relevant games only. A renamed account keeps its stable handle.
pub(super) fn positions(d: &Desk<'_>, topic: &Topic, e: &Event) -> Result<BTreeMap<String, i8>> {
    let Some(person) = identity(d.ctx.snapshot, topic) else {
        return Ok(BTreeMap::new());
    };
    let mut q=d.db.prepare("SELECT l.author,v.stance,l.event FROM terrace_views v JOIN social_lines l ON l.id=v.line AND l.scope=v.scope
        WHERE v.scope=? AND v.person=? AND v.issue=? AND l.day<? AND l.version>0 AND l.version<? ORDER BY l.day DESC,l.id DESC LIMIT 30")?;
    let mut rows = q.query(params![
        d.scope,
        person,
        topic.subject(),
        e.date,
        d.ctx.version
    ])?;
    let mut positions = BTreeMap::new();
    let mut events = BTreeSet::new();
    while let Some(row) = rows.next()? {
        events.insert(row.get::<_, String>(2)?);
        if events.len() > 5 {
            break;
        }
        positions.entry(row.get(0)?).or_insert(row.get(1)?);
    }
    Ok(positions)
}
pub(super) fn changed(
    d: &Desk<'_>,
    e: &Event,
    topic: &Topic,
    author: &str,
    stance: i8,
) -> Result<Option<Quote>> {
    let Some(person) = identity(d.ctx.snapshot, topic) else {
        return Ok(None);
    };
    let prior=d.db.query_row("SELECT l.id,l.day,l.author,l.display,l.body,l.event,v.stance FROM terrace_views v
        JOIN social_lines l ON l.id=v.line AND l.scope=v.scope WHERE v.scope=? AND v.person=? AND v.issue=?
        AND l.author=? AND l.day<? AND l.version>0 AND l.version<? ORDER BY l.day DESC,l.id DESC LIMIT 1",
        params![d.scope,person,topic.subject(),author,e.date,d.ctx.version],|r|Ok((edition::read_quote(r)?,r.get::<_,i8>(6)?))).optional()?;
    Ok(prior.filter(|(_, old)| *old == -stance).map(|(q, _)| q))
}

pub(super) fn record(d: &Desk<'_>, t: &Thread) -> Result<()> {
    let Some(card) = t
        .edition
        .as_ref()
        .and_then(|a| a.community.as_ref())
        .filter(|c| c.official)
    else {
        return Ok(());
    };
    let key = &t.event.key;
    let year = budget::year(&t.event.date);
    let highlight = |kind: &str, id: i64, weight: i64| -> Result<()> {
        d.db.execute(
            "INSERT OR IGNORE INTO terrace_highlights VALUES(?,?,?,?,?,?)",
            params![d.scope, key, year, kind, id, weight],
        )?;
        Ok(())
    };
    if let Some(i) = card.minority
        && let Some(q) = &t.local.posts[i].quote
    {
        let p: String = d.db.query_row(
            "SELECT body FROM social_polls WHERE scope=? AND event=? AND settled=1",
            params![d.scope, q.event],
            |r| r.get(0),
        )?;
        let p: polls::Ballot = serde_json::from_str(&p)?;
        if let Some(w) = p.result.as_ref().and_then(|r| r.pick) {
            let hit = p.votes.values().filter(|v| **v == w).count();
            highlight(
                "가장 뜻밖의 적중",
                q.id,
                10000 - (10000 * hit / p.votes.len()) as i64,
            )?;
        }
    }
    let topic = card.topics.first();
    let person = topic.and_then(|t| identity(d.ctx.snapshot, t));
    let mut put =
        d.db.prepare("INSERT OR IGNORE INTO terrace_reactions VALUES(?,?,?,?)")?;
    for view in &card.opinions {
        let post = &t.local.posts[view.index];
        let id = line_id(d, key, view.index)?;
        for (voter, choice) in &view.votes {
            put.execute(params![d.scope, id, voter, choice])?;
        }
        let (Some(person), Some(topic)) = (&person, topic) else {
            continue;
        };
        let opposed = post
            .parent
            .and_then(|i| {
                card.opinions
                    .iter()
                    .find(|a| a.index == i && a.stance * view.stance < 0)
            })
            .map(|v| &t.local.posts[v.index].author);
        d.db.execute(
            "INSERT OR IGNORE INTO terrace_views VALUES(?,?,?,?,?,?,?,?,?,?)",
            params![
                d.scope,
                id,
                card.fixture,
                year,
                person,
                topic.subject(),
                view.stance,
                view.nickname,
                opposed,
                t.event.subject()
            ],
        )?;
    }
    Ok(())
}

#[derive(Default)]
struct Season {
    events: Vec<MatchView>,
    support: BTreeMap<String, usize>,
    critique: BTreeMap<String, usize>,
    aliases: BTreeMap<String, Vec<Quote>>,
    pairs: BTreeMap<(String, String, String), BTreeSet<String>>,
}
struct MatchView {
    event: String,
    day: String,
    issue: String,
    summary: String,
    posts: Vec<(Quote, i8)>,
}
impl MatchView {
    fn counts(&self) -> [usize; 3] {
        let mut c = [0; 3];
        for (_, v) in &self.posts {
            c[usize::from((1 - *v) as u8)] += 1
        }
        c
    }
    fn reversal(&self, old: &Self) -> Option<&Quote> {
        if self.issue != old.issue || self.posts.len() < 5 || old.posts.len() < 5 {
            return None;
        }
        let [a, _, b] = self.counts();
        let [x, _, y] = old.counts();
        if a == b || x == y || a.cmp(&b) == x.cmp(&y) {
            return None;
        }
        self.posts
            .iter()
            .find(|(p, s)| {
                *s != 0
                    && old
                        .posts
                        .iter()
                        .any(|(q, v)| p.author == q.author && *v == -*s)
            })
            .map(|v| &v.0)
    }
}

fn read(
    db: &Connection,
    scope: &str,
    today: &str,
    year: Option<i64>,
) -> Result<BTreeMap<String, Season>> {
    let mut query = db.prepare(
        "SELECT l.id,l.day,l.author,l.display,l.body,l.event,v.person,v.issue,v.stance,v.nickname,
      CASE WHEN l.target=v.against AND EXISTS(
        SELECT 1 FROM social_lines b JOIN terrace_views u ON b.scope=u.scope AND b.id=u.line
        WHERE b.scope=l.scope AND b.event=l.event AND b.author=v.against AND b.sequence=0
        AND b.id<l.id AND u.person=v.person AND u.issue=v.issue AND u.stance*v.stance<0)
      THEN v.against END,v.summary
      FROM terrace_views v JOIN social_lines l ON l.scope=v.scope AND l.id=v.line
      WHERE v.scope=?1 AND l.day<=?2 AND l.version>0 AND (?3 IS NULL OR v.season=?3)
      ORDER BY l.day,l.event,l.id",
    )?;
    let mut rows = query.query(params![scope, today, year])?;
    let mut all = BTreeMap::<String, Season>::new();
    while let Some(row) = rows.next()? {
        let q = edition::read_quote(row)?;
        let person: String = row.get(6)?;
        let issue: String = row.get(7)?;
        let v: i8 = row.get(8)?;
        if !(-1..=1).contains(&v) {
            continue;
        }
        let s = all.entry(person).or_default();
        if let Some(alias) = row
            .get::<_, Option<String>>(9)?
            .filter(|a| q.text.contains(a))
        {
            s.aliases.entry(alias).or_default().push(q.clone())
        }
        if let Some(b) = row.get::<_, Option<String>>(10)?.filter(|b| b != &q.author) {
            let mut pair = [b, q.author.clone()];
            pair.sort();
            s.pairs
                .entry((pair[0].clone(), pair[1].clone(), issue.clone()))
                .or_default()
                .insert(q.event.clone());
        }
        if s.events.last().is_none_or(|g| g.event != q.event) {
            s.events.push(MatchView {
                event: q.event.clone(),
                day: q.date.clone(),
                issue,
                summary: row.get(11)?,
                posts: vec![],
            })
        }
        let posts = &mut s.events.last_mut().unwrap().posts;
        posts.retain(|(p, _)| p.author != q.author);
        posts.push((q, v))
    }
    for season in all.values_mut() {
        for g in &season.events {
            for (p, v) in &g.posts {
                if *v > 0 {
                    *season.support.entry(p.author.clone()).or_default() += 1
                }
                if *v < 0 {
                    *season.critique.entry(p.author.clone()).or_default() += 1
                }
            }
        }
    }
    Ok(all)
}

fn rivalries(s: &Season) -> Vec<(&String, &String, &String, usize)> {
    s.pairs
        .iter()
        .filter(|((_, _, issue), events)| {
            events.len() >= 3
                && s.events
                    .iter()
                    .rev()
                    .filter(|e| e.issue == *issue)
                    .take(5)
                    .any(|e| events.contains(&e.event))
        })
        .map(|((a, b, issue), events)| (a, b, issue, events.len()))
        .collect()
}
fn reversal(s: &Season) -> Option<&Quote> {
    for (i, current) in s.events.iter().enumerate().rev() {
        if let Some(old) = s.events[..i]
            .iter()
            .rev()
            .find(|o| o.issue == current.issue && o.posts.len() >= 5)
            && let Some(q) = current.reversal(old)
        {
            return Some(q);
        }
    }
    None
}

pub(super) fn close_seasons(db: &Connection, scope: &str, today: &str) -> Result<()> {
    let mut years=db.prepare("SELECT DISTINCT season FROM (SELECT season FROM terrace_views WHERE scope=?1 UNION SELECT season FROM terrace_highlights WHERE scope=?1)
        WHERE season<?2 AND season NOT IN (SELECT season FROM terrace_awards WHERE scope=?1)")?;
    let pending = years
        .query_map(params![scope, budget::year(today)], |r| r.get::<_, i64>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for year in pending {
        let mut winners = vec![];
        let surprise=db.query_row("SELECT l.id,l.day,l.author,l.display,l.body,l.event FROM terrace_highlights h
        JOIN social_lines l ON l.scope=h.scope AND l.id=h.line WHERE h.scope=? AND h.season=? ORDER BY h.weight DESC,l.id LIMIT 1",
            params![scope,year],edition::read_quote).optional()?;
        if let Some(q) = surprise {
            winners.push(json!({"title":"가장 뜻밖의 적중","quote":q}))
        }
        let rows = read(db, scope, today, Some(year))?;
        let pair = rows
            .values()
            .flat_map(|s| {
                rivalries(s)
                    .into_iter()
                    .map(move |(a, b, issue, n)| (s, a, b, issue, n))
            })
            .max_by_key(|(_, _, _, _, n)| *n);
        if let Some((s, a, b, issue, n)) = pair
            && let Some((q, _)) = s
                .events
                .iter()
                .rev()
                .filter(|e| s.pairs[&(a.clone(), b.clone(), issue.clone())].contains(&e.event))
                .flat_map(|e| &e.posts)
                .find(|(p, _)| &p.author == a || &p.author == b)
        {
            winners.push(json!({"title":format!("가장 오래 이어진 논쟁 · {n}경기"),"quote":q}))
        }
        if winners.len() < 2
            && let Some(q) = rows
                .values()
                .filter_map(reversal)
                .find(|q| !winners.iter().any(|v| v["quote"]["id"] == q.id))
        {
            winners.push(json!({"title":"선수 여론이 바뀐 경기","quote":q}))
        }
        db.execute(
            "INSERT OR IGNORE INTO terrace_awards VALUES(?,?,?)",
            params![scope, year, serde_json::to_string(&winners)?],
        )?;
    }
    Ok(())
}

pub(super) fn report(db: &Connection, scope: &str, today: &str, save: &Snapshot) -> Result<Value> {
    let mut players = json!({});
    let mut disputes = BTreeMap::<String, BTreeMap<String, usize>>::new();
    let mut all = read(db, scope, today, None)?;

    let mut unique = BTreeSet::new();
    let duplicates = save
        .players
        .iter()
        .filter_map(|p| (!unique.insert(p.uid)).then_some(p.uid))
        .collect::<BTreeSet<_>>();
    for p in save.players.iter().filter(|p| !duplicates.contains(&p.uid)) {
        let Some(day) = p.birth_day else { continue };
        let Some(s) = all.remove(&format!("{}/{}/{day}", p.uid, p.birth_year)) else {
            continue;
        };
        let top = |m: &BTreeMap<String, usize>, side: i8| {
            m.iter().max_by_key(|(_, n)| **n).and_then(|(h, n)| {
                let q = s
                    .events
                    .iter()
                    .rev()
                    .flat_map(|e| &e.posts)
                    .find(|(q, v)| q.author == *h && *v == side)?;
                Some(json!([h, n, q.0]))
            })
        };
        let games=s.events.iter().rev().take(12).map(|m|{
            let example=m.posts.iter().find(|(q,_)|q.text.contains(&p.name)).unwrap_or(&m.posts[0]);
            json!({"event":m.event,"date":m.day,"subject":m.issue,"summary":m.summary,"counts":m.counts(),"quote":example.0})
        }).collect::<Vec<_>>();
        let alias = s
            .aliases
            .iter()
            .find(|(_, posts)| {
                posts
                    .iter()
                    .any(|q| q.author != posts[0].author && q.event != posts[0].event)
            })
            .map(|(name, posts)| json!({"name":name,"quote":posts[0]}));
        for (a, b, _, n) in rivalries(&s) {
            for (x, y) in [(a, b), (b, a)] {
                *disputes
                    .entry(x.clone())
                    .or_default()
                    .entry(y.clone())
                    .or_default() += n;
            }
        }
        let turn = reversal(&s);
        let previous = turn.and_then(|q| {
            let idx = s.events.iter().position(|m| m.event == q.event)?;
            let game = &s.events[idx];
            let old = s.events[..idx]
                .iter()
                .rev()
                .find(|p| p.issue == game.issue && p.posts.len() >= 5)?;
            old.posts
                .iter()
                .find(|(p, _)| p.author == q.author)
                .map(|(p, _)| p)
        });
        players[p.uid.to_string()] = json!({"name":p.name,"games":games,"support":top(&s.support,1),"critical":top(&s.critique,-1),
            "alias":alias,"turn":turn,"previous":previous});
    }
    let mut awards = json!({});
    let mut query=db.prepare("SELECT season,body FROM terrace_awards WHERE scope=? AND season<? ORDER BY season DESC LIMIT 6")?;
    let mut rows = query.query(params![scope, budget::year(today)])?;
    while let Some(row) = rows.next()? {
        let mut items: Vec<Value> = serde_json::from_str(&row.get::<_, String>(1)?)?;
        items.retain(|v| {
            db.query_row(
                "SELECT 1 FROM social_lines WHERE scope=? AND id=? AND body=?",
                params![
                    scope,
                    v["quote"]["id"].as_i64(),
                    v["quote"]["text"].as_str()
                ],
                |_| Ok(()),
            )
            .is_ok()
        });
        if !items.is_empty() {
            awards[row.get::<_, i64>(0)?.to_string()] = json!(items)
        }
    }
    let mut events = json!({});
    let mut q=db.prepare("SELECT event,json_extract(body,'$.edition.community.fixture'),json_extract(body,'$.edition.community.topics[0].title'),json_extract(body,'$.edition.community.topics[0].fact') FROM threads
        WHERE scope=? AND date<=? AND json_type(body,'$.edition.community.fixture')='integer'")?;
    let mut rows = q.query(params![scope, today])?;
    while let Some(row) = rows.next()? {
        events[row.get::<_, String>(0)?] = json!({"fixture":row.get::<_,u32>(1)?,"topic":row.get::<_,Option<String>>(2)?,"fact":row.get::<_,Option<String>>(3)?})
    }
    Ok(
        json!({"players":players,"events":events,"awards":awards,"disputes":disputes,"revision":save.imported_unix_ms}),
    )
}
