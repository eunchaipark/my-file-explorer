//! 파일 작업을 줄 세우고, 진행 상황을 알리고, 멈추거나 이어 간다.
//!
//! 작업 하나가 스레드 하나다. 창을 닫아도 계속되고, 어느 창에서나 같은 상태를 본다.

use super::{
    archive::{Pack, Unpack},
    history::{Action, History, Step},
    plan::{Item, Mode, Node, NodeKind, Pair, Plan, Planner, Target},
    shelf::{Held, Shelf},
    transfer::{self, Bin},
    who_uses,
};
use crate::{
    clean::{Scan, Scans},
    error::{guarded, AppError, At, ErrorCode, Result},
    listing,
    model::{
        BuildLog, BuildProgress, BundleExtras, CoreEvent, Decision, Entry, Failure, HistoryState, Job as JobView,
        JobKind, JobPhase,
    },
    paths,
    platform::{self, Elevated},
    project::{Log, Order},
    store::{now_ms, Store},
    survey::{self, Surveys},
    tidy::Steps,
    watch::{self, DirWatcher},
};
use parking_lot::{Condvar, Mutex, MutexGuard};
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};

/// 모아 둔 것을 적어 두는 이름
const SHELF: &str = "shelf";
/// 작은 파일이 많을 때도 진행률이 고르게 가도록 파일마다 더하는 몫
pub(super) const PER_FILE: u64 = 64 * 1024;
const TICK: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Volume {
    pub root: PathBuf,
    /// 같은 자리에 다른 디스크를 꽂은 것과 구분한다
    pub id: String,
}

pub trait Volumes: Send + Sync {
    fn of(&self, path: &Path) -> Volume;
    fn alive(&self, volume: &Volume) -> bool;
}

pub struct SystemVolumes;

impl Volumes for SystemVolumes {
    fn of(&self, path: &Path) -> Volume {
        platform::volume_of(path)
    }

    fn alive(&self, volume: &Volume) -> bool {
        platform::volume_alive(volume)
    }
}

#[derive(Clone)]
pub(super) enum Spec {
    Transfer(Mode, Vec<Pair>),
    Trash(Vec<PathBuf>),
    Delete(Vec<PathBuf>),
    Restore(Vec<String>),
    /// 되돌리거나 다시 한다. 뒤의 것은 전에 되돌리다가 실패해서 마저 옮겨야 하는 파일이다
    Apply(Step, Vec<Pair>),
    Build(Box<Order>),
    Bundle {
        project: PathBuf,
        dest: PathBuf,
        extras: BundleExtras,
    },
    Unpack(Vec<Unpack>),
    Pack(Pack),
    Tidy(Arc<Steps>),
    Clean(Arc<Scan>, Vec<u32>),
}

impl Spec {
    fn kind(&self) -> JobKind {
        match self {
            Spec::Transfer(Mode::Copy, _) => JobKind::Copy,
            Spec::Transfer(Mode::Move, _) => JobKind::Move,
            Spec::Trash(_) => JobKind::Trash,
            Spec::Delete(_) => JobKind::Delete,
            Spec::Restore(_) => JobKind::Restore,
            Spec::Apply(..) => JobKind::Undo,
            Spec::Build(_) => JobKind::Build,
            Spec::Bundle { .. } => JobKind::Bundle,
            Spec::Unpack(_) => JobKind::Unpack,
            Spec::Pack(_) => JobKind::Pack,
            Spec::Tidy(_) => JobKind::Tidy,
            Spec::Clean(..) => JobKind::Clean,
        }
    }

    /// 읽거나 바꾸는 자리
    fn paths(&self) -> Vec<PathBuf> {
        match self {
            Spec::Transfer(_, pairs) => routes(pairs),
            Spec::Bundle { project, dest, .. } => vec![project.clone(), dest.clone()],
            Spec::Unpack(list) => list.iter().flat_map(|one| [one.zip.clone(), one.dest.clone()]).collect(),
            Spec::Pack(order) => order.items.iter().chain([&order.dest]).cloned().collect(),
            _ => self.changed(),
        }
    }

    /// 바꾸는 자리. 복사는 원본을 바꾸지 않는다.
    fn changed(&self) -> Vec<PathBuf> {
        match self {
            Spec::Transfer(Mode::Copy, pairs) => pairs.iter().map(Pair::target).collect(),
            Spec::Transfer(Mode::Move, _) => self.paths(),
            Spec::Trash(list) | Spec::Delete(list) => list.clone(),
            Spec::Restore(_) => Vec::new(),
            Spec::Apply(step, pairs) => step_paths(step).into_iter().chain(routes(pairs)).collect(),
            Spec::Build(order) => vec![order.folder.clone()],
            Spec::Bundle { dest, .. } => vec![dest.clone()],
            Spec::Unpack(list) => list.iter().map(|one| one.dest.clone()).collect(),
            Spec::Pack(order) => vec![order.dest.clone()],
            Spec::Tidy(steps) => vec![steps.root.clone()],
            Spec::Clean(scan, _) => vec![scan.root().to_path_buf()],
        }
    }
}

fn routes(pairs: &[Pair]) -> Vec<PathBuf> {
    pairs.iter().flat_map(|pair| [pair.from.clone(), pair.target()]).collect()
}

/// 그 일로 무엇이 생기거나 사라진 자리
fn place_of(action: &Action) -> Option<&Path> {
    match action {
        Action::Created(path) | Action::FolderMade(path) | Action::Moved { to: path, .. } => Some(path),
        _ => None,
    }
}

fn step_paths(step: &Step) -> Vec<PathBuf> {
    let touched = |action: &Action| match action {
        Action::Moved { from, to } => vec![from.clone(), to.clone()],
        Action::Created(path)
        | Action::FolderMade(path)
        | Action::FolderRemoved(path)
        | Action::Trashed { path, .. } => vec![path.clone()],
        Action::FavoriteAdded(_) | Action::FavoriteRemoved(_) => Vec::new(),
    };
    step.actions.iter().flat_map(touched).collect()
}

#[derive(Default)]
struct Control {
    paused: bool,
    cancelled: bool,
    decisions: Option<Vec<Decision>>,
}

pub(super) struct Meter {
    total: u64,
    pub done: u64,
    speed: f64,
    sample: (Instant, u64),
}

pub(super) struct Job {
    id: u64,
    kind: JobKind,
    spec: Spec,
    volumes: Vec<Volume>,
    /// 결과를 보여 줄 창
    window: Mutex<String>,
    pub view: Mutex<JobView>,
    pub meter: Mutex<Meter>,
    control: Mutex<Control>,
    changed: Condvar,
    /// 디스크를 쓰려고 줄을 선 순서. 0이면 아직 서지 않았다
    ticket: AtomicU64,
    /// 다시 시도할 것. 옮기기에서는 실패 목록과 차례가 같다
    retry: Mutex<Vec<Pair>>,
    /// 되돌리는 일에서 아직 되돌리지 못한 것
    undone: Mutex<Vec<Action>>,
    /// 폴더 정리와 압축 풀기에서 다시 시도할 것
    pub again: Mutex<Option<Spec>>,
    /// 모아 둔 것에서 꺼내 온 것. 다 가져가지 못하면 돌려준다
    shelved: Vec<Held>,
    /// 그만두었을 때 아직 가져오지 않은 것
    left: Mutex<Vec<PathBuf>>,
    /// 옮기는 동안 디스크가 빠진 적이 있는지
    interrupted: AtomicBool,
    /// 디스크가 빠지면 끝에 한 번 더 읽어 보아야 할 바이트 수
    recheck: AtomicU64,
    /// 빌드 도구가 적은 것
    log: Mutex<Log>,
}

impl Job {
    fn is_over(&self) -> bool {
        matches!(self.view.lock().phase, JobPhase::Done | JobPhase::Cancelled)
    }
}

/// 하던 일을 그만두는 두 가지 이유
pub(super) enum Flow {
    Cancelled,
    Failed(AppError),
}

/// 시킨 일 하나. 이것을 들고 있는 동안은 아직 하는 중이다.
pub struct Asked {
    engine: Arc<Engine>,
    id: u64,
}

impl Drop for Asked {
    fn drop(&mut self) {
        self.engine.asked.lock().remove(&self.id);
        self.engine.turn.1.notify_all();
    }
}

pub struct Engine {
    jobs: Mutex<BTreeMap<u64, Arc<Job>>>,
    next: AtomicU64,
    /// 작업 목록에 올리기 전이거나, 이름 변경처럼 올리지 않는 일 가운데 하는 중인 것
    asked: Mutex<BTreeSet<u64>>,
    tickets: AtomicU64,
    turn: (Mutex<()>, Condvar),
    history: Mutex<History>,
    shelf: Shelf,
    /// 폴더 크기를 세어 둔 곳
    pub surveys: Surveys,
    pub scans: Scans,
    /// 되돌리기와 다시 하기는 한 번에 하나씩 시작한다
    undoing: Mutex<()>,
    store: Arc<Store>,
    volumes: Arc<dyn Volumes>,
    watcher: Arc<DirWatcher>,
    emit: Arc<dyn Fn(CoreEvent) + Send + Sync>,
    publishing: Mutex<Instant>,
}

impl Engine {
    pub fn new(
        store: Arc<Store>,
        volumes: Arc<dyn Volumes>,
        watcher: Arc<DirWatcher>,
        emit: Arc<dyn Fn(CoreEvent) + Send + Sync>,
    ) -> Arc<Self> {
        let kept = store.get(SHELF).ok().flatten().and_then(|text| serde_json::from_str(&text).ok());
        Arc::new(Self {
            jobs: Mutex::default(),
            next: AtomicU64::new(1),
            asked: Mutex::default(),
            tickets: AtomicU64::new(1),
            turn: Default::default(),
            history: Mutex::default(),
            shelf: Shelf::new(kept.unwrap_or_default()),
            surveys: Surveys::default(),
            scans: Scans::default(),
            undoing: Mutex::default(),
            store,
            volumes,
            watcher,
            emit,
            publishing: Mutex::new(Instant::now()),
        })
    }

    // ── 시작 ──────────────────────────────────────────────────

    pub fn transfer(self: &Arc<Self>, window: &str, mode: Mode, from: Vec<PathBuf>, dir: PathBuf) -> u64 {
        let _ = self.store.add_move_target(&dir, now_ms());
        let pairs = from.into_iter().map(|from| Pair { from, to: Target::Into(dir.clone()), finish: false }).collect();
        self.start(window, Spec::Transfer(mode, pairs))
    }

    /// 모아 둔 것을 모두 `dir`로 보낸다. 담긴 것이 없으면 아무 일도 하지 않는다.
    pub fn send_shelf(self: &Arc<Self>, window: &str, mode: Mode, dir: PathBuf) -> Option<u64> {
        let taken = self.shelf.take_all();
        if taken.is_empty() {
            return None;
        }
        let _ = self.store.add_move_target(&dir, now_ms());
        let pair = |from: &Held| Pair { from: from.path().into(), to: Target::Into(dir.clone()), finish: false };
        let spec = Spec::Transfer(mode, taken.iter().map(pair).collect());
        self.publish_shelf();
        Some(self.launch(window, spec.kind(), spec, taken))
    }

    pub fn trash(self: &Arc<Self>, window: &str, paths: Vec<PathBuf>) -> u64 {
        self.start(window, Spec::Trash(paths))
    }

    pub fn delete(self: &Arc<Self>, window: &str, paths: Vec<PathBuf>) -> u64 {
        self.start(window, Spec::Delete(paths))
    }

    pub fn restore(self: &Arc<Self>, window: &str, ids: Vec<String>) -> u64 {
        self.start(window, Spec::Restore(ids))
    }

    /// 앱 프로젝트를 정해 둔 명령으로 만든다.
    pub fn build(self: &Arc<Self>, window: &str, order: Order) -> Result<u64> {
        let is_same = |job: &Arc<Job>| match &job.spec {
            Spec::Build(other) => paths::same(&other.folder, &order.folder),
            _ => false,
        };
        {
            let mut jobs = self.jobs.lock();
            if jobs.values().any(|job| is_same(job) && !job.is_over()) {
                return Err(AppError::other("이 프로젝트를 이미 만들고 있습니다"));
            }
            // 전에 만든 결과나 실패는 새로 만드는 것이 대신한다.
            jobs.retain(|_, job| !is_same(job));
        }
        Ok(self.start(window, Spec::Build(Box::new(order))))
    }

    /// 프로젝트를 `dest` 폴더에 zip으로 묶는다.
    pub fn bundle(self: &Arc<Self>, window: &str, project: PathBuf, dest: PathBuf, extras: BundleExtras) -> u64 {
        self.start(window, Spec::Bundle { project, dest, extras })
    }

    /// 되돌릴 수 있는 일을 시키면 하기 전에 먼저 적어 둔다.
    pub fn ask(self: &Arc<Self>) -> Asked {
        let id = self.number();
        self.asked.lock().insert(id);
        Asked { engine: self.clone(), id }
    }

    fn number(&self) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed)
    }

    /// 되돌리거나 다시 할 차례를 기다린다. 돌려준 것을 들고 있는 동안에 시작한다.
    ///
    /// 되돌리는 것은 늘 마지막에 시킨 일이다. 지우자마자 되돌렸는데 아직 지우는 중이라고 그 앞에 한 일을 되돌리면
    /// 엉뚱한 파일이 옮겨진다. 그래서 끝나기를 조금 기다리고, 오래 걸리는 일이면 하지 않고 알린다.
    pub fn turn_to_undo(&self, redo: bool) -> Result<MutexGuard<'_, ()>> {
        const PATIENCE: Duration = Duration::from_secs(2);
        let since = Instant::now();
        let turn = self.undoing.lock();
        while self.unfinished(redo) {
            if since.elapsed() > PATIENCE {
                return Err(AppError::other("앞서 시킨 일이 끝난 다음에 할 수 있습니다"));
            }
            self.turn.1.wait_for(&mut self.turn.0.lock(), Duration::from_millis(20));
        }
        Ok(turn)
    }

    /// 되돌릴 일보다 나중에 시킨 일을 아직 하는 중인지. 되돌리기와 다시 하기는 언제 시켰든 차례를 지킨다.
    fn unfinished(&self, redo: bool) -> bool {
        let last = if redo { u64::MAX } else { self.history.lock().last() };
        // 작업 목록에 올린 다음에 `asked`에서 빠지므로 이 차례로 보아야 놓치지 않는다.
        self.asked.lock().last().is_some_and(|id| *id > last)
            || self.jobs.lock().iter().any(|(id, job)| {
                matches!(job.view.lock().phase, JobPhase::Preparing | JobPhase::Waiting | JobPhase::Running)
                    && match job.spec {
                        Spec::Apply(..) => true,
                        Spec::Delete(_) | Spec::Build(_) => false,
                        _ => *id > last,
                    }
            })
    }

    pub fn undo(self: &Arc<Self>, window: &str) -> Option<u64> {
        let step = self.history.lock().take_undo()?;
        self.publish_history();
        Some(self.start_as(window, JobKind::Undo, Spec::Apply(step, Vec::new())))
    }

    pub fn redo(self: &Arc<Self>, window: &str) -> Option<u64> {
        let step = self.history.lock().take_redo()?;
        self.publish_history();
        Some(self.start_as(window, JobKind::Redo, Spec::Apply(step, Vec::new())))
    }

    /// 실패한 파일만 모아 다시 한다.
    pub fn retry(self: &Arc<Self>, id: u64) -> Option<u64> {
        let job = self.jobs.lock().remove(&id)?;
        let window = job.window.lock().clone();
        let failed: Vec<PathBuf> = job.view.lock().failures.iter().map(|f| PathBuf::from(&f.path)).collect();
        let pairs = std::mem::take(&mut *job.retry.lock());
        let taken = self.take_again(&job, &pairs);
        let again = match &job.spec {
            Spec::Transfer(mode, _) => Some(Spec::Transfer(*mode, pairs)),
            Spec::Trash(_) => Some(Spec::Trash(failed)),
            Spec::Delete(_) => Some(Spec::Delete(failed)),
            Spec::Tidy(_) | Spec::Unpack(_) => job.again.lock().take(),
            // 이미 지운 것과 휴지통에서 이미 꺼낸 것은 번호가 있어도 듣지 않는다.
            Spec::Bundle { .. } | Spec::Pack(_) | Spec::Clean(..) | Spec::Restore(_) => Some(job.spec.clone()),
            Spec::Apply(step, _) => {
                let actions = std::mem::take(&mut *job.undone.lock());
                Some(Spec::Apply(Step { actions, ..step.clone() }, pairs))
            }
            Spec::Build(_) => None,
        };
        let Some(spec) = again else {
            self.publish();
            return None;
        };
        Some(self.launch(&window, job.kind, spec, taken))
    }

    /// 권한이 없어 실패한 것만 모아 Windows의 관리자 확인 창을 거쳐 이어서 한다.
    /// 창에 답할 때까지 돌아오지 않는다.
    pub fn elevate(self: &Arc<Self>, id: u64, owner: isize) -> Result<()> {
        let Some(job) = self.jobs.lock().get(&id).cloned() else { return Ok(()) };
        let failures = job.view.lock().failures.clone();
        let picked: Vec<usize> =
            (0..failures.len()).filter(|i| failures[*i].error.code == ErrorCode::AccessDenied).collect();
        if picked.is_empty() {
            return Ok(());
        }
        let paths: Vec<PathBuf> = picked.iter().map(|i| PathBuf::from(&failures[*i].path)).collect();
        let mut actions = Vec::new();
        let mut follow_up = Vec::new();
        let mut taken = Vec::new();
        match &job.spec {
            Spec::Trash(_) => {
                let at_secs = now_ms() / 1000;
                platform::elevated(&Elevated::Trash(paths.clone()), owner)?;
                actions.extend(paths.into_iter().map(|path| Action::Trashed { path, at_secs, id: None }));
            }
            Spec::Delete(_) => platform::elevated(&Elevated::Delete(paths), owner)?,
            Spec::Transfer(mode, _) => {
                let pairs: Vec<Pair> = {
                    let retry = job.retry.lock();
                    picked.iter().filter_map(|i| retry.get(*i).cloned()).collect()
                };
                follow_up = self.elevate_transfer(*mode, &pairs, owner, &mut actions)?;
                taken = self.take_again(&job, &pairs);
            }
            Spec::Restore(_)
            | Spec::Apply(..)
            | Spec::Build(_)
            | Spec::Bundle { .. }
            | Spec::Unpack(_)
            | Spec::Pack(_)
            | Spec::Tidy(_)
            | Spec::Clean(..) => return Err(AppError::unsupported("다시 시도할 수 없는 일입니다")),
        }
        remove_at(&mut job.retry.lock(), &picked);
        remove_at(&mut job.view.lock().failures, &picked);
        if job.view.lock().failures.is_empty() {
            self.jobs.lock().remove(&id);
        }
        self.record(label(job.kind), actions);
        self.publish();
        if follow_up.is_empty() {
            self.give_back(&taken, &job);
        } else {
            let window = job.window.lock().clone();
            self.launch(&window, job.kind, Spec::Transfer(Mode::Move, follow_up), taken);
        }
        Ok(())
    }

    /// 다른 디스크로 옮길 때는 관리자 권한으로 복사만 하고, 확인과 원본 삭제는 늘 하던 대로 한다.
    /// 그렇게 이어서 할 일을 돌려준다.
    fn elevate_transfer(
        &self,
        mode: Mode,
        pairs: &[Pair],
        owner: isize,
        actions: &mut Vec<Action>,
    ) -> Result<Vec<Pair>> {
        let route = |pair: &Pair| (pair.from.clone(), pair.target());
        let moved = |(from, to): (PathBuf, PathBuf)| Action::Moved { from, to };
        let (copied, new): (Vec<&Pair>, Vec<&Pair>) = pairs.iter().partition(|p| p.finish);
        if !copied.is_empty() {
            for pair in &copied {
                transfer::verify(&pair.from, &pair.target(), &mut |_| true)?;
            }
            platform::elevated(&Elevated::Delete(copied.iter().map(|p| p.from.clone()).collect()), owner)?;
            actions.extend(copied.into_iter().map(route).map(moved));
        }
        if mode == Mode::Copy {
            let routes: Vec<_> = new.into_iter().map(route).collect();
            if !routes.is_empty() {
                platform::elevated(&Elevated::Copy(routes.clone()), owner)?;
                actions.extend(routes.into_iter().map(|(_, to)| Action::Created(to)));
            }
            return Ok(Vec::new());
        }
        let (same, across): (Vec<_>, Vec<_>) = new
            .into_iter()
            .map(route)
            .partition(|(from, to)| self.volumes.of(from) == self.volumes.of(to.parent().unwrap_or(to)));
        if !same.is_empty() {
            platform::elevated(&Elevated::Move(same.clone()), owner)?;
            actions.extend(same.into_iter().map(moved));
        }
        if !across.is_empty() {
            platform::elevated(&Elevated::Copy(across.clone()), owner)?;
        }
        Ok(across.into_iter().map(|(from, to)| Pair { from, to: Target::Exactly(to), finish: true }).collect())
    }

    pub(super) fn start(self: &Arc<Self>, window: &str, spec: Spec) -> u64 {
        self.start_as(window, spec.kind(), spec)
    }

    fn start_as(self: &Arc<Self>, window: &str, kind: JobKind, spec: Spec) -> u64 {
        self.launch(window, kind, spec, Vec::new())
    }

    fn volumes_of<'a>(&self, paths: impl Iterator<Item = &'a PathBuf>) -> Vec<Volume> {
        let mut volumes = Vec::new();
        for volume in paths.map(|path| self.volumes.of(path)) {
            if !volumes.contains(&volume) {
                volumes.push(volume);
            }
        }
        volumes
    }

    fn launch(self: &Arc<Self>, window: &str, kind: JobKind, spec: Spec, shelved: Vec<Held>) -> u64 {
        let id = self.number();
        let mut volumes: Vec<Volume> = Vec::new();
        let mut dest = None;
        let (count, first) = match &spec {
            Spec::Transfer(_, pairs) => {
                for pair in pairs {
                    let dir = match &pair.to {
                        Target::Into(dir) => dir.as_path(),
                        Target::Exactly(to) => to.parent().unwrap_or(to),
                    };
                    dest = Some(paths::display(dir));
                    for volume in [self.volumes.of(&pair.from), self.volumes.of(dir)] {
                        if !volumes.contains(&volume) {
                            volumes.push(volume);
                        }
                    }
                }
                (pairs.len(), pairs.first().map(|p| paths::file_name(&p.from)))
            }
            Spec::Trash(list) | Spec::Delete(list) => (list.len(), list.first().map(|p| paths::file_name(p))),
            Spec::Restore(ids) => (ids.len(), None),
            Spec::Apply(step, pairs) => (step.actions.len() + pairs.len(), Some(step.label.clone())),
            Spec::Build(order) => {
                // 앱 여러 개를 함께 만들면 메모리가 모자라기 쉽다. 없는 디스크를 같이 쓰는 것으로 쳐서 하나씩 하게 한다.
                volumes.push(Volume { root: PathBuf::new(), id: "build".into() });
                (1, Some(order.project.name.clone()))
            }
            Spec::Bundle { project, dest: to, .. } => {
                dest = Some(paths::display(to));
                volumes = vec![self.volumes.of(project), self.volumes.of(to)];
                (1, Some(paths::file_name(project)))
            }
            Spec::Unpack(list) => {
                dest = list.first().map(|one| paths::display(&one.dest));
                volumes = self.volumes_of(list.iter().flat_map(|one| [&one.zip, &one.dest]));
                (list.len(), list.first().map(|one| paths::file_name(&one.zip)))
            }
            Spec::Pack(order) => {
                dest = Some(paths::display(&order.dest));
                volumes = self.volumes_of(order.items.iter().chain([&order.dest]));
                (order.items.len(), order.items.first().map(|item| paths::file_name(item)))
            }
            Spec::Tidy(steps) => {
                volumes.push(self.volumes.of(&steps.root));
                (1, Some(paths::file_name(&steps.root)))
            }
            Spec::Clean(scan, ids) => {
                volumes.push(self.volumes.of(scan.root()));
                (ids.len(), None)
            }
        };
        let build = match &spec {
            Spec::Build(order) => Some(BuildProgress {
                project: order.project.path.clone(),
                goal: order.goal,
                since: now_ms(),
                line: String::new(),
                trouble: None,
                caution: None,
            }),
            _ => None,
        };
        let view = JobView {
            id,
            kind,
            phase: JobPhase::Preparing,
            window: window.to_string(),
            count: count as u32,
            first_name: first.unwrap_or_default(),
            dest,
            files_done: 0,
            files_total: 0,
            progress: 0.0,
            eta_secs: None,
            verifying: false,
            conflicts: Vec::new(),
            failures: Vec::new(),
            results: Vec::new(),
            links: 0,
            build,
            cleaned: None,
        };
        let left = Mutex::new(shelved.iter().map(|held| held.path().into()).collect());
        let job = Arc::new(Job {
            id,
            kind,
            spec,
            volumes,
            window: Mutex::new(window.to_string()),
            view: Mutex::new(view),
            meter: Mutex::new(Meter { total: 0, done: 0, speed: 0.0, sample: (Instant::now(), 0) }),
            control: Mutex::default(),
            changed: Condvar::new(),
            ticket: AtomicU64::new(0),
            retry: Mutex::default(),
            undone: Mutex::default(),
            again: Mutex::default(),
            shelved,
            left,
            interrupted: AtomicBool::new(false),
            recheck: AtomicU64::new(0),
            log: Mutex::default(),
        });
        {
            let mut jobs = self.jobs.lock();
            // 문제없이 끝난 예전 작업은 치운다. 빌드는 오래 걸려서, 만든 것을 볼 때까지 남겨 둔다.
            jobs.retain(|_, job| {
                let view = job.view.lock();
                let is_over = matches!(view.phase, JobPhase::Done | JobPhase::Cancelled);
                !is_over || !view.failures.is_empty() || view.build.is_some()
            });
            jobs.insert(id, job.clone());
        }
        let engine = self.clone();
        thread::Builder::new()
            .name(format!("job-{id}"))
            .spawn(move || engine.run(&job))
            .expect("파일 작업 스레드를 만들지 못했습니다");
        id
    }

    // ── 조작 ──────────────────────────────────────────────────

    /// 하는 동안에는 못 한 것을 빼고 돌려준다. 수천 개가 되기도 하는데, 화면은 다 끝난 다음에만 본다.
    pub fn jobs(&self) -> Vec<JobView> {
        let shown = |job: &Arc<Job>| {
            let mut view = job.view.lock();
            if matches!(view.phase, JobPhase::Done | JobPhase::Cancelled) {
                return view.clone();
            }
            let failures = std::mem::take(&mut view.failures);
            let copy = view.clone();
            view.failures = failures;
            copy
        };
        self.jobs.lock().values().map(shown).collect()
    }

    pub fn busy(&self) -> bool {
        self.jobs().iter().any(|job| !matches!(job.phase, JobPhase::Done | JobPhase::Cancelled))
    }

    /// 이 폴더 안의 것을 아직 옮기거나 지우는 중인지
    pub fn uses(&self, dir: &Path) -> bool {
        let jobs: Vec<_> = self.jobs.lock().values().cloned().collect();
        let mut going = jobs.iter().filter(|job| !job.is_over());
        going.any(|job| job.spec.paths().iter().any(|path| paths::is_inside(path, dir))) || self.surveys.uses(dir)
    }

    /// 다시 시도하거나 되돌릴 때 건드릴 자리
    pub fn retry_paths(&self, id: u64) -> Vec<PathBuf> {
        self.jobs.lock().get(&id).map(|job| job.spec.changed()).unwrap_or_default()
    }

    pub fn undo_paths(&self) -> Vec<PathBuf> {
        self.history.lock().next_undo().map(step_paths).unwrap_or_default()
    }

    pub fn redo_paths(&self) -> Vec<PathBuf> {
        self.history.lock().next_redo().map(step_paths).unwrap_or_default()
    }

    pub fn pause(&self, id: u64, paused: bool) {
        self.control(id, |control| control.paused = paused);
    }

    pub fn cancel(&self, id: u64) {
        self.control(id, |control| control.cancelled = true);
    }

    pub fn cancel_all(&self) {
        let ids: Vec<u64> = self.jobs.lock().keys().copied().collect();
        ids.into_iter().for_each(|id| self.cancel(id));
    }

    pub fn decide(&self, id: u64, decisions: Vec<Decision>) {
        self.control(id, |control| control.decisions = Some(decisions));
    }

    /// 빌드 도구가 적은 것을 `from`번째 줄부터 돌려준다. 치운 작업이면 없다.
    pub fn build_log(&self, id: u64, from: u64) -> Option<BuildLog> {
        let job = self.jobs.lock().get(&id).cloned()?;
        let log = job.log.lock().since(from);
        Some(log)
    }

    /// 끝난 작업을 목록에서 치운다.
    pub fn dismiss(&self, id: u64) {
        let removed = {
            let mut jobs = self.jobs.lock();
            jobs.get(&id).is_some_and(|job| job.is_over()) && jobs.remove(&id).is_some()
        };
        if removed {
            self.publish();
        }
    }

    /// 창이 닫히면 그 창이 보여 주던 작업을 다른 창에 넘긴다.
    pub fn hand_over(&self, from: &str, to: &str) {
        for job in self.jobs.lock().values() {
            let mut window = job.window.lock();
            if *window == from {
                *window = to.to_string();
                job.view.lock().window = to.to_string();
            }
        }
        self.publish();
    }

    pub fn history(&self) -> HistoryState {
        self.history.lock().state()
    }

    /// 바로 끝난 일을 실행 취소 목록에 적는다.
    pub fn record(&self, label: &str, actions: Vec<Action>) {
        self.after(&actions);
        self.history.lock().record(Step { id: self.number(), label: label.to_string(), actions });
        self.publish_history();
    }

    // ── 모아 두기 ─────────────────────────────────────────────

    pub fn shelf(&self) -> Vec<Entry> {
        self.shelf.entries()
    }

    /// 담고, 새로 담은 수를 돌려준다.
    pub fn shelve(&self, list: &[PathBuf]) -> Result<usize> {
        if let Some(disk) = list.iter().find(|path| paths::is_root(path)) {
            return Err(AppError::unsupported("디스크 전체는 모아 둘 수 없습니다").at(disk));
        }
        let entries = list.iter().map(|path| listing::entry(path).at(path)).collect::<Result<_>>()?;
        let added = self.shelf.add(entries)?;
        if added > 0 {
            self.publish_shelf();
        }
        Ok(added)
    }

    pub fn unshelve(&self, list: &[PathBuf]) {
        if self.shelf.remove(list) {
            self.publish_shelf();
        }
    }

    /// 앱 밖에서 지워지거나 바뀐 것을 알아본다. `open`은 지금 들여다봐도 되는 자리인지 알려 준다.
    pub fn check_shelf(&self, open: &mut dyn FnMut(&Path) -> bool) {
        if self.shelf.check(open) {
            self.publish_shelf();
        }
    }

    /// 모아 둔 것에서 가져오다가 실패해 다시 담겨 있는 것을 꺼낸다.
    fn take_again(&self, job: &Job, pairs: &[Pair]) -> Vec<Held> {
        if job.shelved.is_empty() || pairs.is_empty() {
            return Vec::new();
        }
        let taken = self.shelf.take_with(&pairs.iter().map(|pair| pair.from.clone()).collect::<Vec<_>>());
        self.publish_shelf();
        taken
    }

    /// 다 가져가지 못한 것을 다시 담는다.
    fn give_back(&self, taken: &[Held], job: &Job) {
        if taken.is_empty() {
            return;
        }
        let mut left = std::mem::take(&mut *job.left.lock());
        left.extend(job.retry.lock().iter().map(|pair| pair.from.clone()));
        self.shelf.settle(taken, &left);
        self.publish_shelf();
    }

    fn publish_shelf(&self) {
        if let Ok(text) = serde_json::to_string(&self.shelf.to_save()) {
            let _ = self.store.set(SHELF, &text);
        }
        (self.emit)(CoreEvent::Shelf(self.shelf()));
    }

    pub fn watcher(&self) -> &DirWatcher {
        &self.watcher
    }

    /// 돌려준 것이 살아 있는 동안 그 폴더 안을 들여다보지 않는다. Windows는 누가 보고 있는 폴더를 옮기지 못하게 한다.
    pub(super) fn release(&self, dir: &Path) -> (watch::Released<'_>, Vec<survey::Released>) {
        (self.watcher.release(dir), self.surveys.release(dir))
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    /// 디스크가 느린 컴퓨터에서는 큰 파일을 옮기고 확인하는 데 1분 가까이 걸린다.
    #[cfg(test)]
    pub fn wait(&self, id: u64) -> JobView {
        let started = Instant::now();
        loop {
            let view = self.jobs().into_iter().find(|job| job.id == id).expect("없는 작업");
            if matches!(view.phase, JobPhase::Done | JobPhase::Cancelled) {
                return view;
            }
            assert!(started.elapsed() < Duration::from_secs(180), "끝나지 않는 작업: {view:?}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    fn control(&self, id: u64, change: impl FnOnce(&mut Control)) {
        let Some(job) = self.jobs.lock().get(&id).cloned() else { return };
        change(&mut job.control.lock());
        job.changed.notify_all();
        self.turn.1.notify_all();
    }

    // ── 알림 ──────────────────────────────────────────────────

    fn publish(&self) {
        // 여러 스레드가 함께 알려도 마지막에 보낸 것이 가장 새로운 상태가 되게 한다.
        let mut last = self.publishing.lock();
        *last = Instant::now();
        (self.emit)(CoreEvent::Jobs(self.jobs()));
    }

    /// 방금 알렸으면 이번에는 넘어가고 거짓을 돌려준다.
    fn publish_soon(&self) -> bool {
        let due = self.publishing.try_lock().is_some_and(|last| last.elapsed() >= TICK);
        if due {
            self.publish();
        }
        due
    }

    fn publish_history(&self) {
        (self.emit)(CoreEvent::History(self.history()));
    }

    pub(super) fn phase(&self, job: &Job, phase: JobPhase) {
        let changed = std::mem::replace(&mut job.view.lock().phase, phase) != phase;
        if changed {
            self.turn.1.notify_all();
            self.publish();
        }
    }

    pub(super) fn progress(&self, job: &Job, done: u64) {
        {
            let mut meter = job.meter.lock();
            meter.done = done.min(meter.total);
            let (at, before) = meter.sample;
            let elapsed = at.elapsed();
            if elapsed >= Duration::from_millis(500) {
                let now = meter.done.saturating_sub(before) as f64 / elapsed.as_secs_f64();
                meter.speed = if meter.speed == 0.0 { now } else { meter.speed * 0.7 + now * 0.3 };
                meter.sample = (Instant::now(), meter.done);
            }
            let mut view = job.view.lock();
            view.progress = if meter.total == 0 { 0.0 } else { meter.done as f64 / meter.total as f64 };
            view.eta_secs =
                (meter.speed > 0.0).then(|| ((meter.total - meter.done) as f64 / meter.speed).ceil() as u64);
        }
        self.publish_soon();
    }

    // ── 실행 ──────────────────────────────────────────────────

    fn run(self: Arc<Self>, job: &Arc<Job>) {
        self.publish();
        let mut actions = Vec::new();
        let result = guarded(|| self.work(job, &mut actions)).unwrap_or_else(|error| {
            self.give_up(job, &actions, &error);
            Err(Flow::Cancelled)
        });
        let is_done = result.is_ok();
        // 마무리하다가 멈추어도 작업은 끝난 것이다. 하는 중으로 남으면 앱을 닫지도 업데이트하지도 못한다.
        let _ = guarded(|| self.settle(job, actions, is_done));
        self.phase(job, if is_done { JobPhase::Done } else { JobPhase::Cancelled });
    }

    /// 뜻밖의 문제로 멈췄다. 거기까지 한 것은 되돌릴 수 있게 두고, 남은 것은 다시 시도할 수 있게 적는다.
    fn give_up(&self, job: &Job, actions: &[Action], error: &AppError) {
        let told: HashSet<PathBuf> = job.view.lock().failures.iter().map(|f| PathBuf::from(&f.path)).collect();
        let over: HashSet<&Path> = actions.iter().filter_map(place_of).collect();
        match &job.spec {
            Spec::Transfer(_, pairs) => {
                for pair in pairs.iter().filter(|pair| !told.contains(&pair.from) && !over.contains(&*pair.target())) {
                    self.fail(job, &pair.from, error.clone());
                    job.retry.lock().push(pair.clone());
                }
            }
            Spec::Trash(list) | Spec::Delete(list) => {
                for path in list.iter().filter(|path| !told.contains(*path) && paths::exists(path)) {
                    self.fail(job, path, error.clone());
                }
            }
            spec => {
                let path = spec.paths().into_iter().next().unwrap_or_default();
                self.fail(job, &path, error.clone());
            }
        }
    }

    fn work(&self, job: &Arc<Job>, actions: &mut Vec<Action>) -> Result<(), Flow> {
        match &job.spec {
            Spec::Transfer(mode, pairs) => self.run_transfer(job, *mode, pairs, actions),
            Spec::Trash(paths) => self.run_each(
                job,
                paths,
                |path| {
                    let _released = self.release(path);
                    transfer::trash(path)
                },
                actions,
            ),
            Spec::Delete(paths) => self.run_delete(job, paths),
            Spec::Restore(ids) => self.run_restore(job, ids, actions),
            Spec::Apply(step, pairs) => self.run_apply(job, step, pairs, actions),
            Spec::Build(order) => self.run_build(job, order),
            Spec::Bundle { project, dest, extras } => self.run_bundle(job, project, dest, *extras, actions),
            Spec::Unpack(list) => self.run_unpack(job, list, actions),
            Spec::Pack(order) => self.run_pack(job, order, actions),
            Spec::Tidy(steps) => self.run_tidy(job, steps, actions),
            Spec::Clean(scan, ids) => self.run_clean(job, scan, ids, actions),
        }
    }

    /// 한 일을 되돌릴 수 있게 적고, 바뀐 것을 알린다.
    fn settle(&self, job: &Job, actions: Vec<Action>, is_done: bool) {
        let mut results = actions.iter().filter_map(|action| match action {
            Action::Created(path) | Action::FolderMade(path) | Action::Moved { to: path, .. } => Some(path.as_path()),
            _ => None,
        });
        // 빌드가 만든 것은 빌드 도구가 한 일이라 되돌릴 일로 적지 않는다. 결과만 이미 적어 두었다.
        // 정리한 것은 폴더 전체라서 따로 가리킬 것이 없다. 그것을 되돌린 것도 마찬가지다.
        let of_tidy = matches!(&job.spec, Spec::Apply(step, _) if step.label == label(JobKind::Tidy));
        if !of_tidy && !matches!(job.kind, JobKind::Build | JobKind::Tidy) {
            // 화면이 골라 줄 것은 한 폴더의 것뿐이다. 폴더끼리 합쳤으면 그 안의 것까지 수만 개가 되기도 한다.
            let place = results.clone().next().and_then(Path::parent);
            let beside = results.by_ref().filter(|path| path.parent() == place);
            job.view.lock().results = beside.map(paths::display).collect();
        }
        self.after(&actions);
        self.touch(job);
        self.give_back(&job.shelved, job);
        {
            let mut history = self.history.lock();
            let id = job.id;
            match (&job.spec, job.kind) {
                (Spec::Apply(step, _), JobKind::Undo) => {
                    history.push_redo(Step { id, label: step.label.clone(), actions });
                }
                (Spec::Apply(step, _), _) => history.push_undo(Step { id, label: step.label.clone(), actions }),
                _ if actions.is_empty() => {}
                _ => history.record(Step { id, label: label(job.kind).to_string(), actions }),
            }
        }
        self.publish_history();
        if is_done {
            let mut view = job.view.lock();
            view.progress = 1.0;
            view.eta_secs = None;
        }
    }

    /// 옮긴 폴더를 가리키던 즐겨찾기와 열린 탭이 새 자리를 따라가게 한다.
    fn after(&self, actions: &[Action]) {
        let (mut favorites, mut shelf) = (false, false);
        let mut moved = Vec::new();
        for action in actions {
            match action {
                Action::Moved { from, to } => {
                    favorites |= self.store.relocate(from, to).unwrap_or(false);
                    shelf |= self.shelf.follow(from, to);
                    moved.push((paths::display(from), paths::display(to)));
                }
                Action::Trashed { path, .. } => shelf |= self.shelf.drop_inside(path),
                Action::FavoriteAdded(_) | Action::FavoriteRemoved(_) => favorites = true,
                _ => {}
            }
        }
        if shelf {
            self.publish_shelf();
        }
        if !moved.is_empty() {
            (self.emit)(CoreEvent::Moved(moved));
        }
        if favorites {
            if let Ok(list) = self.store.favorites() {
                (self.emit)(CoreEvent::Favorites(list));
            }
        }
        let (mut dirs, mut made) = (BTreeSet::new(), Vec::new());
        for action in actions {
            let touched = match action {
                Action::Moved { from, to } => vec![from, to],
                Action::Created(path)
                | Action::FolderMade(path)
                | Action::FolderRemoved(path)
                | Action::Trashed { path, .. } => vec![path],
                _ => vec![],
            };
            dirs.extend(touched.into_iter().filter_map(|p| p.parent()));
            if let Action::Created(path) | Action::Moved { to: path, .. } = action {
                made.push(path.as_path());
            }
        }
        self.surveys.made(&made);
        self.tell_changed(dirs);
    }

    pub(super) fn tell_changed(&self, dirs: BTreeSet<&Path>) {
        if !dirs.is_empty() {
            self.surveys.changed(&dirs);
            (self.emit)(CoreEvent::Dirs(dirs.into_iter().map(paths::display).collect()));
        }
    }

    /// 감시가 닿지 않는 네트워크 폴더도 새로 읽도록 관련된 폴더를 알린다.
    fn touch(&self, job: &Job) {
        let dirs: BTreeSet<&Path> = match &job.spec {
            Spec::Transfer(_, pairs) => pairs
                .iter()
                .flat_map(|pair| {
                    let to = match &pair.to {
                        Target::Into(dir) => Some(dir.as_path()),
                        Target::Exactly(to) => to.parent(),
                    };
                    [pair.from.parent(), to]
                })
                .flatten()
                .collect(),
            Spec::Trash(list) | Spec::Delete(list) => list.iter().filter_map(|p| p.parent()).collect(),
            _ => BTreeSet::new(),
        };
        self.tell_changed(dirs);
        use JobKind::{Clean, Redo, Restore, Tidy, Trash, Undo};
        if matches!(job.kind, Trash | Restore | Undo | Redo | Tidy | Clean) {
            self.surveys.trash_changed();
            (self.emit)(CoreEvent::Trash);
        }
    }

    pub(super) fn fail(&self, job: &Job, path: &Path, error: AppError) {
        self.fail_as(job, path, paths::file_name(path), who_uses(path, error));
    }

    /// 파일의 이름과 다른 이름으로 알린다.
    pub(super) fn fail_as(&self, job: &Job, path: &Path, name: String, error: AppError) {
        job.view.lock().failures.push(Failure { path: paths::display(path), name, error });
        self.publish_soon();
    }

    /// 일시 정지면 기다린다. 취소했으면 멈춘다.
    pub(super) fn checkpoint(&self, job: &Job) -> Result<(), Flow> {
        let mut control = job.control.lock();
        if control.paused && !control.cancelled {
            let before = job.view.lock().phase;
            MutexGuard::unlocked(&mut control, || self.phase(job, JobPhase::Paused));
            while control.paused && !control.cancelled {
                job.changed.wait(&mut control);
            }
            // 쉰 시간은 속도 계산에서 뺀다.
            {
                let mut meter = job.meter.lock();
                meter.sample = (Instant::now(), meter.done);
            }
            MutexGuard::unlocked(&mut control, || self.phase(job, before));
        }
        if control.cancelled {
            Err(Flow::Cancelled)
        } else {
            Ok(())
        }
    }

    pub(super) fn cancelled(&self, job: &Job) -> bool {
        job.control.lock().cancelled
    }

    /// 끊김과 공간 부족은 기다렸다가 같은 일을 다시 한다. 나머지 오류는 돌려준다.
    pub(super) fn persist<T>(&self, job: &Job, mut op: impl FnMut() -> Result<T>) -> Result<T, Flow> {
        loop {
            self.checkpoint(job)?;
            let error = match op() {
                Ok(value) => return Ok(value),
                Err(e) => e,
            };
            if error.code == ErrorCode::Cancelled || self.cancelled(job) {
                return Err(Flow::Cancelled);
            }
            if job.volumes.iter().any(|v| !self.volumes.alive(v)) {
                self.doubt(job);
                self.phase(job, JobPhase::Disconnected);
                while job.volumes.iter().any(|v| !self.volumes.alive(v)) {
                    self.nap(job)?;
                }
                transfer::sweep();
                self.phase(job, JobPhase::Running);
            } else if error.code == ErrorCode::DiskFull {
                // 사용자가 자리를 비우고 ‘계속’을 누를 때까지 기다린다.
                job.control.lock().paused = true;
                self.phase(job, JobPhase::DiskFull);
                let mut control = job.control.lock();
                while control.paused && !control.cancelled {
                    job.changed.wait(&mut control);
                }
                drop(control);
                self.phase(job, JobPhase::Running);
            } else {
                return Err(Flow::Failed(error));
            }
        }
    }

    /// 디스크가 빠졌으면 그 전에 확인한 복사본도 믿지 않는다. 끝에 다시 읽어 볼 만큼 남은 일도 늘린다.
    fn doubt(&self, job: &Job) {
        job.interrupted.store(true, Ordering::Relaxed);
        job.meter.lock().total += job.recheck.swap(0, Ordering::Relaxed);
    }

    fn nap(&self, job: &Job) -> Result<(), Flow> {
        let mut control = job.control.lock();
        if !control.cancelled {
            job.changed.wait_for(&mut control, Duration::from_millis(500));
        }
        if control.cancelled {
            Err(Flow::Cancelled)
        } else {
            Ok(())
        }
    }

    /// 같은 디스크를 쓰는 앞선 작업이 끝나기를 기다린다. 멈춰 둔 작업은 길을 막지 않는다.
    pub(super) fn wait_turn(&self, job: &Arc<Job>) -> Result<(), Flow> {
        let ticket = self.tickets.fetch_add(1, Ordering::Relaxed);
        job.ticket.store(ticket, Ordering::Release);
        loop {
            self.checkpoint(job)?;
            let blocked = self.jobs.lock().values().any(|other| {
                let theirs = other.ticket.load(Ordering::Acquire);
                theirs != 0
                    && theirs < ticket
                    && matches!(other.view.lock().phase, JobPhase::Waiting | JobPhase::Running)
                    && other.volumes.iter().any(|v| job.volumes.contains(v))
            });
            if !blocked {
                self.phase(job, JobPhase::Running);
                return Ok(());
            }
            self.phase(job, JobPhase::Waiting);
            let mut lock = self.turn.0.lock();
            self.turn.1.wait_for(&mut lock, Duration::from_millis(200));
        }
    }

    fn run_transfer(&self, job: &Arc<Job>, mode: Mode, pairs: &[Pair], actions: &mut Vec<Action>) -> Result<(), Flow> {
        let mut plan =
            Planner::new(mode, &*self.volumes, &|| self.cancelled(job)).build(pairs).map_err(|_| Flow::Cancelled)?;
        for (pair, error) in std::mem::take(&mut plan.failures) {
            self.fail(job, &pair.from.clone(), error);
            job.retry.lock().push(pair);
        }
        if !plan.conflicts.is_empty() {
            job.view.lock().conflicts = plan.conflicts.clone();
            self.phase(job, JobPhase::NeedsDecision);
            let decisions = {
                let mut control = job.control.lock();
                loop {
                    if control.cancelled {
                        return Err(Flow::Cancelled);
                    }
                    if let Some(decisions) = control.decisions.take() {
                        break decisions;
                    }
                    job.changed.wait(&mut control);
                }
            };
            job.view.lock().conflicts.clear();
            plan.decide(&decisions);
        }
        self.measure(job, &plan);
        if plan.writes_data() {
            self.wait_turn(job)?;
        } else {
            self.phase(job, JobPhase::Running);
        }
        for (done, item) in plan.items.iter().enumerate() {
            if let Err(flow) = self.run_item(job, item, mode, actions) {
                *job.left.lock() = plan.items[done..].iter().map(|item| item.from.clone()).collect();
                return Err(flow);
            }
        }
        job.left.lock().clear();
        Ok(())
    }

    fn measure(&self, job: &Job, plan: &Plan) {
        let mut total = 0;
        let mut files = 0;
        for item in &plan.items {
            for node in &item.nodes {
                total += weight(node, item.across);
                files += u64::from(node.kind != NodeKind::Dir);
            }
        }
        self.expect(job, files, total);
    }

    /// 할 일의 양을 적어 둔다. `files`는 화면에 보이고 `total`로는 진행률을 센다.
    pub(super) fn expect(&self, job: &Job, files: u64, total: u64) {
        job.view.lock().files_total = files;
        let mut meter = job.meter.lock();
        meter.total = total;
        meter.sample = (Instant::now(), 0);
    }

    fn run_item(&self, job: &Job, item: &Item, mode: Mode, actions: &mut Vec<Action>) -> Result<(), Flow> {
        let _released = (mode == Mode::Move).then(|| self.release(&item.from));
        job.interrupted.store(false, Ordering::Relaxed);
        let files = item.nodes.iter().filter(|node| mode == Mode::Move && node.kind == NodeKind::File);
        job.recheck.store(files.map(|node| node.size).sum(), Ordering::Relaxed);
        let fresh = !paths::exists(&item.to);
        let mut log: Vec<Action> = Vec::new();
        // 다른 디스크로 옮길 때: 복사를 마쳐 이제 지워도 되는 원본
        let mut copied: Vec<(&Node, transfer::Stamp)> = Vec::new();
        let mut links: Vec<&Node> = Vec::new();
        let mut new_dirs: Vec<&Node> = Vec::new();
        // 새로 만든 폴더 가운데 맨 위의 것
        let mut new_tops: Vec<&Node> = Vec::new();
        // 만들지 못한 폴더. 안의 파일은 시도하지 않는다
        let mut broken: Vec<&Path> = Vec::new();
        let mut complete = true;

        for node in &item.nodes {
            let before = job.meter.lock().done;
            let share = weight(node, item.across);
            if broken.iter().any(|dir| node.from.starts_with(dir)) {
                self.progress(job, before + share);
                continue;
            }
            let inside_new = new_tops.iter().any(|dir| node.to.starts_with(&dir.to));
            let mut tick = |done: u64| {
                job.view.lock().verifying = item.across && done > node.size;
                self.progress(job, before + done);
                self.checkpoint(job).is_ok()
            };
            let outcome = self.persist(job, || match node.kind {
                NodeKind::Dir => {
                    if node.to.is_dir() {
                        return Ok(None);
                    }
                    platform::create_dir_like(&node.from, &node.to).at(&node.to)?;
                    Ok(Some(Action::Created(node.to.clone())))
                }
                NodeKind::Rename => {
                    log.extend(transfer::settle(&node.from, &node.to, node.replace)?);
                    Ok(Some(Action::Moved { from: node.from.clone(), to: node.to.clone() }))
                }
                NodeKind::Link => {
                    platform::copy_link(&node.from, &node.to).at(&node.from)?;
                    links.push(node);
                    Ok(Some(Action::Created(node.to.clone())))
                }
                NodeKind::File => {
                    let stamp = transfer::stamp(&node.from)?;
                    log.extend(transfer::copy_file(&node.from, &node.to, node.replace, item.across, &mut tick)?);
                    copied.push((node, stamp));
                    Ok(Some(Action::Created(node.to.clone())))
                }
                NodeKind::Finish => {
                    transfer::finish_move(&node.from, &node.to, &mut tick)?;
                    Ok(Some(Action::Moved { from: node.from.clone(), to: node.to.clone() }))
                }
            });
            // 파일 수를 세기 전에 끈다. 다 센 다음의 ‘확인 중’은 모두 다시 읽어 보는 때뿐이다.
            job.view.lock().verifying = false;
            match outcome {
                Ok(done) => {
                    if let Some(done) = done {
                        if node.kind == NodeKind::Dir {
                            new_dirs.push(node);
                            if !inside_new {
                                new_tops.push(node);
                            }
                        }
                        // 새로 만든 폴더 안의 것은 그 폴더 하나로 되돌릴 수 있다.
                        if !inside_new || matches!(done, Action::Moved { .. }) {
                            log.push(done);
                        }
                    }
                    if node.kind != NodeKind::Dir {
                        job.view.lock().files_done += 1;
                    }
                }
                Err(Flow::Failed(error)) => {
                    complete = false;
                    if node.kind == NodeKind::Dir {
                        broken.push(&node.from);
                    }
                    self.fail(job, &node.from, error);
                    job.retry.lock().push(Pair {
                        from: node.from.clone(),
                        to: Target::Exactly(node.to.clone()),
                        finish: node.kind == NodeKind::Finish,
                    });
                }
                Err(Flow::Cancelled) => {
                    if item.across {
                        // 원본이 모두 그대로 있으므로 만들던 복사본만 치운다.
                        let made: Vec<&Node> = copied.iter().map(|(node, _)| *node).chain(links).collect();
                        self.roll_back(&made, &new_dirs, &log);
                    } else {
                        actions.append(&mut log);
                    }
                    return Err(Flow::Cancelled);
                }
            }
            self.progress(job, before + share);
        }

        for dir in new_dirs.iter().rev() {
            let _ = platform::copy_times(&dir.from, &dir.to);
        }
        if mode == Mode::Copy {
            actions.append(&mut log);
            return Ok(());
        }

        let doubts = match self.make_sure(job, &copied) {
            Ok(doubts) => doubts,
            Err(flow) => {
                let made: Vec<&Node> = copied.iter().map(|(node, _)| *node).chain(links).collect();
                self.roll_back(&made, &new_dirs, &log);
                return Err(flow);
            }
        };
        let mut removed: Vec<&Node> = Vec::new();
        for ((node, stamp), doubt) in copied.into_iter().zip(doubts) {
            let result = match (doubt, transfer::stamp(&node.from)) {
                (Some(error), _) | (None, Err(error)) => Err(error),
                (None, Ok(now)) if now != stamp => {
                    Err(AppError::new(ErrorCode::VerifyFailed, "옮기는 동안 원본이 바뀌어 그대로 두었습니다")
                        .at(&node.from))
                }
                (None, Ok(_)) => platform::remove_file(&node.from).at(&node.from),
            };
            match result {
                Ok(()) => removed.push(node),
                Err(error) => {
                    complete = false;
                    self.fail(job, &node.from, error);
                    job.retry.lock().push(Pair {
                        from: node.from.clone(),
                        to: Target::Exactly(node.to.clone()),
                        finish: true,
                    });
                }
            }
        }
        for node in item.nodes.iter().rev() {
            match node.kind {
                NodeKind::Link if item.across => {
                    let _ = platform::remove_file(&node.from);
                }
                // 비어 있을 때만 지워진다.
                NodeKind::Dir => {
                    let _ = platform::remove_dir(&node.from);
                }
                _ => {}
            }
        }
        if !item.across {
            actions.append(&mut log);
        } else if complete && fresh {
            actions.push(Action::Moved { from: item.from.clone(), to: item.to.clone() });
        } else {
            // 일부만 옮겼으면 옮긴 파일마다 적는다. 원본이 남은 복사본은 적지 않는다.
            actions.extend(log.into_iter().filter(|a| match a {
                Action::Trashed { .. } | Action::Moved { .. } => true,
                Action::Created(path) => new_tops.iter().any(|dir| dir.to == *path),
                _ => false,
            }));
            actions.extend(removed.iter().map(|n| Action::Moved { from: n.from.clone(), to: n.to.clone() }));
        }
        Ok(())
    }

    /// 원본을 지워도 되는지 본다. 지우면 안 되는 것은 그 자리에 이유를 돌려준다.
    /// 여기까지는 원본이 모두 그대로라서 그만두면 처음으로 돌아갈 수 있다.
    fn make_sure(&self, job: &Job, copied: &[(&Node, transfer::Stamp)]) -> Result<Vec<Option<AppError>>, Flow> {
        let Some((last, _)) = copied.last() else { return Ok(Vec::new()) };
        // 전원이 꺼져도 남도록 디스크에 모두 쓰게 한다. 다 썼는지 알 수 없으면 다시 읽어 본다.
        match self.persist(job, || platform::flush(&last.to).at(&last.to)) {
            Err(Flow::Failed(_)) => self.doubt(job),
            flushed => flushed?,
        }
        if !job.interrupted.load(Ordering::Relaxed) {
            return Ok(copied.iter().map(|_| None).collect());
        }
        job.view.lock().verifying = true;
        let doubts = copied.iter().map(|(node, _)| {
            let before = job.meter.lock().done;
            let mut tick = |done: u64| {
                self.progress(job, before + done);
                self.checkpoint(job).is_ok()
            };
            match self.persist(job, || transfer::verify(&node.from, &node.to, &mut tick)) {
                Ok(()) => Ok(None),
                Err(Flow::Failed(error)) => Ok(Some(error)),
                Err(flow) => Err(flow),
            }
        });
        let doubts = doubts.collect();
        job.view.lock().verifying = false;
        doubts
    }

    fn roll_back(&self, made: &[&Node], new_dirs: &[&Node], log: &[Action]) {
        for node in made {
            if paths::exists(&node.from) {
                let _ = platform::remove_file(&node.to);
            }
        }
        for dir in new_dirs.iter().rev() {
            let _ = platform::remove_dir(&dir.to);
        }
        let mut bin = Bin::default();
        for action in log.iter().filter(|a| matches!(a, Action::Trashed { .. })) {
            let _ = transfer::restore(action, &mut bin);
        }
    }

    fn run_each(
        &self,
        job: &Job,
        paths: &[PathBuf],
        mut op: impl FnMut(&Path) -> Result<Action>,
        actions: &mut Vec<Action>,
    ) -> Result<(), Flow> {
        self.begin(job, paths.len() as u64);
        for path in paths {
            let done = self.persist(job, || op(path));
            self.step(job, done.is_ok());
            match done {
                Ok(action) => actions.push(action),
                Err(Flow::Failed(error)) => self.fail(job, path, error),
                Err(Flow::Cancelled) => return Err(Flow::Cancelled),
            }
        }
        Ok(())
    }

    fn run_delete(&self, job: &Job, paths: &[PathBuf]) -> Result<(), Flow> {
        self.begin(job, paths.iter().map(|p| transfer::count_files(p)).sum());
        for path in paths {
            let _released = self.release(path);
            let result = transfer::delete(path, &mut || {
                self.step(job, true);
                self.checkpoint(job).is_ok()
            });
            match result {
                Ok(()) if self.shelf.drop_inside(path) => self.publish_shelf(),
                Ok(()) => {}
                Err(e) if e.code == ErrorCode::Cancelled => return Err(Flow::Cancelled),
                Err(e) => self.fail(job, path, e),
            }
        }
        Ok(())
    }

    fn run_restore(&self, job: &Job, ids: &[String], actions: &mut Vec<Action>) -> Result<(), Flow> {
        self.begin(job, ids.len() as u64);
        let mut items: HashMap<String, trash::TrashItem> = match platform::trash_items() {
            Ok(items) => items.into_iter().map(|item| (item.id.to_string_lossy().into_owned(), item)).collect(),
            Err(e) => {
                self.fail(job, Path::new(""), e);
                return Ok(());
            }
        };
        for id in ids {
            self.checkpoint(job)?;
            if let Some(item) = items.remove(id) {
                let path = item.original_path();
                let restored = transfer::restore_item(item);
                self.step(job, restored.is_ok());
                match restored {
                    Ok(path) => actions.push(Action::Created(path)),
                    Err(e) => self.fail(job, &path, e),
                }
            } else {
                self.step(job, false);
            }
        }
        Ok(())
    }

    /// 적어 둔 일을 거꾸로 되돌리고, 그것을 다시 되돌릴 일을 적는다.
    fn run_apply(&self, job: &Arc<Job>, step: &Step, pairs: &[Pair], actions: &mut Vec<Action>) -> Result<(), Flow> {
        self.begin(job, (step.actions.len() + pairs.len()) as u64);
        let alone = step.actions.len() == 1;
        for pair in pairs {
            if let Some(error) = self.pass(job, || self.move_back(job, pair, actions))? {
                self.fail(job, &pair.from, error);
                job.retry.lock().push(pair.clone());
            }
        }
        job.undone.lock().clone_from(&step.actions);
        // 바꾸기를 되돌릴 때는 같은 자리의 새 파일과 예전 파일이 함께 휴지통을 지난다.
        let twice = step.actions.iter().filter_map(|action| match action {
            Action::Trashed { path, .. } => Some(path.as_path()),
            _ => None,
        });
        let mut bin = (Bin::default(), twice.collect());
        for (index, action) in step.actions.iter().enumerate().rev() {
            if let Some(error) = self.pass(job, || self.revert(job, action, alone, &mut bin, actions))? {
                let path = error.path.clone().unwrap_or_default();
                self.fail(job, Path::new(&path), error);
            } else {
                job.undone.lock().remove(index);
            }
        }
        Ok(())
    }

    /// 하나를 되돌리고, 하지 못했으면 까닭을 돌려준다. 폴더 하나에 든 파일이 몇 개든 하나로 센다.
    fn pass(&self, job: &Job, work: impl FnOnce() -> Result<(), Flow>) -> Result<Option<AppError>, Flow> {
        self.checkpoint(job)?;
        let count = || {
            let view = job.view.lock();
            (view.failures.len(), view.files_done)
        };
        let (failed, done) = count();
        let error = match work() {
            Err(Flow::Failed(error)) => Some(error),
            worked => worked.map(|()| None)?,
        };
        let is_done = error.is_none() && count().0 == failed;
        if is_done {
            job.view.lock().files_done = done;
        }
        self.step(job, is_done);
        Ok(error)
    }

    /// 옮겼던 것을 제자리로 옮긴다. 안의 파일 하나가 옮겨지지 않으면 그것만 실패로 적고 나머지를 옮긴다.
    fn move_back(&self, job: &Arc<Job>, pair: &Pair, actions: &mut Vec<Action>) -> Result<(), Flow> {
        let plan = Planner::new(Mode::Move, &*self.volumes, &|| self.cancelled(job))
            .build(std::slice::from_ref(pair))
            .map_err(|_| Flow::Cancelled)?;
        if let Some((_, error)) = plan.failures.into_iter().next() {
            return Err(Flow::Failed(error));
        }
        if plan.items.iter().any(|item| item.across) {
            let plan = Plan { items: plan.items.clone(), ..Default::default() };
            self.measure(job, &plan);
        }
        for item in &plan.items {
            self.run_item(job, item, Mode::Move, actions)?;
        }
        Ok(())
    }

    fn revert(
        &self,
        job: &Arc<Job>,
        action: &Action,
        alone: bool,
        (bin, twice): &mut (Bin, HashSet<&Path>),
        actions: &mut Vec<Action>,
    ) -> Result<(), Flow> {
        match action {
            Action::Moved { from, to } => {
                // 자리에 다른 것이 생겼으면 덮어쓰지 않고 그대로 둔다. 대소문자만 다른 것은 같은 파일이다.
                if paths::exists(from) && !paths::same(from, to) {
                    let error = AppError::new(ErrorCode::AlreadyExists, "원래 자리에 같은 이름이 있습니다");
                    return Err(Flow::Failed(error.at(from)));
                }
                if let Some(dir) = from.parent() {
                    std::fs::create_dir_all(dir).at(dir).map_err(Flow::Failed)?;
                }
                if paths::same(from, to) {
                    platform::rename(to, from).at(to).map_err(Flow::Failed)?;
                    actions.push(Action::Moved { from: to.clone(), to: from.clone() });
                    return Ok(());
                }
                let pair = Pair { from: to.clone(), to: Target::Exactly(from.clone()), finish: false };
                self.move_back(job, &pair, actions)
            }
            Action::Created(path) => {
                if paths::exists(path) {
                    let _released = self.release(path);
                    let trash = if twice.contains(path.as_path()) { transfer::trash_exactly } else { transfer::trash };
                    actions.push(trash(path).map_err(Flow::Failed)?);
                }
                Ok(())
            }
            Action::FolderMade(path) => {
                let _released = self.release(path);
                // 폴더만 새로 만든 일이면, 그사이에 넣은 것이 있어도 폴더째 휴지통으로 보낸다.
                // 파일을 옮겨 담느라 만든 것이면, 되돌리지 못했거나 나중에 넣은 파일이 남아 있을 때 폴더도 남긴다.
                if platform::remove_dir(path).is_ok() {
                    actions.push(Action::FolderRemoved(path.clone()));
                } else if alone && paths::exists(path) {
                    actions.push(transfer::trash(path).map_err(Flow::Failed)?);
                }
                Ok(())
            }
            Action::FolderRemoved(path) => {
                std::fs::create_dir(path).at(path).map_err(Flow::Failed)?;
                actions.push(Action::FolderMade(path.clone()));
                Ok(())
            }
            Action::Trashed { .. } => {
                actions.push(Action::Created(transfer::restore(action, bin).map_err(Flow::Failed)?));
                Ok(())
            }
            Action::FavoriteRemoved(removed) => {
                let label = removed.label.as_deref();
                self.store
                    .add_favorite(&removed.path, removed.is_dir, label, Some(removed.position))
                    .map_err(Flow::Failed)?;
                actions.push(Action::FavoriteAdded(removed.path.clone()));
                Ok(())
            }
            Action::FavoriteAdded(path) => {
                let id = self.store.favorite_id(path).map_err(Flow::Failed)?;
                if let Some(id) = id {
                    if let Some(removed) = self.store.remove_favorite(id).map_err(Flow::Failed)? {
                        actions.push(Action::FavoriteRemoved(removed));
                    }
                }
                Ok(())
            }
        }
    }

    // ── 프로젝트 ──────────────────────────────────────────────

    fn run_build(&self, job: &Arc<Job>, order: &Order) -> Result<(), Flow> {
        self.wait_turn(job)?;
        let note = |change: &dyn Fn(&mut BuildProgress)| job.view.lock().build.iter_mut().for_each(change);
        note(&|build| build.since = now_ms());
        self.publish();
        let started = SystemTime::now();
        // 빌드 도구는 몇 줄을 한꺼번에 적고 한참 조용하기도 하다. 마지막에 적은 줄까지 알린다.
        let untold = Cell::new(false);
        let is_cancelled = || {
            if untold.get() {
                untold.set(!self.publish_soon());
            }
            self.cancelled(job)
        };
        let done = order.run(&is_cancelled, &mut |line| {
            if !line.trim().is_empty() {
                note(&|build| build.line = line.trim().to_string());
            }
            job.log.lock().push(line);
            untold.set(true);
        });
        let project = Path::new(&order.project.path);
        match done {
            Ok(true) => {
                let files = order.outputs(started);
                let caution = order.caution(&files);
                note(&|build| build.caution = caution);
                job.view.lock().results = files.iter().map(|file| paths::display(file)).collect();
            }
            Ok(false) => {
                let (trouble, reason) = {
                    let log = job.log.lock();
                    (log.trouble(), log.reason())
                };
                note(&|build| build.trouble = Some(trouble));
                self.fail(job, project, AppError::other(reason));
            }
            Err(error) if error.code == ErrorCode::Cancelled => return Err(Flow::Cancelled),
            Err(error) => self.fail(job, project, error),
        }
        Ok(())
    }

    fn begin(&self, job: &Job, total: u64) {
        self.expect(job, total, total);
        self.phase(job, JobPhase::Running);
    }

    /// 하나를 지나갔다. 하지 못한 것은 끝난 수에 넣지 않는다.
    fn step(&self, job: &Job, is_done: bool) {
        job.view.lock().files_done += u64::from(is_done);
        let passed = job.meter.lock().done + 1;
        self.progress(job, passed);
    }
}

/// `picked`는 작은 것부터 적힌 자리 번호다.
fn remove_at<T>(list: &mut Vec<T>, picked: &[usize]) {
    let mut index = 0;
    list.retain(|_| {
        index += 1;
        picked.binary_search(&(index - 1)).is_err()
    });
}

fn weight(node: &Node, across: bool) -> u64 {
    match node.kind {
        NodeKind::File => PER_FILE + node.size * if across { 2 } else { 1 },
        NodeKind::Finish => PER_FILE + node.size,
        _ => PER_FILE,
    }
}

fn label(kind: JobKind) -> &'static str {
    match kind {
        JobKind::Copy => "복사",
        JobKind::Move => "이동",
        JobKind::Trash => "휴지통으로 이동",
        JobKind::Delete => "삭제",
        JobKind::Restore => "복원",
        JobKind::Undo => "실행 취소",
        JobKind::Redo => "다시 실행",
        JobKind::Build => "앱 만들기",
        JobKind::Bundle => "묶기",
        JobKind::Unpack => "압축 풀기",
        JobKind::Pack => "압축하기",
        JobKind::Tidy => "폴더 정리",
        JobKind::Clean => "디스크 정리",
    }
}
