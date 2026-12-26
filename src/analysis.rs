//! Explicit reads never publish to the collector, its comparison cache or history.
use crate::{
    fixtures,
    savegame::{self, Snapshot, Source},
    squad,
};
use anyhow::{Context, Result, bail, ensure};
use std::{fs, io::Write, path::Path};

pub fn read(dir: &Path, folder: &Path, src: &Source) -> Result<Snapshot> {
    read_with_squad(dir, folder, src).map(|(snapshot, _)| snapshot)
}

fn read_with_squad(dir: &Path, folder: &Path, src: &Source) -> Result<(Snapshot, squad::Squad)> {
    let mut last = anyhow::anyhow!("기준 선수단 HTML 없음");
    // FM exports may have been moved. Revalidate the collector's roster against
    // the requested save before falling back to the available HTML files.
    let collection = crate::sources::Sources::open(dir);
    let cached = collection.squad;
    if let Some(base) = &cached {
        let window = fixtures::Window::load(dir, &src.name())?;
        let tracker = collection
            .snapshot
            .as_ref()
            .and_then(savegame::roster::Tracker::new);
        let result = savegame::read_tracked(src, base, window, tracker.as_ref());
        // A deliberately selected historical file may predate the tracked roster.
        let result = if tracker.is_some() && result.is_err() {
            savegame::read(src, base, fixtures::Window::load(dir, &src.name())?)
        } else {
            result
        };
        match result {
            Ok(snapshot) if snapshot.club_id.is_some() => {
                let squad =
                    savegame::roster::project(base, &snapshot).unwrap_or_else(|| base.clone());
                return Ok((snapshot, squad));
            }
            Ok(_) => last = anyhow::anyhow!("구단 식별 불가"),
            Err(error) => last = error,
        }
    }
    for (stamp, path) in squad::exports(folder) {
        if cached.as_ref().is_some_and(|s| {
            crate::millis(stamp) == s.file_modified_unix_ms
                && path.file_name().is_some_and(|n| n == s.source.as_str())
        }) {
            continue;
        }
        let Ok(base) = squad::load(&path) else {
            continue;
        };
        let window = fixtures::Window::load(dir, &src.name())?;
        match savegame::read(src, &base, window) {
            Ok(snapshot) if snapshot.club_id.is_some() => {
                ensure!(
                    path.metadata()?.modified()? == stamp,
                    "기준 명단 변경 · 다시 시도하세요"
                );
                let squad = savegame::roster::project(&base, &snapshot).unwrap_or(base);
                return Ok((snapshot, squad));
            }
            Ok(_) => last = anyhow::anyhow!("구단 식별 불가"),
            Err(error) => last = error,
        }
    }
    Err(last)
}

const GOALS: &str = "season_goals.json";
type Goals = std::collections::BTreeMap<String, [u16; 2]>;

fn goals(dir: &Path) -> Result<Goals> {
    match fs::read(dir.join(GOALS)) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).context("시즌 목표 파일 형식 오류")?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Goals::new()),
        Err(e) => Err(e.into()),
    }
}

#[derive(serde::Deserialize)]
#[serde(tag = "season", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    List {
        id: u32,
    },
    Preview {
        id: u32,
        file: String,
    },
    Goal {
        id: u32,
        key: String,
        target: [u16; 2],
    },
}

impl Request {
    pub fn id(&self) -> u32 {
        match self {
            Self::List { id } | Self::Preview { id, .. } | Self::Goal { id, .. } => *id,
        }
    }

    pub fn handle(self, dir: &Path) -> serde_json::Value {
        use serde_json::json;
        let id = self.id();
        let read = || -> Result<serde_json::Value> {
            match self {
                Self::Goal { key, target, .. } => {
                    ensure!(
                        !key.is_empty()
                            && key.len() <= 2048
                            && (1..=9999).contains(&target[0])
                            && (1..=999).contains(&target[1]),
                        "시즌 목표 범위 오류"
                    );
                    let mut records = goals(dir)?;
                    records.insert(key, target);
                    crate::save(dir, GOALS, &records)?;
                    Ok(json!({"id":id,"stored":true}))
                }
                Self::List { .. } => {
                    let mut files = Source::available(&crate::documents()?)?;
                    files.sort_by_key(|s| std::cmp::Reverse(s.modified));
                    let mut reply =
                        json!({"id":id,"files":files.iter().map(Source::name).collect::<Vec<_>>()});
                    match goals(dir) {
                        Ok(targets) => reply["goals"] = json!(targets),
                        Err(e) => reply["goal_error"] = json!(e.to_string()),
                    }
                    Ok(reply)
                }
                Self::Preview { file, .. } => {
                    let folder = crate::documents()?;
                    let files = Source::available(&folder)?;
                    let src = files
                        .iter()
                        .find(|s| s.name() == file)
                        .context("선택한 저장본을 찾지 못했습니다")?;
                    let (mut snapshot, base) = read_with_squad(dir, &folder, src)?;
                    // Pair the preview with the very roster that matched this file.
                    // Never publish this snapshot to the collector or history DB.
                    snapshot.management = None;
                    snapshot.tactical_settings = None;
                    Ok(json!({"id":id,"save":snapshot,"squad":base}))
                }
            }
        };
        read().unwrap_or_else(|e| json!({"id":id,"error":format!("{e:#}")}))
    }
}

fn validate_output(path: &Path) -> Result<()> {
    let name = path
        .file_name()
        .context("결과 파일 이름 필요")?
        .to_string_lossy()
        .to_lowercase();
    ensure!(
        name.ends_with(".json") && !name.contains(':'),
        "결과 파일은 .json이어야 합니다"
    );
    ensure!(
        !matches!(
            name.as_str(),
            "squad.json"
                | "save_squad.json"
                | "previous_save_squad.json"
                | "current.json"
                | "appearance.json"
                | "training.json"
                | "social_moves.json"
                | GOALS
                | "last_match.json"
                | "history_from.json"
        ),
        "수집기 전용 파일 이름입니다"
    );
    ensure!(
        !path.try_exists()?,
        "결과 파일이 이미 있습니다. 새 이름을 지정하세요"
    );
    Ok(())
}

pub fn command(dir: &Path, folder: &Path, args: &[String]) -> Result<()> {
    let mut args = args.iter().map(String::as_str).peekable();
    ensure!(
        args.next() == Some("--analyze-save"),
        "--analyze-save [파일.fm] [--output 결과.json]"
    );
    let input = args.next_if(|arg| !arg.starts_with("--"));
    let output = match (args.next(), args.next(), args.next()) {
        (None, None, None) => None,
        (Some("--output"), Some(file), None) => {
            let path = Path::new(file);
            validate_output(path)?;
            Some(path)
        }
        _ => bail!("사용법 · --analyze-save [파일.fm] [--output 결과.json]"),
    };
    let source = match input {
        Some(file) => {
            let path = Path::new(file);
            ensure!(
                path.extension()
                    .is_some_and(|x| x.eq_ignore_ascii_case("fm")),
                "세이브는 .fm 파일이어야 합니다"
            );
            Source::read(path)?
        }
        None => Source::latest(folder).context("로컬 세이브 없음")?,
    };
    let snapshot = read(dir, folder, &source)?;
    if let Some(path) = output {
        let data = serde_json::to_vec_pretty(&snapshot)?;
        let mut file = fs::File::create_new(path)?;
        if let Err(error) = file.write_all(&data).and_then(|_| file.sync_all()) {
            drop(file);
            let _ = fs::remove_file(path);
            return Err(error.into());
        }
        println!("{}", path.display());
    } else {
        crate::save(dir, "save_analysis.json", &snapshot)?;
        println!("{}", dir.join("save_analysis.json").display());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn targets_survive_reload_and_invalid_files_are_never_overwritten() -> Result<()> {
        let dir =
            std::env::temp_dir().join(format!("fm-goals-{}-{}", std::process::id(), crate::now()));
        fs::create_dir(&dir)?;
        let set = |key: &str, n: u16| {
            Request::Goal {
                id: 1,
                key: key.into(),
                target: [190, n],
            }
            .handle(&dir)
        };
        assert!(set("a", 0)["error"].is_string());
        assert_eq!(set("a", 38)["stored"], true);
        assert_eq!(set("b", 42)["stored"], true);
        assert_eq!(goals(&dir)?["a"], [190, 38]);
        fs::write(dir.join(GOALS), b"broken")?;
        assert!(set("a", 40)["error"].is_string());
        assert_eq!(fs::read(dir.join(GOALS))?, b"broken");
        fs::remove_file(dir.join(GOALS))?;
        fs::remove_dir(dir)?;
        Ok(())
    }
    #[test]
    fn protects_collection_and_existing_files() {
        for path in [
            "my.fm",
            "current.JSON",
            "SAvE_squad.json",
            "x.fm:export.json",
            "training.json",
            "season_goals.json",
            "package.json",
        ] {
            assert!(validate_output(Path::new(path)).is_err());
        }
        let dir = std::env::temp_dir();
        let args = ["--analyze-save", "--output"].map(str::to_owned);
        assert!(command(&dir, &dir, &args).is_err());
        assert!(
            validate_output(&dir.join(format!("{}-{}.json", crate::now(), std::process::id())))
                .is_ok()
        );
    }
}
