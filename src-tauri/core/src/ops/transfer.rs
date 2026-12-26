//! 파일 하나를 안전하게 옮겨 적는다.

use super::{history::Action, partial_path};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    paths, platform,
    store::now_ms,
};
use parking_lot::Mutex;
use std::{
    collections::HashMap,
    fs,
    io::{self, Read},
    path::{Path, PathBuf},
    thread,
    time::{Duration, SystemTime},
};

/// 진행 상황을 받는다. `false`를 돌려주면 멈춘다. 값은 이 파일에서 끝난 바이트 수다.
pub type Progress<'a> = &'a mut dyn FnMut(u64) -> bool;

/// 실패하거나 취소하면 쓰다 만 파일을 지운다.
struct Partial(Option<PathBuf>);

impl Drop for Partial {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            LEFTOVERS.lock().push(path);
            sweep();
        }
    }
}

/// 디스크가 빠져 지우지 못한 임시 파일
static LEFTOVERS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// 남은 임시 파일을 지운다. 디스크가 아직 없으면 다음을 기다린다.
pub fn sweep() {
    LEFTOVERS.lock().retain(|path| {
        platform::remove_file(path).is_err() && (paths::exists(path) || !path.parent().is_some_and(Path::is_dir))
    });
}

/// `from`의 내용을 `to`에 적는다. 다 적은 뒤에야 제 이름을 갖는다.
/// `verify`면 저장 장치에서 다시 읽어 원본과 비교하고, 만든 날짜까지 옮겨 적는다.
/// 바꾸기로 했을 때는 휴지통으로 보낸 예전 파일을 돌려준다.
pub fn copy_file(from: &Path, to: &Path, replace: bool, verify: bool, progress: Progress) -> Result<Option<Action>> {
    let dir = to.parent().unwrap_or(to);
    let mut partial = Partial(Some(partial_path(dir)));
    let path = partial.0.clone().unwrap();
    platform::copy_file(from, &path, progress).at(from)?;
    if verify {
        let size = fs::metadata(&path).at(to)?.len();
        if !same_content(from, &path, &mut |done| progress(size + done)).at(from)? {
            return Err(AppError::new(ErrorCode::VerifyFailed, "복사한 내용이 원본과 다릅니다").at(from));
        }
        let _ = platform::copy_times(from, &path);
    }
    let replaced = settle(&path, to, replace)?;
    partial.0 = None;
    Ok(replaced)
}

/// 새 파일을 만든다. `write`가 다 적은 뒤에야 `name`을 갖고, 그 이름이 이미 있으면 번호를 붙인다.
/// `write`가 `false`를 돌려주면 아무것도 남기지 않는다.
pub fn create_file(dir: &Path, name: &str, write: impl FnOnce(&Path) -> Result<bool>) -> Result<Option<PathBuf>> {
    let mut partial = Partial(Some(partial_path(dir)));
    let path = partial.0.clone().unwrap();
    if !write(&path)? {
        return Ok(None);
    }
    loop {
        let to = paths::free_name(dir, name, false, &|_| false);
        match settle(&path, &to, false) {
            // 그사이에 다른 프로그램이 같은 이름을 만들었다.
            Err(error) if error.code == ErrorCode::AlreadyExists => {}
            Err(error) => return Err(error),
            Ok(_) => {
                partial.0 = None;
                return Ok(Some(to));
            }
        }
    }
}

/// `source`를 `to` 자리에 놓는다. `replace`가 아니면 이미 있는 파일을 절대 건드리지 않는다.
pub fn settle(source: &Path, to: &Path, replace: bool) -> Result<Option<Action>> {
    if !replace || !paths::exists(to) {
        patiently(|| platform::rename(source, to)).at(to)?;
        return Ok(None);
    }
    match trash_exactly(to) {
        // 예전 파일은 휴지통에 남긴다. 새 파일을 놓지 못하면 다시 꺼내 온다.
        Ok(action) => match patiently(|| platform::rename(source, to)) {
            Ok(()) => Ok(Some(action)),
            Err(e) => {
                let _ = restore(&action, &mut Bin::default());
                Err(e).at(to)
            }
        },
        // 휴지통이 없는 디스크. 새 파일이 자리를 잡은 뒤에만 예전 파일을 지운다.
        Err(e) if e.code == ErrorCode::NoRecycleBin => {
            let aside = partial_path(to.parent().unwrap_or(to));
            patiently(|| platform::rename(to, &aside)).at(to)?;
            if let Err(e) = patiently(|| platform::rename(source, to)) {
                let _ = platform::rename(&aside, to);
                return Err(e).at(to);
            }
            let _ = platform::remove_file(&aside);
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

/// 백신이 방금 만든 파일을 잠깐 잡고 있을 때가 있어 조금 기다렸다가 다시 한다.
fn patiently(mut op: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let mut wait = Duration::from_millis(20);
    loop {
        match op() {
            Err(e)
                if AppError::from(io::Error::from_raw_os_error(e.raw_os_error().unwrap_or(0))).code
                    == ErrorCode::InUse
                    && wait < Duration::from_millis(700) =>
            {
                thread::sleep(wait);
                wait *= 2;
            }
            done => return done,
        }
    }
}

fn same_content(a: &Path, b: &Path, progress: Progress) -> io::Result<bool> {
    let mut a = fs::File::open(a)?;
    let mut b = platform::UncachedReader::open(b)?;
    let mut left = vec![0; 1 << 20];
    let mut done = 0;
    loop {
        let right = b.next_block()?;
        if right.is_empty() {
            return Ok(a.read(&mut left[..1])? == 0);
        }
        let mut read = 0;
        while read < right.len() {
            match a.read(&mut left[read..right.len()])? {
                0 => return Ok(false),
                n => read += n,
            }
        }
        if left[..read] != *right {
            return Ok(false);
        }
        done += read as u64;
        if !progress(done) {
            return Err(io::Error::from(io::ErrorKind::Interrupted));
        }
    }
}

/// 옮기는 동안 원본이 바뀌었는지 볼 때 쓴다.
#[derive(PartialEq, Clone, Copy)]
pub struct Stamp(u64, Option<SystemTime>);

pub fn stamp(path: &Path) -> Result<Stamp> {
    let meta = path.symlink_metadata().at(path)?;
    Ok(Stamp(meta.len(), meta.modified().ok()))
}

/// 복사본을 저장 장치에서 다시 읽어 원본과 같은지 본다.
pub fn verify(from: &Path, to: &Path, progress: Progress) -> Result<()> {
    if same_content(from, to, progress).at(from)? {
        Ok(())
    } else {
        Err(AppError::new(ErrorCode::VerifyFailed, "복사한 내용이 원본과 다릅니다").at(from))
    }
}

/// 복사본이 온전할 때만 원본을 지운다.
pub fn finish_move(from: &Path, to: &Path, progress: Progress) -> Result<()> {
    verify(from, to, progress)?;
    platform::remove_file(from).at(from)
}

/// 휴지통으로만 보낸다. 휴지통에 넣을 수 없으면 지우지 않고 `NoRecycleBin`을 돌려준다.
pub fn trash(path: &Path) -> Result<Action> {
    put_in(path, false)
}

/// 같은 자리의 파일을 잇달아 버릴 때 쓴다. 되돌릴 때 서로 섞이지 않게, 휴지통에서 이것을 가리키는 이름을 꼭 알아 둔다.
pub fn trash_exactly(path: &Path) -> Result<Action> {
    put_in(path, true)
}

fn put_in(path: &Path, exactly: bool) -> Result<Action> {
    let at_secs = now_ms() / 1000;
    if paths::is_root(path) {
        return Err(AppError::unsupported("디스크는 지울 수 없습니다").at(path));
    }
    path.symlink_metadata().at(path)?;
    let id = platform::trash(path, exactly).map_err(|e| e.at(path))?;
    Ok(Action::Trashed { path: path.to_path_buf(), at_secs, id })
}

/// 휴지통에 든 것. 버린 것이 많으면 다 읽는 데 오래 걸려서, 한 번 읽은 것으로 여러 파일을 찾는다.
#[derive(Default)]
pub struct Bin(Option<HashMap<String, Vec<trash::TrashItem>>>);

impl Bin {
    /// 같은 자리에서 여러 번 지웠으면 이번에 지운 것(그 뒤로 가장 먼저 들어간 것)을 고른다.
    fn take(&mut self, path: &Path, at_secs: i64) -> Result<Option<trash::TrashItem>> {
        if self.0.is_none() {
            let mut all: HashMap<_, Vec<_>> = HashMap::new();
            for item in platform::trash_items()? {
                all.entry(paths::key(&item.original_path())).or_default().push(item);
            }
            self.0 = Some(all);
        }
        // 휴지통에는 파일이 정말로 있던 자리가 적힌다.
        let found = self.0.as_mut().and_then(|all| all.get_mut(&paths::key(&paths::real(path))));
        let Some(same) = found else { return Ok(None) };
        let since = same.iter().enumerate().filter(|(_, item)| item.time_deleted >= at_secs - 2);
        let first = since.min_by_key(|(_, item)| item.time_deleted).map(|(at, _)| at);
        Ok(first.map(|at| same.swap_remove(at)))
    }
}

/// 휴지통에서 원래 자리로 되돌린다.
pub fn restore(action: &Action, bin: &mut Bin) -> Result<PathBuf> {
    let Action::Trashed { path, at_secs, id } = action else {
        return Err(AppError::other("휴지통에 넣은 일이 아닙니다"));
    };
    let known = id.as_ref().zip(path.parent()).zip(path.file_name()).map(|((id, dir), name)| trash::TrashItem {
        id: id.into(),
        name: name.into(),
        original_parent: dir.into(),
        time_deleted: *at_secs,
    });
    // 이름을 적어 두지 못했거나 그 이름으로는 없으면, 휴지통을 읽어 어디에서 언제 버린 것인지로 찾는다.
    let item = match known.filter(|item| paths::exists(&platform::trash_place(item))) {
        Some(item) => item,
        None => bin
            .take(path, *at_secs)?
            .ok_or_else(|| AppError::new(ErrorCode::NotFound, "휴지통에서 찾을 수 없습니다").at(path))?,
    };
    restore_item(item)?;
    Ok(path.clone())
}

pub fn restore_item(item: trash::TrashItem) -> Result<PathBuf> {
    let path = item.original_path();
    if paths::exists(&path) {
        return Err(AppError::new(ErrorCode::AlreadyExists, "원래 자리에 같은 이름이 있습니다").at(&path));
    }
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).at(dir)?;
    }
    platform::restore(item).map_err(|e| e.at(&path))?;
    Ok(path)
}

/// 완전히 지운다. 링크는 링크만 지우고 가리키는 곳은 건드리지 않는다.
pub fn delete(path: &Path, on_file: &mut dyn FnMut() -> bool) -> Result<()> {
    if paths::is_root(path) {
        return Err(AppError::unsupported("디스크는 지울 수 없습니다").at(path));
    }
    let meta = path.symlink_metadata().at(path)?;
    if !meta.is_dir() {
        platform::remove_file(path).at(path)?;
        return if on_file() { Ok(()) } else { Err(AppError::cancelled()) };
    }
    // 지울 수 없는 파일이 있어도 나머지는 계속 지우고, 첫 이유를 알린다.
    let mut first_error = None;
    for item in fs::read_dir(path).at(path)?.flatten() {
        match delete(&item.path(), on_file) {
            Err(e) if e.code == ErrorCode::Cancelled => return Err(e),
            Err(e) => drop(first_error.get_or_insert(e)),
            Ok(()) => {}
        }
    }
    match first_error {
        Some(e) => Err(e),
        None => platform::remove_dir(path).at(path),
    }
}

pub fn count_files(path: &Path) -> u64 {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_dir() => {
            fs::read_dir(path).into_iter().flatten().flatten().map(|item| count_files(&item.path())).sum()
        }
        Ok(_) => 1,
        Err(_) => 0,
    }
}
