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
    time::{Duration, Instant},
};

/// 한꺼번에 많이 바뀔 때 이 시간 동안 모아서 한 번만 알린다.
const GATHER: Duration = Duration::from_millis(100);
/// 바뀐 것을 놓칠 만큼 쏟아질 때 기다리는 시간. 모두 다시 읽어야 하므로 잦아든 다음에 한다
const FLOODED: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(2) };
/// 꺼낼 수 있는 디스크의 폴더를 들여다보는 간격
const GLANCE: Duration = if cfg!(test) { Duration::from_millis(150) } else { Duration::from_secs(2) };

type Active = BTreeMap<String, PathBuf>;
/// 들여다보는 폴더와 지난번에 본 모습
type Glanced = BTreeMap<String, (PathBuf, Option<u64>)>;
/// 운영체제에 감시를 부탁한 폴더와, 그 안쪽까지 모두 볼지
type Handles = BTreeMap<String, (PathBuf, RecursiveMode)>;

enum Change {
    Dir(PathBuf),
    /// 무엇이 바뀌었는지 놓쳤다
    Any,
}

/// 창 하나가 보고 있는 폴더
#[derive(Default)]
pub struct Wanted {
    pub dirs: Vec<PathBuf>,
    /// `dirs` 가운데 안의 폴더를 펼쳐 보고 있는 것
    pub trees: Vec<PathBuf>,
    /// `dirs` 가운데 하위 폴더의 파일까지 한꺼번에 보고 있는 것. 안쪽 어디가 바뀌어도 이 폴더가 바뀌었다고 알린다
    pub whole: Vec<PathBuf>,
}

/// 바뀌면 알릴 폴더
#[derive(Default)]
struct Told {
    dirs: Active,
    whole: Active,
}

pub struct DirWatcher(Mutex<State>);

struct State {
    watcher: Option<RecommendedWatcher>,
    handles: Handles,
    /// 창마다 보고 있는 폴더
    wanted: HashMap<String, Wanted>,
    /// 잠시 놓아준 폴더. 그 안을 감시하면 Windows에서 폴더를 옮길 수 없다
    released: Vec<PathBuf>,
    paused: Active,
    told: Arc<Mutex<Told>>,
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
        let told = Arc::new(Mutex::new(Told::default()));
        let (tx, rx) = mpsc::channel::<Change>();
        let all = told.clone();
        thread::spawn(move || {
            while let Ok(first) = rx.recv() {
                let started = Instant::now();
                let (mut dirty, mut until, mut next) = (Active::new(), started + GATHER, Some(first));
                while let Some(change) = next {
                    match change {
                        Change::Dir(dir) => drop(dirty.insert(paths::key(&dir), dir)),
                        Change::Any => {
                            dirty.extend(all.lock().dirs.clone());
                            until = started + FLOODED;
                        }
                    }
                    next = match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
                        Ok(change) => Some(change),
                        Err(RecvTimeoutError::Timeout) => None,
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
        let watcher = notify::recommended_watcher(handler(told.clone(), tx)).ok();
        let (handles, wanted, released, paused) = (Handles::new(), HashMap::new(), Vec::new(), Active::new());
        Self(Mutex::new(State { watcher, handles, wanted, released, paused, told, glanced, is_ejectable, wake }))
    }

    /// 창 하나가 지금 보고 있는 폴더를 알려 준다. 비어 있으면 감시를 그만둔다.
    pub fn set(&self, window: &str, wanted: Wanted) {
        let mut state = self.0.lock();
        if wanted.dirs.is_empty() {
            state.wanted.remove(window);
        } else {
            state.wanted.insert(window.to_string(), wanted);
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
        let open = |dir: &&PathBuf| !self.released.iter().chain(self.paused.values()).any(|r| paths::is_inside(dir, r));
        let keyed = |dir: &PathBuf| (paths::key(dir), dir.clone());
        let (glanced, wanted): (Active, Active) = self
            .wanted
            .values()
            .flat_map(|now| &now.dirs)
            .filter(open)
            .map(keyed)
            .partition(|(_, dir)| (self.is_ejectable)(dir));
        let mut trees: Active =
            self.wanted.values().flat_map(|now| now.trees.iter().chain(&now.whole)).map(keyed).collect();
        trees.retain(|key, _| wanted.contains_key(key));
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
        loop {
            let next = handles_for(&wanted, &trees);
            self.handles.retain(|key, (dir, mode)| {
                let kept = next.get(key).is_some_and(|(_, wanted)| wanted == mode);
                if !kept {
                    let _ = watcher.unwatch(dir);
                }
                kept
            });
            for (key, (dir, mode)) in next {
                // 사라졌거나 감시할 수 없는 폴더는 빼 두고, 다음에 다시 시도한다.
                if !self.handles.contains_key(&key) && watcher.watch(&dir, mode).is_ok() {
                    self.handles.insert(key, (dir, mode));
                }
            }
            // 안쪽까지 한꺼번에 볼 수 없는 곳이면 펼친 폴더를 하나씩 본다.
            let before = trees.len();
            trees.retain(|key, dir| self.handles.contains_key(key) || covered(&self.handles, dir));
            if trees.len() == before {
                break;
            }
        }
        let mut dirs = wanted;
        dirs.retain(|key, dir| self.handles.contains_key(key) || covered(&self.handles, dir));
        let mut whole: Active = self.wanted.values().flat_map(|now| &now.whole).map(keyed).collect();
        whole.retain(|key, _| dirs.contains_key(key));
        *self.told.lock() = Told { dirs, whole };
    }
}

/// 안쪽까지 보는 폴더 안에 있는지
fn covered(handles: &Handles, dir: &Path) -> bool {
    handles.values().any(|(root, mode)| *mode == RecursiveMode::Recursive && root != dir && paths::is_inside(dir, root))
}

/// 펼쳐 본 폴더는 맨 위의 것 하나로 안쪽까지 본다.
/// 폴더마다 따로 감시하면, 그동안 다른 프로그램이 그 위에 있는 폴더의 이름을 바꾸거나 옮길 수 없다.
fn handles_for(wanted: &Active, trees: &Active) -> Handles {
    let inner = |dir: &Path| trees.values().any(|root| root != dir && paths::is_inside(dir, root));
    let mode = |key| if trees.contains_key(key) { RecursiveMode::Recursive } else { RecursiveMode::NonRecursive };
    wanted.iter().filter(|(_, dir)| !inner(dir)).map(|(key, dir)| (key.clone(), (dir.clone(), mode(key)))).collect()
}

fn keep_glancing(glanced: &Mutex<Glanced>, woken: &Receiver<()>, tx: &Sender<Change>) {
    while !matches!(woken.recv_timeout(GLANCE), Err(RecvTimeoutError::Disconnected)) {
        let dirs: Vec<PathBuf> = glanced.lock().values().map(|(dir, _)| dir.clone()).collect();
        for dir in dirs {
            let now = glance(&dir);
            let before = glanced.lock().get_mut(&paths::key(&dir)).and_then(|(_, seen)| seen.replace(now));
            if before.is_some_and(|before| before != now) {
                let _ = tx.send(Change::Dir(dir));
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

fn handler(told: Arc<Mutex<Told>>, tx: Sender<Change>) -> impl FnMut(notify::Result<notify::Event>) {
    move |event| {
        let Ok(event) = event else { return };
        if event.need_rescan() {
            let _ = tx.send(Change::Any);
            return;
        }
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        let told = told.lock();
        for path in &event.paths {
            let near = [path.parent(), Some(path.as_path())]
                .into_iter()
                .flatten()
                .filter_map(|dir| told.dirs.get(&paths::key(dir)));
            for dir in near.chain(told.whole.values().filter(|root| paths::is_inside(path, root))) {
                let _ = tx.send(Change::Dir(dir.clone()));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn only(dirs: &[&Path]) -> Wanted {
        Wanted { dirs: dirs.iter().map(|dir| dir.to_path_buf()).collect(), ..Wanted::default() }
    }

    fn wait(rx: &mpsc::Receiver<Vec<PathBuf>>) -> Option<Vec<PathBuf>> {
        rx.recv_timeout(Duration::from_secs(3)).ok()
    }

    #[test]
    fn reports_the_folder_that_changed_once() {
        let tmp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.set("main", only(&[tmp.path()]));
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
        watcher.set("a", only(&[tmp.path()]));
        watcher.set("b", only(&[tmp.path()]));
        watcher.set("a", Wanted::default());
        fs::write(tmp.path().join("1"), b"").unwrap();
        assert!(wait(&rx).is_some());
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        watcher.set("b", Wanted::default());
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
        watcher.set("main", only(&[&inner]));
        assert!(watcher.0.lock().told.lock().dirs.is_empty());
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
        watcher.set("main", only(&[&inner]));
        {
            let _released = watcher.release(tmp.path());
            fs::write(inner.join("1"), b"").unwrap();
            assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
        }
        fs::write(inner.join("2"), b"").unwrap();
        let started = Instant::now();
        assert!(wait(&rx).is_some(), "{:?}", started.elapsed());
    }

    #[test]
    fn an_unfolded_tree_is_watched_from_its_root_only() {
        // Wine은 지켜보기 전부터 있던 하위 폴더 안에서 바뀐 것을 알려 주지 않는다.
        if crate::platform::on_wine() {
            return;
        }
        let tmp = tempfile::tempdir().unwrap();
        let dir = |name: &str| tmp.path().join(name);
        fs::create_dir_all(dir("가/나/다")).unwrap();
        fs::create_dir_all(dir("접힘")).unwrap();
        let root = tmp.path().to_path_buf();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        let handles = || watcher.0.lock().handles.values().cloned().collect::<Vec<_>>();
        // 사이드바에서 펼친 것처럼 따로 보던 폴더도 트리 안에 들면 함께 본다.
        watcher.set("main", only(&[&root, &dir("가")]));
        assert_eq!(handles().len(), 2);
        watcher.set("main", Wanted { trees: vec![root.clone()], ..only(&[&root, &dir("가"), &dir("가/나")]) });
        assert_eq!(handles(), [(root.clone(), RecursiveMode::Recursive)]);

        fs::write(dir("가/나/1.txt"), b"").unwrap();
        assert!(wait(&rx).unwrap().contains(&dir("가/나")));
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        // 펼치지 않은 폴더 안에서 바뀐 것은 알리지 않는다.
        fs::write(dir("가/나/다/2.txt"), b"").unwrap();
        fs::write(dir("접힘/3.txt"), b"").unwrap();
        while let Ok(dirs) = rx.recv_timeout(Duration::from_millis(400)) {
            assert!(!dirs.contains(&dir("가/나/다")) && !dirs.contains(&dir("접힘")), "{dirs:?}");
        }
        // 하위 폴더까지 한꺼번에 보면 안쪽 어디가 바뀌어도 그 폴더가 바뀌었다고 알린다.
        watcher.set("main", Wanted { whole: vec![root.clone()], ..only(&[&root]) });
        assert_eq!(handles(), [(root.clone(), RecursiveMode::Recursive)]);
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        fs::write(dir("가/나/다/4.txt"), b"").unwrap();
        assert_eq!(wait(&rx).unwrap(), std::slice::from_ref(&root));
        // 모두 접으면 다시 그 폴더만 본다.
        watcher.set("main", only(&[&root]));
        assert_eq!(handles(), [(root, RecursiveMode::NonRecursive)]);
    }

    #[test]
    fn everything_is_read_again_when_changes_were_missed() {
        let tmp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.set("main", only(&[tmp.path()]));
        let (told, (changed, changes)) = (watcher.0.lock().told.clone(), mpsc::channel());
        let mut handle = handler(told, changed);
        handle(Ok(notify::Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan)));
        assert!(matches!(changes.try_recv(), Ok(Change::Any)));
        assert!(rx.try_recv().is_err());
    }
}
