//! 화면이 부를 수 있는 명령 전부. 화면은 여기에 없는 일을 할 수 없다.

use crate::{
    app::{emit, no_window},
    system,
    windows::{self, owner, Dropped},
    App,
};
use explorer_core::{
    error::{AppError, Result},
    listing::{self, to_path, to_place},
    model::{
        Boot, CoreEvent, Decision, Entry, FolderView, FrequentFolder, ListingPart, NewTemplate, Programs, RecentItem,
        Resolved, Settings, ShortcutTarget, TrashEntry,
    },
    ops::Mode,
    paths,
    platform::{self, Modifiers},
    recent, search,
    store::now_ms,
};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
};
use tauri::{ipc::Invoke, AppHandle, Manager, Runtime, State, WebviewWindow};

type Shared<'a> = State<'a, Arc<App>>;

/// 디스크나 Windows가 답할 때까지 기다릴 수 있는 일은 따로 떼어 돌린다. 화면은 멈추지 않는다.
async fn wait<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| AppError::other(e.to_string()))?
}

fn to_paths(list: &[String]) -> Result<Vec<PathBuf>> {
    list.iter().map(|path| to_path(path)).collect()
}

fn shown(list: &[PathBuf]) -> Vec<String> {
    list.iter().map(|path| paths::display(path)).collect()
}

// ── 창 ────────────────────────────────────────────────────────

#[tauri::command(async)]
fn boot<R: Runtime>(window: WebviewWindow<R>, app: Shared) -> Result<Boot> {
    Ok(Boot {
        window: window.label().to_string(),
        on_windows: cfg!(windows),
        settings: app.store.settings()?,
        defaults: Settings::default(),
        folder_views: app.store.folder_views()?,
        favorites: app.store.favorites()?,
        disks: app.system.disks(),
        locations: app.system.locations(),
        known: platform::known_folders(),
        home: std::env::home_dir().map_or_else(String::new, |home| paths::display(&home)),
        jobs: app.engine.jobs(),
        history: app.engine.history(),
        clipboard: system::clipboard(),
        text_scale: app.system.text_scale(),
        tabs: windows::first_tabs(window.app_handle(), window.label()),
    })
}

#[tauri::command(async)]
fn ready<R: Runtime>(window: WebviewWindow<R>) {
    windows::ready(&window);
}

#[tauri::command(async)]
fn save_tabs<R: Runtime>(window: WebviewWindow<R>, tabs: Value) {
    windows::save_tabs(window.app_handle(), window.label(), tabs);
}

/// 새 창은 메인 스레드 밖에서 만들어야 한다. 그래서 `async`다.
#[tauri::command(async)]
fn open_window<R: Runtime>(window: WebviewWindow<R>, tabs: Value) -> Result<()> {
    windows::open_beside(window.app_handle(), Some(window.label()), tabs)
}

#[tauri::command(async)]
fn close_window<R: Runtime>(window: WebviewWindow<R>, all: bool) {
    if all {
        windows::close_all(window.app_handle(), window.label());
    } else {
        windows::close(window.app_handle(), window.label());
    }
}

#[tauri::command(async)]
fn leave<R: Runtime>(handle: AppHandle<R>, finish: bool) {
    windows::leave(&handle, finish);
}

#[tauri::command(async)]
fn drag_tab<R: Runtime>(window: WebviewWindow<R>, title: String, outside: bool) -> Result<()> {
    windows::drag(window.app_handle(), window.label(), &title, outside)
}

#[tauri::command(async)]
fn drag_tab_end<R: Runtime>(handle: AppHandle<R>) {
    windows::drag_end(&handle);
}

#[tauri::command(async)]
fn drop_tab<R: Runtime>(window: WebviewWindow<R>, tab: Value, only: bool, still: bool) -> Result<Dropped> {
    windows::drop_tab(window.app_handle(), window.label(), tab, only, still)
}

// ── 보기 ──────────────────────────────────────────────────────

/// 폴더를 읽는다. `visit`은 사용자가 직접 열었을 때만 참이다.
#[tauri::command]
async fn list_dir<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    path: String,
    visit: bool,
) -> Result<Vec<Entry>> {
    let app = app.inner().clone();
    wait(move || {
        let dir = to_place(&path)?;
        let task = app.task(window.label(), id);
        let entries = listing::list(&dir, &|| task.cancelled(), &mut |part| {
            let part = ListingPart { id, entries: part.to_vec() };
            crate::app::emit_to(window.app_handle(), window.label(), CoreEvent::Listing(part));
        })?;
        // 자주 가는 곳으로 권할 수 있는 것은 폴더뿐이다.
        if visit && paths::server(&dir).is_none() {
            app.store.add_visit(&dir, now_ms())?;
        }
        Ok(entries)
    })
    .await
}

#[tauri::command(async)]
fn cancel<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) {
    app.cancel(window.label(), id);
}

/// 이 창에 보이는 폴더들. 바뀌면 알려 준다.
#[tauri::command(async)]
fn watch<R: Runtime>(window: WebviewWindow<R>, app: Shared, dirs: Vec<String>) {
    app.engine.watcher().set(window.label(), dirs.iter().filter_map(|dir| to_path(dir).ok()).collect());
}

#[tauri::command]
async fn entry(path: String) -> Result<Entry> {
    wait(move || {
        let path = to_path(&path)?;
        listing::entry(&path).map_err(|e| AppError::from(e).at(&path))
    })
    .await
}

#[tauri::command]
async fn resolve(text: String, base: Option<String>) -> Result<Resolved> {
    wait(move || Ok(listing::resolve(&text, base.as_deref().map(Path::new)))).await
}

#[tauri::command]
async fn complete(text: String) -> Result<Vec<String>> {
    wait(move || Ok(listing::complete(&text))).await
}

#[tauri::command]
async fn folder_size<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, id: u64, path: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let task = app.task(window.label(), id);
        listing::folder_size(id, &to_path(&path)?, &|| task.cancelled(), &mut |sum| {
            crate::app::emit_to(window.app_handle(), window.label(), CoreEvent::FolderSize(sum.clone()));
        });
        Ok(())
    })
    .await
}

#[tauri::command]
async fn search_in<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    root: String,
    text: String,
    include_hidden: bool,
) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let task = app.task(window.label(), id);
        let query = search::Query { id, root: &to_path(&root)?, text: &text, include_hidden };
        search::run(&query, &|| task.cancelled(), &mut |found| {
            crate::app::emit_to(window.app_handle(), window.label(), CoreEvent::Search(found));
        });
        Ok(())
    })
    .await
}

// ── 최근 파일과 자주 가는 폴더 ────────────────────────────────

#[tauri::command]
async fn recent_files(app: Shared<'_>) -> Result<Vec<RecentItem>> {
    let store = app.store.clone();
    wait(move || recent::files(&store, now_ms())).await
}

#[tauri::command]
async fn frequent_folders(app: Shared<'_>) -> Result<Vec<FrequentFolder>> {
    let store = app.store.clone();
    wait(move || recent::frequent(&store, now_ms())).await
}

#[tauri::command(async)]
fn hide_recent<R: Runtime>(handle: AppHandle<R>, app: Shared, path: Option<String>) -> Result<()> {
    match path {
        Some(path) => app.store.hide_recent(&to_path(&path)?, now_ms())?,
        None => app.store.clear_recent(now_ms())?,
    }
    emit(&handle, CoreEvent::Recent);
    Ok(())
}

#[tauri::command(async)]
fn excluded_folders(app: Shared) -> Result<Vec<String>> {
    app.store.excluded()
}

#[tauri::command(async)]
fn exclude_folder<R: Runtime>(handle: AppHandle<R>, app: Shared, path: String, excluded: bool) -> Result<()> {
    app.store.set_excluded(&to_path(&path)?, excluded)?;
    emit(&handle, CoreEvent::Recent);
    Ok(())
}

// ── 즐겨찾기 ──────────────────────────────────────────────────

fn favorites_changed<R: Runtime>(handle: &AppHandle<R>, app: &App) -> Result<()> {
    emit(handle, CoreEvent::Favorites(app.store.favorites()?));
    Ok(())
}

/// 이미 등록한 폴더면 `false`
#[tauri::command(async)]
fn add_favorite<R: Runtime>(
    handle: AppHandle<R>,
    app: Shared,
    path: String,
    label: Option<String>,
    at: Option<i64>,
) -> Result<bool> {
    let path = to_path(&path)?;
    let meta = std::fs::metadata(&path).map_err(|e| AppError::from(e).at(&path))?;
    let label = label.filter(|label| !label.trim().is_empty() && *label != paths::file_name(&path));
    let added = app.store.add_favorite(&path, meta.is_dir(), label.as_deref(), at)?;
    favorites_changed(&handle, &app)?;
    Ok(added)
}

#[tauri::command(async)]
fn remove_favorite(app: Shared, id: i64) -> Result<()> {
    app.engine.remove_favorite(id)
}

#[tauri::command(async)]
fn rename_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared, id: i64, label: String) -> Result<()> {
    app.store.rename_favorite(id, &label)?;
    favorites_changed(&handle, &app)
}

#[tauri::command(async)]
fn move_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared, id: i64, to: usize) -> Result<()> {
    app.store.move_favorite(id, to)?;
    favorites_changed(&handle, &app)
}

/// 사라진 폴더의 위치를 다시 지정한다.
#[tauri::command(async)]
fn relocate_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared, from: String, to: String) -> Result<()> {
    let to = to_path(&to)?;
    if !to.is_dir() {
        return Err(AppError::new(explorer_core::error::ErrorCode::NotFound, "폴더가 아닙니다").at(&to));
    }
    app.store.relocate(&to_path(&from)?, &to)?;
    favorites_changed(&handle, &app)
}

// ── 파일 작업 ─────────────────────────────────────────────────

#[tauri::command(async)]
fn transfer<R: Runtime>(window: WebviewWindow<R>, app: Shared, mode: Mode, paths: Vec<String>, dir: String) -> Result<()> {
    app.engine.transfer(window.label(), mode, to_paths(&paths)?, to_path(&dir)?);
    Ok(())
}

/// 바로 가기를 만들고, 만든 것의 경로를 돌려준다.
#[tauri::command]
async fn link(app: Shared<'_>, paths: Vec<String>, dir: String) -> Result<Vec<String>> {
    let engine = app.engine.clone();
    wait(move || Ok(shown(&engine.link(&to_paths(&paths)?, &to_path(&dir)?)?))).await
}

#[tauri::command(async)]
fn move_targets(app: Shared) -> Result<Vec<String>> {
    Ok(shown(&app.store.move_targets()?))
}

#[tauri::command(async)]
fn trash<R: Runtime>(window: WebviewWindow<R>, app: Shared, paths: Vec<String>) -> Result<()> {
    app.engine.trash(window.label(), to_paths(&paths)?);
    Ok(())
}

#[tauri::command(async)]
fn delete<R: Runtime>(window: WebviewWindow<R>, app: Shared, paths: Vec<String>) -> Result<()> {
    app.engine.delete(window.label(), to_paths(&paths)?);
    Ok(())
}

#[tauri::command]
async fn rename<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, path: String, name: String, admin: bool) -> Result<String> {
    let engine = app.engine.clone();
    let owner = admin.then(|| owner(&window));
    wait(move || Ok(paths::display(&engine.rename(&to_path(&path)?, &name, owner)?))).await
}

#[tauri::command]
async fn rename_many(app: Shared<'_>, paths: Vec<String>, base: String) -> Result<Vec<String>> {
    let engine = app.engine.clone();
    wait(move || Ok(shown(&engine.rename_many(&to_paths(&paths)?, &base)?))).await
}

#[tauri::command]
async fn new_folder<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, dir: String, admin: bool) -> Result<String> {
    let engine = app.engine.clone();
    let owner = admin.then(|| owner(&window));
    wait(move || Ok(paths::display(&engine.new_folder(&to_path(&dir)?, owner)?))).await
}

#[tauri::command]
async fn new_file(app: Shared<'_>, dir: String, ext: String) -> Result<String> {
    let engine = app.engine.clone();
    wait(move || Ok(paths::display(&engine.new_file(&to_path(&dir)?, &ext)?))).await
}

#[tauri::command]
async fn new_shortcut(dir: String) -> Result<()> {
    wait(move || platform::new_shortcut(&to_path(&dir)?)).await
}

#[tauri::command]
async fn new_templates() -> Result<Vec<NewTemplate>> {
    wait(|| Ok(platform::new_templates())).await
}

#[tauri::command(async)]
fn undo<R: Runtime>(window: WebviewWindow<R>, app: Shared) {
    app.engine.undo(window.label());
}

#[tauri::command(async)]
fn redo<R: Runtime>(window: WebviewWindow<R>, app: Shared) {
    app.engine.redo(window.label());
}

#[tauri::command(async)]
fn pause_job(app: Shared, id: u64, paused: bool) {
    app.engine.pause(id, paused);
}

#[tauri::command(async)]
fn cancel_job(app: Shared, id: u64) {
    app.engine.cancel(id);
}

#[tauri::command(async)]
fn decide(app: Shared, id: u64, decisions: Vec<Decision>) {
    app.engine.decide(id, decisions);
}

#[tauri::command(async)]
fn retry_job(app: Shared, id: u64) {
    app.engine.retry(id);
}

#[tauri::command]
async fn elevate_job<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, id: u64) -> Result<()> {
    let (engine, owner) = (app.engine.clone(), owner(&window));
    wait(move || engine.elevate(id, owner)).await
}

#[tauri::command(async)]
fn dismiss_job(app: Shared, id: u64) {
    app.engine.dismiss(id);
}

// ── 휴지통 ────────────────────────────────────────────────────

#[tauri::command]
async fn trash_entries() -> Result<Vec<TrashEntry>> {
    wait(platform::trash_entries).await
}

#[tauri::command(async)]
fn restore<R: Runtime>(window: WebviewWindow<R>, app: Shared, ids: Vec<String>) {
    app.engine.restore(window.label(), ids);
}

/// 고른 것만, 또는 `ids`가 없으면 모두 완전히 지운다.
#[tauri::command]
async fn purge<R: Runtime>(handle: AppHandle<R>, app: Shared<'_>, ids: Option<Vec<String>>) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let result = match ids {
            Some(ids) => platform::purge_ids(&ids),
            None => platform::empty_trash(),
        };
        emit(&handle, CoreEvent::Trash);
        app.system.refresh();
        result
    })
    .await
}

// ── 클립보드와 끌어 놓기 ──────────────────────────────────────

#[tauri::command(async)]
fn copy<R: Runtime>(handle: AppHandle<R>, paths: Vec<String>, cut: bool) -> Result<()> {
    platform::set_clipboard(&to_paths(&paths)?, cut)?;
    emit(&handle, CoreEvent::Clipboard(system::clipboard()));
    Ok(())
}

/// 붙여넣는다. 잘라낸 것은 한 번만 붙여넣을 수 있다.
#[tauri::command(async)]
fn paste<R: Runtime>(window: WebviewWindow<R>, app: Shared, dir: String) -> Result<()> {
    let clipboard = system::clipboard();
    if clipboard.paths.is_empty() {
        return Ok(());
    }
    let mode = if clipboard.cut { Mode::Move } else { Mode::Copy };
    app.engine.transfer(window.label(), mode, to_paths(&clipboard.paths)?, to_path(&dir)?);
    if clipboard.cut {
        platform::clear_clipboard();
        emit(window.app_handle(), CoreEvent::Clipboard(system::clipboard()));
    }
    Ok(())
}

/// 창 밖으로 끌어낸 파일을 Windows에 넘긴다. 다른 프로그램에 놓을 때까지 돌아오지 않는다.
#[tauri::command]
async fn drag_out<R: Runtime>(window: WebviewWindow<R>, paths: Vec<String>) -> Result<()> {
    let paths = to_paths(&paths)?;
    let (tx, rx) = mpsc::channel();
    let owner = owner(&window);
    // 마우스를 잡고 있는 창의 스레드에서 시작해야 한다.
    let start = move || drop(tx.send(platform::drag_out(&paths, owner)));
    window.run_on_main_thread(start).map_err(|e| AppError::other(e.to_string()))?;
    wait(move || rx.recv().unwrap_or_else(|_| Err(no_window()))).await
}

#[tauri::command(async)]
fn modifiers() -> Modifiers {
    platform::modifiers()
}

// ── Windows 기능 ──────────────────────────────────────────────

#[tauri::command]
async fn open<R: Runtime>(handle: AppHandle<R>, app: Shared<'_>, path: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let path = to_path(&path)?;
        platform::open(&path).map_err(|e| e.at(&path))?;
        app.store.add_recent(&path, now_ms())?;
        emit(&handle, CoreEvent::Recent);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn open_with<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    path: String,
    program: Option<String>,
) -> Result<()> {
    let (app, owner) = (app.inner().clone(), owner(&window));
    wait(move || {
        let path = to_path(&path)?;
        match program {
            Some(program) => platform::open_with(&path, &program),
            None => platform::choose_program(&path, owner),
        }
        .map_err(|e| e.at(&path))?;
        app.store.add_recent(&path, now_ms())
    })
    .await
}

#[tauri::command]
async fn programs(path: String) -> Result<Programs> {
    wait(move || Ok(platform::programs(&to_path(&path)?))).await
}

#[tauri::command]
async fn run_as_admin(path: String) -> Result<()> {
    wait(move || platform::run_as_admin(&to_path(&path)?)).await
}

#[tauri::command]
async fn open_terminal(dir: String) -> Result<()> {
    wait(move || platform::open_terminal(&to_path(&dir)?)).await
}

#[tauri::command]
async fn open_in_explorer(path: String) -> Result<()> {
    wait(move || platform::open_in_explorer(&to_place(&path)?)).await
}

#[tauri::command]
async fn show_properties<R: Runtime>(window: WebviewWindow<R>, paths: Vec<String>) -> Result<()> {
    let owner = owner(&window);
    wait(move || platform::show_properties(&to_paths(&paths)?, owner)).await
}

/// 원래 탐색기의 우클릭 메뉴. `background`면 폴더의 빈 곳을 누른 메뉴다. 자리는 창의 왼쪽 위에서 잰 실제 픽셀이다.
#[tauri::command]
async fn windows_menu<R: Runtime>(window: WebviewWindow<R>, paths: Vec<String>, background: bool, x: f64, y: f64) -> Result<()> {
    let at = window.inner_position().map_err(|e| AppError::other(e.to_string()))?;
    let (x, y) = (at.x + x as i32, at.y + y as i32);
    let owner = owner(&window);
    wait(move || platform::show_menu(&to_paths(&paths)?, background, owner, x, y)).await
}

#[tauri::command]
async fn shortcut_target(path: String) -> Result<Option<ShortcutTarget>> {
    wait(move || Ok(platform::shortcut_target(&to_path(&path)?))).await
}

// ── 설정 ──────────────────────────────────────────────────────

#[tauri::command(async)]
fn set_settings<R: Runtime>(handle: AppHandle<R>, app: Shared, settings: Settings) -> Result<()> {
    app.store.set_settings(&settings)?;
    emit(&handle, CoreEvent::Settings(settings));
    Ok(())
}

/// 폴더 하나의 보기를 정한다. 폴더가 없으면 모든 폴더에 같은 보기를 쓴다.
#[tauri::command(async)]
fn set_view<R: Runtime>(handle: AppHandle<R>, app: Shared, path: Option<String>, view: FolderView) -> Result<()> {
    match path {
        Some(path) => app.store.set_folder_view(&to_path(&path)?, &view)?,
        None => {
            app.store.clear_folder_views()?;
            set_settings(handle.clone(), app.clone(), Settings { default_view: view, ..app.store.settings()? })?;
        }
    }
    emit(&handle, CoreEvent::FolderViews(app.store.folder_views()?));
    Ok(())
}

pub fn handler<R: Runtime>() -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        boot,
        ready,
        save_tabs,
        open_window,
        close_window,
        leave,
        drag_tab,
        drag_tab_end,
        drop_tab,
        list_dir,
        cancel,
        watch,
        entry,
        resolve,
        complete,
        folder_size,
        search_in,
        recent_files,
        frequent_folders,
        hide_recent,
        excluded_folders,
        exclude_folder,
        add_favorite,
        remove_favorite,
        rename_favorite,
        move_favorite,
        relocate_favorite,
        transfer,
        link,
        move_targets,
        trash,
        delete,
        rename,
        rename_many,
        new_folder,
        new_file,
        new_shortcut,
        new_templates,
        undo,
        redo,
        pause_job,
        cancel_job,
        decide,
        retry_job,
        elevate_job,
        dismiss_job,
        trash_entries,
        restore,
        purge,
        copy,
        paste,
        drag_out,
        modifiers,
        open,
        open_with,
        programs,
        run_as_admin,
        open_terminal,
        open_in_explorer,
        show_properties,
        windows_menu,
        shortcut_target,
        set_settings,
        set_view,
    ]
}
