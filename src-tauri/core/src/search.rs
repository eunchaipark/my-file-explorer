//! 하위 폴더까지 이름으로 찾는다.

use crate::{
    listing::{entry_from, fold},
    model::{Entry, SearchProgress},
    ops::is_partial_name,
    platform,
};
use std::{
    collections::VecDeque,
    fs,
    path::Path,
    time::{Duration, Instant},
};

const MAX_HITS: usize = 10_000;

pub struct Query<'a> {
    pub id: u64,
    pub root: &'a Path,
    pub text: &'a str,
    pub include_hidden: bool,
}

/// 찾는 대로 `on_progress`로 보낸다. 가까운 폴더부터 찾는다.
pub fn run(query: &Query, cancelled: &dyn Fn() -> bool, on_progress: &mut dyn FnMut(SearchProgress)) {
    let wanted = fold(query.text.trim());
    let mut found: Vec<Entry> = Vec::new();
    let (mut hits, mut scanned) = (0, 0);
    let mut sent = Instant::now();
    let mut pending = VecDeque::from([query.root.to_path_buf()]);

    'folders: while let Some(dir) = pending.pop_front() {
        // 열 권한이 없는 폴더는 건너뛴다.
        let Ok(items) = fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            if cancelled() {
                return;
            }
            let Ok(meta) = item.metadata() else { continue };
            let name = item.file_name().to_string_lossy().into_owned();
            scanned += 1;
            if is_partial_name(&name) || (!query.include_hidden && platform::flags(&name, &meta).hidden) {
                continue;
            }
            // 링크를 따라가면 같은 곳을 끝없이 돌 수 있어 들어가지 않는다.
            if meta.is_dir() {
                pending.push_back(item.path());
            }
            if fold(&name).contains(&wanted) {
                found.push(entry_from(&item.path(), name, &meta));
                hits += 1;
            }
            if sent.elapsed() >= Duration::from_millis(100) {
                on_progress(SearchProgress { id: query.id, entries: std::mem::take(&mut found), scanned, done: false });
                sent = Instant::now();
            }
            if hits >= MAX_HITS {
                break 'folders;
            }
        }
    }
    on_progress(SearchProgress { id: query.id, entries: found, scanned, done: true });
}

#[cfg(test)]
mod tests {
    use super::*;
    use unicode_normalization::UnicodeNormalization;

    fn search(root: &Path, text: &str, include_hidden: bool) -> Vec<String> {
        let mut names = Vec::new();
        let mut finished = false;
        run(&Query { id: 1, root, text, include_hidden }, &|| false, &mut |p| {
            names.extend(p.entries.into_iter().map(|e| e.name));
            finished = p.done;
        });
        assert!(finished);
        names.sort();
        names
    }

    #[test]
    fn finds_names_in_subfolders() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("a/보고서 모음")).unwrap();
        fs::write(tmp.path().join("a/보고서 모음/분기 보고서.docx"), b"").unwrap();
        fs::write(tmp.path().join("a/Report.TXT"), b"").unwrap();
        assert_eq!(search(tmp.path(), "보고서", false), ["보고서 모음", "분기 보고서.docx"]);
        assert_eq!(search(tmp.path(), "report", false), ["Report.TXT"]);
    }

    #[test]
    fn finds_decomposed_korean_names() {
        let tmp = tempfile::tempdir().unwrap();
        let decomposed: String = "회의록.md".nfd().collect();
        fs::write(tmp.path().join(&decomposed), b"").unwrap();
        assert_eq!(search(tmp.path(), "회의록", false).len(), 1);
    }

    #[test]
    fn stops_when_cancelled() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("a"), b"").unwrap();
        let mut called = false;
        run(&Query { id: 1, root: tmp.path(), text: "a", include_hidden: false }, &|| true, &mut |_| called = true);
        assert!(!called);
    }
}
