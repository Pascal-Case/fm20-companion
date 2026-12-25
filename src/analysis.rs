//! Explicit reads never publish to the collector, its comparison cache or history.
use crate::{
    fixtures,
    savegame::{self, Snapshot, Source},
    squad,
};
use anyhow::{Context, Result, bail, ensure};
use std::{fs, io::Write, path::Path};

pub fn read(dir: &Path, folder: &Path, src: &Source) -> Result<Snapshot> {
    let mut last = anyhow::anyhow!("기준 선수단 HTML 없음");
    // FM exports may have been moved. Revalidate the collector's roster against
    // the requested save before falling back to the available HTML files.
    let cached = crate::sources::cached_squad(dir);
    if let Some(base) = &cached {
        let window = fixtures::Window::load(dir, &src.name())?;
        match savegame::read(src, base, window) {
            Ok(snapshot) if snapshot.club_id.is_some() => return Ok(snapshot),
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
                return Ok(snapshot);
            }
            Ok(_) => last = anyhow::anyhow!("구단 식별 불가"),
            Err(error) => last = error,
        }
    }
    Err(last)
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
    fn protects_collection_and_existing_files() {
        for path in [
            "my.fm",
            "current.JSON",
            "SAvE_squad.json",
            "x.fm:export.json",
            "training.json",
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
