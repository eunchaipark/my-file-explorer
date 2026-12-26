//! 파일 하나하나를 다루는 Windows 기능.

use super::{from_wide, io_error};
use crate::listing::millis;
use std::{
    ffi::{c_void, OsString},
    fs::{self, FileTimes, Metadata, OpenOptions},
    io,
    os::windows::{
        ffi::OsStrExt,
        fs::{FileTimesExt, MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Path, PathBuf},
    time::SystemTime,
};
use windows::{
    core::{HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{ERROR_MORE_DATA, ERROR_SUCCESS, HANDLE},
        Storage::FileSystem::*,
        System::{
            Ioctl::{FSCTL_GET_REPARSE_POINT, FSCTL_SET_REPARSE_POINT},
            RestartManager::{
                RmEndSession, RmGetList, RmRegisterResources, RmStartSession, CCH_RM_SESSION_KEY, RM_PROCESS_INFO,
            },
            IO::DeviceIoControl,
        },
    },
};

/// 이보다 큰 파일은 Windows의 임시 저장을 거치지 않는다. 진행률이 실제로 쓴 양과 같아진다.
const UNBUFFERED_FROM: u64 = 64 << 20;

/// 길이와 상관없이, 빈칸이나 점으로 끝나는 이름까지 그대로 통하는 경로
fn exact(path: &Path) -> HSTRING {
    let text = path.as_os_str();
    let shown = text.to_string_lossy();
    if shown.starts_with(r"\\?\") || !path.is_absolute() {
        return HSTRING::from(text);
    }
    let mut out = OsString::from(if shown.starts_with(r"\\") { r"\\?\UNC" } else { r"\\?\" });
    match shown.strip_prefix(r"\") {
        // `\\서버\공유`에서 앞의 `\` 하나를 뗀다.
        Some(_) => out.push(wide_skip(path, 1)),
        None => out.push(text),
    }
    HSTRING::from(out.as_os_str())
}

fn wide_skip(path: &Path, count: usize) -> OsString {
    use std::os::windows::ffi::OsStringExt;
    let units: Vec<u16> = path.as_os_str().encode_wide().skip(count).collect();
    OsString::from_wide(&units)
}

struct Progress<'a>(&'a mut dyn FnMut(u64) -> bool);

unsafe extern "system" fn on_progress(
    _size: i64,
    done: i64,
    _stream_size: i64,
    _stream_done: i64,
    _stream: u32,
    _reason: LPPROGRESS_ROUTINE_CALLBACK_REASON,
    _source: HANDLE,
    _target: HANDLE,
    data: *const c_void,
) -> COPYPROGRESSROUTINE_PROGRESS {
    let progress = unsafe { &mut *(data as *mut Progress) };
    if (progress.0)(done as u64) {
        PROGRESS_CONTINUE
    } else {
        PROGRESS_CANCEL
    }
}

/// 이미 있는 파일에는 쓰지 않는다. 날짜, 속성, 숨은 정보(대체 스트림)까지 함께 복사한다.
pub fn copy_file(from: &Path, to: &Path, progress: &mut dyn FnMut(u64) -> bool) -> io::Result<()> {
    let mut flags = COPY_FILE_FAIL_IF_EXISTS;
    if fs::metadata(exact(from).to_os_string())?.len() >= UNBUFFERED_FROM {
        flags |= COPY_FILE_NO_BUFFERING;
    }
    let mut progress = Progress(progress);
    unsafe {
        CopyFileExW(&exact(from), &exact(to), Some(on_progress), Some(&raw mut progress as *const c_void), None, flags)
    }
    .map_err(io_error)
}

/// 심볼릭 링크와 정션을 가리키는 곳이 아니라 링크 그대로 복사한다.
pub fn copy_link(from: &Path, to: &Path) -> io::Result<()> {
    const MAX: usize = 16 * 1024;
    let is_dir = attributes(from)? & FILE_ATTRIBUTE_DIRECTORY.0 != 0;
    let open = |path: &Path, write: bool| {
        OpenOptions::new()
            .read(!write)
            .write(write)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(exact(path).to_os_string())
    };
    let mut data = vec![0u8; MAX];
    let mut size = 0;
    let source = open(from, false)?;
    unsafe {
        DeviceIoControl(
            HANDLE(source.as_raw_handle()),
            FSCTL_GET_REPARSE_POINT,
            None,
            0,
            Some(data.as_mut_ptr().cast()),
            MAX as u32,
            Some(&mut size),
            None,
        )
    }
    .map_err(io_error)?;
    if is_dir {
        fs::create_dir(to)?;
    } else {
        OpenOptions::new().write(true).create_new(true).open(to)?;
    }
    let made = open(to, true).and_then(|target| {
        unsafe {
            DeviceIoControl(
                HANDLE(target.as_raw_handle()),
                FSCTL_SET_REPARSE_POINT,
                Some(data.as_ptr().cast()),
                size,
                None,
                0,
                None,
                None,
            )
        }
        .map_err(io_error)
    });
    if made.is_err() {
        let _ = if is_dir { fs::remove_dir(to) } else { fs::remove_file(to) };
    }
    made
}

/// 내용이 인터넷에만 있는지. OneDrive처럼 이름만 이 컴퓨터에 두고 열 때 내려받는 것이 그렇다.
pub fn is_online(meta: &Metadata) -> bool {
    const ONLINE: FILE_FLAGS_AND_ATTRIBUTES = FILE_FLAGS_AND_ATTRIBUTES(
        FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS.0 | FILE_ATTRIBUTE_RECALL_ON_OPEN.0 | FILE_ATTRIBUTE_OFFLINE.0,
    );
    meta.file_attributes() & ONLINE.0 != 0
}

/// 디스크에서 실제로 차지하는 크기
pub fn size_on_disk(path: impl FnOnce() -> PathBuf, meta: &Metadata) -> u64 {
    const LESS: u32 = FILE_ATTRIBUTE_COMPRESSED.0 | FILE_ATTRIBUTE_SPARSE_FILE.0;
    if is_online(meta) {
        return 0;
    }
    // 압축했거나 군데군데 비워 둔 파일만 따로 묻는다. 파일마다 물으면 몇 배는 오래 걸린다.
    if meta.file_attributes() & LESS != 0 {
        let mut high = 0;
        let low = unsafe { GetCompressedFileSizeW(&exact(&path()), Some(&mut high)) };
        if low != INVALID_FILE_SIZE {
            return u64::from(high) << 32 | u64::from(low);
        }
    }
    meta.len()
}

/// 이 컴퓨터에 생겼거나 마지막으로 바뀐 때. 압축을 풀거나 설치하면서 생긴 파일에는 만든 곳의 날짜가 적혀 있다.
pub fn arrived(meta: &Metadata) -> i64 {
    millis(meta.modified()).max(millis(meta.created()))
}

/// 마지막으로 쓴 때. 연 때를 적지 않는 디스크도 있어서, 그때는 [`arrived`]와 같다.
pub fn last_used(meta: &Metadata) -> i64 {
    arrived(meta).max(millis(meta.accessed()))
}

fn attributes(path: &Path) -> io::Result<u32> {
    match unsafe { GetFileAttributesW(&exact(path)) } {
        INVALID_FILE_ATTRIBUTES => Err(io::Error::last_os_error()),
        attributes => Ok(attributes),
    }
}

/// 읽기 전용이면 잠시 풀고 한다. 실패하면 원래대로 돌린다.
fn unlocked<T>(path: &Path, op: impl FnOnce() -> io::Result<T>) -> (bool, io::Result<T>) {
    let before = attributes(path).unwrap_or(0);
    let locked = before & FILE_ATTRIBUTE_READONLY.0 != 0;
    let set = |value: u32| unsafe { SetFileAttributesW(&exact(path), FILE_FLAGS_AND_ATTRIBUTES(value)) };
    if locked {
        let _ = set(before & !FILE_ATTRIBUTE_READONLY.0);
    }
    let result = op();
    if locked && result.is_err() {
        let _ = set(before);
    }
    (locked, result)
}

/// 지금까지 쓴 것이 전원이 꺼져도 남아 있게 한다.
pub fn flush(path: &Path) -> io::Result<()> {
    let (was_locked, result) =
        unlocked(path, || OpenOptions::new().write(true).open(exact(path).to_os_string())?.sync_all());
    if was_locked && result.is_ok() {
        let value = attributes(path)? | FILE_ATTRIBUTE_READONLY.0;
        unsafe { SetFileAttributesW(&exact(path), FILE_FLAGS_AND_ATTRIBUTES(value)) }.map_err(io_error)?;
    }
    result
}

/// Windows가 기억해 둔 내용이 아니라 저장 장치에 적힌 내용을 읽는다.
pub struct UncachedReader {
    file: fs::File,
    buffer: Vec<u8>,
    /// 디스크가 요구하는 자리에 맞춘 시작점
    start: usize,
    /// 아직 읽지 않은 양. 파일의 끝은 디스크가 요구하는 자리가 아니라서, 거기서 다시 읽으면 실패할 수 있다.
    left: u64,
}

impl UncachedReader {
    const BLOCK: usize = 1 << 20;
    const ALIGN: usize = 1 << 12;

    pub fn open(path: &Path) -> io::Result<Self> {
        let path = exact(path).to_os_string();
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_NO_BUFFERING.0 | FILE_FLAG_SEQUENTIAL_SCAN.0)
            .open(&path)
            // 이 방식을 모르는 디스크는 보통 방법으로 읽는다.
            .or_else(|_| fs::File::open(&path))?;
        let buffer = vec![0; Self::BLOCK + Self::ALIGN];
        let start = buffer.as_ptr().align_offset(Self::ALIGN);
        let left = file.metadata()?.len();
        Ok(Self { file, buffer, start, left })
    }

    /// 다음 조각. 끝이면 비어 있다.
    pub fn next_block(&mut self) -> io::Result<&[u8]> {
        use std::io::Read;
        if self.left == 0 {
            return Ok(&[]);
        }
        let block = &mut self.buffer[self.start..self.start + Self::BLOCK];
        let read = self.file.read(block)?;
        self.left = self.left.saturating_sub(read as u64);
        Ok(&block[..read])
    }
}

/// 같은 이름이 있으면 실패한다.
pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
    unsafe { MoveFileExW(&exact(from), &exact(to), MOVE_FILE_FLAGS(0)) }.map_err(io_error)
}

/// 읽기 전용 파일도 지운다. 폴더를 가리키는 링크면 링크만 지운다.
pub fn remove_file(path: &Path) -> io::Result<()> {
    let is_dir = attributes(path)? & FILE_ATTRIBUTE_DIRECTORY.0 != 0;
    let remove =
        || unsafe { if is_dir { RemoveDirectoryW(&exact(path)) } else { DeleteFileW(&exact(path)) }.map_err(io_error) };
    unlocked(path, remove).1
}

/// 비어 있는 폴더만 지운다.
pub fn remove_dir(path: &Path) -> io::Result<()> {
    unlocked(path, || unsafe { RemoveDirectoryW(&exact(path)) }.map_err(io_error)).1
}

/// 폴더의 속성까지 따라 만든다. 아이콘을 바꾼 폴더는 속성이 있어야 그 모양으로 보인다.
pub fn create_dir_like(from: &Path, to: &Path) -> io::Result<()> {
    match unsafe { CreateDirectoryExW(&exact(from), &exact(to), None) }.map_err(io_error) {
        Err(e) if e.kind() != io::ErrorKind::AlreadyExists => fs::create_dir(exact(to).to_os_string()),
        done => done,
    }
}

/// 만든 날짜와 수정한 날짜를 옮겨 적는다.
pub fn copy_times(from: &Path, to: &Path) -> io::Result<()> {
    let meta = fs::metadata(exact(from).to_os_string())?;
    let times = FileTimes::new().set_modified(meta.modified()?).set_created(meta.created()?);
    let before = meta.file_attributes() & FILE_ATTRIBUTE_READONLY.0;
    let (was_locked, result) = unlocked(to, || set_times(to, times));
    if was_locked && result.is_ok() && before != 0 {
        let value = attributes(to)? | FILE_ATTRIBUTE_READONLY.0;
        unsafe { SetFileAttributesW(&exact(to), FILE_FLAGS_AND_ATTRIBUTES(value)) }.map_err(io_error)?;
    }
    result
}

/// 수정한 날짜를 적는다. 폴더도 된다.
pub fn set_modified(path: &Path, at: SystemTime) -> io::Result<()> {
    set_times(path, FileTimes::new().set_modified(at))
}

fn set_times(path: &Path, times: FileTimes) -> io::Result<()> {
    let mut open = OpenOptions::new();
    open.access_mode(FILE_WRITE_ATTRIBUTES.0).custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0);
    open.open(exact(path).to_os_string())?.set_times(times)
}

/// 이 폴더에 파일을 만들 수 있는지. 만들어 보지 않고 권한만 묻는다.
pub fn can_add(dir: &Path) -> io::Result<()> {
    let mut open = OpenOptions::new();
    open.access_mode(FILE_ADD_FILE.0).custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0);
    open.open(exact(dir).to_os_string()).map(drop)
}

/// 파일을 열어 두고 있는 프로그램의 이름
pub fn programs_using(files: &[&Path]) -> Vec<String> {
    let names: Vec<HSTRING> = files.iter().map(|p| super::shell_path(p)).collect();
    let pointers: Vec<PCWSTR> = names.iter().map(|n| PCWSTR(n.as_ptr())).collect();
    let mut found = Vec::new();
    unsafe {
        let mut session = 0;
        let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
        if RmStartSession(&mut session, None, PWSTR(key.as_mut_ptr())) != ERROR_SUCCESS {
            return found;
        }
        if RmRegisterResources(session, Some(&pointers), None, None) == ERROR_SUCCESS {
            let mut list: Vec<RM_PROCESS_INFO> = vec![RM_PROCESS_INFO::default(); 16];
            let (mut needed, mut count, mut reason) = (0, list.len() as u32, 0);
            let mut result = RmGetList(session, &mut needed, &mut count, Some(list.as_mut_ptr()), &mut reason);
            if result == ERROR_MORE_DATA {
                list.resize(needed as usize, RM_PROCESS_INFO::default());
                count = needed;
                result = RmGetList(session, &mut needed, &mut count, Some(list.as_mut_ptr()), &mut reason);
            }
            if result == ERROR_SUCCESS {
                for process in list.iter().take(count as usize) {
                    let name = from_wide(&process.strAppName);
                    if !name.is_empty() && !found.contains(&name) {
                        found.push(name);
                    }
                }
            }
        }
        let _ = RmEndSession(session);
    }
    found
}
