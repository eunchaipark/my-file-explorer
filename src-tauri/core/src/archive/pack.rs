//! zip 만들기.

use super::damaged;
use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::PackPlan,
    ops::is_partial_name,
    paths, platform,
    secret::Secret,
};
use std::{
    collections::HashSet,
    fs::{self, File, Metadata},
    io::{self, BufWriter, Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};
use unicode_normalization::UnicodeNormalization;
use zip::{result::ZipError, write::SimpleFileOptions, AesMode, CompressionMethod, DateTime, System, ZipWriter};

/// 더 줄지 않는 파일. 누르느라 시간을 쓰지 않고 그대로 넣는다.
const SQUEEZED: [&str; 38] = [
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".heic", ".mp4", ".mov", ".mkv", ".webm", ".avi", ".wmv",
    ".mp3", ".m4a", ".aac", ".ogg", ".flac", ".zip", ".7z", ".rar", ".alz", ".egg", ".gz", ".tgz", ".bz2", ".xz",
    ".zst", ".jar", ".aar", ".apk", ".aab", ".woff", ".woff2", ".docx", ".xlsx", ".pptx", ".hwpx",
];

/// zip에 넣을 파일이나 폴더 하나
#[derive(Debug)]
pub struct Item {
    pub path: PathBuf,
    /// zip 안에서의 경로. `/`로 나눠 적는다
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: Option<SystemTime>,
}

impl Item {
    pub fn new(path: PathBuf, name: String, meta: &Metadata) -> Self {
        let size = if meta.is_dir() { 0 } else { meta.len() };
        Self { path, name, is_dir: meta.is_dir(), size, modified: meta.modified().ok() }
    }
}

/// 압축하기 창에 미리 적어 둘 이름과 자리. 자리를 아직 고르지 않았으면 고른 것의 옆이다.
pub fn plan(items: &[PathBuf], dest: Option<PathBuf>, is_writable: &dyn Fn(&Path) -> bool) -> PackPlan {
    let Some(first) = items.first() else { return PackPlan::default() };
    let dest = dest.unwrap_or_else(|| usual_dest(first, is_writable));
    let name: String = format!("{}.zip", title(first, items)).nfc().collect();
    let free = paths::free_name(&dest, &paths::usable_name(&name), false, &|_| false);
    PackPlan { name: paths::file_name(&free), dest: paths::display(&dest) }
}

/// 따로 고르지 않으면 zip을 둘 폴더. 묶은 것의 옆이 찾기 쉽다.
/// 디스크의 맨 위처럼 파일을 만들 수 없는 데면 다운로드 폴더에 둔다.
pub fn usual_dest(item: &Path, is_writable: &dyn Fn(&Path) -> bool) -> PathBuf {
    let beside = item.parent().unwrap_or(item);
    let downloads = || platform::known_folders().into_iter().find(|folder| folder.name == "다운로드");
    match (!is_writable(beside)).then(downloads).flatten() {
        Some(folder) => PathBuf::from(folder.path),
        None => beside.to_path_buf(),
    }
}

/// zip에 붙일 이름. 하나면 그 이름, 여럿이면 함께 들어 있던 폴더의 이름을 쓴다.
fn title(first: &Path, items: &[PathBuf]) -> String {
    let own = own_name(first);
    let own = paths::split_name(&own, first.is_dir()).0;
    if items.len() == 1 {
        return own.to_string();
    }
    // 바탕화면이나 다운로드처럼 아무거나 모이는 폴더의 이름으로는 무엇을 묶었는지 알 수 없다.
    let loose = |dir: &Path| {
        let known = platform::known_folders().into_iter().map(|folder| PathBuf::from(folder.path));
        paths::is_root(dir) || known.chain(platform::off_limits().bare).any(|other| paths::same(&other, dir))
    };
    let shared = first.parent().filter(|dir| items.iter().all(|item| item.parent() == Some(dir)) && !loose(dir));
    shared.map_or_else(|| format!("{own} 외 {}개", items.len() - 1), own_name)
}

/// 디스크의 맨 위면 이름이 `D:\`처럼 나온다.
fn own_name(path: &Path) -> String {
    paths::usable_name(paths::file_name(path).trim_end_matches(['\\', '/']))
}

/// 창에 적은 zip의 이름. `.zip`을 지웠으면 다시 붙인다.
pub fn file_name(typed: &str) -> Result<String> {
    let typed = typed.trim();
    let stem = match typed.rsplit_once('.') {
        Some((stem, ext)) if ext.eq_ignore_ascii_case("zip") => stem.trim_end(),
        _ => typed,
    };
    let name = if stem.is_empty() { String::new() } else { format!("{stem}.zip") };
    paths::validate_name(&name)?;
    Ok(name)
}

/// 고른 것과 그 안에 든 것 모두
#[derive(Debug, Default)]
pub struct Parcel {
    pub items: Vec<Item>,
    /// 다른 곳으로 이어져서 넣지 않은 링크의 수
    pub links: u32,
    /// 읽을 수 없는 것
    pub closed: Vec<(PathBuf, AppError)>,
}

impl Parcel {
    /// 고른 것의 안까지 돌아본다. 여러 폴더에서 고른 것도 zip의 맨 위에 나란히 놓고, 이름이 같으면 번호를 붙인다.
    pub fn gather(paths: &[PathBuf], cancelled: &dyn Fn() -> bool) -> Result<Self> {
        let mut parcel = Self::default();
        let mut taken = HashSet::new();
        for path in paths {
            let meta = match path.symlink_metadata() {
                Ok(meta) => meta,
                Err(error) => {
                    parcel.closed.push((path.clone(), AppError::from(error).at(path)));
                    continue;
                }
            };
            let name = own_name(path);
            let (stem, ext) = paths::split_name(&name, meta.is_dir());
            let mut names = std::iter::once(name.clone()).chain((2..).map(|n| format!("{stem} ({n}){ext}")));
            let name = names.find(|name| taken.insert(name.to_lowercase())).unwrap_or_default();
            parcel.add(path.clone(), name, &meta, cancelled)?;
        }
        Ok(parcel)
    }

    fn add(&mut self, path: PathBuf, name: String, meta: &Metadata, cancelled: &dyn Fn() -> bool) -> Result<()> {
        if cancelled() {
            return Err(AppError::cancelled());
        }
        if meta.is_symlink() {
            // Windows가 옛 프로그램을 위해 ‘문서’ 폴더에 숨겨 둔 것은 사용자가 만든 링크가 아니다.
            let flags = platform::flags(&name, meta);
            self.links += u32::from(!(flags.hidden && flags.system));
            return Ok(());
        }
        let prefix = meta.is_dir().then(|| format!("{name}/"));
        self.items.push(Item::new(path.clone(), name, meta));
        let Some(prefix) = prefix else { return Ok(()) };
        let mut inside: Vec<_> = match fs::read_dir(&path) {
            Ok(items) => items.flatten().collect(),
            Err(error) => {
                self.closed.push((path.clone(), AppError::from(error).at(&path)));
                return Ok(());
            }
        };
        inside.sort_by_key(fs::DirEntry::file_name);
        for item in inside {
            let name = item.file_name().to_string_lossy().into_owned();
            if is_partial_name(&name) {
                continue;
            }
            match item.metadata() {
                Ok(meta) => self.add(item.path(), format!("{prefix}{name}"), &meta, cancelled)?,
                Err(error) => self.closed.push((item.path(), AppError::from(error).at(item.path()))),
            }
        }
        Ok(())
    }

    /// 새 파일 `to`에 압축한다. `password`가 있으면 AES-256으로 잠근다.
    pub fn write(&self, to: &Path, password: Option<&Secret>, progress: Progress) -> Result<Vec<(PathBuf, AppError)>> {
        write(to, self.items.iter(), self.closed.clone(), password, progress)
    }
}

/// 다 넣은 항목 수와 지금 넣는 파일에서 읽은 크기를 알린다. `false`를 받으면 멈춘다.
pub type Progress<'a> = &'a mut dyn FnMut(usize, u64) -> bool;

/// 새 파일 `to`에 넣는다. 읽지 못한 것이 하나라도 있으면 그만두고 읽지 못한 것을 모두 돌려준다.
pub fn write<'a>(
    to: &Path,
    items: impl Iterator<Item = &'a Item>,
    closed: Vec<(PathBuf, AppError)>,
    password: Option<&Secret>,
    progress: Progress,
) -> Result<Vec<(PathBuf, AppError)>> {
    let mut failed = closed;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(1 << 20, File::create_new(to).at(to)?));
    let mut buffer = vec![0; 256 << 10];
    for (index, item) in items.enumerate() {
        if !progress(index, 0) {
            return Err(AppError::cancelled());
        }
        if !failed.is_empty() {
            // 어차피 버릴 zip이다. 무엇을 더 읽지 못하는지만 마저 본다.
            if !item.is_dir {
                let opened = File::open(&item.path).err();
                failed.extend(opened.map(|e| (item.path.clone(), AppError::from(e).at(&item.path))));
            }
            continue;
        }
        match add(&mut zip, item, password, &mut buffer, &mut |read| progress(index, read)) {
            Ok(()) => {}
            // 디스크가 빠졌으면 돌아온 다음에 처음부터 다시 한다.
            Err(Trouble::Source(error)) if error.code != ErrorCode::Disconnected => {
                failed.push((item.path.clone(), error.at(&item.path)));
            }
            Err(Trouble::Source(error)) => return Err(error.at(&item.path)),
            Err(Trouble::Zip(error)) => return Err(error.at(to)),
        }
    }
    if failed.is_empty() {
        let mut file = zip.finish().map_err(broken).at(to)?;
        file.flush().at(to)?;
    }
    Ok(failed)
}

/// 넣다가 생긴 문제가 원본을 읽다가 난 것인지, zip에 적다가 난 것인지
enum Trouble {
    Source(AppError),
    Zip(AppError),
}

impl From<ZipError> for Trouble {
    fn from(error: ZipError) -> Self {
        Self::Zip(broken(error))
    }
}

fn broken(error: ZipError) -> AppError {
    match error {
        ZipError::Io(error) => error.into(),
        ZipError::InvalidArchive(_) => damaged(),
        error => AppError::other(error.to_string()),
    }
}

fn add(
    zip: &mut ZipWriter<BufWriter<File>>,
    item: &Item,
    password: Option<&Secret>,
    buffer: &mut [u8],
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<(), Trouble> {
    // zip에는 만든 곳의 시각을 그대로 적는다.
    let time = item.modified.and_then(platform::local_time);
    let time = time.and_then(|t| {
        let [month, day, hour, minute, second] = [t[1], t[2], t[3], t[4], t[5]].map(|n| n as u8);
        DateTime::from_date_and_time(t[0], month, day, hour, minute, second).ok()
    });
    let options = SimpleFileOptions::default().last_modified_time(time.unwrap_or_default());
    if item.is_dir {
        return Ok(zip.add_directory(item.name.as_str(), options)?);
    }
    let mut read = {
        let mut file = File::open(&item.path).map_err(|error| Trouble::Source(error.into()))?;
        move |buffer: &mut [u8]| fill(&mut file, buffer).map_err(|error| Trouble::Source(error.into()))
    };
    let mut length = read(buffer)?;
    let name = item.name.to_lowercase();
    let is_squeezed = SQUEEZED.contains(&paths::split_name(&name, false).1);
    // Windows에서 묶어도 맥과 Linux에서 바로 실행할 수 있게 스크립트에 실행 표시를 한다.
    let is_script = buffer[..length].starts_with(b"#!");
    let options = options
        .compression_method(if is_squeezed { CompressionMethod::Stored } else { CompressionMethod::Deflated })
        .unix_permissions(if is_script { 0o755 } else { 0o644 })
        .system(System::Unix)
        .large_file(item.size >= u64::from(u32::MAX) / 2);
    match password {
        Some(password) => {
            zip.start_file(item.name.as_str(), options.with_aes_encryption(AesMode::Aes256, password.reveal()))?;
        }
        None => zip.start_file(item.name.as_str(), options)?,
    }
    let mut done = 0;
    while length > 0 {
        zip.write_all(&buffer[..length]).map_err(|error| Trouble::Zip(error.into()))?;
        done += length as u64;
        if !progress(done) {
            return Err(Trouble::Zip(AppError::cancelled()));
        }
        length = read(buffer)?;
    }
    Ok(())
}

/// 버퍼를 채울 때까지 읽는다. 덜 찼으면 끝까지 읽은 것이다.
fn fill(file: &mut File, buffer: &mut [u8]) -> io::Result<usize> {
    let mut length = 0;
    while length < buffer.len() {
        match file.read(&mut buffer[length..]) {
            Ok(0) => break,
            Ok(read) => length += read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(length)
}
