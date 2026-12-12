//! FM20 100% UI scoreboard. Validate the separator and all seven segments.
//! An unknown shape is left blank rather than interpreted as zero.
use anyhow::{Result, ensure};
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
    // The team labels are too small for reliable full-window Korean OCR.
    fn team(&self, engine: &OcrEngine, x0: usize, x1: usize) -> Result<String> {
        let scale = 3;
        let w = (x1 - x0) * scale;
        let h = 38 * scale;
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
            for y in 0..h {
                let i = desc.StartIndex as usize + y * desc.Stride as usize;
                for x in 0..w {
                    let (r, g, b) = self.rgb(x0 + x / scale, 11 + y / scale);
                    pixels[i + x] = 255 - r.min(g).min(b).saturating_sub(68).saturating_mul(2);
                }
            }
        }
        let txt = engine.RecognizeAsync(&img)?.join()?.Text()?.to_string();
        img.Close()?;
        let label: String = txt
            .chars()
            .filter(|c| c.is_alphanumeric() || *c == '-')
            .collect();
        Ok(label)
    }
    pub fn read(&self, engine: &OcrEngine) -> Result<Option<Board>> {
        let Some((home_goals, away_goals, dx)) = self.score() else {
            return Ok(None);
        };
        let (clock, paused) = if dx == 0 { self.time() } else { (None, false) };
        let home = self.team(engine, 240 + dx, 422 + dx)?;
        let away = self.team(engine, 589 + dx, 760 + dx)?;
        if home.is_empty() || away.is_empty() || home == away {
            return Ok(None);
        }
        Ok(Some(Board {
            home,
            away,
            home_goals,
            away_goals,
            clock,
            paused,
            shifted: dx > 0,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
