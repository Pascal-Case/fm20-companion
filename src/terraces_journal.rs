//! Preserve published posts and the verified evidence of their own branch.
use super::*;
#[path = "terraces_archive.rs"]
mod archive;
pub(super) use archive::record;
pub(crate) use archive::{archive_scope, archive_version};

#[derive(Serialize, Deserialize, Clone, PartialEq)]
struct Identity {
    year: u16,
    day: u16,
    name: String,
}

fn family(club: u32, source: &str) -> String {
    crate::social::series_scope(club, source)
}

#[derive(Serialize, Deserialize, Default)]
pub(super) struct Journal {
    source: String,
    club: u32,
    modified: u64,
    date: String,
    ids: BTreeMap<u32, Identity>,
    records: BTreeMap<u32, (String, String)>,
    cards: BTreeMap<u32, Card>,
    pending: Option<(u32, u32)>, // match, player
    chair_used: bool,
    apology_used: bool,
    academy: BTreeMap<u32, Identity>,
    debuts: BTreeMap<u32, u32>,
    awards: BTreeMap<u16, Card>,
}

fn season(date: &str) -> u16 {
    date[..4].parse::<u16>().unwrap() - u16::from(&date[5..7] < "07")
}

fn identities(s: &Snapshot) -> BTreeMap<u32, Identity> {
    s.players
        .iter()
        .filter_map(|p| {
            Some((
                p.uid,
                Identity {
                    year: p.birth_year,
                    day: p.birth_day?,
                    name: p.identity.as_ref()?.full_name.clone(),
                },
            ))
        })
        .collect()
}

fn evidence(games: &[Match<'_>]) -> BTreeMap<u32, (String, String)> {
    games
        .iter()
        .map(|m| {
            let f = m.f;
            let lineup: Vec<_> = f
                .lineup
                .iter()
                .map(|p| {
                    (
                        p.uid,
                        p.started,
                        p.played,
                        p.on_minute,
                        p.goals,
                        p.name.as_str(),
                    )
                })
                .collect();
            let goals: Vec<_> = f
                .goals
                .iter()
                .map(|g| (g.side, g.minute, g.added, g.scorer_uid))
                .collect();
            (
                f.id,
                (
                    f.date.clone(),
                    serde_json::json!([key(f), f.us, f.competition, goals, lineup, first30(f)])
                        .to_string(),
                ),
            )
        })
        .collect()
}

impl Journal {
    fn continues(&self, next: &Self, s: &Snapshot, games: &[Match<'_>]) -> bool {
        if self.club != next.club
            || family(self.club, &self.source) != family(next.club, &next.source)
            || self.date > next.date
            || self.modified >= next.modified
            || s.compared_save_unix_ms != Some(self.modified)
            || games.iter().any(|m| !m.ordered || !m.complete_history)
        {
            return false;
        }
        let mut common = 0;
        for (id, old) in &self.ids {
            if let Some(current) = next.ids.get(id) {
                if current != old {
                    return false;
                }
                common += 1;
            }
        }
        if common < 5 || common * 4 < self.ids.len().max(next.ids.len()) * 3 {
            return false;
        }
        let first = &games[0].f.date;
        let mut matched = 0;
        for (id, old) in &self.records {
            match next.records.get(id) {
                Some(new) if old == new => matched += 1,
                // Only the leading edge of the rolling history may have aged out.
                None if old.0.as_str() < first.as_str() => {}
                _ => return false,
            }
        }
        matched >= self.records.len().min(3)
            && matched > 0
            && !games
                .iter()
                .any(|m| !self.records.contains_key(&m.f.id) && m.f.date < self.date)
    }

    fn pupils(&mut self, s: &Snapshot, squad: &Squad) {
        if !s.same_baseline(squad) || squad.players.len() != squad.save_uids.len() {
            return;
        }
        for (uid, row) in squad.save_uids.iter().zip(&squad.players) {
            if !row
                .get("홈그로운 상태")
                .is_some_and(|v| v.starts_with("팀에서 훈련 받은 선수"))
            {
                continue;
            }
            let Some(id) = self.ids.get(uid) else {
                continue;
            };
            let Some(p) = s.players.iter().find(|p| p.uid == *uid) else {
                continue;
            };
            // Never infer academy provenance just from age, PA or a matching name.
            if p.team_id != self.club
                && p.birth_year <= s.year
                && s.year - p.birth_year <= 18
                && p.identity.as_ref().is_some_and(|x| {
                    x.baseline
                        && x.relation == "other_squad_candidate"
                        && x.linked_teams == [self.club]
                })
                && s.players.iter().filter(|x| x.name == p.name).count() == 1
            {
                self.academy.insert(*uid, id.clone());
            }
        }
    }

    fn update(
        &mut self,
        games: &[Match<'_>],
        fresh: &[&Match<'_>],
        folder: &Path,
        live: bool,
        supporters: &BTreeMap<String, String>,
    ) {
        let board = analyse(games);
        let allow_new = live && fresh.len() == 1;
        // If the starting evidence disappears, retire the commitment silently.
        if let Some((origin, uid)) = self.pending
            && (!games.iter().any(|m| m.f.id == origin) || !self.ids.contains_key(&uid))
        {
            self.pending = None
        }
        for &m in fresh {
            let f = m.f;
            if !m.ordered || m.goals.is_none() {
                self.pending = None;
                continue;
            }
            if let Some((origin, uid)) = self.pending {
                let original = &self.cards[&origin].lines[0];
                let age = stamp(&f.date) - stamp(&original.date);
                if !(1..=365).contains(&age) {
                    self.pending = None;
                } else if let Some(p) = m.supersubs().find(|p| p.uid == uid) {
                    let times = &m.goals.as_ref().unwrap()[&p.uid];
                    let chair = original.handle == "deckchair";
                    let (title, answer, aside) = if chair {
                        (
                            format!("{age}일 전 그 소파, 오늘 접혔습니다."),
                            line(
                                f,
                                "deckchair",
                                "접이식 의자",
                                format!("소파 팝니다. {}부터 서서 봤습니다.", times[0]),
                            ),
                            line(
                                f,
                                "thirdkit",
                                "서드킷 수집가",
                                format!(
                                    "등에 접이식 의자 박을 건데 등번호 {} 맞죠?",
                                    times[1].trim_end_matches('′')
                                ),
                            ),
                        )
                    } else {
                        (
                            format!("{age}일 만의 공개 사과"),
                            line(
                                f,
                                "chalkboard",
                                &original.name,
                                "제가 틀렸습니다. 그때 쓴 글 남겨 둘게요. 오늘 교체는 제가 박수 칩니다.",
                            ),
                            line(
                                f,
                                "benchview",
                                "벤치 끝에서",
                                "약속대로 돌아오셨네요. 오늘은 같이 박수 칩시다.",
                            ),
                        )
                    };
                    let mut lines = vec![original.clone(), answer];
                    if let Some(name) = supporters.get(&aside.handle) {
                        lines.push(Line {
                            name: name.clone(),
                            ..aside
                        });
                    }
                    self.cards.insert(
                        f.id,
                        Card {
                            event: key(f),
                            title,
                            text: format!("{}의 교체 멀티골 재현 · {}", p.name, times.join("·")),
                            evidence: vec![origin, f.id],
                            lines,
                        },
                    );
                    self.pending = None;
                }
            }
            if allow_new
                && supporters.contains_key(if !self.chair_used {
                    "deckchair"
                } else {
                    "chalkboard"
                })
                && self.pending.is_none()
                && !self.apology_used
                && !self.cards.contains_key(&f.id)
                && !board.stories.contains_key(&f.id)
                && let Some(p) = m.supersubs().find(|p| self.ids.contains_key(&p.uid))
            {
                let promise = if !self.chair_used {
                    self.chair_used = true;
                    line(
                        f,
                        "deckchair",
                        &supporters["deckchair"],
                        format!(
                            "1년 안에 {} 선수가 공식전에서 교체로 또 두 골 이상 넣으면 저 ‘접이식 의자’로 개명합니다.",
                            p.name
                        ),
                    )
                } else {
                    self.apology_used = true;
                    line(
                        f,
                        "chalkboard",
                        &supporters["chalkboard"],
                        format!(
                            "{} 선수, 1년 안에 또 공식전 교체 멀티골 넣으면 여기 와서 제가 공개 사과합니다.",
                            p.name
                        ),
                    )
                };
                self.pending = Some((f.id, p.uid));
                self.cards.insert(
                    f.id,
                    Card {
                        event: key(f),
                        title: "팬의 공약".into(),
                        text: promise.text.clone(),
                        evidence: vec![f.id],
                        lines: vec![promise],
                    },
                );
            }
            self.youth(
                games,
                m,
                folder,
                allow_new,
                &board,
                supporters.get("under21").map(String::as_str),
            );
        }
        if let Some((origin, _)) = self.pending
            && stamp(&self.date) - stamp(&self.cards[&origin].lines[0].date) > 365
        {
            self.pending = None
        }
    }

    fn youth(
        &mut self,
        games: &[Match<'_>],
        m: &Match<'_>,
        folder: &Path,
        live: bool,
        board: &Board,
        name: Option<&str>,
    ) {
        let f = m.f;
        for p in f.lineup.iter().filter(|p| p.played) {
            let Some(first_id) = self.academy.get(&p.uid) else {
                continue;
            };
            if self.ids.get(&p.uid) != Some(first_id) {
                continue;
            }
            let prior: Vec<_> = games
                .iter()
                .take_while(|g| g.f.date < f.date)
                .filter(|g| g.f.lineup.iter().any(|q| q.played && q.uid == p.uid))
                .collect();
            if live
                && let Some(name) = name
                && prior.is_empty()
                && !self.debuts.contains_key(&p.uid)
                && !self.cards.contains_key(&f.id)
                && !board.stories.contains_key(&f.id)
            {
                let mut note = line(
                    f,
                    "under21",
                    name,
                    format!(
                        "{} 1군 공식전에 나왔다! 오늘부터 내 유니폼 마킹은 이 이름이다.",
                        p.name
                    ),
                );
                // Take a copy now, never substitute a future face for the old one.
                note.photo = crate::faces::Pack::default()
                    .refresh(folder)
                    .and_then(|pack| {
                        let face = &pack["faces"][p.uid.to_string()];
                        (face["name"] == p.name)
                            .then(|| face["cutout"].as_str().map(str::to_owned))
                            .flatten()
                    });
                self.cards.insert(
                    f.id,
                    Card {
                        event: key(f),
                        title: "유스 1호 팬".into(),
                        text: note.text.clone(),
                        evidence: vec![f.id],
                        lines: vec![note],
                    },
                );
                self.debuts.insert(p.uid, f.id);
            } else if prior.len() == 49
                && prior.iter().all(|g| g.ordered && g.goals.is_some())
                && self.debuts.get(&p.uid) == Some(&prior[0].f.id)
                && !self.cards.contains_key(&f.id)
            {
                let first = prior[0].f.id;
                let original = self.cards[&first].lines[0].clone();
                let mut evidence: Vec<_> = prior.iter().map(|g| g.f.id).collect();
                evidence.push(f.id);
                self.cards.insert(
                    f.id,
                    Card {
                        event: key(f),
                        title: "유스 1호 팬".into(),
                        text: format!("{} · 기록에 남은 1군 공식전 50경기", p.name),
                        evidence,
                        lines: vec![
                            original.clone(),
                            line(
                                f,
                                "under21",
                                &original.name,
                                "저 이때부터 마킹했어요. 이젠 유니폼이 안 맞아요.",
                            ),
                        ],
                    },
                );
            }
        }
    }

    fn award(&mut self, year: u16, games: &[Match<'_>]) {
        let ids: HashSet<_> = games.iter().map(|m| m.f.id).collect();
        let best = self
            .cards
            .values()
            .filter(|c| {
                c.lines.len() >= 2
                    && c.evidence.iter().all(|id| ids.contains(id))
                    && season(&c.lines[1].date) == year
            })
            .max_by_key(|c| stamp(&c.lines[1].date) - stamp(&c.lines[0].date));
        if let Some(c) = best {
            self.awards.entry(year).or_insert_with(|| c.clone());
        }
    }

    pub(super) fn decorate(&self, out: &mut Board, games: &[Match<'_>]) {
        let ids: HashSet<_> = games.iter().map(|m| m.f.id).collect();
        let intact = |c: &Card| c.evidence.iter().all(|id| ids.contains(id));
        for (&id, c) in self.cards.iter().filter(|(_, c)| intact(c)) {
            if c.lines.len() > 1 || !out.stories.contains_key(&id) {
                out.stories.insert(id, c.clone());
            }
        }
        if let Some(last) = games.last()
            && let Some(card) = self.cards.get(&last.f.id)
            && intact(card)
            && card.lines.get(1).is_some_and(|l| l.handle == "deckchair")
        {
            out.alias = Some("접이식 의자".into());
        }
        out.awards = self
            .awards
            .iter()
            .filter(|(_, c)| intact(c))
            .map(|(&y, c)| (y, c.clone()))
            .collect();
    }
}
