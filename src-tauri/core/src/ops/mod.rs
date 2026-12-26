//! 파일을 바꾸는 모든 일. 화면은 여기를 거치지 않고 파일을 바꾸지 못한다.

mod archive;
mod clean;
mod engine;
mod history;
mod plan;
mod rename;
mod shelf;
mod tidy;
mod transfer;

#[cfg(test)]
mod tests;

pub use archive::{Pack, Unpack};
pub use engine::{Engine, SystemVolumes, Volume, Volumes};
pub use plan::Mode;
pub use transfer::sweep;

use crate::{
    error::{AppError, ErrorCode},
    platform,
};
use std::{
    collections::VecDeque,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        LazyLock,
    },
};

/// 복사 중인 파일은 다 될 때까지 이 이름으로 둔다. 그래서 제 이름으로 보이는 파일은 늘 온전하다.
/// 앱을 켤 때마다 이름이 달라서, 예전에 중단되어 남은 파일은 숨기지 않고 보여 준다.
static PARTIAL: LazyLock<String> =
    LazyLock::new(|| format!("~moving-{:x}-", crate::store::now_ms() as u64 ^ u64::from(std::process::id())));

pub fn is_partial_name(name: &str) -> bool {
    name.starts_with('~') && name.starts_with(PARTIAL.as_str())
}

fn partial_path(dir: &Path) -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    dir.join(format!("{}{}.part", *PARTIAL, NEXT.fetch_add(1, Ordering::Relaxed)))
}

/// 다른 프로그램이 쓰고 있어서 안 된 것이면 그 프로그램 이름을 붙인다.
/// Windows는 안의 파일이 열려 있는 폴더를 옮기려 하면 ‘권한 없음’이라고만 알린다.
fn who_uses(path: &Path, mut error: AppError) -> AppError {
    const MAX_FILES: usize = 500;
    if !matches!(error.code, ErrorCode::InUse | ErrorCode::AccessDenied) {
        return error;
    }
    let mut files = Vec::new();
    let mut pending = VecDeque::from([path.to_path_buf()]);
    while let Some(next) = pending.pop_front().filter(|_| files.len() < MAX_FILES) {
        if next.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
            pending.extend(fs::read_dir(&next).into_iter().flatten().flatten().map(|item| item.path()));
        } else {
            files.push(next);
        }
    }
    let programs = platform::programs_using(&files.iter().map(PathBuf::as_path).collect::<Vec<_>>());
    if !programs.is_empty() {
        error.code = ErrorCode::InUse;
        error.program = Some(programs.join(", "));
    }
    error
}
