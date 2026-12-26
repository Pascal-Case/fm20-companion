use crate::{
    board::Board,
    capture::{Frame, Line, Word},
    squad::{self, Squad},
};
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;

#[derive(Serialize, Default, Debug)]
pub struct Live {
    pub kind: &'static str,
    pub board: Option<Board>,
    pub visible_players: Vec<String>,
    pub metrics: Metrics,
    pub formations: [Option<String>; 2],
    pub game_date: Option<String>,
    pub score_candidate: Option<String>,
    pub clock_candidate: Option<String>,
    pub stats: Vec<String>,
}

#[derive(Clone, Debug, Default, Serialize, serde::Deserialize, PartialEq)]
pub struct Metrics {
    pub shots: Option<[u16; 2]>,
    pub on_target: Option<[u16; 2]>,
    pub possession: Option<[u16; 2]>,
}

fn metric(words: &[Word], section: &str) -> Option<[u16; 2]> {
    for word in words {
        if !word.text.contains(section) {
            continue;
        }
        let mut row: Vec<_> = words
            .iter()
            .filter(|w| {
                (w.y + w.h / 2 - word.y - word.h / 2).abs() <= word.h.max(w.h) / 2 + 1
                    && (word.x - w.x).abs() < 380
            })
            .collect();
        row.sort_by_key(|w| w.x);
        let target = row
            .iter()
            .any(|w| w.text.contains("유효") && (word.x - w.x).abs() < 70);
        if (section == "슈팅" && target)
            || (section == "유효" && !row.iter().any(|w| w.text.contains("슈팅")))
        {
            continue;
        }
        let mut numbers = row.iter().filter_map(|w| {
            if (section == "점유율") != w.text.contains('%') {
                return None;
            }
            let n = w.text.trim_end_matches('%').parse::<u16>().ok()?;
            (n <= 100).then_some((w.x, n))
        });
        if let (Some((x, l)), Some((y, r)), None) = (numbers.next(), numbers.next(), numbers.next())
            && x < word.x
            && y > word.x
            && (section != "점유율" || (99..=101).contains(&(l + r)))
        {
            return Some([l, r]);
        }
    }
    None
}

// A name seen in the UI is evidence of visibility, not a start or substitution.
fn identify(s: &Squad, lines: &[Line]) -> Vec<String> {
    let mut labels = std::collections::HashMap::new();
    for row in &s.players {
        let name = &row["이름"];
        let mut keys = vec![squad::key(name)];
        if let Some((a, z)) = name.rsplit_once(' ')
            && let Some(initial) = a.chars().next()
        {
            keys.push(squad::key(z));
            keys.push(squad::key(&format!("{initial}{z}")));
        }
        keys.sort();
        keys.dedup();
        for k in keys {
            labels
                .entry(k)
                .and_modify(|v| *v = None)
                .or_insert(Some(name));
        }
    }
    let mut found = Vec::new();
    for line in lines {
        if let Some(Some(name)) = labels.get(&squad::key(&line.text))
            && !found.contains(*name)
        {
            found.push((*name).clone());
        }
    }
    found
}

// A lone row of numbers or a tactic name elsewhere on screen is not a
// team assignment. Require a unique scoreboard name or an explicit side.
fn formations(lines: &[Line], board: &Board, width: i32, height: i32) -> [Option<String>; 2] {
    static SHAPE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"[0-9]+(?:\s*[-–—−]\s*[0-9]+){2,4}").unwrap());
    let compact = |s: &str| s.split_whitespace().collect::<String>().to_lowercase();
    let names = [compact(&board.home), compact(&board.away)];
    let identify = |s: &str| {
        let t = compact(s);
        let label = t.trim_matches(|c: char| matches!(c, ':' | '·' | '|' | '(' | ')' | '-'));
        let label = label
            .trim_end_matches("포메이션")
            .trim_end_matches("전술")
            .trim_end_matches(':');
        if label.is_empty() {
            return None;
        }
        match label {
            "홈" | "홈팀" => Some(0),
            "원정" | "원정팀" => Some(1),
            _ if names[0] != names[1] => names.iter().position(|name| name == label),
            _ => None,
        }
    };
    let mut result = [None, None];
    let mut ambiguous = [false; 2];
    for line in lines {
        let mut matches = SHAPE.find_iter(&line.text);
        let Some(m) = matches.next() else { continue };
        if matches.next().is_some() {
            continue;
        }
        let before = &line.text[..m.start()];
        let after = &line.text[m.end()..];
        if before.trim_end().ends_with(['-', '–', '—', '−'])
            || after.trim_start().starts_with(['-', '–', '—', '−'])
        {
            continue;
        }
        let digits: Vec<u8> = m
            .as_str()
            .split(['-', '–', '—', '−'])
            .filter_map(|v| {
                let v = v.trim().as_bytes();
                (v.len() == 1 && (b'1'..=b'5').contains(&v[0])).then(|| v[0] - b'0')
            })
            .collect();
        if digits.len() != m.as_str().split(['-', '–', '—', '−']).count()
            || digits.iter().sum::<u8>() != 10
        {
            continue;
        }
        let suffix = compact(after);
        if suffix.contains("예정") || suffix.contains("미적용") || identify(after).is_some() {
            continue;
        }
        let mut side = identify(before);
        if side.is_none()
            && matches!(
                compact(before).trim_end_matches(':'),
                "" | "포메이션" | "전술"
            )
        {
            for other in lines {
                if other.y > line.y + height / 80
                    || line.y - other.y > height / 18
                    || (line.x - other.x).abs() > width / 7
                {
                    continue;
                }
                if let Some(i) = identify(&other.text) {
                    if side.is_some_and(|old| old != i) {
                        side = None;
                        break;
                    }
                    side = Some(i)
                }
            }
        }
        if let Some(i) = side {
            let name = digits
                .iter()
                .map(u8::to_string)
                .collect::<Vec<_>>()
                .join("-");
            if result[i].as_ref().is_some_and(|prev| prev != &name) {
                ambiguous[i] = true
            }
            result[i] = Some(name)
        }
    }
    for i in 0..2 {
        if ambiguous[i] {
            result[i] = None
        }
    }
    result
}

pub fn recognize(frame: &Frame, squad: Option<&Squad>) -> Live {
    let mut live = extract(&frame.lines, frame.height);
    let header = frame
        .lines
        .iter()
        .filter(|l| l.y < frame.height / 7)
        .map(|l| l.text.as_str())
        .collect::<String>()
        .replace(' ', "");
    let has = |q: &str| header.contains(q);
    let board = frame.board.as_ref();
    live.kind = if let Some(b) = board {
        // The review screen can leave the score in place and replace just
        // the clock. Other header text can mention the end during play.
        let end_at_clock = !b.paused
            && b.clock.is_none()
            && frame.lines.iter().any(|l| {
                (20..106).contains(&l.x)
                    && (12..42).contains(&l.y)
                    && l.text.split_whitespace().collect::<String>() == "경기종료"
            });
        if b.shifted && has("경기종료") {
            "finished"
        } else if has("승부차기") {
            "penalties"
        } else if has("하프타임") || has("전반종료") {
            "half_time"
        } else if has("리플레이") || has("다시보기") {
            "replay"
        } else if end_at_clock {
            "finished"
        } else if b.paused {
            "paused"
        } else if b.clock.is_some() && has("연장") {
            "extra_time"
        } else if b.clock.is_some() {
            "playing"
        } else {
            "unconfirmed"
        }
    } else if has("게임을저장하고있습니다") {
        "saving"
    } else if has("경기전") || has("킥오프") || has("경기사전검토") {
        "pre_match"
    } else if has("경기일정") || has("다음경기일정") || has("최근경기결과") {
        "schedule"
    } else if has("선수단") || has("선수명단") || has("현재기량") {
        "squad"
    } else if has("전술") {
        "tactics"
    } else {
        "unknown"
    };
    // Text-only hits include fixture lists and calendar times. Keep them out of live scores.
    if let Some(b) = board {
        live.score_candidate = Some(format!("{} - {}", b.home_goals, b.away_goals));
        live.clock_candidate = b.clock.clone();
        if matches!(live.kind, "playing" | "extra_time" | "paused") && b.clock.is_some() {
            live.formations = formations(&frame.lines, b, frame.width, frame.height);
        }
        live.board = Some(b.clone());
        live.metrics = Metrics {
            shots: metric(&frame.words, "슈팅"),
            on_target: metric(&frame.words, "유효"),
            possession: metric(&frame.words, "점유율"),
        };
    } else {
        live.stats.clear();
    }
    if matches!(live.kind, "pre_match" | "finished" | "squad" | "tactics")
        && let Some(s) = squad
    {
        live.visible_players = identify(s, &frame.lines);
    }
    live
}

pub fn extract(lines: &[Line], height: i32) -> Live {
    static DATE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"((?:19|2[0-9])[0-9]{2})(?:년|[./-])/?([0-9]{1,2})(?:월|[./-])/?([0-9]{1,2})일?",
        )
        .unwrap()
    });
    static SHORT_DATE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^[0-9]{2}/[0-9]{1,2}/[0-9]{1,2}$").unwrap());
    let mut data = Live::default();
    for l in lines {
        let dense: String = l.text.split_whitespace().collect();
        if l.y < height / 7 {
            // Keep FM's displayed short date. The century cannot be inferred from it.
            if data.game_date.is_none() && SHORT_DATE.is_match(&dense) {
                data.game_date = Some(dense.clone());
            }
            if let Some(c) = DATE.captures(&dense) {
                let month = c[2].parse::<u8>().unwrap_or_default();
                let day = c[3].parse::<u8>().unwrap_or_default();
                if (1..=12).contains(&month) && (1..=31).contains(&day) {
                    data.game_date = Some(format!("{}-{month:02}-{day:02}", &c[1]));
                }
            }
        }
        if [
            "유효슈팅",
            "슈팅",
            "점유율",
            "코너킥",
            "득점기회",
            "오프사이드",
            "패스성공",
            "파울",
            "반칙",
            "경고",
            "퇴장",
        ]
        .iter()
        .any(|key| dense.contains(key))
            && dense.chars().any(|c| c.is_ascii_digit())
        {
            data.stats.push(l.text.clone());
        }
    }
    data
}

#[cfg(test)]
mod tests {
    use super::*;
    fn line(text: &str, y: i32) -> Line {
        Line {
            x: 0,
            y,
            text: text.to_owned(),
        }
    }
    #[test]
    fn require_verified_team_and_ten_outfield_players() {
        let board = Board {
            home: "Sky".into(),
            away: "Red".into(),
            home_goals: 1,
            away_goals: 0,
            clock: Some("12:00".into()),
            paused: false,
            shifted: false,
        };
        let read = |rows: &[Line]| formations(rows, &board, 1600, 900);
        assert_eq!(
            read(&[
                line("Sky 4 - 2 - 3 - 1 넓게", 200),
                line("원정팀 3–4–1–2", 300)
            ]),
            [Some("4-2-3-1".into()), Some("3-4-1-2".into())]
        );
        assert_eq!(
            read(&[line("Sky", 200), line("4-4-2", 221)])[0].as_deref(),
            Some("4-4-2")
        );
        for v in [
            "4-2-3-1",
            "Sky 2024-4-2",
            "Sky 4-3-2",
            "Sky 4-4-2 미적용",
            "Sky 4-4-2 Red",
            "Sky 4-4-2-0",
            "Sky 4-3-3 3-4-3",
            "Other 4-3-3",
        ] {
            assert_eq!(read(&[line(v, 150)]), [None, None], "{v}")
        }
        assert_eq!(
            read(&[line("Sky 4-4-2", 210), line("Sky 4-2-3-1", 230)]),
            [None, None]
        );
    }
    #[test]
    fn preserves_short_date() {
        let data = extract(&[line("12/03/24", 17), line("2024년 3월 11일", 474)], 1080);
        assert_eq!(data.game_date.as_deref(), Some("12/03/24"));
    }
    #[test]
    fn parses_header_ignoring_contract_and_formation() {
        let data = extract(
            &[
                line("2024년 2월 29일", 20),
                line("4-4-2", 30),
                line("2027/5/31", 800),
                line("17:00", 8),
            ],
            1080,
        );
        assert_eq!(data.game_date.as_deref(), Some("2024-02-29"));
        assert!(data.score_candidate.is_none());
        assert!(data.clock_candidate.is_none());
    }
    #[test]
    fn reads_match_candidates() {
        let mut f = Frame {
            width: 1920,
            height: 1080,
            captured_ms: 1,
            words: vec![],
            lines: vec![
                line("경기 일정", 34),
                line("홈팀 2 - 0 원정팀", 22),
                line("17:00", 42),
                line("55% 점유율 45%", 300),
            ],
            board: None,
        };
        assert!(recognize(&f, None).score_candidate.is_none());
        f.board = Some(Board {
            home: "홈팀".into(),
            away: "원정팀".into(),
            home_goals: 2,
            away_goals: 0,
            clock: Some("53:45".into()),
            paused: false,
            shifted: false,
        });
        let data = recognize(&f, None);
        assert_eq!(data.score_candidate.as_deref(), Some("2 - 0"));
        assert_eq!(data.clock_candidate.as_deref(), Some("53:45"));
        assert_eq!(data.stats.len(), 1);
    }
    #[test]
    fn unshifted_board_requires_the_end_label_at_the_clock() {
        let mut f = Frame {
            width: 1920,
            height: 1080,
            captured_ms: 1,
            words: vec![],
            lines: vec![Line {
                x: 38,
                y: 24,
                text: "경기 종료".into(),
            }],
            board: Some(Board {
                home: "Blue".into(),
                away: "Red".into(),
                home_goals: 2,
                away_goals: 0,
                clock: None,
                paused: false,
                shifted: false,
            }),
        };
        assert_eq!(recognize(&f, None).kind, "finished");
        f.lines[0].text = "경기종료".into();
        assert_eq!(recognize(&f, None).kind, "finished");
        f.lines.push(line("다시 보기", 75));
        assert_eq!(recognize(&f, None).kind, "replay");
        f.lines.pop();
        f.board.as_mut().unwrap().clock = Some("89:59".into());
        assert_eq!(recognize(&f, None).kind, "playing");
        f.board.as_mut().unwrap().clock = None;
        f.lines[0].text = "경기 종료 예정".into();
        assert_eq!(recognize(&f, None).kind, "unconfirmed");
        f.lines[0].text = "경기 종료".into();
        f.lines[0].x = 680;
        assert_eq!(recognize(&f, None).kind, "unconfirmed");
        f.board.as_mut().unwrap().shifted = true;
        assert_eq!(recognize(&f, None).kind, "finished");
    }
    #[test]
    fn stats_require_pairs_on_same_row() {
        let word = |x, y, s: &str| Word {
            x,
            y,
            w: 18,
            h: 14,
            text: s.into(),
        };
        let mut w = vec![
            word(10, 100, "55%"),
            word(112, 99, "점유율"),
            word(201, 100, "45%"),
            word(200, 130, "13"),
        ];
        assert_eq!(metric(&w, "점유율"), Some([55, 45]));
        w[2].text = "82%".into();
        assert_eq!(metric(&w, "점유율"), None);
        let w = vec![
            word(10, 100, "8"),
            word(35, 100, "유효"),
            word(64, 101, "슈팅"),
            word(201, 100, "5"),
        ];
        assert_eq!(metric(&w, "유효"), Some([8, 5]));
        assert!(metric(&w, "슈팅").is_none());
    }
    #[test]
    fn ambiguous_surnames_are_not_assigned() {
        let players = [
            "One Blue",
            "Two Blue",
            "Alpha Green",
            "Beta Green",
            "Gamma Green",
        ]
        .map(|name| [("이름".to_string(), name.into())].into())
        .to_vec();
        let s = Squad {
            source: "test".into(),
            players,
            file_modified_unix_ms: 0,
            imported_unix_ms: 0,
            date_hint: None,
            save_uids: vec![],
        };
        assert!(identify(&s, &[line("GREEN", 0), line("Blue", 0)]).is_empty());
        assert_eq!(
            identify(&s, &[line("B. Green", 9), line("Alpha Green", 20)]),
            ["Beta Green", "Alpha Green"]
        );
    }
}
