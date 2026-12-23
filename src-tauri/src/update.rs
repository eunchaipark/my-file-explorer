//! 새 버전이 나왔는지 GitHub에 물어보고, 시키면 받아서 설치한 다음 앱을 다시 켠다.
//!
//! 물어볼 주소와 서명을 확인할 열쇠는 앱을 빌드할 때 정해진다. 화면은 무엇을 받을지 고를 수 없고,
//! 이 열쇠로 서명하지 않았거나 알려 준 버전과 다른 파일은 설치하지 않는다.

use crate::{app::emit, windows, App};
use explorer_core::{
    error::{AppError, Result},
    model::{CoreEvent, NewVersion, UpdatePhase, UpdateState},
    store::Store,
};
use parking_lot::Mutex;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
use tauri::{async_runtime, AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// 앱을 켤 때는 화면을 띄우는 일이 먼저다. 시험할 때는 오래 기다리지 않는다.
const FIRST: Duration = Duration::from_millis(if cfg!(debug_assertions) { 500 } else { 3000 });
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// 아직 인터넷에 이어지지 않았을 때처럼 물어보지 못했으면 조금 뒤에 다시 묻는다.
const AGAIN: Duration = Duration::from_secs(10 * 60);

pub struct Updates {
    state: Mutex<UpdateState>,
    found: Mutex<Option<Update>>,
    /// 다른 버전으로 바뀌고 처음 켜졌는지
    fresh: AtomicBool,
    cancelled: AtomicBool,
    /// 내려받던 것을 끊는 방법
    stop: Mutex<Option<Box<dyn Fn() + Send>>>,
}

impl Updates {
    pub fn new<R: Runtime>(handle: &AppHandle<R>, store: &Store) -> Result<Self> {
        const KEY: &str = "version";
        let version = handle.package_info().version.to_string();
        let before = store.get(KEY)?;
        store.set(KEY, &version)?;
        Ok(Self {
            fresh: AtomicBool::new(before.is_some_and(|before| before != version)),
            state: Mutex::new(UpdateState { version, supported: handle.updater().is_ok(), ..UpdateState::default() }),
            found: Mutex::default(),
            cancelled: AtomicBool::default(),
            stop: Mutex::default(),
        })
    }

    pub fn state(&self) -> UpdateState {
        self.state.lock().clone()
    }

    /// 업데이트하느라 껐다 켠 것이면 설정과 상관없이 하던 그대로 이어 간다.
    pub fn is_fresh(&self) -> bool {
        self.fresh.load(Ordering::Relaxed)
    }

    /// 업데이트했다고 한 번만 알린다.
    pub fn take_fresh(&self) -> bool {
        self.fresh.swap(false, Ordering::Relaxed)
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
        self.stop.lock().take().iter().for_each(|stop| stop());
    }

    fn change<R: Runtime>(&self, handle: &AppHandle<R>, change: impl FnOnce(&mut UpdateState)) {
        let mut state = self.state.lock();
        let before = state.clone();
        change(&mut state);
        let now = state.clone();
        drop(state);
        if now != before {
            emit(handle, CoreEvent::Update(now));
        }
    }

    fn enter<R: Runtime>(&self, handle: &AppHandle<R>, phase: UpdatePhase) {
        self.change(handle, |state| (state.phase, state.progress) = (phase, 0.0));
    }

    /// 하고 있는 일이 없을 때만 시작한다.
    fn begin<R: Runtime>(&self, handle: &AppHandle<R>, phase: UpdatePhase) -> bool {
        let mut free = false;
        self.change(handle, |state| {
            free = state.phase == UpdatePhase::Idle;
            if free {
                state.phase = phase;
            }
        });
        free
    }

    fn remember<R: Runtime>(&self, handle: &AppHandle<R>, update: Option<Update>) {
        let found = update.as_ref().map(|update| NewVersion {
            version: update.version.trim_start_matches('v').to_string(),
            notes: update.body.clone().unwrap_or_default(),
        });
        *self.found.lock() = update;
        self.change(handle, |state| state.found = found);
    }
}

fn app<R: Runtime>(handle: &AppHandle<R>) -> Arc<App> {
    handle.state::<Arc<App>>().inner().clone()
}

/// 켤 때 한 번, 그 뒤로 몇 시간마다 물어본다. 시키지 않은 일이라 물어보지 못해도 알리지 않는다.
pub fn watch<R: Runtime>(handle: AppHandle<R>) {
    let app = app(&handle);
    if !app.updates.state().supported {
        return;
    }
    let watch = move || {
        thread::sleep(FIRST);
        loop {
            let on = app.store.settings().is_ok_and(|settings| settings.check_updates);
            let missed = on && async_runtime::block_on(check(&handle)).is_err();
            thread::sleep(if missed { AGAIN } else { EVERY });
        }
    };
    thread::Builder::new().name("update".into()).spawn(watch).expect("새 버전을 확인하는 스레드를 만들지 못했습니다");
}

/// 새 버전이 있는지 물어본다. 이미 확인하거나 받는 중이면 그대로 둔다.
pub async fn check<R: Runtime>(handle: &AppHandle<R>) -> Result<()> {
    let updates = &app(handle).updates;
    if !updates.begin(handle, UpdatePhase::Checking) {
        return Ok(());
    }
    let answer = ask(handle).await;
    let result = match answer {
        Ok(update) => {
            updates.remember(handle, update);
            Ok(())
        }
        Err(error) => Err(not_checked(&error)),
    };
    updates.enter(handle, UpdatePhase::Idle);
    result
}

async fn ask<R: Runtime>(handle: &AppHandle<R>) -> Result<Option<Update>, Error> {
    let updater = handle
        .updater_builder()
        // 전체 시간은 재지 않는다. 느려도 받고 있으면 기다리고, 답이 끊기면 그만둔다.
        .configure_client(|client| {
            client.connect_timeout(Duration::from_secs(10)).read_timeout(Duration::from_secs(30))
        })
        // 앱을 켤 때 넘겨받은 폴더를 또 열지 않게, 인자 없이 다시 켜기만 한다.
        .restart_after_install(false)
        .installer_arg("/R")
        .build()?;
    updater.check().await
}

/// 새 버전을 받아 설치하고 앱을 다시 켠다. 잘되면 앱이 끝나므로 돌아오지 않는다.
pub async fn install<R: Runtime>(handle: &AppHandle<R>) -> Result<()> {
    let updates = &app(handle).updates;
    let Some(found) = updates.found.lock().clone() else { return Ok(()) };
    updates.cancelled.store(false, Ordering::Relaxed);
    if !updates.begin(handle, UpdatePhase::Downloading) {
        return Ok(());
    }
    // 찾은 지 오래되었으면 그사이에 더 새 버전이 나왔을 수 있다.
    let update = match ask(handle).await {
        Ok(Some(newer)) => {
            updates.remember(handle, Some(newer.clone()));
            newer
        }
        _ => found,
    };
    let there = handle.clone();
    let done = async_runtime::spawn_blocking(move || run(&there, &update)).await;
    updates.enter(handle, UpdatePhase::Idle);
    done.unwrap_or_else(|error| Err(AppError::other(error.to_string())))
}

fn run<R: Runtime>(handle: &AppHandle<R>, update: &Update) -> Result<()> {
    let app = app(handle);
    let updates = &app.updates;
    let installer = download(handle, update)?;
    // 옮기던 파일이 있으면 다 옮길 때까지 기다린다.
    while app.engine.busy() {
        if updates.cancelled.load(Ordering::Relaxed) {
            return Err(AppError::cancelled());
        }
        updates.enter(handle, UpdatePhase::Waiting);
        thread::sleep(Duration::from_millis(200));
    }
    updates.enter(handle, UpdatePhase::Installing);
    // 창이 사라지기 전에 무슨 일인지 읽을 틈을 준다.
    thread::sleep(Duration::from_millis(600));
    windows::save(handle);
    app.connections.close();
    start(update, &installer).map_err(|error| {
        windows::show_all(handle);
        match error {
            Error::Io(error) => {
                AppError::other(format!("설치 프로그램을 시작하지 못했습니다. {}", AppError::from(error).message))
            }
            error => AppError::other(format!("설치 프로그램을 시작하지 못했습니다. {error}")),
        }
    })
}

fn download<R: Runtime>(handle: &AppHandle<R>, update: &Update) -> Result<Vec<u8>> {
    let updates = &app(handle).updates;
    let (update, there) = (update.clone(), handle.clone());
    let task = async_runtime::spawn(async move {
        let app = app(&there);
        let mut read = 0;
        let count = |size: usize, total: Option<u64>| {
            read += size;
            // 1%가 바뀔 때마다 알린다.
            let progress = total
                .filter(|total| *total > 0)
                .map_or(0.0, |total| (read as f64 / total as f64 * 100.0).floor() / 100.0);
            app.updates.change(&there, |state| state.progress = progress);
        };
        update.download(count, || {}).await
    });
    let stop = task.inner().abort_handle();
    *updates.stop.lock() = Some(Box::new(move || stop.abort()));
    if updates.cancelled.load(Ordering::Relaxed) {
        updates.cancel();
    }
    match async_runtime::block_on(task) {
        Ok(installer) => installer.map_err(|error| not_received(&error)),
        Err(_) => Err(AppError::cancelled()),
    }
}

/// 설치 프로그램을 띄우고 앱을 끝낸다. 설치가 끝나면 설치 프로그램이 앱을 다시 켠다.
#[cfg(windows)]
fn start(update: &Update, installer: &[u8]) -> Result<(), Error> {
    update.install(installer)
}

/// 리눅스에서는 시험만 한다. 받은 파일을 정해 준 자리에 두고 끝낸다.
#[cfg(not(windows))]
fn start(_: &Update, installer: &[u8]) -> Result<(), Error> {
    let place = std::env::var_os("EXPLORER_INSTALLER").ok_or(Error::InvalidUpdaterFormat)?;
    std::fs::write(place, installer)?;
    std::process::exit(0)
}

fn not_checked(error: &Error) -> AppError {
    AppError::other(match error {
        Error::Reqwest(error) if error.is_connect() || error.is_timeout() => "인터넷에 연결하지 못했습니다",
        Error::ReleaseNotFound => "배포한 버전을 찾지 못했습니다. GitHub 저장소가 공개되어 있는지 확인해 주세요",
        _ => "새 버전을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요",
    })
}

fn not_received(error: &Error) -> AppError {
    AppError::other(match error {
        Error::Reqwest(_) | Error::Network(_) | Error::Io(_) => {
            "업데이트를 내려받지 못했습니다. 인터넷 연결을 확인해 주세요"
        }
        _ => "받은 파일이 이 앱의 업데이트가 맞는지 확인하지 못해 설치하지 않았습니다",
    })
}
