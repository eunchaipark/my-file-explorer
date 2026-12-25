//! 모든 창이 함께 쓰는 것.

use crate::{preview::OpenTable, system::System, update::Updates, windows::Windows};
use explorer_core::{
    connections::Connections,
    error::{AppError, Result},
    model::{CoreEvent, KnownFolder, SearchProgress},
    ops::Engine,
    paths, platform,
    search::Finds,
    store::{now_ms, Store},
    watch::{DirWatcher, Wanted},
};
use parking_lot::Mutex;
use std::{
    collections::HashMap,
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime};

pub struct App {
    pub engine: Arc<Engine>,
    pub store: Arc<Store>,
    pub connections: Arc<Connections>,
    pub windows: Windows,
    pub system: System,
    pub updates: Updates,
    /// 창마다 읽거나 찾는 중인 일. (창, 번호)
    tasks: Mutex<HashMap<(String, u64), Arc<AtomicBool>>>,
    /// 창마다 찾는 중이거나 아직 다 넘기지 않은 것. (창, 번호)
    pub finds: Mutex<HashMap<(String, u64), Arc<Finds>>>,
    /// 창마다 미리보기로 펼쳐 둔 표. (창, 번호)
    pub tables: Mutex<HashMap<(String, u64), Arc<OpenTable>>>,
}

/// 화면이 그만두라고 할 수 있는 일
pub struct Task {
    app: Arc<App>,
    key: (String, u64),
    cancelled: Arc<AtomicBool>,
}

impl Task {
    pub fn cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
}

impl Drop for Task {
    fn drop(&mut self) {
        self.app.tasks.lock().remove(&self.key);
    }
}

impl App {
    pub fn start<R: Runtime>(handle: &AppHandle<R>, data_dir: &Path) -> Result<()> {
        fs::create_dir_all(data_dir)?;
        let store = Arc::new(Store::open(&data_dir.join("explorer.db"))?);
        store.prune(now_ms())?;
        register_first_favorites(&store, platform::known_folders())?;
        let updates = Updates::new(handle, &store)?;

        let changed = handle.clone();
        let watcher = Arc::new(DirWatcher::new(move |dirs| {
            if let Some(app) = changed.try_state::<Arc<App>>() {
                app.engine.surveys.changed(&dirs.iter().map(|dir| dir.as_path()).collect());
            }
            emit(&changed, CoreEvent::Dirs(dirs.iter().map(|dir| paths::display(dir)).collect()));
        }));
        let listener = handle.clone();
        let connections = Arc::new(Connections::new(store.clone(), watcher.clone(), move |list| {
            emit(&listener, CoreEvent::Connections(list));
        })?);
        let sender = handle.clone();
        let engine = Engine::new(
            store.clone(),
            connections.clone(),
            watcher,
            Arc::new(move |event| {
                // 옮기거나 지우면 남은 용량도 바뀐다.
                if matches!(event, CoreEvent::Dirs(_) | CoreEvent::Trash) {
                    if let Some(app) = sender.try_state::<Arc<App>>() {
                        app.system.refresh();
                    }
                }
                emit(&sender, event);
            }),
        );
        let (windows, system) = (Windows::default(), System::default());
        let (tasks, finds, tables) = (Mutex::default(), Mutex::default(), Mutex::default());
        handle.manage(Arc::new(App { engine, store, connections, windows, system, updates, tasks, finds, tables }));
        crate::system::watch(handle.clone());
        crate::system::tidy(handle.clone());
        crate::update::watch(handle.clone());
        Ok(())
    }

    pub fn task(self: &Arc<Self>, window: &str, id: u64) -> Task {
        let key = (window.to_string(), id);
        let cancelled = Arc::new(AtomicBool::new(false));
        self.tasks.lock().insert(key.clone(), cancelled.clone());
        Task { app: self.clone(), key, cancelled }
    }

    pub fn cancel(&self, window: &str, id: u64) {
        let key = (window.to_string(), id);
        if let Some(cancelled) = self.tasks.lock().get(&key) {
            cancelled.store(true, Ordering::Relaxed);
        }
        self.finds.lock().remove(&key);
    }

    /// 새로 찾은 것을 넘긴다. 이미 다 넘겼거나 그만둔 것이면 끝났다고만 한다.
    pub fn found(&self, window: &str, id: u64) -> SearchProgress {
        let key = (window.to_string(), id);
        let finds = self.finds.lock().get(&key).cloned();
        let part = finds.map_or(SearchProgress { done: true, ..Default::default() }, |finds| finds.take());
        if part.done {
            self.finds.lock().remove(&key);
        }
        part
    }

    /// 창이 닫히면 그 창이 시킨 일을 모두 그만둔다.
    pub fn forget(&self, window: &str) {
        self.tasks.lock().iter().filter(|(key, _)| key.0 == window).for_each(|(_, c)| c.store(true, Ordering::Relaxed));
        self.finds.lock().retain(|key, _| key.0 != window);
        self.tables.lock().retain(|key, _| key.0 != window);
        self.engine.surveys.forget_window(window);
        self.engine.scans.forget_window(window);
        self.engine.watcher().set(window, Wanted::default());
    }
}

/// 바탕화면과 다운로드처럼 누구나 쓰는 폴더를 한 번만 등록해 둔다. 나중에 사용자가 뺀 것은 다시 넣지 않는다.
fn register_first_favorites(store: &Store, folders: Vec<KnownFolder>) -> Result<()> {
    const KEY: &str = "firstFavorites";
    const ALL: &str = "all";
    /// 0.1.0이 등록한 것
    const BEFORE: [&str; 3] = ["바탕화면", "문서", "다운로드"];
    let registered = store.get(KEY)?;
    if registered.as_deref() == Some(ALL) {
        return Ok(());
    }
    for folder in folders.iter().filter(|folder| registered.is_none() || !BEFORE.contains(&folder.name.as_str())) {
        store.add_favorite(Path::new(&folder.path), true, Some(&folder.name), None)?;
    }
    store.set(KEY, ALL)
}

pub fn emit<R: Runtime>(handle: &AppHandle<R>, event: CoreEvent) {
    let _ = handle.emit("core", event);
}

pub fn emit_to<R: Runtime>(handle: &AppHandle<R>, window: &str, event: CoreEvent) {
    let _ = handle.emit_to(EventTarget::webview_window(window), "core", event);
}

pub fn no_window() -> AppError {
    AppError::other("창을 찾지 못했습니다")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folders() -> Vec<KnownFolder> {
        let folder = |name: &str| KnownFolder { path: format!("/home/{name}"), name: name.into() };
        ["바탕화면", "다운로드", "문서", "사진", "음악", "동영상"].map(folder).into()
    }

    fn names(store: &Store) -> Vec<String> {
        store.favorites().unwrap().into_iter().map(|favorite| favorite.name).collect()
    }

    #[test]
    fn everyday_folders_are_registered_once() {
        let store = Store::in_memory().unwrap();
        register_first_favorites(&store, folders()).unwrap();
        assert_eq!(names(&store), ["바탕화면", "다운로드", "문서", "사진", "음악", "동영상"]);
        // 뺀 폴더는 앱을 다시 켜도 돌아오지 않는다.
        store.remove_favorite(store.favorites().unwrap()[4].id).unwrap();
        register_first_favorites(&store, folders()).unwrap();
        assert_eq!(names(&store), ["바탕화면", "다운로드", "문서", "사진", "동영상"]);
    }

    #[test]
    fn people_who_used_the_first_version_get_only_what_it_left_out() {
        let store = Store::in_memory().unwrap();
        store.add_favorite(Path::new("/home/다운로드"), true, Some("다운로드"), None).unwrap();
        store.set("firstFavorites", "done").unwrap();
        // 바탕화면과 문서는 사용자가 뺀 것이다.
        register_first_favorites(&store, folders()).unwrap();
        assert_eq!(names(&store), ["다운로드", "사진", "음악", "동영상"]);
    }
}
