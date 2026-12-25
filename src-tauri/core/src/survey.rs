//! 폴더마다 안에 든 것의 크기를 모두 더하고 큰 파일을 가려낸다.
//!
//! 한 번 센 뒤에는 안쪽 어느 폴더로 들어가도 다시 읽지 않는다. 바뀐 폴더만 다시 읽어, 달라진 만큼을 위 폴더들에 더하고 뺀다.

use crate::{
    listing::millis,
    model::{Entry, SizedItem, SurveyView},
    ops::is_partial_name,
    paths,
    platform::{self, Flags},
};
use parking_lot::{Condvar, Mutex};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, VecDeque},
    ffi::OsStr,
    fs,
    io::ErrorKind,
    iter,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

/// 함께 읽는 폴더 수. 더 늘려도 별로 빨라지지 않고, 그동안 다른 프로그램이 느려진다
const READERS: usize = 4;
/// ‘큰 파일’로 칠 크기. 작은 것까지 모두 적어 두면 메모리를 많이 쓴다
const BIG: u64 = 1 << 20;
/// ‘큰 파일’에 보여 줄 수
const LARGEST: usize = 500;
/// 창 하나에서 함께 세어 둘 수 있는 곳
const AT_ONCE: usize = 3;
/// 읽던 폴더를 내려놓기를 기다리는 시간. 답이 없는 서버라면 더 기다려도 소용없다
const LET_GO: Duration = Duration::from_millis(800);
/// 세기 시작한 폴더의 번호
const ROOT: u32 = 0;
/// 디스크마다 버린 것을 모아 두는 폴더
const BIN: &str = "$Recycle.Bin";

#[derive(Debug, Clone, Copy, Default, PartialEq)]
struct Sum {
    bytes: u64,
    files: u32,
    /// 열 권한이 없어 세지 못한 폴더
    locked: u32,
    /// 아직 읽지 않은 폴더
    unread: u32,
}

impl Sum {
    fn swap(&mut self, before: Sum, now: Sum) {
        self.bytes = self.bytes + now.bytes - before.bytes;
        self.files = self.files + now.files - before.files;
        self.locked = self.locked + now.locked - before.locked;
        self.unread = self.unread + now.unread - before.unread;
    }
}

struct Folder {
    /// 이 폴더가 든 폴더의 번호. 맨 위의 것은 자기 자신이다
    parent: u32,
    name: Box<OsStr>,
    children: Vec<u32>,
    /// 바로 안에 든 파일만
    own: Sum,
    /// 안쪽까지 모두
    all: Sum,
    /// 지워지거나 다른 곳으로 옮겨졌다
    gone: bool,
}

struct Big {
    folder: u32,
    name: Box<str>,
    size: u64,
    modified: i64,
    created: i64,
    flags: Flags,
}

struct Tree {
    root: PathBuf,
    folders: Vec<Folder>,
}

impl Tree {
    fn at(&self, index: u32) -> &Folder {
        &self.folders[index as usize]
    }

    fn at_mut(&mut self, index: u32) -> &mut Folder {
        &mut self.folders[index as usize]
    }

    /// 그 폴더부터 맨 위까지
    fn up(&self, index: u32) -> impl Iterator<Item = u32> + '_ {
        iter::successors(Some(index), |&at| (at != ROOT).then(|| self.at(at).parent))
    }

    fn is_inside(&self, index: u32, dir: u32) -> bool {
        self.up(index).any(|at| at == dir)
    }

    fn is_gone(&self, index: u32) -> bool {
        self.up(index).any(|at| self.at(at).gone)
    }

    fn path(&self, index: u32) -> PathBuf {
        let names: Vec<_> = self.up(index).take_while(|&at| at != ROOT).map(|at| &*self.at(at).name).collect();
        iter::once(self.root.as_os_str()).chain(names.into_iter().rev()).collect()
    }

    fn find(&self, dir: &Path) -> Option<u32> {
        let loosely = |a: &OsStr, b: &OsStr| paths::same(Path::new(a), Path::new(b));
        self.find_by(dir, |a, b| a == b).or_else(|| self.find_by(dir, loosely))
    }

    fn find_by(&self, dir: &Path, same: impl Fn(&OsStr, &OsStr) -> bool) -> Option<u32> {
        if !paths::is_inside(dir, &self.root) {
            return None;
        }
        let mut names = dir.components().skip(self.root.components().count());
        names.try_fold(ROOT, |at, name| {
            self.at(at).children.iter().copied().find(|&child| same(&self.at(child).name, name.as_os_str()))
        })
    }

    fn bin(&self) -> Option<u32> {
        self.find(&self.root.join(BIN))
    }

    /// 그 폴더의 합계가 바뀐 만큼을 위 폴더들에도 더하고 뺀다.
    fn count(&mut self, index: u32, before: Sum, now: Sum) {
        let mut at = index;
        loop {
            self.at_mut(at).all.swap(before, now);
            if at == ROOT {
                return;
            }
            at = self.at(at).parent;
        }
    }

    fn add(&mut self, parent: u32, name: Box<OsStr>) -> u32 {
        let index = self.folders.len() as u32;
        let own = Sum { unread: 1, ..Sum::default() };
        self.folders.push(Folder { parent, name, children: Vec::new(), own, all: Sum::default(), gone: false });
        self.count(index, Sum::default(), own);
        index
    }

    fn lose(&mut self, index: u32) {
        let folder = self.at_mut(index);
        folder.gone = true;
        let (parent, all) = (folder.parent, folder.all);
        self.count(parent, all, Sum::default());
    }
}

/// 폴더 하나를 읽은 결과
#[derive(Default)]
struct Found {
    own: Sum,
    dirs: Vec<Box<OsStr>>,
    big: Vec<Big>,
    odd: Vec<SizedItem>,
}

struct State {
    tree: Tree,
    big: Vec<Big>,
    /// 보이는 크기와 디스크에서 차지하는 크기가 다른 파일. 압축했거나 인터넷에만 있는 것이 그렇다
    odd: HashMap<u32, Vec<SizedItem>>,
    pending: VecDeque<u32>,
    /// 이미 읽었는데 그 뒤에 바뀐 폴더. 멈춰 두었을 때도 읽는다
    changed: VecDeque<u32>,
    reading: Vec<u32>,
    /// 옮기거나 지우는 중이라 들여다보면 안 되는 폴더와, 그 안에서 읽으려던 것
    held: Vec<(u32, Vec<u32>)>,
    readers: usize,
    paused: bool,
}

impl State {
    fn is_held(&self, index: u32) -> bool {
        self.held.iter().any(|&(dir, _)| self.tree.is_inside(index, dir))
    }

    fn next(&mut self) -> Option<u32> {
        let ready = self.changed.iter().position(|index| !self.reading.contains(index) && !self.is_held(*index));
        match ready {
            Some(at) => self.changed.remove(at),
            None if self.paused => None,
            None => self.pending.pop_front(),
        }
    }

    fn add(&mut self, parent: u32, name: Box<OsStr>) -> u32 {
        let index = self.tree.add(parent, name);
        match self.held.iter_mut().find(|(dir, _)| self.tree.is_inside(index, *dir)) {
            Some((_, aside)) => aside.push(index),
            None => self.pending.push_back(index),
        }
        index
    }

    fn apply(&mut self, index: u32, found: Found) {
        let folder = self.tree.at_mut(index);
        let before = std::mem::replace(&mut folder.own, found.own);
        let children = std::mem::take(&mut folder.children);
        self.tree.count(index, before, found.own);
        if before.unread == 0 {
            self.big.retain(|big| big.folder != index);
            self.odd.remove(&index);
        }
        self.big.extend(found.big.into_iter().map(|big| Big { folder: index, ..big }));
        if !found.odd.is_empty() {
            self.odd.insert(index, found.odd);
        }
        let mut known: HashMap<_, _> =
            children.iter().map(|&child| (self.tree.at(child).name.clone(), child)).collect();
        let children = found.dirs.into_iter().map(|name| known.remove(&name).unwrap_or_else(|| self.add(index, name)));
        let children = children.collect();
        self.tree.at_mut(index).children = children;
        self.lose(known.into_values());
    }

    fn lose(&mut self, gone: impl Iterator<Item = u32>) {
        let mut any = false;
        for index in gone {
            self.tree.lose(index);
            any = true;
        }
        if any {
            self.big.retain(|big| !self.tree.is_gone(big.folder));
        }
    }

    /// 버린 파일은 이름이 바뀌어 있어 알아볼 수 없고, 비우는 것 말고는 할 일이 없다. 휴지통 안을 볼 때만 넣는다.
    fn largest(&self, dir: u32) -> Vec<Entry> {
        let bin = self.tree.bin().filter(|&bin| !self.tree.is_inside(dir, bin));
        let is_shown = |big: &&Big| {
            self.tree.is_inside(big.folder, dir) && !bin.is_some_and(|bin| self.tree.is_inside(big.folder, bin))
        };
        let mut inside: Vec<&Big> = self.big.iter().filter(is_shown).collect();
        if inside.len() > LARGEST {
            inside.select_nth_unstable_by(LARGEST, |a, b| b.size.cmp(&a.size));
            inside.truncate(LARGEST);
        }
        inside.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.name.cmp(&b.name)));
        let entry = |big: &Big| Entry {
            name: big.name.to_string(),
            path: paths::display(&self.tree.path(big.folder).join(&*big.name)),
            is_dir: false,
            size: big.size,
            modified: big.modified,
            created: big.created,
            hidden: big.flags.hidden,
            system: big.flags.system,
            read_only: big.flags.read_only,
            is_link: false,
        };
        inside.into_iter().map(entry).collect()
    }
}

struct Count {
    state: Mutex<State>,
    /// 폴더 하나를 다 읽었거나, 읽을 것이 떨어졌다
    turned: Condvar,
    quit: AtomicBool,
}

impl Count {
    /// 읽을 것이 있으면 읽는 스레드를 둔다. 할 일이 떨어지면 스스로 끝난다.
    fn hire(self: &Arc<Self>, state: &mut State) {
        let work = state.changed.len() + if state.paused { 0 } else { state.pending.len() };
        while state.readers < READERS.min(work) {
            state.readers += 1;
            let count = self.clone();
            thread::spawn(move || count.read_on());
        }
    }

    fn read_on(self: &Arc<Self>) {
        let mut state = self.state.lock();
        while !self.quit.load(Ordering::Relaxed) {
            let Some(index) = state.next() else { break };
            if state.tree.is_gone(index) {
                continue;
            }
            let dir = state.tree.path(index);
            state.reading.push(index);
            drop(state);
            let found = read(&dir, &self.quit);
            state = self.state.lock();
            state.reading.retain(|&reading| reading != index);
            if !state.tree.is_gone(index) {
                state.apply(index, found);
            }
            self.hire(&mut state);
            if !state.held.is_empty() {
                self.turned.notify_all();
            }
        }
        state.readers -= 1;
        self.turned.notify_all();
    }
}

fn read(dir: &Path, quit: &AtomicBool) -> Found {
    let mut found = Found::default();
    let items = match fs::read_dir(dir) {
        Ok(items) => items,
        Err(error) => {
            found.own.locked = u32::from(error.kind() == ErrorKind::PermissionDenied);
            return found;
        }
    };
    for item in items.flatten() {
        if quit.load(Ordering::Relaxed) {
            break;
        }
        let Ok(meta) = item.metadata() else { continue };
        let name = item.file_name();
        let shown = name.to_string_lossy();
        // 링크는 가리키는 곳에서 센다. 따라가면 같은 곳을 끝없이 돌 수도 있다.
        if meta.is_symlink() || is_partial_name(&shown) {
            continue;
        }
        if meta.is_dir() {
            if !platform::is_online(&meta) {
                found.dirs.push(name.into());
            }
            continue;
        }
        let size = platform::size_on_disk(&item, &meta);
        found.own.files += 1;
        found.own.bytes += size;
        if size != meta.len() {
            found.odd.push(SizedItem { name: shown.to_string(), bytes: size, done: true });
        }
        if size >= BIG {
            let (modified, created) = (millis(meta.modified()), millis(meta.created()));
            let flags = platform::flags(&shown, &meta);
            found.big.push(Big { folder: ROOT, name: shown.into(), size, modified, created, flags });
        }
    }
    found
}

/// 한 곳을 세는 일. 놓으면 세기를 그만둔다.
pub struct Survey(Arc<Count>);

impl Drop for Survey {
    fn drop(&mut self) {
        self.0.quit.store(true, Ordering::Relaxed);
    }
}

impl Survey {
    pub fn start(root: PathBuf) -> Self {
        let survey = Self::paused(root);
        survey.pause(false);
        survey
    }

    fn paused(root: PathBuf) -> Self {
        let mut tree = Tree { root, folders: Vec::new() };
        let root = tree.add(ROOT, OsStr::new("").into());
        let state = State {
            tree,
            big: Vec::new(),
            odd: HashMap::new(),
            pending: VecDeque::from([root]),
            changed: VecDeque::new(),
            reading: Vec::new(),
            held: Vec::new(),
            readers: 0,
            paused: true,
        };
        Self(Arc::new(Count { state: Mutex::new(state), turned: Condvar::new(), quit: AtomicBool::new(false) }))
    }

    pub fn pause(&self, paused: bool) {
        let mut state = self.0.state.lock();
        state.paused = paused;
        self.0.hire(&mut state);
    }

    /// 지금까지 센 것. 다 셀 때까지 기다리되 `patience`를 넘기지 않는다.
    pub fn look(&self, dir: &Path, with_largest: bool, patience: Duration) -> SurveyView {
        let until = Instant::now() + patience;
        let mut state = self.0.state.lock();
        while state.readers > 0 && !self.0.turned.wait_until(&mut state, until).timed_out() {}
        let tree = &state.tree;
        let root = tree.at(ROOT).all;
        let done = root.unread == 0 && state.changed.is_empty() && state.reading.is_empty();
        let view = SurveyView { counted: root.bytes, done, paused: state.paused, ..Default::default() };
        // 아직 거기까지 읽지 못했을 수도 있다. 다 세었는데도 없으면 세지 않는 곳이다.
        let Some(index) = tree.find(dir) else { return SurveyView { outside: done, ..view } };
        let folder = tree.at(index);
        let sized = |&child: &u32| {
            let Folder { name, all, .. } = tree.at(child);
            SizedItem { name: name.to_string_lossy().into_owned(), bytes: all.bytes, done: all.unread == 0 }
        };
        let odd = state.odd.get(&index).into_iter().flatten().cloned();
        SurveyView {
            bytes: folder.all.bytes,
            files: folder.all.files,
            locked: folder.all.locked,
            items: folder.children.iter().map(sized).chain(odd).collect(),
            largest: if with_largest { state.largest(index) } else { Vec::new() },
            ..view
        }
    }

    /// 안에 든 것이 바뀐 폴더를 다시 읽는다. 아직 읽지 않은 곳은 어차피 읽는다.
    pub fn changed<'a>(&self, dirs: impl Iterator<Item = &'a Path>) {
        let mut state = self.0.state.lock();
        for index in dirs.filter_map(|dir| state.tree.find(dir)).collect::<Vec<_>>() {
            let will_be_read = state.tree.at(index).own.unread > 0 && !state.reading.contains(&index);
            if !will_be_read && !state.changed.contains(&index) {
                state.changed.push_back(index);
            }
        }
        self.0.hire(&mut state);
    }

    /// 복사하는 도중에 센 폴더는 그 뒤로 더 커졌다. 그 폴더가 든 곳을 다시 읽을 때 처음부터 세도록 없던 것으로 한다.
    fn made(&self, made: &[&Path]) {
        let mut state = self.0.state.lock();
        let grown: Vec<u32> = made.iter().filter_map(|path| state.tree.find_by(path, |a, b| a == b)).collect();
        for &index in grown.iter().filter(|&&index| index != ROOT) {
            let parent = state.tree.at(index).parent;
            state.tree.at_mut(parent).children.retain(|&child| child != index);
            state.lose(iter::once(index));
        }
    }

    /// 디스크를 세는 중이면 그 디스크의 휴지통을 다시 읽는다. 버린 것은 비울 때까지 자리를 차지한다.
    fn trash_changed(&self) {
        let state = self.0.state.lock();
        let Some(bin) = state.tree.bin() else { return };
        let of_each_user = state.tree.at(bin).children.iter().copied();
        let dirs: Vec<PathBuf> = of_each_user.chain([bin]).map(|index| state.tree.path(index)).collect();
        drop(state);
        self.changed(dirs.iter().map(PathBuf::as_path));
    }

    fn uses(&self, dir: &Path) -> bool {
        let state = self.0.state.lock();
        state.readers > 0 && paths::is_inside(&state.tree.root, dir)
    }

    /// `dir` 안을 읽던 것을 내려놓고, 돌려준 것이 살아 있는 동안 그 안을 읽지 않는다.
    fn release(&self, dir: &Path) -> Option<Released> {
        let mut state = self.0.state.lock();
        if state.readers == 0 || !dir.is_dir() {
            return None;
        }
        let index = if paths::is_inside(&state.tree.root, dir) { ROOT } else { state.tree.find(dir)? };
        let State { tree, pending, held, .. } = &mut *state;
        let (aside, rest): (Vec<u32>, _) = pending.drain(..).partition(|&waiting| tree.is_inside(waiting, index));
        *pending = rest.into();
        held.push((index, aside));
        let until = Instant::now() + LET_GO;
        while state.reading.iter().any(|&reading| state.tree.is_inside(reading, index)) {
            if self.0.turned.wait_until(&mut state, until).timed_out() {
                break;
            }
        }
        Some(Released(self.0.clone(), index))
    }
}

/// 살아 있는 동안 그 폴더 안을 읽지 않는다. 안을 보고 있는 폴더는 Windows에서 옮기거나 지울 수 없다.
pub struct Released(Arc<Count>, u32);

impl Drop for Released {
    fn drop(&mut self) {
        let mut state = self.0.state.lock();
        if let Some(at) = state.held.iter().position(|&(index, _)| index == self.1) {
            let (_, aside) = state.held.swap_remove(at);
            aside.into_iter().rev().for_each(|index| state.pending.push_front(index));
        }
        self.0.hire(&mut state);
    }
}

/// 창마다 세어 둔 곳. (창, 번호)
#[derive(Default)]
pub struct Surveys(Mutex<BTreeMap<(String, u64), Arc<Survey>>>);

impl Surveys {
    /// 많이 세어 두면 메모리를 많이 쓰므로, 창마다 먼저 센 것부터 버린다.
    pub fn start(&self, window: &str, id: u64, root: PathBuf) {
        let mut all = self.0.lock();
        let mine: Vec<_> = all.keys().filter(|key| key.0 == window).cloned().collect();
        for key in mine.iter().rev().skip(AT_ONCE - 1) {
            all.remove(key);
        }
        all.insert((window.to_string(), id), Arc::new(Survey::start(root)));
    }

    pub fn get(&self, window: &str, id: u64) -> Option<Arc<Survey>> {
        self.0.lock().get(&(window.to_string(), id)).cloned()
    }

    pub fn forget(&self, window: &str, id: u64) {
        self.0.lock().remove(&(window.to_string(), id));
    }

    pub fn forget_window(&self, window: &str) {
        self.0.lock().retain(|key, _| key.0 != window);
    }

    fn all(&self) -> Vec<Arc<Survey>> {
        self.0.lock().values().cloned().collect()
    }

    pub fn changed(&self, dirs: &BTreeSet<&Path>) {
        self.all().iter().for_each(|survey| survey.changed(dirs.iter().copied()));
    }

    pub fn made(&self, made: &[&Path]) {
        self.all().iter().for_each(|survey| survey.made(made));
    }

    pub fn trash_changed(&self) {
        self.all().iter().for_each(|survey| survey.trash_changed());
    }

    /// 그 안을 세는 중인지. 세는 동안에는 접속을 끊지 않는다.
    pub fn uses(&self, dir: &Path) -> bool {
        self.all().iter().any(|survey| survey.uses(dir))
    }

    pub fn release(&self, dir: &Path) -> Vec<Released> {
        self.all().iter().filter_map(|survey| survey.release(dir)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;

    const ENOUGH: Duration = Duration::from_secs(30);

    fn write(root: &Path, name: &str, size: u64) {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        File::create(path).unwrap().set_len(size).unwrap();
    }

    fn look(survey: &Survey, dir: &Path) -> SurveyView {
        let view = survey.look(dir, true, ENOUGH);
        assert!(view.done);
        view
    }

    /// 바로 안의 폴더와 그 크기. 큰 것부터 준다.
    fn sizes(view: &SurveyView) -> Vec<(&str, u64)> {
        let mut sizes: Vec<_> = view.items.iter().map(|item| (item.name.as_str(), item.bytes)).collect();
        sizes.sort_by_key(|&(name, bytes)| (std::cmp::Reverse(bytes), name));
        sizes
    }

    fn changed(survey: &Survey, dirs: &[&Path]) {
        survey.changed(dirs.iter().copied());
    }

    #[test]
    fn every_folder_knows_how_much_is_inside() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for (name, size) in [("a/b/1", 100), ("a/b/c/2", 20), ("a/3", 3), ("d/4", 50), (".숨김/5", 7), ("6", 1000)] {
            write(root, name, size);
        }
        fs::create_dir(root.join("빈 폴더")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root, root.join("d/위로")).unwrap();
        let survey = Survey::start(root.to_path_buf());
        let view = look(&survey, root);
        assert_eq!((view.bytes, view.files, view.locked, view.counted), (1180, 6, 0, 1180));
        assert_eq!(sizes(&view), [("a", 123), ("d", 50), (".숨김", 7), ("빈 폴더", 0)]);
        let inside = look(&survey, &root.join("a"));
        assert_eq!((inside.bytes, inside.files, inside.counted), (123, 3, 1180));
        assert_eq!(sizes(&inside), [("b", 120)]);
        assert!(!inside.outside && look(&survey, &root.join("d/위로")).outside);
        assert!(look(&survey, root.parent().unwrap()).outside);
    }

    #[test]
    fn changed_folders_are_counted_again() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for (name, size) in [("a/b/1", 100), ("a/b/2", 20), ("a/3", 3), ("d/e/4", 50)] {
            write(root, name, size);
        }
        let survey = Survey::start(root.to_path_buf());
        assert_eq!(look(&survey, root).bytes, 173);
        fs::remove_file(root.join("a/b/1")).unwrap();
        write(root, "a/b/3", 5);
        changed(&survey, &[&root.join("a/b")]);
        assert_eq!(sizes(&look(&survey, root)), [("d", 50), ("a", 28)]);
        fs::remove_dir_all(root.join("d/e")).unwrap();
        write(root, "a/새로/안/5", 1000);
        changed(&survey, &[&root.join("d"), &root.join("a"), &root.join("없음")]);
        let view = look(&survey, root);
        assert_eq!((view.bytes, view.files), (1028, 4));
        assert_eq!(sizes(&view), [("a", 1028), ("d", 0)]);
        assert!(look(&survey, &root.join("d/e")).outside);
    }

    #[test]
    fn a_folder_that_was_still_being_copied_is_counted_from_the_start() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(root, "사본/안/1", 10);
        let survey = Survey::start(root.to_path_buf());
        assert_eq!(look(&survey, root).bytes, 10);
        write(root, "사본/안/2", 5);
        survey.made(&[&root.join("사본"), &root.join("모르는 것")]);
        changed(&survey, &[root]);
        let view = look(&survey, root);
        assert_eq!((view.bytes, view.files), (15, 2));
        assert_eq!(sizes(&view), [("사본", 15)]);
    }

    #[test]
    fn only_big_files_are_listed_largest_first() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for (name, size) in
            [("a/사진.raw", BIG), ("b/깊은 곳/영화.mkv", 3 * BIG), ("b/작은 것", BIG - 1), ("설치.exe", 2 * BIG)]
        {
            write(root, name, size);
        }
        let survey = Survey::start(root.to_path_buf());
        let names = |dir: &Path| look(&survey, dir).largest.into_iter().map(|e| e.name).collect::<Vec<_>>();
        assert_eq!(names(root), ["영화.mkv", "설치.exe", "사진.raw"]);
        assert_eq!(names(&root.join("b")), ["영화.mkv"]);
        // 폴더에서 읽은 것과 똑같아야 한다.
        let file = root.join("b").join("깊은 곳").join("영화.mkv");
        assert_eq!(look(&survey, root).largest[0], crate::listing::entry(&file).unwrap());
        fs::remove_dir_all(root.join("b")).unwrap();
        changed(&survey, &[root]);
        assert_eq!(names(root), ["설치.exe", "사진.raw"]);

        let big = |n: u64| {
            let (name, flags) = (n.to_string().into(), Flags::default());
            Big { folder: ROOT, name, size: BIG + n, modified: 0, created: 0, flags }
        };
        survey.0.state.lock().big = (0..LARGEST as u64 + 5).map(big).collect();
        let all = look(&survey, root).largest;
        assert!(all.windows(2).all(|two| two[0].size > two[1].size));
        assert_eq!((all.len(), all[0].size), (LARGEST, BIG + LARGEST as u64 + 4));
    }

    #[test]
    fn discarded_files_take_space_but_are_not_listed() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for (name, size) in [("$Recycle.Bin/S-1-5-21/$RQX0A1.mp4", 3 * BIG), ("영상.mp4", BIG)] {
            write(root, name, size);
        }
        let survey = Survey::start(root.to_path_buf());
        let names = |view: &SurveyView| view.largest.iter().map(|entry| entry.name.clone()).collect::<Vec<_>>();
        let view = look(&survey, root);
        assert_eq!((view.bytes, names(&view)), (4 * BIG, vec!["영상.mp4".to_owned()]));
        assert_eq!(names(&look(&survey, &root.join(BIN))), ["$RQX0A1.mp4"]);
    }

    #[test]
    fn counting_can_stop_and_go_on() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(root, "a/1", 100);
        write(root, "2", 5);
        let survey = Survey::paused(root.to_path_buf());
        // 멈춰 두어도 바뀐 폴더는 읽는다.
        survey.0.state.lock().changed.push_back(ROOT);
        survey.pause(true);
        let view = survey.look(root, false, ENOUGH);
        assert_eq!((view.done, view.paused, view.bytes), (false, true, 5));
        assert_eq!(view.items, [SizedItem { name: "a".into(), bytes: 0, done: false }]);
        assert!(!survey.look(&root.join("a/안"), false, ENOUGH).outside);
        survey.pause(false);
        let view = look(&survey, root);
        assert_eq!((view.done, view.paused, view.bytes), (true, false, 105));
    }

    #[test]
    fn a_folder_being_moved_is_left_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for (name, size) in [("a/b/1", 100), ("a/2", 20), ("c/3", 3)] {
            write(root, name, size);
        }
        let survey = Survey::paused(root.to_path_buf());
        survey.0.state.lock().changed.push_back(ROOT);
        survey.pause(true);
        assert_eq!(survey.look(root, false, ENOUGH).items.len(), 2);
        // 읽는 중인 것처럼 둔다. 다 센 뒤라면 놓아줄 것이 없다.
        survey.0.state.lock().readers += 1;
        let released = survey.release(&root.join("a")).unwrap();
        survey.0.state.lock().readers -= 1;
        survey.pause(false);
        let view = survey.look(root, false, ENOUGH);
        assert_eq!((view.done, view.bytes), (false, 3));
        drop(released);
        assert_eq!(look(&survey, root).bytes, 123);
        assert!(survey.release(&root.join("a")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn folders_that_may_not_be_opened_are_told() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(root, "a/잠김/1", 100);
        let locked = root.join("a/잠김");
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        // 관리자는 무엇이든 열 수 있다.
        let can_open = fs::read_dir(&locked).is_ok();
        let survey = Survey::start(root.to_path_buf());
        let view = look(&survey, root);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!((view.locked, view.bytes), if can_open { (0, 100) } else { (1, 0) });
    }

    #[test]
    fn each_window_keeps_a_few() {
        let tmp = tempfile::tempdir().unwrap();
        let surveys = Surveys::default();
        for id in 0..5 {
            surveys.start("main", id, tmp.path().to_path_buf());
        }
        surveys.start("w2", 1, tmp.path().to_path_buf());
        let kept = |window: &str| (0..5).filter(|&id| surveys.get(window, id).is_some()).collect::<Vec<_>>();
        assert_eq!(kept("main"), [2, 3, 4]);
        surveys.forget("main", 3);
        assert_eq!((kept("main"), kept("w2")), (vec![2, 4], vec![1]));
        surveys.forget_window("main");
        assert_eq!((kept("main"), kept("w2")), (vec![], vec![1]));
    }
}
