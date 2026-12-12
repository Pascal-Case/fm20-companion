use crate::{live::Live, save};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Change {
    pub observed_unix_ms: u64,
    pub clock: Option<String>,
    pub score: [u8; 2],
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Metric {
    pub observed_unix_ms: u64,
    pub values: [u16; 2],
}

#[derive(Default, Serialize, Deserialize, Clone)]
pub struct Record {
    pub first_seen_unix_ms: u64,
    pub last_seen_unix_ms: u64,
    pub date_hint: Option<String>,
    pub home: String,
    pub away: String,
    pub phase: String,
    pub result_confirmed: bool,
    pub clock: Option<String>,
    pub score: [u8; 2],
    pub score_changes: Vec<Change>,
    pub shots: Option<Metric>,
    pub on_target: Option<Metric>,
    pub possession: Option<Metric>,
}
impl Record {
    pub fn label(&self) -> String {
        format!(
            "{}   {} – {}   {}    {}    {}",
            self.home,
            self.score[0],
            self.score[1],
            self.away,
            if self.result_confirmed {
                ""
            } else {
                self.clock.as_deref().unwrap_or("")
            },
            if self.result_confirmed {
                "종료 확인"
            } else {
                "최종 결과 미확인"
            }
        )
    }
}
#[derive(Default)]
pub struct Book {
    pub latest: Option<Record>,
    date_hint: Option<String>,
    separated: bool,
}
impl Book {
    pub fn open(dir: &Path) -> Self {
        let latest = fs::read(dir.join("last_match.json"))
            .ok()
            .and_then(|v| serde_json::from_slice(&v).ok());
        Self {
            latest,
            ..Self::default()
        }
    }
    pub fn observe(&mut self, s: &Live, ms: u64) -> bool {
        if s.board.is_none() {
            if matches!(s.kind, "pre_match" | "schedule") {
                self.separated = true;
            }
            if let Some(date) = &s.game_date {
                if self.date_hint.as_ref().is_some_and(|d| d != date) {
                    self.separated = true;
                }
                self.date_hint = Some(date.clone());
            }
            return false;
        }
        let b = s.board.as_ref().unwrap();
        if matches!(s.kind, "replay" | "unconfirmed" | "penalties") {
            return false;
        }
        let score = [b.home_goals, b.away_goals];
        let new_game = self.separated
            || self.latest.as_ref().is_none_or(|p| {
                p.home != b.home
                    || p.away != b.away
                    || ms.saturating_sub(p.last_seen_unix_ms) > 30 * 60_000
                    || (p.result_confirmed && s.kind != "finished")
            });
        if new_game {
            self.latest = Some(Record {
                first_seen_unix_ms: ms,
                home: b.home.clone(),
                away: b.away.clone(),
                date_hint: self.date_hint.take(),
                ..Record::default()
            });
            self.separated = false;
        }
        let r = self.latest.as_mut().unwrap();
        // Ignore backward jumps during highlights. The end-of-match panel takes precedence.
        if s.kind != "finished"
            && let (Some(old), Some(next)) = (r.clock.as_deref(), b.clock.as_deref())
            && seconds(next) < seconds(old)
        {
            return false;
        }
        if r.result_confirmed && score == r.score && s.metrics == Default::default() {
            return false;
        }
        if r.score_changes.is_empty() || r.score != score {
            r.score_changes.push(Change {
                observed_unix_ms: ms,
                clock: b.clock.clone(),
                score,
            });
        }
        if let Some(clock) = &b.clock {
            r.clock = Some(clock.clone())
        } else if s.kind == "finished" {
            r.clock = None;
        }
        r.last_seen_unix_ms = ms;
        r.score = score;
        r.phase = s.kind.to_string();
        r.result_confirmed = s.kind == "finished";
        let stamped = |values| Metric {
            observed_unix_ms: ms,
            values,
        };
        if let Some(v) = s.metrics.shots {
            r.shots = Some(stamped(v))
        }
        if let Some(v) = s.metrics.on_target {
            r.on_target = Some(stamped(v))
        }
        if let Some(v) = s.metrics.possession {
            r.possession = Some(stamped(v))
        }
        true
    }
    pub fn store(&self, dir: &Path) -> Result<()> {
        if let Some(r) = &self.latest {
            let history = dir.join("matches");
            fs::create_dir_all(&history)?;
            save(&history, &format!("{}.json", r.first_seen_unix_ms), r)?;
            save(dir, "last_match.json", r)?;
        }
        Ok(())
    }
}
fn seconds(v: &str) -> Option<u32> {
    let (m, s) = v.split_once(':')?;
    m.parse::<u32>()
        .ok()?
        .checked_mul(60)?
        .checked_add(s.parse().ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::Board;
    fn scene(time: &str, h: u8, a: u8, kind: &'static str) -> Live {
        Live {
            kind,
            board: Some(Board {
                home: "홈팀".into(),
                away: "원정팀".into(),
                home_goals: h,
                away_goals: a,
                clock: (!time.is_empty()).then(|| time.to_string()),
                paused: kind == "paused",
                shifted: kind == "finished",
            }),
            ..Live::default()
        }
    }
    #[test]
    fn observed_match_skips_replays_and_keeps_score_after_navigation() {
        let mut book = Book::default();
        for (ms, time, h, a) in [
            (1, "12:00", 0, 0),
            (2, "32:40", 0, 1),
            (3, "32:12", 0, 0),
            (4, "63:45", 1, 1),
        ] {
            book.observe(&scene(time, h, a, "playing"), ms);
        }
        assert!(!book.latest.as_ref().unwrap().result_confirmed);
        assert!(book.observe(&scene("", 1, 1, "finished"), 5));
        assert!(!book.observe(&scene("", 1, 1, "finished"), 6));
        book.observe(&Live::default(), 7);
        let r = book.latest.unwrap();
        assert_eq!(r.score_changes.len(), 3);
        assert_eq!(r.score, [1, 1]);
        assert!(r.result_confirmed);
    }
    #[test]
    fn cancellation_and_stats_keep_independent_times() {
        let mut b = Book::default();
        let mut s = scene("12:01", 1, 0, "playing");
        s.metrics.shots = Some([2, 0]);
        b.observe(&s, 10);
        b.observe(&scene("12:10", 0, 0, "playing"), 20);
        let r = b.latest.unwrap();
        assert_eq!(r.score, [0, 0]);
        assert_eq!(r.shots.unwrap().observed_unix_ms, 10);
        assert!(!r.result_confirmed);
    }
}
