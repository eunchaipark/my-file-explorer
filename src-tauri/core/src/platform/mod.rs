//! 운영체제마다 다른 부분. Windows용과 그 밖의 운영체제용이 같은 함수들을 갖는다.
//!
//! 첫 버전은 Windows용이다. `other`는 다른 운영체제에서 개발하고 테스트할 때 쓴다.

#[cfg(not(windows))]
mod other;
#[cfg(windows)]
mod windows;

#[cfg(not(windows))]
pub use other::*;
#[cfg(windows)]
pub use windows::*;

use crate::{
    error::{AppError, ErrorCode, Result},
    model::TrashEntry,
    paths,
    secret::Secret,
};
use std::path::{Path, PathBuf};

/// 점이나 빈칸으로 끝나는 이름처럼, 파일은 있어도 Windows의 셸이 제대로 찾지 못하는 이름에 붙이는 말
const ODD_NAME: &str = "Windows가 다룰 수 없는 이름입니다. 이름을 바꾼 뒤에 다시 해 주세요";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Flags {
    pub hidden: bool,
    pub system: bool,
    pub read_only: bool,
}

/// 관리자 권한이 필요해서 Windows의 확인 창을 거치는 일. 짝은 (지금 경로, 새 경로)다.
#[derive(Debug, Clone)]
pub enum Elevated {
    Copy(Vec<(PathBuf, PathBuf)>),
    Move(Vec<(PathBuf, PathBuf)>),
    Trash(Vec<PathBuf>),
    Delete(Vec<PathBuf>),
    NewFolder(PathBuf),
}

/// 다른 컴퓨터에 누구로 접속할지
#[derive(Debug, Clone)]
pub enum Login {
    /// 지금 Windows에 로그인한 사람
    Windows,
    Guest,
    User {
        name: String,
        password: Secret,
    },
}

/// 앱을 만드는 도구가 흔히 깔리는 자리
#[derive(Debug, Clone, Default)]
pub struct UsualPlaces {
    /// 자바(JDK) 하나가 든 폴더. 앞에 있는 것부터 쓴다
    pub jdks: Vec<PathBuf>,
    /// 자바가 버전마다 하나씩 들어 있는 폴더
    pub jdk_folders: Vec<PathBuf>,
    pub android_sdks: Vec<PathBuf>,
}

/// 끌어 놓는 동안 눌려 있는 키와 마우스 오른쪽 버튼
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Modifiers {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub right_button: bool,
}

pub fn trash(path: &Path) -> Result<()> {
    trash::delete(path).map_err(trash_error)
}

pub fn trash_items() -> Result<Vec<trash::TrashItem>> {
    trash::os_limited::list().map_err(trash_error)
}

pub fn restore(item: trash::TrashItem) -> Result<()> {
    trash::os_limited::restore_all([item]).map_err(trash_error)
}

pub fn purge(items: Vec<trash::TrashItem>) -> Result<()> {
    trash::os_limited::purge_all(items).map_err(trash_error)
}

/// 휴지통에 있는 것. 최근에 버린 것부터.
pub fn trash_entries() -> Result<Vec<TrashEntry>> {
    let mut entries: Vec<TrashEntry> = trash_items()?
        .into_iter()
        .map(|item| {
            let (is_dir, size) = trash_info(&item);
            TrashEntry {
                name: item.name.to_string_lossy().into_owned(),
                original_folder: paths::display(&item.original_parent),
                deleted: item.time_deleted * 1000,
                is_dir,
                size,
                id: item.id.to_string_lossy().into_owned(),
            }
        })
        .collect();
    entries.sort_by(|a, b| b.deleted.cmp(&a.deleted).then_with(|| a.name.cmp(&b.name)));
    Ok(entries)
}

/// 휴지통에 있는 것 가운데 고른 것만 완전히 지운다.
pub fn purge_ids(ids: &[String]) -> Result<()> {
    let items = trash_items()?.into_iter().filter(|item| ids.iter().any(|id| *id == item.id.to_string_lossy()));
    purge(items.collect())
}

fn trash_error(err: trash::Error) -> AppError {
    let code = match &err {
        trash::Error::Os { code, .. } => trash_code(*code),
        trash::Error::CouldNotAccess { .. } => ErrorCode::AccessDenied,
        trash::Error::RestoreCollision { .. } | trash::Error::RestoreTwins { .. } => ErrorCode::AlreadyExists,
        _ => ErrorCode::Other,
    };
    AppError::new(code, if code == ErrorCode::InvalidName { ODD_NAME.to_string() } else { err.to_string() })
}

/// 버튼에 적을 프로그램 이름. ‘Microsoft Excel’보다 평소에 부르는 ‘엑셀’로 적는다.
pub fn program_name(exe: &str, shown: &str) -> String {
    let file = exe.rsplit(['\\', '/']).next().unwrap_or(exe).to_ascii_lowercase();
    let known = match file.as_str() {
        "excel.exe" => "엑셀",
        "winword.exe" => "워드",
        "powerpnt.exe" => "PowerPoint",
        "hwp.exe" => "한글",
        "hcell.exe" => "한셀",
        "hshow.exe" => "한쇼",
        "notepad.exe" => "메모장",
        "mspaint.exe" => "그림판",
        "msedge.exe" => "Edge",
        "chrome.exe" => "Chrome",
        _ if shown.is_empty() => return paths::split_name(&file, false).0.to_string(),
        _ => return shown.trim_end_matches(".exe").to_string(),
    };
    known.to_string()
}

/// Windows용 테스트를 리눅스의 Wine에서 돌리는 중인지. Wine에는 휴지통과 복사 진행률이 없어 그 테스트만 건너뛴다.
#[cfg(test)]
pub fn on_wine() -> bool {
    #[cfg(windows)]
    {
        use ::windows::{
            core::{s, w},
            Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress},
        };
        let found = unsafe { GetProcAddress(GetModuleHandleW(w!("ntdll.dll")).unwrap(), s!("wine_get_version")) };
        if found.is_some() {
            println!("Wine에 없는 기능이라 건너뜁니다");
            return true;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_are_called_by_their_everyday_names() {
        assert_eq!(program_name(r"C:\Program Files\Microsoft Office\EXCEL.EXE", "Microsoft Excel"), "엑셀");
        assert_eq!(program_name(r"C:\HNC\Hwp.exe", "Hwp"), "한글");
        assert_eq!(program_name(r"C:\apps\Code.exe", "Visual Studio Code"), "Visual Studio Code");
        assert_eq!(program_name(r"C:\apps\viewer.exe", ""), "viewer");
    }
}
