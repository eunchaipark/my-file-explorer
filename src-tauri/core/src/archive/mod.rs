//! zip을 읽고 만든다. 어디에 풀고 언제 멈출지는 `ops`가 정한다.
//!
//! zip에 적힌 것은 남이 적은 것이라 믿지 않는다. 푸는 자리를 벗어나는 이름은 버리고, 다른 곳으로 이어지는 링크는
//! 만들지 않고, 적힌 크기보다 크게 풀리면 멈춘다.

pub mod names;
pub mod pack;
mod window;

#[cfg(test)]
pub(crate) mod tests;

use crate::{
    error::{AppError, At, ErrorCode, Result},
    platform,
    secret::Secret,
};
use names::Charset;
use std::{
    borrow::Cow,
    fs::File,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};
use window::Window;
use zip::{
    read::ZipFile, result::ZipError, CompressionMethod, DateTime, ExtraField, System, ZipArchive, ZipReadOptions,
};

/// zip에 든 파일이나 폴더 하나
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// zip에서의 차례
    pub at: usize,
    /// 푸는 자리에서부터의 이름. 폴더마다 나눠 적는다
    pub parts: Vec<String>,
    pub is_dir: bool,
    /// 풀었을 때의 크기. zip에 적힌 것이라 다를 수도 있다
    pub size: u64,
    is_locked: bool,
}

/// zip에서 풀 것 모두
#[derive(Debug, Default)]
pub struct Contents {
    pub entries: Vec<Entry>,
    /// 풀지 않을 것의 이름과 그 까닭
    pub refused: Vec<(String, AppError)>,
    /// 다른 곳으로 이어져서 만들지 않을 링크의 수
    pub links: u32,
}

/// 풀면 맨 위에 무엇이 생기는지
#[derive(Debug, PartialEq)]
pub enum Top<'a> {
    File(&'a str),
    Folder(&'a str),
    /// 두 가지가 넘어서, 새 폴더를 만들어 담아야 한다
    Several,
}

impl Contents {
    /// 다 풀었을 때의 크기
    pub fn size(&self) -> u64 {
        self.entries.iter().fold(0, |sum, entry| sum.saturating_add(entry.size))
    }

    pub fn files(&self) -> u64 {
        self.entries.iter().filter(|entry| !entry.is_dir).count() as u64
    }

    /// 풀 것이 하나도 없으면 `None`이다.
    pub fn top(&self) -> Option<Top<'_>> {
        let first = self.entries.first()?;
        let name = first.parts[0].as_str();
        let is_folder = |entry: &Entry| entry.is_dir || entry.parts.len() > 1;
        // Windows에서는 대문자와 소문자만 다른 이름이 같은 폴더를 가리킨다.
        let key = name.to_lowercase();
        let is_same = |entry: &Entry| entry.parts[0] == name || entry.parts[0].to_lowercase() == key;
        Some(match self.entries.as_slice() {
            [_] if !is_folder(first) => Top::File(name),
            all if all.iter().all(|entry| is_same(entry) && is_folder(entry)) => Top::Folder(name),
            _ => Top::Several,
        })
    }
}

/// 맞는 것을 확인한 비밀번호
#[derive(Debug, Clone)]
pub struct Key {
    secret: Secret,
    /// 한글 Windows의 옛 프로그램처럼 CP949로 적은 것인지
    is_old: bool,
}

impl Key {
    fn bytes(&self) -> Cow<'_, [u8]> {
        if self.is_old {
            encoding_rs::EUC_KR.encode(self.secret.reveal()).0
        } else {
            self.secret.reveal().as_bytes().into()
        }
    }
}

/// 읽는 중인 zip
pub struct Zip {
    path: PathBuf,
    stamp: Stamp,
    inner: ZipArchive<Window>,
    buffer: Box<[u8]>,
}

type Stamp = (u64, Option<SystemTime>);

fn open(path: &Path) -> Result<(ZipArchive<Window>, Stamp)> {
    // Windows에서는 폴더를 파일로 열면 권한이 없다고 한다.
    if path.is_dir() {
        return Err(AppError::unsupported("압축 파일이 아닙니다").at(path));
    }
    let file = File::open(path).at(path)?;
    let meta = file.metadata().at(path)?;
    let inner = ZipArchive::new(Window::new(file).at(path)?).map_err(|error| match broken(error) {
        // 여러 개로 나눈 것은 `자료.z01`, `자료.z02`가 옆에 있고, 마지막 것만 `자료.zip`이다.
        _ if path.with_extension("z01").exists() => {
            AppError::unsupported("여러 개로 나눈 압축 파일은 아직 풀 수 없습니다").at(path)
        }
        error if error.code == ErrorCode::Other => {
            AppError::other("압축 파일이 손상되었거나 zip이 아니어서 열 수 없습니다").at(path)
        }
        error => error.at(path),
    })?;
    Ok((inner, (meta.len(), meta.modified().ok())))
}

impl Zip {
    pub fn open(path: &Path) -> Result<(Self, Contents)> {
        let (inner, stamp) = open(path)?;
        let mut charset = Charset::default();
        let entries = || (0..inner.len()).filter_map(|at| Some((at, inner.by_index_data(at).ok()?)));
        // UTF-8로 적었다는 표시
        let says_utf8 = |flags: u16| flags & 0x800 != 0;
        for (_, entry) in entries() {
            if !says_utf8(entry.flags().as_u16()) {
                let by_unix = matches!(entry.system(), System::Unix | System::OsDarwin | System::Macintosh);
                charset.see(entry.name_raw(), by_unix);
            }
        }
        let mut contents = Contents::default();
        for (at, entry) in entries() {
            let flags = entry.flags().as_u16();
            let name = charset.read(entry.name_raw(), says_utf8(flags));
            let mut refuse = |error| contents.refused.push((name.clone(), error));
            let parts = match names::parts(&name) {
                Ok(parts) => parts,
                Err(error) => {
                    refuse(error);
                    continue;
                }
            };
            // 폴더의 이름 끝에 `/`를 적지 않고 폴더라는 표시만 해 두는 프로그램도 있다.
            let is_marked = entry.size() == 0 && entry.unix_mode().is_some_and(|mode| mode & 0o170_000 == 0o040_000);
            let is_dir = name.ends_with('/') || is_marked;
            // 맥이 압축할 때 함께 넣는 것. Windows에서는 쓸 데가 없다.
            if parts.is_empty() || parts[0] == "__MACOSX" || !is_dir && parts.last().is_some_and(|p| p == ".DS_Store") {
                continue;
            }
            if entry.is_symlink() {
                contents.links += 1;
                continue;
            }
            // 인증서로 잠그는 방식. 비밀번호가 있어도 풀 수 없다.
            if flags & 0x40 != 0 {
                refuse(AppError::unsupported("이 앱이 아직 풀지 못하는 방식으로 잠근 파일입니다"));
                continue;
            }
            let size = if is_dir { 0 } else { entry.size() };
            contents.entries.push(Entry { at, parts, is_dir, size, is_locked: !is_dir && entry.encrypted() });
        }
        let zip = Self { path: path.to_path_buf(), stamp, inner, buffer: vec![0; 256 << 10].into() };
        Ok((zip, contents))
    }

    /// 읽다가 끊긴 다음에 다시 연다. 그사이에 다른 파일로 바뀌었으면 이어서 풀 수 없다.
    pub fn reopen(&mut self) -> Result<()> {
        let (inner, stamp) = open(&self.path)?;
        if stamp != self.stamp {
            return Err(AppError::new(ErrorCode::Changed, "푸는 동안 압축 파일이 바뀌었습니다").at(&self.path));
        }
        self.inner = inner;
        Ok(())
    }

    /// 잠긴 파일이 있으면 `secrets` 가운데 맞는 비밀번호를 찾는다. 잠긴 것이 없으면 `None`이다.
    pub fn unlock(&mut self, contents: &Contents, secrets: &[Secret]) -> Result<Option<Key>> {
        // 맞는지는 풀어 보아야 알 수 있다. 가장 작은 것이 빠르지만, 빈 파일로는 옛 방식에서 틀린 것을 다 가려내지 못한다.
        let locked = contents.entries.iter().filter(|entry| entry.is_locked);
        let Some(entry) = locked.min_by_key(|entry| (entry.size == 0, entry.size)) else { return Ok(None) };
        for secret in secrets {
            for is_old in [false, true] {
                let key = Key { secret: secret.clone(), is_old };
                if !(is_old && secret.reveal().is_ascii()) && self.fits(entry, &key)? {
                    return Ok(Some(key));
                }
            }
        }
        Err(if secrets.is_empty() {
            AppError::new(ErrorCode::Locked, "비밀번호가 필요합니다").at(&self.path)
        } else {
            wrong_password().at(&self.path)
        })
    }

    fn fits(&mut self, entry: &Entry, key: &Key) -> Result<bool> {
        /// 이만큼 풀릴 때까지 아무 문제가 없으면 맞는 비밀번호다.
        const ENOUGH: u64 = 64 << 20;
        let from_disk = |error: &io::Error| error.raw_os_error().is_some();
        if !has_memory(&self.inner, entry) {
            return Ok(true);
        }
        let options = ZipReadOptions::new();
        let mut file = match self.inner.by_index_with_options(entry.at, options.password(Some(&key.bytes()))) {
            Ok(file) => file,
            Err(ZipError::InvalidPassword) => return Ok(false),
            Err(ZipError::Io(error)) if from_disk(&error) => return Err(error).at(&self.path),
            // 풀 수 없는 방식이거나 손상되었다. 비밀번호 탓이 아니므로 풀 때 까닭을 알린다.
            Err(_) => return Ok(true),
        };
        // AES는 틀린 비밀번호를 여기까지 오기 전에 거의 다 가려낸다. 옛 방식은 256번에 한 번은 지나친다.
        let is_aes = file.extra_data_fields().any(|field| matches!(field, ExtraField::AeXEncryption(_)));
        match io::copy(&mut (&mut file).take(ENOUGH), &mut io::sink()) {
            Ok(_) => Ok(true),
            Err(error) if from_disk(&error) => Err(error).at(&self.path),
            Err(_) => Ok(is_aes),
        }
    }

    /// 적혀 있는 수정한 날짜
    pub fn modified(&mut self, entry: &Entry) -> Option<SystemTime> {
        self.inner.by_index_raw(entry.at).ok().as_ref().and_then(modified)
    }

    /// 파일 하나를 풀어 `out`에 적고, 적혀 있는 수정한 날짜를 돌려준다. `progress`에는 지금까지 푼 크기를 알리고,
    /// `false`를 받으면 멈춘다.
    pub fn unpack(
        &mut self,
        entry: &Entry,
        key: Option<&Key>,
        out: &mut dyn Write,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<Option<SystemTime>> {
        if !has_memory(&self.inner, entry) {
            return Err(AppError::other("메모리가 모자라 풀 수 없습니다"));
        }
        let secret = key.filter(|_| entry.is_locked).map(Key::bytes);
        let options = ZipReadOptions::new().password(secret.as_deref());
        let mut file = self.inner.by_index_with_options(entry.at, options).map_err(broken)?;
        let modified = modified(&file);
        let mut done = 0;
        loop {
            let read = match file.read(&mut self.buffer) {
                Ok(0) => break,
                Ok(read) => read,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(error) => return Err(broken(error.into())),
            };
            done += read as u64;
            // 몇 바이트짜리라고 적어 두고 디스크를 가득 채우는 zip도 있다.
            if done > entry.size {
                return Err(damaged());
            }
            out.write_all(&self.buffer[..read])?;
            if !progress(done) {
                return Err(AppError::cancelled());
            }
        }
        if done == entry.size {
            Ok(modified)
        } else {
            Err(damaged())
        }
    }
}

/// LZMA는 풀린 것을 통째로 들고 있어야 할 때가 있다. 자리가 없는데 시작하면 앱이 꺼지므로 먼저 본다.
fn has_memory(zip: &ZipArchive<Window>, entry: &Entry) -> bool {
    let is_heavy = zip.by_index_data(entry.at).is_ok_and(|data| data.compression() == CompressionMethod::LZMA);
    !is_heavy || Vec::<u8>::new().try_reserve_exact(entry.size.min(u32::MAX.into()) as usize).is_ok()
}

fn damaged() -> AppError {
    AppError::other("압축 파일이 손상되어 읽을 수 없습니다")
}

/// `WrongPassword`는 연결한 곳의 로그인이 틀린 것이라, 그것으로 알리면 엉뚱하게 로그인 창이 뜬다.
fn wrong_password() -> AppError {
    AppError::new(ErrorCode::Locked, "비밀번호가 맞지 않습니다")
}

/// zip을 읽다가 난 문제. 디스크에서 읽지 못한 것과 내용이 잘못된 것을 나눈다.
fn broken(error: ZipError) -> AppError {
    match error {
        ZipError::Io(error) if error.raw_os_error().is_some() => error.into(),
        // 모르는 방식으로 압축한 것은 읽기 시작할 때에야 드러난다.
        ZipError::Io(error) if error.kind() == io::ErrorKind::Unsupported => {
            AppError::unsupported("이 앱이 아직 풀지 못하는 방식으로 압축한 파일입니다")
        }
        ZipError::InvalidPassword | ZipError::UnsupportedArchive(ZipError::PASSWORD_REQUIRED) => wrong_password(),
        _ => damaged(),
    }
}

/// 1970년부터의 시각으로 적은 것이 있으면 그것을, 없으면 압축한 곳의 시각을 쓴다.
fn modified(file: &ZipFile<'_, Window>) -> Option<SystemTime> {
    /// 1601년부터 1970년까지를 100나노초로 센 것
    const TO_1970: u64 = 116_444_736_000_000_000;
    let since = |time| SystemTime::UNIX_EPOCH.checked_add(time);
    let mut seconds = None;
    for field in file.extra_data_fields() {
        match field {
            ExtraField::Ntfs(times) if times.mtime() > TO_1970 => {
                let ticks = times.mtime() - TO_1970;
                return since(Duration::new(ticks / 10_000_000, (ticks % 10_000_000) as u32 * 100));
            }
            ExtraField::ExtendedTimestamp(times) => seconds = times.mod_time(),
            _ => {}
        }
    }
    if let Some(seconds) = seconds {
        return since(Duration::from_secs(seconds.into()));
    }
    let at = file.last_modified().filter(DateTime::is_valid)?;
    let rest = [at.month(), at.day(), at.hour(), at.minute(), at.second()].map(u16::from);
    platform::from_local([at.year(), rest[0], rest[1], rest[2], rest[3], rest[4]])
}
