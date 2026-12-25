use super::*;
use serde_json::{Value, json};

fn game(id: u32, day: &str, away: bool) -> Fixture {
    let us = usize::from(away);
    let mut sides = [
        json!({"name":"홈 팀","id":1,"score":2,"shots":1,"passes":1,"completed":1}),
        json!({"name":"상대","id":2,"score":0,"shots":1,"passes":1,"completed":1}),
    ];
    if away {
        sides.swap(0, 1)
    }
    let players:Vec<_>=(1..=12).map(|i|json!({"uid":i,"started":i<=11,"played":true,
        "name":format!("선수{i}"),"goals":if i==12 {2}else{0},"assists":0,"shots":0,"on_target":0,"passes":1,"completed":1})).collect();
    let shots: Vec<_> = (0..=1)
        .map(|side| {
            json!({"side":side,"uid":3,"player":"선수3",
        "minute_zero_based":if side==us{29}else{30},"second":0,"tick":1,"code":1})
        })
        .collect();
    let goals: Vec<_> = [59, 90]
        .iter()
        .map(|n| {
            json!({"side":us,"scorer_uid":12,"scorer":"선수12",
        "kind":0,"minute":n,"added":if *n==90 {2}else{0}})
        })
        .collect();
    serde_json::from_value(json!({"date":day,"id":id,"competition":"리그","us":us,
        "sides":sides,"lineup":players,"goals":goals,"tactics":[],"shot_events":shots}))
    .unwrap()
}

fn snapshot(list: &[Fixture], day: u16, version: u64) -> Snapshot {
    let players:Vec<_>=(1..=12).map(|i|json!({"uid":i,"name":format!("선수{i}"),"team_id":1,"birth_year":2008,"birth_day":1,
        "ca":100,"pa":145,"condition_candidate":0,"sharpness_candidate":0,"identity":{"full_name":format!("선수{i}"),
        "baseline":true,"relation":"first_team","linked_teams":[1]}})).collect();
    serde_json::from_value(json!({"source":"career.fm","baseline":"base","club_id":1,"source_size":10,
        "year":2025,"day_code":day,"file_modified_unix_ms":version,"imported_unix_ms":version,"compared_save_unix_ms":version-1,
        "baseline_modified_unix_ms":1,"ca_differences":0,"pa_differences":0,"players":players,"unmatched":[],
        "history":{"schema":9,"matches":list,"team_id":1,"skipped":0}})).unwrap()
}
fn board(games: &[Fixture]) -> Board {
    analyse(&matches(&snapshot(games, 365, 1)))
}

#[test]
fn full_lineup_repeat_excludes_future_matches_bad_records_and_ambiguous_dates() {
    let a = game(1, "2024-10-21", false);
    let mut b = game(2, "2025-08-07", true);
    b.sides[0].id = 3;
    b.goals[0].minute = 72;
    b.goals[1].minute = 82;
    b.goals[1].added = 0;
    let actual = board(&[b.clone(), a.clone()]);
    let story = &actual.stories[&2];
    assert_eq!(story.evidence, [1, 2]);
    assert!(story.title.contains("290일"));
    assert!(story.text.contains("59′·90+2′") && story.text.contains("72′·82′"));
    assert!(!actual.stories.contains_key(&1));
    let mut wrong = b.clone();
    wrong.lineup[11].on_minute = Some(75);
    assert!(board(&[a.clone(), wrong]).stories.is_empty());
    let mut wrong = b.clone();
    wrong.lineup[11].uid = 13;
    for g in &mut wrong.goals {
        g.scorer_uid = Some(13)
    }
    assert!(board(&[a.clone(), wrong]).stories.is_empty());
    for mut bad in [b.clone(), b.clone(), b.clone()].into_iter().enumerate() {
        match bad.0 {
            0 => bad.1.goals[0].scorer_uid = None,
            1 => bad.1.lineup[0].started = false,
            _ => bad.1.competition = "친선 경기".into(),
        }
        assert!(board(&[a.clone(), bad.1]).stories.is_empty());
    }
    let mut other = b.clone();
    other.id = 3;
    assert!(board(&[a, b, other]).stories.is_empty());
}

#[test]
fn consecutive_pair_and_first_thirty_require_the_right_evidence() {
    let mut list = vec![
        game(1, "2025-01-01", true),
        game(2, "2025-02-01", false),
        game(3, "2025-03-01", true),
    ];
    for f in &mut list {
        f.lineup[11].goals = 1;
        f.lineup[4].goals = 1;
        f.goals[0].scorer_uid = Some(5);
    }
    assert_eq!(board(&list).stories[&3].evidence, [1, 2, 3]);
    let mut missing = snapshot(&list, 365, 1);
    missing.history.as_mut().unwrap().skipped = 1;
    assert!(analyse(&matches(&missing)).stories.is_empty());
    let mut broken = list.clone();
    broken[1].lineup.pop();
    assert!(board(&broken).stories.is_empty());
    broken = list.clone();
    broken[1].sides[1].id = 9;
    assert!(board(&broken).stories.is_empty());
    let b = &mut list[2];
    b.sides[0].score = 3;
    for _ in 0..3 {
        let mut g = b.goals[0].clone();
        g.side = 0;
        g.scorer_uid = None;
        b.goals.push(g)
    }
    assert_eq!(first30(b), Some([0, 0, 1, 0]));
    assert!(board(&list).echoes[&3].text.contains("2–3"));
    list[2].shot_events = None;
    assert!(board(&list).echoes.is_empty());
    assert_eq!(board(&list).stories[&3].evidence, [1, 2, 3]);
    list[2].goals[0].minute = 30;
    list[2].shot_events = list[0].shot_events.clone();
    assert!(board(&list).echoes.is_empty());
}

fn sample(dir: &Path, s: &Snapshot, start: u64) -> Board {
    let squad = serde_json::from_value(json!({"players":[],"source":"base"})).unwrap();
    observe(dir, dir, &squad, s, start)
}
fn temporary(label: &str) -> std::path::PathBuf {
    let p = std::env::temp_dir().join(format!(
        "fm20-stories-{}-{label}-{}",
        std::process::id(),
        crate::now()
    ));
    std::fs::create_dir(&p).unwrap();
    p
}
fn cleanup(dir: &Path) {
    std::fs::remove_file(dir.join("terraces.sqlite3")).unwrap();
    std::fs::remove_dir(dir).unwrap()
}

#[test]
fn dated_career_keeps_quotes_after_the_origin_leaves_the_window_and_forks_on_conflict() {
    let dir = temporary("dated");
    let mut list = vec![];
    for id in 1..=6 {
        let mut f = game(id, &iso(2025, id as u16).unwrap(), false);
        if !matches!(id, 2 | 6) {
            f.lineup[11].started = true;
            f.lineup[0].started = false;
        }
        list.push(f);
    }
    let dated = |games: &[Fixture], tick: u16| {
        let mut s = snapshot(games, tick, tick.into());
        s.source = format!("Club v2.3 SP 202501{tick:02}.fm");
        s
    };
    sample(&dir, &dated(&list[..1], 1), 1);
    let open = sample(&dir, &dated(&list[..2], 2), 1);
    let promise = open.stories[&2].lines[0].text.clone();
    assert!(promise.contains("접이식 의자"));
    sample(&dir, &dated(&list[..5], 5), 1); // Missing predecessor must isolate this import.
    assert_eq!(sample(&dir, &dated(&list[2..], 6), 1).alias, None);
    cleanup(&dir);

    let dir = temporary("window");
    for n in 1..=5 {
        sample(&dir, &dated(&list[..n], n as u16), 1);
    }
    let latest = dated(&list[2..], 6);
    for _ in 0..2 {
        let board = sample(&dir, &latest, 1);
        assert_eq!(board.stories[&6].lines[0].text, promise);
        assert_eq!(board.alias.as_deref(), Some("접이식 의자"));
        let info = board.archive.unwrap();
        assert_eq!((info.saves, info.games, info.extra), (6, 6, 2));
        assert_eq!(info.files, 6);
    }
    let origin = archive_scope(&dir, &latest).unwrap().unwrap();
    let mut divergent = dated(&list[2..], 7);
    divergent.history.as_mut().unwrap().matches[0].lineup[3].assists += 1;
    let other = sample(&dir, &divergent, 1);
    assert!(other.alias.is_none());
    assert_eq!(other.archive.unwrap().saves, 1);
    assert_ne!(archive_scope(&dir, &divergent).unwrap().unwrap(), origin);
    let db = rusqlite::Connection::open(dir.join("terraces.sqlite3")).unwrap();
    assert_eq!(
        db.query_row("SELECT count(*) FROM career_saves", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        7
    );
    drop(db);
    cleanup(&dir);
}

#[test]
fn cached_pair_initialises_once_and_an_interrupted_import_is_atomic() {
    let dir = temporary("seed");
    let mut a = game(1, "2025-01-01", false);
    a.lineup[0].started = false;
    a.lineup[11].started = true;
    let mut prev = snapshot(&[a.clone()], 1, 1);
    prev.source = "Club 20250101.fm".into();
    let cache = dir.join("previous_save_squad.json");
    std::fs::write(&cache, serde_json::to_vec(&prev).unwrap()).unwrap();
    let b = game(2, "2025-01-02", true);
    let mut s = snapshot(&[a.clone(), b.clone()], 2, 2);
    s.source = "Club 2025-01-02.fm".into();
    for _ in 0..2 {
        let current = sample(&dir, &s, 1);
        assert!(current.stories.is_empty());
        let info = current.archive.unwrap();
        assert_eq!((info.files, info.saves), (2, 2));
        assert!(!info.pending);
    }
    let db = rusqlite::Connection::open(dir.join("terraces.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER fail_save BEFORE INSERT ON career_saves BEGIN SELECT RAISE(ABORT,'test rollback'); END").unwrap();
    let mut next = snapshot(&[a, b, game(3, "2025-01-03", true)], 3, 3);
    next.source = "Club 20250103.fm".into();
    assert!(sample(&dir, &next, 1).archive.is_none());
    assert!(archive_scope(&dir, &next).is_err());
    assert_eq!(
        db.query_row("SELECT count(*) FROM career_games", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        2
    );
    db.execute_batch("DROP TRIGGER fail_save").unwrap();
    drop(db);
    let retry = sample(&dir, &next, 1);
    assert_eq!(retry.archive.unwrap().saves, 3);
    assert!(retry.alias.is_none());
    std::fs::remove_file(cache).unwrap();
    cleanup(&dir);
}

#[test]
fn promises_are_published_once_and_only_resolve_on_the_verified_live_chain() {
    let a = game(1, "2025-02-01", false);
    let b = game(2, "2025-03-01", false);
    let c = game(3, "2025-04-01", true);
    let mut old = a.clone();
    old.lineup[11].started = true;
    old.lineup[0].started = false;
    let first = snapshot(&[old.clone()], 32, 1);
    let pledged = snapshot(&[old.clone(), b.clone()], 60, 2);
    let won = snapshot(&[old.clone(), b.clone(), c.clone()], 91, 3);
    let dir = temporary("live");
    assert!(sample(&dir, &first, 1).stories.is_empty());
    let original = sample(&dir, &pledged, 1).stories[&2].lines[0].text.clone();
    assert!(original.contains("접이식 의자"));
    for _ in 0..2 {
        let answer = sample(&dir, &won, 1);
        assert_eq!(answer.alias.as_deref(), Some("접이식 의자"));
        assert_eq!(answer.stories[&3].lines[0].text, original);
        assert_eq!(answer.stories[&3].lines.len(), 3);
    }
    let july = snapshot(
        &[
            old.clone(),
            b.clone(),
            c.clone(),
            game(4, "2025-07-03", false),
        ],
        184,
        4,
    );
    let next = sample(&dir, &july, 1);
    assert!(next.alias.is_none());
    assert_eq!(next.awards[&2024].lines[0].text, original);
    assert!(sample(&dir, &pledged, 1).stories.is_empty());
    assert!(sample(&dir, &won, 1).alias.is_none());
    cleanup(&dir);
    for case in 0..5 {
        let dir = temporary(&format!("case-{case}"));
        sample(&dir, &first, 1);
        if case != 0 {
            sample(&dir, &pledged, if case == 4 { 5 } else { 1 });
        }
        let mut end = won.clone();
        match case {
            0 => end.compared_save_unix_ms = Some(1),
            1 => end.source = "other.fm".into(),
            2 => end.history.as_mut().unwrap().matches[1].goals[0].minute = 31,
            3 => end.players[11].birth_year -= 1,
            _ => {}
        }
        let answer = sample(&dir, &end, 1);
        assert!(answer.alias.is_none() && answer.stories.values().all(|s| s.lines.len() == 1));
        cleanup(&dir)
    }
}

#[test]
fn apology_has_its_own_author_and_an_expired_pledge_never_changes_the_name() {
    let mut old = game(1, "2024-11-01", true);
    old.lineup[11].started = true;
    old.lineup[0].started = false;
    let mut list = vec![old];
    let dir = temporary("apology");
    let mut initial = snapshot(&list, 306, 1);
    initial.year = 2024;
    sample(&dir, &initial, 1);
    list.push(game(2, "2024-12-30", true));
    let mut first = snapshot(&list, 365, 2);
    first.year = 2024;
    assert_eq!(
        sample(&dir, &first, 1).stories[&2].lines[0].handle,
        "deckchair"
    );
    list.push(game(3, "2025-12-31", true));
    let expired = sample(&dir, &snapshot(&list, 365, 3), 1);
    assert!(expired.alias.is_none());
    assert_eq!(expired.stories[&3].lines.len(), 1);
    for id in 4..=5 {
        let mut another = game(id, &iso(2026, id as u16).unwrap(), false);
        another.lineup[11].uid = 11;
        another.lineup[11].name = "선수11".into();
        another.lineup[10].uid = 12;
        another.lineup[10].name = "선수12".into();
        for g in &mut another.goals {
            g.scorer_uid = Some(11)
        }
        list.push(another);
        let mut next = snapshot(&list, id as u16, id.into());
        next.year = 2026;
        let current = sample(&dir, &next, 1);
        let lines = &current.stories[&id].lines;
        assert_eq!(lines[0].handle, "chalkboard");
        assert!(current.alias.is_none());
        if id == 5 {
            assert_eq!(lines[0].text, current.stories[&4].lines[0].text);
            assert_eq!(lines[1].handle, lines[0].handle);
            assert!(lines[1].text.contains("제가 틀렸습니다"));
        }
    }
    cleanup(&dir);
}

#[test]
fn academy_first_observation_quotes_its_recorded_text_at_fifty() {
    fn regular(id: u32, day: u16) -> Fixture {
        let mut f = game(id, &iso(2025, day).unwrap(), false);
        for g in &mut f.goals {
            g.scorer_uid = Some(5)
        }
        f.lineup[4].goals = 2;
        f.lineup[11].goals = 0;
        f
    }
    let mut opening = regular(1, 1);
    opening.lineup.pop();
    let mut games = vec![opening];
    let mut first = snapshot(&games, 1, 1);
    first.source = "Youth 20250101.fm".into();
    let p = &mut first.players[11];
    p.team_id = 7;
    p.identity.as_mut().unwrap().relation = "other_squad_candidate".into();
    let dir = temporary("academy");
    let squad: Squad = serde_json::from_value(
        json!({"players":[{"이름":"선수12","홈그로운 상태":"팀에서 훈련 받은 선수(15-21)"}],
        "source":"base","file_modified_unix_ms":1,"save_uids":[12]}),
    )
    .unwrap();
    let initial = observe(&dir, &dir, &squad, &first, 1);
    assert!(initial.stories.is_empty());
    games.push(regular(2, 2));
    let mut early = snapshot(&games, 2, 2);
    early.source = "Youth 20250102.fm".into();
    let debut = sample(&dir, &early, 1);
    let line = &debut.stories[&2].lines[0];
    assert_eq!(line.handle, "under21");
    assert!(line.photo.is_none());
    for k in 3..=51 {
        games.push(regular(k, k as u16))
    }
    let mut middle = snapshot(&games[..42], 42, 3);
    middle.source = "Youth 20250211.fm".into();
    sample(&dir, &middle, 1);
    let mut late = snapshot(&games[30..], 51, 4);
    late.source = "Youth 20250220.fm".into();
    let end = sample(&dir, &late, 1);
    assert_eq!(end.archive.unwrap().extra, 30);
    assert_eq!(end.stories[&51].lines[0].text, line.text);
    assert_eq!(end.stories[&51].evidence.len(), 50);
    assert!(end.stories[&51].text.contains("기록에 남은"));
    // Losing evidence cannot manufacture a different first match.
    games.remove(37);
    let mut gap = snapshot(&games[30..], 52, 5);
    gap.source = "Youth 20250221.fm".into();
    let missing = sample(&dir, &gap, 1);
    assert!(!missing.stories.contains_key(&51));
    cleanup(&dir);
}

#[test]
fn local_snapshot_audit() -> anyhow::Result<()> {
    // Optional local fixture for a full offline UI audit. No cache or journal writes.
    let Some(path) = std::env::var_os("FM20_AUDIT_SNAPSHOT") else {
        return Ok(());
    };
    let s: Snapshot = serde_json::from_slice(&std::fs::read(path)?)?;
    let games = matches(&s);
    let board: Value = serde_json::to_value(analyse(&games))?;
    println!(
        "TERRACES={} valid={} board={}",
        games.len(),
        games.iter().filter(|m| m.goals.is_some()).count(),
        board
    );
    Ok(())
}
