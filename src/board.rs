//! FM20 100% UI scoreboard. Validate the separator and all seven segments.
//! An unknown shape is left blank rather than interpreted as zero.
use anyhow::{Result, ensure};
use std::collections::HashSet;
use windows::{
    Graphics::Imaging::{BitmapBufferAccessMode, BitmapPixelFormat, SoftwareBitmap},
    Media::Ocr::OcrEngine,
    Win32::System::WinRT::IMemoryBufferByteAccess,
    core::Interface,
};

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Board {
    pub home: String,
    pub away: String,
    pub home_goals: u8,
    pub away_goals: u8,
    pub clock: Option<String>,
    pub paused: bool,
    pub shifted: bool,
}

pub struct Top {
    pixels: Vec<u8>,
    width: usize,
}

const TEAM_SCALE: usize = 2;
const TEAM_HEIGHT: usize = 38;
pub const HOME_UNKNOWN: &str = "홈팀 미확인";
pub const AWAY_UNKNOWN: &str = "원정팀 미확인";

pub fn label(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric() || *c == '-')
        .collect()
}

// The save only breaks ties between actual OCR results. A new opponent
// may never have appeared in the managed club's fixture history.
fn choose_team(known: &HashSet<String>, read: impl Fn(bool) -> Result<String>) -> String {
    let first = read(false).unwrap_or_default();
    if !first.is_empty() && (known.is_empty() || known.contains(&first)) {
        return first;
    }
    let second = read(true).unwrap_or_default();
    if first.is_empty() || known.contains(&second) {
        second
    } else {
        first
    }
}

impl Top {
    pub fn from_bitmap(bitmap: &SoftwareBitmap) -> Result<Self> {
        let buf = bitmap.LockBuffer(BitmapBufferAccessMode::Read)?;
        let plane = buf.GetPlaneDescription(0)?;
        ensure!(
            plane.Width >= 980
                && plane.Height >= 60
                && plane.Stride >= plane.Width * 4
                && plane.StartIndex >= 0,
            "전광판 영역 확인 불가"
        );
        let reference = buf.CreateReference()?;
        let raw: IMemoryBufferByteAccess = reference.cast()?;
        let (mut p, mut cap) = (std::ptr::null_mut(), 0);
        unsafe { raw.GetBuffer(&mut p, &mut cap)? }
        let width = 980;
        let mut pixels = Vec::with_capacity(60 * width * 4);
        // The read lock and reference stay alive for the entire copy.
        ensure!(!p.is_null(), "빈 화면");
        let source = unsafe { std::slice::from_raw_parts(p, cap as usize) };
        for y in 0..60 {
            let i = plane.StartIndex as usize + plane.Stride as usize * y;
            pixels.extend_from_slice(
                source
                    .get(i..i + width * 4)
                    .ok_or_else(|| anyhow::anyhow!("잘린 화면"))?,
            );
        }
        Ok(Self { pixels, width })
    }

    fn rgb(&self, x: usize, y: usize) -> (u8, u8, u8) {
        let i = (y * self.width + x) * 4;
        (self.pixels[i + 2], self.pixels[i + 1], self.pixels[i])
    }
    fn lit(&self, x: usize, y: usize, blue: bool) -> bool {
        let (r, g, b) = self.rgb(x, y);
        if blue {
            b > 180 && g > 120 && b.saturating_sub(r) > 35
        } else {
            r > 175 && g > 135 && b < 135
        }
    }
    fn digits(&self, from: usize, to: usize, top: usize, blue: bool) -> Option<String> {
        let mut runs = Vec::<(usize, usize, usize)>::new();
        for x in from..to {
            let n = (top..top + 22).filter(|&y| self.lit(x, y, blue)).count();
            if n == 0 {
                continue;
            }
            if let Some(last) = runs.last_mut()
                && x - last.1 <= 2
            {
                last.1 = x;
                last.2 += n
            } else {
                runs.push((x, x, n))
            }
        }
        let mut s = String::new();
        for (l, r, n) in runs {
            if r - l <= 2 {
                if (5..=11).contains(&n) {
                    s.push(':');
                    continue;
                }
                if (21..=40).contains(&n) {
                    s.push('1');
                    continue;
                }
                return None;
            }
            if !(9..=12).contains(&(r - l)) {
                return None;
            }
            let c = (l + r) / 2;
            let segments = [(c, 0), (l, 5), (r, 5), (c, 10), (l, 15), (r, 15), (c, 20)];
            let mut mask = 0;
            for (i, (x, y)) in segments.iter().enumerate() {
                let lit =
                    (x - 1..=x + 1).any(|a| (top + y..=top + y + 1).any(|b| self.lit(a, b, blue)));
                if lit {
                    mask |= 1 << i;
                }
            }
            s.push(match mask {
                119 => '0',
                93 => '2',
                109 => '3',
                46 => '4',
                107 => '5',
                123 => '6',
                39 | 37 => '7',
                127 => '8',
                111 => '9',
                _ => return None,
            });
        }
        Some(s)
    }
    fn score(&self) -> Option<(u8, u8, usize)> {
        for dx in [0, 60] {
            if !self.lit(503 + dx, 26, false) || !self.lit(503 + dx, 34, false) {
                continue;
            }
            let Some(text) = self.digits(451 + dx, 554 + dx, 20, false) else {
                continue;
            };
            let Some((a, b)) = text.split_once(':') else {
                continue;
            };
            if a.len() > 2 || b.len() > 2 {
                continue;
            }
            if let (Ok(a), Ok(b)) = (a.parse(), b.parse()) {
                return Some((a, b, dx));
            }
        }
        None
    }
    fn time(&self) -> (Option<String>, bool) {
        for (top, blue) in [(20, false), (12, true)] {
            if let Some(text) = self.digits(20, 106, top, blue)
                && let Some((m, s)) = text.split_once(':')
                && (1..=3).contains(&m.len())
                && s.len() == 2
                && m.parse::<u8>().is_ok_and(|v| v <= 150)
                && s.parse::<u8>().is_ok_and(|v| v < 60)
            {
                return (Some(text), blue);
            }
        }
        (None, false)
    }
    fn team_pixels(&self, x0: usize, x1: usize, pixels: &mut [u8], stride: usize) {
        let width = x1 - x0;
        let brightness = |x, y| {
            let (r, g, b) = self.rgb(x0 + x, 11 + y);
            r.min(g).min(b)
        };
        // Sample the plain strip above the name. Keep the antialiasing ramp
        // above the panel colour instead of clipping the gaps between strokes.
        let bg = brightness(width / 2, 0);
        let floor = bg + (255 - bg) / 8;
        let range = u16::from(255 - floor).max(1);
        let gray = |x, y| 255 - u16::from(brightness(x, y).saturating_sub(floor)) * 255 / range;
        for y in 0..TEAM_HEIGHT {
            for x in 0..width {
                let center = gray(x, y);
                // Lighten the edges of FM's bold two-pixel strokes before
                // enlarging them. This keeps adjacent Hangul strokes separate.
                let edge = if x >= 2 && x + 2 < width && y >= 2 && y + 2 < TEAM_HEIGHT {
                    gray(x - 2, y)
                        .max(gray(x + 2, y))
                        .max(gray(x, y - 2))
                        .max(gray(x, y + 2))
                } else {
                    center
                };
                let value = ((3 * center + 2 * edge) / 5) as u8;
                for dy in 0..TEAM_SCALE {
                    let i = (y * TEAM_SCALE + dy) * stride + x * TEAM_SCALE;
                    pixels[i..i + TEAM_SCALE].fill(value);
                }
            }
        }
    }

    // The team labels are too small for reliable full-window Korean OCR.
    fn team(&self, engine: &OcrEngine, x0: usize, x1: usize, plain: bool) -> Result<String> {
        let scale = if plain { 3 } else { TEAM_SCALE };
        let w = (x1 - x0) * scale;
        let h = TEAM_HEIGHT * scale;
        let img = SoftwareBitmap::Create(BitmapPixelFormat::Gray8, w as i32, h as i32)?;
        {
            let lock = img.LockBuffer(BitmapBufferAccessMode::Write)?;
            let desc = lock.GetPlaneDescription(0)?;
            let reference = lock.CreateReference()?;
            let raw: IMemoryBufferByteAccess = reference.cast()?;
            let (mut ptr, mut n) = (std::ptr::null_mut(), 0);
            unsafe { raw.GetBuffer(&mut ptr, &mut n)? }
            ensure!(
                !ptr.is_null()
                    && desc.Stride >= w as i32
                    && desc.StartIndex >= 0
                    && (desc.StartIndex as usize + (h - 1) * desc.Stride as usize + w)
                        <= n as usize,
                "OCR 영역 오류"
            );
            // Exclusive lock on the newly allocated grayscale bitmap.
            let pixels = unsafe { std::slice::from_raw_parts_mut(ptr, n as usize) };
            let pixels = &mut pixels[desc.StartIndex as usize..];
            let stride = desc.Stride as usize;
            if plain {
                // Thin strokes in short labels can disappear in the softened pass.
                for y in 0..h {
                    for x in 0..w {
                        let (r, g, b) = self.rgb(x0 + x / scale, 11 + y / scale);
                        pixels[y * stride + x] = 255 - r.min(g).min(b);
                    }
                }
            } else {
                self.team_pixels(x0, x1, pixels, stride);
            }
        }
        let txt = engine.RecognizeAsync(&img)?.join()?.Text()?.to_string();
        img.Close()?;
        Ok(label(&txt))
    }
    pub fn read(&self, engine: &OcrEngine, known: &HashSet<String>) -> Option<Board> {
        let (home_goals, away_goals, dx) = self.score()?;
        let (clock, paused) = if dx == 0 { self.time() } else { (None, false) };
        let team = |l, r| choose_team(known, |plain| self.team(engine, l + dx, r + dx, plain));
        let mut home = team(240, 422);
        let mut away = team(589, 760);
        // Never discard a verified score and clock because a team label failed.
        if home == away {
            home.clear();
            away.clear();
        }
        if clock.is_none() && home.is_empty() && away.is_empty() {
            return None;
        }
        Some(Board {
            home: if home.is_empty() {
                HOME_UNKNOWN.into()
            } else {
                home
            },
            away: if away.is_empty() {
                AWAY_UNKNOWN.into()
            } else {
                away
            },
            home_goals,
            away_goals,
            clock,
            paused,
            shifted: dx > 0,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retry_short_labels_independently_and_only_accept_exact_club_matches() {
        let known = [label("Blue FC"), label("Red")].into();
        let choose =
            |a: &str, b: &str| choose_team(&known, |plain| Ok(label(if plain { b } else { a })));
        assert_eq!(choose("", "Blue FC"), "BlueFC");
        assert_eq!(choose("B1ueFC", "Blue FC"), "BlueFC");
        assert_eq!(choose("B1ueFC", "BluFC"), "B1ueFC");
        assert_eq!(choose("NewTown", ""), "NewTown");
        assert_eq!(
            choose_team(&known, |plain| {
                assert!(!plain);
                Ok("Red".into())
            }),
            "Red"
        );
        assert_eq!(
            choose_team(&HashSet::new(), |plain| {
                if plain {
                    Ok("Blue".into())
                } else {
                    anyhow::bail!("OCR failure")
                }
            }),
            "Blue"
        );
    }

    #[test]
    fn team_ocr_keeps_gaps_and_soft_edges_on_coloured_panels() {
        // Two white strokes with an antialiased gap and a solid intersection.
        for bg in [[184, 64, 40, 255], [8, 8, 176, 255], [120, 155, 185, 255]] {
            let mut top = Top {
                pixels: bg.repeat(20 * 60),
                width: 20,
            };
            for y in 20..30 {
                for x in 4..=14 {
                    let i = (y * top.width + x) * 4;
                    top.pixels[i..i + 3].fill(if x == 9 { 195 } else { 255 });
                }
            }
            let stride = 16 * TEAM_SCALE + 4;
            let mut out = vec![17; stride * TEAM_HEIGHT * TEAM_SCALE];
            top.team_pixels(2, 18, &mut out, stride);
            let row = &out[(24 - 11) * TEAM_SCALE * stride..];
            let sample = |x: usize| row[(x - 2) * TEAM_SCALE];
            assert_eq!(sample(2), 255);
            assert_eq!(sample(6), 0);
            assert!(sample(4) > sample(6) && sample(4) < 255);
            assert!(sample(9) > sample(8) && sample(9) > sample(10));
            assert_eq!(row[16 * TEAM_SCALE], 17);
        }
    }

    #[test]
    fn blank_is_not_nil_nil() {
        let top = Top {
            pixels: vec![0; 980 * 60 * 4],
            width: 980,
        };
        assert!(top.score().is_none());
        assert_eq!(top.time(), (None, false));
    }
}
