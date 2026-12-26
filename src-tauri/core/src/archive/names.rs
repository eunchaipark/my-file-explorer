//! zip에 적힌 이름 읽기.
//!
//! 이름을 어떤 글자표로 적었는지는 zip마다 다르다. 새 프로그램은 UTF-8이라고 표시해 두지만, 한글 Windows의 압축 폴더와
//! 옛 프로그램은 표시 없이 CP949로 적고, 맥은 표시 없이 UTF-8로 적는다. 그래서 표시가 없는 이름은 한 zip에 든 것을
//! 모두 보고 정한다.

use crate::{
    error::{AppError, Result},
    model::Encoding,
    paths,
};
use unicode_normalization::UnicodeNormalization;

/// 표시 없이 적힌 이름을 읽을 글자표
#[derive(Clone, Copy, Debug)]
pub struct Charset {
    fits_utf8: bool,
    /// UTF-8이 아니고서는 이렇게 읽힐 수 없는 이름을 보았는지
    is_utf8: bool,
}

impl Default for Charset {
    fn default() -> Self {
        Self { fits_utf8: true, is_utf8: false }
    }
}

impl Charset {
    /// 표시 없이 적힌 이름 하나를 본다. `by_unix`는 맥이나 Linux에서 적은 것인지다.
    pub fn see(&mut self, raw: &[u8], by_unix: bool) {
        if raw.is_ascii() {
            return;
        }
        match std::str::from_utf8(raw) {
            Ok(name) => self.is_utf8 |= by_unix || is_sure(name),
            Err(_) => self.fits_utf8 = false,
        }
    }

    /// 이름을 읽는다. 폴더는 `/`로 나누고, 맥이 자음과 모음으로 풀어 적은 한글은 붙인다.
    pub fn read(self, raw: &[u8], says_utf8: bool) -> String {
        let is_utf8 = says_utf8 || raw.is_ascii() || self.fits_utf8 && self.is_utf8;
        let name = match std::str::from_utf8(raw) {
            Ok(name) if is_utf8 || is_sure(name) => name.into(),
            _ => Encoding::Cp949.decode(raw),
        };
        // 구분자를 `\`로 적는 프로그램도 있다.
        name.nfc().map(|c| if c == '\\' { '/' } else { c }).collect()
    }
}

/// CP949의 두 바이트가 UTF-8의 라틴 글자로 읽히기도 한다. ‘카트’는 ‘īƮ’로도 읽힌다. 세 바이트로 적는 한글과 한자가 UTF-8로
/// 읽히면 틀림없이 UTF-8이다.
fn is_sure(name: &str) -> bool {
    name.chars().any(|c| c >= '\u{800}')
}

/// 이름을 폴더마다 나누고, 하나하나 Windows에서 쓸 수 있게 고친다. 푸는 자리 밖을 가리키는 이름은 받지 않는다.
pub fn parts(name: &str) -> Result<Vec<String>> {
    /// 이보다 깊으면 지우기도 어려운 폴더가 된다.
    const DEEPEST: usize = 200;
    let mut parts = Vec::new();
    for (index, part) in name.split('/').enumerate() {
        match part.as_bytes() {
            b"" | b"." => {}
            b".." => return Err(AppError::unsupported("푸는 자리 밖을 가리키는 이름이라 풀지 않았습니다")),
            // `C:\폴더`처럼 온전한 경로로 적은 것. 드라이브를 떼고 그 안의 자리만 쓴다.
            [drive, b':'] if index == 0 && drive.is_ascii_alphabetic() => {}
            _ => parts.push(paths::usable_name(part)),
        }
    }
    if parts.len() > DEEPEST {
        return Err(AppError::unsupported("폴더가 너무 깊게 겹쳐 있어 풀지 않았습니다"));
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use encoding_rs::EUC_KR;

    fn read(raw: &[&[u8]], by_unix: bool) -> Vec<String> {
        let mut charset = Charset::default();
        raw.iter().for_each(|raw| charset.see(raw, by_unix));
        raw.iter().map(|raw| charset.read(raw, false)).collect()
    }

    #[test]
    fn korean_names_are_read_whoever_wrote_them() {
        let old = |name| EUC_KR.encode(name).0.into_owned();
        let names = ["readme.txt", "사진/바다.jpg", "카트.txt", "똠방각하.hwp"];
        let by_windows: Vec<_> = names.map(old).into();
        assert_eq!(read(&by_windows.iter().map(Vec::as_slice).collect::<Vec<_>>(), false), names);
        // 이것만 있으면 UTF-8의 라틴 글자로도 읽힌다.
        assert_eq!(read(&[&old("카트.txt")], false), ["카트.txt"]);
        assert_eq!(read(&names.map(str::as_bytes), false), names);
        let by_mac = names.map(|name| name.nfd().collect::<String>());
        assert_eq!(read(&by_mac.each_ref().map(|name| name.as_bytes()), true), names);
        assert_eq!(read(&["Übersicht.pdf".as_bytes()], true), ["Übersicht.pdf"]);
        // UTF-8이라고 표시한 이름은 다른 이름과 상관없이 그대로 읽는다.
        assert_eq!(Charset { fits_utf8: false, is_utf8: false }.read("Ü/가".as_bytes(), true), "Ü/가");
    }

    #[test]
    fn a_name_never_points_outside() {
        let of = |name: &str| parts(name).ok().map(|parts| parts.join("|"));
        for (name, wanted) in [
            ("사진/바다.jpg", "사진|바다.jpg"),
            ("/etc/passwd", "etc|passwd"),
            ("C:/Windows/a.dll", "Windows|a.dll"),
            ("//server/share/a", "server|share|a"),
            ("./a//b/", "a|b"),
            ("a/D:/b", "a|D_|b"),
            ("a.txt:stream", "a.txt_stream"),
            ("con/nul.txt", "_con|_nul.txt"),
            ("끝. /what?.txt", "끝|what_.txt"),
            (".. /a", "_|a"),
            (".../a", "_|a"),
            ("", ""),
        ] {
            assert_eq!(of(name).as_deref(), Some(wanted), "{name}");
        }
        for name in ["..", "../a", "a/../../b", "/..", "C:/../a"] {
            assert_eq!(of(name), None, "{name}");
        }
        assert!(of(&"a/".repeat(200)).is_some());
        assert_eq!(of(&"a/".repeat(201)), None);
    }
}
