//! Training-only previews and annotations. The page never supplies a filesystem path.
use crate::{analysis, savegame::Source};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeMap, fs, path::Path};

const FILE: &str = "training.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Reference {
    start: String,
    sessions: [[u16; 3]; 7],
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    date: String,
    uid: u32,
    text: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    #[serde(default)]
    labels: BTreeMap<String, String>,
    references: BTreeMap<String, Reference>,
    exceptions: BTreeMap<String, String>,
    notes: Vec<Note>,
}

type Saved = BTreeMap<String, Preferences>;

fn load(dir: &Path) -> Result<Saved> {
    match fs::read(dir.join(FILE)) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes).context("훈련 설정 형식 오류")?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Saved::new()),
        Err(e) => Err(e.into()),
    }
}

#[derive(Deserialize)]
#[serde(tag = "training", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    List {},
    Preview { file: String, id: u32 },
    Store { scope: String, prefs: Preferences },
}

fn preview(dir: &Path, file: &str) -> Result<Value> {
    let folder = crate::documents()?;
    let src = Source::available(&folder)?
        .into_iter()
        .find(|s| s.name() == file)
        .context("선택한 저장본을 찾지 못했습니다")?;
    let snapshot = analysis::read(dir, &folder, &src)?;
    // Do not send full match events a second time just to show the club name.
    let club = snapshot
        .history
        .as_ref()
        .and_then(|h| h.matches.first())
        .map(|m| &m.sides[m.us].name);
    Ok(json!({
        "source":snapshot.source,"club_id":snapshot.club_id,"club":club,"baseline":snapshot.baseline,
        "imported_unix_ms":snapshot.imported_unix_ms,"file_modified_unix_ms":snapshot.file_modified_unix_ms,
        "management":snapshot.management,"players":snapshot.players
    }))
}

fn store(dir: &Path, scope: String, prefs: Preferences) -> Result<()> {
    ensure!(
        scope.len() <= 2048
            && prefs.notes.iter().all(|n| n.text.chars().count() <= 300)
            && prefs
                .labels
                .iter()
                .all(|(code, s)| code.parse::<u16>().is_ok()
                    && !s.trim().is_empty()
                    && s.chars().count() <= 32),
        "훈련 코드와 메모 길이를 확인하세요"
    );
    let mut data = load(dir)?;
    data.insert(scope, prefs);
    crate::save(dir, FILE, &data)
}

impl Request {
    pub fn handle(self, dir: &Path) -> Value {
        match self {
            Self::List {} => {
                let files = crate::documents().and_then(|folder| Source::available(&folder));
                let mut reply = json!({"kind":"list"});
                match files {
                    Ok(mut files) => {
                        files.sort_by_key(|s| std::cmp::Reverse(s.modified));
                        reply["files"] = json!(files.iter().map(Source::name).collect::<Vec<_>>());
                    }
                    Err(e) => {
                        reply["error"] = json!(format!("저장본 목록을 읽을 수 없습니다 · {e}"))
                    }
                }
                match load(dir) {
                    Ok(prefs) => reply["saved"] = json!(prefs),
                    Err(e) => reply["settings_error"] = json!(e.to_string()),
                }
                reply
            }
            Self::Preview { file, id } => match preview(dir, &file) {
                Ok(save) => json!({"kind":"preview","id":id,"save":save}),
                Err(e) => json!({"kind":"preview","id":id,"error":e.to_string()}),
            },
            Self::Store { scope, prefs } => match store(dir, scope.clone(), prefs) {
                Ok(()) => json!({"kind":"stored","scope":scope}),
                Err(e) => json!({"kind":"stored","scope":scope,"error":e.to_string()}),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preferences_are_local_and_preserve_separate_saves() -> Result<()> {
        let dir = std::env::temp_dir().join(format!(
            "fm-training-{}-{}",
            std::process::id(),
            crate::now()
        ));
        fs::create_dir(&dir)?;
        for key in ["1/first.fm", "1/second.fm"] {
            let request: Request = serde_json::from_value(json!({"training":"store","scope":key,
                "prefs":{"references":{"A":{"start":"2024-01-01","sessions":vec![[14,12,11];7]}},
                "exceptions":{},"notes":[{"date":"2024-01-01","uid":10,"text":"기록"}]}}))?;
            assert!(request.handle(&dir).get("error").is_none());
        }
        assert_eq!(load(&dir)?.len(), 2);
        fs::write(dir.join(FILE), "broken")?;
        assert!(load(&dir).is_err());
        fs::remove_file(dir.join(FILE))?;
        fs::remove_dir(dir)?;
        Ok(())
    }
}
