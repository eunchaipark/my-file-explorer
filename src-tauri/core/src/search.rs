//! 하위 폴더까지 이름으로 찾거나, 든 파일을 모두 모은다.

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
/// 모두 모을 때는 더 많이 받는다. 사진 폴더 하나에도 만 장은 넘게 들어 있다
const MAX_FILES: usize = 50_000;

pub struct Query<'a> {
    pub id: u64,
    pub root: &'a Path,
    /// 이름에 든 글자. 비어 있으면 하위 폴더에 든 파일을 모두 모은다
    pub text: &'a str,
    pub include_hidden: bool,
}

/// 찾는 대로 `on_progress`로 보낸다. 가까운 폴더부터 찾는다.
pub fn run(query: &Query, cancelled: &dyn Fn() -> bool, on_progress: &mut dyn FnMut(SearchProgress)) {
    let wanted = fold(query.text.trim());
    gather(query, &wanted, if wanted.is_empty() { MAX_FILES } else { MAX_HITS }, cancelled, on_progress);
}

fn gather(
    query: &Query,
    wanted: &str,
    most: usize,
    cancelled: &dyn Fn() -> bool,
    on_progress: &mut dyn FnMut(SearchProgress),
) {
    let mut found: Vec<Entry> = Vec::new();
    let (mut hits, mut scanned, mut full) = (0, 0, false);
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
            // 받는 쪽은 그때마다 모두 다시 늘어놓으므로, 많이 모일수록 뜸하게 보낸다.
            if sent.elapsed() >= Duration::from_millis(100 + hits as u64 / 40) {
                on_progress(SearchProgress {
                    id: query.id,
                    entries: std::mem::take(&mut found),
                    scanned,
                    done: false,
                    full,
                });
                sent = Instant::now();
            }
            if is_partial_name(&name) || (!query.include_hidden && platform::flags(&name, &meta).hidden) {
                continue;
            }
            // 링크를 따라가면 같은 곳을 끝없이 돌 수 있어 들어가지 않는다.
            if meta.is_dir() {
                pending.push_back(item.path());
            }
            if !wanted.is_empty() && !fold(&name).contains(wanted) {
                continue;
            }
            let entry = entry_from(&item.path(), name, &meta);
            // 모두 모을 때는 안에 든 것이 나오므로 폴더 자신은 넣지 않는다.
            if wanted.is_empty() && entry.is_dir {
                continue;
            }
            if hits == most {
                full = true;
                break 'folders;
            }
            found.push(entry);
            hits += 1;
        }
    }
    on_progress(SearchProgress { id: query.id, entries: found, scanned, done: true, full });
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
    fn gathers_every_file_but_no_folder() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("a/빈 폴더")).unwrap();
        fs::create_dir_all(tmp.path().join(".숨김")).unwrap();
        for name in ["1.txt", "a/2.txt", "a/빈 폴더.txt", ".숨김/3.txt"] {
            fs::write(tmp.path().join(name), b"").unwrap();
        }
        #[cfg(unix)]
        {
            // 폴더를 가리키는 링크도 폴더이고, 따라 들어가지 않는다.
            std::os::unix::fs::symlink(tmp.path(), tmp.path().join("a/위로")).unwrap();
            assert_eq!(search(tmp.path(), "", false), ["1.txt", "2.txt", "빈 폴더.txt"]);
        }
        assert!(search(tmp.path(), "", true).contains(&"3.txt".to_string()));
    }

    #[test]
    fn tells_when_there_was_more() {
        let tmp = tempfile::tempdir().unwrap();
        for n in 0..5 {
            fs::write(tmp.path().join(format!("{n}.txt")), b"").unwrap();
        }
        let query = Query { id: 1, root: tmp.path(), text: "", include_hidden: false };
        for (most, count, more) in [(4, 4, true), (5, 5, false)] {
            let mut last = None;
            gather(&query, "", most, &|| false, &mut |p| last = Some(p));
            let last = last.unwrap();
            assert_eq!((last.entries.len(), last.full, last.done), (count, more, true));
        }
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
