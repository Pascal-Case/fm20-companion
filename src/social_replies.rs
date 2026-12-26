//! Optional second turn. It consumes one stored AI line, never its own output.
use super::*;
use rusqlite::OptionalExtension;

pub(super) fn current(dir: &Path, revision: u64) -> bool {
    Sources::open(dir)
        .snapshot
        .is_some_and(|s| s.imported_unix_ms == revision)
}

impl Timeline {
    pub(super) fn follow_up(
        &mut self,
        generate: impl Fn(&Thread, &[Thread], edition::Quote) -> Result<Batch>,
        current: impl Fn() -> bool,
        mut notify: impl FnMut() -> bool,
    ) -> Result<()> {
        let mut query = self.db.prepare(
            "SELECT event FROM social_replies WHERE scope=? AND state='pending' AND event>=?",
        )?;
        let pending = query
            .query_map(params![self.scope, self.start], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(query);
        for event in pending {
            let Some(i) = self
                .threads
                .iter()
                .position(|t| t.event.key == event && t.follow.is_none())
            else {
                continue;
            };
            if !current() {
                break;
            }
            let t = &self.threads[i];
            let tx = self
                .db
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let source=tx.query_row("SELECT id,day,author,display,body,event FROM social_lines WHERE scope=? AND event=? AND sequence=? AND version>0 ORDER BY idx LIMIT 1",
                params![self.scope,event,(t.earlier.len()+1) as i64],edition::read_quote).optional()?;
            let Some(q) = source else { continue };
            if tx.execute("UPDATE social_replies SET state='running' WHERE scope=? AND event=? AND state='pending'",params![self.scope,event])?!=1{continue}
            let Some(reservation) = budget::reserve(&tx, &t.event.date)? else {
                tx.execute(
                    "UPDATE social_replies SET state='budget',error=? WHERE scope=? AND event=?",
                    params![budget::PAUSED, self.scope, event],
                )?;
                tx.commit()?;
                continue;
            };
            tx.commit()?;
            match generate(t, &self.threads[..i], q) {
                Ok(batch) => {
                    let tx = self.db.transaction()?;
                    budget::settle(&tx, reservation, batch.usage)?;
                    let t = &mut self.threads[i];
                    t.follow = Some(batch);
                    tx.execute(
                        "UPDATE threads SET body=? WHERE scope=? AND event=?",
                        params![serde_json::to_string(t)?, self.scope, event],
                    )?;
                    edition::index(
                        &tx,
                        &self.scope,
                        t,
                        t.edition.as_ref().map_or(0, |d| d.version),
                    )?;
                    tx.execute(
                        "UPDATE social_replies SET state='done' WHERE scope=? AND event=?",
                        params![self.scope, event],
                    )?;
                    tx.commit()?;
                }
                Err(err) => {
                    self.db.execute("UPDATE social_replies SET state='failed',error=? WHERE scope=? AND event=?",params![err.to_string(),self.scope,event])?;
                }
            }
            if !notify() {
                break;
            }
        }
        Ok(())
    }
}
