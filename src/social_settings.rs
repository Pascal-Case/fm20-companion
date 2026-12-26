//! Career-local preferences. These never carry credentials or cause generation.
use super::*;
use rusqlite::OptionalExtension;
use std::collections::BTreeMap;

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub(super) struct Profile {
    pub off: bool,
    pub name: String,
    pub voice: String,
    pub interest: String,
    pub topic: String,
    pub often: bool,
    pub heat: Option<u8>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Settings {
    pub active: u8,
    pub people: u8,
    pub depth: u8,
    pub rivals: u8,
    pub arguments: u8,
    pub recall: u8,
    pub fan_heat: u8,
    pub press_heat: u8,
    pub legend_heat: u8,
    pub spicy: u8,
    pub legends: u8,
    pub catchup: u8,
    pub catchup_ai: bool,
    pub second: bool,
    pub matches: u8,
    pub training: u8,
    pub moves: u8,
    pub lineup: u8,
    pub pressure: u8,
    pub rumours: u8,
    pub memes: u8,
    pub(super) accounts: BTreeMap<String, Profile>,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            active: accounts::FAN_COUNT as u8,
            people: 12,
            depth: 3,
            rivals: 15,
            arguments: 45,
            recall: 30,
            fan_heat: 2,
            press_heat: 0,
            legend_heat: 1,
            spicy: 30,
            legends: 2,
            catchup: 0,
            catchup_ai: true,
            second: false,
            matches: 2,
            training: 2,
            moves: 2,
            lineup: 2,
            pressure: 2,
            rumours: 2,
            memes: 2,
            accounts: BTreeMap::new(),
        }
    }
}

pub(super) fn hash(key: &str) -> usize {
    key.bytes()
        .fold(5381usize, |v, b| v.wrapping_mul(33) ^ usize::from(b))
}
pub(super) fn chelsea(save: &Snapshot) -> bool {
    save.history
        .iter()
        .flat_map(|h| &h.matches)
        .filter(|f| {
            f.us < 2
                && Some(f.sides[f.us].id)
                    == save
                        .club_id
                        .or_else(|| save.history.as_ref().map(|h| h.team_id))
        })
        .any(|f| match f.sides[f.us].club_uid {
            Some(uid) => uid == 630,
            None => matches!(
                f.sides[f.us].name.trim().to_lowercase().as_str(),
                "첼시" | "chelsea" | "chelsea fc"
            ),
        })
}

impl Settings {
    fn validate(&self) -> Result<()> {
        ensure!(
            usize::from(self.active) <= accounts::FAN_COUNT
                && self.people <= 30
                && self.depth <= 5
                && self.rivals <= 50
                && self.spicy <= 100
                && self.arguments <= 100
                && self.recall <= 100
                && self.fan_heat <= 4
                && self.press_heat <= 4
                && self.legend_heat <= 4
                && self.legends <= 2
                && self.catchup <= 2
                && [
                    self.matches,
                    self.training,
                    self.moves,
                    self.lineup,
                    self.pressure,
                    self.rumours,
                    self.memes
                ]
                .iter()
                .all(|v| *v <= 3),
            "SNS 설정 범위를 확인해 주세요."
        );
        for (h, p) in &self.accounts {
            ensure!(
                accounts::find(h).is_some() && p.heat.is_none_or(|n| n <= 4),
                "알 수 없는 계정 설정입니다."
            );
            for (s, max) in [
                (&p.name, 24),
                (&p.voice, 100),
                (&p.interest, 45),
                (&p.topic, 45),
            ] {
                ensure!(
                    s.chars().count() <= max
                        && !s.chars().any(char::is_control)
                        && !s.contains("sk-")
                        && !s.contains("://"),
                    "프로필 길이와 내용을 확인해 주세요."
                );
            }
        }
        Ok(())
    }
    pub(super) fn enabled(&self, h: &str) -> bool {
        !self.accounts.get(h).is_some_and(|p| p.off)
    }
    pub(super) fn name<'a>(&'a self, f: &'a Fan) -> &'a str {
        self.accounts
            .get(f.handle)
            .map(|p| p.name.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(f.name)
    }
    pub(super) fn voice(&self, f: &Fan) -> String {
        let Some(p) = self.accounts.get(f.handle) else {
            return f.voice.to_owned();
        };
        let mut text = if p.voice.trim().is_empty() {
            f.voice.into()
        } else {
            p.voice.clone()
        };
        for v in [&p.interest, &p.topic] {
            if !v.trim().is_empty() {
                text.push_str(&format!(" · 관심 {v}"));
            }
        }
        text
    }
    pub(super) fn heat(&self, f: &Fan, key: &str) -> u8 {
        if hash(&format!("{key}/heat/{}", f.handle)) % 100 >= self.spicy as usize {
            return 0;
        }
        self.accounts
            .get(f.handle)
            .and_then(|p| p.heat)
            .unwrap_or(match f.role {
                "press" => self.press_heat,
                "legend" => self.legend_heat,
                _ => self.fan_heat,
            })
    }
    pub(super) fn pool(&self) -> Vec<&'static Fan> {
        let mut fans: Vec<_> = FANS
            .iter()
            .filter(|f| matches!(f.role, "fan" | "rival") && self.enabled(f.handle))
            .collect();
        fans.sort_by_key(|f| {
            (
                !self.accounts.get(f.handle).is_some_and(|a| a.often),
                hash(f.handle),
            )
        });
        fans.truncate(self.active as usize);
        fans
    }
    fn roster(&self) -> Vec<Value> {
        self.pool()
            .into_iter()
            .filter(|f| f.role == "fan")
            .chain(
                FANS.iter()
                    .filter(|f| f.role == "press" && self.enabled(f.handle)),
            )
            .map(|f| json!({"role":f.role,"name":self.name(f),"handle":f.handle}))
            .collect()
    }
    pub(super) fn profiles(&self, blues: bool) -> Vec<Value> {
        let mut all = accounts::profiles();
        all.retain(|f| blues || f["role"] != "legend");
        for v in &mut all {
            if let Some(f) = v["handle"].as_str().and_then(accounts::find) {
                v["original"] = json!(f.name);
                v["name"] = json!(self.name(f));
                v["voice"] = json!(self.voice(f));
                v["base_voice"] = json!(f.voice);
            }
        }
        all
    }
    pub(super) fn frequency(&self, e: &Event) -> u8 {
        match &e.story {
            Some(news::Story::Lineup { .. }) => self.lineup,
            Some(news::Story::Rumour { .. }) => self.rumours,
            Some(news::Story::Manager { .. }) => self.pressure,
            None if e.game.is_some() => self.matches,
            None if e.transfer.is_some() => self.moves,
            None => self.training,
        }
    }
}
pub(super) fn load(db: &Connection, scope: &str) -> Result<Settings> {
    if !db.table_exists(None, "social_settings")? {
        return Ok(Settings::default());
    }
    let raw: Option<String> = db
        .query_row(
            "SELECT body FROM social_settings WHERE scope=?",
            [scope],
            |r| r.get(0),
        )
        .optional()?;
    let cfg: Settings = raw
        .map(|s| serde_json::from_str(&s))
        .transpose()?
        .unwrap_or_default();
    cfg.validate()?;
    Ok(cfg)
}
fn read_preferences(dir: &Path, scope: &str) -> Option<Settings> {
    let db = Connection::open_with_flags(
        dir.join("social.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .ok()?;
    let body: String = db
        .query_row(
            "SELECT body FROM social_settings WHERE scope=?",
            [scope],
            |r| r.get(0),
        )
        .ok()?;
    let cfg: Settings = serde_json::from_str(&body).ok()?;
    cfg.validate().ok()?;
    Some(cfg)
}
pub(crate) fn world_roster(dir: &Path, s: &Snapshot) -> Option<Vec<Value>> {
    let scope = crate::terraces::archive_scope(dir, s).ok()??;
    Some(read_preferences(dir, &scope)?.roster())
}
pub(crate) fn supporters(dir: &Path, scope: &str) -> BTreeMap<String, String> {
    let cfg = read_preferences(dir, scope).unwrap_or_default();
    cfg.pool()
        .into_iter()
        .filter(|f| f.role == "fan")
        .map(|f| (f.handle.to_owned(), cfg.name(f).to_owned()))
        .collect()
}
pub(super) fn write(dir: &Path, s: &Snapshot, branch: i64, cfg: &Settings) -> Result<Value> {
    cfg.validate()?;
    let (scope, version) = crate::terraces::archive_version(dir, s)?
        .context("경력 확인 후 설정을 저장할 수 있습니다.")?;
    ensure!(
        version == branch,
        "저장본이 바뀌었습니다. 새로 고쳐 주세요."
    );
    let db = Connection::open(dir.join("social.sqlite3"))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS social_settings(scope TEXT PRIMARY KEY,body TEXT NOT NULL)",
    )?;
    db.execute("INSERT INTO social_settings VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET body=excluded.body",
        params![scope,serde_json::to_string(cfg)?])?;
    Ok(json!({"saved":true,"settings":cfg,"fans":cfg.profiles(chelsea(s)),"roster":cfg.roster()}))
}
