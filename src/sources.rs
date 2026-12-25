//! File sources have separate clocks. A failed import never advances either clock.
use crate::{
    now, save,
    savegame::{self, Snapshot, Source, roster},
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

// Count the previous roster's players who are still attached to this club
// in the current save. A sale shouldn't count as a missing HTML row.
fn coverage(previous: &Snapshot, next: &Snapshot) -> (usize, usize) {
    let retained: HashSet<_> = next
        .players
        .iter()
        .filter(|p| p.identity.as_ref().is_some_and(|info| info.baseline))
        .map(|p| (p.uid, p.birth_year))
        .collect();
    let mut total = 0;
    let mut found = 0;
    for p in &previous.players {
        if roster::member(p) {
            total += 1;
            found += usize::from(retained.contains(&(p.uid, p.birth_year)));
        }
    }
    (found, total)
}

#[derive(Clone, Serialize)]
pub struct RosterOffer {
    pub id: u64,
    pub file: String,
    pub players: usize,
}

// Only the collector owns the candidate and writes the caches. WebView
// receives an opaque request ID, never a file selection or a write path.
struct Pending {
    base: Squad,
    checked: Option<Source>,
    preview: Option<Snapshot>,
}

#[derive(Clone, Default, Serialize)]
pub struct SourceState {
    pub roster_from_save: bool,
    pub roster_count: usize,
    pub html_file: Option<String>,
    pub html_modified_unix_ms: Option<u64>,
    pub html_imported_unix_ms: Option<u64>,
    pub html_date_hint: Option<String>,
    pub html_warning: Option<String>,
    pub html_offer: Option<RosterOffer>,
    pub html_revision: u64,
    pub save_file: Option<String>,
    pub save_modified_unix_ms: Option<u64>,
    pub save_imported_unix_ms: Option<u64>,
    pub save_status: String,
    pub save_player_count: usize,
}

type Job = JoinHandle<(Option<Squad>, Result<Snapshot>)>;
#[derive(Default)]
pub struct Sources {
    pub(crate) transfer_update: bool,
    pub squad: Option<Squad>,
    projected: Option<Squad>,
    pub snapshot: Option<Snapshot>,
    pub state: SourceState,
    seen: Vec<Stamp>,
    retry: u64,
    job: Option<Job>,
    pending: Option<Pending>,
    next_attempt: u64,
    pub revision: u64,
}
impl Sources {
    pub fn current(&self) -> Option<&Squad> {
        self.projected.as_ref().or(self.squad.as_ref())
    }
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
        let projected = squad
            .as_ref()
            .zip(snapshot.as_ref())
            .and_then(|(base, s)| roster::project(base, s));
        Self {
            squad,
            projected,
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
        if self.seen != files {
            self.state.html_revision += 1;
        }
        self.seen = files;
        self.retry = 0;
        self.pending = None;
        self.state.html_offer = None;
        self.state.html_warning = None;
        if self.seen.is_empty() {
            if self.projected.is_none() {
                self.state.html_warning = Some("선수단 HTML 없음 · 저장된 명단 사용".into());
            }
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
                if old.file_modified_unix_ms > candidate.file_modified_unix_ms
                    || matches!((&old.date_hint,&candidate.date_hint),(Some(a),Some(b)) if b<a)
                {
                    warning = Some(format!(
                        "{}은 기존 명단보다 오래된 파일입니다. 현재 명단 {}명을 유지했습니다.",
                        candidate.source,
                        old.players.len()
                    ));
                    break;
                }
                if !same_roster(old, &candidate) {
                    warning = Some(format!(
                        "{}의 {}명을 최신 세이브와 대조한 뒤 갱신합니다. 현재 명단 {}명을 유지합니다.",
                        candidate.source,
                        candidate.players.len(),
                        old.players.len()
                    ));
                    self.pending = Some(Pending {
                        base: candidate,
                        checked: None,
                        preview: None,
                    });
                    self.next_attempt = 0;
                    break;
                }
                if old.players == candidate.players && old.imported_unix_ms > 0 {
                    candidate.imported_unix_ms = old.imported_unix_ms;
                    candidate.date_hint.clone_from(&old.date_hint);
                }
            }
            save(dir, "squad.json", &candidate)?;
            self.squad = Some(candidate);
            self.projected = None;
            self.snapshot = None;
            self.next_attempt = 0;
            self.revision += 1;
            break;
        }
        self.state.html_warning = warning;
        Ok(())
    }

    fn publish(
        &mut self,
        dir: &Path,
        src: &Source,
        mut s: Snapshot,
        replacement: Option<Squad>,
    ) -> Result<()> {
        ensure!(
            src.matches(&s)
                && replacement
                    .as_ref()
                    .or(self.squad.as_ref())
                    .is_some_and(|r| s.same_baseline(r)),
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
        if let Some(base) = replacement {
            save(dir, "squad.json", &base)?;
            if let Err(err) = save(dir, "save_squad.json", &s) {
                if let Some(old) = &self.squad {
                    save(dir, "squad.json", old)?;
                }
                return Err(err);
            }
            self.squad = Some(base);
            self.state.html_warning = None;
            self.state.html_offer = None;
            self.pending = None;
        } else {
            save(dir, "save_squad.json", &s)?;
        }
        // Wait for the live collector to commit the career branch before posting moves.
        self.transfer_update = self
            .snapshot
            .as_ref()
            .is_some_and(|previous| crate::social::has_changes(previous, &s));
        self.projected = self
            .squad
            .as_ref()
            .and_then(|base| roster::project(base, &s));
        self.snapshot = Some(s);
        self.revision += 1;
        Ok(())
    }

    fn review(
        &mut self,
        dir: &Path,
        src: &Source,
        base: Squad,
        result: Result<Snapshot>,
        manual: bool,
    ) {
        let Some(pending) = self.pending.as_mut() else {
            return;
        };
        if pending.checked.as_ref() != Some(src)
            || pending.base.source != base.source
            || pending.base.file_modified_unix_ms != base.file_modified_unix_ms
        {
            return;
        }
        self.state.html_offer = None;
        let Some(previous) = &self.snapshot else {
            return;
        };
        let Ok(next) = result else {
            self.state.html_warning = Some(format!(
                "{}을 최신 세이브와 대조하지 못해 기존 명단을 유지했습니다.",
                base.source
            ));
            return;
        };
        if !src.matches(previous)
            || !src.matches(&next)
            || next.club_id.is_none()
            || previous.club_id != next.club_id
            || !next.same_baseline(&base)
        {
            self.state.html_warning = Some(format!(
                "{}이 현재 구단의 명단인지 확인할 수 없어 기존 명단을 유지했습니다.",
                base.source
            ));
            return;
        }
        let (found, total) = coverage(previous, &next);
        if !manual && (total < 5 || found * 10 < total * 9) {
            self.state.html_revision += 1;
            self.state.html_warning = Some(format!(
                "{} · {}명 중 현재 구단 선수 {found}/{total}명 확인. 일부 선수만 내보낸 파일일 수 있습니다.",
                base.source,
                base.players.len()
            ));
            self.state.html_offer = Some(RosterOffer {
                id: self.state.html_revision,
                file: base.source,
                players: base.players.len(),
            });
            pending.preview = Some(next);
            return;
        }
        if let Err(err) = self.publish(dir, src, next, Some(base)) {
            self.state.html_warning = Some(format!("명단 교체 보류 · {err}"));
        }
    }

    fn sync_save(
        &mut self,
        dir: &Path,
        folder: &Path,
        once: bool,
        replace: Option<u64>,
    ) -> Result<()> {
        let Some(src) = Source::latest(folder) else {
            self.state.html_offer = None;
            if let Some(p) = &mut self.pending {
                p.checked = None;
                p.preview = None;
            }
            self.state.save_status = "세이브 대기".into();
            return Ok(());
        };
        if let Some(p) = &mut self.pending
            && p.checked.as_ref().is_some_and(|old| old != &src)
        {
            self.state.html_offer = None;
            p.preview = None;
            p.checked = None;
            self.state.html_warning = Some("저장본 변경 · 새 명단을 다시 확인합니다.".into());
        }
        if self.job_finished() {
            let job = self.job.take().unwrap();
            let (replacement, data) = job
                .join()
                .map_err(|_| anyhow::anyhow!("세이브 처리 중단"))?;
            if let Some(base) = replacement {
                self.review(dir, &src, base, data, false);
            } else {
                self.publish(dir, &src, data?, None)?;
            }
        }
        if let Some(id) = replace
            && self
                .state
                .html_offer
                .as_ref()
                .is_some_and(|offer| offer.id == id)
            && let Some(p) = &mut self.pending
            && let Some(preview) = p.preview.take()
        {
            let base = p.base.clone();
            self.review(dir, &src, base, Ok(preview), true);
        }
        let window = crate::fixtures::Window::load(dir, &src.name())?;
        let current = self.snapshot.as_ref().is_some_and(|s| {
            src.matches(s)
                && s.player_schema == savegame::PLAYER_SCHEMA
                && s.management
                    .as_ref()
                    .is_some_and(|m| m.schema == crate::management::SCHEMA)
                && s.history.as_ref().is_some_and(|h| {
                    h.schema == crate::fixtures::SCHEMA
                        && h.from.as_deref() == window.as_ref().and_then(|w| w.for_team(h.team_id))
                })
        });
        if self.job.is_some() {
            return Ok(());
        }
        if current && self.pending.as_ref().is_none_or(|p| p.checked.is_some()) {
            self.state.save_status = "저장 기준".into();
            return Ok(());
        }
        if !once && crate::millis(SystemTime::now()).saturating_sub(src.modified) < 3000 {
            self.state.save_status = "저장 완료 대기".into();
            return Ok(());
        }
        if now() < self.next_attempt {
            return Ok(());
        }
        let base = if current {
            self.pending.as_ref().map(|p| &p.base)
        } else {
            self.squad.as_ref()
        };
        let Some(base) = base.cloned() else {
            self.state.save_status = "기준 명단 필요".into();
            return Ok(());
        };
        self.state.save_status = if current {
            "명단 확인 중"
        } else {
            "세이브 분석 중"
        }
        .into();
        let read = {
            let src = src.clone();
            let tracker = self
                .snapshot
                .as_ref()
                .filter(|s| !current && s.same_baseline(&base))
                .and_then(roster::Tracker::new);
            move || {
                let data = savegame::read_tracked(&src, &base, window, tracker.as_ref());
                (current.then_some(base), data)
            }
        };
        if once {
            let (replacement, data) = read();
            if let Some(base) = replacement {
                self.pending.as_mut().unwrap().checked = Some(src.clone());
                self.review(dir, &src, base, data, false);
            } else {
                self.publish(dir, &src, data?, None)?;
                if let Some(p) = &mut self.pending {
                    let base = p.base.clone();
                    p.checked = Some(src.clone());
                    let window = crate::fixtures::Window::load(dir, &src.name())?;
                    let data = savegame::read(&src, &base, window);
                    self.review(dir, &src, base, data, false);
                }
            }
            self.state.save_status = "저장 기준".into();
        } else {
            self.job = Some(
                thread::Builder::new()
                    .name("fm20-save".into())
                    .spawn(read)?,
            );
            if current {
                self.pending.as_mut().unwrap().checked = Some(src);
            }
        }
        Ok(())
    }

    pub fn refresh(&mut self, dir: &Path, folder: &Path, once: bool, replace: Option<u64>) {
        if let Err(e) = self.html(dir, folder) {
            self.state.html_warning = Some(format!("명단 읽기 보류 · {e}"));
            self.retry = now() + 3000;
        }
        if let Err(e) = self.sync_save(dir, folder, once, replace) {
            self.state.save_status = format!("갱신 보류 · {e}");
            self.next_attempt = now() + 30000;
        }
        self.state.roster_from_save = self.projected.is_some();
        self.state.roster_count = self.current().map_or(0, |r| r.players.len());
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

    fn sample(src: &Source, base: &Squad, club: Option<u32>) -> Snapshot {
        let players: Vec<_> = base
            .players
            .iter()
            .enumerate()
            .map(|(i, row)| {
                serde_json::json!({
                    "name":row["이름"],"uid":i+1,"team_id":1,"birth_year":2000,
                    "ca":100,"pa":120,"condition_candidate":1,"sharpness_candidate":1,
                    "identity":{"full_name":row["이름"],"baseline":true,"linked_teams":[1],
                        "relation":if i<10 {"first_team"} else {"baseline_only"}}
                })
            })
            .collect();
        serde_json::from_value(serde_json::json!({
            "source":src.name(),"source_size":src.size,"file_modified_unix_ms":src.modified,
            "club_id":club,"baseline":base.source,"baseline_modified_unix_ms":base.file_modified_unix_ms,
            "year":2025,"day_code":12,"ca_differences":0,"pa_differences":0,
            "imported_unix_ms":1,"unmatched":[],"players":players,"player_schema":savegame::PLAYER_SCHEMA,
            "history":{"schema":crate::fixtures::SCHEMA,"matches":[],"team_id":1,"skipped":0},
            "management":{"schema":crate::management::SCHEMA,"recovery_table_read":true,
                "injury_history_table_read":true,"complaints_available":false}
        })).unwrap()
    }

    fn roster(file: &str, count: usize) -> Squad {
        let players: Vec<_> = (0..count)
            .map(|i| {
                serde_json::json!({
                    "이름":format!("Player {i}"),"포지션":"ST","현재 기량":"100","잠재 기량":"120"
                })
            })
            .collect();
        serde_json::from_value(
            serde_json::json!({"source":file,"players":players,"file_modified_unix_ms":1}),
        )
        .unwrap()
    }

    #[test]
    fn latest_save_updates_membership_and_ages_without_overwriting_export() -> Result<()> {
        let dir =
            std::env::temp_dir().join(format!("fm20-projection-{}-{}", std::process::id(), now()));
        fs::create_dir_all(&dir)?;
        let source = Source {
            path: "test.fm".into(),
            modified: 50,
            size: 1,
        };
        let mut base = roster("older.html", 10);
        let mut report = sample(&source, &base, Some(1));
        base.date_hint = Some("2025-01-13".into());
        assert!(roster::project(&base, &report).is_none());
        base.date_hint = Some("2025-01-11".into());
        report.players[0].identity.as_mut().unwrap().relation = "baseline_only".into();
        report.players[1].identity.as_mut().unwrap().relation = "loan_out_candidate".into();
        report.players[2].identity.as_mut().unwrap().relation = "future_link_candidate".into();
        let mut signing = report.players[0].clone();
        signing.uid = 303;
        signing.birth_year = 2007;
        signing.birth_day = Some(13);
        let info = signing.identity.as_mut().unwrap();
        info.baseline = false;
        info.relation = "other_squad_candidate".into();
        report.players.push(signing);
        save(&dir, "squad.json", &base)?;
        let mut sources = Sources::open(&dir);
        sources.publish(&dir, &source, report.clone(), None)?;
        let reopened = Sources::open(&dir);
        let current = reopened.current().unwrap();
        assert_eq!(current.players.len(), 9);
        assert!(current.save_uids.contains(&2));
        assert!(!current.save_uids.contains(&1) && !current.save_uids.contains(&3));
        let n = current.save_uids.iter().position(|id| *id == 303).unwrap();
        assert_eq!(current.players[n]["이름"], "Player 0");
        assert_eq!(current.players[n]["나이"], "17");
        assert!(!current.players[n].contains_key("현재 기량"));
        report.day_code = 13;
        assert_eq!(
            roster::project(&base, &report).unwrap().players[n]["나이"],
            "18"
        );
        assert_eq!(cached_squad(&dir).unwrap().players, base.players);
        fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn reduced_roster_needs_same_club_and_current_members_or_a_matching_offer() -> Result<()> {
        let dir =
            std::env::temp_dir().join(format!("fm20-rosters-{}-{}", std::process::id(), now()));
        fs::create_dir_all(dir.join("games"))?;
        let path = dir.join("games/test.fm");
        fs::write(&path, b"test")?;
        let src = Source::read(&path)?;
        let old = roster("old.html", 14);
        let original = sample(&src, &old, Some(1));
        save(&dir, "squad.json", &old)?;
        save(&dir, "save_squad.json", &original)?;
        let mut sources = Sources::open(&dir);
        for (n, club) in [(10, Some(2)), (10, None), (7, Some(1)), (10, Some(1))] {
            let base = roster("new.html", n);
            let mut report = sample(&src, &base, club);
            let mut missing = original.players[9].clone();
            missing.identity.as_mut().unwrap().baseline = false;
            if n == 7 {
                report.players.push(missing);
                assert_eq!(coverage(&original, &report), (7, 10));
            }
            sources.pending = Some(Pending {
                base: base.clone(),
                checked: Some(src.clone()),
                preview: None,
            });
            sources.review(&dir, &src, base, Ok(report), false);
            if club != Some(1) {
                assert!(sources.state.html_offer.is_none());
                assert_eq!(cached_squad(&dir).unwrap().players.len(), 14);
            } else if n == 7 {
                let id = sources.state.html_offer.as_ref().unwrap().id;
                sources.sync_save(&dir, &dir, false, Some(id + 1))?;
                assert_eq!(cached_squad(&dir).unwrap().players.len(), 14);
                sources.sync_save(&dir, &dir, false, Some(id))?;
                assert_eq!(Sources::open(&dir).snapshot.unwrap().players.len(), 8);
                assert_eq!(cached_squad(&dir).unwrap().players.len(), 7);
                assert!(sources.state.html_offer.is_none());
                sources.squad = Some(old.clone());
                sources.snapshot = Some(original.clone());
            } else {
                assert_eq!(Sources::open(&dir).snapshot.unwrap().players.len(), 10);
                assert_eq!(cached_squad(&dir).unwrap().players.len(), 10);
                assert!(sources.state.html_warning.is_none());
            }
        }
        fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn older_html_is_never_offered_and_new_export_invalidates_a_pending_choice() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("fm20-html-{}-{}", std::process::id(), now()));
        fs::create_dir(&dir)?;
        let mut old = roster("current.html", 12);
        old.date_hint = Some("2025-03-03".into());
        let mut sources = Sources {
            squad: Some(old),
            ..Default::default()
        };
        let row = "<table><tr><th>이름<th>포지션<th>현재 기량<th>잠재 기량<tr><td>A<td>ST<td>90<td>100</table>";
        fs::write(dir.join("20250102.html"), row)?;
        sources.html(&dir, &dir)?;
        assert!(
            sources
                .state
                .html_warning
                .as_ref()
                .unwrap()
                .contains("오래된")
        );
        assert!(sources.pending.is_none());
        sources.state.html_offer = Some(RosterOffer {
            id: 4,
            file: "gone.html".into(),
            players: 8,
        });
        fs::write(dir.join("20250401.html"), row)?;
        sources.html(&dir, &dir)?;
        assert!(sources.state.html_offer.is_none());
        assert_eq!(sources.pending.unwrap().base.source, "20250401.html");
        assert_eq!(sources.squad.unwrap().players.len(), 12);
        fs::remove_dir_all(dir)?;
        Ok(())
    }
    #[test]
    fn protect_roster() {
        let mut a = Squad {
            source: "a".into(),
            players: vec![],
            file_modified_unix_ms: 0,
            imported_unix_ms: 0,
            date_hint: None,
            save_uids: vec![],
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
