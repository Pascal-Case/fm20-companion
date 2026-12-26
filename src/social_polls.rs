//! One published ballot per fixture day. Match evidence comes only from the full save.
use super::*;
use rusqlite::OptionalExtension;
use settings::{Settings, hash};
use std::collections::{BTreeMap, HashSet};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub(super) struct Verdict {
    pub fixture: u32,
    pub xi: usize,
    pub slots: Option<usize>,
    pub pick: Option<usize>,
    pub actual: Option<String>,
    pub official: bool,
    pub summary: String,
}
#[derive(Serialize, Deserialize, Clone)]
pub(super) struct Ballot {
    pub event: String,
    pub kickoff: String,
    pub version: i64,
    pub xi: Vec<u32>,
    pub slots: Vec<String>,
    pub contest: usize,
    pub candidates: Vec<u32>,
    pub labels: Vec<String>,
    pub question: String,
    pub votes: BTreeMap<String, usize>,
    pub result: Option<Verdict>,
}
impl Ballot {
    pub fn view(&self) -> Value {
        let mut counts = vec![0; self.labels.len()];
        for &i in self.votes.values() {
            counts[i] += 1
        }
        json!({"event":self.event,"kickoff":self.kickoff,"question":self.question,"labels":self.labels,"counts":counts,"result":self.result})
    }
    pub fn open(
        e: &Event,
        version: i64,
        cfg: &Settings,
        db: &Connection,
        scope: &str,
    ) -> Result<Option<Self>> {
        if version == 0 {
            return Ok(None);
        }
        let mut p = Self {
            event: e.key.clone(),
            kickoff: e.date.clone(),
            version,
            xi: vec![],
            slots: vec![],
            contest: 0,
            candidates: vec![],
            labels: vec![],
            question: String::new(),
            votes: BTreeMap::new(),
            result: None,
        };
        let mut support = 0;
        match &e.story {
            Some(news::Story::Lineup {
                kickoff,
                slots,
                contest,
                alternative,
            }) => {
                if e.date > *kickoff || e.players.len() != 11 || slots.len() != 11 || *contest >= 11
                {
                    return Ok(None);
                }
                p.kickoff = kickoff.clone();
                p.xi = e.players.iter().map(|f| f.uid).collect();
                if p.xi.contains(&0) || p.xi.iter().collect::<HashSet<_>>().len() != 11 {
                    return Ok(None);
                }
                p.slots = slots.clone();
                p.contest = *contest;
                if let Some(alt) = alternative.as_ref().filter(|a| {
                    a.uid != 0
                        && !p.xi.contains(&a.uid)
                        && !slots[*contest].is_empty()
                        && slots.iter().filter(|s| **s == slots[*contest]).count() == 1
                }) {
                    let a = &e.players[*contest];
                    p.candidates = vec![a.uid, alt.uid];
                    p.labels = vec![a.name.clone(), alt.name.clone(), "다른 선수".into()];
                    p.question = format!("{} 자리, 누가 선발로 나올까요?", slots[*contest]);
                }
            }
            Some(news::Story::Manager { form, .. }) => {
                p.question = "지금 감독의 운영을 어떻게 보시나요?".into();
                p.labels = vec!["지지".into(), "더 지켜보자".into(), "변화 필요".into()];
                support = form
                    .iter()
                    .map(|r| {
                        if *r == 'W' {
                            1i32
                        } else if *r == 'L' {
                            -1
                        } else {
                            0
                        }
                    })
                    .sum();
            }
            _ => return Ok(None),
        }
        if !p.labels.is_empty() {
            let previous:Option<String>=db.query_row("SELECT body FROM social_polls WHERE scope=? AND day<? AND kind=? ORDER BY day DESC LIMIT 1",params![scope,e.date,if p.xi.is_empty(){"manager"}else{"lineup"}],|r|r.get(0)).optional()?;
            let previous = previous
                .map(|b| serde_json::from_str::<Self>(&b))
                .transpose()?;
            for f in cfg.pool().into_iter().filter(|f| f.role == "fan") {
                let pref = cfg.accounts.get(f.handle);
                let seed = hash(&format!("{}/{}/vote", e.key, f.handle));
                if seed % 100
                    >= if pref.is_some_and(|p| p.often) {
                        97
                    } else {
                        72
                    }
                {
                    continue;
                }
                let roll = ((seed / 100) % 100) as i32;
                let mut vote = if p.xi.is_empty() {
                    if roll < 40 + support * 7 {
                        0
                    } else if roll < 70 + support * 5 {
                        1
                    } else {
                        2
                    }
                } else if roll < 53 {
                    0
                } else if roll < 88 {
                    1
                } else {
                    2
                };
                if !p.xi.is_empty() {
                    if let Some(old) = previous.as_ref()
                        && let Some(id) =
                            old.votes.get(f.handle).and_then(|i| old.candidates.get(*i))
                        && let Some(pos) = p.candidates.iter().position(|u| u == id)
                        && !seed.is_multiple_of(3)
                    {
                        vote = pos;
                    }
                    if let Some(interest) = pref
                        .map(|a| a.interest.trim().to_lowercase())
                        .filter(|s| !s.is_empty())
                        && let Some(pos) = p.labels[..2]
                            .iter()
                            .position(|s| s.to_lowercase().contains(&interest))
                    {
                        vote = pos
                    }
                }
                p.votes.insert(f.handle.into(), vote);
            }
        }
        Ok(Some(p))
    }
    pub fn score(&self, f: &Fixture) -> Option<Verdict> {
        if self.kickoff != f.date || self.xi.len() != 11 || f.id == 0 {
            return None;
        }
        let mut ids = HashSet::new();
        if f.lineup
            .iter()
            .any(|a| a.uid == 0 || !ids.insert(a.uid) || a.started && !a.played)
        {
            return None;
        }
        let starters: Vec<_> = f.lineup.iter().filter(|a| a.started).collect();
        if starters.len() != 11 {
            return None;
        }
        let xi = starters.iter().filter(|a| self.xi.contains(&a.uid)).count();
        let actual_slots = starters
            .iter()
            .filter_map(|a| a.starting_slot.as_deref())
            .filter(|s| !s.is_empty())
            .collect::<HashSet<_>>();
        let valid = actual_slots.len() == 11
            && self
                .slots
                .iter()
                .filter(|s| !s.is_empty())
                .collect::<HashSet<_>>()
                .len()
                == 11;
        let slots = valid.then(|| {
            self.xi
                .iter()
                .zip(&self.slots)
                .filter(|(id, slot)| {
                    starters
                        .iter()
                        .any(|a| a.uid == **id && a.starting_slot.as_ref() == Some(slot))
                })
                .count()
        });
        let target = &self.slots[self.contest];
        let player = starters
            .iter()
            .find(|a| a.starting_slot.as_ref() == Some(target))
            .filter(|_| valid);
        let pick = player.filter(|_| !self.candidates.is_empty()).map(|a| {
            self.candidates
                .iter()
                .position(|id| *id == a.uid)
                .unwrap_or(2)
        });
        let actual = player.map(|p| p.name.clone());
        let mut summary = format!("예상 선발 {xi}/11");
        if let Some(n) = slots {
            summary += &format!(" · 자리까지 {n}/11");
            if !self.candidates.is_empty() {
                summary += &actual.as_ref().map_or_else(
                    || format!(" · {target} 없음, 문항 무효"),
                    |name| format!(" · {target} 선발 {name}"),
                );
            }
        } else {
            summary += " · 위치 미확인"
        }
        Some(Verdict {
            fixture: f.id,
            xi,
            slots,
            pick,
            actual,
            summary,
            official: competitive(f),
        })
    }
}

pub(super) fn store(db: &Connection, scope: &str, p: &Ballot) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO social_polls(scope,event,day,kind,body) VALUES(?,?,?,?,?)",
        params![
            scope,
            p.event,
            p.kickoff,
            if p.xi.is_empty() { "manager" } else { "lineup" },
            serde_json::to_string(p)?
        ],
    )?;
    Ok(())
}

pub(super) fn close(
    db: &Connection,
    scope: &str,
    ctx: &edition::Context<'_>,
    today: &str,
) -> Result<BTreeMap<String, Ballot>> {
    let mut results = BTreeMap::new();
    if ctx.version == 0 {
        return Ok(results);
    }
    let mut stmt = db.prepare(
        "SELECT body FROM social_polls WHERE scope=? AND kind='lineup' AND day<=? AND settled=0",
    )?;
    let rows = stmt
        .query_map(params![scope, today], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for raw in rows {
        let mut p: Ballot = serde_json::from_str(&raw)?;
        if p.version >= ctx.version {
            continue;
        }
        if budget::year(&p.kickoff) < budget::year(today) {
            db.execute(
                "UPDATE social_polls SET settled=2 WHERE scope=? AND event=?",
                params![scope, p.event],
            )?;
            continue;
        }
        let mut games = ctx.games.iter().filter(|f| f.date == p.kickoff);
        let Some(f) = games.next() else { continue };
        if games.next().is_some() || ctx.known_before(db, scope, f.id, p.version)? {
            continue;
        }
        let Some(result) = p.score(f) else { continue };
        p.result = Some(result);
        let key = Event::fixture(f).key;
        if db.execute("UPDATE social_polls SET settled=1,game=?,body=? WHERE scope=? AND event=? AND settled=0",
            params![key,serde_json::to_string(&p)?,scope,p.event])?==1 {
            results.insert(key,p);
        }
    }
    Ok(results)
}

pub(super) fn report(db: &Connection, scope: &str, today: &str) -> Result<Value> {
    let mut stmt=db.prepare("SELECT body,game,settled FROM social_polls WHERE scope=? AND substr(event,1,10)<=? ORDER BY day DESC")?;
    let mut views = json!({});
    let mut seasons = BTreeMap::<i64, [usize; 4]>::new();
    let mut unverified = BTreeMap::<i64, usize>::new();
    for row in stmt.query_map(params![scope, today], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, i64>(2)?,
        ))
    })? {
        let (raw, key, state) = row?;
        let p: Ballot = serde_json::from_str(&raw)?;
        let mut v = p.view();
        if !p.xi.is_empty() && state != 1 && p.kickoff.as_str() <= today {
            *unverified.entry(budget::year(&p.kickoff)).or_default() += 1;
        }
        v["expired"] = json!(state == 2);
        if let Some(k) = key
            && p.kickoff.as_str() <= today
        {
            views[&k] = v.clone();
            if let Some(r) = p.result.as_ref().filter(|r| r.official) {
                let row = seasons.entry(budget::year(&p.kickoff)).or_default();
                row[0] += 1;
                row[1] += r.xi;
                if let Some(n) = r.slots {
                    row[2] += 1;
                    row[3] += n
                }
            }
        } else {
            v["result"] = Value::Null
        }
        views[&p.event] = v;
    }
    Ok(json!({"polls":views,"records":seasons,"unverified":unverified}))
}
