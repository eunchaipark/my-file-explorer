//! 비밀번호.

use serde::Deserialize;
use std::fmt;

/// 기록이나 오류 문구에 섞여 나가지 않고, 다 쓰면 메모리에서 지워지는 글자.
#[derive(Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn new(text: impl Into<String>) -> Self {
        Self(text.into())
    }

    /// 접속하거나 자격 증명 관리자에 맡길 때만 부른다.
    pub fn reveal(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("(비밀번호)")
    }
}

impl Drop for Secret {
    fn drop(&mut self) {
        wipe(&mut std::mem::take(&mut self.0).into_bytes());
    }
}

/// 컴파일러가 ‘쓰지 않는 값’이라며 건너뛰지 못하게 0으로 덮는다.
pub fn wipe<T: Default>(buffer: &mut [T]) {
    for item in buffer {
        unsafe { std::ptr::write_volatile(item, T::default()) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_password_never_shows_up_in_debug_text() {
        let secret: Secret = serde_json::from_str("\"p@ss 비밀\"").unwrap();
        assert_eq!(secret.reveal(), "p@ss 비밀");
        assert_eq!(format!("{:?}", Some(&secret)), "Some((비밀번호))");
        let mut bytes = secret.reveal().as_bytes().to_vec();
        wipe(&mut bytes);
        assert!(bytes.iter().all(|b| *b == 0));
    }
}
