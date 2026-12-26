//! Windows 기능. 원래 탐색기가 쓰는 것과 같은 Windows 기능을 부른다.

mod clipboard;
mod disks;
mod files;
mod locations;
mod pictures;
mod registry;
mod run;
mod share;
mod shell;
mod sta;
mod takeover;
mod templates;
#[cfg(test)]
mod tests;

pub use clipboard::{
    clear_clipboard, clipboard, clipboard_picture, clipboard_signature, clipboard_text, drag_out, modifiers,
    set_clipboard,
};
pub use disks::{disk_signature, disks, is_connected, is_ejectable, is_far, responds, volume_alive, volume_of};
pub use files::{
    arrived, can_add, copy_file, copy_link, copy_times, create_dir_like, flush, is_online, last_used, programs_using,
    remove_dir, remove_file, rename, set_modified, size_on_disk, UncachedReader,
};
pub use locations::{locations, network};
pub use pictures::{decode_picture, small_picture};
pub use run::{from_local, is_downloaded, local_time, origin, set_origin, usual_places, vars_now, Group};
pub use share::{connect, disconnect, forget_password, save_password, saved_password, share_of, space};
pub use shell::{
    change_program, choose_program, create_shortcut, elevated, empty_trash, forget_trashed, icon, open,
    open_drive_optimizer, open_in_explorer, open_storage_settings, open_terminal, open_website, open_with, programs,
    recent_files, run_as_admin, shortcut_target, show_menu, show_properties, take_out, thumbnail, trash, trash_info,
    trash_place,
};
pub use takeover::{is_default_explorer, set_default_explorer};
pub use templates::{create_from_template, new_shortcut, new_templates};

use super::{DataPlaces, Flags, OffLimits, ODD_NAME};
use crate::{
    error::{classify_code, AppError, ErrorCode, Result},
    model::KnownFolder,
    paths,
};
use parking_lot::Mutex;
use std::{
    cell::OnceCell,
    collections::HashMap,
    ffi::OsString,
    fs::Metadata,
    io,
    os::windows::{ffi::OsStringExt, fs::MetadataExt},
    path::{Component, Path, PathBuf},
    sync::LazyLock,
};
use windows::{
    core::{w, GUID, HRESULT, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{ERROR_SUCCESS, HWND, LPARAM, POINT, WPARAM},
        Storage::FileSystem::{FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_READONLY, FILE_ATTRIBUTE_SYSTEM},
        System::{
            Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
            Diagnostics::Debug::{SetErrorMode, SEM_FAILCRITICALERRORS},
            Environment::ExpandEnvironmentStringsW,
            LibraryLoader::GetModuleHandleW,
            Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD},
        },
        UI::{
            HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi},
            Shell::{
                FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads, FOLDERID_Music, FOLDERID_Pictures,
                FOLDERID_Videos, SHGetKnownFolderPath, KF_FLAG_DEFAULT,
            },
            WindowsAndMessaging::{
                GetAncestor, LoadImageW, MessageBoxW, PostMessageW, SetWindowPos, ShowWindow, WindowFromPoint, GA_ROOT,
                ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTCOLOR, MB_ICONERROR, MB_OK, SM_CXICON, SM_CXSMICON,
                SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOZORDER, SW_HIDE, SW_SHOWNA, WM_SETICON,
            },
        },
    },
};

pub const NAME: &str = "windows";
pub const SHORTCUT_EXT: &str = ".lnk";

pub fn flags(_name: &str, meta: &Metadata) -> Flags {
    let attributes = meta.file_attributes();
    let has = |flag: u32| attributes & flag != 0;
    let hidden = has(FILE_ATTRIBUTE_HIDDEN.0);
    Flags {
        hidden,
        // 탐색기의 ‘보호된 운영 체제 파일’은 숨김과 시스템이 함께 붙은 것이다.
        system: hidden && has(FILE_ATTRIBUTE_SYSTEM.0),
        read_only: has(FILE_ATTRIBUTE_READONLY.0),
    }
}

/// 앱을 켤 때 한 번 부른다. 빈 카드 리더를 읽어도 Windows가 ‘디스크를 넣으세요’ 창을 띄우지 않게 한다.
pub fn quiet() {
    unsafe { SetErrorMode(SEM_FAILCRITICALERRORS) };
}

/// 확인을 누를 때까지 기다리는 오류 창
pub fn alert(title: &str, text: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(title), MB_ICONERROR | MB_OK) };
}

/// 설정 > 접근성 > 텍스트 크기. 1이 100%
pub fn text_scale() -> f64 {
    let (mut percent, mut size) = (100u32, size_of::<u32>() as u32);
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Accessibility"),
            w!("TextScaleFactor"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut percent).cast()),
            Some(&mut size),
        )
    };
    if result == ERROR_SUCCESS {
        f64::from(percent.clamp(100, 225)) / 100.0
    } else {
        1.0
    }
}

/// 화면의 이 자리에서 맨 위에 보이는 창
pub fn window_at(x: i32, y: i32) -> Option<isize> {
    let window = unsafe { GetAncestor(WindowFromPoint(POINT { x, y }), GA_ROOT) };
    (!window.is_invalid()).then_some(window.0 as isize)
}

/// 포커스를 옮기지 않고 창을 보이거나 감춘다.
pub fn show_window(window: isize, visible: bool) {
    let _ = unsafe { ShowWindow(HWND(window as *mut _), if visible { SW_SHOWNA } else { SW_HIDE }) };
}

/// 창의 자리와 크기를 한 번에 바꾼다. 창을 만든 스레드가 바빠도 기다리지 않는다.
pub fn place_window(window: isize, x: i32, y: i32, width: i32, height: i32) {
    let flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_ASYNCWINDOWPOS;
    let _ = unsafe { SetWindowPos(HWND(window as *mut _), None, x, y, width, height, flags) };
}

/// 창과 작업 표시줄에 앱의 아이콘을 넣는다. 실행 파일에는 크기마다 따로 그린 것이 들어 있고, 그 가운데 모니터의 배율에
/// 맞는 것을 고른다. 맡겨 두면 가장 큰 그림 하나를 그 자리에서 줄여 쓰느라 줄과 색이 뭉개진다.
pub fn set_app_icon(window: isize) {
    /// `tauri-build`가 아이콘을 넣어 두는 번호
    const APP_ICON: usize = 32512;
    /// 크기마다 한 번만 꺼내고 앱이 끝날 때까지 쓴다.
    static ICONS: LazyLock<Mutex<HashMap<i32, isize>>> = LazyLock::new(Mutex::default);
    let window = HWND(window as *mut _);
    for (kind, width) in [(ICON_SMALL, SM_CXSMICON), (ICON_BIG, SM_CXICON)] {
        let icon = unsafe {
            let size = GetSystemMetricsForDpi(width, GetDpiForWindow(window));
            *ICONS.lock().entry(size).or_insert_with(|| {
                let program = GetModuleHandleW(None).ok().map(Into::into);
                let name = PCWSTR(APP_ICON as *const u16);
                LoadImageW(program, name, IMAGE_ICON, size, size, LR_DEFAULTCOLOR).map_or(0, |icon| icon.0 as isize)
            })
        };
        if icon != 0 {
            let _ = unsafe { PostMessageW(Some(window), WM_SETICON, WPARAM(kind as usize), LPARAM(icon)) };
        }
    }
}

/// 입력한 글자를 경로로 바꾼다. `%APPDATA%` 같은 변수를 풀고 `C:`는 `C:\`로 본다.
pub fn expand(text: &str) -> PathBuf {
    let text = text.trim().trim_matches('"').trim();
    let source = HSTRING::from(text);
    let expanded = unsafe {
        let size = ExpandEnvironmentStringsW(&source, None) as usize;
        let mut buffer = vec![0; size.max(1)];
        ExpandEnvironmentStringsW(&source, Some(&mut buffer));
        from_wide(&buffer)
    };
    let expanded = expanded.replace('/', r"\");
    // `\\서버`는 Rust가 전체 경로로 보지 않아서, 정리하면 앞의 `\`가 하나 사라진다.
    if let Some(server) = paths::server(Path::new(&expanded)) {
        return PathBuf::from(format!(r"\\{server}"));
    }
    let is_drive = expanded.len() == 2 && expanded.ends_with(':') && expanded.as_bytes()[0].is_ascii_alphabetic();
    let expanded = if is_drive { format!("{expanded}\\") } else { expanded };
    paths::normalize(Path::new(&expanded))
}

/// Windows 11의 탐색기가 처음에 보여 주는 차례
pub fn known_folders() -> Vec<KnownFolder> {
    [
        (FOLDERID_Desktop, "바탕화면"),
        (FOLDERID_Downloads, "다운로드"),
        (FOLDERID_Documents, "문서"),
        (FOLDERID_Pictures, "사진"),
        (FOLDERID_Music, "음악"),
        (FOLDERID_Videos, "동영상"),
    ]
    .into_iter()
    .filter_map(|(id, name)| Some(KnownFolder { path: paths::display(&known_folder(&id)?), name: name.into() }))
    .filter(|folder| Path::new(&folder.path).is_dir())
    .collect()
}

pub fn off_limits() -> OffLimits {
    use windows::Win32::UI::Shell::{
        FOLDERID_LocalAppData, FOLDERID_Profile, FOLDERID_ProgramData, FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86,
        FOLDERID_Public, FOLDERID_UserProfiles, FOLDERID_Windows,
    };
    let above = |dir: PathBuf| dir.parent().map(Path::to_path_buf);
    let windows = known_folder(&FOLDERID_Windows);
    let programs = [FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86, FOLDERID_ProgramData];
    // `AppData`에는 앱마다의 설정과 기록이 들어 있다.
    let data = known_folder(&FOLDERID_LocalAppData).and_then(above);
    let people = [FOLDERID_UserProfiles, FOLDERID_Profile, FOLDERID_Public];
    OffLimits {
        bare: windows.clone().and_then(above).into_iter().chain(people.iter().filter_map(known_folder)).collect(),
        closed: windows.into_iter().chain(programs.iter().filter_map(known_folder)).chain(data).collect(),
    }
}

pub fn data_places() -> Option<DataPlaces> {
    use windows::Win32::UI::Shell::{FOLDERID_LocalAppData, FOLDERID_Profile, FOLDERID_RoamingAppData};
    Some(DataPlaces {
        // 짧은 이름(`MINJI~1`)으로 적혀 있기도 하다. 다른 경로와 견주려면 온전한 이름이어야 한다.
        temp: std::fs::canonicalize(std::env::temp_dir()).map(|dir| paths::display(&dir).into()).ok()?,
        local: known_folder(&FOLDERID_LocalAppData)?,
        roaming: known_folder(&FOLDERID_RoamingAppData)?,
        profile: known_folder(&FOLDERID_Profile)?,
    })
}

fn known_folder(id: &GUID) -> Option<PathBuf> {
    let path = unsafe { SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None) }.ok()?;
    Some(PathBuf::from(take_text(path)))
}

/// 휴지통과 복사 기능이 돌려주는 오류 번호
pub fn trash_code(code: i32) -> ErrorCode {
    error_code(HRESULT(code))
}

fn error_code(code: HRESULT) -> ErrorCode {
    use windows::Win32::UI::Shell::*;
    match code {
        COPYENGINE_E_USER_CANCELLED | COPYENGINE_E_CANCELLED => ErrorCode::Cancelled,
        COPYENGINE_E_REQUIRES_ELEVATION
        | COPYENGINE_E_ACCESS_DENIED_SRC
        | COPYENGINE_E_ACCESS_DENIED_DEST
        | COPYENGINE_E_ACCESSDENIED_READONLY => ErrorCode::AccessDenied,
        COPYENGINE_E_SHARING_VIOLATION_SRC | COPYENGINE_E_SHARING_VIOLATION_DEST => ErrorCode::InUse,
        COPYENGINE_E_PATH_NOT_FOUND_SRC | COPYENGINE_E_PATH_NOT_FOUND_DEST => ErrorCode::NotFound,
        COPYENGINE_E_NET_DISCONNECT_SRC | COPYENGINE_E_NET_DISCONNECT_DEST | COPYENGINE_E_CANT_REACH_SOURCE => {
            ErrorCode::Disconnected
        }
        COPYENGINE_E_DISK_FULL | COPYENGINE_E_DISK_FULL_CLEAN | COPYENGINE_E_REMOVABLE_FULL => ErrorCode::DiskFull,
        COPYENGINE_E_ALREADY_EXISTS_NORMAL
        | COPYENGINE_E_ALREADY_EXISTS_READONLY
        | COPYENGINE_E_ALREADY_EXISTS_SYSTEM
        | COPYENGINE_E_ALREADY_EXISTS_FOLDER => ErrorCode::AlreadyExists,
        COPYENGINE_E_RECYCLE_FORCE_NUKE
        | COPYENGINE_E_RECYCLE_SIZE_TOO_BIG
        | COPYENGINE_E_RECYCLE_PATH_TOO_LONG
        | COPYENGINE_E_RECYCLE_BIN_NOT_FOUND => ErrorCode::NoRecycleBin,
        _ => win32(code).and_then(classify_code).unwrap_or(ErrorCode::Other),
    }
}

/// `0x8007....`이면 Windows 오류 번호를 꺼낸다.
fn win32(code: HRESULT) -> Option<i32> {
    ((code.0 as u32) >> 16 == 0x8007).then_some(code.0 & 0xFFFF)
}

impl From<windows::core::Error> for AppError {
    fn from(err: windows::core::Error) -> Self {
        Self::new(error_code(err.code()), err.message())
    }
}

fn io_error(err: windows::core::Error) -> io::Error {
    match win32(err.code()) {
        Some(code) => io::Error::from_raw_os_error(code),
        None => io::Error::other(err.message()),
    }
}

/// 이 스레드에서 셸 기능을 쓸 수 있게 한 뒤 부른다.
fn com<T>(op: impl FnOnce() -> T) -> T {
    struct Apartment(bool);
    impl Drop for Apartment {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }
    thread_local!(static APARTMENT: OnceCell<Apartment> = const { OnceCell::new() });
    APARTMENT.with(|cell| {
        cell.get_or_init(|| {
            Apartment(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.is_ok())
        });
    });
    op()
}

/// 셸이 아는 모양의 경로. 셸 기능은 `\\?\`가 붙은 경로를 받지 않는다.
fn shell_path(path: &Path) -> HSTRING {
    HSTRING::from(paths::display(path))
}

/// 셸이 반드시 이 파일로 알아듣는 경로. 셸은 이름 끝의 점과 빈칸을 떼고 찾아서 다른 파일을 건드릴 수 있다.
/// 그런 이름은 다른 운영체제에서 만들어 가져온 파일에만 있다.
fn shell_item_path(path: &Path) -> Result<HSTRING> {
    let is_odd = |part| matches!(part, Component::Normal(name) if name.to_string_lossy().ends_with(['.', ' ']));
    if path.components().any(is_odd) {
        return Err(AppError::new(ErrorCode::InvalidName, ODD_NAME).at(path));
    }
    Ok(shell_path(path))
}

/// 0에서 끝나는 글자
fn from_wide(buffer: &[u16]) -> String {
    let end = buffer.iter().position(|c| *c == 0).unwrap_or(buffer.len());
    OsString::from_wide(&buffer[..end]).to_string_lossy().into_owned()
}

/// Windows가 만들어 준 글자를 가져오고 메모리를 돌려준다.
fn take_text(text: PWSTR) -> String {
    if text.is_null() {
        return String::new();
    }
    unsafe {
        let out = from_wide(text.as_wide());
        CoTaskMemFree(Some(text.0 as *const _));
        out
    }
}
