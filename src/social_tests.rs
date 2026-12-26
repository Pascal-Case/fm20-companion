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
    for p in next[1].local.posts.iter().take(4) {
        let original = first[0]
            .local
            .posts
            .iter()
            .rev()
            .find(|x| x.author == p.author)
            .unwrap();
        assert_eq!(p.recall.as_ref().unwrap().text, original.text);
    }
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
    let thread = local(list.pop().unwrap(), &[]);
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
    assert!(ai::parse(&response(&output), &plan, &past).is_err());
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
    assert_eq!((n("fan") + n("rival"), n("rival"), n("press")), (100, 8, 4));
    assert_eq!(
        FANS.iter()
            .map(|f| f.handle)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        104
    );
    assert_eq!(
        FANS.iter()
            .map(|f| f.voice)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        104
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
        let t = local(e.clone(), &[]);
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
    let mut t = local(item.clone(), &[]);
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
        "INSERT INTO social_spend(season,amount,settled) VALUES (2025,999000000,1)",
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
