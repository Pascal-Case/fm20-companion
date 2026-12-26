//! FM careers saved as "Club YYYYMMDD.fm" share their timeline across dates.
//! Keep legacy rows intact. The ledger is initialized before any archival copies.
use super::Thread;
use anyhow::Result;
use rusqlite::{Transaction, params};
use std::sync::OnceLock;

pub(super) fn family(source: &str) -> &str {
    static SUFFIX: OnceLock<regex::Regex> = OnceLock::new();
    let re = SUFFIX.get_or_init(|| {
        regex::Regex::new(r"(?i)^(.+?)[ _-]+([0-9]{4})[._-]?([0-9]{2})[._-]?([0-9]{2})\.fm$")
            .unwrap()
    });
    if let Some(c) = re.captures(source)
        && crate::fixtures::valid_date(&format!("{}-{}-{}", &c[2], &c[3], &c[4]))
    {
        return c.get(1).unwrap().as_str();
    }
    source
}
pub(crate) fn scope(club: u32, source: &str) -> String {
    let base = family(source);
    if base == source {
        format!("{club}/{source}")
    } else {
        format!("{club}/dated/{base}")
    }
}

pub(super) fn import(tx: &Transaction<'_>, target: &str) -> Result<()> {
    let Some((club, _)) = target.split_once("/dated/") else {
        return Ok(());
    };
    let Ok(id) = club.parse::<u32>() else {
        return Ok(());
    };
    tx.execute_batch("CREATE TABLE IF NOT EXISTS social_series(scope TEXT PRIMARY KEY)")?;
    if tx.execute(
        "INSERT OR IGNORE INTO social_series(scope) VALUES (?)",
        [target],
    )? == 0
    {
        return Ok(());
    }
    let mut stmt = tx.prepare("SELECT DISTINCT scope FROM threads ORDER BY scope")?;
    let sources = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for old in sources {
        let Some((team, name)) = old.split_once('/') else {
            continue;
        };
        if team != club || old == target || scope(id, name) != target {
            continue;
        }
        let mut rows = tx.prepare("SELECT event,date,body FROM threads WHERE scope=?")?;
        for row in rows.query_map([&old], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })? {
            let (key, date, body) = row?;
            if tx.execute(
                "INSERT OR IGNORE INTO threads(scope,event,date,body) VALUES (?,?,?,?)",
                params![target, key, date, body],
            )? == 0
            {
                let mut incoming: Thread = serde_json::from_str(&body)?;
                if let Some(extra) = incoming.extra.take() {
                    let saved: String = tx.query_row(
                        "SELECT body FROM threads WHERE scope=? AND event=?",
                        params![target, key],
                        |r| r.get(0),
                    )?;
                    let mut t: Thread = serde_json::from_str(&saved)?;
                    if let Some(earlier) = t.extra.replace(extra) {
                        t.earlier.push(earlier)
                    }
                    tx.execute(
                        "UPDATE threads SET body=? WHERE scope=? AND event=?",
                        params![serde_json::to_string(&t)?, target, key],
                    )?;
                }
            }
        }
        tx.execute(
            "INSERT OR IGNORE INTO social_jobs(scope,event,state,error)
            SELECT ?,event,state,error FROM social_jobs WHERE scope=? ORDER BY state='pending'",
            params![target, old],
        )?;
    }
    tx.execute(
        "DELETE FROM social_jobs WHERE scope=? AND event IN
        (SELECT event FROM threads WHERE scope=? AND json_type(body,'$.extra')='object')",
        params![target, target],
    )?;
    Ok(())
}
