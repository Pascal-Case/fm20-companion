//! One writer per data directory. The FM save stays read-only.
use crate::{matches::Record, savegame::Snapshot};
use anyhow::Result;
use rusqlite::{Connection, params};
use std::{collections::BTreeMap, path::Path, time::Duration};

pub type Trends = BTreeMap<u32, Vec<[i64; 3]>>;

pub struct History(Connection);
impl History {
    pub fn open(dir: &Path) -> Result<Self> {
        let db = Connection::open(dir.join("history.sqlite3"))?;
        db.busy_timeout(Duration::from_millis(600))?;
        db.execute_batch(
            "PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS saves(
                source TEXT NOT NULL, team INTEGER NOT NULL, stamp INTEGER NOT NULL,
                year INTEGER NOT NULL, day_code INTEGER NOT NULL, baseline TEXT NOT NULL,
                imported INTEGER NOT NULL, PRIMARY KEY(source,team,stamp));
            CREATE TABLE IF NOT EXISTS ability(
                source TEXT NOT NULL, team INTEGER NOT NULL, stamp INTEGER NOT NULL,
                uid INTEGER NOT NULL, name TEXT NOT NULL, ca INTEGER NOT NULL, pa INTEGER NOT NULL,
                PRIMARY KEY(source,team,stamp,uid),
                FOREIGN KEY(source,team,stamp) REFERENCES saves(source,team,stamp));
            CREATE TABLE IF NOT EXISTS fixtures(
                source TEXT NOT NULL, team INTEGER NOT NULL, fixture INTEGER NOT NULL,
                date TEXT NOT NULL, home TEXT NOT NULL, away TEXT NOT NULL,
                home_goals INTEGER NOT NULL, away_goals INTEGER NOT NULL,
                first_save INTEGER NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY(source,team,fixture,date));
            CREATE TABLE IF NOT EXISTS observed(
                first_seen INTEGER PRIMARY KEY, last_seen INTEGER NOT NULL, data TEXT NOT NULL);",
        )?;
        Ok(Self(db))
    }
    pub fn observe(&self, r: &Record) -> Result<()> {
        self.0.execute(
            "INSERT INTO observed VALUES(?,?,?) ON CONFLICT(first_seen)
          DO UPDATE SET last_seen=excluded.last_seen, data=excluded.data
          WHERE excluded.last_seen>observed.last_seen",
            params![
                i64::try_from(r.first_seen_unix_ms)?,
                i64::try_from(r.last_seen_unix_ms)?,
                serde_json::to_string(r)?
            ],
        )?;
        Ok(())
    }
    /// Return only compact scoreboard records. Never load raw OCR lines here.
    pub fn recent_formations(&self) -> Result<Vec<Record>> {
        let mut q = self
            .0
            .prepare("SELECT data FROM observed ORDER BY first_seen DESC LIMIT 50")?;
        let mut recent = Vec::new();
        let rows = q.query_map([], |row| row.get::<_, String>(0))?;
        for row in rows {
            if let Ok(record) = serde_json::from_str::<Record>(&row?)
                && record.formations.iter().any(|points| !points.is_empty())
            {
                recent.push(record);
                if recent.len() == 20 {
                    break;
                }
            }
        }
        Ok(recent)
    }
    pub fn sync(&mut self, s: &Snapshot) -> Result<Trends> {
        let Some(h) = s.history.as_ref().filter(|h| h.team_id != 0) else {
            return Ok(Trends::new());
        };
        let team = h.team_id;
        let ts = i64::try_from(s.file_modified_unix_ms)?;
        let tx = self.0.transaction()?;
        tx.execute(
            "INSERT OR IGNORE INTO saves VALUES(?,?,?,?,?,?,?)",
            params![
                s.source,
                team,
                ts,
                s.year,
                s.day_code,
                s.baseline,
                i64::try_from(s.imported_unix_ms)?
            ],
        )?;
        {
            let mut ability = tx.prepare("INSERT OR IGNORE INTO ability VALUES(?,?,?,?,?,?,?)")?;
            for p in &s.players {
                ability.execute(params![s.source, team, ts, p.uid, p.name, p.ca, p.pa])?;
            }
            let mut game = tx.prepare(
                "INSERT INTO fixtures VALUES(?,?,?,?,?,?,?,?,?,?)
              ON CONFLICT(source,team,fixture,date) DO UPDATE SET
              home=excluded.home,away=excluded.away,home_goals=excluded.home_goals,
              away_goals=excluded.away_goals,data=excluded.data
              WHERE fixtures.data!=excluded.data",
            )?;
            for r in &h.matches {
                let [home, away] = &r.sides;
                game.execute(params![
                    s.source,
                    team,
                    r.id,
                    r.date,
                    home.name,
                    away.name,
                    home.score,
                    away.score,
                    ts,
                    serde_json::to_string(r)?
                ])?;
            }
        }
        tx.commit()?;
        let mut q = self.0.prepare(
            "SELECT uid,stamp,ca,pa FROM ability WHERE source=?1 AND team=?2 AND stamp IN
              (SELECT stamp FROM saves WHERE source=?1 AND team=?2 AND stamp<=?3
               ORDER BY stamp DESC LIMIT 30) ORDER BY stamp",
        )?;
        let mut rows = q.query(params![s.source, team, ts])?;
        let mut series = Trends::new();
        while let Some(r) = rows.next()? {
            series
                .entry(r.get(0)?)
                .or_default()
                .push([r.get(1)?, r.get(2)?, r.get(3)?]);
        }
        Ok(series)
    }
}

#[cfg(test)]
mod formation_tests {
    use super::*;
    use crate::matches::FormationPoint;

    #[test]
    fn recent_records_skip_legacy_rows_and_keep_the_latest_twenty_matches() {
        let h = History(Connection::open_in_memory().unwrap());
        h.0.execute_batch(
            "CREATE TABLE observed(first_seen INTEGER PRIMARY KEY, last_seen INTEGER, data TEXT)",
        )
        .unwrap();
        let mut record = Record::default();
        let mut old = serde_json::to_value(&record).unwrap();
        old.as_object_mut().unwrap().remove("formations");
        assert!(
            serde_json::from_value::<Record>(old.clone())
                .unwrap()
                .formations
                .iter()
                .all(Vec::is_empty)
        );
        h.0.execute("INSERT INTO observed VALUES(80,80,?)", [old.to_string()])
            .unwrap();
        h.0.execute_batch("INSERT INTO observed VALUES(81,81,'invalid')")
            .unwrap();
        record.formations[1].push(FormationPoint {
            name: "4-1-4-1".into(),
            clock: "05:00".into(),
            score: [0, 0],
            observed_unix_ms: 1,
            metrics: Default::default(),
        });
        for n in 1..=24 {
            record.first_seen_unix_ms = n;
            record.last_seen_unix_ms = n;
            h.observe(&record).unwrap();
        }
        record.last_seen_unix_ms = 30;
        record.score = [0, 1];
        h.observe(&record).unwrap();
        let records = h.recent_formations().unwrap();
        assert_eq!(records.len(), 20);
        assert_eq!(records[0].score, [0, 1]);
        assert_eq!(records[0].formations[1][0].name, "4-1-4-1");
        assert_eq!(records[19].first_seen_unix_ms, 5);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshots_are_idempotent_and_separate_careers() -> Result<()> {
        let mut snap: Snapshot = serde_json::from_value(serde_json::json!({
            "source": "alpha.fm", "source_size": 10, "file_modified_unix_ms": 1,
            "imported_unix_ms": 10, "baseline": "test.html", "baseline_modified_unix_ms": 1,
            "year": 2024, "day_code": 1, "unmatched": [], "ca_differences": 0,
            "pa_differences": 0, "players": [{
                "name": "Alpha Green", "uid": 1, "team_id": 2, "birth_year": 2000,
                "ca": 100, "pa": 120, "condition_candidate": 0, "sharpness_candidate": 0
            }],
            "history": {"team_id": 2, "skipped": 0, "matches": [{
                "id": 1, "date": "2024-01-01", "competition": "Test", "us": 0,
                "lineup": [], "goals": [], "tactics": [], "sides": [
                    {"id": 2, "name": "Home", "score": 0, "shots": 1, "passes": 10, "completed": 8},
                    {"id": 3, "name": "Away", "score": 0, "shots": 2, "passes": 12, "completed": 9}
                ]
            }]}
        }))?;
        let dir = std::env::temp_dir().join(format!(
            "fm20-snapshot-test-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir)?;
        History::open(&dir)?.sync(&snap)?;
        let mut db = History::open(&dir)?;
        assert_eq!(db.sync(&snap)?[&1], [[1, 100, 120]]);
        snap.file_modified_unix_ms = 2;
        snap.players[0].ca = 101;
        assert_eq!(db.sync(&snap)?[&1], [[1, 100, 120], [2, 101, 120]]);
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM fixtures", [], |r| r.get::<_, u32>(0))?,
            1
        );
        snap.source = "beta.fm".into();
        assert_eq!(db.sync(&snap)?[&1], [[2, 101, 120]]);
        drop(db);
        std::fs::remove_file(dir.join("history.sqlite3"))?;
        std::fs::remove_dir(dir)?;
        Ok(())
    }
    #[test]
    fn observation_reopen_is_idempotent() -> Result<()> {
        let dir = std::env::temp_dir().join(format!(
            "fm20-history-test-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir_all(&dir)?;
        let mut r = Record {
            first_seen_unix_ms: 10,
            last_seen_unix_ms: 10,
            ..Default::default()
        };
        History::open(&dir)?.observe(&r)?;
        let db = History::open(&dir)?;
        r.last_seen_unix_ms = 20;
        db.observe(&r)?;
        r.last_seen_unix_ms = 15;
        db.observe(&r)?;
        assert_eq!(
            db.0.query_row("SELECT count(*),max(last_seen) FROM observed", [], |r| Ok(
                (r.get::<_, u32>(0)?, r.get::<_, u32>(1)?)
            ))?,
            (1, 20)
        );
        drop(db);
        std::fs::remove_file(dir.join("history.sqlite3"))?;
        std::fs::remove_dir(dir)?;
        Ok(())
    }
}
