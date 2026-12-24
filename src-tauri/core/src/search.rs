//! 하위 폴더까지 이름으로 찾거나, 든 파일을 모두 모은다.

use crate::{
    listing::{entry_from, fold},
    model::{Entry, SearchProgress},
    ops::is_partial_name,
    platform,
};
use parking_lot::{Condvar, Mutex};
use std::{
    collections::VecDeque,
    fs,
    path::Path,
    time::{Duration, Instant},
};

const MAX_HITS: usize = 10_000;
/// 모두 모을 때는 더 많이 받는다. 사진 폴더 하나에도 만 장은 넘게 들어 있다
const MAX_FILES: usize = 50_000;
/// 화면에 한 번에 넘기는 수
const AT_ONCE: usize = 5_000;

pub struct Query<'a> {
    pub root: &'a Path,
    /// 이름에 든 글자. 비어 있으면 하위 폴더에 든 파일을 모두 모은다
    pub text: &'a str,
    pub include_hidden: bool,
}

/// 찾은 것을 화면이 가져갈 때까지 담아 두는 곳.
///
/// 받는 쪽은 그때마다 모두 다시 늘어놓는다. 찾는 대로 보내면 느린 컴퓨터에서는 그 일이 밀려 화면이 멈추므로,
/// 화면이 앞의 것을 다 늘어놓은 다음에 더 달라고 하게 한다.
#[derive(Default)]
pub struct Finds {
    held: Mutex<Held>,
    came: Condvar,
}

#[derive(Default)]
struct Held {
    entries: Vec<Entry>,
    /// 지금까지 넘긴 수
    taken: usize,
    scanned: u64,
    full: bool,
    over: bool,
}

impl Held {
    /// 한 번에 넘길 수. 많이 넘겼을수록 늘어놓는 데 오래 걸리므로, 뜸하게 많이씩 넘긴다.
    fn portion(&self) -> usize {
        self.taken.max(AT_ONCE)
    }
}

impl Finds {
    /// 새로 찾은 것이 넉넉히 모이거나 다 찾을 때까지 기다렸다가 넘긴다. 오래 걸리면 있는 만큼만 넘긴다.
    pub fn take(&self) -> SearchProgress {
        let mut held = self.held.lock();
        let portion = held.portion();
        let until = Instant::now() + Duration::from_millis(100 + held.taken as u64 / 40);
        while !held.over && held.entries.len() < portion && !self.came.wait_until(&mut held, until).timed_out() {}
        let count = portion.min(held.entries.len());
        let rest = held.entries.split_off(count);
        let entries = std::mem::replace(&mut held.entries, rest);
        held.taken += count;
        SearchProgress { entries, scanned: held.scanned, done: held.over && held.entries.is_empty(), full: held.full }
    }
}

/// 뜻밖의 문제로 그만두더라도, 기다리는 쪽이 끝난 것을 알게 한다.
struct Over<'a>(&'a Finds);

impl Drop for Over<'_> {
    fn drop(&mut self) {
        self.0.held.lock().over = true;
        self.0.came.notify_all();
    }
}

/// 가까운 폴더부터 찾아 `finds`에 담는다.
pub fn run(query: &Query, cancelled: &dyn Fn() -> bool, finds: &Finds) {
    let wanted = fold(query.text.trim());
    gather(query, &wanted, if wanted.is_empty() { MAX_FILES } else { MAX_HITS }, cancelled, finds);
}

fn gather(query: &Query, wanted: &str, most: usize, cancelled: &dyn Fn() -> bool, finds: &Finds) {
    let _over = Over(finds);
    let mut pending = VecDeque::from([query.root.to_path_buf()]);
    while let Some(dir) = pending.pop_front() {
        // 열 권한이 없는 폴더는 건너뛴다.
        let Ok(items) = fs::read_dir(&dir) else { continue };
        for item in items.flatten() {
            if cancelled() {
                return;
            }
            let Ok(meta) = item.metadata() else { continue };
            let name = item.file_name().to_string_lossy().into_owned();
            finds.held.lock().scanned += 1;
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
            let mut held = finds.held.lock();
            if held.taken + held.entries.len() == most {
                held.full = true;
                return;
            }
            held.entries.push(entry);
            if held.entries.len() >= held.portion() {
                finds.came.notify_one();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use unicode_normalization::UnicodeNormalization;

    fn search(root: &Path, text: &str, include_hidden: bool) -> Vec<String> {
        let finds = Finds::default();
        run(&Query { root, text, include_hidden }, &|| false, &finds);
        let all = finds.take();
        assert!(all.done);
        let mut names: Vec<_> = all.entries.into_iter().map(|e| e.name).collect();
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
        let query = Query { root: tmp.path(), text: "", include_hidden: false };
        for (most, count, more) in [(4, 4, true), (5, 5, false)] {
            let finds = Finds::default();
            gather(&query, "", most, &|| false, &finds);
            let all = finds.take();
            assert_eq!((all.entries.len(), all.full, all.done), (count, more, true));
        }
    }

    #[test]
    fn hands_over_a_lot_in_growing_portions() {
        let tmp = tempfile::tempdir().unwrap();
        for n in 0..AT_ONCE * 3 + 7 {
            fs::write(tmp.path().join(format!("{n}")), b"").unwrap();
        }
        let finds = Finds::default();
        let (mut portions, mut names) = (Vec::new(), std::collections::HashSet::new());
        thread::scope(|scope| {
            scope.spawn(|| run(&Query { root: tmp.path(), text: "", include_hidden: false }, &|| false, &finds));
            loop {
                let part = finds.take();
                portions.push(part.entries.len());
                names.extend(part.entries.into_iter().map(|e| e.name));
                if part.done {
                    assert_eq!(part.scanned, (AT_ONCE * 3 + 7) as u64);
                    break;
                }
            }
        });
        assert_eq!(names.len(), AT_ONCE * 3 + 7);
        // 이미 받은 것보다 많이 오지 않고, 처음부터 잘게 나누어 오지도 않는다.
        let mut before = AT_ONCE;
        for portion in &portions {
            assert!(*portion <= before.max(AT_ONCE), "{portions:?}");
            before += portion;
        }
        assert!(portions.len() <= 8, "{portions:?}");
    }

    #[test]
    fn a_slow_search_hands_over_what_there_is() {
        let finds = Finds::default();
        let started = Instant::now();
        let part = finds.take();
        assert!(!part.done && part.entries.is_empty());
        assert!(started.elapsed() >= Duration::from_millis(100));
        // 찾던 스레드가 멈추어도 끝없이 기다리지 않는다.
        thread::scope(|scope| {
            let broken = scope.spawn(|| {
                let _over = Over(&finds);
                panic!("찾다가 멈춤");
            });
            assert!(broken.join().is_err());
        });
        assert!(finds.take().done);
    }

    #[test]
    fn stops_when_cancelled() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("a"), b"").unwrap();
        let finds = Finds::default();
        run(&Query { root: tmp.path(), text: "a", include_hidden: false }, &|| true, &finds);
        let all = finds.take();
        assert!(all.done && all.entries.is_empty());
    }
}
