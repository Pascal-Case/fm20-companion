//! File sources have separate clocks. A failed import never advances either clock.
use crate::{
    now, save,
    savegame::{self, Snapshot, Source},
    squad::{self, Squad, Stamp},
};
use anyhow::{Result, ensure};
use serde::{Serialize, de::DeserializeOwned};
use std::{
    collections::HashSet,
    fs,
    path::Path,
    thread::{self, JoinHandle},
    time::SystemTime,
};

fn cached<T: DeserializeOwned>(dir: &Path, name: &str) -> Option<T> {
    serde_json::from_slice(&fs::read(dir.join(name)).ok()?).ok()
}
fn usable(s: &Squad) -> bool {
    !s.players.is_empty()
        && s.players.iter().all(|r| {
            ["이름", "포지션", "현재 기량", "잠재 기량"]
                .iter()
                .all(|f| r.contains_key(*f))
                && !r["이름"].trim().is_empty()
        })
}

pub fn cached_squad(dir: &Path) -> Option<Squad> {
    cached::<Squad>(dir, "squad.json").filter(usable)
}
fn same_roster(old: &Squad, new: &Squad) -> bool {
    let before = old
        .players
        .iter()
        .map(|p| squad::key(&p["이름"]))
        .collect::<HashSet<_>>();
    let after = new
        .players
        .iter()
        .map(|p| squad::key(&p["이름"]))
        .collect::<HashSet<_>>();
    after.len() >= before.len() && before.intersection(&after).count() * 4 >= before.len() * 3
}

#[derive(Clone, Default, Serialize)]
pub struct SourceState {
    pub html_file: Option<String>,
    pub html_modified_unix_ms: Option<u64>,
    pub html_imported_unix_ms: Option<u64>,
    pub html_date_hint: Option<String>,
    pub html_warning: Option<String>,
    pub save_file: Option<String>,
    pub save_modified_unix_ms: Option<u64>,
    pub save_imported_unix_ms: Option<u64>,
    pub save_status: String,
    pub save_player_count: usize,
}

type Job = JoinHandle<Result<Snapshot>>;
#[derive(Default)]
pub struct Sources {
    pub squad: Option<Squad>,
    pub snapshot: Option<Snapshot>,
    pub state: SourceState,
    seen: Vec<Stamp>,
    retry: u64,
    job: Option<Job>,
    next_attempt: u64,
    pub revision: u64,
}
impl Sources {
    pub fn job_finished(&self) -> bool {
        self.job.as_ref().is_some_and(|job| job.is_finished())
    }
    pub fn open(dir: &Path) -> Self {
        let squad = cached_squad(dir);
        let mut snapshot = cached::<Snapshot>(dir, "save_squad.json")
            .filter(|s| squad.as_ref().is_some_and(|r| s.same_baseline(r)));
        // The previous schema cached the reversed Korean labels. Recompute
        // from raw values even while a fresh save is pending or unavailable.
        if let Some(s) = &mut snapshot
            && let Some(report) = &s.management
        {
            report.classify_training(&mut s.players);
        }
        Self {
            squad,
            snapshot,
            revision: 1,
            ..Self::default()
        }
    }

    fn html(&mut self, dir: &Path, folder: &Path) -> Result<()> {
        let files = squad::exports(folder);
        if self.seen == files && (self.retry == 0 || now() < self.retry) && !files.is_empty() {
            return Ok(());
        }
        self.seen = files;
        self.retry = 0;
        self.state.html_warning = None;
        if self.seen.is_empty() {
            self.state.html_warning = Some("선수단 HTML 없음 · 이전 자료만 유지".into());
            return Ok(());
        }
        let mut warning = None;
        for (stamp, path) in &self.seen {
            if let Some(s) = &self.squad
                && s.file_modified_unix_ms == crate::millis(*stamp)
                && path.file_name().is_some_and(|n| n == s.source.as_str())
            {
                break;
            }
            let Ok(mut candidate) = squad::load(path) else {
                warning = Some("최근 HTML을 읽을 수 없어 이전 자료 유지 · 재시도 예정".into());
                self.retry = now() + 6000;
                continue;
            };
            if path.metadata()?.modified()? != *stamp {
                self.retry = now() + 2000;
                warning = Some("HTML 저장 중 · 재시도 예정".into());
                break;
            }
            if let Some(old) = &self.squad {
                if (old.file_modified_unix_ms > candidate.file_modified_unix_ms)
                    || !same_roster(old, &candidate)
                    || matches!((&old.date_hint,&candidate.date_hint),(Some(a),Some(b)) if b<a)
                {
                    warning = Some("다른 명단·부분 명단 또는 과거 파일 · 이전 자료 유지".into());
                    break;
                }
                if old.players == candidate.players && old.imported_unix_ms > 0 {
                    candidate.imported_unix_ms = old.imported_unix_ms;
                    candidate.date_hint.clone_from(&old.date_hint);
                }
            }
            save(dir, "squad.json", &candidate)?;
            self.squad = Some(candidate);
            self.snapshot = None;
            self.next_attempt = 0;
            self.revision += 1;
            break;
        }
        self.state.html_warning = warning;
        Ok(())
    }

    fn publish(&mut self, dir: &Path, src: &Source, mut s: Snapshot) -> Result<()> {
        ensure!(
            src.matches(&s) && self.squad.as_ref().is_some_and(|r| s.same_baseline(r)),
            "분석 도중 자료 변경"
        );
        if let Some(prev) = &self.snapshot {
            let overlap = s
                .players
                .iter()
                .filter(|p| {
                    prev.players
                        .iter()
                        .any(|q| p.uid == q.uid && p.birth_year == q.birth_year)
                })
                .count();
            ensure!(
                overlap * 4 >= prev.players.len().min(s.players.len()) * 3,
                "다른 세이브 · 기존 자료 유지"
            );
            ensure!(
                (s.year, s.day_code) >= (prev.year, prev.day_code),
                "과거 세이브 · 갱신 보류"
            );
            let same_file = src.matches(prev);
            if same_file || prev.file_modified_unix_ms != s.file_modified_unix_ms {
                s.compared_save_unix_ms = if same_file {
                    prev.compared_save_unix_ms
                } else {
                    Some(prev.file_modified_unix_ms)
                };
                let same_club_file =
                    s.source == prev.source && s.club_id.is_some() && s.club_id == prev.club_id;
                for player in &mut s.players {
                    let Some(old) = prev
                        .players
                        .iter()
                        .find(|p| p.uid == player.uid && p.birth_year == player.birth_year)
                    else {
                        continue;
                    };
                    player.previous_ca = if same_file {
                        old.previous_ca
                    } else {
                        Some(old.ca)
                    };
                    if same_club_file
                        && let (Some(current), Some(prior)) =
                            (&mut player.management, &old.management)
                    {
                        current.compare_training(prior, same_file);
                    }
                }
                if !same_file {
                    save(dir, "previous_save_squad.json", prev)?;
                }
            }
        }
        save(dir, "save_squad.json", &s)?;
        self.snapshot = Some(s);
        self.revision += 1;
        Ok(())
    }

    fn sync_save(&mut self, dir: &Path, folder: &Path, once: bool) -> Result<()> {
        let Some(src) = Source::latest(folder) else {
            self.state.save_status = "세이브 대기".into();
            return Ok(());
        };
        if self.job_finished() {
            let job = self.job.take().unwrap();
            let data = job
                .join()
                .map_err(|_| anyhow::anyhow!("세이브 처리 중단"))??;
            self.publish(dir, &src, data)?;
        }
        let window = crate::fixtures::Window::load(dir, &src.name())?;
        if self.snapshot.as_ref().is_some_and(|s| {
            src.matches(s)
                && s.player_schema == 1
                && s.management
                    .as_ref()
                    .is_some_and(|m| m.schema == crate::management::SCHEMA)
                && s.history.as_ref().is_some_and(|h| {
                    h.schema == crate::fixtures::SCHEMA
                        && h.from.as_deref() == window.as_ref().and_then(|w| w.for_team(h.team_id))
                })
        }) {
            self.state.save_status = "저장 기준".into();
            return Ok(());
        }
        if self.job.is_some() {
            return Ok(());
        }
        if !once && crate::millis(SystemTime::now()).saturating_sub(src.modified) < 3000 {
            self.state.save_status = "저장 완료 대기".into();
            return Ok(());
        }
        if now() < self.next_attempt {
            return Ok(());
        }
        let Some(base) = self.squad.clone() else {
            self.state.save_status = "기준 명단 필요".into();
            return Ok(());
        };
        self.state.save_status = "세이브 분석 중".into();
        if once {
            let data = savegame::read(&src, &base, window)?;
            self.publish(dir, &src, data)?;
            self.state.save_status = "저장 기준".into();
        } else {
            self.job = Some(
                thread::Builder::new()
                    .name("fm20-save".into())
                    .spawn(move || savegame::read(&src, &base, window))?,
            );
        }
        Ok(())
    }

    pub fn refresh(&mut self, dir: &Path, folder: &Path, once: bool) {
        if let Err(e) = self.html(dir, folder) {
            self.state.html_warning = Some(format!("명단 읽기 보류 · {e}"));
            self.retry = now() + 3000;
        }
        if let Err(e) = self.sync_save(dir, folder, once) {
            self.state.save_status = format!("갱신 보류 · {e}");
            self.next_attempt = now() + 30000;
        }
        let s = &mut self.state;
        let html = self.squad.as_ref();
        s.html_file = html.map(|r| r.source.clone());
        s.html_date_hint = html.and_then(|r| r.date_hint.clone());
        s.html_modified_unix_ms = html.map(|r| r.file_modified_unix_ms).filter(|x| *x != 0);
        s.html_imported_unix_ms = html.map(|r| r.imported_unix_ms).filter(|x| *x != 0);
        let saved = self.snapshot.as_ref();
        s.save_file = saved.map(|r| r.source.clone());
        s.save_modified_unix_ms = saved.map(|r| r.file_modified_unix_ms);
        s.save_imported_unix_ms = saved.map(|r| r.imported_unix_ms);
        s.save_player_count = saved.map_or(0, |r| r.players.len());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protect_roster() {
        let mut a = Squad {
            source: "a".into(),
            players: vec![],
            file_modified_unix_ms: 0,
            imported_unix_ms: 0,
            date_hint: None,
        };
        for name in ["Alpha Green", "Beta Green", "Gamma Green", "Blue"] {
            a.players.push([("이름".to_string(), name.into())].into());
        }
        let mut b = a.clone();
        assert!(same_roster(&a, &b));
        b.players.pop();
        assert!(!same_roster(&a, &b));
        b.players.push(b.players[0].clone());
        assert!(!same_roster(&a, &b));
        for r in &mut b.players {
            r.insert("이름".into(), "New".into());
        }
        assert!(!same_roster(&a, &b));
    }
}
