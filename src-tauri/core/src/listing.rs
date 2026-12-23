//! 폴더 목록, 경로 자동 완성, 폴더 크기.

use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::{Entry, FolderSize, Resolved},
    ops::is_partial_name,
    paths, platform,
};
use std::{
    fs::{self, Metadata},
    io,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use unicode_normalization::UnicodeNormalization;

/// 이 시간이 지나도 다 읽지 못하면 읽은 만큼 먼저 보낸다.
const PATIENCE: Duration = Duration::from_millis(120);

pub fn millis(time: io::Result<SystemTime>) -> i64 {
    match time.map(|t| t.duration_since(UNIX_EPOCH)) {
        Ok(Ok(after)) => after.as_millis() as i64,
        Ok(Err(before)) => -(before.duration().as_millis() as i64),
        Err(_) => 0,
    }
}

pub fn entry(path: &Path) -> io::Result<Entry> {
    Ok(entry_from(path, paths::file_name(path), &path.symlink_metadata()?))
}

/// `meta`는 링크를 따라가지 않은 정보여야 한다.
pub fn entry_from(path: &Path, name: String, meta: &Metadata) -> Entry {
    let is_link = meta.is_symlink();
    // 링크는 가리키는 대상의 종류와 크기를 보여 준다. 대상이 없으면 링크 자신의 정보를 쓴다.
    let target = if is_link { fs::metadata(path).ok() } else { None };
    let shown = target.as_ref().unwrap_or(meta);
    let flags = platform::flags(&name, meta);
    Entry {
        path: paths::display(path),
        is_dir: shown.is_dir(),
        size: if shown.is_dir() { 0 } else { shown.len() },
        modified: millis(shown.modified()),
        created: millis(shown.created()),
        hidden: flags.hidden,
        system: flags.system,
        read_only: flags.read_only,
        is_link,
        name,
    }
}

/// 폴더를 읽는다. 오래 걸리면 먼저 읽은 것부터 `on_part`로 보낸다.
pub fn list(dir: &Path, cancelled: &dyn Fn() -> bool, on_part: &mut dyn FnMut(&[Entry])) -> Result<Vec<Entry>> {
    if let Some(server) = paths::server(dir) {
        return network(server, cancelled, on_part).at(dir);
    }
    let mut entries = Vec::new();
    let (mut sent, mut sent_at) = (0, Instant::now());
    let items = fs::read_dir(dir).at(dir).map_err(|mut e| {
        if e.code == ErrorCode::NotFound && !platform::is_connected(dir) {
            e.code = ErrorCode::Disconnected;
        }
        e
    })?;
    for item in items {
        if cancelled() {
            return Err(AppError::cancelled());
        }
        // 읽는 동안 사라진 항목은 건너뛴다.
        let Ok(item) = item else { continue };
        let Ok(meta) = item.metadata() else { continue };
        let name = item.file_name().to_string_lossy().into_owned();
        if is_partial_name(&name) {
            continue;
        }
        entries.push(entry_from(&item.path(), name, &meta));
        if sent_at.elapsed() >= PATIENCE {
            on_part(&entries[sent..]);
            (sent, sent_at) = (entries.len(), Instant::now());
        }
    }
    Ok(entries)
}

/// 네트워크의 컴퓨터, 컴퓨터가 공유하는 폴더, 설치된 Linux. 한참 찾을 수 있어 하나씩 바로 보낸다.
fn network(server: &str, cancelled: &dyn Fn() -> bool, on_part: &mut dyn FnMut(&[Entry])) -> Result<Vec<Entry>> {
    let mut entries: Vec<Entry> = Vec::new();
    platform::network(server, &mut |name| {
        // 같은 컴퓨터가 여러 방법으로 거듭 발견되기도 한다.
        if !entries.iter().any(|entry| fold(&entry.name) == fold(&name)) {
            let path = if server.is_empty() { format!(r"\\{name}") } else { format!(r"\\{server}\{name}") };
            entries.push(Entry {
                path,
                name,
                is_dir: true,
                size: 0,
                modified: 0,
                created: 0,
                hidden: false,
                system: false,
                read_only: false,
                is_link: false,
            });
            on_part(&entries[entries.len() - 1..]);
        }
        !cancelled()
    })?;
    if cancelled() {
        Err(AppError::cancelled())
    } else {
        Ok(entries)
    }
}

/// 찾을 때 쓰는 이름. 자음과 모음이 풀린 이름(macOS)도 같은 글자로 본다.
pub fn fold(name: &str) -> String {
    name.nfc().flat_map(char::to_lowercase).collect()
}

/// 입력 중인 경로로 시작하는 폴더들.
pub fn complete(text: &str) -> Vec<String> {
    const MAX: usize = 12;
    let typed = platform::expand(text);
    let ends_with_separator = text.ends_with(['/', '\\']);
    let (dir, prefix) = if ends_with_separator {
        (typed.clone(), String::new())
    } else {
        match (typed.parent(), typed.file_name()) {
            (Some(dir), Some(name)) => (dir.to_path_buf(), fold(&name.to_string_lossy())),
            _ => (typed.clone(), String::new()),
        }
    };
    if !dir.is_absolute() {
        return Vec::new();
    }
    let Ok(items) = fs::read_dir(&dir) else { return Vec::new() };
    let mut found: Vec<(String, String)> = items
        .flatten()
        .filter(|item| item.metadata().is_ok_and(|m| m.is_dir() || m.is_symlink()))
        .filter_map(|item| {
            let name = item.file_name().to_string_lossy().into_owned();
            let folded = fold(&name);
            let hidden = item.metadata().is_ok_and(|m| platform::flags(&name, &m).hidden);
            let wanted = folded.starts_with(&prefix) && (!hidden || !prefix.is_empty());
            (wanted && item.path().is_dir()).then(|| (folded, paths::display(&item.path())))
        })
        .collect();
    found.sort();
    found.into_iter().take(MAX).map(|(_, path)| path).collect()
}

/// 경로 입력칸에 넣은 글자가 무엇을 가리키는지 알아낸다. 이름만 적으면 `base` 안에서 찾는다.
pub fn resolve(text: &str, base: Option<&Path>) -> Resolved {
    let text = text.trim().trim_matches('"').trim();
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return Resolved::Website { url: text.to_string() };
    }
    let typed = platform::expand(text);
    let path = match base {
        Some(base) if !typed.is_absolute() && paths::server(&typed).is_none() => paths::normalize(&base.join(text)),
        _ => typed,
    };
    // 컴퓨터가 켜져 있는지는 열면서 알게 된다.
    if paths::server(&path).is_some() {
        return Resolved::Folder { path: paths::display(&path) };
    }
    match fs::metadata(&path) {
        Ok(meta) if meta.is_dir() => Resolved::Folder { path: paths::display(&path) },
        Ok(_) => Resolved::File {
            folder: path.parent().map(paths::display).unwrap_or_default(),
            path: paths::display(&path),
        },
        Err(_) => Resolved::Missing { path: paths::display(&path) },
    }
}

/// 폴더 안의 모든 파일 크기를 더한다. 링크는 따라가지 않는다.
pub fn folder_size(id: u64, dir: &Path, cancelled: &dyn Fn() -> bool, on_progress: &mut dyn FnMut(&FolderSize)) {
    let mut sum = FolderSize { id, bytes: 0, files: 0, folders: 0, done: false };
    let mut pending = vec![dir.to_path_buf()];
    let mut sent = Instant::now();
    while let Some(dir) = pending.pop() {
        let Ok(items) = fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            if cancelled() {
                return;
            }
            let Ok(meta) = item.metadata() else { continue };
            if meta.is_dir() {
                sum.folders += 1;
                pending.push(item.path());
            } else {
                sum.files += 1;
                sum.bytes += meta.len();
            }
            if sent.elapsed() >= Duration::from_millis(200) {
                on_progress(&sum);
                sent = Instant::now();
            }
        }
    }
    sum.done = true;
    on_progress(&sum);
}

/// 화면에서 받은 글자를 경로로 바꾼다.
pub fn to_path(text: &str) -> Result<PathBuf> {
    let path = platform::expand(text);
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(AppError::new(crate::error::ErrorCode::NotFound, "전체 경로가 아닙니다").at(&path))
    }
}

/// 폴더뿐 아니라 `\\서버`도 받는다. 보기만 하는 일에 쓴다.
pub fn to_place(text: &str) -> Result<PathBuf> {
    let place = platform::expand(text);
    if paths::server(&place).is_some() {
        Ok(place)
    } else {
        to_path(text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = list(dir, &|| false, &mut |_| {}).unwrap().into_iter().map(|e| e.name).collect();
        out.sort();
        out
    }

    #[test]
    fn lists_files_and_folders_with_sizes() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("기획안.docx"), b"12345").unwrap();
        fs::create_dir(tmp.path().join("사진 원본")).unwrap();
        assert_eq!(names(tmp.path()), ["기획안.docx", "사진 원본"]);
        let file = entry(&tmp.path().join("기획안.docx")).unwrap();
        assert_eq!((file.size, file.is_dir), (5, false));
        assert!(file.modified > 1_600_000_000_000);
        assert!(entry(&tmp.path().join("사진 원본")).unwrap().is_dir);
    }

    #[test]
    fn a_missing_folder_is_reported_with_its_path() {
        let tmp = tempfile::tempdir().unwrap();
        let gone = tmp.path().join("없는 폴더");
        let err = list(&gone, &|| false, &mut |_| {}).unwrap_err();
        assert_eq!(err.code, crate::error::ErrorCode::NotFound);
        assert_eq!(err.path.unwrap(), paths::display(&gone));
    }

    #[test]
    fn completes_folders_by_prefix() {
        let tmp = tempfile::tempdir().unwrap();
        for name in ["Projects", "Pictures", "문서"] {
            fs::create_dir(tmp.path().join(name)).unwrap();
        }
        fs::write(tmp.path().join("Pfile"), b"").unwrap();
        let typed = |rest: &str| format!("{}{}{rest}", tmp.path().display(), std::path::MAIN_SEPARATOR);
        let ends =
            |found: Vec<String>| -> Vec<String> { found.iter().map(|p| paths::file_name(Path::new(p))).collect() };
        assert_eq!(ends(complete(&typed("p"))), ["Pictures", "Projects"]);
        assert_eq!(ends(complete(&typed("문"))), ["문서"]);
        assert_eq!(ends(complete(&typed(""))).len(), 3);
        assert!(complete("상대 경로").is_empty());
    }

    #[test]
    fn typed_text_is_told_apart() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("a.txt");
        fs::write(&file, b"").unwrap();
        assert!(matches!(resolve(&tmp.path().display().to_string(), None), Resolved::Folder { .. }));
        assert!(matches!(resolve(&format!("\"{}\"", file.display()), None), Resolved::File { .. }));
        assert!(matches!(resolve("a.txt", Some(tmp.path())), Resolved::File { .. }));
        assert!(matches!(resolve("..", Some(&tmp.path().join("없는 폴더"))), Resolved::Folder { .. }));
        assert!(matches!(resolve("https://example.com", None), Resolved::Website { .. }));
        assert!(matches!(resolve(&tmp.path().join("x").display().to_string(), None), Resolved::Missing { .. }));
    }

    #[test]
    fn folder_size_adds_up_everything_inside() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("a/b")).unwrap();
        fs::write(tmp.path().join("a/1"), vec![0; 10]).unwrap();
        fs::write(tmp.path().join("a/b/2"), vec![0; 32]).unwrap();
        let mut last = None;
        folder_size(7, tmp.path(), &|| false, &mut |p| last = Some(p.clone()));
        assert_eq!(last.unwrap(), FolderSize { id: 7, bytes: 42, files: 2, folders: 2, done: true });
    }

    #[test]
    fn decomposed_korean_names_fold_to_the_same_text() {
        let decomposed: String = "한글 Report".nfd().collect();
        assert_ne!(decomposed, "한글 Report");
        assert_eq!(fold(&decomposed), "한글 report");
    }
}
