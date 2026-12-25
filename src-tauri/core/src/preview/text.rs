//! 글자 파일을 읽는다. 글자를 적은 방식을 스스로 알아내고, 큰 파일은 나누어 읽는다.

use crate::{
    error::{AppError, At, Result},
    model::{Encoding, TextPart},
};
use encoding_rs::{DecoderResult, EUC_KR, UTF_16BE, UTF_16LE, UTF_8};
use std::{
    borrow::Cow,
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

/// 한 번에 읽는 양
const PART: usize = 4 << 20;
/// 글자를 적은 방식을 알아볼 때 보는 양
const LOOK: usize = 1 << 20;
/// 앞쪽이 영어와 숫자뿐이면 여기까지 한글을 찾아본다.
const SEARCH: usize = 64 << 20;

/// 파일 맨 앞에 적힌 표시(BOM)
const MARKS: [(&[u8], Encoding); 3] =
    [(b"\xEF\xBB\xBF", Encoding::Utf8), (b"\xFF\xFE", Encoding::Utf16Le), (b"\xFE\xFF", Encoding::Utf16Be)];

impl Encoding {
    fn codec(self) -> &'static encoding_rs::Encoding {
        match self {
            Self::Utf8 => UTF_8,
            Self::Cp949 => EUC_KR,
            Self::Utf16Le => UTF_16LE,
            Self::Utf16Be => UTF_16BE,
        }
    }

    pub fn is_wide(self) -> bool {
        matches!(self, Self::Utf16Le | Self::Utf16Be)
    }

    /// 읽을 수 없는 글자는 `�`가 된다.
    pub fn decode(self, bytes: &[u8]) -> Cow<'_, str> {
        self.codec().decode_without_bom_handling(bytes).0
    }

    /// 파일 맨 앞에 적힌 표시의 길이
    pub fn mark(self, head: &[u8]) -> usize {
        MARKS.iter().find(|(mark, of)| *of == self && head.starts_with(mark)).map_or(0, |(mark, _)| mark.len())
    }

    fn errors(self, bytes: &[u8]) -> usize {
        let mut decoder = self.codec().new_decoder_without_bom_handling();
        let mut out = vec![0; 16 << 10];
        let (mut at, mut errors) = (0, 0);
        loop {
            let (result, read, _) = decoder.decode_to_utf8_without_replacement(&bytes[at..], &mut out, false);
            at += read;
            match result {
                DecoderResult::InputEmpty => return errors,
                DecoderResult::OutputFull => {}
                DecoderResult::Malformed(..) => errors += 1,
            }
        }
    }
}

/// 글자를 적은 방식. UTF-8을 먼저 보고, 맞지 않으면 CP949로 본다. 글자가 아니면 `None`
pub fn detect(bytes: &[u8]) -> Option<Encoding> {
    if let Some((_, encoding)) = MARKS.iter().find(|(mark, _)| bytes.starts_with(mark)) {
        return Some(*encoding);
    }
    if bytes.contains(&0) {
        if let Some(wide) = wide(bytes) {
            return Some(wide);
        }
    }
    let strange = bytes.iter().filter(|b| **b < 32 && !b"\t\n\x0C\r\x1B".contains(b)).count();
    if strange * 50 > bytes.len() {
        return None;
    }
    match std::str::from_utf8(bytes) {
        Ok(_) => Some(Encoding::Utf8),
        // 읽은 데까지에서 마지막 글자가 잘린 것뿐이다.
        Err(e) if e.error_len().is_none() => Some(Encoding::Utf8),
        // 몇 군데만 깨진 UTF-8도 있다.
        Err(_) if Encoding::Utf8.errors(bytes) < Encoding::Cp949.errors(bytes) => Some(Encoding::Utf8),
        Err(_) => Some(Encoding::Cp949),
    }
}

/// 표시 없이 UTF-16으로 적은 글자인지. 빈칸과 숫자와 줄바꿈은 두 바이트 가운데 한쪽이 늘 0이다.
fn wide(bytes: &[u8]) -> Option<Encoding> {
    let look = &bytes[..bytes.len().min(64 << 10) & !1];
    let zeros = |side: usize| look.iter().skip(side).step_by(2).filter(|b| **b == 0).count();
    let (even, odd) = (zeros(0), zeros(1));
    let encoding = if odd > even { Encoding::Utf16Le } else { Encoding::Utf16Be };
    let text = encoding.decode(look);
    let plain = |c: char| c != '\u{FFFD}' && (!c.is_control() || "\t\n\r\u{C}".contains(c));
    (even.min(odd) == 0 && text.chars().all(plain)).then_some(encoding)
}

/// 글자를 적은 방식을 알아볼 만큼만 읽는다.
fn look(file: &mut impl Read, cancelled: &dyn Fn() -> bool) -> Result<Vec<u8>> {
    let mut head = Vec::new();
    file.by_ref().take(LOOK as u64).read_to_end(&mut head)?;
    if head.len() < LOOK || !head.is_ascii() || head.contains(&0) {
        return Ok(head);
    }
    let mut more = Vec::new();
    for _ in 0..SEARCH / LOOK {
        if cancelled() {
            return Err(AppError::cancelled());
        }
        more.clear();
        file.by_ref().take(LOOK as u64).read_to_end(&mut more)?;
        if let Some(at) = more.iter().position(|b| !b.is_ascii()) {
            // 앞은 모두 한 바이트 글자라서 여기에서 잘라도 글자가 깨지지 않는다.
            more.drain(..at);
            file.by_ref().take(LOOK as u64).read_to_end(&mut more)?;
            return Ok(more);
        }
        if more.len() < LOOK {
            break;
        }
    }
    Ok(head)
}

/// 고른 방식이 있으면 그대로 쓰고, 없으면 알아낸다.
pub fn encoding_of(path: &Path, wanted: Option<Encoding>, cancelled: &dyn Fn() -> bool) -> Result<Encoding> {
    if let Some(encoding) = wanted {
        return Ok(encoding);
    }
    let seen = look(&mut File::open(path).at(path)?, cancelled).at(path)?;
    detect(&seen).ok_or_else(|| AppError::unsupported("글자로 된 파일이 아닙니다").at(path))
}

/// `from`부터 한 부분을 읽는다. 처음 읽을 때 알아낸 방식을 다음 부분에도 넘겨야 한다.
pub fn read(path: &Path, encoding: Option<Encoding>, from: u64, cancelled: &dyn Fn() -> bool) -> Result<TextPart> {
    let encoding = encoding_of(path, encoding, cancelled)?;
    let mut bytes = bytes(path, from, from + PART as u64).at(path)?;
    let more = bytes.len() == PART;
    if more {
        bytes.truncate(cut(encoding, &bytes));
    }
    let start = if from == 0 { encoding.mark(&bytes) } else { 0 };
    Ok(TextPart {
        text: encoding.decode(&bytes[start..]).into_owned(),
        encoding,
        next: more.then_some(from + bytes.len() as u64),
    })
}

/// 파일을 통째로 읽은 글. 글자로 된 파일이 아니면 오류다.
pub fn whole(path: &Path) -> Result<String> {
    let encoding = encoding_of(path, None, &|| false)?;
    let bytes = std::fs::read(path).at(path)?;
    Ok(encoding.decode(&bytes[encoding.mark(&bytes)..]).into_owned())
}

/// 글자를 가르지 않는 자리. 되도록 줄이 끝나는 곳에서 자른다.
fn cut(encoding: Encoding, bytes: &[u8]) -> usize {
    if encoding.is_wide() {
        let line: [u8; 2] = if encoding == Encoding::Utf16Le { [10, 0] } else { [0, 10] };
        let whole = bytes.len() & !1;
        return (0..whole).step_by(2).rev().find(|at| bytes[*at..at + 2] == line).map_or(whole, |at| at + 2);
    }
    // CP949의 두 번째 바이트는 0x41부터라서, 줄바꿈이나 빈칸과 헷갈리지 않는다.
    let last = |found: fn(u8) -> bool| bytes.iter().rposition(|b| found(*b)).map(|at| at + 1);
    last(|b| b == b'\n').or_else(|| last(|b| b < 0x40)).unwrap_or(bytes.len())
}

/// 파일의 한 부분. 끝을 넘으면 있는 데까지 준다.
pub fn bytes(path: &Path, from: u64, to: u64) -> io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(from))?;
    let mut out = Vec::new();
    file.take(to.saturating_sub(from)).read_to_end(&mut out)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn read_all(path: &Path, encoding: Option<Encoding>) -> (String, Encoding, usize) {
        let first = read(path, encoding, 0, &|| false).unwrap();
        let (mut text, mut next, mut parts) = (first.text, first.next, 1);
        while let Some(from) = next {
            let part = read(path, Some(first.encoding), from, &|| false).unwrap();
            text += &part.text;
            next = part.next;
            parts += 1;
        }
        (text, first.encoding, parts)
    }

    fn utf16(text: &str, little: bool) -> Vec<u8> {
        text.encode_utf16().flat_map(|unit| if little { unit.to_le_bytes() } else { unit.to_be_bytes() }).collect()
    }

    #[test]
    fn finds_out_how_korean_was_written() {
        let text = "이름,전화\r\n김민지,010-1234-5678\r\n똠방각하 펲시콜라\r\n";
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("글.txt");
        let cp949 = EUC_KR.encode(text).0.into_owned();
        let marked = |mark: &[u8], rest: Vec<u8>| [mark, &rest].concat();
        for (bytes, encoding) in [
            (text.as_bytes().to_vec(), Encoding::Utf8),
            (marked(b"\xEF\xBB\xBF", text.as_bytes().to_vec()), Encoding::Utf8),
            (cp949, Encoding::Cp949),
            (marked(b"\xFF\xFE", utf16(text, true)), Encoding::Utf16Le),
            (marked(b"\xFE\xFF", utf16(text, false)), Encoding::Utf16Be),
            (utf16(text, true), Encoding::Utf16Le),
            (utf16(text, false), Encoding::Utf16Be),
        ] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(read_all(&path, None), (text.to_string(), encoding, 1));
        }
        fs::write(&path, b"").unwrap();
        assert_eq!(read_all(&path, None), (String::new(), Encoding::Utf8, 1));
    }

    #[test]
    fn a_wrong_guess_can_be_corrected_by_hand() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("글.txt");
        fs::write(&path, "가나다").unwrap();
        assert_ne!(read_all(&path, Some(Encoding::Cp949)).0, "가나다");
        assert_eq!(read_all(&path, Some(Encoding::Utf8)).0, "가나다");
    }

    #[test]
    fn korean_far_from_the_beginning_still_counts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("긴 기록.log");
        let head = "2024-05-03 14:13:20 INFO started\r\n".repeat(200_000);
        for (tail, encoding) in [
            (EUC_KR.encode("오류가 났습니다\r\n").0.into_owned(), Encoding::Cp949),
            ("오류가 났습니다\r\n".as_bytes().to_vec(), Encoding::Utf8),
        ] {
            fs::write(&path, [head.as_bytes(), &tail].concat()).unwrap();
            let (text, found, parts) = read_all(&path, None);
            assert_eq!((found, parts), (encoding, 2));
            assert_eq!(text, format!("{head}오류가 났습니다\r\n"));
        }
    }

    #[test]
    fn parts_never_split_a_letter() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("긴 글.txt");
        // 부분이 나뉘는 자리가 글자 한가운데에 오도록 앞에 한 글자를 더 둔다.
        for text in [format!("a{}", "가나다라마 ".repeat(500_000)), format!("a{}", "각각\n".repeat(900_000))] {
            for encoding in [Encoding::Utf8, Encoding::Cp949, Encoding::Utf16Le, Encoding::Utf16Be] {
                let bytes = match encoding {
                    Encoding::Utf8 => text.as_bytes().to_vec(),
                    Encoding::Cp949 => EUC_KR.encode(&text).0.into_owned(),
                    wide => utf16(&text, wide == Encoding::Utf16Le),
                };
                fs::write(&path, bytes).unwrap();
                let (read, _, parts) = read_all(&path, Some(encoding));
                assert!(read == text && parts > 1, "{encoding:?} {parts}");
            }
        }
    }

    #[test]
    fn things_that_are_not_text_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("그림.txt");
        let bytes: Vec<u8> = (0..20_000u32).flat_map(|n| (n.wrapping_mul(2_654_435_761)).to_le_bytes()).collect();
        for bytes in [bytes, vec![0; 4096], b"MZ\x90\0\x03\0\0\0\x04\0\0\0\xFF\xFF\0\0\xB8\0\0\0".repeat(20)] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(read(&path, None, 0, &|| false).unwrap_err().code, crate::error::ErrorCode::Unsupported);
        }
    }

    #[test]
    fn a_few_broken_letters_do_not_change_the_guess() {
        let mostly = [&b"\xFF"[..], "한글이 잘 보이는 기록입니다. ".repeat(20).as_bytes(), b"\xC0\xC1"].concat();
        assert_eq!(detect(&mostly), Some(Encoding::Utf8));
        // 전원이 꺼졌을 때처럼 끝에 빈 자리가 조금 남은 기록
        assert_eq!(detect(&[&b"line\n".repeat(200)[..], &[0; 8]].concat()), Some(Encoding::Utf8));
    }
}
