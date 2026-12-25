//! Optional FM20 20.4.4 national youth ratings. No player offsets or writes to
//! the source. The collector does not run this code when loading a snapshot.
use super::{Archive, Source, database, num, open_source, savecopy, short, string, take, word};
use anyhow::{Context, Result, bail, ensure};
use flate2::Crc;
use memchr::memmem;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{fs, path::Path};

const NATIONS: usize = 251;
// CRC32 over the ordered (u32 UID, u16 youth rating) pairs, little endian.
// Accept only the verified 2040 table. A modified table is never a new baseline.
const BASE: u32 = 0x6d01_e243;
const OPTIONS: [(u16, u32); 4] = [
    (10, 0xee25_ad60),
    (20, 0x172f_4791),
    (30, 0xaa6e_fd39),
    (50, 0x76f3_e333),
];

#[derive(Debug, PartialEq, Eq)]
struct Nation {
    at: usize,
    uid: u32,
    name: String,
    rating: u16,
}

fn skip_list(s: &mut &[u8], width: usize) -> Option<()> {
    let n = take(s, 1).ok()?[0] as usize;
    take(s, n * width).ok()?;
    Some(())
}

// In this version the rating follows three association years and precedes
// geographical bounds, two variable lists, references and two local names.
// Walk to the ordinal and BOTH copies of the UID to rule out false matches.
fn nation(data: &[u8], at: usize, ordinal: usize) -> Option<(Nation, usize)> {
    let mut s = data.get(at..)?;
    let fields = take(&mut s, 77).ok()?;
    let rating = short(fields, 0);
    if rating > 200
        || ![2, 6, 10, 14].into_iter().all(|p| {
            let v = f32::from_le_bytes(fields[p..p + 4].try_into().unwrap());
            v.is_finite() && v.abs() <= 180.0
        })
    {
        return None;
    }
    for _ in 0..2 {
        if !matches!(s.first(), Some(0 | 20)) {
            return None;
        }
        skip_list(&mut s, 4)?;
    }
    if take(&mut s, 1).ok()?[0] != 0 {
        return None;
    }
    let count = word(&mut s).ok()?;
    if count > 1000 {
        return None;
    }
    take(&mut s, count * 12).ok()?;
    if word(&mut s).ok()? != 1 {
        return None;
    }
    let name = std::str::from_utf8(string(&mut s).ok()?).ok()?;
    let alias = std::str::from_utf8(string(&mut s).ok()?).ok()?;
    if name.trim().is_empty()
        || name.len() > 160
        || alias.len() > 160
        || name.chars().chain(alias.chars()).any(char::is_control)
        || !matches!(s.first(), Some(1..=20))
    {
        return None;
    }
    skip_list(&mut s, 4)?;
    take(&mut s, 2).ok()?;
    skip_list(&mut s, 4)?;
    take(&mut s, 1).ok()?;
    skip_list(&mut s, 12)?;
    let links = short(take(&mut s, 2).ok()?, 0) as usize;
    take(&mut s, links * 28).ok()?;
    let tail = take(&mut s, 12).ok()?;
    let uid = num(tail, 4);
    if num(tail, 0) as usize != ordinal || uid == 0 || uid != num(tail, 8) {
        return None;
    }
    Some((
        Nation {
            at,
            uid,
            name: name.to_owned(),
            rating,
        },
        data.len() - s.len(),
    ))
}

fn nations(data: &[u8]) -> Result<Vec<Nation>> {
    // First association (UID 5): 1963, 1964, 1962. No absolute save offsets.
    let marker = b"\xab\x07\xac\x07\xaa\x07";
    let mut starts = memmem::find_iter(data, marker)
        .filter_map(|i| nation(data, i + marker.len(), 0))
        .filter(|(row, _)| row.uid == 5);
    let (first, mut start) = starts
        .next()
        .context("FM20 국가별 유소년 평점 표를 찾지 못했습니다")?;
    ensure!(starts.next().is_none(), "국가 표가 중복되어 중단합니다");
    let mut rows = vec![first];
    for ordinal in 1..NATIONS {
        let end = (start + 512 * 1024).min(data.len().saturating_sub(90));
        let (row, next) = (start..end)
            .find_map(|at| {
                if !matches!(data[at + 77], 0 | 20)
                    || data[at + 1] != 0
                    || ![2, 4, 6]
                        .into_iter()
                        .all(|d| matches!(short(data, at - d), 0 | 1800..=2020))
                {
                    return None;
                }
                nation(data, at, ordinal)
            })
            .with_context(|| format!("국가 표 검증 중단 · {ordinal}/{NATIONS}"))?;
        ensure!(
            row.uid > rows.last().unwrap().uid,
            "국가 고유번호 순서 오류"
        );
        rows.push(row);
        start = next;
    }
    Ok(rows)
}

fn signature(rows: &[Nation]) -> u32 {
    let mut crc = Crc::new();
    for row in rows {
        crc.update(&row.uid.to_le_bytes());
        crc.update(&row.rating.to_le_bytes());
    }
    crc.sum()
}

fn reduced(rating: u16, pct: u16) -> u16 {
    if rating == 0 {
        0
    } else {
        ((rating * (100 - pct) + 50) / 100).max(1)
    }
}

#[derive(PartialEq, Eq)]
struct Plan {
    src: Source,
    date: String,
    rows: Vec<Nation>,
    applied: u16,
}

fn load(src: Source) -> Result<(Plan, Archive, Vec<u8>)> {
    let mut archive = open_source(&src)?;
    let (data, year, day, has_date) = database(&mut archive)?;
    ensure!(
        has_date && data.get(19..23) == Some(b"2040"),
        "20.4.4의 2040 데이터와 저장일을 확인할 수 없습니다"
    );
    let date = crate::management::iso(year, day).context("잘못된 게임 날짜")?;
    let rows = nations(&data)?;
    let crc = signature(&rows);
    let applied = if crc == BASE {
        0
    } else {
        OPTIONS
            .iter()
            .find(|opt| opt.1 == crc)
            .context(
                "유소년 평점이 확인된 FM20 기본값과 다릅니다. 다른 로스터에 중복 적용하지 않습니다",
            )?
            .0
    };
    ensure!(
        Source::read(&src.path)? == src,
        "저장 중입니다. 완료 후 다시 시도하세요"
    );
    Ok((
        Plan {
            src,
            date,
            rows,
            applied,
        },
        archive,
        data,
    ))
}

impl Plan {
    fn preview(&self) -> Value {
        let mut rows: Vec<_> = self.rows.iter().filter(|r| r.rating > 0).collect();
        rows.sort_by_key(|r| std::cmp::Reverse(r.rating));
        let options: Vec<_> = OPTIONS
            .iter()
            .map(|&(pct, _)| {
                let after: Vec<_> = rows.iter().map(|r| reduced(r.rating, pct)).collect();
                let changed = rows
                    .iter()
                    .zip(&after)
                    .filter(|(r, v)| r.rating != **v)
                    .count();
                json!({"percent":pct, "changed":changed, "after":after})
            })
            .collect();
        let names: Vec<_> = rows
            .iter()
            .map(|r| json!({"name":r.name,"before":r.rating}))
            .collect();
        json!({"source":self.src.name(),"date":self.date,"size":self.src.size,
            "applied":self.applied, "nations":names,
            "options":if self.applied == 0 {options} else {vec![]}})
    }

    fn create(&self, percent: u16, dest: &Path) -> Result<()> {
        let expected = OPTIONS
            .iter()
            .find(|opt| opt.0 == percent)
            .context("지원하지 않는 감소율")?
            .1;
        ensure!(
            self.applied == 0,
            "이미 조정된 유소년 평점입니다. 중복 적용하지 않습니다"
        );
        let (fresh, mut archive, mut data) = load(Source::read(&self.src.path)?)?;
        ensure!(
            self == &fresh,
            "미리 본 저장본이 바뀌었습니다. 다시 미리 보세요"
        );
        for row in &self.rows {
            data[row.at..row.at + 2].copy_from_slice(&reduced(row.rating, percent).to_le_bytes());
        }
        ensure!(
            signature(&nations(&data)?) == expected,
            "변경 후 유소년 평점 대조 실패"
        );
        savecopy::create(&self.src, &mut archive, &data, dest)
    }
}

fn latest() -> Result<Source> {
    Source::latest(&crate::documents()?).context("games 폴더에 로컬 세이브가 없습니다")
}

#[derive(Deserialize)]
#[serde(tag = "youth", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Preview {},
    Copy { ticket: u64, percent: u16 },
}

#[derive(Default)]
pub struct Session {
    pending: Option<(u64, Plan)>,
}

impl Session {
    pub fn handle(&mut self, request: Request) -> Result<Value> {
        let pending = self.pending.take();
        match request {
            Request::Preview {} => {
                let plan = load(latest()?)?.0;
                let ticket = crate::now();
                let preview = plan.preview();
                self.pending = Some((ticket, plan));
                Ok(json!({"preview":preview,"ticket":ticket}))
            }
            Request::Copy { ticket, percent } => {
                let (id, plan) = pending.context("먼저 미리 보세요")?;
                ensure!(
                    ticket == id && latest()? == plan.src,
                    "최신 저장본이 바뀌었습니다. 다시 미리 보세요"
                );
                let dir = plan
                    .src
                    .path
                    .parent()
                    .context("저장 폴더 없음")?
                    .join("Companion");
                let file = format!("Youth-{percent}-{}-{ticket}.fm", plan.date);
                fs::create_dir_all(&dir)?;
                plan.create(percent, &dir.join(&file))?;
                Ok(json!({"file":file}))
            }
        }
    }
}

pub fn command(args: &[String]) -> Result<()> {
    let src = |path: &str| Source::read(Path::new(path));
    match args {
        [flag] if flag == "--youth-preview" => println!("{}", load(latest()?)?.0.preview()),
        [flag, path] if flag == "--youth-preview" => println!("{}", load(src(path)?)?.0.preview()),
        [flag, pct, path, dest] if flag == "--youth-copy" => {
            load(src(path)?)?.0.create(pct.parse()?, Path::new(dest))?;
            println!("{dest}");
        }
        _ => bail!("--youth-preview [원본.fm] 또는 --youth-copy <10|20|30|50> 원본.fm 새사본.fm"),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(ordinal: u32, rating: u16, uid: u32) -> Vec<u8> {
        let mut data = rating.to_le_bytes().to_vec();
        data.resize(77, 0);
        data.push(20);
        data.extend([0; 80]);
        data.extend([0, 0]);
        data.extend(1u32.to_le_bytes());
        data.extend([0; 12]);
        data.extend(1u32.to_le_bytes());
        for name in ["테스트", "Example"] {
            data.extend((name.len() as u32).to_le_bytes());
            data.extend(name.as_bytes());
        }
        data.extend([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        data.extend(ordinal.to_le_bytes());
        data.extend(uid.to_le_bytes());
        data.extend(uid.to_le_bytes());
        data
    }

    #[test]
    fn nation_requires_complete_matching_identity() {
        let mut bytes = record(2, 137, 99);
        let (r, end) = nation(&bytes, 0, 2).unwrap();
        assert_eq!(end, bytes.len());
        assert_eq!((r.name.as_str(), r.uid, r.rating), ("테스트", 99, 137));
        for n in 0..bytes.len() {
            assert!(nation(&bytes[..n], 0, 2).is_none());
        }
        assert!(nation(&bytes, 0, 3).is_none());
        *bytes.last_mut().unwrap() = 1;
        assert!(nation(&bytes, 0, 2).is_none());
        assert!(nation(&record(0, 201, 1), 0, 0).is_none());
        assert!(nations(&bytes).is_err());
    }

    #[test]
    fn table_requires_every_ordinal_and_one_start() {
        let mut b = b"\xab\x07\xac\x07\xaa\x07".to_vec();
        for i in 0..NATIONS as u32 {
            b.extend(record(i, 120, i + 5));
            b.extend([0; 8]);
        }
        let rows = nations(&b).unwrap();
        assert_eq!(rows.len(), NATIONS);
        assert_ne!(signature(&rows), BASE);
        let mut duplicate = b.clone();
        duplicate.extend(&b);
        assert!(nations(&duplicate).is_err());
        b.truncate(rows.last().unwrap().at);
        assert!(nations(&b).is_err());
    }

    #[test]
    fn rating_floor_rounding_and_one_shot_requests() {
        assert_eq!(reduced(0, 50), 0);
        assert_eq!(reduced(1, 50), 1);
        assert_eq!(reduced(155, 30), 109);
        for pct in OPTIONS.map(|v| v.0) {
            for rating in 1..=200 {
                assert!((1..=rating).contains(&reduced(rating, pct)));
            }
        }
        assert!(serde_json::from_str::<Request>(r#"{"youth":"preview","path":"other"}"#).is_err());
        assert!(
            serde_json::from_str::<Request>(
                r#"{"youth":"copy","ticket":3,"percent":20,"dest":"other"}"#
            )
            .is_err()
        );
        let mut session = Session::default();
        assert!(
            session
                .handle(Request::Copy {
                    ticket: 3,
                    percent: 20
                })
                .is_err()
        );
        let plan = Plan {
            src: Source {
                path: "test.fm".into(),
                modified: 1,
                size: 1,
            },
            date: "2026-01-01".into(),
            rows: vec![Nation {
                at: 0,
                uid: 8,
                name: "A".into(),
                rating: 140,
            }],
            applied: 20,
        };
        assert_eq!(plan.preview()["options"], json!([]));
        assert!(
            plan.create(20, Path::new("copy.fm"))
                .unwrap_err()
                .to_string()
                .contains("중복")
        );
        assert!(
            plan.create(99, Path::new("copy.fm"))
                .unwrap_err()
                .to_string()
                .contains("감소율")
        );
    }
}
