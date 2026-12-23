//! 열어 둔 폴더가 바뀌면 알린다.

use crate::{paths, platform};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        mpsc::{self, Receiver, RecvTimeoutError, Sender},
        Arc,
    },
    thread,
    time::Duration,
};

/// 한꺼번에 많이 바뀔 때 이 시간 동안 모아서 한 번만 알린다.
const GATHER: Duration = Duration::from_millis(100);
/// 꺼낼 수 있는 디스크의 폴더를 들여다보는 간격
const GLANCE: Duration = if cfg!(test) { Duration::from_millis(150) } else { Duration::from_secs(2) };

type Active = BTreeMap<String, PathBuf>;
/// 들여다보는 폴더와 지난번에 본 모습
type Glanced = BTreeMap<String, (PathBuf, Option<u64>)>;

pub struct DirWatcher(Mutex<State>);

struct State {
    watcher: Option<RecommendedWatcher>,
    /// 창마다 보고 있는 폴더
    wanted: HashMap<String, Vec<PathBuf>>,
    /// 잠시 놓아준 폴더. 그 안을 감시하면 Windows에서 폴더를 옮길 수 없다
    released: Vec<PathBuf>,
    paused: Active,
    active: Arc<Mutex<Active>>,
    /// 감시하면 Windows가 ‘사용 중’으로 보고 USB를 꺼내 주지 않는다. 그런 폴더는 가끔 들여다보기만 한다
    glanced: Arc<Mutex<Glanced>>,
    is_ejectable: fn(&Path) -> bool,
    wake: Sender<()>,
}

/// 살아 있는 동안 그 폴더 안을 감시하지 않는다.
pub struct Released<'a>(&'a DirWatcher, PathBuf);

impl DirWatcher {
    pub fn new(on_change: impl Fn(Vec<PathBuf>) + Send + 'static) -> Self {
        Self::with(platform::is_ejectable, on_change)
    }

    fn with(is_ejectable: fn(&Path) -> bool, on_change: impl Fn(Vec<PathBuf>) + Send + 'static) -> Self {
        let active = Arc::new(Mutex::new(Active::new()));
        let (tx, rx) = mpsc::channel::<PathBuf>();
        thread::spawn(move || {
            while let Ok(first) = rx.recv() {
                let mut dirty = Active::from([(paths::key(&first), first)]);
                let until = std::time::Instant::now() + GATHER;
                loop {
                    match rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())) {
                        Ok(dir) => dirty.insert(paths::key(&dir), dir),
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    };
                }
                on_change(dirty.into_values().collect());
            }
        });
        let glanced = Arc::new(Mutex::new(Glanced::new()));
        let (wake, woken) = mpsc::channel();
        let (looking, changed) = (glanced.clone(), tx.clone());
        thread::spawn(move || keep_glancing(&looking, &woken, &changed));
        let watcher = notify::recommended_watcher(handler(active.clone(), tx)).ok();
        let (wanted, released, paused) = (HashMap::new(), Vec::new(), Active::new());
        Self(Mutex::new(State { watcher, wanted, released, paused, active, glanced, is_ejectable, wake }))
    }

    /// 창 하나가 지금 보고 있는 폴더를 알려 준다. 빈 목록이면 감시를 그만둔다.
    pub fn set(&self, window: &str, dirs: Vec<PathBuf>) {
        let mut state = self.0.lock();
        if dirs.is_empty() {
            state.wanted.remove(window);
        } else {
            state.wanted.insert(window.to_string(), dirs);
        }
        state.sync();
    }

    /// 다시 부를 때까지 그 폴더 안을 감시하지 않는다. 접속하지 않은 주소에 쓴다.
    pub fn pause(&self, dir: &Path) {
        let mut state = self.0.lock();
        state.paused.insert(paths::key(dir), dir.to_path_buf());
        state.sync();
    }

    pub fn resume(&self, dir: &Path) {
        let mut state = self.0.lock();
        if state.paused.remove(&paths::key(dir)).is_some() {
            state.sync();
        }
    }

    /// 이제 등록한 주소가 아니다. 감시를 바로 시작하지는 않고, 다음에 열면 여느 폴더처럼 본다.
    pub fn forget(&self, dir: &Path) {
        self.0.lock().paused.remove(&paths::key(dir));
    }

    pub fn release(&self, dir: &Path) -> Released<'_> {
        let mut state = self.0.lock();
        state.released.push(dir.to_path_buf());
        state.sync();
        Released(self, dir.to_path_buf())
    }
}

impl Drop for Released<'_> {
    fn drop(&mut self) {
        let mut state = self.0 .0.lock();
        if let Some(at) = state.released.iter().position(|dir| *dir == self.1) {
            state.released.remove(at);
        }
        state.sync();
    }
}

impl State {
    fn sync(&mut self) {
        let (glanced, wanted): (Active, Active) = self
            .wanted
            .values()
            .flatten()
            .filter(|dir| !self.released.iter().chain(self.paused.values()).any(|r| paths::is_inside(dir, r)))
            .map(|dir| (paths::key(dir), dir.clone()))
            .partition(|(_, dir)| (self.is_ejectable)(dir));
        {
            let mut before = self.glanced.lock();
            let look = |(key, dir)| {
                let seen = before.get(&key).and_then(|(_, seen): &(PathBuf, _)| *seen);
                (key, (dir, seen))
            };
            let next: Glanced = glanced.into_iter().map(look).collect();
            *before = next;
        }
        // 새로 들어온 폴더의 지금 모습을 바로 봐 둔다.
        let _ = self.wake.send(());
        let Some(watcher) = &mut self.watcher else { return };
        let current = self.active.lock().clone();
        for (_, dir) in current.iter().filter(|(key, _)| !wanted.contains_key(*key)) {
            let _ = watcher.unwatch(dir);
        }
        let mut next = Active::new();
        for (key, dir) in wanted {
            // 사라졌거나 감시할 수 없는 폴더는 빼 두고, 다음에 다시 시도한다.
            if current.contains_key(&key) || watcher.watch(&dir, RecursiveMode::NonRecursive).is_ok() {
                next.insert(key, dir);
            }
        }
        *self.active.lock() = next;
    }
}

fn keep_glancing(glanced: &Mutex<Glanced>, woken: &Receiver<()>, tx: &Sender<PathBuf>) {
    while !matches!(woken.recv_timeout(GLANCE), Err(RecvTimeoutError::Disconnected)) {
        let dirs: Vec<PathBuf> = glanced.lock().values().map(|(dir, _)| dir.clone()).collect();
        for dir in dirs {
            let now = glance(&dir);
            let before = glanced.lock().get_mut(&paths::key(&dir)).and_then(|(_, seen)| seen.replace(now));
            if before.is_some_and(|before| before != now) {
                let _ = tx.send(dir);
            }
        }
    }
}

/// 폴더 안 항목들의 이름, 크기, 날짜가 하나라도 바뀌면 달라지는 값
fn glance(dir: &Path) -> u64 {
    let Ok(items) = fs::read_dir(dir) else { return u64::MAX };
    items.flatten().fold(0, |sum, item| {
        let mut hash = DefaultHasher::new();
        let name = item.file_name();
        name.hash(&mut hash);
        if let Ok(meta) = item.metadata() {
            let flags = platform::flags(&name.to_string_lossy(), &meta);
            (meta.len(), meta.modified().ok(), flags.hidden, flags.system, flags.read_only).hash(&mut hash);
        }
        // 읽히는 순서가 달라도 같은 값이 나오게 더한다.
        sum.wrapping_add(hash.finish())
    })
}

fn handler(active: Arc<Mutex<Active>>, tx: Sender<PathBuf>) -> impl FnMut(notify::Result<notify::Event>) {
    move |event| {
        let Ok(event) = event else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        let active = active.lock();
        for path in &event.paths {
            for dir in [path.parent(), Some(path.as_path())].into_iter().flatten() {
                if let Some(dir) = active.get(&paths::key(dir)) {
                    let _ = tx.send(dir.clone());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::Instant};

    fn wait(rx: &mpsc::Receiver<Vec<PathBuf>>) -> Option<Vec<PathBuf>> {
        rx.recv_timeout(Duration::from_secs(3)).ok()
    }

    #[test]
    fn reports_the_folder_that_changed_once() {
        let tmp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.set("main", vec![tmp.path().to_path_buf()]);
        for n in 0..20 {
            fs::write(tmp.path().join(format!("{n}.txt")), b"x").unwrap();
        }
        assert_eq!(wait(&rx).unwrap(), [tmp.path()]);
        // 읽기만 해서는 다시 알리지 않는다.
        while rx.recv_timeout(Duration::from_millis(400)).is_ok() {}
        let _ = fs::read_dir(tmp.path()).unwrap().count();
        assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
    }

    #[test]
    fn a_folder_two_windows_show_is_watched_until_both_leave() {
        let tmp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.set("a", vec![tmp.path().to_path_buf()]);
        watcher.set("b", vec![tmp.path().to_path_buf()]);
        watcher.set("a", vec![]);
        fs::write(tmp.path().join("1"), b"").unwrap();
        assert!(wait(&rx).is_some());
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        watcher.set("b", vec![]);
        fs::write(tmp.path().join("2"), b"").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
    }

    #[test]
    fn folders_on_an_ejectable_disk_are_only_glanced_at() {
        let tmp = tempfile::tempdir().unwrap();
        let (outer, inner) = (tmp.path().join("밖"), tmp.path().join("밖/안"));
        fs::create_dir_all(&inner).unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::with(|_| true, move |dirs| tx.send(dirs).unwrap());
        watcher.set("main", vec![inner.clone()]);
        assert!(watcher.0.lock().active.lock().is_empty());
        // 바뀐 것이 없으면 알리지 않는다.
        assert!(rx.recv_timeout(GLANCE * 4).is_err());
        fs::write(inner.join("a.txt"), "1").unwrap();
        assert_eq!(wait(&rx).unwrap(), std::slice::from_ref(&inner));
        fs::write(inner.join("a.txt"), "길어진 내용").unwrap();
        assert_eq!(wait(&rx).unwrap(), std::slice::from_ref(&inner));
        // 열어 두고 있지 않으므로 바깥 폴더째 옮기거나 디스크를 뺄 수 있고, 사라진 것도 알아챈다.
        fs::rename(&outer, tmp.path().join("옮김")).unwrap();
        assert_eq!(wait(&rx).unwrap(), [inner]);
        assert!(rx.recv_timeout(GLANCE * 4).is_err());
    }

    #[test]
    fn a_released_folder_is_watched_again_afterwards() {
        let tmp = tempfile::tempdir().unwrap();
        let inner = tmp.path().join("a");
        fs::create_dir(&inner).unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.set("main", vec![inner.clone()]);
        {
            let _released = watcher.release(tmp.path());
            fs::write(inner.join("1"), b"").unwrap();
            assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
        }
        fs::write(inner.join("2"), b"").unwrap();
        let started = Instant::now();
        assert!(wait(&rx).is_some(), "{:?}", started.elapsed());
    }
}
