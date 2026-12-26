use crate::{
    board::{AWAY_UNKNOWN, HOME_UNKNOWN},
    live::{Live, Metrics},
    save,
};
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormationPoint {
    pub observed_unix_ms: u64,
    pub clock: String,
    pub name: String,
    pub score: [u8; 2],
    pub metrics: Metrics,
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
    #[serde(default)]
    pub formations: [Vec<FormationPoint>; 2],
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
const CONFIRM_MS: u64 = 5000;

// A missing label can bridge adjacent reads of this match, but must never
// connect unrelated boards across a long interruption or a known team change.
fn same_side(old: &str, next: &str, unknown: &str, gap_ms: u64) -> bool {
    if old == unknown || next == unknown {
        gap_ms <= 30_000
    } else {
        old == next
    }
}

#[derive(Default)]
pub struct Book {
    pub latest: Option<Record>,
    date_hint: Option<String>,
    separated: bool,
    pending: [Option<FormationPoint>; 2],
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
    pub fn needs_confirmation(&self, ms: u64) -> bool {
        self.pending
            .iter()
            .flatten()
            .any(|point| ms.saturating_sub(point.observed_unix_ms) <= CONFIRM_MS)
    }
    pub fn interrupt(&mut self) {
        self.pending = [None, None];
    }
    pub fn observe(&mut self, s: &Live, ms: u64) -> bool {
        // A rejected or unrelated frame also breaks a pending confirmation.
        let prior = std::mem::take(&mut self.pending);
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
                let gap = ms.saturating_sub(p.last_seen_unix_ms);
                !same_side(&p.home, &b.home, HOME_UNKNOWN, gap)
                    || !same_side(&p.away, &b.away, AWAY_UNKNOWN, gap)
                    || gap > 30 * 60_000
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
        let recovered = (r.home == HOME_UNKNOWN && b.home != HOME_UNKNOWN)
            || (r.away == AWAY_UNKNOWN && b.away != AWAY_UNKNOWN);
        if !recovered && r.result_confirmed && score == r.score && s.metrics == Default::default() {
            return false;
        }
        if r.home == HOME_UNKNOWN {
            r.home.clone_from(&b.home);
        }
        if r.away == AWAY_UNKNOWN {
            r.away.clone_from(&b.away);
        }
        if matches!(s.kind, "playing" | "extra_time" | "paused")
            && let Some(clock) = b.clock.as_ref().filter(|v| seconds(v).is_some())
        {
            for (side, previous) in prior.into_iter().enumerate() {
                let Some(name) = &s.formations[side] else {
                    continue;
                };
                let points = &mut r.formations[side];
                if points.last().is_some_and(|p| p.name == *name) || points.len() >= 128 {
                    continue;
                }
                if let Some(first) = previous.filter(|p| {
                    !new_game
                        && p.name == *name
                        && ms > p.observed_unix_ms
                        && ms - p.observed_unix_ms <= CONFIRM_MS
                }) {
                    points.push(first);
                } else {
                    self.pending[side] = Some(FormationPoint {
                        name: name.clone(),
                        clock: clock.clone(),
                        score,
                        observed_unix_ms: ms,
                        metrics: s.metrics.clone(),
                    });
                }
            }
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
    fn confirms_first_frame_of_changes_and_ignores_replay_gaps_and_other_matches() {
        let mut book = Book::default();
        let mut feed = |ms, time: &str, kind, shape: &str, club: &str| {
            let mut frame = scene(time, 1, 0, kind);
            frame.board.as_mut().unwrap().home = club.into();
            frame.formations = [Some(shape.to_string()), Some("4-4-2".into())];
            if ms == 10 {
                frame.metrics.shots = Some([3, 2]);
            }
            book.observe(&frame, ms);
            book.latest.clone().unwrap()
        };
        feed(10, "15:10", "playing", "4-3-3", "A");
        let first = feed(1200, "15:22", "playing", "4-3-3", "A");
        assert_eq!(first.formations[0][0].clock, "15:10");
        assert_eq!(first.formations[0][0].metrics.shots, Some([3, 2]));
        feed(2500, "16:00", "playing", "3-4-3", "A");
        feed(3000, "15:30", "replay", "3-4-3", "A");
        feed(4200, "16:05", "playing", "3-4-3", "A");
        feed(5000, "15:50", "playing", "3-4-3", "A");
        feed(6000, "16:40", "playing", "3-4-3", "A");
        let gap = feed(13000, "18:40", "playing", "3-4-3", "A");
        assert_eq!(gap.formations[0].len(), 1);
        let end = feed(14000, "18:45", "playing", "3-4-3", "A");
        assert_eq!(end.formations[0].len(), 2);
        assert_eq!(end.formations[1].len(), 1);
        assert!(end.formations[0][1].metrics.shots.is_none());
        assert!(feed(15000, "00:10", "playing", "3-4-3", "B").formations[0].is_empty());
        let mut legacy = serde_json::to_value(end).unwrap();
        legacy.as_object_mut().unwrap().remove("formations");
        assert!(serde_json::from_value::<Record>(legacy).unwrap().formations[0].is_empty());
    }
    #[test]
    fn missing_names_do_not_stop_the_clock_or_split_a_continuous_match() {
        let mut book = Book::default();
        let mut first = scene("24:56", 1, 2, "playing");
        first.board.as_mut().unwrap().home = HOME_UNKNOWN.into();
        assert!(book.observe(&first, 1_000));
        assert!(book.observe(&scene("25:09", 1, 2, "playing"), 2_000));
        let mut next = scene("26:00", 2, 2, "playing");
        next.board.as_mut().unwrap().away = AWAY_UNKNOWN.into();
        assert!(book.observe(&next, 3_000));
        let r = book.latest.as_ref().unwrap();
        assert_eq!((r.home.as_str(), r.away.as_str()), ("홈팀", "원정팀"));
        assert_eq!(r.first_seen_unix_ms, 1_000);
        assert_eq!(r.clock.as_deref(), Some("26:00"));
        assert_eq!(r.score_changes.len(), 2);
        next.board.as_mut().unwrap().home = "다른팀".into();
        assert!(book.observe(&next, 4_000));
        assert_eq!(book.latest.as_ref().unwrap().first_seen_unix_ms, 4_000);
        assert!(book.observe(&next, 65_000));
        assert_eq!(book.latest.unwrap().first_seen_unix_ms, 65_000);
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
