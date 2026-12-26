use anyhow::{Result, ensure};
use scraper::{Html, Selector};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Debug, Serialize, serde::Deserialize, Clone)]
pub struct Squad {
    pub source: String,
    pub players: Vec<BTreeMap<String, String>>,
    #[serde(default)]
    pub file_modified_unix_ms: u64,
    #[serde(default)]
    pub imported_unix_ms: u64,
    #[serde(default)]
    pub date_hint: Option<String>,
    /// Present only on a projected squad. One save UID per row, including namesakes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub save_uids: Vec<u32>,
}

fn parse(html: &str) -> Result<Vec<BTreeMap<String, String>>> {
    ensure!(
        html.to_ascii_lowercase().contains("</table>"),
        "표가 저장되는 중입니다"
    );
    let doc = Html::parse_document(html);
    let table = Selector::parse("table").unwrap();
    let row = Selector::parse("tr").unwrap();
    let cells = Selector::parse("th,td").unwrap();
    for t in doc.select(&table) {
        let mut rows = t.select(&row).map(|r| {
            r.select(&cells)
                .map(|cell| cell.text().collect::<String>().trim().to_string())
                .collect::<Vec<_>>()
        });
        let Some(header) = rows.next() else { continue };
        if !["이름", "포지션", "현재 기량", "잠재 기량"]
            .iter()
            .all(|key| header.iter().any(|s| s == key))
        {
            continue;
        }
        let mut players = Vec::new();
        for values in rows {
            if values.iter().all(String::is_empty) {
                continue;
            }
            ensure!(values.len() == header.len(), "선수단 열 불일치");
            let player = header
                .iter()
                .cloned()
                .zip(values)
                .collect::<BTreeMap<_, _>>();
            ensure!(!player["이름"].is_empty(), "선수 이름 없음");
            players.push(player);
        }
        ensure!(!players.is_empty(), "선수단 비어 있음");
        return Ok(players);
    }
    anyhow::bail!("현재 기량과 잠재 기량이 포함된 선수단 표가 필요합니다")
}

pub type Stamp = (SystemTime, PathBuf);
pub fn exports(folder: &Path) -> Vec<Stamp> {
    let mut files: Vec<_> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let p = entry.path();
            let ext = p.extension()?.to_str()?.to_ascii_lowercase();
            let meta = entry.metadata().ok()?;
            if !matches!(ext.as_str(), "html" | "htm") || !meta.is_file() || meta.len() > 16_000_000
            {
                return None;
            }
            Some((meta.modified().ok()?, p))
        })
        .collect();
    files.sort_unstable_by(|a, b| b.cmp(a));
    files
}
pub fn load(path: &Path) -> Result<Squad> {
    let players = parse(&fs::read_to_string(path)?)?;
    let source = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let date_hint = source
        .split(|c: char| !c.is_ascii_digit())
        .find(|s| s.len() == 8 && s.starts_with('2'))
        .map(|s| format!("{}-{}-{}", &s[..4], &s[4..6], &s[6..]));
    Ok(Squad {
        source,
        players,
        date_hint,
        save_uids: vec![],
        file_modified_unix_ms: crate::millis(path.metadata()?.modified()?),
        imported_unix_ms: crate::now(),
    })
}

pub fn key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    const HTML: &str = "<table><tr><th>이름<th>잠재 기량<th>포지션<th>현재 기량<tr><td>예시 &amp; Blue<td>150<td>ST<td>120</table>";
    #[test]
    fn accepts_reordered_columns() {
        let rows = parse(HTML).unwrap();
        assert_eq!(rows[0]["이름"], "예시 & Blue");
        assert_eq!(rows[0]["현재 기량"], "120");
    }
    #[test]
    fn rejects_unrelated_and_partial() {
        assert!(parse(&HTML.replace("현재 기량", "급료")).is_err());
        assert!(parse(HTML.trim_end_matches("</table>")).is_err());
        assert!(parse(&HTML.replace("<td>120", "")).is_err());
    }
}
