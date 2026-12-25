//! Repack only game_db into a new save. Never open the source for writing.
use super::{Archive, Entry, Source, string, take, word};
use anyhow::{Context, Result, ensure};
use flate2::{Compression, write::ZlibEncoder};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};
use windows::{Win32::Storage::FileSystem::MoveFileW, core::HSTRING};

fn u64_at(data: &[u8]) -> u64 {
    u64::from_le_bytes(data[..8].try_into().unwrap())
}

// Every directory, including rgman, has its own list of files followed by
// child directories. File offsets are relative to the end of the outer header.
fn directory_rows(s: &mut &[u8], total: usize, depth: u8, rows: &mut Vec<usize>) -> Result<()> {
    ensure!(depth < 16, "세이브 하위 폴더 깊이 초과");
    string(s)?;
    let n = word(s)?;
    ensure!(n + rows.len() <= 200_000, "세이브 항목 수 초과");
    for _ in 0..n {
        string(s)?;
        string(s)?;
        rows.push(total - s.len());
        take(s, 40)?;
    }
    let children = word(s)?;
    ensure!(children <= 1024, "세이브 하위 폴더 수 초과");
    for _ in 0..children {
        directory_rows(s, total, depth + 1, rows)?;
    }
    Ok(())
}

fn relocate(toc: &mut [u8], original_len: u64, db: Entry, packed: u64) -> Result<u64> {
    let mut rows = vec![];
    let mut s = &toc[..];
    directory_rows(&mut s, toc.len(), 0, &mut rows)?;
    ensure!(s.is_empty(), "해석되지 않은 세이브 목차");
    rows.sort_unstable_by_key(|&i| u64_at(&toc[i..]));
    let (mut old, mut new) = (0u64, 0u64);
    let mut found = false;
    for i in rows {
        let row = &mut toc[i..i + 40];
        let len = u64_at(&row[8..]);
        ensure!(
            old == u64_at(row) && len > 0,
            "누락되거나 겹치는 세이브 항목"
        );
        row[..8].copy_from_slice(&new.to_le_bytes());
        if old == db.offset - 26 {
            ensure!(
                len == db.packed && u64_at(&row[16..]) == db.plain as u64,
                "게임 DB 크기 불일치"
            );
            row[8..16].copy_from_slice(&packed.to_le_bytes());
            found = true;
        }
        old = old.checked_add(len).context("원본 크기 오류")?;
        new = new
            .checked_add(u64_at(&row[8..]))
            .context("사본 크기 오류")?;
    }
    ensure!(found && old == original_len, "세이브 목차 검증 실패");
    Ok(new)
}

fn compress(data: &[u8]) -> Result<Vec<u8>> {
    let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
    z.write_all(data)?;
    Ok(z.finish()?)
}

fn copy_bytes(src: &mut File, dst: &mut File, len: u64) -> Result<()> {
    ensure!(
        io::copy(&mut Read::take(src, len), dst)? == len,
        "세이브 복사 중 원본이 바뀌었습니다"
    );
    Ok(())
}

fn repack(archive: &mut Archive, data: &[u8], mut out: File) -> Result<()> {
    let db = archive.entries["game_db"];
    let src = &mut archive.file;
    let (mut head, mut toc) = Archive::directory(src)?;
    ensure!(
        u64_at(&head[17..]) == 17 && data.len() == db.plain,
        "지원하지 않는 세이브 구조"
    );
    let old = u64_at(&head[9..])
        .checked_sub(17)
        .context("원본 목차 위치 오류")?;
    let packed = compress(data)?;
    let new = relocate(&mut toc, old, db, packed.len() as u64)?;
    head[9..17].copy_from_slice(&(new + 17).to_le_bytes());
    out.write_all(&head)?;
    src.seek(SeekFrom::Start(26))?;
    copy_bytes(src, &mut out, db.offset - 26)?;
    out.write_all(&packed)?;
    drop(packed);
    src.seek(SeekFrom::Start(db.offset + db.packed))?;
    copy_bytes(src, &mut out, old - (db.offset - 26) - db.packed)?;
    ensure!(out.stream_position()? == new + 26, "사본 목차 위치 오류");
    out.write_all(&head[..9])?;
    out.write_all(&compress(&toc)?)?;
    out.sync_all()?;

    // Verify the full decompressed database and every relocated directory entry.
    let (check_head, check_toc) = Archive::directory(&mut out)?;
    ensure!(
        check_head == head && check_toc == toc,
        "사본 목차 재검증 실패"
    );
    let mut check = Archive::open(out)?;
    ensure!(
        check.get("game_db", super::MAX_GAME_DB)? == data,
        "사본 DB 재검증 실패"
    );
    Ok(())
}

pub(super) fn create(src: &Source, archive: &mut Archive, data: &[u8], dest: &Path) -> Result<()> {
    ensure!(
        dest.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("fm")),
        "사본은 .fm 파일이어야 합니다"
    );
    ensure!(
        !dest.try_exists()?,
        "같은 이름의 파일이 이미 있습니다. 기존 파일은 덮어쓰지 않습니다"
    );
    let tmp = dest.with_extension("fm.partial");
    let file = File::options()
        .create_new(true)
        .read(true)
        .write(true)
        .open(&tmp)
        .context("사본 임시 파일을 만들 수 없습니다")?;
    let result = (|| {
        repack(archive, data, file)?;
        ensure!(
            Source::read(&src.path)? == *src,
            "원본이 바뀌었습니다. 다시 미리 보세요"
        );
        // Unlike fs::rename, MoveFileW never replaces a destination that appeared during verification.
        unsafe {
            MoveFileW(
                &HSTRING::from(tmp.as_os_str()),
                &HSTRING::from(dest.as_os_str()),
            )?
        };
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(bytes: &mut Vec<u8>, s: &str) {
        bytes.extend((s.len() as u32).to_le_bytes());
        bytes.extend(s.as_bytes());
    }
    fn entry(toc: &mut Vec<u8>, name: &str, start: usize, packed: usize, plain: usize) {
        text(toc, name);
        text(toc, ".dat");
        for value in [start, packed, plain, 17, 19] {
            toc.extend((value as u64).to_le_bytes());
        }
    }

    #[test]
    fn nested_directory_offsets_and_invalid_ranges() {
        let mut toc = vec![];
        text(&mut toc, "test");
        toc.extend(2u32.to_le_bytes());
        entry(&mut toc, "game_db", 0, 15, 35);
        entry(&mut toc, "after", 29, 10, 20);
        toc.extend(1u32.to_le_bytes());
        text(&mut toc, "rgman");
        toc.extend(1u32.to_le_bytes());
        entry(&mut toc, "child", 15, 14, 55);
        toc.extend(0u32.to_le_bytes());
        let db = Entry {
            offset: 26,
            packed: 15,
            plain: 35,
        };
        let mut rows = vec![];
        directory_rows(&mut &toc[..], toc.len(), 0, &mut rows).unwrap();
        for (n, expected) in [(13, 37), (23, 47)] {
            let mut b = toc.clone();
            assert_eq!(relocate(&mut b, 39, db, n).unwrap(), expected);
            assert_eq!(u64_at(&b[rows[2]..]), n);
            assert_eq!(u64_at(&b[rows[1]..]), n + 14);
            assert_eq!(
                b[rows[0] + 16..rows[0] + 40],
                toc[rows[0] + 16..rows[0] + 40]
            );
        }
        for i in 0..toc.len() {
            assert!(relocate(&mut toc[..i].to_vec(), 39, db, 20).is_err());
        }
        for start in [14, 16] {
            let mut b = toc.clone();
            b[rows[2]] = start;
            assert!(relocate(&mut b, 39, db, 20).is_err());
        }
    }

    #[test]
    fn copy_round_trip_protects_source_and_existing_files() -> Result<()> {
        let dir =
            std::env::temp_dir().join(format!("fm20-copy-{}-{}", std::process::id(), crate::now()));
        fs::create_dir(&dir)?;
        let src_path = dir.join("original.fm");
        let dest = dir.join("new.fm");
        let magic = b"\x02\x01fmf.\x07\0\0";
        let mut toc = vec![];
        let mut body = vec![];
        text(&mut toc, "test");
        toc.extend(3u32.to_le_bytes());
        for name in ["game_info", "game_db", "save_game_summary"] {
            let data = [b"\x02\x01tad.".as_slice(), &[42; 255]].concat();
            let packed = compress(&data)?;
            entry(&mut toc, name, body.len(), packed.len(), data.len());
            body.extend(packed);
        }
        toc.extend(0u32.to_le_bytes());
        let mut bytes = magic.to_vec();
        bytes.extend((body.len() as u64 + 17).to_le_bytes());
        bytes.extend(17u64.to_le_bytes());
        bytes.push(1);
        bytes.extend(body);
        bytes.extend(magic);
        bytes.extend(compress(&toc)?);
        fs::write(&src_path, &bytes)?;
        let src = Source::read(&src_path)?;
        let mut archive = Archive::open(File::open(&src_path)?)?;
        let mut data = archive.get("game_db", 1024)?;
        for (i, v) in data[10..].iter_mut().enumerate() {
            *v = i as u8;
        }
        assert!(create(&src, &mut archive, &data, &src_path).is_err());
        let mut stale = src.clone();
        stale.modified += 1;
        assert!(create(&stale, &mut archive, &data, &dest).is_err());
        assert!(!dest.exists() && !dest.with_extension("fm.partial").exists());
        create(&src, &mut archive, &data, &dest)?;
        let mut check = Archive::open(File::open(&dest)?)?;
        assert_eq!(data, check.get("game_db", 1024)?);
        for key in ["game_info", "save_game_summary"] {
            assert_eq!(archive.get(key, 1024)?, check.get(key, 1024)?);
        }
        assert!(create(&src, &mut archive, &data, &dest).is_err());
        assert_eq!(fs::read(&src_path)?, bytes);
        drop((archive, check));
        fs::remove_file(src_path)?;
        fs::remove_file(dest)?;
        fs::remove_dir(dir)?;
        Ok(())
    }
}
