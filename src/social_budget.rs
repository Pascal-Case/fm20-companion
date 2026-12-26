//! A single July–June allowance per Companion data folder, including manual requests.
//! Do all arithmetic in millionths of a won. Reserve before leaving the PC and only
//! release the difference when a successful response and its token usage are stored.
use anyhow::{Result, ensure};
use rusqlite::{Connection, Transaction, params};
use serde_json::{Value, json};

const LIMIT: i64 = 5_000_000_000;
const RATE: i64 = 1800; // Buffered KRW/USD, including room for tax and exchange fees.
pub(super) const MAX_OUTPUT: i64 = 3200;
pub(super) const MAX_BYTES: usize = 48_000;
// UTF-8 payload size plus space for the request envelope and schema processing.
const RESERVE: i64 = cost(65536, MAX_OUTPUT);

const fn cost(input: i64, output: i64) -> i64 {
    // GPT-6 Luna, USD 0.125/M (cache-write rate) and 0.50/M. Ignore cache discounts.
    input * (RATE / 8) + output * (RATE / 2)
}

pub(super) fn year(date: &str) -> i64 {
    date[..4].parse::<i64>().unwrap_or_default() - i64::from(&date[5..7] < "07")
}

pub(super) fn init(tx: &Transaction<'_>) -> Result<()> {
    if tx.table_exists(None, "social_spend")? {
        return Ok(());
    }
    tx.execute_batch(
        "CREATE TABLE social_spend(
        id INTEGER PRIMARY KEY, season INTEGER NOT NULL, amount INTEGER NOT NULL,
        settled INTEGER NOT NULL, CHECK(amount>=0));
        CREATE INDEX social_season ON social_spend(season);",
    )?;
    // Pre-budget paid results include duplicate calls made under different save names.
    tx.execute(
        "INSERT INTO social_spend(season,amount,settled)
        SELECT CAST(substr(date,1,4) AS INTEGER)-(substr(date,6,2)<'07'),
        COALESCE(json_extract(body,'$.extra.usage[0]')*?+
                 json_extract(body,'$.extra.usage[1]')*?,?),1
        FROM threads WHERE json_type(body,'$.extra')='object'",
        params![cost(1, 0), cost(0, 1), RESERVE],
    )?;
    Ok(())
}

fn totals(db: &Connection, season: i64) -> Result<(i64, i64)> {
    Ok(db.query_row(
        "SELECT COALESCE(sum(amount),0),COALESCE(sum(1-settled),0)
        FROM social_spend WHERE season=?",
        [season],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?)
}

pub(super) fn summary(db: &Connection, date: &str) -> Result<Value> {
    let season = year(date);
    let (spent, uncertain) = totals(db, season)?;
    Ok(
        json!({"season":season,"used":spent as f64/1e6,"limit":LIMIT/1_000_000,
        "rate":RATE,"held":uncertain,"blocked":spent>LIMIT-RESERVE}),
    )
}

pub(super) fn reserve(tx: &Transaction<'_>, date: &str) -> Result<Option<i64>> {
    let season = year(date);
    if totals(tx, season)?.0 > LIMIT - RESERVE {
        return Ok(None);
    }
    tx.execute(
        "INSERT INTO social_spend(season,amount,settled) VALUES (?,?,0)",
        params![season, RESERVE],
    )?;
    Ok(Some(tx.last_insert_rowid()))
}

pub(super) fn settle(tx: &Transaction<'_>, id: i64, usage: Option<[u64; 2]>) -> Result<()> {
    if let Some([i, o]) = usage {
        let actual = cost(i.min(i32::MAX as u64) as i64, o.min(i32::MAX as u64) as i64);
        ensure!(
            tx.execute(
                "UPDATE social_spend SET amount=?,settled=1 WHERE id=? AND settled=0",
                params![actual, id]
            )? == 1,
            "SNS 예산 기록이 변경됐습니다."
        );
    }
    Ok(())
}

pub(super) const PAUSED: &str = "시즌 예산 보호 중 · 추가 결제 없이 로컬 반응만 표시합니다.";
