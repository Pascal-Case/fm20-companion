#![cfg_attr(not(test), windows_subsystem = "windows")]
mod analysis;
mod board;
mod capture;
mod dashboard;
mod details;
mod events;
mod faces;
mod fixtures;
mod fonts;
mod formation;
mod history;
mod kits;
mod live;
mod logos;
mod management;
mod matches;
mod medical;
mod profile;
mod savegame;
mod setpieces;
mod social;
mod sources;
mod squad;
mod tactics;
mod terraces;
mod training;
mod training_view;
mod ui;

fn millis(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}
fn now() -> u64 {
    millis(SystemTime::now())
}

use anyhow::Result;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use windows::{
    Win32::{
        System::Com::CoTaskMemFree,
        UI::{Shell::*, WindowsAndMessaging::*},
    },
    core::HSTRING,
};

#[derive(Serialize)]
struct Reading {
    sampled_unix_ms: u64,
    last_success_unix_ms: Option<u64>,
    expires_unix_ms: u64,
    state: &'static str,
    status: String,
    sources: sources::SourceState,
    frame_size: Option<[i32; 2]>,
    capture_to_ocr_ms: Option<u64>,
    screen: Option<live::Live>,
    lines: Vec<capture::Line>,
    last_match: Option<String>,
    observed: Option<matches::Record>,
    history_error: Option<String>,
}

// Resolve artwork only when the underlying table changes. The frequently
// updated live readings and the persisted save cache contain no image bytes.
#[derive(Serialize)]
struct Table {
    terraces: terraces::Board,
    squad: squad::Squad,
    save: Option<savegame::Snapshot>,
    logos: logos::Logos,
}

impl Table {
    fn new(
        dir: &Path,
        folder: &Path,
        squad: &squad::Squad,
        save: Option<&savegame::Snapshot>,
        started: u64,
        transfer_update: bool,
    ) -> Self {
        let mut terraces = save
            .map(|s| terraces::observe(dir, folder, squad, s, started))
            .unwrap_or_default();
        terraces.social_roster = save.and_then(|s| social::world_roster(dir, s));
        if transfer_update && let Some(s) = save {
            social::record_changes(dir, s);
        }
        Self {
            terraces,
            squad: squad.clone(),
            save: save.cloned(),
            logos: logos::load(folder, save),
        }
    }
}

struct Update {
    reading: Reading,
    table: Option<Table>,
    trends: Option<history::Trends>,
    observed_history: Option<Vec<matches::Record>>,
}

fn documents() -> Result<PathBuf> {
    unsafe {
        let p = SHGetKnownFolderPath(&FOLDERID_Documents, KF_FLAG_DEFAULT, None)?;
        let path = PathBuf::from(p.to_string()?);
        CoTaskMemFree(Some(p.0.cast()));
        Ok(path
            .join("Sports Interactive")
            .join("Football Manager 2020"))
    }
}
fn save(folder: &Path, name: &str, value: &impl Serialize) -> Result<()> {
    let tmp = folder.join(format!("{name}.{}.tmp", std::process::id()));
    fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    fs::rename(tmp, folder.join(name))?;
    Ok(())
}

const EXPIRY: u64 = 15_000;
fn current_state(s: &str, at: u64, clock: u64) -> &str {
    if matches!(s, "stopped" | "snapshot") {
        s
    } else if clock < at || clock - at >= EXPIRY {
        "stale"
    } else {
        s
    }
}
fn lock(dir: &Path) -> Result<fs::File> {
    use anyhow::Context;
    use std::os::windows::fs::OpenOptionsExt;
    fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(dir.join("collector.lock"))
        .context("수집기가 이미 실행 중이거나 저장 폴더를 사용할 수 없습니다")
}
fn empty_reading(
    state: &'static str,
    status: &str,
    last: Option<u64>,
    src: &sources::Sources,
    book: &matches::Book,
) -> Reading {
    let ms = now();
    Reading {
        sampled_unix_ms: ms,
        last_success_unix_ms: last,
        expires_unix_ms: ms + EXPIRY,
        state,
        status: status.into(),
        sources: src.state.clone(),
        frame_size: None,
        capture_to_ocr_ms: None,
        screen: None,
        lines: Vec::new(),
        last_match: book.latest.as_ref().map(|m| m.label()),
        observed: book.latest.clone(),
        history_error: None,
    }
}
fn read(
    reader: &mut Option<capture::Reader>,
    confirm: bool,
    known: &std::collections::HashSet<String>,
) -> Result<capture::Frame> {
    if reader.is_none() {
        *reader = Some(capture::Reader::new()?);
    }
    let f = reader.as_mut().unwrap().read(confirm, known)?;
    anyhow::ensure!(
        f.board.is_some() || !f.lines.is_empty(),
        "읽을 수 있는 글자가 없습니다"
    );
    Ok(f)
}
fn collect(
    dir: &Path,
    tx: mpsc::Sender<Update>,
    once: bool,
    stop: &AtomicBool,
    roster: mpsc::Receiver<u64>,
) -> Result<()> {
    let _apt = capture::Apartment::init()?;
    let folder = documents()?;
    let mut src = sources::Sources::open(dir);
    let mut book = matches::Book::open(dir);
    let mut db = history::History::open(dir);
    let mut synced = 0;
    let mut sent_observations = None;
    let started = now();
    let mut retry_db = 0;
    let mut db_error = None;
    let mut reader = None;
    let mut club_revision = None;
    let mut club_names = std::collections::HashSet::new();
    let mut last = None;
    let mut sent = 0;
    let mut failures = 0;
    let mut dirty = false;
    let trace = std::env::args().any(|a| a == "--trace-match");
    loop {
        let start = std::time::Instant::now();
        if stop.load(Ordering::Acquire) {
            break;
        }
        src.refresh(dir, &folder, once, roster.try_recv().ok());
        // Let a cached squad or a completed save analysis reach the UI before
        // a slow full-window OCR call. No screen freshness is implied here.
        if !once
            && sent != src.revision
            && let Some(squad) = src.current()
        {
            sent = src.revision;
            let initial = empty_reading(
                "starting",
                "저장된 자료 확인 · 화면 연결 중",
                last,
                &src,
                &book,
            );
            if tx
                .send(Update {
                    reading: initial,
                    table: Some(Table::new(
                        dir,
                        &folder,
                        squad,
                        src.snapshot.as_ref(),
                        started,
                        src.transfer_update,
                    )),
                    trends: None,
                    observed_history: None,
                })
                .is_err()
            {
                break;
            }
        }
        let mut r = empty_reading("waiting", "FM2020 실행 대기 중", last, &src, &book);
        if club_revision != Some(src.revision) {
            club_names.clear();
            if let Some(history) = src.snapshot.as_ref().and_then(|s| s.history.as_ref()) {
                for side in history.matches.iter().flat_map(|m| &m.sides) {
                    club_names.insert(board::label(&side.name));
                }
            }
            club_revision = Some(src.revision);
        }
        match read(&mut reader, book.needs_confirmation(now()), &club_names) {
            Ok(f) => {
                let ms = now();
                last = Some(ms);
                let screen = live::recognize(&f, src.current());
                if trace && screen.board.is_some() {
                    let samples = dir.join("samples");
                    let header: Vec<_> = f.words.iter().filter(|w| w.y < f.height / 10).collect();
                    if fs::create_dir_all(&samples).is_ok() {
                        let _ = save(
                            &samples,
                            &format!("{ms}.json"),
                            &serde_json::json!({"width":f.width,"height":f.height,"words":header,"board":screen.board,"kind":screen.kind}),
                        );
                    }
                }
                dirty |= book.observe(&screen, f.captured_ms);
                r.frame_size = Some([f.width, f.height]);
                r.capture_to_ocr_ms = Some(ms.saturating_sub(f.captured_ms));
                r.state = if once { "snapshot" } else { "collecting" };
                r.status = if once {
                    "한 번 읽기 완료".into()
                } else {
                    "FM2020 수집 중".into()
                };
                r.last_success_unix_ms = last;
                r.lines = f.lines;
                r.screen = Some(screen);
            }
            Err(e) => {
                reader = None;
                book.interrupt();
                r.status = e.to_string();
                r.state = if r.status.contains("최소화") {
                    "paused"
                } else if r.status.contains("실행 대기") {
                    "waiting"
                } else {
                    "error"
                };
                if once {
                    r.status = format!("한 번 읽기 종료 · {}", r.status);
                    r.state = "snapshot";
                }
            }
        }
        if !once && src.job_finished() {
            src.refresh(dir, &folder, false, roster.try_recv().ok());
            r.sources = src.state.clone();
        }
        let mut trends = None;
        let mut observed_history = None;
        if now() >= retry_db && (dirty || synced != src.revision) {
            let result = (|| -> Result<()> {
                if db.is_err() {
                    db = history::History::open(dir);
                }
                let store = db.as_mut().map_err(|e| anyhow::anyhow!("{e}"))?;
                if synced != src.revision {
                    if let Some(save) = &src.snapshot {
                        trends = Some(store.sync(save)?);
                    }
                }
                if let Some(m) = &book.latest {
                    store.observe(m)?;
                }
                let current = book.latest.as_ref().map_or(0, |r| r.first_seen_unix_ms);
                if sent_observations != Some(current) {
                    observed_history = Some(store.recent_formations()?);
                    sent_observations = Some(current);
                }
                synced = src.revision;
                Ok(())
            })();
            db_error = result.err().map(|e| format!("이력 저장 보류 · {e}"));
            if db_error.is_some() {
                retry_db = now() + 15_000;
                synced = 0;
            }
        }
        r.history_error = db_error.clone();
        if dirty {
            match book.store(dir) {
                Ok(()) => dirty = false,
                Err(_) => r.status.push_str(" · 경기 저장 재시도 예정"),
            }
        }
        r.last_match = book.latest.as_ref().map(|m| m.label());
        r.observed = book.latest.clone();
        r.sampled_unix_ms = now();
        r.expires_unix_ms = r.sampled_unix_ms + EXPIRY;
        if let Err(e) = save(dir, "current.json", &r) {
            failures += 1;
            if once || failures >= 3 {
                return Err(e);
            }
            r.status.push_str(" · JSON 저장 재시도 예정");
        } else {
            failures = 0
        }
        let on_board = r.screen.as_ref().is_some_and(|s| s.board.is_some());
        let table = if !once && sent != src.revision {
            sent = src.revision;
            src.current().map(|s| {
                Table::new(
                    dir,
                    &folder,
                    s,
                    src.snapshot.as_ref(),
                    started,
                    src.transfer_update,
                )
            })
        } else {
            None
        };
        if tx
            .send(Update {
                reading: r,
                table,
                trends,
                observed_history,
            })
            .is_err()
            || once
        {
            break;
        }
        let interval = Duration::from_millis(if on_board { 1300 } else { 3200 });
        thread::park_timeout(
            interval
                .saturating_sub(start.elapsed())
                .max(Duration::from_millis(180)),
        );
    }
    if !once {
        save(
            dir,
            "current.json",
            &empty_reading("stopped", "수집 종료", last, &src, &book),
        )?;
    }
    Ok(())
}

fn run() -> Result<()> {
    if std::env::args()
        .nth(1)
        .is_some_and(|a| a.starts_with("--youth-"))
    {
        return savegame::youth::command(&std::env::args().skip(1).collect::<Vec<_>>());
    }
    if std::env::args_os().nth(1).is_some_and(|a| a == "--version") {
        println!("{}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    let dir = std::env::var_os("FM20_COMPANION_DATA")
        .map(PathBuf::from)
        .unwrap_or(
            PathBuf::from(
                std::env::var_os("LOCALAPPDATA")
                    .ok_or_else(|| anyhow::anyhow!("LOCALAPPDATA 없음"))?,
            )
            .join("FM20Companion"),
        );
    fs::create_dir_all(&dir)?;
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a.starts_with("--social-")) {
        let _writer = lock(&dir)?;
        return social::command(&dir, &args);
    }
    if args
        .iter()
        .any(|a| a == "--analyze-save" || a == "--output")
    {
        return analysis::command(&dir, &documents()?, &args);
    }
    if std::env::args().any(|a| a == "--export") {
        return dashboard::export(&dir);
    }
    if std::env::args().any(|a| a == "--status") {
        let mut v: serde_json::Value =
            serde_json::from_slice(&fs::read(dir.join("current.json"))?)?;
        let state = current_state(
            v["state"].as_str().unwrap_or("stale"),
            v["sampled_unix_ms"].as_u64().unwrap_or(0),
            now(),
        )
        .to_owned();
        v["is_live"] = serde_json::json!(state == "collecting");
        if state == "stale" {
            v["status"] = serde_json::json!("갱신 중단 · 마지막 관측값");
        }
        v["state"] = serde_json::json!(state);
        println!("{}", serde_json::to_string(&v)?);
        return Ok(());
    }
    let _writer = lock(&dir)?;
    let (tx, rx) = mpsc::channel();
    let (roster_tx, roster_rx) = mpsc::sync_channel(1);
    let stopped = Arc::new(AtomicBool::new(false));
    if std::env::args().any(|s| s == "--once") {
        return collect(&dir, tx, true, &stopped, roster_rx);
    }
    let target = dir.clone();
    let stop = stopped.clone();
    let worker = thread::spawn(move || collect(&target, tx, false, &stop, roster_rx));
    let ui_result = if std::env::args().any(|s| s == "--classic") {
        ui::show(rx, &dir)
    } else {
        dashboard::show(&rx, &dir, roster_tx).or_else(|e| {
            let _ = std::fs::write(dir.join("dashboard-error.log"), format!("{e:#}"));
            ui::show(rx, &dir)
        })
    };
    stopped.store(true, Ordering::Release);
    worker.thread().unpark();
    worker
        .join()
        .map_err(|_| anyhow::anyhow!("수집 스레드 중단"))??;
    ui_result
}
fn main() {
    if let Err(err) = run() {
        if std::env::args().any(|s| {
            s.starts_with("--youth-")
                || s.starts_with("--social-")
                || matches!(
                    s.as_str(),
                    "--once" | "--status" | "--export" | "--analyze-save" | "--output"
                )
        }) {
            eprintln!("{err:#}");
        } else {
            unsafe {
                MessageBoxW(
                    None,
                    &HSTRING::from(format!("{err:#}")),
                    &HSTRING::from("FM20 Companion"),
                    MB_ICONERROR,
                );
            }
        }
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_after_crash() {
        assert_eq!(current_state("collecting", 1000, 15999), "collecting");
        assert_eq!(current_state("collecting", 1000, 16000), "stale");
        assert_eq!(current_state("collecting", 2000, 1000), "stale");
        assert_eq!(current_state("stopped", 1000, 50000), "stopped");
        assert_eq!(current_state("snapshot", 1000, 50000), "snapshot");
    }
    #[test]
    fn exclusive_writer() {
        let dir = std::env::temp_dir().join(format!("fm20-lock-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let one = lock(&dir).unwrap();
        assert!(lock(&dir).is_err());
        drop(one);
        assert!(lock(&dir).is_ok());
        let _ = fs::remove_file(dir.join("collector.lock"));
        let _ = fs::remove_dir(dir);
    }
}
