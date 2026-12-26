//! 열어 둔 폴더가 바뀌면 알린다.

use crate::{error::guarded, paths, platform};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::{Condvar, Mutex};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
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
/// 알린 지 `GOING_ON`도 안 되어 또 바뀌면 두 배씩 늘려 이만큼까지 모은다.
/// 파일 수천 개를 옮기는 동안 큰 폴더를 쉬지 않고 다시 읽으면 화면이 끊긴다.
const GATHER_MOST: Duration = Duration::from_secs(1);
const GOING_ON: Duration = Duration::from_millis(500);
/// 바뀐 것을 놓칠 만큼 쏟아질 때 기다리는 시간. 모두 다시 읽어야 하므로 잦아든 다음에 한다
const FLOODED: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(2) };
/// 감시를 풀어 달라고 하고 기다리는 시간. 여느 디스크는 바로 끝나고, 대답이 없는 컴퓨터에서만 다 기다린다
const PATIENCE: Duration = Duration::from_secs(3);
/// 꺼낼 수 있는 디스크의 폴더를 들여다보는 간격
const GLANCE: Duration = if cfg!(test) { Duration::from_millis(150) } else { Duration::from_secs(2) };

type Active = BTreeMap<String, PathBuf>;
/// 들여다보는 폴더와 지난번에 본 모습
type Glanced = BTreeMap<String, (PathBuf, Option<u64>)>;
/// 운영체제에 감시를 부탁한 폴더와, 그 안쪽까지 모두 볼지
type Handles = BTreeMap<String, (PathBuf, RecursiveMode)>;

enum Change {
    Dir(PathBuf),
    /// 무엇이 바뀌었는지 놓쳤다. 보고 있던 것을 모두 적는다
    Any(Active),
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

/// 창들이 보고 싶어 하는 것과, 지금은 보면 안 되는 것
#[derive(Default)]
struct Plan {
    /// 창마다 보고 있는 폴더
    wanted: HashMap<String, Wanted>,
    /// 잠시 놓아준 폴더. 그 안을 감시하면 Windows에서 폴더를 옮길 수 없다
    released: Vec<PathBuf>,
    paused: Active,
}

/// 디스크나 컴퓨터 하나에서 지켜볼 것. `trees`는 안쪽까지 볼 폴더이고, 그 가운데 `whole`은 안쪽이 바뀌어도 그 폴더가 바뀌었다고 알릴 것이다.
struct Target {
    dirs: Active,
    trees: Active,
    whole: Active,
}

/// 디스크나 컴퓨터 하나를 맡은 스레드에 시킨 일. 몇 번 시켰고 그 가운데 몇 번째까지 했는지를 센다.
#[derive(Default)]
struct Lane {
    turns: Mutex<Turns>,
    turned: Condvar,
    handles: Mutex<Handles>,
}

#[derive(Default)]
struct Turns {
    asked: u64,
    done: u64,
    /// 놓아주었다가 다시 보는 폴더. 그동안 바뀐 것은 알 수 없으므로 바뀐 것으로 친다
    missed: Vec<PathBuf>,
    over: bool,
}

/// 디스크와 컴퓨터마다 스레드를 따로 두고 지켜본다.
///
/// 꺼진 컴퓨터의 폴더를 보고 있으면 Windows가 몇십 초씩 대답하지 않는다. 그동안에도 다른 곳은 그대로 지켜보고,
/// 부른 쪽은 기다리지 않는다. 폴더를 넘길 때마다 부르는 것이라, 기다리게 하면 앱 전체가 멈춘다.
pub struct DirWatcher {
    plan: Arc<Mutex<Plan>>,
    lanes: Mutex<HashMap<String, Arc<Lane>>>,
    tx: Sender<Change>,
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
        let (tx, rx) = mpsc::channel::<Change>();
        thread::spawn(move || {
            let (mut gather, mut told_at) = (GATHER, None::<Instant>);
            while let Ok(first) = rx.recv() {
                let goes_on = told_at.is_some_and(|at| at.elapsed() < GOING_ON);
                gather = if goes_on { (gather * 2).min(GATHER_MOST) } else { GATHER };
                let started = Instant::now();
                let (mut dirty, mut until, mut next) = (Active::new(), started + gather, Some(first));
                while let Some(change) = next {
                    match change {
                        Change::Dir(dir) => drop(dirty.insert(paths::key(&dir), dir)),
                        Change::Any(dirs) => {
                            dirty.extend(dirs);
                            until = started + FLOODED;
                        }
                    }
                    next = match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
                        Ok(change) => Some(change),
                        Err(RecvTimeoutError::Timeout) => None,
                        Err(RecvTimeoutError::Disconnected) => return,
                    };
                }
                // 한 번 알리지 못했다고 그만두면, 그 뒤로는 바뀐 것이 화면에 나오지 않는다.
                let _ = guarded(|| on_change(dirty.into_values().collect()));
                told_at = Some(Instant::now());
            }
        });
        let glanced = Arc::new(Mutex::new(Glanced::new()));
        let (wake, woken) = mpsc::channel();
        let (looking, changed) = (glanced.clone(), tx.clone());
        thread::spawn(move || keep_glancing(&looking, &woken, &changed));
        Self { plan: Arc::default(), lanes: Mutex::default(), tx, glanced, is_ejectable, wake }
    }

    /// 창 하나가 지금 보고 있는 폴더를 알려 준다. 비어 있으면 감시를 그만둔다.
    pub fn set(&self, window: &str, wanted: Wanted) {
        let mut plan = self.plan.lock();
        let mut roots: BTreeSet<String> = wanted.dirs.iter().map(|dir| root_of(dir)).collect();
        let before = if wanted.dirs.is_empty() {
            plan.wanted.remove(window)
        } else {
            plan.wanted.insert(window.to_string(), wanted)
        };
        drop(plan);
        roots.extend(before.iter().flat_map(|before| &before.dirs).map(|dir| root_of(dir)));
        roots.iter().for_each(|root| self.lane(root).ask());
    }

    /// 다시 부를 때까지 그 폴더 안을 감시하지 않는다. 접속하지 않은 주소에 쓴다.
    pub fn pause(&self, dir: &Path) {
        self.plan.lock().paused.insert(paths::key(dir), dir.to_path_buf());
        self.let_go(dir);
    }

    pub fn resume(&self, dir: &Path) {
        let mut plan = self.plan.lock();
        if plan.paused.remove(&paths::key(dir)).is_some() && plan.is_seen(dir) {
            drop(plan);
            self.lane(&root_of(dir)).ask();
        }
    }

    /// 이제 등록한 주소가 아니다. 감시를 바로 시작하지는 않고, 다음에 열면 여느 폴더처럼 본다.
    pub fn forget(&self, dir: &Path) {
        self.plan.lock().paused.remove(&paths::key(dir));
    }

    pub fn release(&self, dir: &Path) -> Released<'_> {
        self.plan.lock().released.push(dir.to_path_buf());
        self.let_go(dir);
        Released(self, dir.to_path_buf())
    }

    /// 그 안을 감시하던 것이 모두 풀릴 때까지 기다린다. 대답이 없는 곳이면 조금만 기다린다.
    fn let_go(&self, dir: &Path) {
        let Some(lane) = self.lanes.lock().get(&root_of(dir)).cloned() else { return };
        if self.plan.lock().is_seen(dir) {
            lane.ask();
        }
        lane.wait();
    }

    fn lane(&self, root: &str) -> Arc<Lane> {
        let mut lanes = self.lanes.lock();
        if let Some(lane) = lanes.get(root) {
            return lane.clone();
        }
        let lane = Arc::new(Lane::default());
        lanes.insert(root.to_string(), lane.clone());
        let told = Arc::new(Mutex::new(Told::default()));
        let keeper = Keeper {
            root: root.to_string(),
            lane: lane.clone(),
            plan: self.plan.clone(),
            tx: self.tx.clone(),
            told,
            glanced: self.glanced.clone(),
            is_ejectable: self.is_ejectable,
            wake: self.wake.clone(),
        };
        thread::spawn(move || keeper.keep());
        lane
    }
}

impl Drop for DirWatcher {
    fn drop(&mut self) {
        for lane in self.lanes.lock().values() {
            lane.turns.lock().over = true;
            lane.turned.notify_all();
        }
    }
}

impl Drop for Released<'_> {
    fn drop(&mut self) {
        let mut plan = self.0.plan.lock();
        if let Some(at) = plan.released.iter().position(|dir| *dir == self.1) {
            plan.released.remove(at);
        }
        if plan.is_seen(&self.1) {
            drop(plan);
            let lane = self.0.lane(&root_of(&self.1));
            lane.turns.lock().missed.push(self.1.clone());
            lane.ask();
        }
    }
}

impl Plan {
    /// 그 안을 보고 있는 창이 있는지
    fn is_seen(&self, dir: &Path) -> bool {
        self.wanted.values().flat_map(|now| &now.dirs).any(|seen| paths::is_inside(seen, dir))
    }

    fn of(&self, root: &str) -> Target {
        let pick = |list: fn(&Wanted) -> &Vec<PathBuf>| -> Active {
            let barred =
                |dir: &Path| self.released.iter().chain(self.paused.values()).any(|r| paths::is_inside(dir, r));
            let all = self.wanted.values().flat_map(list);
            let open = all.filter(|dir| root_of(dir) == root && !barred(dir));
            open.map(|dir| (paths::key(dir), dir.clone())).collect()
        };
        let whole = pick(|now| &now.whole);
        let mut trees = pick(|now| &now.trees);
        trees.extend(whole.clone());
        Target { dirs: pick(|now| &now.dirs), trees, whole }
    }
}

impl Lane {
    fn ask(&self) {
        self.turns.lock().asked += 1;
        self.turned.notify_all();
    }

    /// 지금까지 시킨 것을 다 할 때까지 기다린다.
    fn wait(&self) {
        let until = Instant::now() + PATIENCE;
        let mut turns = self.turns.lock();
        let asked = turns.asked;
        while turns.done < asked && !self.turned.wait_until(&mut turns, until).timed_out() {}
    }

    /// 새로 시킨 것이 있을 때까지 기다린다. 끝났으면 `None`
    fn next(&self) -> Option<(u64, Vec<PathBuf>)> {
        let mut turns = self.turns.lock();
        while turns.done == turns.asked && !turns.over {
            self.turned.wait(&mut turns);
        }
        (!turns.over).then(|| (turns.asked, std::mem::take(&mut turns.missed)))
    }

    fn done(&self, turn: u64) {
        self.turns.lock().done = turn;
        self.turned.notify_all();
    }
}

/// 디스크나 컴퓨터 하나를 맡은 스레드
struct Keeper {
    root: String,
    lane: Arc<Lane>,
    plan: Arc<Mutex<Plan>>,
    tx: Sender<Change>,
    told: Arc<Mutex<Told>>,
    /// 감시하면 Windows가 ‘사용 중’으로 보고 USB를 꺼내 주지 않는다. 그런 폴더는 가끔 들여다보기만 한다
    glanced: Arc<Mutex<Glanced>>,
    is_ejectable: fn(&Path) -> bool,
    wake: Sender<()>,
}

impl Keeper {
    fn keep(self) {
        let mut watcher = notify::recommended_watcher(handler(self.told.clone(), self.tx.clone())).ok();
        while let Some((turn, missed)) = self.lane.next() {
            let target = self.plan.lock().of(&self.root);
            self.sync(watcher.as_mut(), target);
            let told = self.told.lock();
            for dir in told.dirs.values().filter(|dir| missed.iter().any(|missed| paths::is_inside(dir, missed))) {
                let _ = self.tx.send(Change::Dir(dir.clone()));
            }
            drop(told);
            self.lane.done(turn);
        }
    }

    fn sync(&self, watcher: Option<&mut RecommendedWatcher>, Target { dirs, mut trees, mut whole }: Target) {
        let (glanced, wanted): (Active, Active) = dirs.into_iter().partition(|(_, dir)| (self.is_ejectable)(dir));
        trees.retain(|key, _| wanted.contains_key(key));
        {
            let mut all = self.glanced.lock();
            let look = |(key, dir)| {
                let seen = all.get(&key).and_then(|(_, seen): &(PathBuf, _)| *seen);
                (key, (dir, seen))
            };
            let next: Glanced = glanced.into_iter().map(look).collect();
            all.retain(|_, (dir, _)| root_of(dir) != self.root);
            all.extend(next);
        }
        // 새로 들어온 폴더의 지금 모습을 바로 봐 둔다.
        let _ = self.wake.send(());
        let Some(watcher) = watcher else { return };
        let mut handles = self.lane.handles.lock();
        loop {
            let next = handles_for(&wanted, &trees);
            handles.retain(|key, (dir, mode)| {
                let kept = next.get(key).is_some_and(|(_, wanted)| wanted == mode);
                if !kept {
                    let _ = watcher.unwatch(dir);
                }
                kept
            });
            for (key, (dir, mode)) in next {
                // 사라졌거나 감시할 수 없는 폴더는 빼 두고, 다음에 다시 시도한다.
                if !handles.contains_key(&key) && watcher.watch(&dir, mode).is_ok() {
                    handles.insert(key, (dir, mode));
                }
            }
            // 안쪽까지 한꺼번에 볼 수 없는 곳이면 펼친 폴더를 하나씩 본다.
            let before = trees.len();
            trees.retain(|key, dir| handles.contains_key(key) || covered(&handles, dir));
            if trees.len() == before {
                break;
            }
        }
        let mut dirs = wanted;
        dirs.retain(|key, dir| handles.contains_key(key) || covered(&handles, dir));
        whole.retain(|key, _| dirs.contains_key(key));
        *self.told.lock() = Told { dirs, whole };
    }
}

/// 어느 디스크나 컴퓨터에 있는지. `c:`, `\\서버`
fn root_of(dir: &Path) -> String {
    let key = paths::key(dir);
    match key.strip_prefix(r"\\") {
        Some(rest) => format!(r"\\{}", rest.split('\\').next().unwrap_or_default()),
        None => key.split(['\\', '/']).next().unwrap_or_default().to_string(),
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
            let _ = tx.send(Change::Any(told.lock().dirs.clone()));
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

    impl DirWatcher {
        /// 폴더를 알려 주고, 정말로 지켜보기 시작할 때까지 기다린다.
        fn see(&self, window: &str, wanted: Wanted) {
            self.set(window, wanted);
            self.lanes.lock().values().for_each(|lane| lane.wait());
        }
    }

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
        watcher.see("main", only(&[tmp.path()]));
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
    fn a_folder_that_keeps_changing_is_reported_less_and_less_often() {
        let tmp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.see("main", only(&[tmp.path()]));
        let started = Instant::now();
        let mut n = 0;
        while started.elapsed() < Duration::from_millis(2500) {
            fs::write(tmp.path().join(format!("{n}.txt")), b"x").unwrap();
            n += 1;
            thread::sleep(Duration::from_millis(10));
        }
        let told = rx.try_iter().count();
        assert!((2..=6).contains(&told), "{told}번");
        // 마지막에 바뀐 것까지 알리고, 잠잠해진 다음에는 다시 바로 알린다.
        assert!(wait(&rx).is_some());
        while rx.recv_timeout(GOING_ON * 2).is_ok() {}
        let started = Instant::now();
        fs::write(tmp.path().join("끝.txt"), b"x").unwrap();
        assert!(wait(&rx).is_some());
        assert!(started.elapsed() < GATHER * 4, "{:?}", started.elapsed());
    }

    #[test]
    fn a_folder_two_windows_show_is_watched_until_both_leave() {
        let tmp = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::new(move |dirs| tx.send(dirs).unwrap());
        watcher.see("a", only(&[tmp.path()]));
        watcher.see("b", only(&[tmp.path()]));
        watcher.see("a", Wanted::default());
        fs::write(tmp.path().join("1"), b"").unwrap();
        assert!(wait(&rx).is_some());
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        watcher.see("b", Wanted::default());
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
        watcher.see("main", only(&[&inner]));
        assert!(watcher.lanes.lock()[&root_of(&inner)].handles.lock().is_empty());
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
        watcher.see("main", only(&[&inner]));
        {
            let _released = watcher.release(tmp.path());
            fs::write(inner.join("1"), b"").unwrap();
            assert!(rx.recv_timeout(Duration::from_millis(400)).is_err());
        }
        // 놓아준 동안 놓친 것이 있으므로, 다시 보기 시작하면 한 번 알린다.
        assert_eq!(wait(&rx).unwrap(), std::slice::from_ref(&inner));
        fs::write(inner.join("2"), b"").unwrap();
        assert_eq!(wait(&rx).unwrap(), [inner]);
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
        let handles = || watcher.lanes.lock()[&root_of(&root)].handles.lock().values().cloned().collect::<Vec<_>>();
        // 사이드바에서 펼친 것처럼 따로 보던 폴더도 트리 안에 들면 함께 본다.
        watcher.see("main", only(&[&root, &dir("가")]));
        assert_eq!(handles().len(), 2);
        watcher.see("main", Wanted { trees: vec![root.clone()], ..only(&[&root, &dir("가"), &dir("가/나")]) });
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
        watcher.see("main", Wanted { whole: vec![root.clone()], ..only(&[&root]) });
        assert_eq!(handles(), [(root.clone(), RecursiveMode::Recursive)]);
        while rx.recv_timeout(Duration::from_millis(300)).is_ok() {}
        fs::write(dir("가/나/다/4.txt"), b"").unwrap();
        assert_eq!(wait(&rx).unwrap(), std::slice::from_ref(&root));
        // 모두 접으면 다시 그 폴더만 본다.
        watcher.see("main", only(&[&root]));
        assert_eq!(handles(), [(root, RecursiveMode::NonRecursive)]);
    }

    #[test]
    fn everything_is_read_again_when_changes_were_missed() {
        let dir = PathBuf::from("보던 폴더");
        let dirs = Active::from([(paths::key(&dir), dir)]);
        let told = Arc::new(Mutex::new(Told { dirs: dirs.clone(), whole: Active::new() }));
        let (changed, changes) = mpsc::channel();
        let mut handle = handler(told, changed);
        handle(Ok(notify::Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan)));
        assert!(matches!(changes.try_recv(), Ok(Change::Any(all)) if all == dirs));
    }

    #[test]
    fn a_computer_that_does_not_answer_holds_up_nothing_else() {
        static OFF: Mutex<()> = Mutex::new(());
        // 꺼진 컴퓨터는 접속이 끊길 때까지 대답하지 않는다.
        fn asks(dir: &Path) -> bool {
            drop(root_of(dir).contains("꺼진").then(|| OFF.lock()));
            false
        }
        let tmp = tempfile::tempdir().unwrap();
        let inner = tmp.path().join("안");
        fs::create_dir(&inner).unwrap();
        let (tx, rx) = mpsc::channel();
        let watcher = DirWatcher::with(asks, move |dirs| tx.send(dirs).unwrap());
        let silent = OFF.lock();
        let started = Instant::now();
        let far = Path::new(r"\\꺼진-컴퓨터\사진");
        for _ in 0..50 {
            watcher.set("멈춘 창", only(&[far]));
            watcher.set("쓰는 창", only(&[tmp.path(), &inner]));
        }
        drop(watcher.release(&inner));
        assert!(started.elapsed() < PATIENCE / 2, "{:?}", started.elapsed());
        watcher.lanes.lock()[&root_of(&inner)].wait();
        fs::write(inner.join("1.txt"), b"").unwrap();
        assert!(wait(&rx).unwrap().contains(&inner));
        drop(silent);
        watcher.lanes.lock()[&root_of(far)].wait();
    }

    #[test]
    fn every_disk_and_computer_is_watched_on_its_own() {
        let roots = [r"\\NAS\사진\여름", r"\\nas\문서", r"\\다른-컴퓨터"].map(|dir| root_of(Path::new(dir)));
        assert_eq!(roots[0], roots[1].replace("nas", &roots[0][2..]));
        assert_ne!(roots[1], roots[2]);
        if cfg!(windows) {
            assert_eq!([r"C:\Users\a", r"D:\"].map(|dir| root_of(Path::new(dir))), ["c:", "d:"]);
            assert_eq!(roots[0], roots[1]);
        }
    }
}
