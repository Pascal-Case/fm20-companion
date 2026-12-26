//! Read models derived from the immutable, scoped publication index.
use super::*;
use rusqlite::OptionalExtension;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
struct Topic {
    writers: BTreeSet<String>,
    events: BTreeSet<String>,
    count: usize,
    latest: usize,
    source: i64,
}
impl Topic {
    fn add(&mut self, author: &str, event: &str, i: usize, id: i64) {
        self.writers.insert(author.into());
        self.events.insert(event.into());
        self.count += 1;
        if self.source == 0 || i < self.latest {
            self.source = id;
            self.latest = i;
        }
    }
}

pub(super) fn context(db: &Connection, scope: &str, t: &mut Thread) -> Result<()> {
    let Some(ed) = t.edition.as_mut().filter(|d| d.version > 0) else {
        return Ok(());
    };
    let mut pair=db.prepare("SELECT author,target,body FROM social_lines WHERE scope=? AND day<=? AND version>0 AND version<? AND author=? AND target=? ORDER BY id DESC LIMIT 1")?;
    for cast in ed.cast.as_chunks::<2>().0.iter().take(5) {
        for (a, b) in [(&cast[0], &cast[1]), (&cast[1], &cast[0])] {
            if let Some(text) = pair
                .query_row(params![scope, t.event.date, ed.version, a, b], |r| {
                    r.get::<_, String>(2)
                })
                .optional()?
            {
                ed.context.push(format!("@{a} → @{b} · {text}"));
                break;
            }
        }
    }
    Ok(())
}

pub(super) fn report(
    db: &Connection,
    scope: &str,
    today: &str,
    threads: &[Thread],
    cfg: &settings::Settings,
) -> Result<Value> {
    let mut links = BTreeMap::<String, BTreeMap<String, usize>>::new();
    let mut years = BTreeMap::<i64, BTreeMap<String, usize>>::new();
    let mut players = BTreeMap::<i64, BTreeMap<(u32, String), usize>>::new();
    let mut subjects = BTreeMap::new();
    // Only attribute a mention to a player when their ID and name were part
    // of that publication. A later roster cannot disambiguate old names.
    let mut query = db.prepare(
        "SELECT event,json_extract(body,'$.event.players') FROM threads WHERE scope=? AND date<=?",
    )?;
    let mut items = query.query(params![scope, today])?;
    while let Some(row) = items.next()? {
        let raw: String = row.get(1)?;
        let mut names: Vec<Player> = serde_json::from_str(&raw)?;
        let mut seen = BTreeMap::new();
        for p in &names {
            *seen.entry(p.name.clone()).or_insert(0usize) += 1
        }
        names.retain(|p| p.uid > 0 && p.name.chars().count() > 1 && seen[&p.name] == 1);
        subjects.insert(row.get::<_, String>(0)?, names);
    }
    let mut topics = BTreeMap::<String, Topic>::new();
    let mut phrases = BTreeMap::<String, Topic>::new();
    let mut history = json!({});
    let mut examples = json!({});
    let mut sources = BTreeMap::<i64, String>::new();
    let window: Vec<_> = threads.iter().rev().take(15).collect();
    let names = window
        .iter()
        .flat_map(|t| &t.event.players)
        .map(|p| p.name.as_str())
        .filter(|n| n.chars().count() >= 2)
        .collect::<BTreeSet<_>>();
    let mut stmt=db.prepare("SELECT id,day,event,author,body,target,sequence,display FROM social_lines WHERE scope=? AND day<=? ORDER BY day DESC,id DESC")?;
    let mut rows = stmt.query(params![scope, today])?;
    while let Some(r) = rows.next()? {
        let id: i64 = r.get(0)?;
        let day: String = r.get(1)?;
        let event: String = r.get(2)?;
        let author: String = r.get(3)?;
        let text: String = r.get(4)?;
        if let Some(other) = r.get::<_, Option<String>>(5)?.filter(|o| *o != author) {
            for (a, b) in [(&author, &other), (&other, &author)] {
                *links
                    .entry(a.clone())
                    .or_default()
                    .entry(b.clone())
                    .or_default() += 1
            }
        }
        if history.get(&author).is_none() {
            history[&author] = json!({"id":id,"date":day,"name":r.get::<_,String>(7)?,"text":text});
        }
        if day.len() < 10 || !crate::fixtures::valid_date(&day) {
            continue;
        }
        let season = budget::year(&day);
        *years
            .entry(season)
            .or_default()
            .entry(author.clone())
            .or_default() += 1;
        let year = season.to_string();
        if let Some(names) = subjects.get(&event) {
            for p in names.iter().filter(|p| text.contains(&p.name)) {
                *players
                    .entry(season)
                    .or_default()
                    .entry((p.uid, p.name.clone()))
                    .or_default() += 1;
            }
        }
        if examples.get(&year).is_none()
            && matches!(
                accounts::find(&author).map(|f| f.role),
                Some("fan" | "rival")
            )
        {
            examples[&year] = json!({"id":id,"event":event,"date":day,"author":author,"name":r.get::<_,String>(7)?,"text":text});
        }
        let Some(i) = window.iter().position(|t| t.event.key == event) else {
            continue;
        };
        if accounts::find(&author).is_none_or(|f| f.role == "press") {
            continue;
        }
        for name in &names {
            if text.contains(name) {
                topics
                    .entry(name.to_string())
                    .or_default()
                    .add(&author, &event, i, id)
            }
        }
        // AI text only, never count an embedded quote or a stock local line.
        if cfg.memes == 0 || r.get::<_, i64>(6)? == 0 {
            continue;
        }
        let words = text
            .split_whitespace()
            .map(|w| w.trim_matches(|c: char| !c.is_alphabetic()))
            .filter(|w| !w.is_empty())
            .collect::<Vec<_>>();
        for triple in words.windows(if cfg.memes == 3 { 2 } else { 3 }) {
            let phrase = triple.join(" ");
            if !(9..=24).contains(&phrase.chars().count())
                || [
                    "오늘",
                    "경기",
                    "축구",
                    "이번",
                    "다음",
                    "선수",
                    "같아요",
                    "합니다",
                    "선발",
                ]
                .iter()
                .any(|w| phrase.contains(w))
            {
                continue;
            }
            phrases
                .entry(phrase)
                .or_default()
                .add(&author, &event, i, id);
            sources.entry(id).or_insert_with(|| text.clone());
        }
    }
    let mut friends = json!({});
    for (h, counts) in links {
        let mut list = counts.into_iter().collect::<Vec<_>>();
        list.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
        list.truncate(3);
        friends[h] = json!(list)
    }
    let mut trends = topics
        .into_iter()
        .filter(|(_, t)| t.writers.len() >= 2)
        .collect::<Vec<_>>();
    trends.sort_by_key(|(_, t)| std::cmp::Reverse((t.writers.len(), t.count)));
    let trends = trends
        .iter()
        .take(3)
        .map(|(name, t)| json!({"name":name,"writers":t.writers.len(),"posts":t.count}))
        .collect::<Vec<_>>();
    let meme=phrases.into_iter().filter(|(_,t)|t.latest<5&&t.events.len()>=if cfg.memes==1{3}else{2}&&t.writers.len()>=2)
        .max_by_key(|(_,t)|(t.events.len(),t.writers.len(),std::cmp::Reverse(t.latest)))
        .map(|(phrase,t)|json!({"phrase":phrase,"events":t.events.len(),"source":t.source,"text":sources[&t.source]}));
    let seasons = years
        .into_iter()
        .rev()
        .take(6)
        .map(|(yr, counts)| {
            let mut sorted = counts.into_iter().collect::<Vec<_>>();
            sorted.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
            sorted.truncate(3);
            let player = players
                .get(&yr)
                .and_then(|m| m.iter().max_by_key(|(_, n)| *n))
                .map(|((_, name), n)| json!({"name":name,"posts":n}));
            json!({"year":yr,"authors":sorted,"sample":examples[yr.to_string()],"player":player})
        })
        .collect::<Vec<_>>();
    Ok(json!({"trends":trends,"meme":meme,"friends":friends,"latest":history,"seasons":seasons}))
}
