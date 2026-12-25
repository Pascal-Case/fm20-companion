use crate::savegame::Snapshot;
use crate::{Update, squad::Squad};
use anyhow::{Result, ensure};
use std::{path::Path, sync::mpsc::Receiver};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::{Dwm::*, Gdi::*},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW},
            Controls::*,
            WindowsAndMessaging::*,
        },
    },
    core::{HSTRING, PCWSTR, PWSTR, w},
};

pub fn app_icon(instance: HINSTANCE) -> HICON {
    // WindowsResource::set_icon gives the multi-size icon group resource ID 1.
    unsafe { LoadIconW(Some(instance), PCWSTR(1 as _)).unwrap_or_default() }
}

#[test]
fn executable_contains_the_window_icon() -> windows::core::Result<()> {
    let instance = HINSTANCE(unsafe { GetModuleHandleW(None)? }.0);
    assert!(!app_icon(instance).0.is_null());
    Ok(())
}

pub fn style_title_bar(hwnd: HWND) {
    unsafe {
        let mut contrast = HIGHCONTRASTW {
            cbSize: size_of::<HIGHCONTRASTW>() as u32,
            ..Default::default()
        };
        if SystemParametersInfoW(
            SPI_GETHIGHCONTRAST,
            contrast.cbSize,
            Some((&raw mut contrast).cast()),
            Default::default(),
        )
        .is_err()
            || contrast.dwFlags.contains(HCF_HIGHCONTRASTON)
        {
            return;
        }

        // Keep the native caption and controls. Older Windows versions can
        // support dark mode without supporting the explicit COLORREFs (BGR).
        for (attribute, value) in [
            (DWMWA_USE_IMMERSIVE_DARK_MODE, 1u32),
            (DWMWA_CAPTION_COLOR, 0x0022130a), // --base
            (DWMWA_TEXT_COLOR, 0x00f2e3d6),    // --text
        ] {
            let _ = DwmSetWindowAttribute(
                hwnd,
                attribute,
                (&raw const value).cast(),
                size_of_val(&value) as u32,
            );
        }
    }
}

unsafe extern "system" fn events(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    unsafe {
        if msg == WM_DESTROY {
            PostQuitMessage(0);
            return LRESULT(0);
        }
        if msg == WM_SIZE {
            let width = (lp.0 & 65535) as i32;
            let height = ((lp.0 >> 16) & 65535) as i32;
            for (id, y, h) in [
                (1, 18, 34),
                (2, 58, 26),
                (3, 90, 26),
                (8, 119, 26),
                (4, 151, 54),
                (5, 217, 24),
                (9, 244, 26),
                (6, 277, (height - 320).max(70)),
                (7, (height - 34).max(353), 24),
            ] {
                if let Ok(child) = GetDlgItem(Some(hwnd), id) {
                    let _ = MoveWindow(child, 20, y, (width - 40).max(200), h, true);
                }
            }
        }
        DefWindowProcW(hwnd, msg, wp, lp)
    }
}

fn send(hwnd: HWND, msg: u32, wp: usize, lp: isize) -> isize {
    unsafe { SendMessageW(hwnd, msg, Some(WPARAM(wp)), Some(LPARAM(lp))).0 }
}
fn label(hwnd: HWND, text: &str) {
    unsafe {
        let _ = SetWindowTextW(hwnd, &HSTRING::from(text));
    }
}
fn local_time(ms: Option<u64>) -> String {
    let Some(ms) = ms else { return "—".into() };
    let t = ms.saturating_add(11_644_473_600_000).saturating_mul(10_000);
    let ft = FILETIME {
        dwLowDateTime: t as u32,
        dwHighDateTime: (t >> 32) as u32,
    };
    let (mut utc, mut local) = (SYSTEMTIME::default(), SYSTEMTIME::default());
    unsafe {
        if windows::Win32::System::Time::FileTimeToSystemTime(&ft, &mut utc).is_err()
            || windows::Win32::System::Time::SystemTimeToTzSpecificLocalTime(None, &utc, &mut local)
                .is_err()
        {
            return "—".into();
        }
    }
    format!(
        "{:02}/{:02} {:02}:{:02}:{:02}",
        local.wMonth, local.wDay, local.wHour, local.wMinute, local.wSecond
    )
}

fn render(table: HWND, squad: &Squad, snapshot: Option<&Snapshot>, keys: &[&str]) {
    send(table, WM_SETREDRAW, 0, 0);
    send(table, LVM_DELETEALLITEMS, 0, 0);
    for (i, row) in squad.players.iter().enumerate() {
        let saved = snapshot.and_then(|s| match squad.save_uids.get(i) {
            Some(uid) => s.players.iter().find(|p| p.uid == *uid),
            None => s.find(&row["이름"]),
        });
        for (j, key) in keys.iter().enumerate() {
            let text = match *key {
                "저장 CA" => saved.map(|p| p.ca.to_string()),
                "저장 PA" => saved.map(|p| p.pa.to_string()),
                "직전 대비" => saved
                    .and_then(|p| p.previous_ca.map(|old| i32::from(p.ca) - i32::from(old)))
                    .map(|n| {
                        if n == 0 {
                            "·".into()
                        } else {
                            format!("{n:+}")
                        }
                    }),
                "HTML 대비" => saved
                    .and_then(|p| {
                        row.get("현재 기량")?
                            .parse::<i32>()
                            .ok()
                            .map(|old| p.ca as i32 - old)
                    })
                    .map(|n| {
                        if n == 0 {
                            "·".into()
                        } else {
                            format!("{n:+}")
                        }
                    }),
                "선수 ID" => saved.map(|p| p.uid.to_string()),
                "HTML CA" => row.get("현재 기량").cloned(),
                "HTML PA" => row.get("잠재 기량").cloned(),
                _ => row.get(*key).cloned(),
            }
            .unwrap_or_else(|| "—".into());
            let mut wide: Vec<_> = text.encode_utf16().chain([0]).collect();
            let mut cell = LVITEMW {
                mask: LVIF_TEXT,
                iItem: i as i32,
                iSubItem: j as i32,
                pszText: PWSTR(wide.as_mut_ptr()),
                ..Default::default()
            };
            send(
                table,
                if j == 0 {
                    LVM_INSERTITEMW
                } else {
                    LVM_SETITEMW
                },
                0,
                &mut cell as *mut _ as isize,
            );
        }
    }
    send(table, WM_SETREDRAW, 1, 0);
    unsafe {
        let _ = InvalidateRect(Some(table), None, true);
    }
}

pub fn show(rx: Receiver<Update>, dir: &Path) -> Result<()> {
    unsafe {
        InitCommonControls();
        let instance = HINSTANCE(GetModuleHandleW(None)?.0);
        let class = w!("FM20CompanionWindow");
        let wc = WNDCLASSW {
            lpszClassName: class,
            hInstance: instance,
            lpfnWndProc: Some(events),
            hIcon: app_icon(instance),
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            hbrBackground: GetSysColorBrush(COLOR_WINDOW),
            ..Default::default()
        };
        ensure!(RegisterClassW(&wc) != 0, "창 등록 실패");
        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE::default(),
            class,
            w!("FM20 Companion · 기본 창"),
            WS_OVERLAPPEDWINDOW,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            1130,
            780,
            None,
            None,
            Some(instance),
            None,
        )?;
        style_title_bar(hwnd);
        let font = |size, weight| {
            CreateFontW(
                size,
                0,
                0,
                0,
                weight,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY,
                0,
                w!("맑은 고딕"),
            )
        };
        let normal = font(-15, 400);
        let heading = font(-23, 700);
        let child = |id: usize, kind: PCWSTR, style: u32, text: PCWSTR| {
            let h = CreateWindowExW(
                WINDOW_EX_STYLE::default(),
                kind,
                text,
                WS_CHILD | WS_VISIBLE | WINDOW_STYLE(style),
                0,
                0,
                0,
                0,
                Some(hwnd),
                Some(HMENU(id as *mut _)),
                Some(instance),
                None,
            )?;
            send(
                h,
                WM_SETFONT,
                if id == 1 { heading } else { normal }.0 as usize,
                1,
            );
            windows::core::Result::Ok(h)
        };
        child(
            1,
            w!("STATIC"),
            0,
            w!("FM20   /   경기와 선수단    ·    읽기 전용"),
        )?;
        let status = child(2, w!("STATIC"), 0, w!("FM2020 연결 중…"))?;
        let summary = child(
            3,
            w!("STATIC"),
            0,
            w!("시간과 점수는 화면에서 인식한 추정값입니다."),
        )?;
        let raw = child(
            4,
            w!("EDIT"),
            (ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL) as u32 | WS_VSCROLL.0 | WS_BORDER.0,
            w!(""),
        )?;
        let source = child(5, w!("STATIC"), 0, w!("선수단 HTML 내보내기 대기 중"))?;
        let fixture = child(8, w!("STATIC"), 0, w!("마지막 경기  —"))?;
        let archive = child(9, w!("STATIC"), 0, w!("세이브 확인 중…"))?;
        let list = child(
            6,
            WC_LISTVIEWW,
            LVS_REPORT | LVS_SHOWSELALWAYS | LVS_NOSORTHEADER | WS_BORDER.0,
            w!(""),
        )?;
        let footer = child(7, w!("STATIC"), 0, w!(""))?;
        label(
            footer,
            &format!(
                "v{}     ·     저장 위치   {}     ·     창을 닫으면 수집이 종료됩니다.",
                env!("CARGO_PKG_VERSION"),
                dir.display()
            ),
        );
        send(
            list,
            LVM_SETEXTENDEDLISTVIEWSTYLE,
            0,
            (LVS_EX_FULLROWSELECT | LVS_EX_DOUBLEBUFFER) as isize,
        );
        let keys = [
            "이름",
            "포지션",
            "저장 CA",
            "직전 대비",
            "HTML 대비",
            "저장 PA",
            "HTML CA",
            "HTML PA",
            "나이",
            "체/경",
            "경기",
            "골",
            "도움",
            "평균평점",
            "사기",
            "국적",
            "상태",
            "성격",
            "만료",
            "급료",
            "선택한 포지션",
            "출전 시간 만족도",
            "계약금",
            "세계 명성",
            "홈그로운 상태",
            "확정일",
            "선수 ID",
        ];
        let widths = [
            188, 134, 80, 84, 94, 80, 86, 86, 50, 60, 55, 46, 50, 74, 85, 60, 75, 170, 165, 135,
            125, 155, 130, 120, 260, 120, 130,
        ];
        for (i, key) in keys.iter().enumerate() {
            let mut text: Vec<_> = key.encode_utf16().chain([0]).collect();
            let mut col = LVCOLUMNW {
                mask: LVCF_TEXT | LVCF_WIDTH,
                cx: widths[i],
                pszText: PWSTR(text.as_mut_ptr()),
                ..Default::default()
            };
            send(list, LVM_INSERTCOLUMNW, i, &mut col as *mut _ as isize);
        }
        let mut rect = RECT::default();
        GetClientRect(hwnd, &mut rect)?;
        send(
            hwnd,
            WM_SIZE,
            0,
            ((rect.bottom << 16) | rect.right) as isize,
        );
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        SetTimer(Some(hwnd), 1, 400, None);
        let mut msg = MSG::default();
        let mut last_text = String::new();
        let mut base = String::from("명단 대기");
        let mut saved = String::new();
        let mut last = crate::now();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            if msg.message == WM_TIMER {
                if crate::current_state("collecting", last, crate::now()) == "stale" {
                    label(status, "갱신 중단 · 아래는 마지막 관측값입니다");
                }
                loop {
                    let update = match rx.try_recv() {
                        Ok(v) => v,
                        Err(std::sync::mpsc::TryRecvError::Empty) => break,
                        Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                            label(status, "수집 종료 · 저장 폴더와 연결 상태를 확인하세요");
                            break;
                        }
                    };
                    let r = update.reading;
                    last = r.sampled_unix_ms;
                    let src = r.sources;
                    label(
                        status,
                        &format!(
                            "{}     ·     마지막 화면 확인  {}     ·     OCR {}줄     ·     처리 {}",
                            r.status,
                            local_time(r.last_success_unix_ms),
                            r.lines.len(),
                            r.capture_to_ocr_ms
                                .map(|ms| format!("{ms} ms"))
                                .unwrap_or_else(|| "—".into())
                        ),
                    );
                    let data = r.screen.unwrap_or_default();
                    let kind = match data.kind {
                        "pre_match" => "경기 전",
                        "playing" => "경기 중",
                        "finished" => "경기 종료",
                        "half_time" => "하프타임",
                        "paused" => "일시 정지",
                        "schedule" => "일정",
                        "saving" => "저장 중",
                        "squad" => "선수단",
                        "tactics" => "전술",
                        "replay" => "리플레이",
                        "extra_time" => "연장전",
                        "penalties" => "승부차기",
                        _ => "화면 인식",
                    };
                    label(
                        summary,
                        &format!(
                            "{}     날짜  {}      점수  {}      시계  {}      명단 대조 {}명      {}",
                            kind,
                            data.game_date.as_deref().unwrap_or("—"),
                            data.score_candidate.as_deref().unwrap_or("—"),
                            data.clock_candidate.as_deref().unwrap_or("—"),
                            data.visible_players.len(),
                            data.stats.join("  ")
                        ),
                    );
                    label(
                        fixture,
                        &format!("최근 경기     {}", r.last_match.as_deref().unwrap_or("—")),
                    );
                    let text = r
                        .lines
                        .iter()
                        .map(|l| l.text.as_str())
                        .collect::<Vec<_>>()
                        .join("     ");
                    if text != last_text && !(text.is_empty() && data.board.is_some()) {
                        label(raw, &text);
                        last_text = text
                    }
                    if let Some(crate::Table {
                        squad,
                        save: snapshot,
                        ..
                    }) = update.table
                    {
                        render(list, &squad, snapshot.as_ref(), &keys);
                        let mode = if squad.save_uids.is_empty() {
                            "HTML"
                        } else {
                            "세이브 자동"
                        };
                        base = format!("{mode} {}명   ·   {}", squad.players.len(), squad.source);
                        saved = snapshot
                            .map(|s| {
                                format!(
                                    "{}명 일치   ·   HTML 대비 CA 차이 {}명   ·   PA 차이 {}명",
                                    s.players.len(),
                                    s.ca_differences,
                                    s.pa_differences
                                )
                            })
                            .unwrap_or_default();
                    }
                    label(
                        source,
                        &format!(
                            "{base}   ·   수정 {}   ·   가져옴 {}   ·   일반 열은 HTML 기준   {}",
                            local_time(src.html_modified_unix_ms),
                            local_time(src.html_imported_unix_ms),
                            src.html_warning.unwrap_or_default()
                        ),
                    );
                    label(
                        archive,
                        &format!(
                            "세이브   {}   ·   {}   {}   {}",
                            src.save_status,
                            local_time(src.save_modified_unix_ms),
                            src.save_file.as_deref().unwrap_or(""),
                            saved
                        ),
                    );
                }
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let _ = DeleteObject(normal.into());
        let _ = DeleteObject(heading.into());
        Ok(())
    }
}
