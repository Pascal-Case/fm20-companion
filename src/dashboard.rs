//! The UI is embedded and receives typed JSON. No TCP server, remote page,
//! shell commands or WebView host objects are exposed.
use crate::{Update, fonts, savegame::youth, sources::Sources, training_view};
use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    path::Path,
    sync::mpsc::{self, Receiver},
};
use webview2_com::{
    CreateCoreWebView2ControllerCompletedHandler, CreateCoreWebView2EnvironmentCompletedHandler,
    Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler,
};
use windows::{
    Win32::{
        Foundation::*,
        System::{Com::*, LibraryLoader::GetModuleHandleW},
        UI::{HiDpi::*, WindowsAndMessaging::*},
    },
    core::{HSTRING, PCWSTR, w},
};

fn document() -> String {
    include_str!("../web/index.html")
        .replace("/*STYLE*/", include_str!("../web/style.css"))
        .replace("/*ANALYSIS*/", include_str!("../web/analysis.js"))
        .replace("/*SEASON*/", include_str!("../web/season.js"))
        .replace("/*RECORDS*/", include_str!("../web/records.js"))
        .replace("/*RECORDS_VIEW*/", include_str!("../web/records-view.js"))
        .replace("/*RECORDS_STYLE*/", include_str!("../web/records.css"))
        .replace("/*SEASON_VIEW*/", include_str!("../web/season-view.js"))
        .replace("/*SEASON_STYLE*/", include_str!("../web/season.css"))
        .replace("/*FONTS*/", include_str!("../web/fonts.js"))
        .replace("/*YOUTH*/", include_str!("../web/youth.js"))
        .replace("/*TRAINING_STYLE*/", include_str!("../web/training.css"))
        .replace("/*TRAINING*/", include_str!("../web/training.js"))
        .replace(
            "/*SOCIAL_STYLE*/",
            concat!(
                include_str!("../web/social.css"),
                "\n",
                include_str!("../web/community.css")
            ),
        )
        .replace(
            "/*SOCIAL*/",
            concat!(
                include_str!("../web/social-settings.js"),
                "\n",
                include_str!("../web/community.js"),
                "\n",
                include_str!("../web/social.js")
            ),
        )
        .replace("/*WORLD_STYLE*/", include_str!("../web/world.css"))
        .replace(
            "/*WORLD_TRAINING*/",
            include_str!("../web/world-training.js"),
        )
        .replace("/*WORLD_DRILLS*/", include_str!("../web/world-drills.js"))
        .replace("/*WORLD_BRIDGE*/", include_str!("../web/world-bridge.js"))
        .replace("/*WORLD_SCENE*/", include_str!("../web/world-scene.js"))
        .replace("/*WORLD*/", include_str!("../web/world.js"))
        .replace("/*REPLAY*/", include_str!("../web/replay.js"))
        .replace("/*MATCHDAY_STYLE*/", include_str!("../web/matchday.css"))
        .replace("/*MATCHDAY*/", include_str!("../web/matchday.js"))
        .replace("/*REMATCH_STYLE*/", include_str!("../web/rematch.css"))
        .replace("/*REMATCH*/", include_str!("../web/rematch.js"))
        .replace("/*APP*/", include_str!("../web/app.js"))
        .replace("/*VERSION*/", env!("CARGO_PKG_VERSION"))
        .replace(
            "/*STADIUM*/",
            &STANDARD.encode(include_bytes!("../web/stadium.jpg")),
        )
}

// Keep the images out of WebView2's size-limited NavigateToString document.
// This payload contains only bundled art and the fictional local accounts.
fn world_assets() -> serde_json::Value {
    serde_json::json!({"world": {
        "cobham": STANDARD.encode(include_bytes!("../web/world-cobham.webp")),
        "bridge": STANDARD.encode(include_bytes!("../web/world-bridge.webp")),
        "bus": STANDARD.encode(include_bytes!("../web/world-bus.webp")),
        "fans": crate::social::world_profiles()
    }})
}

// Export never copies raw OCR lines, internal candidates or personal file paths.
pub fn export(dir: &Path) -> Result<()> {
    let s = Sources::open(dir);
    let squad = s
        .current()
        .ok_or_else(|| anyhow::anyhow!("내보낼 명단이 없습니다"))?;
    let logos = crate::documents()
        .map(|folder| crate::logos::load(&folder, s.snapshot.as_ref()))
        .unwrap_or_default();
    let mut data =
        serde_json::json!({"static":true, "squad":squad, "save":s.snapshot,"logos":logos});
    if let Some(o) = data["squad"].as_object_mut() {
        o.remove("source");
    }
    if let Some(o) = data["save"].as_object_mut() {
        o.remove("source");
        o.remove("baseline");
        o.remove("tactical_settings");
        o.remove("management");
        o.remove("departures");
        if let Some(matches) = o
            .get_mut("history")
            .and_then(|h| h["matches"].as_array_mut())
        {
            for game in matches.iter_mut().filter_map(|g| g.as_object_mut()) {
                game.remove("recorded_preset");
                if let Some(sides) = game.get_mut("formations").and_then(|v| v.as_array_mut()) {
                    for side in sides.iter_mut().filter_map(|v| v.as_object_mut()) {
                        side.remove("preset_candidates");
                        side.remove("team_orders");
                        side.remove("no_orders");
                        side.remove("cut");
                        side.remove("clock");
                        side.remove("missing_period_records");
                        if let Some(changes) =
                            side.get_mut("changes").and_then(|v| v.as_array_mut())
                        {
                            for change in changes.iter_mut().filter_map(|v| v.as_object_mut()) {
                                change.remove("tick");
                            }
                        }
                    }
                }
                game.remove("shot_events");
                game.remove("chance_events");
                if let Some(goals) = game.get_mut("goals").and_then(|v| v.as_array_mut()) {
                    for goal in goals.iter_mut().filter_map(|g| g.as_object_mut()) {
                        goal.remove("path");
                        goal.remove("event_tick");
                        goal.remove("scorer_uid");
                    }
                }
                game.remove("preset_matches_opening");
                for key in ["sides", "lineup"] {
                    if let Some(rows) = game.get_mut(key).and_then(|r| r.as_array_mut()) {
                        for row in rows.iter_mut().filter_map(|r| r.as_object_mut()) {
                            row.remove("detail");
                            row.remove("starting_slot");
                            row.remove("last_slot");
                        }
                    }
                }
            }
        }
        if let Some(rows) = o.get_mut("players").and_then(|v| v.as_array_mut()) {
            rows.retain(|p| {
                if squad.save_uids.is_empty() {
                    p["identity"]["baseline"].as_bool() != Some(false)
                } else {
                    p["uid"]
                        .as_u64()
                        .is_some_and(|id| squad.save_uids.iter().any(|&n| u64::from(n) == id))
                }
            });
            for p in rows.iter_mut().filter_map(|v| v.as_object_mut()) {
                p.remove("birth_day");
                p.remove("identity");
                p.remove("profile");
                p.remove("condition_candidate");
                p.remove("sharpness_candidate");
                p.remove("management");
            }
        }
    }
    let raw = serde_json::to_string(&data)?
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026");
    let html = document().replace(
        "/*REPORT*/",
        &format!("receive({});receive({raw})", world_assets()),
    );
    let tmp = dir.join(format!("export-{}.tmp", std::process::id()));
    std::fs::write(&tmp, html)?;
    std::fs::rename(tmp, dir.join("analysis.html"))?;
    Ok(())
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        if msg == WM_CLOSE {
            PostQuitMessage(0);
            return LRESULT(0);
        }
        if msg == WM_GETMINMAXINFO && l.0 != 0 {
            let info = &mut *(l.0 as *mut MINMAXINFO);
            info.ptMinTrackSize = POINT { x: 760, y: 540 };
            return LRESULT(0);
        }
        DefWindowProcW(hwnd, msg, w, l)
    }
}
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}
struct Window(HWND);
impl Drop for Window {
    fn drop(&mut self) {
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

fn create_controller(parent: HWND, dir: &Path) -> Result<ICoreWebView2Controller> {
    let profile = HSTRING::from(dir.join("WebView2").as_os_str());
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &profile, None, &handler)
                .map_err(Into::into)
        }),
        Box::new(move |hr, env| {
            hr?;
            let _ = tx.send(env);
            Ok(())
        }),
    )?;
    let env = rx
        .recv()?
        .ok_or_else(|| anyhow::anyhow!("WebView2 실행 환경 없음"))?;
    let (tx, rx) = mpsc::channel();
    CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
        Box::new(move |handler| unsafe {
            env.CreateCoreWebView2Controller(parent, &handler)
                .map_err(Into::into)
        }),
        Box::new(move |hr, c| {
            hr?;
            let _ = tx.send(c);
            Ok(())
        }),
    )?;
    rx.recv()?
        .ok_or_else(|| anyhow::anyhow!("WebView2 창을 만들 수 없습니다"))
}
fn send(web: &ICoreWebView2, data: &impl serde::Serialize) -> Result<()> {
    let json = serde_json::to_string(data)?;
    unsafe { web.PostWebMessageAsJson(&HSTRING::from(json))? }
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum Request {
    Portrait(crate::faces::Request),
    Youth(youth::Request),
    Training(training_view::Request),
    Season(crate::analysis::Request),
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplaceRoster {
    replace_roster: u64,
}

// The embedded page can send a font choice or a typed request.
// It cannot supply file paths or patch locations.
fn settings_bridge(
    web: &ICoreWebView2,
    dir: &Path,
    requests: mpsc::SyncSender<Option<Request>>,
    social: mpsc::SyncSender<crate::social::Request>,
    roster: mpsc::SyncSender<u64>,
) -> Result<i64> {
    let families = fonts::installed();
    let selected = fonts::load(dir, &families);
    let initial = serde_json::json!({
        "font_options": families,
        "font_family": selected.font_family,
    });
    let folder = dir.to_owned();
    let handler = webview2_com::WebMessageReceivedEventHandler::create(Box::new(
        move |sender, args| {
            let (Some(sender), Some(args)) = (sender, args) else {
                return Ok(());
            };
            let mut origin = windows::core::PWSTR::null();
            let mut payload = windows::core::PWSTR::null();
            unsafe {
                args.Source(&mut origin)?;
                if webview2_com::take_pwstr(origin) != "about:blank" {
                    return Ok(());
                }
                args.WebMessageAsJson(&mut payload)?;
            }
            let json = webview2_com::take_pwstr(payload);
            if json == r#""world-art""# {
                let _ = send(&sender, &world_assets());
                return Ok(());
            }
            if let Ok(job) = serde_json::from_str::<crate::social::Request>(&json) {
                let id = job.id();
                if social.try_send(job).is_err() {
                    let _ = send(
                        &sender,
                        &serde_json::json!({"social":{
                            "id":id,"error":"이전 SNS 작업이 진행 중입니다. 잠시 후 다시 시도하세요."
                        }}),
                    );
                }
                return Ok(());
            }
            if let Ok(request) = serde_json::from_str::<ReplaceRoster>(&json) {
                if roster.try_send(request.replace_roster).is_err() {
                    let _ = send(&sender, &serde_json::json!({"roster_busy":true}));
                }
                return Ok(());
            }
            if let Ok(request) = serde_json::from_str::<Request>(&json) {
                let (channel, id) = match &request {
                    Request::Portrait(r) => {
                        if requests.try_send(Some(Request::Portrait(*r))).is_err() {
                            let _ = send(&sender, &r.reply(None));
                        }
                        return Ok(());
                    }
                    Request::Youth(_) => ("youth", None),
                    Request::Training(_) => ("training", None),
                    Request::Season(r) => ("season", Some(r.id())),
                };
                if requests.try_send(Some(request)).is_err() {
                    let mut reply = serde_json::json!({"error":"작업이 진행 중입니다. 잠시 후 다시 시도하세요."});
                    if let Some(id) = id {
                        reply["id"] = serde_json::json!(id);
                    }
                    let _ = send(&sender, &serde_json::json!({(channel):reply}));
                }
                return Ok(());
            }
            let Some(choice) = fonts::parse(&json, &families) else {
                return Ok(());
            };
            let saved = crate::save(&folder, fonts::FILE, &choice).is_ok();
            let _ = send(
                &sender,
                &serde_json::json!({"font_saved":saved,"font_family":choice.font_family}),
            );
            Ok(())
        },
    ));
    let mut token = 0;
    unsafe { web.add_WebMessageReceived(&handler, &mut token)? };
    send(web, &initial)?;
    Ok(token)
}

pub fn show(rx: &Receiver<Update>, dir: &Path, roster: mpsc::SyncSender<u64>) -> Result<()> {
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let _com = Apartment;
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let instance = HINSTANCE(GetModuleHandleW(None)?.0);
        let class = w!("FM20Analysis");
        let wclass = WNDCLASSW {
            lpszClassName: class,
            hInstance: instance,
            lpfnWndProc: Some(window_proc),
            hIcon: crate::ui::app_icon(instance),
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            ..Default::default()
        };
        ensure!(RegisterClassW(&wclass) != 0, "분석 창 등록 실패");
        let hwnd = CreateWindowExW(
            Default::default(),
            class,
            w!("FM20 Companion · 경기 분석과 선수단"),
            WS_OVERLAPPEDWINDOW,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            (GetSystemMetrics(SM_CXSCREEN) - 60).clamp(760, 1410),
            (GetSystemMetrics(SM_CYSCREEN) - 96).clamp(540, 925),
            None,
            None,
            Some(instance),
            None,
        )?;
        let _window = Window(hwnd);
        crate::ui::style_title_bar(hwnd);
        let controller = create_controller(hwnd, dir)?;
        let web = controller.CoreWebView2()?;
        let settings = web.Settings()?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetAreDefaultContextMenusEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetIsWebMessageEnabled(true)?;
        // Keep the FM window untouched. Mirror our own page's title in the taskbar.
        let title_changed =
            webview2_com::DocumentTitleChangedEventHandler::create(Box::new(move |sender, _| {
                if let Some(source) = sender {
                    let mut p = windows::core::PWSTR::null();
                    source.DocumentTitle(&mut p)?;
                    let title = webview2_com::take_pwstr(p);
                    if title.starts_with("FM20 Companion") {
                        let _ = SetWindowTextW(hwnd, &HSTRING::from(title));
                    }
                }
                Ok(())
            }));
        let mut title_token = 0;
        web.add_DocumentTitleChanged(&title_changed, &mut title_token)?;
        let (tx, ready) = mpsc::channel();
        let loaded = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            let mut ok = windows::core::BOOL::default();
            if let Some(v) = args {
                let _ = v.IsSuccess(&mut ok);
            }
            let _ = tx.send(ok.as_bool());
            Ok(())
        }));
        let mut token = 0;
        web.add_NavigationCompleted(&loaded, &mut token)?;
        let mut bounds = RECT::default();
        GetClientRect(hwnd, &mut bounds)?;
        controller.SetBounds(bounds)?;
        controller.SetIsVisible(true)?;
        web.NavigateToString(&HSTRING::from(document()))?;
        ensure!(webview2_com::wait_with_pump(ready)?, "분석 화면 로드 실패");
        web.remove_NavigationCompleted(token)?;
        // Repacking can take several seconds. Keep all file work off the
        // WebView thread, serialized and isolated from the collector.
        let (requests, jobs) = mpsc::sync_channel(4);
        let (results, replies) = mpsc::channel();
        // The feed stays available while the separate save watcher waits for OpenAI.
        let auto_social = crate::social::watch(dir, results.clone());
        let studio = crate::kits::watch(dir, results.clone());
        let social = crate::social::worker(dir, results.clone());
        let settings_token = settings_bridge(&web, dir, requests.clone(), social, roster)?;
        let data_dir = dir.to_path_buf();
        let graphics_folder = crate::documents().ok();
        let file_worker = std::thread::spawn(move || {
            let mut session = youth::Session::default();
            let mut faces = crate::faces::Pack::default();
            let interval = std::time::Duration::from_secs(5);
            let mut next = std::time::Instant::now();
            loop {
                if std::time::Instant::now() >= next {
                    if let Some(update) = graphics_folder
                        .as_deref()
                        .and_then(|path| faces.refresh(path))
                        && results.send(update).is_err()
                    {
                        break;
                    }
                    next = std::time::Instant::now() + interval;
                }
                let request = match jobs
                    .recv_timeout(next.saturating_duration_since(std::time::Instant::now()))
                {
                    Ok(Some(request)) => request,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    _ => break,
                };
                let result = match request {
                    Request::Portrait(r) => r.reply(Some(&faces)),
                    Request::Youth(request) => {
                        let reply = session
                            .handle(request)
                            .unwrap_or_else(|err| serde_json::json!({"error":format!("{err:#}")}));
                        serde_json::json!({"youth":reply})
                    }
                    Request::Training(request) => {
                        serde_json::json!({"training":request.handle(&data_dir)})
                    }
                    Request::Season(request) => {
                        serde_json::json!({"season":request.handle(&data_dir)})
                    }
                };
                if results.send(result).is_err() {
                    break;
                }
            }
        });
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        SetTimer(Some(hwnd), 1, 140, None);
        let mut visible = true;
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_TIMER && msg.hwnd == hwnd {
                let show = !IsIconic(hwnd).as_bool();
                if show != visible {
                    controller.SetIsVisible(show)?;
                    visible = show;
                }
                let mut rect = RECT::default();
                GetClientRect(hwnd, &mut rect)?;
                if visible && (bounds.right != rect.right || bounds.bottom != rect.bottom) {
                    controller.SetBounds(rect)?;
                    bounds = rect;
                }
                while let Ok(reply) = replies.try_recv() {
                    send(&web, &reply)?;
                }
                while let Ok(update) = rx.try_recv() {
                    if let Some(table) = update.table {
                        send(&web, &table)?;
                        if table.save.is_some() {
                            // A single wakeup is enough. The watcher reads the newest cache.
                            let _ = auto_social.try_send(());
                            let _ = studio.try_send(());
                        }
                    }
                    if let Some(trends) = update.trends {
                        send(&web, &serde_json::json!({"trends":trends}))?;
                    }
                    if let Some(records) = update.observed_history {
                        send(&web, &serde_json::json!({"observed_history":records}))?;
                    }
                    send(&web, &update.reading)?;
                }
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let _ = web.remove_WebMessageReceived(settings_token);
        let _ = web.remove_DocumentTitleChanged(title_token);
        let _ = controller.Close();
        let _ = requests.send(None);
        let _ = file_worker.join();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Load the exact embedded page without wiring a collector, API or user profile.
    #[test]
    #[ignore = "interactive Windows WebView2 runtime required"]
    fn social_settings_webview2() -> Result<()> {
        let dir = std::env::temp_dir().join(format!(
            "fm-social-webview-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir)?;
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let _com = Apartment;
            let hwnd = CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                w!("SNS QA"),
                WS_OVERLAPPEDWINDOW,
                0,
                0,
                1300,
                860,
                None,
                None,
                None,
                None,
            )?;
            let _window = Window(hwnd);
            let controller = create_controller(hwnd, &dir)?;
            let web = controller.CoreWebView2()?;
            let script = r#"<script>
            try {
              page='social'
              save={imported_unix_ms:7,club_id:1,source:'test.fm'}
              render()
              const community={fixture:5,official:true,topics:[{uid:1,name:'푸스코',title:'전반에 벌써 교체?',before:'아스날전 38분',fact:'13′·22′ 득점 → 28′ 교체'}],
                opinions:[{index:0,stance:1,turnout:11,up:8}],primary:0,popular:true,meme:'compare',
                visitors:[{name:'노팅엄 목도리',handle:'stand_forest',text:'우리 수비가 고생했네.'}]}
              Social.receive({id:1,version:2,threads:[{
                event:{key:'2117-10-16-m-5-8-4-1',date:'2117-10-16',club:'첼시',game:{opponent:'노팅엄 포레스트',competition:'리그',scored:4,conceded:1},players:[]},
                local:{caption:'원정 승리',posts:[{author:'deckchair',text:'해트트릭 하려면 몇 분 안에 해야 돼?'}]},edition:{community}
              }],fans:[{role:'legend',name:'테리',handle:'blue_terry',voice:'수비'},{role:'fan',name:'접이식 의자',handle:'deckchair',voice:'선발'}],settings:{active:160,people:12,depth:3,rivals:15,recall:30,arguments:45,accounts:{}}})
              const stream=document.querySelector('.so-stream')
              if(stream.scrollWidth>stream.clientWidth+1||!stream.querySelector('#cm-meme')||!stream.textContent.includes('인기글'))throw Error('match card')
              document.querySelector('[data-cm-seat=away]').focus()
              document.querySelector('[data-cm-seat=away]').click()
              if(!document.querySelector('.cm-guest')||document.activeElement.dataset.cmSeat!=='away')throw Error('away stand')
              document.querySelector('[data-cm-seat=home]').click()
              document.querySelector('[data-so-settings]').click()
              const nav=document.querySelector('[data-sp-tab=tone]')
              nav.click()
              const d=document.querySelector('dialog[open]')
              const rect=d.getBoundingClientRect()
              document.title=rect.left>=0 && rect.right<=innerWidth+1 && rect.bottom<=innerHeight+1 &&
                d.querySelector('[data-pref=legend_heat]') && document.activeElement?.dataset.spTab==='tone' ? 'SNS verified' : 'layout or focus error'
            } catch(e){document.title=String(e)}
            </script></body>"#;
            let html = document().replace("</body>", script);
            for width in [1280, 390] {
                let (tx, ready) = mpsc::channel();
                let handler = NavigationCompletedEventHandler::create(Box::new(move |_, _| {
                    let _ = tx.send(());
                    Ok(())
                }));
                let mut token = 0;
                web.add_NavigationCompleted(&handler, &mut token)?;
                controller.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: width,
                    bottom: 800,
                })?;
                controller.SetIsVisible(true)?;
                web.NavigateToString(&HSTRING::from(&html))?;
                webview2_com::wait_with_pump(ready)?;
                web.remove_NavigationCompleted(token)?;
                let mut p = windows::core::PWSTR::null();
                web.DocumentTitle(&mut p)?;
                assert_eq!(webview2_com::take_pwstr(p), "SNS verified", "width {width}");
            }
            controller.Close()?;
        }
        let _ = std::fs::remove_dir_all(dir);
        Ok(())
    }

    #[test]
    fn accepts_only_typed_local_requests() {
        assert!(serde_json::from_str::<ReplaceRoster>(r#"{"replace_roster":17}"#).is_ok());
        assert!(serde_json::from_str::<ReplaceRoster>(r#"{"replace_roster":"x.html"}"#).is_err());
        assert!(
            serde_json::from_str::<ReplaceRoster>(r#"{"replace_roster":17,"path":"x"}"#).is_err()
        );
        for request in [
            serde_json::json!({"youth":"preview"}),
            serde_json::json!({"training":"list"}),
            serde_json::json!({"season":"list","id":1}),
            serde_json::json!({"season":"preview","file":"테스트.fm","id":2}),
            serde_json::json!({"training":"preview","file":"테스트.fm","id":2}),
            serde_json::json!({"training":"store","scope":"1/테스트.fm",
                "prefs":{"labels":{"203":"훈련"},"notes":[],"references":{},"exceptions":{}}}),
        ] {
            assert!(serde_json::from_str::<Request>(&request.to_string()).is_ok());
        }
        assert!(serde_json::from_str::<Request>(r#"{"training":"list","path":"x"}"#).is_err());
        assert!(
            serde_json::from_str::<Request>(r#"{"season":"preview","file":"x","id":1,"path":"x"}"#)
                .is_err()
        );
    }

    #[test]
    fn export_embeds_analysis_and_omits_source_names() -> Result<()> {
        let dir = std::env::temp_dir().join(format!(
            "fm20-export-test-{}-{}",
            std::process::id(),
            crate::now()
        ));
        std::fs::create_dir(&dir)?;
        let roster = serde_json::json!({
            "source":"test-roster.html", "file_modified_unix_ms":1,
            "players":[{"이름":"<Blue & Green>", "포지션":"ST", "현재 기량":"90", "잠재 기량":"110"}]
        });
        let snapshot = serde_json::json!({
            "source":"test-career.fm", "baseline":"test-roster.html", "baseline_modified_unix_ms":1,
            "management":{"schema":5,"recovery_table_read":true,"injury_history_table_read":true,
                "training_error":"private parser error","complaints_available":false,"training":{"weeks":[],"groups":{"added_units":[],
                "mentoring":[{"id":1,"name":"private group","members":[]}]}}},
            "players":[{"uid":1,"name":"Public name","team_id":1,"birth_year":2000,"ca":80,"pa":99,
                "condition_candidate":1000,"sharpness_candidate":1500,
                "management":{"condition_raw_hint":1500,"sharpness_raw_hint":1000,"fatigue_raw_hint":-5,
                    "training_satisfaction_hint":{"score_raw":-30,"grade_hint":"매우 만족","reason_code_raw":52,
                        "reason_hint":"private reason","state_raw":0,"modifier_raw":-10},
                    "medical":{"history":[{"type_code":2,"start":"2023-07-01","days":7}]}},
                "identity":{"full_name":"private full name","baseline":true,"linked_teams":[1],"relation":"first_team"},
                "profile":{"positions":{},"attributes":{},"trait_bits":[33],"trait_hints":{"33":"private trait"}}}],
            "unmatched":[], "year":2024, "day_code":1, "file_modified_unix_ms":2,
            "source_size":1, "imported_unix_ms":3, "ca_differences":0, "pa_differences":0
        });
        std::fs::write(dir.join("squad.json"), roster.to_string())?;
        std::fs::write(dir.join("save_squad.json"), snapshot.to_string())?;
        let cached = serde_json::to_value(Sources::open(&dir).snapshot)?;
        let hint = &cached["players"][0]["management"]["training_satisfaction_hint"];
        assert_eq!(hint["grade_hint"], "무난");
        assert_eq!(hint["complaint_hint"], "past");
        export(&dir)?;
        let html = std::fs::read_to_string(dir.join("analysis.html"))?;
        for file in ["squad.json", "save_squad.json", "analysis.html"] {
            std::fs::remove_file(dir.join(file))?;
        }
        std::fs::remove_dir(dir)?;
        assert!(html.contains(include_str!("../web/analysis.js")));
        assert!(html.contains(include_str!("../web/season.js")));
        assert!(html.contains(include_str!("../web/season-view.js")));
        assert!(html.contains(include_str!("../web/season.css")));
        assert!(html.contains("data:image/jpeg;base64,/9j/"));
        assert!(!html.contains("/*STADIUM*/"));
        assert!(html.contains(include_str!("../web/world-scene.js")));
        assert!(html.contains(include_str!("../web/world-training.js")));
        assert!(html.contains(include_str!("../web/world-drills.js")));
        assert!(html.contains(include_str!("../web/world-bridge.js")));
        assert!(html.contains(include_str!("../web/world.js")));
        assert!(html.contains(include_str!("../web/world.css")));
        assert!(html.contains(r#""bridge":"UklGR"#));
        assert!(html.contains(r#""cobham":"UklGR"#));
        assert!(html.contains(r#""bus":"UklGR"#));
        assert!(html.contains(include_str!("../web/fonts.js")));
        assert!(html.contains(include_str!("../web/training.js")));
        assert!(html.contains(include_str!("../web/training.css")));
        assert!(html.contains(include_str!("../web/replay.js")));
        assert!(html.contains(include_str!("../web/matchday.js")));
        assert!(html.contains(include_str!("../web/matchday.css")));
        assert!(html.contains(include_str!("../web/rematch.js")));
        assert!(html.contains(include_str!("../web/rematch.css")));
        assert!(html.contains(concat!("FM20 Companion ", env!("CARGO_PKG_VERSION"))));
        assert!(!html.contains("/*VERSION*/"));
        assert!(!html.contains("private reason"));
        assert!(!html.contains(r#""complaint_hint":"#));
        assert!(!html.contains(r#""font_options":"#));
        assert!(html.contains(r#""day_code":1"#));
        assert!(html.contains(r"\u003cBlue \u0026 Green\u003e"));
        assert!(!html.contains("test-roster.html"));
        assert!(!html.contains("test-career.fm"));
        assert!(html.contains("Public name"));
        assert!(!html.contains("private full name"));
        assert!(!html.contains("private trait"));
        assert!(!html.contains("private group"));
        assert!(!html.contains("private parser error"));
        assert!(!html.contains(r#""fatigue_raw_hint":"#));
        assert!(!html.contains(r#""medical":"#));
        assert!(!html.contains("/*REPORT*/"));
        Ok(())
    }
}
