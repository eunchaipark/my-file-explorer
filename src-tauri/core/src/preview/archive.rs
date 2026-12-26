//! zip에 무엇이 들었는지 본다. 풀지 않고 맨 뒤에 적힌 목록만 읽는다.

use super::text::bytes;
use crate::{
    archive::names::Charset,
    error::{AppError, At, ErrorCode, Result},
    model::{Archive, ArchiveEntry},
};
use std::path::Path;

/// 화면에 보내는 항목 수
const MOST: usize = 10_000;
/// 이보다 긴 목록은 읽지 않는다. 보통 파일이라면 항목이 백만 개쯤 된다.
const MOST_BYTES: u64 = 128 << 20;

const ENTRY: &[u8] = b"PK\x01\x02";
const END: &[u8] = b"PK\x05\x06";
const END64: &[u8] = b"PK\x06\x06";
const END64_AT: &[u8] = b"PK\x06\x07";

/// 숫자를 작은 자리부터 읽는다. 자리를 벗어나면 `None`
fn int(data: &[u8], at: usize, bytes: usize) -> Option<u64> {
    Some(data.get(at..at.checked_add(bytes)?)?.iter().rev().fold(0, |sum, b| sum << 8 | u64::from(*b)))
}

pub fn list(path: &Path) -> Result<Archive> {
    let damaged = || AppError::new(ErrorCode::Other, "압축 파일의 목록을 읽을 수 없습니다").at(path);
    let size = path.metadata().at(path)?.len();
    // 맨 뒤에는 설명이 65,535글자까지 붙을 수 있다.
    let tail_at = size.saturating_sub(20 + 22 + 0xFFFF);
    let tail = bytes(path, tail_at, size).at(path)?;
    // 설명 안에 같은 글자가 들어 있을 수도 있어, 길이까지 맞는 것을 찾는다.
    let fits = |at: usize| int(&tail, at + 20, 2).is_some_and(|comment| at + 22 + comment as usize <= tail.len());
    let end = (0..tail.len()).rev().find(|at| tail[*at..].starts_with(END) && fits(*at)).ok_or_else(damaged)?;
    let end_at = tail_at + end as u64;
    let mut length = int(&tail, end + 12, 4).ok_or_else(damaged)?;
    let mut from = int(&tail, end + 16, 4).ok_or_else(damaged)?;
    let mut stop = end_at;
    if let Some(at) = end.checked_sub(20).filter(|at| tail[*at..].starts_with(END64_AT)) {
        // 4GB가 넘거나 항목이 65,535개를 넘으면 목록의 자리를 따로 적어 둔다.
        let at = int(&tail, at + 8, 8).ok_or_else(damaged)?;
        let wide = bytes(path, at, at.saturating_add(56)).at(path)?;
        if wide.starts_with(END64) {
            length = int(&wide, 40, 8).ok_or_else(damaged)?;
            from = int(&wide, 48, 8).ok_or_else(damaged)?;
            stop = at;
        }
    }
    if length > MOST_BYTES || length > stop {
        return Err(damaged());
    }
    // 앞에 다른 것이 붙은 파일(스스로 풀리는 압축 파일)은 적힌 자리가 밀려 있다.
    let mut data = bytes(path, from, from.saturating_add(length)).at(path)?;
    if !data.starts_with(ENTRY) && length > 0 {
        data = bytes(path, stop - length, stop).at(path)?;
    }

    let mut charset = Charset::default();
    for record in records(&data).filter(|record| !record.says_utf8) {
        charset.see(record.name, record.by_unix);
    }
    let mut archive = Archive { entries: Vec::new(), files: 0, size: 0, locked: false };
    for record in records(&data) {
        let name = charset.read(record.name, record.says_utf8);
        let is_dir = record.is_folder || name.ends_with('/');
        if !is_dir {
            archive.files += 1;
            archive.size = archive.size.saturating_add(record.size);
            archive.locked |= record.locked;
        }
        if archive.entries.len() < MOST {
            archive.entries.push(ArchiveEntry {
                path: name.trim_end_matches('/').to_string(),
                is_dir,
                size: record.size,
                modified: record.modified,
                locked: record.locked && !is_dir,
            });
        }
    }
    if length > 0 && records(&data).next().is_none() {
        return Err(damaged());
    }
    Ok(archive)
}

/// 목록에 적힌 차례대로 읽는다. 망가진 곳이 나오면 거기서 끝난다.
fn records(data: &[u8]) -> impl Iterator<Item = Record<'_>> {
    let mut at = 0;
    std::iter::from_fn(move || Record::read(data, at).inspect(|record| at = record.next))
}

/// 목록에 적힌 항목 하나
struct Record<'a> {
    name: &'a [u8],
    says_utf8: bool,
    by_unix: bool,
    /// 이름 끝에 `/`를 적지 않고 폴더라는 표시만 해 둔 것
    is_folder: bool,
    size: u64,
    locked: bool,
    modified: Option<String>,
    /// 다음 항목의 자리
    next: usize,
}

impl<'a> Record<'a> {
    fn read(data: &'a [u8], at: usize) -> Option<Self> {
        let rest = data.get(at..).filter(|rest| rest.starts_with(ENTRY))?;
        let field = |offset, bytes| int(rest, offset, bytes);
        let (name_len, extra_len, comment_len) =
            (field(28, 2)? as usize, field(30, 2)? as usize, field(32, 2)? as usize);
        let mut name = rest.get(46..46 + name_len)?;
        let mut extra = rest.get(46 + name_len..46 + name_len + extra_len)?;
        let flags = field(8, 2)?;
        let mut says_utf8 = flags & 0x800 != 0;
        let mut size = field(24, 4)?;
        while let (Some(id), Some(length)) = (int(extra, 0, 2), int(extra, 2, 2)) {
            let Some(value) = extra.get(4..4 + length as usize) else { break };
            match id {
                // 4GB가 넘는 크기
                0x0001 if size == 0xFFFF_FFFF => size = int(value, 0, 8)?,
                // UTF-8로 한 번 더 적어 둔 이름
                0x7075 if value.get(5..).is_some_and(|name| std::str::from_utf8(name).is_ok()) => {
                    (name, says_utf8) = (&value[5..], true);
                }
                _ => {}
            }
            extra = &extra[4 + length as usize..];
        }
        // Unix(3), 옛 맥(7), 맥(19)
        let by_unix = matches!(rest[5], 3 | 7 | 19);
        let marks = field(38, 4)?;
        let is_folder = size == 0 && (rest[5] == 3 && marks >> 28 == 4 || rest[5] == 0 && marks & 0x10 != 0);
        let next = at + 46 + name_len + extra_len + comment_len;
        let modified = moment(field(14, 2)?, field(12, 2)?);
        Some(Self { name, says_utf8, by_unix, is_folder, size, locked: flags & 1 != 0, modified, next })
    }
}

/// 압축 파일에 적는 날짜와 시각. 1980년부터 센다
fn moment(date: u64, time: u64) -> Option<String> {
    let (year, month, day) = (1980 + (date >> 9), date >> 5 & 15, date & 31);
    let (hour, minute, second) = (time >> 11, time >> 5 & 63, (time & 31) * 2);
    let real = (1..=12).contains(&month) && (1..=31).contains(&day) && hour < 24 && minute < 60 && second < 60;
    real.then(|| format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use encoding_rs::EUC_KR;
    use std::fs;

    #[derive(Clone, Default)]
    struct Item<'a> {
        name: &'a [u8],
        size: u32,
        flags: u16,
        extra: Vec<u8>,
        /// Windows에서 만든 것이면 `0x10`이 폴더라는 표시다
        marks: u32,
    }

    /// 내용 없이 목록만 있는 zip
    fn zip(items: &[Item], comment: &[u8]) -> Vec<u8> {
        let mut list = Vec::new();
        for item in items {
            list.extend_from_slice(ENTRY);
            list.extend_from_slice(&[20, 0, 20, 0]);
            list.extend_from_slice(&item.flags.to_le_bytes());
            list.extend_from_slice(&[0, 0]);
            // 2024-05-03 14:13:20
            list.extend_from_slice(&(14u16 << 11 | 13 << 5 | 10).to_le_bytes());
            list.extend_from_slice(&(44u16 << 9 | 5 << 5 | 3).to_le_bytes());
            list.extend_from_slice(&[0; 8]);
            list.extend_from_slice(&item.size.to_le_bytes());
            list.extend_from_slice(&(item.name.len() as u16).to_le_bytes());
            list.extend_from_slice(&(item.extra.len() as u16).to_le_bytes());
            list.extend_from_slice(&[0; 6]);
            list.extend_from_slice(&item.marks.to_le_bytes());
            list.extend_from_slice(&[0; 4]);
            list.extend_from_slice(item.name);
            list.extend_from_slice(&item.extra);
        }
        let mut out = b"PK\x03\x04 contents ".to_vec();
        let from = out.len() as u32;
        out.extend_from_slice(&list);
        out.extend_from_slice(END);
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&[items.len() as u8, 0, items.len() as u8, 0]);
        out.extend_from_slice(&(list.len() as u32).to_le_bytes());
        out.extend_from_slice(&from.to_le_bytes());
        out.extend_from_slice(&(comment.len() as u16).to_le_bytes());
        out.extend_from_slice(comment);
        out
    }

    fn item(name: &[u8], size: u32) -> Item<'_> {
        Item { name, size, ..Item::default() }
    }

    fn open(bytes: &[u8]) -> Result<Archive> {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("묶음.zip");
        fs::write(&path, bytes).unwrap();
        list(&path)
    }

    #[test]
    fn lists_names_and_sizes() {
        let old = EUC_KR.encode("사진/바다.jpg").0.into_owned();
        let extra = [&0x7075u16.to_le_bytes()[..], &11u16.to_le_bytes(), &[1, 0, 0, 0, 0], "하늘".as_bytes()].concat();
        let big = [&1u16.to_le_bytes()[..], &8u16.to_le_bytes(), &(5u64 << 30).to_le_bytes()].concat();
        let items = [
            item("사진/".as_bytes(), 0),
            item(&old, 1200),
            Item { name: "문서\\보고서.hwp".as_bytes(), size: 34, flags: 0x800, ..Item::default() },
            Item { name: b"??", size: 1, extra, ..Item::default() },
            Item { name: b"big.mov", size: u32::MAX, extra: big, ..Item::default() },
            Item { name: b"empty", marks: 0x10, ..Item::default() },
        ];
        for comment in [&b""[..], "PK\x05\x06가 든 설명".as_bytes()] {
            let archive = open(&zip(&items, comment)).unwrap();
            let names: Vec<_> = archive.entries.iter().map(|entry| entry.path.as_str()).collect();
            assert_eq!(names, ["사진", "사진/바다.jpg", "문서/보고서.hwp", "하늘", "big.mov", "empty"]);
            assert_eq!((archive.files, archive.size), (4, 1235 + (5 << 30)));
            assert_eq!(
                archive.entries.iter().map(|entry| entry.is_dir).collect::<Vec<_>>(),
                [true, false, false, false, false, true]
            );
            assert_eq!(archive.entries[1].modified.as_deref(), Some("2024-05-03T14:13:20"));
        }
    }

    #[test]
    fn a_self_extracting_file_is_a_zip_too() {
        let moved = [&b"MZ program "[..], &zip(&[item(b"a.txt", 3)], b"")].concat();
        assert_eq!(open(&moved).unwrap().entries[0].path, "a.txt");
        assert_eq!(open(&zip(&[], b"")).unwrap().files, 0);
    }

    #[test]
    fn damaged_files_are_reported() {
        let whole = zip(&[item(b"a.txt", 3), item(b"b.txt", 4)], b"");
        for bytes in [&b""[..], b"PK", b"not a zip at all", &whole[..whole.len() - 10], &whole[20..60]] {
            assert_eq!(open(bytes).unwrap_err().code, ErrorCode::Other);
        }
        // 한 바이트씩 망가뜨려도 멈추거나 꺼지지 않는다.
        for at in 0..whole.len() {
            for value in [0, 0x7F, 0xFF] {
                let mut broken = whole.clone();
                broken[at] = value;
                let _ = open(&broken);
            }
        }
    }
}
