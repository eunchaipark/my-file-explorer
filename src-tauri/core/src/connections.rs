//! 사용자가 등록한 주소. 언제 접속하고 언제 끊는지를 여기에서만 정한다.
//!
//! - 등록한 주소에만 접속한다. 앱을 켤 때는 접속하지 않고, 처음 쓸 때 접속한다. 30분 동안 쓰지 않으면 끊는다.
//! - 비밀번호는 Windows 자격 증명 관리자에만 맡긴다. 기록, 알림, 오류 문구에는 적지 않는다.

use crate::{
    error::{AppError, ErrorCode, Result},
    model::{Address, AddressKind, Connection, ConnectionDraft, LoginDraft, Space},
    ops::{Volume, Volumes},
    paths,
    platform::{self, Login},
    store::{Registered, Store},
    watch::DirWatcher,
};
use parking_lot::{Mutex, RwLock};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
    thread,
    time::{Duration, Instant},
};

const IDLE: Duration = Duration::from_secs(30 * 60);
/// 앱을 닫을 때 답하지 않는 서버를 기다리는 시간
const FAREWELL: Duration = Duration::from_millis(1500);
/// 목록을 읽을 때마다 남은 용량까지 묻지 않게 한다.
const MEASURE: Duration = Duration::from_secs(5);

/// 사용자가 시키지 않았을 때 그 자리를 들여다봐도 되는지
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Peek {
    Now,
    /// 등록했지만 접속하지 않은 곳. 누르면 접속해서 열린다
    Asleep,
    /// 등록하지 않은 다른 컴퓨터
    Stranger,
}

#[derive(Debug, Clone, Default)]
struct State {
    live: bool,
    broken: bool,
    /// 적어 둔 아이디로는 들어갈 수 없었음. 거듭 틀리면 계정이 잠길 수 있어, 다시 로그인할 때까지 쓰지 않는다
    rejected: bool,
    used: Option<Instant>,
    space: Option<Space>,
    measured: Option<Instant>,
}

pub struct Connections {
    store: Arc<Store>,
    watcher: Arc<DirWatcher>,
    announce: Box<dyn Fn(Vec<Connection>) + Send + Sync>,
    rows: RwLock<Vec<Registered>>,
    states: Mutex<HashMap<i64, State>>,
    /// 여러 곳에서 함께 열어도 한 번만 접속하게 줄을 세운다
    turns: Mutex<HashMap<i64, Arc<Mutex<()>>>>,
    idle: Duration,
}

fn needs_login() -> AppError {
    AppError::new(ErrorCode::LoginNeeded, "로그인이 필요합니다")
}

fn unknown() -> AppError {
    AppError::new(ErrorCode::NotFound, "등록한 주소가 아닙니다")
}

impl Connections {
    /// `announce`는 연결 목록이 바뀔 때마다 불린다.
    pub fn new(
        store: Arc<Store>,
        watcher: Arc<DirWatcher>,
        announce: impl Fn(Vec<Connection>) + Send + Sync + 'static,
    ) -> Result<Self> {
        Self::with(store, watcher, announce, IDLE)
    }

    fn with(
        store: Arc<Store>,
        watcher: Arc<DirWatcher>,
        announce: impl Fn(Vec<Connection>) + Send + Sync + 'static,
        idle: Duration,
    ) -> Result<Self> {
        let rows = store.connections()?;
        // 지켜보기만 해도 Windows가 접속하므로, 접속할 때까지는 지켜보지 않는다.
        rows.iter().for_each(|row| watcher.pause(&row.path));
        Ok(Self {
            store,
            watcher,
            announce: Box::new(announce),
            rows: RwLock::new(rows),
            states: Mutex::default(),
            turns: Mutex::default(),
            idle,
        })
    }

    pub fn list(&self) -> Vec<Connection> {
        let states = self.states.lock();
        let view = |row: &Registered| {
            let state = states.get(&row.id).cloned().unwrap_or_default();
            Connection {
                id: row.id,
                path: paths::display(&row.path),
                name: row.label.clone().unwrap_or_else(|| paths::address_name(&row.path)),
                renamed: row.label.is_some(),
                user: row.user.clone(),
                guest: row.guest,
                saved: row.saved,
                read_only: row.read_only,
                live: state.live,
                broken: state.broken,
                space: state.space,
            }
        };
        self.rows.read().iter().map(view).collect()
    }

    // ── 쓰기 전에 ─────────────────────────────────────────────

    /// 이 경로를 쓰기 전에 부른다. 연결한 곳이면 접속해 두고, 아니면 아무 일도 하지 않는다.
    pub fn reach(&self, path: &Path) -> Result<()> {
        self.find(path).map_or(Ok(()), |row| self.open(&row))
    }

    /// 연결한 곳을 읽는 일. 그사이 로그인이 풀렸으면 다시 접속해서 한 번 더 한다.
    pub fn with_login<T>(&self, path: &Path, mut work: impl FnMut() -> Result<T>) -> Result<T> {
        self.reach(path)?;
        match work().map_err(|e| self.noticed(path, e)) {
            Err(e) if e.code == ErrorCode::LoginNeeded && self.knows(path) => {
                self.reach(path)?;
                work().map_err(|e| self.noticed(path, e))
            }
            done => done,
        }
    }

    /// 바꾸거나 지울 수 있는 곳인지. 보기 전용으로 연결한 곳이면 오류다.
    pub fn check_writable(&self, path: &Path) -> Result<()> {
        match self.find(path) {
            Some(row) if row.read_only => {
                Err(AppError::new(ErrorCode::ReadOnly, "보기 전용으로 연결되어 있습니다").at(&row.path))
            }
            _ => Ok(()),
        }
    }

    pub fn knows(&self, path: &Path) -> bool {
        self.find(path).is_some()
    }

    pub fn peek(&self, path: &Path) -> Peek {
        match self.find(path) {
            Some(row) if self.is_live(row.id) => Peek::Now,
            Some(_) => Peek::Asleep,
            None if platform::share_of(path).is_some() => Peek::Stranger,
            None => Peek::Now,
        }
    }

    /// 연결한 곳에서 난 오류를 보고 끊겼는지, 다시 로그인해야 하는지를 적어 둔다.
    pub fn noticed(&self, path: &Path, mut error: AppError) -> AppError {
        use ErrorCode::{Disconnected, LoginNeeded, LoginRefused, WrongPassword};
        let Some(row) = self.find(path) else { return error };
        match error.code {
            LoginNeeded | WrongPassword | LoginRefused => {
                self.change(row.id, |state| state.live = false);
                error.code = LoginNeeded;
                error.at(&row.path)
            }
            Disconnected => {
                self.change(row.id, |state| (state.live, state.broken) = (false, true));
                error.at(&row.path)
            }
            _ => error,
        }
    }

    /// 목록을 읽은 뒤에 남은 용량을 새로 읽는다.
    pub fn measure(&self, path: &Path) {
        let Some(row) = self.find(path).filter(|row| self.is_live(row.id)) else { return };
        let fresh = |state: &State| state.measured.is_some_and(|at| at.elapsed() < MEASURE);
        if !self.states.lock().get(&row.id).is_some_and(fresh) {
            let space = platform::space(&row.path);
            self.change(row.id, |state| (state.space, state.measured) = (space, Some(Instant::now())));
        }
    }

    // ── 등록과 로그인 ─────────────────────────────────────────

    /// 정말 열리는지 본 뒤에만 등록한다. 기다리는 동안 사용자가 그만두면 등록하지 않는다.
    pub fn add(&self, draft: ConnectionDraft, cancelled: &dyn Fn() -> bool) -> Result<Connection> {
        let path = share_path(&draft.address)?;
        self.check_new(&path, None)?;
        let login = login_from(&draft.login, None)?;
        self.try_out(&path, &login, cancelled)?;
        let mut row = Registered {
            id: 0,
            path,
            label: Some(draft.name),
            user: None,
            guest: false,
            saved: false,
            read_only: draft.read_only,
        };
        remember(&mut row, &login, draft.login.save, None)?;
        row.id = self.store.add_connection(&row)?;
        self.reload()?;
        self.settle(&row, Ok(()))?;
        self.view(row.id)
    }

    /// 주소나 아이디를 바꾸면 새 주소가 열리는지 먼저 본다.
    pub fn edit(&self, id: i64, draft: ConnectionDraft, cancelled: &dyn Fn() -> bool) -> Result<Connection> {
        let before = self.row(id)?;
        let path = share_path(&draft.address)?;
        self.check_new(&path, Some(id))?;
        let user = Some(draft.login.user.trim().to_string()).filter(|user| !user.is_empty() && !draft.login.guest);
        let same_login = paths::same(&path, &before.path)
            && draft.login.password.is_none()
            && (&user, draft.login.guest) == (&before.user, before.guest);
        let mut row = Registered { path, label: Some(draft.name), read_only: draft.read_only, ..before.clone() };
        if same_login {
            if before.saved && !draft.login.save {
                forget(&before);
                row.saved = false;
            }
        } else {
            let login = login_from(&draft.login, Some(&before))?;
            // 예전 아이디로 접속해 있으면 새 아이디로 접속할 수 없다.
            let _ = self.hang_up(&before);
            self.try_out(&row.path, &login, cancelled)?;
            remember(&mut row, &login, draft.login.save, Some(&before))?;
        }
        self.store.set_connection(&row)?;
        self.reload()?;
        if !paths::same(&row.path, &before.path) {
            self.watcher.forget(&before.path);
        }
        if same_login {
            self.announce();
        } else {
            self.settle(&row, Ok(()))?;
        }
        self.view(id)
    }

    /// 로그인 창에서 적은 것으로 접속한다.
    pub fn log_in(&self, path: &Path, draft: LoginDraft, cancelled: &dyn Fn() -> bool) -> Result<()> {
        let mut row = self.find(path).ok_or_else(unknown)?;
        let login = login_from(&draft, None)?;
        let turn = self.turn(row.id);
        let _turn = turn.lock();
        let _ = self.hang_up(&row);
        let result = self.try_out(&row.path, &login, cancelled);
        if result.as_ref().is_err_and(|e| e.code == ErrorCode::Cancelled) {
            return result;
        }
        if result.is_ok() {
            let before = row.clone();
            remember(&mut row, &login, draft.save, Some(&before))?;
            self.store.set_connection(&row)?;
            self.reload()?;
        }
        self.settle(&row, result)
    }

    pub fn reconnect(&self, id: i64) -> Result<()> {
        let row = self.row(id)?;
        let _ = self.hang_up(&row);
        self.change(id, |state| (state.live, state.rejected) = (false, false));
        self.open(&row)
    }

    /// `busy`는 그 안의 파일을 아직 옮기는 중인지 알려 준다.
    pub fn disconnect(&self, id: i64, busy: &dyn Fn(&Path) -> bool) -> Result<()> {
        let row = self.row(id)?;
        if busy(&row.path) {
            return Err(AppError::new(ErrorCode::InUse, "아직 옮기는 중인 파일이 있어 끊을 수 없습니다").at(&row.path));
        }
        self.hang_up(&row).map_err(|e| e.at(&row.path))?;
        self.change(id, |state| state.broken = true);
        Ok(())
    }

    /// 목록에서 뺀다. 서버의 파일은 그대로고, 맡겨 둔 비밀번호는 지운다.
    pub fn remove(&self, id: i64) -> Result<()> {
        let row = self.row(id)?;
        let _ = self.hang_up(&row);
        self.store.remove_connection(id)?;
        forget(&row);
        self.states.lock().remove(&id);
        self.turns.lock().remove(&id);
        self.reload()?;
        self.watcher.forget(&row.path);
        self.announce();
        Ok(())
    }

    pub fn rename(&self, id: i64, label: &str) -> Result<()> {
        self.store.set_connection(&Registered { label: Some(label.to_string()), ..self.row(id)? })?;
        self.reload()?;
        self.announce();
        Ok(())
    }

    pub fn move_to(&self, id: i64, to: usize) -> Result<()> {
        self.store.move_connection(id, to)?;
        self.reload()?;
        self.announce();
        Ok(())
    }

    pub fn set_read_only(&self, id: i64, read_only: bool) -> Result<()> {
        self.store.set_connection(&Registered { read_only, ..self.row(id)? })?;
        self.reload()?;
        self.announce();
        Ok(())
    }

    // ── 끊기 ──────────────────────────────────────────────────

    /// 30분 동안 쓰지 않은 것을 끊는다. 옮기는 중인 곳은 쓰는 중으로 본다.
    pub fn tidy(&self, busy: &dyn Fn(&Path) -> bool) {
        // `for`에 바로 넣으면 다 돌 때까지 목록을 붙들고 있어, 그사이에 연결을 고치는 일과 서로 기다리게 된다.
        let rows = self.rows.read().clone();
        for row in rows {
            let idle = {
                let states = self.states.lock();
                let state = states.get(&row.id).filter(|state| state.live);
                state.is_some_and(|state| state.used.is_none_or(|used| used.elapsed() >= self.idle))
            };
            if !idle {
                continue;
            }
            // 끊지 못했으면 누군가 쓰고 있는 것이다.
            if busy(&row.path) || self.hang_up(&row).is_err() {
                self.touch(row.id);
            }
        }
    }

    /// 앱을 닫을 때 모두 끊는다.
    pub fn close(&self) {
        let rows = self.rows.read().clone();
        let live: Vec<_> = rows.into_iter().filter(|row| self.is_live(row.id)).collect();
        let (done, finished) = mpsc::channel();
        for row in &live {
            let (done, watcher, path) = (done.clone(), self.watcher.clone(), row.path.clone());
            thread::spawn(move || {
                watcher.pause(&path);
                let _ = platform::share_of(&path).map(|share| platform::disconnect(&share));
                let _ = done.send(());
            });
        }
        let until = Instant::now() + FAREWELL;
        for _ in &live {
            if finished.recv_timeout(until.saturating_duration_since(Instant::now())).is_err() {
                break;
            }
        }
    }

    /// 접속을 끊는다. 실패하면 접속한 채로 둔다.
    fn hang_up(&self, row: &Registered) -> Result<()> {
        if !self.is_live(row.id) {
            return Ok(());
        }
        // 폴더를 지켜보고 있으면 Windows가 끊어 주지 않는다.
        self.watcher.pause(&row.path);
        if let Err(e) = self.hang_up_share(&row.path, Some(row.id)) {
            self.watcher.resume(&row.path);
            return Err(e);
        }
        self.change(row.id, |state| state.live = false);
        Ok(())
    }

    /// 같은 공유 폴더를 쓰는 다른 연결이 있으면 그대로 둔다.
    fn hang_up_share(&self, path: &Path, except: Option<i64>) -> Result<()> {
        let Some(share) = platform::share_of(path) else { return Ok(()) };
        let rows = self.rows.read().clone();
        let shared = |row: &&Registered| {
            Some(row.id) != except
                && self.is_live(row.id)
                && platform::share_of(&row.path).is_some_and(|other| paths::same(&other, &share))
        };
        if rows.iter().any(|row| shared(&row)) {
            Ok(())
        } else {
            platform::disconnect(&share)
        }
    }

    // ── 안쪽 ──────────────────────────────────────────────────

    /// 이 경로가 들어 있는 연결. 겹치면 가장 안쪽 것이다.
    fn find(&self, path: &Path) -> Option<Registered> {
        let rows = self.rows.read();
        let inside = rows.iter().filter(|row| paths::is_inside(path, &row.path));
        inside.max_by_key(|row| paths::key(&row.path).len()).cloned()
    }

    fn row(&self, id: i64) -> Result<Registered> {
        self.rows.read().iter().find(|row| row.id == id).cloned().ok_or_else(unknown)
    }

    fn view(&self, id: i64) -> Result<Connection> {
        self.list().into_iter().find(|connection| connection.id == id).ok_or_else(unknown)
    }

    fn reload(&self) -> Result<()> {
        *self.rows.write() = self.store.connections()?;
        Ok(())
    }

    fn announce(&self) {
        (self.announce)(self.list());
    }

    fn is_live(&self, id: i64) -> bool {
        self.states.lock().get(&id).is_some_and(|state| state.live)
    }

    /// 접속해 있으면 방금 쓴 것으로 적는다.
    fn touch(&self, id: i64) -> bool {
        match self.states.lock().get_mut(&id).filter(|state| state.live) {
            Some(state) => {
                state.used = Some(Instant::now());
                true
            }
            None => false,
        }
    }

    /// 화면에 보이는 것이 달라졌을 때만 알린다.
    fn change(&self, id: i64, change: impl FnOnce(&mut State)) {
        let changed = {
            let mut states = self.states.lock();
            let state = states.entry(id).or_default();
            let before = (state.live, state.broken, state.space);
            change(state);
            before != (state.live, state.broken, state.space)
        };
        if changed {
            self.announce();
        }
    }

    /// 새로 적은 로그인으로 접속해 본다. 쓰지 않게 된 접속은 남겨 두지 않는다.
    fn try_out(&self, path: &Path, login: &Login, cancelled: &dyn Fn() -> bool) -> Result<()> {
        let result = connect(path, login).map_err(|e| e.at(path));
        let result = if cancelled() { Err(AppError::cancelled()) } else { result };
        if result.is_err() {
            let _ = self.hang_up_share(path, None);
        }
        result
    }

    fn check_new(&self, path: &Path, except: Option<i64>) -> Result<()> {
        let taken = self.rows.read().iter().any(|row| Some(row.id) != except && paths::same(&row.path, path));
        if taken {
            Err(AppError::new(ErrorCode::AlreadyExists, "이미 등록한 주소입니다").at(path))
        } else {
            Ok(())
        }
    }

    fn turn(&self, id: i64) -> Arc<Mutex<()>> {
        self.turns.lock().entry(id).or_default().clone()
    }

    fn open(&self, row: &Registered) -> Result<()> {
        if self.touch(row.id) {
            return Ok(());
        }
        let turn = self.turn(row.id);
        let _turn = turn.lock();
        if self.touch(row.id) {
            return Ok(());
        }
        let result = self.known_login(row).and_then(|login| connect(&row.path, &login));
        self.settle(row, result)
    }

    /// 묻지 않고 접속할 때 쓸 로그인. 없으면 `LoginNeeded`
    fn known_login(&self, row: &Registered) -> Result<Login> {
        if self.states.lock().get(&row.id).is_some_and(|state| state.rejected) {
            return Err(needs_login());
        }
        Ok(match &row.user {
            _ if row.guest => Login::Guest,
            None => Login::Windows,
            Some(name) => Login::User { name: name.clone(), password: saved_password(row).ok_or_else(needs_login)? },
        })
    }

    /// 접속해 본 결과를 적는다.
    fn settle(&self, row: &Registered, result: Result<()>) -> Result<()> {
        use ErrorCode::{LoginNeeded, LoginRefused, WrongPassword};
        let failed = result.as_ref().err().map(|e| e.code);
        let space = if failed.is_none() { platform::space(&row.path) } else { None };
        self.change(row.id, |state| match failed {
            None => {
                let now = Some(Instant::now());
                *state = State { live: true, used: now, space, measured: now, ..State::default() };
            }
            Some(LoginNeeded | WrongPassword | LoginRefused) => (state.live, state.rejected) = (false, true),
            Some(_) => (state.live, state.broken) = (false, true),
        });
        if failed.is_none() {
            self.watcher.resume(&row.path);
        }
        result.map_err(|e| e.at(&row.path))
    }
}

/// 파일을 옮기는 동안에는 연결한 곳도 디스크처럼 다룬다.
impl Volumes for Connections {
    fn of(&self, path: &Path) -> Volume {
        platform::volume_of(path)
    }

    /// 끊겼으면 다시 접속해 본다. 옮기던 작업은 이어질 때까지 기다린다.
    fn alive(&self, volume: &Volume) -> bool {
        if platform::volume_alive(volume) {
            return true;
        }
        let share = platform::share_of(&volume.root);
        let same = |row: &&Registered| {
            let theirs = platform::share_of(&row.path);
            share.as_ref().zip(theirs).is_some_and(|(ours, theirs)| paths::same(ours, &theirs))
        };
        let Some(row) = self.rows.read().iter().find(same).cloned() else { return false };
        self.change(row.id, |state| (state.live, state.broken) = (false, true));
        self.open(&row).is_ok() && platform::volume_alive(volume)
    }
}

/// 접속하고, 그 폴더가 정말 열리는지까지 본다.
fn connect(path: &Path, login: &Login) -> Result<()> {
    use ErrorCode::{AccessDenied, LoginNeeded, LoginRefused, WrongPassword};
    let share = platform::share_of(path).ok_or_else(unknown)?;
    let opens = || match paths::server(path) {
        Some(server) => platform::network(server, &mut |_| false),
        None => fs::read_dir(path).map(drop).map_err(AppError::from),
    };
    platform::connect(&share, login).and_then(|()| opens()).map_err(|mut error| {
        // 지금 Windows에 로그인한 사람으로는 볼 수 없으니 아이디를 물어봐야 한다.
        if matches!(login, Login::Windows) && matches!(error.code, AccessDenied | WrongPassword | LoginRefused) {
            error.code = LoginNeeded;
        }
        error
    })
}

/// `before`는 고치기 전의 연결이다. 비밀번호를 새로 적지 않았으면 저장해 둔 것을 쓴다.
fn login_from(draft: &LoginDraft, before: Option<&Registered>) -> Result<Login> {
    let name = draft.user.trim();
    if draft.guest {
        return Ok(Login::Guest);
    }
    if name.is_empty() {
        return Ok(Login::Windows);
    }
    let kept = || before.filter(|before| before.user.as_deref() == Some(name)).and_then(saved_password);
    let password = draft.password.clone().or_else(kept).ok_or_else(needs_login)?;
    Ok(Login::User { name: name.to_string(), password })
}

fn saved_password(row: &Registered) -> Option<crate::secret::Secret> {
    if row.saved {
        platform::saved_password(&paths::key(&row.path))
    } else {
        None
    }
}

fn forget(row: &Registered) {
    if row.saved {
        platform::forget_password(&paths::key(&row.path));
    }
}

/// 들어간 로그인을 적어 둔다. 비밀번호는 저장하기로 했을 때만 맡긴다.
fn remember(row: &mut Registered, login: &Login, save: bool, before: Option<&Registered>) -> Result<()> {
    if let Some(before) = before {
        forget(before);
    }
    (row.user, row.guest, row.saved) = (None, matches!(login, Login::Guest), false);
    if let Login::User { name, password } = login {
        row.user = Some(name.clone());
        if save {
            platform::save_password(&paths::key(&row.path), name, password)?;
            row.saved = true;
        }
    }
    Ok(())
}

fn share_path(address: &str) -> Result<PathBuf> {
    match read_address(address, true) {
        Some(Address { kind: AddressKind::Share, path, .. }) => Ok(PathBuf::from(path)),
        Some(_) => Err(AppError::unsupported("아직 연결할 수 없는 종류의 주소입니다")),
        None => Err(AppError::new(ErrorCode::InvalidName, "연결할 수 있는 주소가 아닙니다")),
    }
}

/// 입력한 글자가 주소인지 알아낸다. 접속하지는 않는다.
/// `loose`면 `192.168.0.10\자료`처럼 앞의 `\\`를 빼고 적은 것도 받는다. 주소만 적는 칸에서 쓴다.
pub fn read_address(text: &str, loose: bool) -> Option<Address> {
    let text = text.trim().trim_matches('"').trim();
    let share = |path: PathBuf, user: Option<String>| {
        platform::share_of(&path)?;
        let name = paths::address_name(&path);
        // Windows는 공유 폴더의 맨 위를 `\\서버\폴더\`로 적는다.
        let path = paths::display(&path).trim_end_matches('\\').to_string();
        Some(Address { kind: AddressKind::Share, path, name, user })
    };
    let Some((scheme, rest)) = text.split_once("://") else {
        let bare = loose && !text.is_empty() && !text.contains(':') && !text.starts_with(['\\', '/', '~', '%', '.']);
        return share(platform::expand(&if bare { format!(r"\\{text}") } else { text.to_string() }), None);
    };
    let (host, folder) = rest.split_once('/').unwrap_or((rest, ""));
    // `아이디:비밀번호`까지 적은 주소여도 비밀번호는 쓰지 않는다. 주소는 화면에 그대로 보인다.
    let (user, host) = match host.rsplit_once('@') {
        Some((user, host)) => (user.split(':').next(), host),
        None => (None, host),
    };
    let user = user.map(percent_decode).filter(|user| !user.is_empty());
    let host = host.split(':').next().filter(|host| !host.is_empty())?;
    let kind = match scheme.to_ascii_lowercase().as_str() {
        "smb" | "cifs" | "file" => {
            let folder = percent_decode(folder).replace('/', r"\");
            return share(platform::expand(&format!(r"\\{host}\{folder}")), user);
        }
        "sftp" | "ssh" | "scp" => AddressKind::Sftp,
        "ftp" | "ftps" => AddressKind::Ftp,
        "http" | "https" | "dav" | "davs" | "webdav" => AddressKind::Website,
        _ => return None,
    };
    Some(Address { kind, path: text.to_string(), name: host.to_string(), user })
}

pub fn percent_decode(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let [first, tail @ ..] = rest {
        let code = (*first == b'%').then(|| tail.get(..2)).flatten();
        let code = code.and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        bytes.push(code.unwrap_or(*first));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(test)]
mod tests;
