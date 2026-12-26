use super::*;

fn player(uid: u32, team: u32, relation: &str, links: &[u32]) -> Value {
    json!({"uid":uid,"name":format!("player {uid}"),"birth_year":2000,"team_id":team,
        "ca":158,"pa":162,"condition_candidate":0,"sharpness_candidate":0,
        "identity":{"full_name":format!("player {uid}"),"linked_teams":links,"relation":relation,"baseline":true}})
}

fn snapshot() -> Snapshot {
    let team = |id: u32| json!({"id":id,"name":format!("Team {id}"),"score":id,"shots":9,"passes":9,"completed":8});
    let game = |id: u32, day: u32, league: &str| {
        json!({"id":id,"date":format!("2025-07-{day:02}"),"competition":league,
        "us":1,"sides":[team(2),team(1)],"lineup":[],"goals":[],"tactics":[]})
    };
    let squad = (1..=10)
        .map(|i| player(i, 1, "first_team", &[1]))
        .collect::<Vec<_>>();
    serde_json::from_value(json!({"source":"private.fm","baseline":"private.html","club_id":1,"source_size":11,
       "year":2025,"day_code":200,"file_modified_unix_ms":1,"imported_unix_ms":1,"baseline_modified_unix_ms":1,
       "ca_differences":0,"pa_differences":0,"players":squad,"unmatched":[],
       "management":{"schema":6,"recovery_table_read":false,"injury_history_table_read":false,"complaints_available":false,
         "training":{"weeks":[{"name":"private plan","start":"2025-07-14","sessions":vec![[10,203,203];7]},
                              {"name":"future","start":"2025-07-21","sessions":vec![[11,11,11];7]}]}},
       "history":{"team_id":1,"schema":9,"matches":[game(4,22,"리그"),game(3,12,"친선"),game(2,7,"테스트모니얼"),game(1,4,"이전 대회")],"skipped":0}
    })).unwrap()
}

#[test]
fn archive_is_idempotent_chronological_and_scoped() -> Result<()> {
    let save = snapshot();
    let today = "2025-07-19";
    let start = season_start(&save, today);
    assert_eq!(start, "2025-07-07");
    let items = events(&save, 1, today, &start);
    assert_eq!(items.len(), 3);
    assert!(!items[0].game.as_ref().unwrap().home);
    assert_eq!(items[2].sessions, ["압박 수비"]);
    assert_eq!(items[2].recovery, 7);
    let mut db = Connection::open_in_memory()?;
    let first = archive(&mut db, "one", today, items.clone(), false)?;
    let next = archive(&mut db, "one", today, items, false)?;
    assert_eq!(serde_json::to_value(&first)?, serde_json::to_value(&next)?);
    assert_eq!(
        archive(&mut db, "one", "2025-07-08", vec![], false)?.len(),
        1
    );
    assert!(archive(&mut db, "two", today, vec![], false)?.is_empty());
    assert!(first[0].local.posts.iter().all(|p| p.recall.is_none()));
    assert_ne!(
        next[1].local.posts[0].author,
        first[0].local.posts[0].author
    );
    for p in &next[1].local.posts {
        if let Some(memory) = &p.recall {
            assert!(
                first[0]
                    .local
                    .posts
                    .iter()
                    .any(|x| x.author == p.author && memory.text == x.text)
            );
        }
    }
    let original = &first[0].local.posts[1];
    let memories = history(
        &first[..1],
        &next[1].event,
        accounts::find(&original.author).unwrap(),
    );
    assert_eq!(memories[0].1.text, first[0].local.posts[5].text);
    assert_eq!(first[0].local.posts[4].parent, Some(1));
    assert_eq!(first[0].local.posts[5].parent, Some(4));
    assert_eq!(
        first[0].local.posts[5].author,
        first[0].local.posts[1].author
    );
    Ok(())
}

#[test]
fn webview_is_read_only_and_quotes_are_author_bound() -> Result<()> {
    assert!(
        serde_json::from_value::<Request>(
            json!({"social":"generate","id":12,"event":"x","revision":1})
        )
        .is_err()
    );
    let job = json!({"social":"feed","id":12,"revision":1});
    assert_eq!(serde_json::from_value::<Request>(job.clone())?.id(), 12);
    for field in ["path", "api_key", "endpoint", "prompt"] {
        let mut invalid = job.clone();
        invalid[field] = json!("x");
        assert!(serde_json::from_value::<Request>(invalid).is_err());
    }
    let save = snapshot();
    let mut list = events(&save, 1, "2025-07-19", "2025-07-07");
    let thread = local(list.pop().unwrap());
    let past: Vec<_> = FANS
        .iter()
        .map(|f| {
            vec![Memory {
                date: "2025-07-01".into(),
                subject: "훈련".into(),
                text: f.handle.into(),
            }]
        })
        .collect();
    let plan = ai::turns(&thread.event.key);
    let payload = ai::payload(&thread, &plan, &past);
    let input: Value = serde_json::from_str(payload["input"].as_str().unwrap())?;
    assert_eq!(input["fans"].as_object().unwrap().len(), 14);
    assert_eq!(input["turns"][2]["to"], "p01");
    let schema = &payload["text"]["format"]["schema"];
    let fields: Vec<_> = schema["properties"].as_object().unwrap().keys().collect();
    assert_eq!(json!(fields), schema["required"]);
    assert_eq!(input["turns"][3]["to"], "club");
    assert_eq!(payload["store"], false);
    assert!(payload["text"]["format"]["strict"].as_bool().unwrap());
    for field in [
        "private",
        "uid",
        "portrait",
        "OPENAI_API_KEY",
        "file_modified",
        "player 1",
    ] {
        assert!(!payload.to_string().contains(field));
    }
    let mut output = json!({"follow_up":"새로운 소식입니다."});
    for i in 0..plan.len() {
        output[format!("p{i:02}")] = json!({"text":format!("응원해요! {i}"),"recall":1});
    }
    let response = |o: &Value| {
        json!({"status":"completed","usage":{"input_tokens":4,"output_tokens":9},
        "output":[{"type":"message","content":[{"type":"output_text","text":o.to_string()}]}]})
    };
    let batch = ai::parse(&response(&output), &plan, &past)?;
    assert_eq!(batch.usage, Some([4, 9]));
    assert_eq!(batch.posts.iter().filter(|p| p.reply).count(), 5);
    assert_eq!(batch.posts.iter().filter(|p| p.parent.is_some()).count(), 8);
    for (i, p) in batch.posts.iter().enumerate() {
        if let Some(parent) = p.parent {
            assert!(parent < i);
            assert_ne!(p.author, batch.posts[parent].author);
            if let Some(root) = batch.posts[parent].parent {
                assert_eq!(p.author, batch.posts[root].author);
            }
        }
    }
    for p in batch.posts {
        assert_eq!(p.author, p.recall.unwrap().text);
    }
    output["p00"]["text"] = json!("");
    output["p01"]["text"] = json!("<script>alert()</script>");
    output["p02"]["text"] = json!("사라진 글에 답한 문장");
    output["p03"]["text"] = json!("이제 경기장에서 봐요");
    let mut partial = ai::parse(&response(&output), &plan, &past)?;
    ai::filter(&mut partial, &thread, &[]);
    assert_eq!(partial.posts.len(), 1);
    assert!(
        partial
            .posts
            .iter()
            .all(|p| p.text == "이제 경기장에서 봐요" && p.parent.is_none())
    );
    assert_eq!(partial.usage, Some([4, 9]));
    assert!(ai::parse(&json!({"status":"incomplete"}), &plan, &past).is_err());
    Ok(())
}

#[test]
fn auto_generation_only_claims_new_stories_once_and_preserves_prior_context() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    let save = snapshot();
    let start = "2025-07-07";
    let today = "2025-07-19";
    let items = events(&save, 1, today, start);
    // Existing history from before automatic generation, including posts without parents.
    archive(&mut db, "one", "2025-07-08", items[..1].to_vec(), false)?;
    let threads = archive(&mut db, "one", today, items.clone(), true)?;
    let mut feed = Timeline {
        db,
        scope: "one".into(),
        start: start.into(),
        threads,
    };
    assert_eq!(feed.jobs()?.as_object().unwrap().len(), 2);
    let mut notices = 0;
    feed.generate_pending(
        |_, prior| {
            if prior.len() == 1 {
                return Ok(Batch {
                    caption: "첫 경기".into(),
                    posts: vec![],
                    usage: Some([3, 5]),
                });
            }
            assert_eq!(prior[1].extra.as_ref().unwrap().caption, "첫 경기");
            anyhow::bail!("응답 지연")
        },
        || {
            notices += 1;
            true
        },
    )?;
    assert_eq!(notices, 2);
    feed.threads = archive(&mut feed.db, "one", today, items.clone(), true)?;
    assert!(feed.threads[0].extra.is_none());
    assert_eq!(feed.threads[1].extra.as_ref().unwrap().usage, Some([3, 5]));
    assert_eq!(feed.jobs()?[&items[2].key], "응답 지연");
    feed.generate_pending(|_, _| panic!("duplicate request"), || true)?;
    // A new save name starts locally, with no paid historical backfill.
    feed.scope = "two".into();
    feed.threads = archive(&mut feed.db, "two", today, items, true)?;
    assert_eq!(feed.jobs()?, json!({}));
    let future = events(&save, 1, "2025-07-22", start);
    feed.threads = archive(&mut feed.db, "two", "2025-07-22", future, true)?;
    assert_eq!(feed.jobs()?.as_object().unwrap().len(), 2);
    feed.generate_pending(
        |_, _| {
            Ok(Batch {
                caption: "새 소식".into(),
                posts: vec![],
                usage: None,
            })
        },
        || false,
    )?;
    assert_eq!(feed.jobs()?.as_object().unwrap().len(), 1);
    feed.db.execute(
        "UPDATE social_jobs SET state='running' WHERE scope='two'",
        [],
    )?;
    feed.generate_pending(|_, _| panic!("already in flight"), || true)?;
    Ok(())
}

#[test]
fn automatic_feed_works_without_a_webview_and_does_not_lock_during_generation() -> Result<()> {
    let base = std::env::temp_dir().join(format!(
        "fm20-social-{}-{}",
        std::process::id(),
        crate::now()
    ));
    std::fs::create_dir(&base)?;
    let mut save = snapshot();
    let initial = timeline(&base, &save, true)?;
    assert_eq!(initial.jobs()?, json!({}));
    drop(initial);
    save.day_code += 3;
    save.imported_unix_ms += 1;
    let mut work = timeline(&base, &save, true)?;
    assert_eq!(work.jobs()?.as_object().unwrap().len(), 2);
    let mut updated = 0;
    work.generate_pending(
        |t, _| {
            // Simulate a refresh on a different connection during the API call.
            let mut concurrent = timeline(&base, &save, true)?;
            let found = concurrent
                .threads
                .iter()
                .find(|s| s.event.key == t.event.key)
                .unwrap();
            assert!(found.extra.is_none());
            assert_eq!(
                concurrent.db.execute(
                    "UPDATE social_jobs SET state='running' WHERE event=? AND state='pending'",
                    [&t.event.key]
                )?,
                0
            );
            let busy = concurrent
                .db
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            busy.commit()?;
            Ok(Batch {
                caption: "새 소식입니다".into(),
                posts: vec![],
                usage: Some([100, 50]),
            })
        },
        || {
            updated += 1;
            true
        },
    )?;
    assert_eq!(updated, 2);
    drop(work);
    let mut reopened = timeline(&base, &save, true)?;
    assert_eq!(reopened.jobs()?, json!({}));
    reopened.generate_pending(|_, _| panic!("duplicate"), || true)?;
    assert_eq!(
        reopened
            .threads
            .iter()
            .filter(|t| t.extra.is_some())
            .count(),
        2
    );
    drop(reopened);
    std::fs::remove_file(base.join("social.sqlite3"))?;
    std::fs::remove_dir(base)?;
    Ok(())
}

#[test]
fn newsroom_profiles_lineups_rumours_and_pressure_are_grounded() -> Result<()> {
    let profiles = accounts::profiles();
    let n = |role: &str| profiles.iter().filter(|p| p["role"] == role).count();
    assert_eq!((n("fan") + n("rival"), n("rival"), n("press")), (160, 8, 4));
    assert_eq!(
        FANS.iter()
            .map(|f| f.handle)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        184
    );
    assert_eq!(
        FANS.iter()
            .map(|f| f.voice)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        184
    );
    assert_eq!(news::mood(&['L', 'D', 'L', 'W', 'L']), news::Mood::Out);
    assert_eq!(news::mood(&['W', 'L', 'L']), news::Mood::Divided);
    assert_eq!(news::mood(&['W', 'W', 'W']), news::Mood::Backed);
    let mut s = snapshot();
    for i in 11..=12 {
        s.players
            .push(serde_json::from_value(player(i, 1, "first_team", &[1]))?)
    }
    s.management
        .as_mut()
        .unwrap()
        .training
        .as_mut()
        .unwrap()
        .weeks[1]
        .sessions[1][1] = 14;
    let games = &mut s.history.as_mut().unwrap().matches;
    let fixture = &mut games[0];
    fixture.date = "2025-07-17".to_owned();
    for (i, g) in games.iter_mut().enumerate() {
        g.competition = "리그".to_string();
        for id in 1..=12 {
            let uid = if i == 1 && id >= 11 { 23 - id } else { id };
            g.lineup.push(serde_json::from_value(
                json!({"uid":uid,"name":format!("player {uid}"),
                "started":id<=11,"played":true,"starting_slot":format!("P{id}"),
                "goals":0,"assists":0,"shots":1,"on_target":0,"passes":1,"completed":1}),
            )?);
        }
    }
    let mut list = vec![];
    news::append(&s, 1, "2025-07-19", "2025-07-01", &mut list);
    assert_eq!(list.len(), 3);
    let xi = list
        .iter()
        .find(|e| matches!(e.story, Some(news::Story::Lineup { .. })))
        .unwrap();
    assert_eq!(
        xi.players
            .iter()
            .map(|p| p.uid)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        11
    );
    let story = serde_json::to_value(&xi.story)?;
    assert_eq!(story["kickoff"], "2025-07-22");
    assert_eq!(story["alternative"]["uid"], 12);
    for e in &list {
        let t = local(e.clone());
        let body = ai::payload(&t, &ai::turns(&e.key), &vec![vec![]; FANS.len()]).to_string();
        assert!(!body.contains("private") && !body.contains("uid") && !body.contains("birth_year"));
        assert_eq!(t.local.posts[2].parent, Some(1));
    }
    let mut db = Connection::open_in_memory()?;
    archive(&mut db, "news", "2025-07-19", list, true)?;
    s.day_code += 1;
    let mut later = vec![];
    news::append(&s, 1, "2025-07-20", "2025-07-01", &mut later);
    assert_eq!(
        archive(&mut db, "news", "2025-07-20", later, true)?.len(),
        3
    );
    Ok(())
}

#[test]
fn dated_saves_keep_both_paid_results_and_budget_without_replaying_them() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    let item = events(&snapshot(), 1, "2025-07-19", "2025-07-07")[0].clone();
    let mut t = local(item.clone());
    db.execute_batch(
        "CREATE TABLE threads(scope TEXT,event TEXT,date TEXT,body TEXT,PRIMARY KEY(scope,event))",
    )?;
    for n in 1..=2 {
        t.extra = Some(Batch {
            caption: format!("보도 {n}"),
            posts: vec![],
            usage: Some([1000, 500]),
        });
        db.execute(
            "INSERT INTO threads VALUES(?,?,?,?)",
            params![
                format!("1/Chelsea 2025070{n}.fm"),
                item.key,
                item.date,
                serde_json::to_string(&t)?
            ],
        )?;
    }
    let scope = series::scope(1, "Chelsea 20250703.fm");
    assert_eq!(scope, series::scope(1, "Chelsea 20250807.fm"));
    assert_ne!(scope, series::scope(2, "Chelsea 20250807.fm"));
    assert_ne!(scope, series::scope(1, "Chelsea 20250230.fm"));
    for _ in 0..2 {
        let seen = archive(&mut db, &scope, "2025-07-19", vec![item.clone()], true)?;
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].extra.as_ref().unwrap().caption, "보도 2");
        assert_eq!(seen[0].earlier.len(), 1);
        assert_eq!(budget::summary(&db, "2025-07-01")?["used"], 1.35);
        assert_eq!(
            db.query_row("SELECT count(*) FROM social_jobs", [], |r| r
                .get::<_, i64>(0))?,
            0
        );
    }
    Ok(())
}

#[test]
fn dated_archive_keeps_paid_memory_across_files_and_isolates_a_replayed_fixture() -> Result<()> {
    let dir = std::env::temp_dir().join(format!(
        "fm20-social-dated-{}-{}",
        std::process::id(),
        crate::now()
    ));
    std::fs::create_dir(&dir)?;
    let squad = serde_json::from_value(json!({"source":"base","players":[]}))?;
    let mut s = snapshot();
    for p in &mut s.players {
        p.birth_day = Some(1);
    }
    s.source = "Chelsea 20250719.fm".into();
    crate::terraces::observe(&dir, &dir, &squad, &s, 1);
    let mut a = timeline(&dir, &s, false)?;
    let original = a.scope.clone();
    assert_eq!(original, "1/dated/Chelsea");
    let tx = a.db.transaction()?;
    let reservation = budget::reserve(&tx, "2025-07-19")?.unwrap();
    tx.commit()?;
    let paid = Batch {
        caption: "검증한 원문".into(),
        posts: vec![Post {
            quote: None,
            author: FANS[0].handle.into(),
            text: "이때부터 응원했어요".into(),
            reply: false,
            parent: None,
            recall: None,
        }],
        usage: Some([71, 32]),
    };
    let last = a.threads.len() - 1;
    a.publish(last, paid, reservation)?;
    let spend = budget::summary(&a.db, &a.start)?;
    drop(a);
    s.source = "Chelsea_20250722.fm".into();
    s.day_code += 3;
    s.file_modified_unix_ms = 2;
    s.compared_save_unix_ms = Some(1);
    crate::terraces::observe(&dir, &dir, &squad, &s, 1);
    let b = timeline(&dir, &s, false)?;
    assert_eq!(original, b.scope);
    assert_eq!(
        b.threads[last].extra.as_ref().unwrap().caption,
        "검증한 원문"
    );
    // The next training story recalls training. A match prefers the two
    // prior meetings with that opponent, independently of the filename.
    let next = &b.threads[last + 1].event;
    assert_eq!(next.key, "2025-07-21-t");
    let remembered = history(&b.threads[..=last], next, &FANS[0]);
    assert!(
        remembered
            .iter()
            .any(|(_, p)| p.text == "이때부터 응원했어요")
    );
    drop(b);
    s.source = "Chelsea-20250723.fm".into();
    s.file_modified_unix_ms = 3;
    s.compared_save_unix_ms = Some(2);
    s.history.as_mut().unwrap().matches[0].sides[0].score += 1;
    crate::terraces::observe(&dir, &dir, &squad, &s, 1);
    let c = timeline(&dir, &s, true)?;
    assert_ne!(original, c.scope);
    assert!(c.threads.iter().all(|t| t.extra.is_none()));
    assert_eq!(c.jobs()?, json!({}));
    assert_eq!(budget::summary(&c.db, &c.start)?, spend);
    assert_eq!(
        c.db.query_row(
            "SELECT count(*) FROM threads WHERE scope=? AND json_type(body,'$.extra')='object'",
            [original],
            |r| r.get::<_, i64>(0)
        )?,
        1
    );
    drop(c);
    std::fs::remove_file(dir.join("social.sqlite3"))?;
    std::fs::remove_file(dir.join("terraces.sqlite3"))?;
    std::fs::remove_dir(dir)?;
    Ok(())
}

#[test]
fn spending_cap_stops_before_network_and_resets_in_july() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    let items = events(&snapshot(), 1, "2025-07-19", "2025-07-07");
    let threads = archive(&mut db, "test", "2025-07-07", vec![items[0].clone()], true)?;
    db.execute(
        "INSERT INTO social_spend(season,amount,settled) VALUES (2025,4999000000,1)",
        [],
    )?;
    let mut f = Timeline {
        db,
        scope: "test".into(),
        start: "2025-07-01".into(),
        threads,
    };
    f.generate_pending(|_, _| panic!("over budget"), || true)?;
    assert_eq!(f.jobs()?[&items[0].key], budget::PAUSED);
    let tx = f.db.transaction()?;
    assert!(budget::reserve(&tx, "2026-06-30")?.is_none());
    let hold = budget::reserve(&tx, "2026-07-01")?.unwrap();
    assert_eq!(budget::summary(&tx, "2026-07-01")?["held"], 1);
    budget::settle(&tx, hold, Some([1000, 500]))?;
    assert_eq!(budget::summary(&tx, "2026-07-01")?["used"], 0.675);
    tx.commit()?;
    Ok(())
}

#[test]
fn roster_changes_exclude_loans_promotions_and_ambiguous_removals() {
    let mut before = snapshot();
    before.players[0] =
        serde_json::from_value(player(1, 2, "loan_out_candidate", &[1, 2])).unwrap();
    before.players[1] =
        serde_json::from_value(player(2, 3, "other_squad_candidate", &[1])).unwrap();
    let mut now = snapshot();
    now.players[2] = serde_json::from_value(player(3, 4, "loan_out_candidate", &[1, 4])).unwrap();
    now.players.pop();
    now.players.pop();
    now.departures.push(10);
    now.players
        .push(serde_json::from_value(player(11, 1, "first_team", &[1])).unwrap());
    let changes = moves::changes(&before, &now, 1, "2025-07-19");
    assert_eq!(
        changes.iter().map(|n| n.kind.label()).collect::<Vec<_>>(),
        ["WELCOME BACK", "WELCOME", "THANK YOU"]
    );
    now.source = "other.fm".into();
    assert!(moves::changes(&before, &now, 1, "2025-07-19").is_empty());
}

#[test]
fn dotenv_is_read_locally_without_logging_or_environment_changes() -> Result<()> {
    let base =
        std::env::temp_dir().join(format!("fm20-env-{}-{}", std::process::id(), crate::now()));
    std::fs::create_dir(&base)?;
    let path = base.join(".env");
    let old = std::env::var_os("OPENAI_API_KEY");
    assert!(ai::read_key(&base).is_none());
    std::fs::write(&path, "OPENAI_API_KEY=\"test-token\"\n")?;
    assert_eq!(ai::read_key(&base).as_deref(), Some("test-token"));
    std::fs::write(&path, "OPENAI_API_KEY=\"test token\"\n")?;
    assert!(ai::read_key(&base).is_none());
    assert_eq!(old, std::env::var_os("OPENAI_API_KEY"));
    std::fs::remove_file(&path)?;
    std::fs::remove_dir(base)?;
    Ok(())
}

fn lineup_case() -> (Event, Fixture) {
    let mut f = snapshot().history.unwrap().matches.remove(0);
    f.date = "2025-07-22".into();
    f.sides[1].club_uid = Some(630);
    f.sides[1].name = "첼시".into();
    let players = (1..=12)
        .map(|uid| Player {
            uid,
            name: format!("선수{uid}"),
            goals: 0,
            assists: 0,
        })
        .collect::<Vec<_>>();
    let slots = (1..=11).map(|i| format!("S{i}")).collect::<Vec<_>>();
    for p in &players {
        let mut v = json!({"uid":p.uid,"name":p.name,"started":p.uid<=11,"played":true,"goals":0,"assists":0,
            "shots":0,"on_target":0,"passes":0,"completed":0});
        if p.uid <= 11 {
            v["starting_slot"] = json!(format!("S{}", p.uid))
        }
        f.lineup.push(serde_json::from_value(v).unwrap())
    }
    (
        Event {
            story: Some(news::Story::Lineup {
                kickoff: f.date.clone(),
                slots,
                contest: 0,
                alternative: Some(players[11].clone()),
            }),
            key: "2025-07-22-v-2025-07-22".into(),
            date: f.date.clone(),
            club: "첼시".into(),
            logo: Some(630),
            game: None,
            transfer: None,
            players: players[..11].to_vec(),
            sessions: vec![],
            recovery: 0,
        },
        f,
    )
}

#[test]
fn polls_require_earlier_publication_and_use_unambiguous_full_lineup() -> Result<()> {
    let (e, mut f) = lineup_case();
    let day = &e.date;
    let mut db = Connection::open_in_memory()?;
    let open = edition::Context {
        version: 5,
        blues: true,
        games: vec![],
        ..Default::default()
    };
    let a = publish_events(&mut db, "a", day, vec![e.clone()], false, &open)?;
    let orig = &a[0].local.posts;
    assert_eq!(orig.len(), 2);
    let raw: String = db.query_row("SELECT body FROM social_polls", [], |r| r.get(0))?;
    let p: polls::Ballot = serde_json::from_str(&raw)?;
    assert!(p.votes.len() <= 152 && p.votes.len() > 2);
    assert!(
        p.votes
            .keys()
            .all(|h| accounts::find(h).unwrap().role == "fan")
    );
    for x in orig {
        assert!(x.text.contains(&p.labels[p.votes[&x.author]]))
    }
    let r = p.score(&f).unwrap();
    assert_eq!((r.xi, r.slots, r.pick), (11, Some(11), Some(0)));
    f.lineup[0].starting_slot = Some("S2".into());
    f.lineup[1].starting_slot = Some("S1".into());
    let r = p.score(&f).unwrap();
    assert_eq!((r.xi, r.slots, r.pick), (11, Some(9), Some(2)));
    f.lineup[1].starting_slot = Some("NEW".into());
    assert_eq!(p.score(&f).unwrap().pick, None);
    f.lineup[1].starting_slot = None;
    assert_eq!(p.score(&f).unwrap().slots, None);
    f.lineup[0].started = false;
    assert!(p.score(&f).is_none());
    f.lineup[11].started = true;
    f.lineup[11].starting_slot = Some("S1".into());
    f.lineup[1].starting_slot = Some("S2".into());
    assert_eq!(p.score(&f).unwrap().pick, Some(1));
    let g = Event::fixture(&f);
    let later = edition::Context {
        version: 6,
        blues: true,
        games: vec![&f],
        ..Default::default()
    };
    let b = publish_events(&mut db, "a", day, vec![e.clone(), g.clone()], false, &later)?;
    let result = b.iter().find(|t| t.event.game.is_some()).unwrap();
    let quote = result.local.posts[0].quote.as_ref().unwrap();
    assert!(
        orig.iter()
            .any(|o| o.author == quote.author && o.text == quote.text)
    );
    let report = polls::report(&db, "a", day)?;
    assert_eq!(report["polls"][&g.key]["result"]["xi"], 10);
    assert_eq!(report["records"]["2025"], json!([1, 10, 1, 10]));
    assert_eq!(polls::report(&db, "b", day)?["polls"], json!({}));
    for _ in 0..3 {
        publish_events(&mut db, "a", day, vec![e.clone(), g.clone()], false, &later)?;
    }
    assert_eq!(polls::report(&db, "a", day)?, report);
    assert_eq!(
        db.query_row("SELECT count(*) FROM social_polls", [], |r| r
            .get::<_, i64>(0))?,
        1
    );
    publish_events(&mut db, "unknown", day, vec![e.clone()], false, &open)?;
    let dual = edition::Context {
        version: 7,
        blues: true,
        games: vec![&f, &f],
        ..Default::default()
    };
    publish_events(&mut db, "unknown", day, vec![g.clone()], false, &dual)?;
    assert!(polls::report(&db, "unknown", day)?["polls"][&g.key].is_null());
    Ok(())
}

#[test]
fn preferences_are_scoped_do_not_bill_and_leave_old_posts_intact() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    let (e, f) = lineup_case();
    let ctx = edition::Context {
        version: 7,
        blues: true,
        games: vec![&f],
        ..Default::default()
    };
    let g = Event::fixture(&f);
    let before = publish_events(&mut db, "old", &g.date, vec![g.clone()], false, &ctx)?;
    let before = serde_json::to_value(before)?;
    assert!(
        before[0]["local"]["posts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["author"].as_str().unwrap().starts_with("blue_"))
    );
    let mut cfg = settings::Settings::default();
    assert_eq!(
        cfg.profiles(true)
            .iter()
            .filter(|a| a["role"] == "legend")
            .count(),
        20
    );
    assert_eq!(cfg.profiles(false).len(), 164);
    cfg.active = 0;
    cfg.legends = 0;
    cfg.accounts.insert(
        "pressbox".into(),
        settings::Profile {
            off: true,
            ..Default::default()
        },
    );
    db.execute_batch("CREATE TABLE social_settings(scope TEXT PRIMARY KEY,body TEXT NOT NULL)")?;
    db.execute(
        "INSERT INTO social_settings VALUES('old',?)",
        [serde_json::to_string(&cfg)?],
    )?;
    let after = publish_events(&mut db, "old", &g.date, vec![g.clone()], true, &ctx)?;
    assert_eq!(before, serde_json::to_value(after)?);
    assert_eq!(settings::load(&db, "other")?.active, 160);
    let mut next = g.clone();
    next.key.push_str("-new");
    let b = publish_events(&mut db, "old", &g.date, vec![next], true, &ctx)?;
    assert!(b.last().unwrap().local.posts.is_empty());
    assert_eq!(
        db.query_row("SELECT count(*) FROM social_jobs", [], |r| r
            .get::<_, i64>(0))?,
        0
    );
    assert_eq!(budget::summary(&db, &e.date)?["used"], 0.);
    cfg.active = 1;
    cfg.legends = 2;
    cfg.accounts.insert("unknown".into(), Default::default());
    db.execute(
        "UPDATE social_settings SET body=?",
        [serde_json::to_string(&cfg)?],
    )?;
    assert!(settings::load(&db, "old").is_err());
    Ok(())
}

#[test]
fn optional_second_request_is_bounded_and_quotes_a_saved_line() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    let (_, f) = lineup_case();
    let ctx = edition::Context {
        version: 1,
        blues: true,
        games: vec![&f],
        ..Default::default()
    };
    db.execute_batch(
        "CREATE TABLE social_settings(scope TEXT PRIMARY KEY,body TEXT NOT NULL);
        INSERT INTO social_settings VALUES('scope','{\"second\":true}')",
    )?;
    let g = Event::fixture(&f);
    let threads = publish_events(&mut db, "scope", &g.date, vec![g.clone()], true, &ctx)?;
    let mut feed = Timeline {
        db,
        scope: "scope".into(),
        threads,
        start: "2025-07-01".into(),
    };
    feed.generate_pending(
        |t, _| {
            Ok(Batch {
                caption: "확인한 발표".into(),
                usage: Some([200, 30]),
                posts: vec![Post {
                    author: t.edition.as_ref().unwrap().cast[0].clone(),
                    reply: false,
                    parent: None,
                    quote: None,
                    recall: None,
                    text: "경기에서 인상 깊었던 장면".into(),
                }],
            })
        },
        || true,
    )?;
    feed.follow_up(
        |_, _, q| {
            assert_eq!(q.text, "경기에서 인상 깊었던 장면");
            Ok(Batch {
                caption: String::new(),
                usage: Some([80, 30]),
                posts: vec![Post {
                    author: "blue_cech".into(),
                    reply: false,
                    parent: None,
                    recall: None,
                    quote: Some(q),
                    text: "다시 보니 그렇네요.".into(),
                }],
            })
        },
        || true,
        || true,
    )?;
    feed.follow_up(|_, _, _| panic!("repeat"), || true, || true)?;
    assert_eq!(
        feed.db.query_row(
            "SELECT count(*) FROM social_spend WHERE settled=1",
            [],
            |r| r.get::<_, i64>(0)
        )?,
        2
    );
    assert!(
        feed.threads[0].follow.as_ref().unwrap().posts[0]
            .quote
            .is_some()
    );
    Ok(())
}

#[test]
fn read_only_snapshot_replay_when_provided() -> Result<()> {
    let Some(dir) = std::env::var_os("FM20_SNS_AUDIT") else {
        return Ok(());
    };
    let dir = std::path::PathBuf::from(dir);
    let mut db = Connection::open_in_memory()?;
    for (version, path) in [(1, "previous_save_squad.json"), (2, "save_squad.json")] {
        let s: Snapshot = serde_json::from_slice(&std::fs::read(dir.join(path))?)?;
        let today = iso(s.year, s.day_code).unwrap();
        let start = season_start(&s, &today);
        let club = s.club_id.unwrap();
        let ctx = edition::Context::new(&s, club, &today, version);
        let mut list = events(&s, club, &today, &start);
        news::append(&s, club, &today, &start, &mut list);
        let threads = publish_events(&mut db, "test", &today, list, false, &ctx)?;
        let r = polls::report(&db, "test", &today)?;
        let n = threads
            .iter()
            .flat_map(|t| &t.local.posts)
            .filter(|p| p.quote.is_some())
            .count();
        println!(
            "SNS-AUDIT {today} threads={} quote_count={n} records={}",
            threads.len(),
            r["records"]
        );
        if today == "2117-10-18"
            && threads
                .iter()
                .any(|t| t.event.key == "2117-09-20-v-2117-09-21")
        {
            assert_eq!(r["records"]["2117"], json!([1, 1, 1, 0]));
            assert!(n > 0);
        }
    }
    Ok(())
}

#[test]
fn returning_digest_keeps_fixtures_and_never_opens_old_polls() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    db.execute_batch(
        r#"CREATE TABLE social_settings(scope TEXT PRIMARY KEY,body TEXT NOT NULL);
        INSERT INTO social_settings VALUES('test','{"catchup":2,"catchup_ai":false}')"#,
    )?;
    let (_, f) = lineup_case();
    let games = (0..6)
        .map(|n| {
            let mut e = Event::fixture(&f);
            e.date = format!("2025-07-{}", 20 + n);
            e.key = format!("{}-m-{n}", e.date);
            e
        })
        .collect::<Vec<_>>();
    let ctx = edition::Context {
        version: 1,
        blues: true,
        ..Default::default()
    };
    publish_events(
        &mut db,
        "test",
        &games[0].date,
        vec![games[0].clone()],
        false,
        &ctx,
    )?;
    let ctx = edition::Context { version: 2, ..ctx };
    for _ in 0..3 {
        let threads = publish_events(&mut db, "test", "2025-07-25", games.clone(), true, &ctx)?;
        assert_eq!(threads.len(), 6);
        let visible = threads
            .iter()
            .filter_map(|t| t.edition.as_ref())
            .filter(|d| !d.muted)
            .collect::<Vec<_>>();
        assert_eq!(visible.len(), 2);
        assert!(visible[1].digest && visible[1].headline.contains("지난 5경기"));
        for table in ["social_jobs", "social_polls"] {
            assert_eq!(
                db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                    .get::<_, i64>(0))?,
                0
            );
        }
    }
    Ok(())
}

#[test]
fn one_speaker_cannot_answer_themselves() -> Result<()> {
    let mut db = Connection::open_in_memory()?;
    db.execute_batch(r#"CREATE TABLE social_settings(scope TEXT PRIMARY KEY,body TEXT NOT NULL);
        INSERT INTO social_settings VALUES('test','{"people":1,"rivals":0,"legends":0,"accounts":{"pressbox":{"off":true}}}')"#)?;
    let (e, f) = lineup_case();
    let posts = archive(
        &mut db,
        "test",
        &e.date,
        vec![e.clone(), Event::fixture(&f)],
        false,
    )?;
    assert_eq!(posts.len(), 2);
    for t in posts {
        assert_eq!(t.local.posts.len(), 1);
        assert!(t.local.posts[0].parent.is_none());
    }
    Ok(())
}

#[test]
fn copied_career_preserves_publications_and_paid_usage() -> Result<()> {
    let Some(source) = std::env::var_os("FM20_SNS_AUDIT") else {
        return Ok(());
    };
    let source = std::path::PathBuf::from(source);
    let s: Snapshot = serde_json::from_slice(&std::fs::read(source.join("save_squad.json"))?)?;
    let dir = std::env::temp_dir().join(format!(
        "fm-social-copy-{}-{}",
        std::process::id(),
        crate::now()
    ));
    std::fs::create_dir(&dir)?;
    for file in ["social.sqlite3", "terraces.sqlite3"] {
        for suffix in ["-wal", "-journal"] {
            ensure!(
                !source.join(format!("{file}{suffix}")).exists(),
                "live database"
            );
        }
        std::fs::copy(source.join(file), dir.join(file))?;
    }
    let state = |db: &Connection| -> Result<Vec<String>> {
        let mut stmt=db.prepare("SELECT json_array(scope,event,date,body) FROM threads UNION ALL SELECT json_array(rowid,season,amount,settled) FROM social_spend UNION ALL SELECT json_array(scope,event,state,error) FROM social_jobs ORDER BY 1")?;
        Ok(stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?)
    };
    let old = Connection::open(dir.join("social.sqlite3"))?;
    let before = state(&old)?;
    let count: i64 = old.query_row("SELECT count(*) FROM threads", [], |r| r.get(0))?;
    let paid: i64 = old.query_row("SELECT count(*) FROM social_spend", [], |r| r.get(0))?;
    drop(old);
    println!("SNS-COPY {count} threads, {paid} cost records");
    for _ in 0..3 {
        let feed = timeline(&dir, &s, true)?;
        let readonly = reader(&dir, &s, None)?;
        ensure!(readonly.db.is_readonly("main")?, "dashboard writable");
        let model = view(&dir, &s, readonly, false)?;
        assert_eq!(model["budget"]["limit"], 5000);
        let today = iso(s.year, s.day_code).unwrap();
        activity::report(
            &feed.db,
            &feed.scope,
            &today,
            &feed.threads,
            &settings::Settings::default(),
        )?;
        ensure!(
            state(&feed.db)? == before,
            "existing publications, usage or queues changed"
        );
    }
    let (_, version) = crate::terraces::archive_version(&dir, &s)?.context("unverified career")?;
    let mut prefs = settings::Settings::default();
    prefs.accounts.insert(
        "endstand".into(),
        settings::Profile {
            name: "테스트".into(),
            ..Default::default()
        },
    );
    assert!(settings::write(&dir, &s, version + 1, &prefs).is_err());
    settings::write(&dir, &s, version, &prefs)?;
    assert!(
        world_roster(&dir, &s)
            .unwrap()
            .iter()
            .any(|a| a["name"] == "테스트")
    );
    ensure!(
        state(&timeline(&dir, &s, true)?.db)? == before,
        "preference write changed the archive"
    );
    std::fs::remove_dir_all(dir)?;
    Ok(())
}
#[test]
fn minority_spotlight_requires_a_published_exact_pick_and_closes_once() -> Result<()> {
    let (preview, mut f) = lineup_case();
    let mut db = Connection::open_in_memory()?;
    let mut ctx = edition::Context {
        version: 1,
        ..Default::default()
    };
    let threads = publish_events(&mut db, "x", &f.date, vec![preview.clone()], false, &ctx)?;
    let raw: String = db.query_row("SELECT body FROM social_polls", [], |r| r.get(0))?;
    let mut ballot: polls::Ballot = serde_json::from_str(&raw)?;
    let post = threads[0]
        .local
        .posts
        .iter()
        .find(|p| ballot.votes[&p.author] < 2)
        .unwrap();
    let answer = ballot.votes[&post.author];
    if answer == 1 {
        f.lineup[0].started = false;
        f.lineup[11].started = true;
        f.lineup[11].starting_slot = Some("S1".into());
    }
    // Synthetic turnout, including just one correct public pick.
    for (h, v) in &mut ballot.votes {
        *v = if h == &post.author {
            answer
        } else {
            1 - answer
        };
    }
    db.execute(
        "UPDATE social_polls SET body=?",
        [serde_json::to_string(&ballot)?],
    )?;
    ctx.version = 2;
    ctx.games.push(&f);
    let result = publish_events(&mut db, "x", &f.date, vec![Event::fixture(&f)], false, &ctx)?;
    let t = result.iter().find(|t| t.event.game.is_some()).unwrap();
    let card = t.edition.as_ref().unwrap().community.as_ref().unwrap();
    let hit = card.minority.unwrap();
    assert_eq!(t.local.posts[hit].quote.as_ref().unwrap().text, post.text);
    assert_eq!(card.meme.as_deref(), Some("poll"));
    let q = t.local.posts[hit].quote.as_ref().unwrap();
    let mut resolved = ballot;
    resolved.result = resolved.score(&f);
    resolved.votes = resolved.votes.into_iter().take(9).collect();
    assert!(community::minority(&resolved, &t.local.posts).is_none());
    for _ in 0..2 {
        supporters_log::close_seasons(&db, "x", "2026-07-01")?
    }
    let r = supporters_log::report(&db, "x", "2026-07-01", &snapshot())?;
    assert_eq!(r["awards"]["2025"][0]["quote"]["id"], q.id);
    assert_eq!(r["awards"]["2025"][0]["title"], "가장 뜻밖의 적중");
    assert_eq!(
        supporters_log::report(&db, "x", "2026-06-30", &snapshot())?["awards"],
        json!({})
    );
    assert_eq!(
        supporters_log::report(&db, "other", "2026-07-01", &snapshot())?["awards"],
        json!({})
    );
    db.execute("DELETE FROM social_lines WHERE id=?", [q.id])?;
    assert_eq!(
        supporters_log::report(&db, "x", "2026-07-01", &snapshot())?["awards"],
        json!({})
    );
    Ok(())
}

#[test]
fn rivalry_alias_and_reversal_need_separate_games_and_public_text() -> Result<()> {
    let (s, _) = community_case();
    let mut db = Connection::open_in_memory()?;
    publish_events(
        &mut db,
        "A",
        "2025-08-01",
        vec![],
        false,
        &edition::Context::default(),
    )?;
    let authors = [
        "deckchair",
        "paperplane",
        "rotationlab",
        "bluewave",
        "standpoint",
    ];
    for n in 1i64..=3 {
        let date = format!("2025-08-0{n}");
        let event = format!("{date}-m-{n}");
        let votes = if n == 3 {
            [-1, 1, -1, -1, 1]
        } else {
            [1, -1, 1, 1, -1]
        };
        for (i, h) in authors.iter().enumerate() {
            let alias = if i as i64 + 1 == n {
                Some("설계자")
            } else {
                None
            };
            let body = format!(
                "{} {} {n}",
                alias.unwrap_or("선수1"),
                if votes[i] > 0 { "지지" } else { "비판" }
            );
            let against = if i == 1 { Some(authors[0]) } else { None };
            db.execute("INSERT INTO social_lines(scope,event,sequence,idx,version,day,author,display,body,target) VALUES('A',?,0,?,?,?,?,?,?,?)",
                params![event,i as i64,n,date,h,h,body,against])?;
            db.execute("INSERT INTO terrace_views VALUES('A',?,?,2025,'1/2000/10','결정력',?,?,?,'팀 경기')",
                params![db.last_insert_rowid(),n,votes[i],alias,against])?;
        }
        let r = supporters_log::report(&db, "A", &date, &s)?;
        assert_eq!(r["players"]["1"]["alias"].is_object(), n >= 2);
        assert_eq!(r["players"]["1"]["turn"].is_object(), n == 3);
        assert_eq!(r["disputes"]["deckchair"]["paperplane"].is_number(), n == 3);
    }
    supporters_log::close_seasons(&db, "A", "2026-07-02")?;
    let r = supporters_log::report(&db, "A", "2026-07-02", &s)?;
    let awards = r["awards"]["2025"].as_array().unwrap();
    assert!(!awards.is_empty() && awards.len() <= 2);
    if awards.len() == 2 {
        assert_ne!(awards[0]["quote"]["id"], awards[1]["quote"]["id"])
    }
    assert_eq!(r["players"]["1"]["games"][0]["counts"], json!([2, 0, 3]));
    Ok(())
}
#[test]
fn community_snapshot_examples_in_isolated_storage() -> Result<()> {
    let Some(dir) = std::env::var_os("FM20_SNS_AUDIT") else {
        return Ok(());
    };
    let s: Snapshot = serde_json::from_slice(&std::fs::read(
        std::path::PathBuf::from(dir).join("save_squad.json"),
    )?)?;
    let mut db = Connection::open_in_memory()?;
    let today = iso(s.year, s.day_code).unwrap();
    let mut ctx = edition::Context::new(&s, s.club_id.unwrap(), &today, 1);
    ctx.games.sort_by_key(|f| &f.date);
    let mut count = 0;
    let mut named = 0;
    for f in ctx
        .games
        .clone()
        .into_iter()
        .filter(|f| competitive(f) && f.date >= season_start(&s, &today))
    {
        ctx.version += 1;
        let list = publish_events(
            &mut db,
            "isolated",
            &f.date,
            vec![Event::fixture(f)],
            false,
            &ctx,
        )?;
        let t = list.last().unwrap();
        let card = t.edition.as_ref().unwrap().community.as_ref().unwrap();
        assert!(card.topics.len() <= 2);
        if !card.topics.is_empty() {
            count += 1
        }
        if card.topics.first().is_some_and(|p| p.uid > 0) {
            named += 1
        }
        if f.date.starts_with("2117-09") || f.date.starts_with("2117-10") {
            println!(
                "{} {} {:?} {:?}",
                f.date,
                t.event.subject(),
                card.topics
                    .iter()
                    .map(|p| (&p.kind, &p.title, &p.fact, &p.before))
                    .collect::<Vec<_>>(),
                card.primary.map(|i| &t.local.posts[i].text)
            );
        }
        if f.date == "2117-10-16"
            && f.sides[f.us].club_uid == Some(630)
            && f.sides[f.us].score == 4
            && f.sides[1 - f.us].score == 1
            && f.goals.iter().any(|g| g.minute == 13)
        {
            assert!(
                card.topics[0].fact.contains("13′·22′")
                    && card.topics[0].fact.contains("28′")
                    && card.topics[0].fact.contains("33′")
            );
            assert!(
                card.topics[0]
                    .before
                    .as_deref()
                    .is_some_and(|t| t.contains("09-18"))
            );
            assert!(card.topics.iter().any(|p| p.fact.contains("74′")));
        }
    }
    let report = supporters_log::report(&db, "isolated", &today, &s)?;
    println!(
        "COMMUNITY {} results, {count} discussions, {named} named, {} profiles",
        ctx.version - 1,
        report["players"].as_object().unwrap().len()
    );
    assert_eq!(
        db.query_row("SELECT COUNT(*) FROM social_jobs", [], |r| r
            .get::<_, i64>(0))?,
        0
    );
    Ok(())
}

fn community_case() -> (Snapshot, Fixture) {
    let (_, mut f) = lineup_case();
    let mut s = snapshot();
    s.players[0].name = f.lineup[0].name.clone();
    s.players[0].birth_day = Some(10);
    f.sides[1].score = 2;
    f.sides[0].score = 1;
    f.lineup[0].goals = 2;
    f.lineup[0].off_minute = Some(28);
    f.lineup[0].detail = crate::details::PlayerStats::read(&[0; 85]);
    f.lineup[11].on_minute = Some(28);
    f.goals = serde_json::from_value(json!([
       {"side":1,"scorer_uid":1,"minute":13,"added":0,"kind":0},
       {"side":1,"scorer_uid":1,"minute":22,"added":0,"kind":0},
       {"side":0,"minute":33,"added":0,"kind":0}
    ]))
    .unwrap();
    (s, f)
}

#[test]
fn match_community_is_frozen_and_only_uses_verified_publications() -> Result<()> {
    let (mut s, mut f) = community_case();
    let mut db = Connection::open_in_memory()?;
    let mut dates = vec![];
    for day in [22, 23] {
        f.id += 1;
        f.date = format!("2025-07-{day}");
        dates.push(f.clone());
        let ctx = edition::Context {
            games: dates.iter().collect(),
            version: day,
            snapshot: Some(&s),
            blues: true,
        };
        let key = Event::fixture(&f);
        let a = publish_events(&mut db, "A", &f.date, vec![key.clone()], false, &ctx)?;
        let b = publish_events(&mut db, "A", &f.date, vec![key.clone()], true, &ctx)?;
        assert_eq!(serde_json::to_value(&a)?, serde_json::to_value(&b)?);
        let t = b.last().unwrap();
        let c = t.edition.as_ref().unwrap().community.as_ref().unwrap();
        assert_eq!(c.topics[0].kind, match_topics::Kind::Early);
        assert_eq!(c.opinions.len(), 6);
        assert!(
            c.visitors
                .iter()
                .all(|g| g.handle.starts_with("stand_team2_"))
        );
        assert!(c.popular);
        assert!(c.topics[0].fact.contains("33′"));
        assert!(t.local.posts.iter().any(|p| p.text.contains("해트트릭")));
        if day == 23 {
            assert_eq!(c.meme.as_deref(), Some("compare"))
        }
        let mut batch = Batch {
            posts: t.local.posts[..2]
                .iter()
                .map(|p| Post {
                    author: p.author.clone(),
                    text: "부상으로 교체됐네요".into(),
                    parent: None,
                    reply: false,
                    quote: None,
                    recall: None,
                })
                .collect(),
            ..Default::default()
        };
        batch.posts[1].parent = Some(0);
        batch.posts[1].text = "아쉬워요".into();
        ai::filter(&mut batch, t, &[]);
        assert!(batch.posts.is_empty());
    }
    let mut next = f.clone();
    next.date = "2025-07-24".into();
    next.id += 1;
    let previous = load_threads(&db, "A", &f.date)?;
    let ctx = edition::Context {
        games: dates.iter().collect(),
        version: 24,
        snapshot: Some(&s),
        blues: true,
    };
    assert!(match_topics::select(&ctx, &next, &previous, None).is_empty());
    let count = |sql: &str| db.query_row(sql, [], |r| r.get::<_, i64>(0));
    assert_eq!(count("SELECT count(*) FROM terrace_views")?, 12);
    assert_eq!(
        count(
            "SELECT count(*) FROM terrace_reactions a JOIN social_lines b ON a.line=b.id WHERE voter=author OR voter LIKE 'stand_%'"
        )?,
        0
    );
    assert!(count("SELECT count(*) FROM terrace_reactions")? > 100);
    assert_eq!(count("SELECT count(*) FROM social_jobs")?, 0);
    let a = supporters_log::report(&db, "A", &f.date, &s)?;
    assert_eq!(a["players"]["1"]["games"].as_array().unwrap().len(), 2);
    assert_eq!(
        supporters_log::report(&db, "B", &f.date, &s)?["players"],
        json!({})
    );
    s.players[0].birth_day = Some(11);
    assert_eq!(
        supporters_log::report(&db, "A", &f.date, &s)?["players"],
        json!({})
    );
    let q = &a["players"]["1"]["games"][0]["quote"];
    let feed = Timeline {
        db,
        scope: "A".into(),
        start: "2026-07-01".into(),
        threads: vec![],
    };
    let event = q["event"].as_str().unwrap();
    assert!(original(&feed, event, q["id"].as_i64(), &f.date, 24).is_ok());
    assert!(original(&feed, event, q["id"].as_i64(), &f.date, 22).is_err());
    assert!(original(&feed, event, q["id"].as_i64(), "2025-07-22", 24).is_err());
    assert!(original(&feed, event, Some(-1), &f.date, 24).is_err());
    Ok(())
}

#[test]
fn inconsistent_timing_and_missing_history_suppress_claims() {
    let (s, mut f) = community_case();
    let ctx = edition::Context {
        snapshot: Some(&s),
        version: 1,
        ..Default::default()
    };
    f.goals[1].minute = 28;
    assert!(match_topics::select(&ctx, &f, &[], None).is_empty());
    f.goals[1].minute = 22;
    f.lineup[0].detail.as_mut().unwrap().red_cards = 1;
    assert!(match_topics::select(&ctx, &f, &[], None).is_empty());
    f.lineup[0].detail = None;
    assert!(match_topics::select(&ctx, &f, &[], None).is_empty());
    f.lineup[1].detail = crate::details::PlayerStats::read(&[0; 85]);
    f.lineup[1].detail.as_mut().unwrap().key_passes = 4;
    f.sides[1].score = 1;
    let topics = match_topics::select(&ctx, &f, &[], None);
    assert_eq!(topics[0].kind, match_topics::Kind::Creator);
    f.lineup[2].uid = 2;
    assert!(match_topics::select(&ctx, &f, &[], None).is_empty());
}

#[test]
fn legend_panel_remembers_verified_defensive_debate_beyond_one_season() -> Result<()> {
    let (_, f) = lineup_case();
    let mut db = Connection::open_in_memory()?;
    let mut a = Event::fixture(&f);
    a.key = "2025-06-29-m-5".into();
    a.date = "2025-06-29".into();
    let game = a.game.as_mut().unwrap();
    game.scored = 4;
    game.conceded = 3;
    let mut ctx = edition::Context {
        version: 1,
        blues: true,
        ..Default::default()
    };
    let first = publish_events(&mut db, "a", &a.date, vec![a.clone()], false, &ctx)?;
    let posts = &first[0].local.posts;
    let terry = posts.iter().find(|p| p.author == "blue_terry").unwrap();
    assert_eq!(posts[terry.parent.unwrap()].author, "blue_drogba");
    let mut b = Event::fixture(&f);
    b.game.as_mut().unwrap().scored = 4;
    b.game.as_mut().unwrap().conceded = 0;
    ctx.version = 2;
    let later = publish_events(&mut db, "a", &b.date, vec![b.clone()], false, &ctx)?;
    let cech = later
        .last()
        .unwrap()
        .local
        .posts
        .iter()
        .find(|p| p.author == "blue_cech")
        .unwrap();
    let q = cech.quote.as_ref().unwrap();
    assert_eq!(
        (&q.author, &q.text, &q.date),
        (&terry.author, &terry.text, &a.date)
    );
    assert!(edition::quote(&db, "b", &a.key, &terry.author, 2)?.is_none());
    let activity = activity::report(&db, "a", &b.date, &later, &settings::Settings::default())?;
    assert_eq!(activity["seasons"].as_array().unwrap().len(), 2);
    assert!(activity["friends"]["blue_terry"].is_array());
    Ok(())
}

#[test]
fn wait_for_verified_appearance_after_welcome() -> Result<()> {
    let (_, mut f) = lineup_case();
    let mut db = Connection::open_in_memory()?;
    let mut arrival = Event::fixture(&f);
    arrival.key = "2025-07-20-w-1".into();
    arrival.date = "2025-07-20".into();
    arrival.game = None;
    arrival.transfer = Some(moves::Kind::Welcome);
    arrival.players.truncate(1);
    let ctx = edition::Context {
        version: 55,
        blues: true,
        ..Default::default()
    };
    let start = publish_events(
        &mut db,
        "a",
        &arrival.date,
        vec![arrival.clone()],
        false,
        &ctx,
    )?;
    f.lineup[0].started = false;
    let event = Event::fixture(&f);
    let ctx = edition::Context {
        version: 56,
        games: vec![&f],
        ..ctx
    };
    let observed = publish_events(&mut db, "a", &f.date, vec![event], false, &ctx)?;
    let follow = &observed[1].local.posts[0];
    assert_eq!(
        follow.quote.as_ref().unwrap().text,
        start[0].local.posts[0].text
    );
    assert!(!follow.text.contains("데뷔") && !follow.text.contains("선발"));
    Ok(())
}

#[test]
fn result_in_same_save_suppresses_preview_and_old_pending_job() -> Result<()> {
    let (e, f) = lineup_case();
    let mut db = Connection::open_in_memory()?;
    let actual = Event::fixture(&f);
    let mut ctx = edition::Context {
        version: 1,
        blues: true,
        ..Default::default()
    };
    publish_events(&mut db, "earlier", &e.date, vec![e.clone()], true, &ctx)?;
    ctx.version += 1;
    ctx.games = vec![&f];
    let current = publish_events(
        &mut db,
        "other",
        &f.date,
        vec![e.clone(), actual.clone()],
        false,
        &ctx,
    )?;
    assert_eq!(current.len(), 1);
    assert_eq!(polls::report(&db, "other", &f.date)?["polls"], json!({}));
    let threads = publish_events(&mut db, "earlier", &f.date, vec![actual], false, &ctx)?;
    let mut feed = Timeline {
        db,
        scope: "earlier".into(),
        threads,
        start: "2025-07-01".into(),
    };
    feed.generate_pending(|_, _| panic!("late prediction request"), || true)?;
    assert_eq!(feed.jobs()?, json!({}));
    Ok(())
}

#[test]
fn supporter_phrase_requires_distinct_events_and_accounts_then_retires() -> Result<()> {
    let (_, f) = lineup_case();
    let mut db = Connection::open_in_memory()?;
    let cfg = settings::Settings::default();
    let mut events = Vec::new();
    let mut first = None;
    for n in 0..7 {
        let mut e = Event::fixture(&f);
        e.date = format!("2025-07-{}", 20 + n);
        e.key = format!("{}-m-{n}", e.date);
        let ctx = edition::Context {
            version: n + 1,
            blues: true,
            ..Default::default()
        };
        events.push(e.clone());
        let threads = publish_events(&mut db, "a", &e.date, events.clone(), false, &ctx)?;
        if n == 0 {
            first = Some(threads[0].local.posts[0].author.clone())
        }
        if n < 2 {
            db.execute("INSERT INTO social_lines(scope,event,sequence,idx,version,day,author,display,body) VALUES('a',?,1,0,?,?,?,?,?)",
                params![e.key,n+1,e.date,FANS[n as usize].handle,FANS[n as usize].name,"소파에서 일어나라 블루스"])?;
        }
        let activity = activity::report(&db, "a", &e.date, &threads, &cfg)?;
        assert_eq!(activity["meme"].is_object(), (1..6).contains(&n));
    }
    let h = first.unwrap();
    let key = &events[0].key;
    let saved = edition::quote(&db, "a", key, &h, 10)?.unwrap();
    db.execute_batch("WITH RECURSIVE nums(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM nums WHERE i<365)
        INSERT INTO threads(scope,event,date,body)
        SELECT 'a','2025-08-01-m-'||i,'2025-08-01',json_set(body,'$.event.key','2025-08-01-m-'||i,'$.local.posts',json('[]')) FROM nums,threads WHERE event='2025-07-20-m-0'")?;
    let recent = archive(&mut db, "a", "2025-08-01", vec![], false)?;
    assert_eq!(recent.len(), 360);
    assert!(recent.iter().all(|t| t.event.key != *key));
    assert_eq!(edition::quote(&db, "a", key, &h, 11)?.unwrap().id, saved.id);
    Ok(())
}

#[test]
fn paid_preview_arriving_after_save_switch_is_kept_private_and_settled_once() -> Result<()> {
    let dir = std::env::temp_dir().join(format!(
        "fm-social-late-{}-{}",
        std::process::id(),
        crate::now()
    ));
    std::fs::create_dir(&dir)?;
    let s = snapshot();
    let base = json!({"source":s.baseline,"file_modified_unix_ms":s.baseline_modified_unix_ms,
        "players":[{"이름":"player 1","포지션":"GK","현재 기량":"100","잠재 기량":"100"}]});
    std::fs::write(dir.join("squad.json"), serde_json::to_vec(&base)?)?;
    std::fs::write(dir.join("save_squad.json"), serde_json::to_vec(&s)?)?;
    let mut db = Connection::open_in_memory()?;
    let (e, _) = lineup_case();
    let ctx = edition::Context {
        version: 11,
        blues: true,
        ..Default::default()
    };
    let threads = publish_events(&mut db, "old", &e.date, vec![e.clone()], true, &ctx)?;
    let mut feed = Timeline {
        db,
        scope: "old".into(),
        threads,
        start: "2025-07-01".into(),
    };
    feed.run_pending(
        |_, _| {
            let mut newer = snapshot();
            newer.imported_unix_ms += 1;
            std::fs::write(dir.join("save_squad.json"), serde_json::to_vec(&newer)?)?;
            Ok(Batch {
                caption: "지연된 예상".into(),
                posts: vec![],
                usage: Some([111, 22]),
            })
        },
        || true,
        Some((&dir, s.imported_unix_ms)),
    )?;
    feed.generate_pending(|_, _| panic!("charged twice"), || true)?;
    assert!(feed.threads[0].extra.is_none());
    let raw: String =
        feed.db
            .query_row("SELECT body FROM social_late WHERE scope='old'", [], |r| {
                r.get(0)
            })?;
    assert_eq!(serde_json::from_str::<Batch>(&raw)?.usage, Some([111, 22]));
    assert_eq!(
        feed.db.query_row(
            "SELECT count(*) FROM social_spend WHERE settled=1",
            [],
            |r| r.get::<_, i64>(0)
        )?,
        1
    );
    assert_eq!(
        feed.db.query_row(
            "SELECT count(*) FROM social_lines WHERE sequence>0",
            [],
            |r| r.get::<_, i64>(0)
        )?,
        0
    );
    std::fs::remove_dir_all(dir)?;
    Ok(())
}
