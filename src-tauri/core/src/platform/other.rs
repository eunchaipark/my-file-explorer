//! Windows가 아닌 곳에서 개발하고 테스트할 때 쓰는 최소한의 구현.
//! Windows 메뉴처럼 대신할 것이 없는 기능은 `Unsupported`를 돌려준다.

use super::{DataPlaces, Elevated, Flags, Login, Modifiers, OffLimits, UsualPlaces};
use crate::{
    error::{AppError, ErrorCode, Result},
    listing::millis,
    model::{Clipboard, Disk, DiskKind, KnownFolder, Location, NewTemplate, Program, Programs, ShortcutTarget, Space},
    ops::Volume,
    paths,
    preview::picture,
    secret::Secret,
};
use parking_lot::Mutex;
use std::{
    collections::{HashMap, HashSet},
    ffi::{CString, OsString},
    fs::{self, File, Metadata},
    io::{self, Read, Write},
    os::unix::{ffi::OsStrExt, fs::MetadataExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

pub const NAME: &str = "other";
pub const SHORTCUT_EXT: &str = "";

pub fn flags(name: &str, meta: &Metadata) -> Flags {
    Flags { hidden: name.starts_with('.'), system: false, read_only: meta.permissions().readonly() }
}

/// 내용이 인터넷에만 있는지
pub fn is_online(_meta: &Metadata) -> bool {
    false
}

pub fn size_on_disk(_path: impl FnOnce() -> PathBuf, meta: &Metadata) -> u64 {
    meta.len()
}

/// 만든 때와 연 때는 시험에서 정할 수 없어서 보지 않는다.
pub fn arrived(meta: &Metadata) -> i64 {
    millis(meta.modified())
}

pub fn last_used(meta: &Metadata) -> i64 {
    arrived(meta)
}

pub fn expand(text: &str) -> PathBuf {
    let text = text.trim().trim_matches('"').trim();
    let home = std::env::var("HOME").unwrap_or_default();
    let path = match text.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => format!("{home}{rest}"),
        _ => text.to_string(),
    };
    paths::normalize(Path::new(&path))
}

pub fn known_folders() -> Vec<KnownFolder> {
    let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_default());
    [
        ("Desktop", "바탕화면"),
        ("Downloads", "다운로드"),
        ("Documents", "문서"),
        ("Pictures", "사진"),
        ("Music", "음악"),
        ("Videos", "동영상"),
    ]
    .into_iter()
    .map(|(dir, name)| KnownFolder { path: paths::display(&home.join(dir)), name: name.into() })
    .filter(|folder| Path::new(&folder.path).is_dir())
    .collect()
}

pub fn off_limits() -> OffLimits {
    let closed =
        ["/bin", "/boot", "/dev", "/etc", "/lib", "/lib64", "/opt", "/proc", "/run", "/sbin", "/sys", "/usr", "/var"];
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let bare = ["/", "/home", "/tmp"].into_iter().map(PathBuf::from).chain(home);
    let data = data_places().into_iter().flat_map(|data| [data.temp, data.local, data.roaming]);
    OffLimits { closed: closed.map(PathBuf::from).into_iter().chain(data).collect(), bare: bare.collect() }
}

/// 환경 변수 `EXPLORER_DATA`가 가리키는 폴더를 사용자 폴더로 보고, 그 안의 `Temp`, `Local`, `Roaming`을 쓴다.
pub fn data_places() -> Option<DataPlaces> {
    let profile = PathBuf::from(std::env::var_os("EXPLORER_DATA")?);
    let [temp, local, roaming] = ["Temp", "Local", "Roaming"].map(|name| profile.join(name));
    Some(DataPlaces { temp, local, roaming, profile })
}

/// 휴대폰, 네트워크, Linux는 Windows에만 있다.
pub fn locations() -> Vec<Location> {
    Vec::new()
}

pub fn network(_server: &str, _found: &mut dyn FnMut(String) -> bool) -> Result<()> {
    windows_only()
}

// ── 공유 폴더 ─────────────────────────────────────────────────
//
// 다른 컴퓨터를 흉내 낸다. 환경 변수 `EXPLORER_SHARES`가 가리키는 폴더 아래의 `컴퓨터/폴더`를 공유 폴더로 본다.
// 공유 폴더 안의 `.login`에 `아이디 비밀번호`를 적어 두면 로그인해야 열린다. `guest`라고 적은 줄이 있으면 손님도 받는다.
// 컴퓨터나 폴더를 치우면 네트워크가 끊긴 것과 같다. 접속하고 끊은 일은 `.log`에 적는다.

static SHARES: Mutex<Option<PathBuf>> = Mutex::new(None);
/// 접속해 있는 공유 폴더와 그 아이디
static SESSIONS: Mutex<Option<HashMap<PathBuf, String>>> = Mutex::new(None);

/// 시험에서 공유 폴더를 둘 곳을 정한다.
pub fn pretend_shares(dir: &Path) {
    *SHARES.lock() = Some(dir.to_path_buf());
}

fn shares() -> Option<PathBuf> {
    SHARES.lock().clone().or_else(|| std::env::var_os("EXPLORER_SHARES").map(PathBuf::from))
}

fn note(line: &str) {
    let log = shares().map(|dir| File::options().create(true).append(true).open(dir.join(".log")));
    if let Some(Ok(mut log)) = log {
        // 함께 도는 시험들이 같은 파일에 적는다. 한 번에 써야 줄이 섞이지 않는다.
        let _ = log.write_all(format!("{line}\n").as_bytes());
    }
}

pub fn share_of(path: &Path) -> Option<PathBuf> {
    let root = shares()?;
    let inside: PathBuf = path.strip_prefix(&root).ok()?.components().take(2).collect();
    (!inside.as_os_str().is_empty()).then(|| root.join(inside))
}

pub fn connect(share: &Path, login: &Login) -> Result<()> {
    let who = match login {
        Login::Windows => "",
        Login::Guest => "guest",
        Login::User { name, .. } => name.as_str(),
    };
    let result = admit(share, who, login);
    let answer = result.as_ref().err().map_or("ok".to_string(), |e| format!("{:?}", e.code));
    note(&format!("connect {} {who:?} {answer}", paths::file_name(share)));
    if result.is_ok() {
        SESSIONS.lock().get_or_insert_default().insert(share.to_path_buf(), who.to_string());
    }
    result
}

fn admit(share: &Path, who: &str, login: &Login) -> Result<()> {
    let computer = share.parent().filter(|dir| shares().as_deref() != Some(*dir)).unwrap_or(share);
    if !computer.is_dir() {
        return Err(AppError::new(ErrorCode::Disconnected, "네트워크 경로를 찾지 못했습니다"));
    }
    if !share.is_dir() {
        return Err(AppError::new(ErrorCode::NotFound, "네트워크 이름을 찾을 수 없습니다"));
    }
    let taken = |other: &PathBuf, user: &String| other.starts_with(computer) && other != share && user != who;
    if SESSIONS.lock().get_or_insert_default().iter().any(|(other, user)| taken(other, user)) {
        return Err(AppError::new(ErrorCode::LoginConflict, "다른 아이디로 접속해 있습니다"));
    }
    let Ok(accounts) = fs::read_to_string(share.join(".login")) else { return Ok(()) };
    let welcome = match login {
        Login::Windows => return Err(AppError::new(ErrorCode::AccessDenied, "액세스가 거부되었습니다")),
        Login::Guest => accounts.lines().any(|line| line == "guest"),
        Login::User { name, password } => {
            accounts.lines().any(|line| line.split_once(' ') == Some((name.as_str(), password.reveal())))
        }
    };
    if welcome {
        Ok(())
    } else {
        Err(AppError::new(ErrorCode::WrongPassword, "사용자 이름 또는 암호가 올바르지 않습니다"))
    }
}

pub fn disconnect(share: &Path) -> Result<()> {
    note(&format!("disconnect {}", paths::file_name(share)));
    SESSIONS.lock().get_or_insert_default().remove(share);
    Ok(())
}

pub fn space(path: &Path) -> Option<Space> {
    path.is_dir().then_some(Space { total: 4_000_000_000_000, free: 1_200_000_000_000 })
}

/// 자격 증명 관리자를 대신한다.
fn vault(key: &str) -> Option<PathBuf> {
    Some(shares()?.join(".vault").join(key.replace('/', "_")))
}

pub fn save_password(key: &str, _user: &str, password: &Secret) -> Result<()> {
    let file = vault(key).ok_or_else(|| AppError::unsupported("비밀번호를 맡길 곳이 없습니다"))?;
    fs::create_dir_all(file.parent().unwrap_or(&file))?;
    Ok(fs::write(file, password.reveal())?)
}

pub fn saved_password(key: &str) -> Option<Secret> {
    fs::read_to_string(vault(key)?).ok().map(Secret::new)
}

pub fn forget_password(key: &str) {
    let _ = vault(key).map(fs::remove_file);
}

// ── 디스크 ────────────────────────────────────────────────────

/// `EXPLORER_DATA`가 있으면 그 폴더도 디스크 하나로 친다.
pub fn disks() -> Vec<Disk> {
    let Ok(disks) = sysinfo::Disks::new_with_refreshed_list() else { return Vec::new() };
    let pretended = data_places().map(|data| Disk {
        path: paths::display(&data.profile),
        name: "로컬 디스크 (C:)".to_string(),
        kind: DiskKind::Fixed,
        total: 500 << 30,
        free: 60 << 30,
        ready: true,
    });
    let mut out: Vec<Disk> = disks
        .iter()
        .filter(|d| d.total_space() > 0 && !d.mount_point().starts_with("/etc"))
        .map(|d| Disk {
            path: paths::display(d.mount_point()),
            name: match d.mount_point() {
                p if p == Path::new("/") => "로컬 디스크 (/)".to_string(),
                p => format!("{} ({})", paths::file_name(p), p.display()),
            },
            kind: if d.is_removable() { DiskKind::Removable } else { DiskKind::Fixed },
            total: d.total_space(),
            free: d.available_space(),
            ready: true,
        })
        .chain(pretended)
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out.dedup_by(|a, b| a.path == b.path);
    out
}

/// 디스크가 연결되거나 빠졌는지 가볍게 보는 값
pub fn disk_signature() -> u64 {
    fs::read("/proc/mounts").map_or(0, |text| text.len() as u64)
}

pub fn volume_of(path: &Path) -> Volume {
    if let Some(root) = share_of(path) {
        return Volume { id: paths::display(&root), root };
    }
    let mut at = path.ancestors().find(|p| p.exists()).unwrap_or(path).to_path_buf();
    let device = |p: &Path| fs::metadata(p).map(|m| m.dev()).ok();
    let id = device(&at);
    while let Some(parent) = at.parent().filter(|p| device(p) == id) {
        at = parent.to_path_buf();
    }
    Volume { root: at, id: format!("{id:?}") }
}

pub fn volume_alive(volume: &Volume) -> bool {
    if share_of(&volume.root).is_some() {
        return volume.root.is_dir();
    }
    fs::metadata(&volume.root).is_ok_and(|m| format!("{:?}", Some(m.dev())) == volume.id)
}

pub fn is_connected(path: &Path) -> bool {
    share_of(path).is_none_or(|share| share.is_dir())
}

/// 다른 운영체제는 폴더를 지켜보고 있어도 디스크를 꺼내 준다.
pub fn is_ejectable(_path: &Path) -> bool {
    false
}

pub fn responds(path: &Path) -> bool {
    is_connected(path)
}

pub fn is_far(path: &Path) -> bool {
    share_of(path).is_some()
}

// ── 파일 ──────────────────────────────────────────────────────

/// 이미 있는 파일에는 쓰지 않는다.
pub fn copy_file(from: &Path, to: &Path, progress: &mut dyn FnMut(u64) -> bool) -> io::Result<()> {
    let mut source = File::open(from)?;
    let meta = source.metadata()?;
    let mut target = File::options().write(true).create_new(true).open(to)?;
    let mut buffer = vec![0; 1 << 20];
    let mut done = 0;
    loop {
        let read = source.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        target.write_all(&buffer[..read])?;
        done += read as u64;
        if !progress(done) {
            return Err(io::Error::from(io::ErrorKind::Interrupted));
        }
    }
    target.set_permissions(meta.permissions())?;
    if let Ok(modified) = meta.modified() {
        let _ = target.set_modified(modified);
    }
    Ok(())
}

pub fn copy_link(from: &Path, to: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(from)?, to)
}

pub fn flush(path: &Path) -> io::Result<()> {
    File::open(path)?.sync_all()
}

pub struct UncachedReader(File, Vec<u8>);

impl UncachedReader {
    pub fn open(path: &Path) -> io::Result<Self> {
        Ok(Self(File::open(path)?, vec![0; 1 << 20]))
    }

    /// 다음 조각. 끝이면 비어 있다.
    pub fn next_block(&mut self) -> io::Result<&[u8]> {
        let read = self.0.read(&mut self.1)?;
        Ok(&self.1[..read])
    }
}

/// 같은 이름이 있으면 실패한다.
pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
    let c = |p: &Path| CString::new(p.as_os_str().as_bytes()).map_err(io::Error::other);
    let (from, to) = (c(from)?, c(to)?);
    let done =
        unsafe { libc::renameat2(libc::AT_FDCWD, from.as_ptr(), libc::AT_FDCWD, to.as_ptr(), libc::RENAME_NOREPLACE) };
    if done == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

pub fn remove_file(path: &Path) -> io::Result<()> {
    fs::remove_file(path)
}

pub fn remove_dir(path: &Path) -> io::Result<()> {
    fs::remove_dir(path)
}

pub fn create_dir_like(_from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir(to)
}

pub fn copy_times(from: &Path, to: &Path) -> io::Result<()> {
    File::open(to)?.set_modified(fs::metadata(from)?.modified()?)
}

/// 수정한 날짜를 적는다. 폴더도 된다.
pub fn set_modified(path: &Path, at: SystemTime) -> io::Result<()> {
    File::open(path)?.set_modified(at)
}

/// 이 폴더에 파일을 만들 수 있는지. 만들어 보지 않고 묻기만 한다.
pub fn can_add(dir: &Path) -> io::Result<()> {
    let dir = CString::new(dir.as_os_str().as_bytes())?;
    match unsafe { libc::access(dir.as_ptr(), libc::W_OK | libc::X_OK) } {
        0 => Ok(()),
        _ => Err(io::Error::last_os_error()),
    }
}

pub fn trash_code(_code: i32) -> ErrorCode {
    ErrorCode::Other
}

/// 이 파일들을 열어 둔 프로그램. 다른 사용자의 프로그램은 볼 수 없다.
pub fn programs_using(files: &[&Path]) -> Vec<String> {
    let list = |dir: &Path| fs::read_dir(dir).into_iter().flatten().flatten().map(|one| one.path());
    let is_open = |at: PathBuf| fs::read_link(at).is_ok_and(|file| files.contains(&file.as_path()));
    list(Path::new("/proc"))
        .filter(|process| list(&process.join("fd")).any(is_open))
        .filter_map(|process| Some(fs::read_to_string(process.join("comm")).ok()?.trim().to_string()))
        .collect()
}

// ── 바로 가기와 새로 만들기 ───────────────────────────────────

pub fn create_shortcut(target: &Path, link: &Path) -> Result<()> {
    Ok(std::os::unix::fs::symlink(target, link)?)
}

pub fn new_shortcut(_dir: &Path) -> Result<()> {
    windows_only()
}

pub fn shortcut_target(_path: &Path) -> Option<ShortcutTarget> {
    None
}

pub fn new_templates() -> Vec<NewTemplate> {
    vec![NewTemplate { ext: ".txt".into(), name: "텍스트 문서".into() }]
}

pub fn create_from_template(_ext: &str, to: &Path) -> Result<()> {
    Ok(File::options().write(true).create_new(true).open(to).map(drop)?)
}

// ── 프로그램 ──────────────────────────────────────────────────

/// 운영체제가 기억하는 최근 파일과 연 시각
pub fn recent_files() -> Vec<(PathBuf, i64)> {
    Vec::new()
}

pub fn open(path: &Path) -> Result<()> {
    Ok(Command::new("xdg-open").arg(path).spawn().map(drop)?)
}

pub fn open_website(_url: &str) -> Result<()> {
    windows_only()
}

pub fn programs(_path: &Path) -> Programs {
    Programs { default: None, others: Vec::<Program>::new() }
}

pub fn open_with(path: &Path, _program: &str) -> Result<()> {
    open(path)
}

fn windows_only<T>() -> Result<T> {
    Err(AppError::unsupported("Windows에서만 쓸 수 있습니다"))
}

pub fn choose_program(_path: &Path, _owner: isize) -> Result<()> {
    windows_only()
}

pub fn change_program(_path: &Path) -> Result<()> {
    windows_only()
}

pub fn decode_picture(path: &Path) -> Result<Vec<u8>> {
    Err(AppError::unsupported("Windows에서만 볼 수 있는 사진입니다").at(path))
}

/// Windows가 아닌 곳에서는 PNG만 줄인다. 한 점이 차지할 자리의 가운데 색을 고른다.
pub fn thumbnail(path: &Path, side: u32) -> Result<Vec<u8>> {
    let broken = || AppError::unsupported("축소판을 만들 수 없는 파일입니다").at(path);
    let mut decoder = png::Decoder::new(io::BufReader::new(File::open(path)?));
    decoder.set_transformations(png::Transformations::ALPHA | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().map_err(|_| broken())?;
    let mut pixels = vec![0; reader.output_buffer_size().ok_or_else(broken)?];
    let info = reader.next_frame(&mut pixels).map_err(|_| broken())?;
    let samples = info.color_type.samples();
    let longest = info.width.max(info.height).max(side);
    let shrink = |length: u32| (length * side / longest).max(1);
    let (width, height) = (shrink(info.width), shrink(info.height));
    let mut small = Vec::with_capacity((width * height * 4) as usize);
    for y in 0..height {
        for x in 0..width {
            let (x, y) = ((x * 2 + 1) * info.width / (width * 2), (y * 2 + 1) * info.height / (height * 2));
            let from = &pixels[y as usize * info.line_size + x as usize * samples..][..samples];
            small.extend_from_slice(&match *from {
                [red, green, blue, alpha] => [blue, green, red, alpha],
                [gray, alpha] => [gray, gray, gray, alpha],
                _ => return Err(broken()),
            });
        }
    }
    picture::png(small, width, height).ok_or_else(broken)
}

pub fn small_picture(path: &Path, side: u32) -> Result<Vec<u8>> {
    thumbnail(path, side)
}

pub fn run_as_admin(_path: &Path) -> Result<()> {
    windows_only()
}

pub fn open_terminal(_dir: &Path) -> Result<()> {
    windows_only()
}

static IS_DEFAULT: AtomicBool = AtomicBool::new(false);

pub fn is_default_explorer() -> bool {
    IS_DEFAULT.load(Ordering::Relaxed)
}

pub fn set_default_explorer(on: bool) -> Result<()> {
    IS_DEFAULT.store(on, Ordering::Relaxed);
    Ok(())
}

pub fn open_in_explorer(_path: &Path) -> Result<()> {
    windows_only()
}

pub fn show_properties(_paths: &[PathBuf], _owner: isize) -> Result<()> {
    windows_only()
}

pub fn show_menu(_paths: &[PathBuf], _background: bool, _owner: isize, _x: i32, _y: i32) -> Result<()> {
    windows_only()
}

pub fn icon(_path: &Path, _size: u32) -> Result<Vec<u8>> {
    windows_only()
}

pub fn elevated(_op: &Elevated, _owner: isize) -> Result<()> {
    windows_only()
}

/// 휴지통으로 보낸다. 같은 자리에서 잇달아 버린 것과 구분해야 할 때만(`exactly`) 휴지통을 읽어, 그 안에서 이것을 가리키는 이름을 알아 온다.
pub fn trash(path: &Path, exactly: bool) -> Result<Option<String>> {
    let ids = || -> HashSet<OsString> {
        let items = if exactly { super::trash_items().unwrap_or_default() } else { Vec::new() };
        items.into_iter().filter(|item| paths::same(&item.original_path(), path)).map(|item| item.id).collect()
    };
    let before = ids();
    trash::delete(path).map_err(super::trash_error)?;
    Ok(ids().difference(&before).next().map(|id| id.to_string_lossy().into_owned()))
}

/// 휴지통의 쪽지는 휴지통을 다루는 라이브러리가 함께 치운다.
pub fn forget_trashed(_kept: &Path) {}

pub fn take_out(_item: &trash::TrashItem) -> bool {
    false
}

pub fn empty_trash() -> Result<()> {
    super::purge(super::trash_items()?)
}

/// 버린 것이 실제로 놓여 있는 자리
pub fn trash_place(item: &trash::TrashItem) -> PathBuf {
    let info = Path::new(&item.id);
    let name = info.file_stem().unwrap_or_default();
    info.ancestors().nth(2).unwrap_or(info).join("files").join(name)
}

pub fn open_storage_settings() -> Result<()> {
    windows_only()
}

pub fn open_drive_optimizer() -> Result<()> {
    windows_only()
}

pub fn trash_info(item: &trash::TrashItem) -> (bool, u64) {
    match trash::os_limited::metadata(item).map(|m| m.size) {
        Ok(trash::TrashItemSize::Bytes(size)) => (false, size),
        Ok(trash::TrashItemSize::Entries(_)) => (true, 0),
        Err(_) => (false, 0),
    }
}

// ── 클립보드와 끌어 놓기 ──────────────────────────────────────
//
// 다른 프로그램이 복사한 것을 흉내 낸다. 환경 변수 `EXPLORER_COPIED`가 가리키는 폴더의 `글자.txt`와 `그림.png`를
// 복사해 둔 글자와 그림으로 본다.

/// 이 앱에서 복사하거나 잘라낸 파일
static COPIED: Mutex<Clipboard> = Mutex::new(Clipboard { paths: Vec::new(), cut: false, text: false, picture: false });

fn copied(name: &str) -> Option<PathBuf> {
    let file = PathBuf::from(std::env::var_os("EXPLORER_COPIED")?).join(name);
    file.is_file().then_some(file)
}

pub fn set_clipboard(paths: &[PathBuf], cut: bool) -> Result<()> {
    let paths = paths.iter().map(|path| paths::display(path)).collect();
    *COPIED.lock() = Clipboard { paths, cut, ..Default::default() };
    Ok(())
}

pub fn clipboard() -> Clipboard {
    let files = COPIED.lock().clone();
    if !files.paths.is_empty() {
        return files;
    }
    Clipboard { text: copied("글자.txt").is_some(), picture: copied("그림.png").is_some(), ..files }
}

pub fn clipboard_text() -> Option<String> {
    fs::read_to_string(copied("글자.txt")?).ok()
}

pub fn clipboard_picture() -> Option<Vec<u8>> {
    fs::read(copied("그림.png")?).ok()
}

pub fn clear_clipboard() {
    *COPIED.lock() = Clipboard::default();
}

/// 클립보드가 바뀌면 달라지는 값
pub fn clipboard_signature() -> u32 {
    let now = clipboard();
    now.paths.len() as u32 * 8 + u32::from(now.cut) * 4 + u32::from(now.text) * 2 + u32::from(now.picture)
}

pub fn drag_out(_paths: &[PathBuf], _movable: bool, _owner: isize) -> Result<()> {
    windows_only()
}

pub fn modifiers() -> Modifiers {
    Modifiers::default()
}

// ── 창 ────────────────────────────────────────────────────────

pub fn quiet() {}

pub fn alert(title: &str, text: &str) {
    eprintln!("{title}: {text}");
}

pub fn text_scale() -> f64 {
    1.0
}

/// 화면의 이 자리에서 맨 위에 보이는 창
pub fn window_at(_x: i32, _y: i32) -> Option<isize> {
    None
}

// ── 다른 프로그램 ─────────────────────────────────────────────

/// 실행한 프로그램과 그것이 띄운 것 모두. 버리면 함께 끝난다.
pub struct Group(Child);

impl Group {
    pub fn start(command: &mut Command) -> Result<Self> {
        Ok(Self(command.process_group(0).spawn()?))
    }

    pub fn child(&mut self) -> &mut Child {
        &mut self.0
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        unsafe { libc::kill(-(self.0.id() as i32), libc::SIGKILL) };
        let _ = self.0.wait();
    }
}

pub fn usual_places() -> UsualPlaces {
    let home = std::env::home_dir().unwrap_or_default();
    UsualPlaces {
        jdks: Vec::new(),
        jdk_folders: vec!["/usr/lib/jvm".into(), home.join(".jdks")],
        android_sdks: vec![home.join("Android/Sdk")],
    }
}

/// 켜진 다음에 바뀐 환경 변수를 알려 주는 것은 Windows에만 있다.
pub fn vars_now() -> HashMap<String, String> {
    HashMap::new()
}

/// 인터넷에서 받았다는 표시는 Windows에만 있다.
pub fn is_downloaded(_file: &Path) -> bool {
    false
}

/// 인터넷에서 받은 파일이라는 표시
pub fn origin(_file: &Path) -> Option<u8> {
    None
}

pub fn set_origin(_file: &Path, _origin: u8) -> io::Result<()> {
    Ok(())
}

/// 이 컴퓨터의 시각으로 적힌 때
pub fn from_local(parts: [u16; 6]) -> Option<SystemTime> {
    let [year, month, day, hour, minute, second] = parts.map(i32::from);
    let mut local = unsafe { std::mem::zeroed::<libc::tm>() };
    (local.tm_year, local.tm_mon, local.tm_mday) = (year - 1900, month - 1, day);
    (local.tm_hour, local.tm_min, local.tm_sec, local.tm_isdst) = (hour, minute, second, -1);
    let seconds = u64::try_from(unsafe { libc::mktime(&mut local) }).ok()?;
    UNIX_EPOCH.checked_add(Duration::from_secs(seconds))
}

/// 이 컴퓨터의 시각. 연, 월, 일, 시, 분, 초
pub fn local_time(time: SystemTime) -> Option<[u16; 6]> {
    let seconds = time.duration_since(UNIX_EPOCH).ok()?.as_secs() as libc::time_t;
    let mut local = unsafe { std::mem::zeroed::<libc::tm>() };
    if unsafe { libc::localtime_r(&seconds, &mut local) }.is_null() {
        return None;
    }
    let parts = [local.tm_year + 1900, local.tm_mon + 1, local.tm_mday, local.tm_hour, local.tm_min, local.tm_sec];
    Some(parts.map(|part| part as u16))
}
