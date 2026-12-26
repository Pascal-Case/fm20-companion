//! Opt-in local renderer. No commands, filenames or file content come from the WebView.
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc::{self, Sender, SyncSender},
};

#[derive(Deserialize)]
struct Installed {
    year: u16,
    stamp: u64,
    count: u32,
    sponsor: String,
}

fn preview(root: &Path, raw: &[u8]) -> Option<Value> {
    let state: Installed = serde_json::from_slice(raw).ok()?;
    if !(2117..=2500).contains(&state.year)
        || !matches!(state.sponsor.as_str(), "samsung" | "yokohama")
    {
        return None;
    }
    let dir = root.join("seasons").join(state.year.to_string());
    let mut budget = 3 * 1024 * 1024;
    let images = ["home.png", "away.png", "third.png"]
        .map(|name| crate::logos::png(&dir.join(name), 1024 * 1024, &mut budget));
    if images.iter().any(Option::is_none) {
        return None;
    }
    Some(
        json!({"year":state.year,"stamp":state.stamp,"count":state.count,
                "sponsor":state.sponsor,"images":images}),
    )
}

pub fn watch(dir: &Path, results: Sender<Value>) -> SyncSender<()> {
    let (tx, rx) = mpsc::sync_channel(1);
    let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) else {
        return tx;
    };
    let root = dir.join("ChelseaKits");
    if dir != local.join("FM20Companion") || !root.join("registration.json").is_file() {
        return tx;
    }
    let Ok(folder) = crate::documents() else {
        return tx;
    };
    let program = local.join("Programs/FM20KitStudio");
    let data = dir.to_owned();
    std::thread::spawn(move || {
        let mut previous = None;
        while rx.recv().is_ok() {
            let stamp = fs::metadata(data.join("save_squad.json"))
                .and_then(|m| m.modified())
                .ok();
            if previous.is_some() && previous == stamp {
                continue;
            }
            let output = Command::new(program.join("node.exe"))
                .arg("--no-warnings")
                .arg(program.join("sync.cjs"))
                .arg("--sync")
                .arg(&data)
                .arg(&folder)
                .current_dir(&program)
                .env_remove("NODE_OPTIONS")
                .env_remove("NODE_PATH")
                .env_remove("OPENAI_API_KEY")
                .creation_flags(0x08000000)
                .stdin(Stdio::null())
                .output();
            let value = output.ok().filter(|r| r.status.success()).and_then(|r| {
                previous = stamp;
                preview(&root, &r.stdout)
            });
            if results.send(json!({"kit_studio":value})).is_err() {
                break;
            }
        }
    });
    tx
}
