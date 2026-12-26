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
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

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

/// 폴더 정리를 하지 않는 자리
#[derive(Debug, Clone, Default)]
pub struct OffLimits {
    /// Windows와 프로그램이 쓰는 폴더. 그 안쪽도 모두 하지 않는다
    pub closed: Vec<PathBuf>,
    /// 디스크의 맨 위와 사용자 폴더처럼, 정해진 폴더들이 놓인 자리. 그 안쪽 폴더에서는 해도 된다
    pub bare: Vec<PathBuf>,
}

/// 프로그램들이 임시 파일과 받아 둔 것을 놓는 자리
#[derive(Debug, Clone)]
pub struct DataPlaces {
    pub temp: PathBuf,
    /// 이 컴퓨터에서만 쓰는 것. `AppData\Local`
    pub local: PathBuf,
    /// 다른 컴퓨터로도 따라가는 것. `AppData\Roaming`
    pub roaming: PathBuf,
    pub profile: PathBuf,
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

/// 시험이 진짜 휴지통을 건드리지 않게 한다. 시험에서 쓰는 휴지통이 있는 폴더를 돌려준다.
#[cfg(test)]
pub fn private_trash() -> &'static Path {
    static ONCE: std::sync::OnceLock<tempfile::TempDir> = std::sync::OnceLock::new();
    let dir = ONCE.get_or_init(|| {
        let dir = tempfile::tempdir().unwrap();
        if cfg!(not(windows)) {
            // 이 프로세스의 다른 스레드가 환경 변수를 읽기 전에 한 번만 바꾼다.
            unsafe { std::env::set_var("XDG_DATA_HOME", dir.path()) };
        }
        dir
    });
    dir.path()
}

pub fn trash_items() -> Result<Vec<trash::TrashItem>> {
    trash::os_limited::list().map_err(trash_error)
}

/// 휴지통에서 꺼내 원래 자리에 놓는다. 그 자리는 비어 있어야 한다.
pub fn restore(item: trash::TrashItem) -> Result<()> {
    let kept = trash_place(&item);
    if !take_out(&item) {
        trash::os_limited::restore_all([item]).map_err(trash_error)?;
    }
    forget_trashed(&kept);
    Ok(())
}

pub fn purge(items: Vec<trash::TrashItem>) -> Result<()> {
    let kept: Vec<_> = items.iter().map(trash_place).collect();
    let done = trash::os_limited::purge_all(items).map_err(trash_error);
    kept.iter().for_each(|place| forget_trashed(place));
    done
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

/// 휴지통에 있는 것 가운데 `root` 디스크에 있는 것. 디스크마다 휴지통이 따로 있다.
pub fn trash_on(root: &Path) -> Vec<trash::TrashItem> {
    let items = trash_items().unwrap_or_default();
    items.into_iter().filter(|item| paths::is_inside(&trash_place(item), root)).collect()
}

/// 휴지통에 있는 것 가운데 고른 것만 완전히 지운다.
pub fn purge_ids(ids: &[String]) -> Result<()> {
    let ids: HashSet<&str> = ids.iter().map(String::as_str).collect();
    purge(trash_items()?.into_iter().filter(|item| ids.contains(&*item.id.to_string_lossy())).collect())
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

    #[test]
    fn a_folder_tells_whether_files_can_be_added() {
        let tmp = tempfile::tempdir().unwrap();
        let denied = |dir: &Path| can_add(dir).err().map(|error| error.kind());
        assert_eq!(denied(tmp.path()), None);
        assert_eq!(denied(&tmp.path().join("없음")), Some(std::io::ErrorKind::NotFound));
        #[cfg(windows)]
        if !on_wine() {
            // 모두에게서 파일을 만드는 권한만 뺀다.
            let deny = ["/deny", "*S-1-1-0:(WD)"];
            assert!(std::process::Command::new("icacls").arg(tmp.path()).args(deny).output().unwrap().status.success());
            assert_eq!(denied(tmp.path()), Some(std::io::ErrorKind::PermissionDenied));
            assert!(std::fs::write(tmp.path().join("a.txt"), "").is_err());
        }
    }
}
