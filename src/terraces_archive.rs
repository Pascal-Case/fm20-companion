//! One immutable version per observed save, one compressed copy per official
//! fixture on that branch. Existing runs and paid threads are never rewritten.
use super::*;
use anyhow::{Context, Result, ensure};
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use std::io::Read;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS career_branches(
    id INTEGER PRIMARY KEY, family TEXT NOT NULL, scope TEXT UNIQUE NOT NULL,
    body TEXT NOT NULL, complete INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS career_family ON career_branches(family,id);
CREATE TABLE IF NOT EXISTS career_saves(
    id INTEGER PRIMARY KEY, branch INTEGER NOT NULL REFERENCES career_branches(id),
    source TEXT NOT NULL, stamp INTEGER NOT NULL, size INTEGER NOT NULL,
    day TEXT NOT NULL, fixtures TEXT NOT NULL, roster TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS career_stamp ON career_saves(source,stamp,day);
CREATE INDEX IF NOT EXISTS career_parent ON career_saves(branch,id);
CREATE TABLE IF NOT EXISTS career_games(
    branch INTEGER NOT NULL REFERENCES career_branches(id), fixture INTEGER NOT NULL,
    day TEXT NOT NULL, proof TEXT NOT NULL, data BLOB NOT NULL,
    PRIMARY KEY(branch,fixture));";

// A feed never promotes a preview or joins a family on its own. It consumes
// the same committed branch as the collector, even if a later save is pending.
pub(crate) fn archive_scope(dir: &Path, s: &Snapshot) -> Result<Option<String>> {
    Ok(archive_version(dir, s)?.map(|v| v.0))
}

pub(crate) fn archive_version(dir: &Path, s: &Snapshot) -> Result<Option<(String, i64)>> {
    let path = dir.join("terraces.sqlite3");
    if !path.is_file() {
        return Ok(None);
    }
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    if !db.table_exists(None, "career_saves")? {
        return Ok(None);
    }
    let Some(club) = s.club_id.or_else(|| s.history.as_ref().map(|h| h.team_id)) else {
        return Ok(None);
    };
    let name = family(club, &s.source);
    let scope = db
        .query_row(
            "SELECT b.scope,v.id FROM career_saves v JOIN career_branches b ON b.id=v.branch
         WHERE b.family=? AND v.source=? AND v.stamp=? AND v.size=? AND v.day=?
         ORDER BY v.id DESC LIMIT 1",
            params![
                name,
                s.source,
                i64::try_from(s.file_modified_unix_ms)?,
                i64::try_from(s.source_size)?,
                iso(s.year, s.day_code)
            ],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?;
    if scope.is_none() {
        let known: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM career_branches WHERE family=?)",
            [name],
            |r| r.get(0),
        )?;
        ensure!(!known, "이 저장본의 경력 기록을 확인하는 중입니다.");
    }
    Ok(scope)
}

fn head(s: &Snapshot, games: &[Match<'_>]) -> Result<Journal> {
    Ok(Journal {
        club: s.club_id.context("구단 없음")?,
        source: s.source.clone(),
        date: iso(s.year, s.day_code).context("날짜 없음")?,
        modified: s.file_modified_unix_ms,
        ids: identities(s),
        records: evidence(games),
        ..Journal::default()
    })
}

// Compare stable match data, including assists and the shot sequence. Roster
// presentation, current tactical presets and portrait links may change.
fn proof(f: &Fixture) -> String {
    let teams = f.sides.each_ref().map(|t| {
        (
            t.id,
            t.club_uid,
            t.shots,
            t.on_target,
            t.passes,
            t.completed,
        )
    });
    let players = f
        .lineup
        .iter()
        .map(|p| {
            (
                p.uid,
                p.assists,
                p.shots,
                p.on_target,
                p.passes,
                p.completed,
                p.off_minute,
            )
        })
        .collect::<Vec<_>>();
    serde_json::json!([teams, players, f.competition_uid, f.shot_events]).to_string()
}

fn agrees(tx: &Transaction<'_>, branch: i64, games: &[Match<'_>]) -> Result<bool> {
    let mut find = tx.prepare("SELECT proof FROM career_games WHERE branch=? AND fixture=?")?;
    for m in games {
        if let Some(old) = find
            .query_row(params![branch, m.f.id], |r| r.get::<_, String>(0))
            .optional()?
            && old != proof(m.f)
        {
            return Ok(false);
        }
    }
    Ok(true)
}

fn remember(tx: &Transaction<'_>, branch: i64, games: &[Match<'_>]) -> Result<()> {
    let mut find = tx.prepare("SELECT 1 FROM career_games WHERE branch=? AND fixture=?")?;
    let mut put = tx.prepare("INSERT INTO career_games VALUES(?,?,?,?,?)")?;
    for m in games {
        let f = m.f;
        if find.exists(params![branch, f.id])? {
            continue;
        }
        let mut zip = ZlibEncoder::new(Vec::new(), Compression::fast());
        serde_json::to_writer(&mut zip, f)?;
        put.execute(params![branch, f.id, f.date, proof(f), zip.finish()?])?;
    }
    Ok(())
}

fn older(tx: &Transaction<'_>, branch: i64, before: &str) -> Result<Vec<Fixture>> {
    let mut q =
        tx.prepare("SELECT fixture,data FROM career_games WHERE branch=? AND day<? ORDER BY day")?;
    let mut rows = q.query(params![branch, before])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let bytes: Vec<u8> = r.get(1)?;
        let mut raw = Vec::new();
        ZlibDecoder::new(bytes.as_slice())
            .take(16 * 1024 * 1024)
            .read_to_end(&mut raw)?;
        let f: Fixture = serde_json::from_slice(&raw)?;
        ensure!(
            f.us < 2 && f.id == r.get::<_, u32>(0)? && crate::fixtures::valid_date(&f.date),
            "보관된 경기 식별 오류"
        );
        out.push(f);
    }
    Ok(out)
}

fn legacy(tx: &Transaction<'_>) -> Result<Option<Journal>> {
    if !tx.table_exists(None, "runs")? {
        return Ok(None);
    }
    let raw = tx
        .query_row("SELECT body FROM runs ORDER BY id DESC LIMIT 1", [], |r| {
            r.get::<_, String>(0)
        })
        .optional()?;
    raw.map(|v| serde_json::from_str(&v))
        .transpose()
        .map_err(Into::into)
}

fn same(prior: &Journal, current: &Journal) -> bool {
    prior.source == current.source
        && prior.club == current.club
        && prior.date == current.date
        && prior.modified == current.modified
        && prior.ids == current.ids
        && prior.records == current.records
}

fn initial(dir: &Path, s: &Snapshot, current: &Journal, games: &[Match<'_>]) -> Option<Snapshot> {
    let stamp = s.compared_save_unix_ms?;
    let previous: Snapshot =
        serde_json::from_slice(&std::fs::read(dir.join("previous_save_squad.json")).ok()?).ok()?;
    if previous.file_modified_unix_ms != stamp {
        return None;
    }
    let old = matches(&previous);
    if old.is_empty()
        || old.iter().any(|m| !m.ordered || !m.complete_history)
        || !head(&previous, &old).ok()?.continues(current, s, games)
    {
        return None;
    }
    let proofs: HashMap<_, _> = old.iter().map(|m| (m.f.id, proof(m.f))).collect();
    if games
        .iter()
        .any(|m| proofs.get(&m.f.id).is_some_and(|p| *p != proof(m.f)))
    {
        return None;
    }
    Some(previous)
}

pub(crate) fn record(
    dir: &Path,
    folder: &Path,
    squad: &Squad,
    s: &Snapshot,
    games: &[Match<'_>],
    started: u64,
) -> Result<Board> {
    let path = dir.join("terraces.sqlite3");
    let mut db = Connection::open(path)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch(SCHEMA)?;
    let current = head(s, games)?;
    let empty: bool = tx.query_row(
        "SELECT NOT EXISTS(SELECT 1 FROM career_branches)",
        [],
        |r| r.get(0),
    )?;
    let mut seeded = false;
    if empty
        && !tx.table_exists(None, "runs")?
        && let Some(prev) = initial(dir, s, &current, games)
    {
        let old = matches(&prev);
        append(
            &tx,
            (dir, folder),
            squad,
            &prev,
            &old,
            u64::MAX,
            head(&prev, &old)?,
        )?;
        seeded = true;
    }
    let board = append(
        &tx,
        (dir, folder),
        squad,
        s,
        games,
        if seeded { u64::MAX } else { started },
        current,
    )?;
    tx.commit()?;
    Ok(board)
}

fn append(
    tx: &Transaction<'_>,
    (dir, folder): (&Path, &Path),
    squad: &Squad,
    s: &Snapshot,
    games: &[Match<'_>],
    started: u64,
    current: Journal,
) -> Result<Board> {
    let name = family(current.club, &current.source);
    let complete = games.iter().all(|m| m.ordered && m.complete_history);
    let stored = tx
        .query_row(
            "SELECT id,body,complete FROM career_branches WHERE family=? ORDER BY id DESC LIMIT 1",
            [&name],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                ))
            },
        )
        .optional()?;
    let first = stored.is_none();
    let mut existing = None;
    let mut replay = false;
    let mut prior = None;
    if let Some((branch, body, valid)) = stored {
        let j: Journal = serde_json::from_str(&body)?;
        let size: i64 = tx.query_row(
            "SELECT size FROM career_saves WHERE branch=? ORDER BY id DESC LIMIT 1",
            [branch],
            |r| r.get(0),
        )?;
        replay = same(&j, &current) && size == i64::try_from(s.source_size)? && valid == complete;
        if (replay || valid && complete && j.continues(&current, s, games))
            && agrees(tx, branch, games)?
        {
            existing = Some(branch);
            prior = Some(j);
        } else {
            replay = false
        }
    } else if let Some(j) = legacy(tx)?
        && (same(&j, &current) || j.continues(&current, s, games))
    {
        prior = Some(j);
    }
    let branch = if let Some(id) = existing {
        id
    } else {
        // The first verified branch retains the pre-archive paid timeline.
        // A conflicting save gets a separate scope, never a copy of those posts.
        let scope = if first {
            name.clone()
        } else {
            let token: String =
                tx.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
            format!("{}/branch/{token}", current.club)
        };
        tx.execute(
            "INSERT INTO career_branches(family,scope,body,complete) VALUES(?,?,'{}',?)",
            params![name, scope, complete],
        )?;
        tx.last_insert_rowid()
    };
    let aged = if complete {
        older(tx, branch, &games[0].f.date)?
    } else {
        vec![]
    };
    let all = ordered_games(
        aged.iter().chain(games.iter().map(|m| m.f)).collect(),
        complete,
    );
    let mut j = if let Some(mut prev) = prior {
        if !replay && !same(&prev, &current) {
            let fresh: Vec<_> = all
                .iter()
                .filter(|m| m.f.date >= prev.date && !prev.records.contains_key(&m.f.id))
                .collect();
            let old = season(&prev.date);
            prev.source = current.source;
            prev.modified = current.modified;
            prev.date = current.date;
            prev.ids = current.ids;
            prev.records = current.records;
            let scope: String = tx.query_row(
                "SELECT scope FROM career_branches WHERE id=?",
                [branch],
                |r| r.get(0),
            )?;
            let supporters = crate::social::supporters(dir, &scope);
            prev.update(
                &all,
                &fresh,
                folder,
                s.file_modified_unix_ms >= started,
                &supporters,
            );
            if season(&prev.date) == old + 1 {
                prev.award(old, &all)
            }
        }
        prev
    } else {
        current
    };
    if !replay {
        j.pupils(s, squad);
        remember(tx, branch, games)?;
        tx.execute("INSERT INTO career_saves(branch,source,stamp,size,day,fixtures,roster) VALUES(?,?,?,?,?,?,?)",
            params![branch,j.source,i64::try_from(j.modified)?,i64::try_from(s.source_size)?,j.date,serde_json::to_string(&j.records.keys().collect::<Vec<_>>())?,serde_json::to_string(&j.ids)?])?;
        tx.execute(
            "UPDATE career_branches SET body=? WHERE id=?",
            params![serde_json::to_string(&j)?, branch],
        )?;
    }
    let (saves, files, since) = tx.query_row(
        "SELECT count(*),count(DISTINCT source),min(day) FROM career_saves WHERE branch=?",
        [branch],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let recent = tx
        .prepare(
            "SELECT source,max(day) FROM career_saves WHERE branch=?
         GROUP BY source ORDER BY max(id) DESC LIMIT 5",
        )?
        .query_map([branch], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let separate = tx.query_row(
        "SELECT scope<>family FROM career_branches WHERE id=?",
        [branch],
        |r| r.get(0),
    )?;
    let mut out = analyse(&all);
    j.decorate(&mut out, &all);
    out.archive = Some(ArchiveInfo {
        branch,
        saves,
        files,
        games: all.len(),
        extra: aged.len(),
        since,
        pending: j.pending.is_some(),
        separate,
        recent,
    });
    Ok(out)
}
