//! FM20 20.4.4 national youth ratings. Only an explicit copy request writes a new save.
use super::{Archive, Source, database, num, open_source, savecopy, short, string, take, word};
use anyhow::{Context, Result, bail, ensure};
use memchr::memmem;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashSet, fs, path::Path};

#[path = "youth_2040.rs"]
mod youth_2040;
use youth_2040::DEFAULTS;

const NATIONS: usize = 251;
const MAX_REDUCTION: u16 = 50;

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

fn reduced(rating: u16, pct: u16) -> u16 {
    if rating == 0 {
        0
    } else {
        ((rating * (100 - pct) + 50) / 100).max(1)
    }
}

// Always match the complete ordered identities, including inactive nations.
// A matching set of ratings alone cannot establish which records are safe to edit.
fn verify_ids(rows: &[Nation]) -> Result<()> {
    ensure!(
        rows.iter().map(|r| r.uid).eq(DEFAULTS.iter().map(|v| v.0)),
        "지원하는 FM20 2040 국가 고유번호와 일치하지 않습니다"
    );
    Ok(())
}

fn applied(rows: &[Nation]) -> Option<u16> {
    (0..=MAX_REDUCTION).find(|&pct| {
        rows.iter()
            .zip(&DEFAULTS)
            .all(|(r, &(_, base))| r.rating == reduced(base, pct))
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    uid: u32,
    rating: u16,
}

#[derive(PartialEq, Eq)]
struct Plan {
    src: Source,
    date: String,
    rows: Vec<Nation>,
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
    verify_ids(&rows)?;
    ensure!(
        Source::read(&src.path)? == src,
        "저장 중입니다. 완료 후 다시 시도하세요"
    );
    Ok((Plan { src, date, rows }, archive, data))
}

impl Plan {
    fn editable(&self) -> bool {
        self.rows
            .iter()
            .zip(&DEFAULTS)
            .all(|(r, &(_, base))| (base == 0) == (r.rating == 0))
    }

    fn preview(&self) -> Value {
        let mut rows: Vec<_> = self.rows.iter().zip(&DEFAULTS).collect();
        rows.sort_by_key(|(r, _)| std::cmp::Reverse(r.rating));
        let active_count = rows.partition_point(|(r, _)| r.rating != 0);
        let as_json = |&(r, base): &(&Nation, &(u32, u16))| json!({"uid":r.uid, "name":r.name, "base":base.1, "before":r.rating});
        let (active, locked) = rows.split_at(active_count);
        let editable = self.editable();
        // Keep the original positive-only nations/options arrays aligned for CLI consumers.
        let options: Vec<_> = [10, 20, 30, 50]
            .into_iter()
            .filter(|_| editable)
            .map(|percent| {
                let after: Vec<_> = active
                    .iter()
                    .map(|(_, base)| reduced(base.1, percent))
                    .collect();
                let changed = rows
                    .iter()
                    .zip(&after)
                    .filter(|((r, _), v)| r.rating != **v)
                    .count();
                json!({"percent":percent, "changed":changed, "after":after})
            })
            .collect();
        json!({"source":self.src.name(),"date":self.date,"size":self.src.size,
            "applied":applied(&self.rows), "editable":editable,
            "nations":active.iter().map(as_json).collect::<Vec<_>>(),
            "locked":locked.iter().map(as_json).collect::<Vec<_>>(), "options":options})
    }

    // No percentage means "keep the current per-country values". Explicit 0
    // restores the verified defaults. Edits are absolute values, applied last.
    fn targets(&self, percent: Option<u16>, edits: &[Edit]) -> Result<Vec<u16>> {
        ensure!(
            self.editable(),
            "평점이 0인 국가 구성이 달라 조회만 가능합니다"
        );
        ensure!(
            percent.is_none_or(|p| p <= MAX_REDUCTION),
            "하향률은 0~50% 사이의 정수로 입력하세요"
        );
        ensure!(edits.len() <= NATIONS, "국가별 조정 항목이 너무 많습니다");
        let mut ratings: Vec<_> = self
            .rows
            .iter()
            .zip(&DEFAULTS)
            .map(|(r, &(_, base))| percent.map_or(r.rating, |pct| reduced(base, pct)))
            .collect();
        let mut seen = HashSet::new();
        for edit in edits {
            ensure!(seen.insert(edit.uid), "중복된 국가 고유번호입니다");
            let i = DEFAULTS
                .binary_search_by_key(&edit.uid, |d| d.0)
                .map_err(|_| anyhow::anyhow!("알 수 없는 국가 고유번호입니다"))?;
            ensure!(
                DEFAULTS[i].1 != 0,
                "기본 평점이 0인 항목은 조정할 수 없습니다"
            );
            ensure!(
                (1..=200).contains(&edit.rating),
                "개별 평점은 1~200 사이의 정수로 입력하세요"
            );
            ratings[i] = edit.rating;
        }
        ensure!(
            self.rows.iter().zip(&ratings).any(|(r, v)| r.rating != *v),
            "변경된 평점이 없습니다"
        );
        Ok(ratings)
    }

    fn patch(&mut self, data: &mut [u8], ratings: &[u16]) -> Result<()> {
        ensure!(ratings.len() == self.rows.len(), "조정 항목 수 불일치");
        for (row, &rating) in self.rows.iter_mut().zip(ratings) {
            if row.rating != rating {
                data[row.at..row.at + 2].copy_from_slice(&rating.to_le_bytes());
                row.rating = rating;
            }
        }
        ensure!(
            nations(data)? == self.rows,
            "변경 후 국가별 유소년 평점 대조 실패"
        );
        Ok(())
    }

    fn create(&self, percent: Option<u16>, edits: &[Edit], dest: &Path) -> Result<()> {
        let ratings = self.targets(percent, edits)?;
        let (mut fresh, mut archive, mut data) = load(Source::read(&self.src.path)?)?;
        ensure!(
            self == &fresh,
            "미리 본 저장본이 바뀌었습니다. 다시 미리 보세요"
        );
        fresh.patch(&mut data, &ratings)?;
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
    Copy {
        ticket: u64,
        percent: Option<u16>,
        #[serde(default)]
        edits: Vec<Edit>,
    },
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
            Request::Copy {
                ticket,
                percent,
                edits,
            } => {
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
                let label = match (percent, edits.is_empty()) {
                    (Some(0), true) => "Default".to_owned(),
                    (Some(pct), true) => pct.to_string(),
                    _ => "Custom".to_owned(),
                };
                let file = format!("Youth-{label}-{}-{ticket}.fm", plan.date);
                fs::create_dir_all(&dir)?;
                plan.create(percent, &edits, &dir.join(&file))?;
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
        [flag, pct, path, dest, rest @ ..] if flag == "--youth-copy" => {
            let percent = if pct == "current" {
                None
            } else {
                Some(pct.parse()?)
            };
            let edits = rest
                .iter()
                .map(|arg| {
                    let (uid, rating) = arg
                        .split_once('=')
                        .context("국가별 평점은 UID=점수 형식으로 입력하세요")?;
                    Ok(Edit {
                        uid: uid.parse()?,
                        rating: rating.parse()?,
                    })
                })
                .collect::<Result<Vec<_>>>()?;
            load(src(path)?)?
                .0
                .create(percent, &edits, Path::new(dest))?;
            println!("{dest}");
        }
        _ => bail!(
            "--youth-preview [원본.fm] 또는 --youth-copy <0~50|current> 원본.fm 새사본.fm [UID=점수 ...]"
        ),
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
        assert!(verify_ids(&rows).is_err());
        let mut duplicate = b.clone();
        duplicate.extend(&b);
        assert!(nations(&duplicate).is_err());
        b.truncate(rows.last().unwrap().at);
        assert!(nations(&b).is_err());
    }

    fn fixture(percent: u16) -> (Plan, Vec<u8>) {
        let mut data = b"\xab\x07\xac\x07\xaa\x07".to_vec();
        for (i, &(uid, base)) in DEFAULTS.iter().enumerate() {
            data.extend(record(i as u32, reduced(base, percent), uid));
            data.extend([0; 8]);
        }
        let rows = nations(&data).unwrap();
        verify_ids(&rows).unwrap();
        (
            Plan {
                src: Source {
                    path: "test.fm".into(),
                    modified: 1,
                    size: 1,
                },
                date: "2026-01-01".into(),
                rows,
            },
            data,
        )
    }

    #[test]
    fn defaults_reproduce_every_previously_supported_profile() {
        assert!(DEFAULTS.windows(2).all(|pair| pair[0].0 < pair[1].0));
        assert_eq!(DEFAULTS.iter().filter(|d| d.1 > 0).count(), 228);
        for (pct, expected) in [
            (0, 0x6d01_e243),
            (10, 0xee25_ad60),
            (20, 0x172f_4791),
            (30, 0xaa6e_fd39),
            (50, 0x76f3_e333),
        ] {
            let mut crc = flate2::Crc::new();
            for (uid, base) in DEFAULTS {
                crc.update(&uid.to_le_bytes());
                crc.update(&reduced(base, pct).to_le_bytes());
            }
            assert_eq!(crc.sum(), expected);
        }
        let (mut plan, _) = fixture(0);
        for pct in 0..=50 {
            for (row, &(_, base)) in plan.rows.iter_mut().zip(&DEFAULTS) {
                row.rating = reduced(base, pct);
            }
            assert_eq!(applied(&plan.rows), Some(pct));
        }
    }

    #[test]
    fn absolute_bulk_custom_and_reset_round_trip() -> Result<()> {
        let (mut plan, mut data) = fixture(20);
        let original = data.clone();
        let preview = plan.preview();
        assert_eq!(preview["applied"], 20);
        assert_eq!(preview["nations"].as_array().unwrap().len(), 228);
        assert_eq!(preview["locked"].as_array().unwrap().len(), 23);
        assert_eq!(preview["nations"][0]["base"], 163);
        assert_eq!(preview["nations"][0]["before"], 130);
        assert_eq!(preview["options"][2]["after"][0], 114);
        assert_eq!(preview["options"][2]["changed"], 209);
        let (uid, base) = DEFAULTS[0];
        let custom = plan.targets(None, &[Edit { uid, rating: 200 }])?;
        let at = plan.rows[0].at;
        plan.patch(&mut data, &custom)?;
        assert_eq!(plan.preview()["applied"], Value::Null);
        assert_eq!(data[at], 200);
        assert_eq!(&data[..at], &original[..at]);
        assert_eq!(&data[at + 1..], &original[at + 1..]);
        let mix = plan.targets(Some(27), &[Edit { uid, rating: 1 }])?;
        assert_eq!(mix[0], 1);
        assert_eq!(mix[1], reduced(DEFAULTS[1].1, 27));
        plan.patch(&mut data, &mix)?;
        let bulk = plan.targets(Some(30), &[])?;
        assert_eq!(bulk[0], reduced(base, 30));
        plan.patch(&mut data, &bulk)?;
        assert_eq!(applied(&plan.rows), Some(30));
        let restore = plan.targets(Some(0), &[])?;
        plan.patch(&mut data, &restore)?;
        assert_eq!(applied(&plan.rows), Some(0));
        let again = plan.targets(Some(20), &[])?;
        plan.patch(&mut data, &again)?;
        assert_eq!(original, data);
        Ok(())
    }

    #[test]
    fn reject_unknown_duplicate_inactive_out_of_range_and_unchanged() {
        let (mut plan, _) = fixture(20);
        let uid = DEFAULTS[0].0;
        let inactive = DEFAULTS.iter().position(|d| d.1 == 0).unwrap();
        let edit = |uid, rating| Edit { uid, rating };
        assert!(plan.targets(None, &[]).is_err());
        assert!(plan.targets(Some(20), &[]).is_err());
        assert!(plan.targets(Some(51), &[]).is_err());
        assert!(plan.targets(None, &[edit(uid, 1), edit(uid, 2)]).is_err());
        for bad in [
            edit(0, 20),
            edit(uid, 0),
            edit(uid, 201),
            edit(DEFAULTS[inactive].0, 2),
        ] {
            assert!(plan.targets(None, &[bad]).is_err());
        }
        plan.rows[inactive].rating = 1;
        assert_eq!(plan.preview()["editable"], false);
        assert!(plan.targets(Some(0), &[]).is_err());
        plan.rows[0].uid += 1;
        assert!(verify_ids(&plan.rows).is_err());
    }

    #[test]
    fn requests_cannot_set_paths_or_write_without_a_preview() {
        assert_eq!(reduced(0, 50), 0);
        assert_eq!(reduced(1, 50), 1);
        assert_eq!(reduced(155, 30), 109);
        for bad in [
            r#"{"youth":"preview","path":"other"}"#,
            r#"{"youth":"copy","ticket":3,"percent":20,"dest":"other"}"#,
            r#"{"youth":"copy","ticket":3,"edits":[{"uid":5,"rating":2,"at":9}]}"#,
            r#"{"youth":"copy","ticket":3,"percent":-1}"#,
        ] {
            assert!(serde_json::from_str::<Request>(bad).is_err());
        }
        let copy = || {
            serde_json::from_str::<Request>(
                r#"{"youth":"copy","ticket":3,"percent":null,"edits":[{"uid":5,"rating":2}]}"#,
            )
            .unwrap()
        };
        let mut session = Session::default();
        assert!(session.handle(copy()).is_err());
        session.pending = Some((1, fixture(20).0));
        assert!(session.handle(copy()).is_err());
        assert!(session.pending.is_none());
    }
}
