use anyhow::{Context, Result, bail, ensure};
use std::{
    path::Path,
    thread,
    time::{Duration, Instant},
};
use windows::{
    Globalization::Language,
    Graphics::{
        Capture::*,
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        Imaging::SoftwareBitmap,
    },
    Media::Ocr::OcrEngine,
    Win32::{
        Foundation::{CloseHandle, HMODULE, HWND},
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
        System::{
            Threading::*,
            WinRT::{
                Direct3D11::CreateDirect3D11DeviceFromDXGIDevice,
                Graphics::Capture::IGraphicsCaptureItemInterop, *,
            },
        },
        UI::WindowsAndMessaging::{FindWindowW, GetWindowThreadProcessId, IsIconic},
    },
    core::{HSTRING, Interface, PWSTR, factory, w},
};

pub struct Apartment(std::marker::PhantomData<*mut ()>);
impl Apartment {
    pub fn init() -> Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self(std::marker::PhantomData))
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

// Only accept the FM20 top-level window and verify the owning executable.
pub fn window() -> Result<HWND> {
    unsafe {
        let hwnd = FindWindowW(None, w!("Football Manager 2020")).context("FM2020 실행 대기 중")?;
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)?;
        let mut path = [0u16; 32768];
        let mut len = path.len() as u32;
        let result = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut len,
        );
        CloseHandle(process)?;
        result?;
        let image = String::from_utf16_lossy(&path[..len as usize]).to_lowercase();
        ensure!(
            Path::new(&image).ends_with(r"football manager 2020\fm.exe"),
            "FM2020 실행 경로 확인 필요"
        );
        ensure!(
            !IsIconic(hwnd).as_bool(),
            "FM2020 최소화 중 · 복원하면 자동 재개"
        );
        Ok(hwnd)
    }
}

pub struct Reader {
    hwnd: HWND,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    engine: OcrEngine,
    last_full: Option<Instant>,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, serde::Serialize, serde::Deserialize, Clone)]
pub struct Line {
    pub x: i32,
    pub y: i32,
    pub text: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Word {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub text: String,
}

pub struct Frame {
    pub lines: Vec<Line>,
    pub words: Vec<Word>,
    pub board: Option<crate::board::Board>,
    pub width: i32,
    pub height: i32,
    pub captured_ms: u64,
}

// A new candidate needs one more full read before resuming faster clock checks.
fn clock_only(
    board: Option<&crate::board::Board>,
    last_full: Option<Instant>,
    confirm: bool,
) -> bool {
    !confirm
        && board.is_some_and(|b| !b.shifted && !b.paused && b.clock.is_some())
        && last_full.is_some_and(|t| t.elapsed() < Duration::from_secs(3))
}

impl Reader {
    pub fn new() -> Result<Self> {
        let hwnd = window()?;
        let engine =
            OcrEngine::TryCreateFromLanguage(&Language::CreateLanguage(&HSTRING::from("ko-KR"))?)
                .context("Windows 한국어 OCR 언어 팩을 확인하세요")?;
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(hwnd)? };
        ensure!(window()? == hwnd, "FM2020 창 변경");
        let size = item.Size()?;
        let mut raw = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut raw),
                None,
                None,
            )?;
        }
        let dxgi: IDXGIDevice = raw.context("Direct3D 장치 없음")?.cast()?;
        let device: IDirect3DDevice =
            unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)?.cast()? };
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            1,
            size,
        )?;
        let session = pool.CreateCaptureSession(&item)?;
        let _ = session.SetIsCursorCaptureEnabled(false);
        let _ = session.SetMinUpdateInterval(windows::Foundation::TimeSpan {
            Duration: 5_000_000,
        });
        session.StartCapture()?;
        Ok(Self {
            hwnd,
            pool,
            session,
            engine,
            last_full: None,
            width: size.Width,
            height: size.Height,
        })
    }

    fn frame(&self) -> Result<SoftwareBitmap> {
        ensure!(window()? == self.hwnd, "FM2020 재연결 중");
        let start = Instant::now();
        let frame = loop {
            if let Ok(frame) = self.pool.TryGetNextFrame() {
                break frame;
            }
            if start.elapsed() > Duration::from_secs(2) {
                bail!("새 FM 화면 대기 중");
            }
            thread::sleep(Duration::from_millis(50));
        };
        let size = frame.ContentSize()?;
        ensure!(
            size.Width == self.width && size.Height == self.height,
            "창 크기 변경 · 재연결 중"
        );
        let bitmap = SoftwareBitmap::CreateCopyFromSurfaceAsync(&frame.Surface()?)?.join()?;
        frame.Close()?;
        Ok(bitmap)
    }

    pub fn read(
        &mut self,
        confirm: bool,
        known: &std::collections::HashSet<String>,
    ) -> Result<Frame> {
        let bitmap = self.frame()?;
        let captured_ms = crate::now();
        let board = crate::board::Top::from_bitmap(&bitmap)
            .ok()
            .and_then(|top| top.read(&self.engine, known));
        // Read the clock every pass and the rest of a playing screen less often.
        // FM can replace the clock with an end label without moving the score.
        if clock_only(board.as_ref(), self.last_full, confirm) {
            bitmap.Close()?;
            return Ok(Frame {
                board,
                lines: vec![],
                words: vec![],
                width: self.width,
                height: self.height,
                captured_ms,
            });
        }
        let result = self.engine.RecognizeAsync(&bitmap)?.join()?;
        // Even if a full OCR pass took several seconds, leave time for fast
        // score-only reads before attempting another full pass.
        self.last_full = Some(Instant::now());
        bitmap.Close()?;
        let mut lines = Vec::new();
        let mut tokens = Vec::new();
        for line in result.Lines()? {
            let words = line.Words()?;
            if words.Size()? == 0 {
                continue;
            }
            let rect = words.GetAt(0)?.BoundingRect()?;
            lines.push(Line {
                x: rect.X as i32,
                y: rect.Y as i32,
                text: line.Text()?.to_string(),
            });
            for word in words {
                let r = word.BoundingRect()?;
                tokens.push(Word {
                    x: r.X as i32,
                    y: r.Y as i32,
                    w: r.Width as i32,
                    h: r.Height as i32,
                    text: word.Text()?.to_string(),
                });
            }
        }
        Ok(Frame {
            board,
            lines,
            words: tokens,
            width: self.width,
            height: self.height,
            captured_ms,
        })
    }
}

impl Drop for Reader {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{board::Board, live, matches::Book};

    #[test]
    fn missing_clock_requires_full_text_even_on_an_unshifted_board() {
        let board = Board {
            home: "Blue".into(),
            away: "Red".into(),
            home_goals: 2,
            away_goals: 0,
            clock: None,
            paused: false,
            shifted: false,
        };
        assert!(!clock_only(Some(&board), Some(Instant::now()), false));
    }

    #[test]
    fn candidate_requires_a_second_full_read_while_the_clock_is_running() {
        let mut book = Book::default();
        let mut frame = Frame {
            board: Some(Board {
                home: "Blue".into(),
                away: "Green".into(),
                home_goals: 0,
                away_goals: 1,
                clock: Some("27:30".into()),
                paused: false,
                shifted: false,
            }),
            lines: vec![Line {
                x: 64,
                y: 250,
                text: "Blue 4-3-3".into(),
            }],
            words: vec![],
            width: 1920,
            height: 1080,
            captured_ms: 100,
        };
        let fast = |book: &Book, frame: &Frame| {
            clock_only(
                frame.board.as_ref(),
                Some(Instant::now()),
                book.needs_confirmation(frame.captured_ms),
            )
        };
        book.observe(&live::recognize(&frame, None), frame.captured_ms);
        assert!(!fast(&book, &frame));
        assert!(!book.needs_confirmation(6000));
        frame.captured_ms += 1300;
        frame.board.as_mut().unwrap().clock = Some("27:48".into());
        book.observe(&live::recognize(&frame, None), frame.captured_ms);
        assert!(fast(&book, &frame));
        assert_eq!(
            book.latest.as_ref().unwrap().formations[0][0].clock,
            "27:30"
        );
        frame.lines[0].text = "Blue 3-4-3".into();
        frame.captured_ms += 4000;
        book.observe(&live::recognize(&frame, None), frame.captured_ms);
        assert!(!fast(&book, &frame));
        book.interrupt();
        assert!(fast(&book, &frame));
        frame.captured_ms += 1300;
        book.observe(&live::recognize(&frame, None), frame.captured_ms);
        assert_eq!(book.latest.as_ref().unwrap().formations[0].len(), 1);
    }
}
