//! 원래 탐색기와 같은 일을 하는 셸 기능. 열기, 우클릭 메뉴, 속성, 바로 가기, 관리자 권한 작업.

use super::{
    com, from_wide, known_folder, shell_item_path, shell_path,
    sta::{shell_thread, with_menu},
    take_text,
};
use crate::{
    error::{AppError, ErrorCode, Result},
    listing::millis,
    model::{Program, Programs, ShortcutTarget},
    paths,
    platform::{program_name, Elevated, ODD_NAME},
    preview::picture,
};
use std::{
    fs, mem,
    path::{Component, Path, PathBuf},
};
use windows::{
    core::{h, w, Interface, Owned, HSTRING, PCSTR, PCWSTR, PWSTR},
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND, LPARAM, POINT, SIZE, WPARAM},
        Graphics::Gdi::{
            GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
            HBITMAP,
        },
        Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, WIN32_FIND_DATAW},
        System::Com::{CoCreateInstance, IDataObject, IPersistFile, CLSCTX_ALL, CLSCTX_INPROC_SERVER, STGM_READ},
        UI::{
            Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_SHIFT},
            Shell::{Common::ITEMIDLIST, *},
            WindowsAndMessaging::{
                CreatePopupMenu, DestroyMenu, PostMessageW, SetForegroundWindow, TrackPopupMenuEx, HMENU,
                SW_SHOWNORMAL, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_NULL,
            },
        },
    },
};

/// 셸이 항목을 가리키는 방법
pub(super) struct Pidl(pub *mut ITEMIDLIST);

impl Pidl {
    fn of(path: &Path) -> Result<Self> {
        let mut pidl = std::ptr::null_mut();
        unsafe { SHParseDisplayName(&shell_item_path(path)?, None, &mut pidl, 0, None) }
            .map_err(|e| AppError::from(e).at(path))?;
        Ok(Self(pidl))
    }
}

impl Drop for Pidl {
    fn drop(&mut self) {
        unsafe { ILFree(Some(self.0)) };
    }
}

fn items(paths: &[PathBuf]) -> Result<IShellItemArray> {
    let pidls: Vec<Pidl> = paths.iter().map(|p| Pidl::of(p)).collect::<Result<_>>()?;
    let pointers: Vec<*const ITEMIDLIST> = pidls.iter().map(|p| p.0.cast_const()).collect();
    Ok(unsafe { SHCreateShellItemArrayFromIDLists(&pointers) }?)
}

pub(super) fn data_object(paths: &[PathBuf]) -> Result<IDataObject> {
    Ok(unsafe { items(paths)?.BindToHandler(None, &BHID_DataObject) }?)
}

fn item(path: &Path) -> Result<IShellItem> {
    unsafe { SHCreateItemFromParsingName(&shell_item_path(path)?, None) }.map_err(|e| AppError::from(e).at(path))
}

fn window(handle: isize) -> HWND {
    HWND(handle as *mut _)
}

// ── 열기 ──────────────────────────────────────────────────────

/// Windows의 보안 확인을 그대로 거친다. 확인 창에서 취소한 것은 오류가 아니다.
/// 열지 못하면 Windows가 까닭을 알리는 창을 띄운다. `quiet`면 띄우지 않는다.
fn execute(verb: PCWSTR, file: &HSTRING, parameters: &str, directory: Option<&Path>, quiet: bool) -> Result<()> {
    let (parameters, directory) = (HSTRING::from(parameters), directory.map(shell_path));
    com(|| {
        let mut info = SHELLEXECUTEINFOW {
            cbSize: mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOASYNC | if quiet { SEE_MASK_FLAG_NO_UI } else { 0 },
            lpVerb: verb,
            lpFile: PCWSTR(file.as_ptr()),
            lpParameters: PCWSTR(parameters.as_ptr()),
            lpDirectory: directory.as_ref().map_or(PCWSTR::null(), |directory| PCWSTR(directory.as_ptr())),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        match unsafe { ShellExecuteExW(&mut info) } {
            Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(()),
            done => Ok(done?),
        }
    })
}

fn folder_of(path: &Path) -> &Path {
    path.parent().unwrap_or(path)
}

pub fn open(path: &Path) -> Result<()> {
    execute(PCWSTR::null(), &shell_item_path(path)?, "", Some(folder_of(path)), false).map_err(|e| e.at(path))
}

/// 인터넷 주소를 평소에 쓰는 브라우저로 연다. 다른 것은 열지 않는다.
pub fn open_website(url: &str) -> Result<()> {
    let lower = url.to_ascii_lowercase();
    let is_website = ["http://", "https://"].iter().any(|scheme| lower.starts_with(scheme));
    if !is_website || url.contains(|c: char| c.is_whitespace() || c.is_control() || c == '"') {
        return Err(AppError::unsupported("인터넷 주소가 아닙니다"));
    }
    execute(PCWSTR::null(), &HSTRING::from(url), "", None, false)
}

pub fn run_as_admin(path: &Path) -> Result<()> {
    execute(w!("runas"), &shell_item_path(path)?, "", Some(folder_of(path)), false).map_err(|e| e.at(path))
}

/// Windows 터미널로 열고, 없으면 PowerShell로 연다.
pub fn open_terminal(dir: &Path) -> Result<()> {
    execute(PCWSTR::null(), h!("wt.exe"), "-d .", Some(dir), true)
        .or_else(|_| execute(PCWSTR::null(), h!("powershell.exe"), "-NoExit", Some(dir), false))
        .map_err(|e| e.at(dir))
}

/// 원래 탐색기로 연다. 파일이면 그 파일이 선택된 채로 나온다. 다른 컴퓨터에 로그인하는 창도 탐색기가 띄워 준다.
pub fn open_in_explorer(path: &Path) -> Result<()> {
    let shown = paths::display(path);
    let parameters = match paths::server(path) {
        Some("") => "shell:NetworkPlacesFolder".to_string(),
        None if path.is_file() => format!("/select,\"{shown}\""),
        _ => format!("\"{shown}\""),
    };
    execute(PCWSTR::null(), h!("explorer.exe"), &parameters, None, false).map_err(|e| e.at(path))
}

/// Windows의 저장소 설정. 업데이트 파일과 이전 Windows는 거기에서 지운다.
pub fn open_storage_settings() -> Result<()> {
    execute(PCWSTR::null(), h!("ms-settings:storagesense"), "", None, false)
}

/// Windows의 드라이브 최적화
pub fn open_drive_optimizer() -> Result<()> {
    execute(PCWSTR::null(), h!("dfrgui.exe"), "", None, false)
}

// ── 프로그램 ──────────────────────────────────────────────────

fn extension(path: &Path) -> Option<HSTRING> {
    Some(HSTRING::from(format!(".{}", path.extension()?.to_string_lossy())))
}

pub fn programs(path: &Path) -> Programs {
    let Some(ext) = extension(path) else { return Programs { default: None, others: Vec::new() } };
    com(|| {
        let ask = |what| associated(&ext, what).unwrap_or_default();
        let (exe, shown) = (ask(ASSOCSTR_EXECUTABLE), ask(ASSOCSTR_FRIENDLYAPPNAME));
        let default = (!exe.is_empty() || !shown.is_empty()).then(|| Program {
            name: program_name(&exe, &shown),
            id: if exe.is_empty() { shown.clone() } else { exe },
        });
        let mut others: Vec<Program> = Vec::new();
        for handler in handlers(&ext) {
            let (Ok(id), Ok(shown)) = (unsafe { handler.GetName() }, unsafe { handler.GetUIName() }) else { continue };
            let id = take_text(id);
            let name = program_name(&id, &take_text(shown));
            if !others.iter().chain(&default).any(|p| p.name == name || p.id.eq_ignore_ascii_case(&id)) {
                others.push(Program { id, name });
            }
        }
        Programs { default, others }
    })
}

/// 확장자에 연결된 프로그램 정보. 연결이 없으면 `None`
pub(super) fn associated(ext: &HSTRING, what: ASSOCSTR) -> Option<String> {
    let mut buffer = [0u16; 1024];
    let mut size = buffer.len() as u32;
    let flags = ASSOCF_INIT_IGNOREUNKNOWN | ASSOCF_NOTRUNCATE;
    let result =
        unsafe { AssocQueryStringW(flags, what, ext, PCWSTR::null(), Some(PWSTR(buffer.as_mut_ptr())), &mut size) };
    result.is_ok().then(|| from_wide(&buffer)).filter(|text| !text.is_empty())
}

fn handlers(ext: &HSTRING) -> Vec<IAssocHandler> {
    let mut out = Vec::new();
    if let Ok(list) = unsafe { SHAssocEnumHandlers(ext, ASSOC_FILTER_RECOMMENDED) } {
        loop {
            let mut next = [None];
            let mut count = 0;
            if unsafe { list.Next(&mut next, Some(&mut count)) }.is_err() || count == 0 {
                break;
            }
            out.extend(next.into_iter().flatten());
        }
    }
    out
}

/// Windows가 이 종류의 파일에 권하는 프로그램만 부를 수 있다. 아무 프로그램이나 실행하는 길은 두지 않는다.
pub fn open_with(path: &Path, program: &str) -> Result<()> {
    let ext = extension(path).ok_or_else(|| AppError::unsupported("연결된 프로그램이 없습니다").at(path))?;
    com(|| {
        for handler in handlers(&ext) {
            let id = unsafe { handler.GetName() }.map(take_text).unwrap_or_default();
            if id.eq_ignore_ascii_case(program) {
                return Ok(unsafe { handler.Invoke(&data_object(&[path.to_path_buf()])?) }?);
            }
        }
        Err(AppError::new(ErrorCode::NotFound, "프로그램을 찾을 수 없습니다").at(path))
    })
}

/// ‘다른 프로그램 고르기’. 고른 프로그램으로 한 번 연다.
pub fn choose_program(path: &Path, owner: isize) -> Result<()> {
    let file = shell_item_path(path)?;
    com(|| {
        let info = OPENASINFO {
            pcszFile: PCWSTR(file.as_ptr()),
            pcszClass: PCWSTR::null(),
            oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_EXEC,
        };
        match unsafe { SHOpenWithDialog(Some(window(owner)), &info) } {
            Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(()),
            done => Ok(done?),
        }
    })
}

/// 원래 탐색기의 ‘연결 프로그램’ 창. 여기에서 ‘항상’을 누르면 기본 프로그램이 바뀐다.
pub fn change_program(path: &Path) -> Result<()> {
    execute(w!("openas"), &shell_item_path(path)?, "", Some(folder_of(path)), false).map_err(|e| e.at(path))
}

// ── Windows 메뉴와 속성 ───────────────────────────────────────

struct Popup(HMENU);

impl Drop for Popup {
    fn drop(&mut self) {
        let _ = unsafe { DestroyMenu(self.0) };
    }
}

/// 원래 탐색기의 전체 우클릭 메뉴를 띄우고, 고른 것을 실행한다.
/// `background`면 폴더의 빈 곳을 눌렀을 때의 메뉴다. 자리는 화면 전체 기준이다.
pub fn show_menu(paths: &[PathBuf], background: bool, owner: isize, x: i32, y: i32) -> Result<()> {
    const FIRST: u32 = 1;
    const LAST: u32 = 0x7FFF;
    let paths = paths.to_vec();
    shell_thread().run(move |host| unsafe {
        let Some(first) = paths.first() else { return Ok(()) };
        let menu: IContextMenu = if background {
            let folder: IShellFolder = item(first)?.BindToHandler(None, &BHID_SFObject)?;
            folder.CreateViewObject(host)?
        } else {
            items(&paths)?.BindToHandler(None, &BHID_SFUIObject)?
        };
        let pressed = |key: u16| GetKeyState(i32::from(key)) < 0;
        let popup = Popup(CreatePopupMenu()?);
        let mut flags = if background { CMF_NORMAL } else { CMF_NORMAL | CMF_ITEMMENU };
        if pressed(VK_SHIFT.0) {
            flags |= CMF_EXTENDEDVERBS;
        }
        menu.QueryContextMenu(popup.0, 0, FIRST, LAST, flags).ok()?;
        // 메뉴 밖을 누르면 닫히도록 앞으로 가져온다.
        let _ = SetForegroundWindow(host);
        let picked =
            with_menu(&menu, || TrackPopupMenuEx(popup.0, (TPM_RETURNCMD | TPM_RIGHTBUTTON).0, x, y, host, None)).0;
        let _ = PostMessageW(Some(host), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = SetForegroundWindow(window(owner));
        if picked < FIRST as i32 {
            return Ok(());
        }
        let command = (picked as u32 - FIRST) as usize;
        let directory = shell_path(if background { first } else { folder_of(first) });
        let mut mask = SEE_MASK_UNICODE | CMIC_MASK_PTINVOKE;
        if pressed(VK_SHIFT.0) {
            mask |= CMIC_MASK_SHIFT_DOWN;
        }
        if pressed(VK_CONTROL.0) {
            mask |= CMIC_MASK_CONTROL_DOWN;
        }
        let info = CMINVOKECOMMANDINFOEX {
            cbSize: mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
            fMask: mask,
            hwnd: window(owner),
            // 글자 대신 몇 번째 항목인지를 넣는다.
            lpVerb: PCSTR(command as *const u8),
            lpVerbW: PCWSTR(command as *const u16),
            lpDirectoryW: PCWSTR(directory.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ptInvoke: POINT { x, y },
            ..Default::default()
        };
        match menu.InvokeCommand((&raw const info).cast()) {
            Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(()),
            done => Ok(done?),
        }
    })
}

pub fn show_properties(paths: &[PathBuf], owner: isize) -> Result<()> {
    let paths = paths.to_vec();
    shell_thread().run(move |_| unsafe {
        match paths.as_slice() {
            [] => Ok(()),
            [path] => SHObjectProperties(Some(window(owner)), SHOP_FILEPATH, &shell_item_path(path)?, PCWSTR::null())
                .ok()
                .map_err(|e| AppError::from(e).at(path)),
            many => Ok(SHMultiFileProperties(&data_object(many)?, 0)?),
        }
    })
}

// ── 바로 가기 ─────────────────────────────────────────────────

pub fn create_shortcut(target: &Path, link: &Path) -> Result<()> {
    com(|| unsafe {
        let shortcut: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        shortcut.SetPath(&shell_item_path(target)?)?;
        if !target.is_dir() {
            shortcut.SetWorkingDirectory(&shell_path(folder_of(target)))?;
        }
        shortcut.cast::<IPersistFile>()?.Save(&shell_path(link), true)?;
        Ok(())
    })
}

/// 바로 가기가 가리키는 파일. 제어판처럼 파일이 아닌 곳을 가리키면 `None`
pub fn shortcut_target(path: &Path) -> Option<ShortcutTarget> {
    let is_link = path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("lnk"));
    let (target, was_dir) = is_link.then(|| com(|| read_shortcut(path)))??;
    let meta = super::responds(&target).then(|| fs::metadata(&target).ok()).flatten();
    Some(ShortcutTarget {
        path: paths::display(&target),
        is_dir: meta.as_ref().map_or(was_dir, fs::Metadata::is_dir),
        exists: meta.is_some(),
    })
}

/// 가리키는 경로와, 만들 때 폴더였는지. 대상을 직접 확인하지는 않는다.
fn read_shortcut(path: &Path) -> Option<(PathBuf, bool)> {
    unsafe {
        let shortcut: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
        shortcut.cast::<IPersistFile>().ok()?.Load(&shell_path(path), STGM_READ).ok()?;
        let mut buffer = [0u16; 1024];
        let mut found = WIN32_FIND_DATAW::default();
        shortcut.GetPath(&mut buffer, &mut found, 0).ok()?;
        let mut target = from_wide(&buffer);
        if target.is_empty() {
            // 아주 긴 경로는 셸의 표시로만 적혀 있다.
            let pidl = Pidl(shortcut.GetIDList().ok()?);
            if pidl.0.is_null() {
                return None;
            }
            target = take_text(SHGetNameFromIDList(pidl.0, SIGDN_FILESYSPATH).ok()?);
        }
        let was_dir = found.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0;
        (!target.is_empty()).then(|| (PathBuf::from(target), was_dir))
    }
}

/// Windows가 기억하는 최근 파일과 연 시각
pub fn recent_files() -> Vec<(PathBuf, i64)> {
    const MAX: usize = 300;
    let Some(dir) = known_folder(&FOLDERID_Recent) else { return Vec::new() };
    let mut links: Vec<(PathBuf, i64)> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|item| item.path().extension().is_some_and(|ext| ext.eq_ignore_ascii_case("lnk")))
        .filter_map(|item| Some((item.path(), millis(item.metadata().ok()?.modified()))))
        .collect();
    links.sort_by_key(|(_, at)| std::cmp::Reverse(*at));
    links.truncate(MAX);
    com(|| {
        links
            .into_iter()
            .filter_map(|(link, at)| read_shortcut(&link).filter(|(_, was_dir)| !was_dir).map(|(path, _)| (path, at)))
            .collect()
    })
}

// ── 아이콘 ────────────────────────────────────────────────────

/// 프로그램과 바로 가기의 아이콘(PNG)
pub fn icon(path: &Path, size: u32) -> Result<Vec<u8>> {
    image(path, size, SIIGBF_ICONONLY)
}

/// 원래 탐색기가 보여 주는 것과 같은 축소판(PNG). Windows가 이미 만들어 둔 것이 있으면 그것을 쓴다.
pub fn thumbnail(path: &Path, side: u32) -> Result<Vec<u8>> {
    image(path, side, SIIGBF_THUMBNAILONLY)
}

/// 오래 걸려서 Windows가 아직 만들고 있는지
fn is_late(error: &windows::core::Error) -> bool {
    matches!(error.code(), WTS_E_EXTRACTIONPENDING | WTS_E_EXTRACTIONTIMEDOUT)
}

fn image(path: &Path, size: u32, what: SIIGBF) -> Result<Vec<u8>> {
    com(|| unsafe {
        let factory: IShellItemImageFactory = item(path)?.cast()?;
        let bitmap = factory.GetImage(SIZE { cx: size as i32, cy: size as i32 }, what).map_err(|e| {
            if is_late(&e) {
                AppError::new(ErrorCode::InUse, e.message()).at(path)
            } else {
                e.into()
            }
        })?;
        let bitmap = Owned::new(bitmap);
        file_of(*bitmap)
    })
}

/// 그림의 점들과 너비, 높이. 위에서부터 적은 BGRA다.
pub(super) unsafe fn pixels_of(bitmap: HBITMAP) -> Option<(Vec<u8>, u32, u32)> {
    let mut info = BITMAP::default();
    unsafe { GetObjectW(bitmap.into(), mem::size_of::<BITMAP>() as i32, Some((&raw mut info).cast())) };
    let (width, height) = (info.bmWidth, info.bmHeight.abs());
    let mut header = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            // 음수면 위에서부터 적는다.
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = vec![0u8; width as usize * height as usize * 4];
    let lines = unsafe {
        let screen = GetDC(None);
        let lines =
            GetDIBits(screen, bitmap, 0, height as u32, Some(pixels.as_mut_ptr().cast()), &mut header, DIB_RGB_COLORS);
        ReleaseDC(None, screen);
        lines
    };
    (lines != 0 && !pixels.is_empty()).then_some((pixels, width as u32, height as u32))
}

unsafe fn file_of(bitmap: HBITMAP) -> Result<Vec<u8>> {
    let failed = || AppError::other("아이콘을 읽지 못했습니다");
    let (mut pixels, width, height) = unsafe { pixels_of(bitmap) }.ok_or_else(failed)?;
    for pixel in pixels.chunks_exact_mut(4) {
        // 투명도가 미리 곱해져 있어 되돌린다.
        let alpha = u32::from(pixel[3]);
        if alpha > 0 && alpha < 255 {
            for color in &mut pixel[..3] {
                *color = ((u32::from(*color) * 255 + alpha / 2) / alpha).min(255) as u8;
            }
        }
    }
    picture::png(pixels, width, height).ok_or_else(failed)
}

// ── 휴지통과 관리자 권한 ──────────────────────────────────────

/// 휴지통으로 보내고, 그 안에서 이것을 가리키는 이름을 돌려준다. 이름을 알면 휴지통을 다 읽지 않고도 도로 꺼낸다.
/// `IFileOperation`은 휴지통에 넣을 수 없는 것을 묻지 않고 지울 수 있어서, 휴지통에 넣기만 하는 길을 쓴다.
pub fn trash(path: &Path, _exactly: bool) -> Result<Option<String>> {
    // 다른 디스크로 이어진 길로 왔으면 그 디스크의 휴지통에 넣는다.
    let path = paths::real(path);
    // `NUL.txt`처럼 셸이 파일이 아니라 장치로 알아듣는 이름도 있다.
    let is_odd =
        |part| matches!(part, Component::Normal(name) if paths::validate_name(&name.to_string_lossy()).is_err());
    if path.components().any(is_odd) {
        return Err(AppError::new(ErrorCode::InvalidName, ODD_NAME));
    }
    com(|| unsafe {
        let bin: IShellItem = SHGetKnownFolderItem(&FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, None)?;
        let item = item(&path)?;
        let source: ITransferSource = item.GetParent()?.BindToHandler(None, &BHID_Transfer)?;
        let trashed = source.RecycleItem(&item, &bin, TSF_NORMAL.0 as u32)?;
        Ok(trashed.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING).ok().map(take_text))
    })
}

/// 넣을 때와 같은 길로 휴지통에서 꺼내 원래 자리에 놓는다. 놓지 못했으면 거짓이고, 그때는 아무것도 바뀌지 않았다.
/// `IFileOperation`은 파일마다 한 벌씩 차려야 해서 하나에 40ms쯤 걸린다. 수천 개를 되돌리면 몇 분이 된다.
pub fn take_out(trashed: &trash::TrashItem) -> bool {
    let moved = || -> Result<()> {
        let inside = item(&trash_place(trashed))?;
        let folder = item(&trashed.original_parent)?;
        unsafe {
            let source: ITransferSource = inside.GetParent()?.BindToHandler(None, &BHID_Transfer)?;
            source.MoveItem(&inside, &folder, &HSTRING::from(trashed.name.as_os_str()), TSF_FAIL_EXIST.0 as u32)?;
        }
        Ok(())
    };
    let _ = com(moved);
    !paths::exists(&trash_place(trashed)) && paths::exists(&trashed.original_path())
}

/// 휴지통에는 파일(`$R…`)마다 원래 이름과 자리를 적은 쪽지(`$I…`)가 짝으로 있다. 파일이 나간 자리에 쪽지만 남으면
/// 치우고, 휴지통의 그림과 개수가 맞게 바뀌도록 Windows에 알린다.
pub fn forget_trashed(kept: &Path) {
    let Some(rest) = kept.file_name().and_then(|name| name.to_str()).and_then(|name| name.strip_prefix("$R")) else {
        return;
    };
    let note = kept.with_file_name(format!("$I{rest}"));
    if !paths::exists(kept) && fs::remove_file(&note).is_ok() {
        let gone = HSTRING::from(note.as_os_str());
        unsafe { SHChangeNotify(SHCNE_DELETE, SHCNF_PATHW, Some(gone.as_ptr().cast()), None) };
    }
}

pub fn empty_trash() -> Result<()> {
    let flags = SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND;
    Ok(com(|| unsafe { SHEmptyRecycleBinW(None, PCWSTR::null(), flags) })?)
}

/// 버린 것이 실제로 놓여 있는 자리. 디스크마다 따로 있다.
pub fn trash_place(item: &trash::TrashItem) -> PathBuf {
    PathBuf::from(&item.id)
}

/// 휴지통 항목이 폴더인지와 크기. 휴지통 안의 실제 파일을 본다.
pub fn trash_info(item: &trash::TrashItem) -> (bool, u64) {
    if let Ok(meta) = Path::new(&item.id).symlink_metadata() {
        return (meta.is_dir(), if meta.is_dir() { 0 } else { meta.len() });
    }
    match trash::os_limited::metadata(item).map(|m| m.size) {
        Ok(trash::TrashItemSize::Bytes(size)) => (false, size),
        Ok(trash::TrashItemSize::Entries(_)) => (true, 0),
        Err(_) => (false, 0),
    }
}

/// Windows가 관리자 확인 창을 띄우고, 허락하면 이어서 한다.
/// 같은 이름이 있으면 Windows가 묻는다. 조용히 덮어쓰지 않는다.
pub fn elevated(op: &Elevated, owner: isize) -> Result<()> {
    com(|| unsafe {
        let work: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
        let extra = match op {
            Elevated::Copy(_) | Elevated::Move(_) | Elevated::NewFolder(_) => FILEOPERATION_FLAGS(0),
            Elevated::Trash(_) => FOF_ALLOWUNDO | FOFX_RECYCLEONDELETE | FOF_WANTNUKEWARNING,
            // 화면에서 이미 한 번 확인했다.
            Elevated::Delete(_) => FOF_NOCONFIRMATION,
        };
        work.SetOperationFlags(FOF_NOCONFIRMMKDIR | FOFX_SHOWELEVATIONPROMPT | extra)?;
        work.SetOwnerWindow(window(owner))?;
        match op {
            Elevated::Copy(pairs) | Elevated::Move(pairs) => {
                for (from, to) in pairs {
                    let name = HSTRING::from(paths::file_name(to));
                    let (from, dir) = (item(from)?, item(folder_of(to))?);
                    match op {
                        Elevated::Copy(_) => work.CopyItem(&from, &dir, &name, None)?,
                        _ => work.MoveItem(&from, &dir, &name, None)?,
                    }
                }
            }
            Elevated::Trash(paths) | Elevated::Delete(paths) => {
                for path in paths {
                    work.DeleteItem(&item(path)?, None)?;
                }
            }
            Elevated::NewFolder(path) => {
                let name = HSTRING::from(paths::file_name(path));
                work.NewItem(&item(folder_of(path))?, FILE_ATTRIBUTE_DIRECTORY.0, &name, PCWSTR::null(), None)?;
            }
        }
        work.PerformOperations()?;
        if work.GetAnyOperationsAborted()?.as_bool() {
            return Err(AppError::cancelled());
        }
        Ok(())
    })
}
