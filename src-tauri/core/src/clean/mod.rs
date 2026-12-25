//! 디스크 정리. 지워도 되는 것과 살펴볼 내 파일을 찾는다. 지우는 일은 [`ops`](crate::ops)가 한다.
//!
//! 찾은 것마다 번호를 붙이고, 지울 때는 그 번호만 받는다. 화면이 다른 경로를 넣어도 들을 길이 없다.

mod own;
mod places;
#[cfg(test)]
pub(crate) mod tests;

pub use own::{is_unpacked, Mine};
pub use places::Spot;

use crate::{
    listing::millis,
    model::{CleanItem, CleanKind, CleanView, KnownFolder},
    paths,
    per_window::PerWindow,
    platform::{self, DataPlaces, OffLimits},
    store::now_ms,
};
use parking_lot::{Condvar, Mutex};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    panic::{catch_unwind, AssertUnwindSafe},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant, UNIX_EPOCH},
};
use CleanKind::*;

const DAY: i64 = 24 * 60 * 60 * 1000;
/// 갈래 하나에 담는 수. 이보다 많으면 어차피 하나씩 볼 수 없다
const MOST: usize = 5000;
/// 창 하나에서 함께 열어 둘 수 있는 수
const AT_ONCE: usize = 2;
/// 버린 지 이만큼 지난 것은 다시 찾지 않을 것으로 본다
const FORGOTTEN: i64 = 30 * DAY;

pub type Scans = PerWindow<Scan>;

impl Default for Scans {
    fn default() -> Self {
        PerWindow::new(AT_ONCE)
    }
}

/// 찾은 것이 무엇이고 어떻게 지우는지
#[derive(Debug, Clone)]
pub enum What {
    /// 프로그램이 다시 만드는 것. 바로 지운다
    Junk(Arc<Spot>),
    /// 휴지통에 있는 것의 번호. 바로 비운다
    Binned(Arc<Vec<String>>),
    /// 내 파일. 휴지통으로 옮긴다
    Mine(Arc<Mine>),
}

struct Find {
    item: CleanItem,
    what: What,
    /// 마지막으로 달라진 차례
    turn: u32,
    gone: bool,
}

#[derive(Default)]
struct State {
    finds: Vec<Find>,
    turn: u32,
    searching: BTreeSet<CleanKind>,
    counts: BTreeMap<CleanKind, usize>,
}

impl State {
    /// 번호를 붙이고, 달라졌다고 적는다.
    fn add(&mut self, item: CleanItem, what: What) -> Option<u32> {
        let count = self.counts.entry(item.kind).or_default();
        if *count >= MOST {
            return None;
        }
        *count += 1;
        self.turn += 1;
        let id = self.finds.len() as u32;
        self.finds.push(Find { item: CleanItem { id, ..item }, what, turn: self.turn, gone: false });
        Some(id)
    }

    fn change(&mut self, id: u32, change: impl FnOnce(&mut Find)) {
        self.turn += 1;
        let find = &mut self.finds[id as usize];
        change(find);
        find.turn = self.turn;
    }
}

struct Search {
    root: PathBuf,
    state: Mutex<State>,
    /// 찾기를 다 마쳤다
    finished: Condvar,
    seen: AtomicU32,
    quit: AtomicBool,
    /// 다시 살펴보는 일은 한 번에 하나씩만 한다
    rechecking: Mutex<()>,
}

impl Search {
    fn new(root: PathBuf) -> Self {
        let kinds = [Trash, Temp, Browser, App, Report, Tool, Copy, Installer, Archive, Large, Received, Project];
        Self {
            root,
            state: Mutex::new(State { searching: kinds.into(), ..State::default() }),
            finished: Condvar::new(),
            seen: AtomicU32::new(0),
            quit: AtomicBool::new(false),
            rechecking: Mutex::default(),
        }
    }

    /// 뒤에서 `kinds`를 찾는다. 뜻밖의 것을 만나 멈추더라도, 화면이 끝없이 기다리지 않게 찾기를 마친다.
    fn hire(self: &Arc<Self>, kinds: &'static [CleanKind], work: impl FnOnce(&Self) + Send + 'static) {
        let search = self.clone();
        thread::spawn(move || {
            let _ = catch_unwind(AssertUnwindSafe(|| work(&search)));
            search.finish(kinds);
        });
    }

    fn is_over(&self) -> bool {
        self.quit.load(Ordering::Relaxed)
    }

    fn add(&self, item: CleanItem, what: What) -> Option<u32> {
        self.state.lock().add(item, what)
    }

    fn finish(&self, kinds: &[CleanKind]) {
        let mut state = self.state.lock();
        state.searching.retain(|kind| !kinds.contains(kind));
        if state.searching.is_empty() {
            self.finished.notify_all();
        }
    }

    fn look_in_places(&self, data: &DataPlaces) {
        for (kind, spots) in places::spots(data) {
            for spot in spots.into_iter().filter(|spot| paths::is_inside(&spot.home, &self.root)) {
                if self.is_over() {
                    return;
                }
                let measure = total(&spot.pieces(&|| self.is_over()));
                if measure.files > 0 {
                    let item = CleanItem {
                        path: Some(paths::display(&spot.home)),
                        is_dir: spot.home.is_dir(),
                        in_use: spot.is_used(),
                        suggested: kind != Tool,
                        ..found(kind, spot.name.clone(), measure)
                    };
                    self.add(item, What::Junk(Arc::new(spot)));
                }
            }
            self.finish(&[kind]);
        }
    }

    /// 오래된 것과 요즘 것을 나눠 담는다. 요즘 것은 실수로 버렸을 수도 있어 골라 두지 않는다.
    fn look_in_bin(&self) {
        let before = now_ms() - FORGOTTEN;
        let (mut old, mut new) = ((Vec::new(), Measure::default()), (Vec::new(), Measure::default()));
        for item in platform::trash_on(&self.root) {
            if self.is_over() {
                return;
            }
            let (is_dir, size) = platform::trash_info(&item);
            let inside = if is_dir {
                measure(&platform::trash_place(&item), &|| self.is_over())
            } else {
                Measure { bytes: size, files: 1, newest: 0 }
            };
            let (ids, sum) = if item.time_deleted * 1000 < before { &mut old } else { &mut new };
            ids.push(item.id.to_string_lossy().into_owned());
            sum.bytes += inside.bytes;
            // 빈 폴더도 하나로 센다.
            sum.files += inside.files.max(1);
        }
        let mut state = self.state.lock();
        for (name, suggested, (ids, sum)) in [("버린 지 30일이 지난 것", true, old), ("최근에 버린 것", false, new)]
        {
            let known = state.finds.iter().position(|find| find.item.kind == Trash && find.item.name == name);
            let item = CleanItem { suggested, ..found(Trash, name.to_string(), sum) };
            let what = What::Binned(Arc::new(ids));
            match known {
                Some(at) => state.change(at as u32, |find| {
                    (find.gone, find.what) = (sum.files == 0, what);
                    find.item = CleanItem { id: find.item.id, ..item };
                }),
                None if sum.files > 0 => drop(state.add(item, what)),
                None => {}
            }
        }
    }
}

fn found(kind: CleanKind, name: String, measure: Measure) -> CleanItem {
    let nothing = CleanItem {
        id: 0,
        kind,
        name,
        path: None,
        is_dir: false,
        bytes: 0,
        files: 0,
        modified: None,
        in_use: false,
        suggested: false,
        keep: None,
    };
    nothing.sized(measure)
}

impl CleanItem {
    fn sized(self, measure: Measure) -> Self {
        Self {
            bytes: measure.bytes,
            files: measure.files.min(u64::from(u32::MAX)) as u32,
            modified: (measure.newest > 0).then_some(measure.newest),
            ..self
        }
    }
}

/// 한 디스크를 살펴보는 일. 놓으면 그만둔다.
pub struct Scan(Arc<Search>);

impl Drop for Scan {
    fn drop(&mut self) {
        self.0.quit.store(true, Ordering::Relaxed);
    }
}

impl Scan {
    pub fn start(root: PathBuf) -> Self {
        Self::start_within(root, platform::data_places(), platform::known_folders(), platform::off_limits())
    }

    pub(crate) fn start_within(
        root: PathBuf,
        data: Option<DataPlaces>,
        folders: Vec<KnownFolder>,
        off: OffLimits,
    ) -> Self {
        let search = Arc::new(Search::new(root));
        let profile = data.as_ref().map(|data| data.profile.clone());
        search.hire(&[Temp, Browser, App, Report, Tool], move |search| {
            if let Some(data) = data {
                search.look_in_places(&data);
            }
        });
        search.hire(&[Trash], Search::look_in_bin);
        search.hire(&[Copy, Installer, Archive, Large, Received, Project], move |search| {
            own::Walk::new(search, folders, profile, off).run();
        });
        Self(search)
    }

    pub fn root(&self) -> &Path {
        &self.0.root
    }

    /// `since` 뒤로 달라진 것. 다 찾을 때까지 기다리되 `patience`를 넘기지 않는다.
    pub fn look(&self, since: u32, patience: Duration) -> CleanView {
        let until = Instant::now() + patience;
        let mut state = self.0.state.lock();
        while !state.searching.is_empty() && !self.0.finished.wait_until(&mut state, until).timed_out() {}
        let changed = || state.finds.iter().filter(|find| find.turn > since);
        CleanView {
            turn: state.turn,
            items: changed().filter(|find| !find.gone).map(|find| find.item.clone()).collect(),
            gone: changed().filter(|find| find.gone).map(|find| find.item.id).collect(),
            searching: state.searching.iter().copied().collect(),
            seen: self.0.seen.load(Ordering::Relaxed),
        }
    }

    /// 지우려고 고른 것. 이미 없는 것과 모르는 번호는 뺀다.
    pub fn take(&self, ids: &[u32]) -> Vec<What> {
        let state = self.0.state.lock();
        let ids: BTreeSet<u32> = ids.iter().copied().collect();
        let finds = ids.into_iter().filter_map(|id| state.finds.get(id as usize));
        finds.filter(|find| !find.gone).map(|find| find.what.clone()).collect()
    }

    /// 찾은 것이 아직 그대로인지 다시 본다. 켜져 있던 앱을 껐거나, 파일을 옮겼거나, 되돌렸을 때 부른다.
    pub fn recheck(&self) {
        self.look_again(&[]);
    }

    /// `ids`를 지우고 난 다음에 얼마나 남았는지 다시 잰다.
    pub fn settle(&self, ids: &[u32]) {
        self.look_again(ids);
    }

    fn look_again(&self, cleaned: &[u32]) {
        let _one = self.0.rechecking.lock();
        let quit = || self.0.is_over();
        let known = |find: &Find| (find.item.id, find.what.clone(), find.gone);
        let finds: Vec<_> = self.0.state.lock().finds.iter().map(known).collect();
        for (id, what, gone) in finds {
            if quit() {
                return;
            }
            match what {
                What::Junk(spot) if !gone && cleaned.contains(&id) => {
                    let measure = total(&spot.pieces(&quit));
                    let in_use = measure.files > 0 && spot.is_used();
                    self.0.state.lock().change(id, |find| {
                        find.gone = measure.files == 0;
                        find.item = CleanItem { in_use, ..find.item.clone().sized(measure) };
                    });
                }
                What::Junk(spot) if !gone && !spot.guards.is_empty() => {
                    let in_use = spot.is_used();
                    let mut state = self.0.state.lock();
                    if state.finds[id as usize].item.in_use != in_use {
                        state.change(id, |find| find.item.in_use = in_use);
                    }
                }
                What::Mine(mine) if mine.is_there() == gone => {
                    self.0.state.lock().change(id, |find| find.gone = !gone);
                }
                _ => {}
            }
        }
        if !self.0.state.lock().searching.contains(&Trash) {
            self.0.look_in_bin();
        }
    }

    #[cfg(test)]
    pub fn finished(&self) -> CleanView {
        self.look(0, Duration::from_secs(60))
    }
}

/// 안에 든 것을 모두 더한 것
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Measure {
    pub bytes: u64,
    pub files: u64,
    /// 가장 나중에 생기거나 바뀐 때
    pub newest: i64,
}

impl Measure {
    fn add(&mut self, path: impl FnOnce() -> PathBuf, meta: &fs::Metadata) {
        self.newest = self.newest.max(platform::arrived(meta));
        if !meta.is_dir() {
            self.files += 1;
            self.bytes += if meta.is_symlink() { 0 } else { platform::size_on_disk(path, meta) };
        }
    }
}

/// 링크는 그것만 세고 따라가지 않는다.
pub fn measure(path: &Path, quit: &dyn Fn() -> bool) -> Measure {
    let mut out = Measure::default();
    let Ok(meta) = path.symlink_metadata() else { return out };
    out.add(|| path.to_path_buf(), &meta);
    let mut dirs = if meta.is_dir() { vec![path.to_path_buf()] } else { Vec::new() };
    while let Some(dir) = dirs.pop().filter(|_| !quit()) {
        for item in fs::read_dir(dir).into_iter().flatten().flatten() {
            let Ok(meta) = item.metadata() else { continue };
            out.add(|| item.path(), &meta);
            if meta.is_dir() {
                dirs.push(item.path());
            }
        }
    }
    out
}

/// 지우다 만 폴더는 앱 때문에 방금 바뀐 것으로 보인다. 하루를 기다리지 않고 이어서 지울 수 있게 `newest`로 되돌린다.
pub fn settle_dates(path: &Path, newest: i64) {
    let at = UNIX_EPOCH + Duration::from_millis(newest.max(0) as u64);
    let mut dirs = vec![path.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for item in fs::read_dir(&dir).into_iter().flatten().flatten() {
            if item.metadata().is_ok_and(|meta| meta.is_dir()) {
                dirs.push(item.path());
            }
        }
        if dir.symlink_metadata().is_ok_and(|meta| millis(meta.modified()) > newest) {
            let _ = platform::set_modified(&dir, at);
        }
    }
}

/// 통째로 지울 덩어리
#[derive(Debug, Clone)]
pub struct Piece {
    pub path: PathBuf,
    pub measure: Measure,
}

fn total(pieces: &[Piece]) -> Measure {
    pieces.iter().fold(Measure::default(), |sum, Piece { measure, .. }| Measure {
        bytes: sum.bytes + measure.bytes,
        files: sum.files + measure.files,
        newest: sum.newest.max(measure.newest),
    })
}
