//! 화면에 그대로 전하는 오류. 문구는 화면에서 `code`를 보고 고른다.

use serde::Serialize;
use std::{
    io,
    panic::{catch_unwind, AssertUnwindSafe},
    path::Path,
};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum ErrorCode {
    NotFound,
    AccessDenied,
    InUse,
    DiskFull,
    Disconnected,
    AlreadyExists,
    InvalidName,
    IntoItself,
    /// 휴지통이 없거나, 너무 커서 휴지통에 들어가지 않음
    NoRecycleBin,
    /// 옮긴 뒤 확인했을 때 내용이 원본과 다름
    VerifyFailed,
    /// 등록했지만 아직 접속하지 않은 주소
    NotConnected,
    LoginNeeded,
    WrongPassword,
    /// 계정이 막혔거나 비밀번호를 바꿔야 하는 것처럼, 다시 입력해도 소용없음
    LoginRefused,
    /// 같은 컴퓨터에 다른 아이디로 이미 접속해 있음
    LoginConflict,
    /// 보기 전용으로 연결한 곳
    ReadOnly,
    /// 읽는 동안 다른 프로그램이 파일을 고침
    Changed,
    /// 암호를 건 문서
    Locked,
    Cancelled,
    Unsupported,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
#[error("{message}")]
pub struct AppError {
    pub code: ErrorCode,
    /// 운영체제가 알려 준 내용. 화면은 `code`에 맞는 문구가 없을 때만 보여 준다.
    pub message: String,
    pub path: Option<String>,
    /// 파일을 쓰고 있는 프로그램 이름
    pub program: Option<String>,
}

pub type Result<T, E = AppError> = std::result::Result<T, E>;

/// 뜻밖의 문제(패닉)로 멈추면 그 일만 실패로 친다. 앱과 함께 돌던 다른 일은 그대로 간다.
pub fn guarded<T>(work: impl FnOnce() -> T) -> Result<T> {
    catch_unwind(AssertUnwindSafe(work)).map_err(|_| AppError::other("뜻밖의 문제로 하지 못했습니다"))
}

impl AppError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), path: None, program: None }
    }

    pub fn other(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Other, message)
    }

    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Unsupported, message)
    }

    pub fn cancelled() -> Self {
        Self::new(ErrorCode::Cancelled, "취소했습니다")
    }

    pub fn at(mut self, path: impl AsRef<Path>) -> Self {
        self.path = Some(crate::paths::display(path.as_ref()));
        self
    }
}

/// `result.at(path)` 로 어느 파일에서 난 오류인지 붙인다.
pub trait At<T> {
    fn at(self, path: impl AsRef<Path>) -> Result<T>;
}

impl<T, E: Into<AppError>> At<T> for std::result::Result<T, E> {
    fn at(self, path: impl AsRef<Path>) -> Result<T> {
        self.map_err(|e| e.into().at(path))
    }
}

impl From<io::Error> for AppError {
    fn from(err: io::Error) -> Self {
        let text = err.to_string();
        // 화면에 나올 수도 있는 말이라 뒤에 붙는 번호는 뺀다.
        let message = text.split(" (os error").next().unwrap_or_default().trim_end();
        Self::new(classify(&err), message)
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        Self::other(format!("기록을 읽거나 쓰지 못했습니다: {err}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::other(err.to_string())
    }
}

/// Windows 오류 번호. 표준 라이브러리의 `ErrorKind`로는 구분되지 않는 것까지 나눈다.
#[cfg(windows)]
pub fn classify_code(code: i32) -> Option<ErrorCode> {
    Some(match code {
        2 | 3 => ErrorCode::NotFound,
        5 | 19 | 65 | 395 | 1314 => ErrorCode::AccessDenied,
        // 다른 컴퓨터에 로그인하지 못한 경우
        1244 | 1311 => ErrorCode::LoginNeeded,
        86 | 1326 => ErrorCode::WrongPassword,
        1272 | 1327..=1331 | 1385 | 1793 | 1907 | 1909 | 2202 => ErrorCode::LoginRefused,
        1219 => ErrorCode::LoginConflict,
        32 | 33 | 303 | 391 => ErrorCode::InUse,
        39 | 112 | 1295 => ErrorCode::DiskFull,
        80 | 183 => ErrorCode::AlreadyExists,
        123 | 161 | 206 => ErrorCode::InvalidName,
        // 장치를 뺐거나 네트워크가 끊긴 경우
        15 | 21 | 51 | 53 | 54 | 55 | 58 | 59 | 64 | 67 | 121 | 433 | 483 | 1006 | 1167 => ErrorCode::Disconnected,
        1203 | 1222 | 1231 | 1232 | 1236 | 1617 | 1722 | 2250 => ErrorCode::Disconnected,
        // 휴대폰이나 클라우드와 이어 주는 프로그램이 꺼졌거나 답하지 않는 경우
        362 | 388 | 404 | 426 | 475 => ErrorCode::Disconnected,
        393 | 398 | 995 | 1223 | 1235 => ErrorCode::Cancelled,
        _ => return None,
    })
}

#[cfg(not(windows))]
pub fn classify_code(code: i32) -> Option<ErrorCode> {
    Some(match code {
        libc::ENOSPC | libc::EDQUOT => ErrorCode::DiskFull,
        libc::EBUSY | libc::ETXTBSY => ErrorCode::InUse,
        libc::EIO | libc::ENODEV | libc::ENXIO | libc::ESTALE | libc::ENOTCONN => ErrorCode::Disconnected,
        libc::EROFS | libc::EPERM => ErrorCode::AccessDenied,
        libc::ENAMETOOLONG => ErrorCode::InvalidName,
        _ => return None,
    })
}

fn classify(err: &io::Error) -> ErrorCode {
    if let Some(code) = err.raw_os_error().and_then(classify_code) {
        return code;
    }
    match err.kind() {
        io::ErrorKind::NotFound => ErrorCode::NotFound,
        io::ErrorKind::PermissionDenied => ErrorCode::AccessDenied,
        io::ErrorKind::AlreadyExists => ErrorCode::AlreadyExists,
        io::ErrorKind::StorageFull => ErrorCode::DiskFull,
        io::ErrorKind::Interrupted => ErrorCode::Cancelled,
        _ => ErrorCode::Other,
    }
}
