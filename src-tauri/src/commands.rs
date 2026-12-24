//! 화면이 부를 수 있는 명령 전부. 화면은 여기에 없는 일을 할 수 없다.

use crate::{
    app::{emit, no_window},
    preview, system, update,
    windows::{self, owner, Dropped},
    App,
};
use explorer_core::{
    connections::{read_address as read_text, Peek},
    error::{AppError, ErrorCode, Result},
    listing::{self, to_path, to_place},
    model::{
        Address, AddressKind, Boot, Connection, ConnectionDraft, CoreEvent, Decision, Entry, FolderView,
        FrequentFolder, ListingPart, LoginDraft, NewTemplate, Programs, RecentItem, Resolved, Settings, ShortcutTarget,
        TrashEntry, ViewChange,
    },
    ops::Mode,
    paths,
    platform::{self, Modifiers},
    recent, search,
    store::now_ms,
    watch::Wanted,
};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
};
use tauri::{ipc::Invoke, AppHandle, Manager, Runtime, State, WebviewWindow};

pub type Shared<'a> = State<'a, Arc<App>>;

/// 디스크나 Windows가 답할 때까지 기다릴 수 있는 일은 따로 떼어 돌린다. 화면은 멈추지 않는다.
pub async fn wait<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| AppError::other(e.to_string()))?
}

/// 읽거나 여는 것. 연결한 곳이면 먼저 접속한다.
pub fn reach(app: &App, path: &str) -> Result<PathBuf> {
    let path = to_path(path)?;
    app.connections.reach(&path)?;
    Ok(path)
}

fn reach_all(app: &App, list: &[String]) -> Result<Vec<PathBuf>> {
    list.iter().map(|path| reach(app, path)).collect()
}

/// 바꾸거나 지우는 것. 보기 전용으로 연결한 곳이면 거절한다.
fn change(app: &App, path: &str) -> Result<PathBuf> {
    app.connections.check_writable(&to_path(path)?)?;
    reach(app, path)
}

fn change_all(app: &App, list: &[String]) -> Result<Vec<PathBuf>> {
    list.iter().map(|path| change(app, path)).collect()
}

/// 이미 한 일을 되돌리거나 다시 할 때도 보기 전용은 지킨다.
fn check_again(app: &App, list: &[PathBuf]) -> Result<()> {
    list.iter().try_for_each(|path| app.connections.check_writable(path))?;
    list.iter().try_for_each(|path| app.connections.reach(path))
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
        connections: app.connections.list(),
        disks: app.system.disks(),
        locations: app.system.locations(),
        known: platform::known_folders(),
        home: std::env::home_dir().map_or_else(String::new, |home| paths::display(&home)),
        jobs: app.engine.jobs(),
        history: app.engine.history(),
        clipboard: system::clipboard(),
        text_scale: app.system.text_scale(),
        update: app.updates.state(),
        updated: windows::is_newest(window.app_handle(), window.label()) && app.updates.take_fresh(),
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

// ── 업데이트 ──────────────────────────────────────────────────

#[tauri::command]
async fn check_update<R: Runtime>(handle: AppHandle<R>) -> Result<()> {
    update::check(&handle).await
}

/// 받아서 설치하고 앱을 다시 켠다.
#[tauri::command]
async fn install_update<R: Runtime>(handle: AppHandle<R>) -> Result<()> {
    update::install(&handle).await
}

#[tauri::command(async)]
fn cancel_update(app: Shared) {
    app.updates.cancel();
}

// ── 보기 ──────────────────────────────────────────────────────

pub fn asleep(path: &Path) -> AppError {
    AppError::new(ErrorCode::NotConnected, "아직 연결하지 않았습니다").at(path)
}

/// 폴더를 읽는다. `visit`은 사용자가 직접 열었을 때만, `quiet`은 사용자가 시키지 않았을 때만 참이다.
/// 시키지 않은 일로는 접속하지 않고 로그인도 묻지 않는다.
#[tauri::command]
async fn list_dir<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    path: String,
    visit: bool,
    quiet: bool,
) -> Result<Vec<Entry>> {
    let app = app.inner().clone();
    wait(move || {
        let dir = to_place(&path)?;
        if quiet && app.connections.peek(&dir) == Peek::Asleep {
            return Err(asleep(&dir));
        }
        let task = app.task(window.label(), id);
        let entries = app.connections.with_login(&dir, || {
            listing::list(&dir, &|| task.cancelled(), &mut |part| {
                let part = ListingPart { id, entries: part.to_vec() };
                crate::app::emit_to(window.app_handle(), window.label(), CoreEvent::Listing(part));
            })
        })?;
        // 남은 용량은 목록을 기다리게 하지 않고 따로 읽는다.
        let measuring = app.clone();
        let place = dir.clone();
        tauri::async_runtime::spawn_blocking(move || measuring.connections.measure(&place));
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
/// 그 가운데 `trees`는 안의 폴더를 펼쳐 보고 있는 것이고, `whole`은 하위 폴더의 파일까지 한꺼번에 보고 있는 것이다.
#[tauri::command(async)]
fn watch<R: Runtime>(window: WebviewWindow<R>, app: Shared, dirs: Vec<String>, trees: Vec<String>, whole: Vec<String>) {
    let paths = |list: Vec<String>| list.iter().filter_map(|dir| to_path(dir).ok()).collect();
    app.engine.watcher().set(window.label(), Wanted { dirs: paths(dirs), trees: paths(trees), whole: paths(whole) });
}

/// 항목 하나의 정보. 오른쪽 패널이 저절로 묻는 것이라 이것 때문에 접속하지는 않는다.
#[tauri::command]
async fn entry(app: Shared<'_>, path: String) -> Result<Entry> {
    let app = app.inner().clone();
    wait(move || {
        let path = to_path(&path)?;
        if app.connections.peek(&path) == Peek::Asleep {
            return Err(asleep(&path));
        }
        app.connections.with_login(&path, || listing::entry(&path).map_err(|e| AppError::from(e).at(&path)))
    })
    .await
}

/// 등록하지 않은 다른 컴퓨터의 주소면 접속하지 않고 주소라고만 알린다.
#[tauri::command]
async fn resolve(app: Shared<'_>, text: String, base: Option<String>) -> Result<Resolved> {
    let app = app.inner().clone();
    wait(move || {
        let base = base.as_deref().map(Path::new);
        let Some(address) = read_text(&text, false).filter(|address| address.kind != AddressKind::Website) else {
            if let Some(base) = base {
                app.connections.reach(base)?;
            }
            return Ok(listing::resolve(&text, base));
        };
        let path = Path::new(&address.path);
        if address.kind != AddressKind::Share || !app.connections.knows(path) {
            return Ok(Resolved::Address { address: text.trim().to_string() });
        }
        app.connections.with_login(path, || Ok(listing::resolve(&address.path, None)))
    })
    .await
}

#[tauri::command]
async fn complete(app: Shared<'_>, text: String) -> Result<Vec<String>> {
    let app = app.inner().clone();
    wait(move || {
        // 적는 동안에 접속하지는 않는다.
        let open = app.connections.peek(&platform::expand(&text)) == Peek::Now;
        Ok(if open { listing::complete(&text) } else { Vec::new() })
    })
    .await
}

#[tauri::command]
async fn folder_size<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, id: u64, path: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let task = app.task(window.label(), id);
        listing::folder_size(id, &reach(&app, &path)?, &|| task.cancelled(), &mut |sum| {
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
        let query = search::Query { id, root: &reach(&app, &root)?, text: &text, include_hidden };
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
    let app = app.inner().clone();
    wait(move || recent::files(&app.store, now_ms(), &|path| app.connections.peek(path))).await
}

#[tauri::command]
async fn frequent_folders(app: Shared<'_>) -> Result<Vec<FrequentFolder>> {
    let app = app.inner().clone();
    wait(move || recent::frequent(&app.store, now_ms(), &|path| app.connections.peek(path))).await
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
#[tauri::command]
async fn add_favorite<R: Runtime>(
    handle: AppHandle<R>,
    app: Shared<'_>,
    path: String,
    label: Option<String>,
    at: Option<i64>,
) -> Result<bool> {
    let app = app.inner().clone();
    wait(move || {
        let path = reach(&app, &path)?;
        let meta = std::fs::metadata(&path).map_err(|e| AppError::from(e).at(&path))?;
        let label = label.filter(|label| !label.trim().is_empty() && *label != paths::file_name(&path));
        let added = app.store.add_favorite(&path, meta.is_dir(), label.as_deref(), at)?;
        favorites_changed(&handle, &app)?;
        Ok(added)
    })
    .await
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
#[tauri::command]
async fn relocate_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared<'_>, from: String, to: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let to = reach(&app, &to)?;
        if !to.is_dir() {
            return Err(AppError::new(ErrorCode::NotFound, "폴더가 아닙니다").at(&to));
        }
        app.store.relocate(&to_path(&from)?, &to)?;
        favorites_changed(&handle, &app)
    })
    .await
}

// ── 연결한 주소 ───────────────────────────────────────────────

/// 주소를 적는 동안 종류를 알려 준다. 접속하지는 않는다.
#[tauri::command(async)]
fn read_address(text: String) -> Option<Address> {
    read_text(&text, true)
}

/// 답하지 않는 주소는 오래 걸린다. `task`는 기다리다가 그만둘 때 `cancel`에 넘기는 번호다.
#[tauri::command]
async fn add_connection<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    task: u64,
    draft: ConnectionDraft,
) -> Result<Connection> {
    let (app, task) = (app.inner().clone(), app.task(window.label(), task));
    wait(move || app.connections.add(draft, &|| task.cancelled())).await
}

#[tauri::command]
async fn edit_connection<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    task: u64,
    id: i64,
    draft: ConnectionDraft,
) -> Result<Connection> {
    let (app, task) = (app.inner().clone(), app.task(window.label(), task));
    wait(move || app.connections.edit(id, draft, &|| task.cancelled())).await
}

/// `path`는 로그인이 필요하다고 알린 오류의 경로다.
#[tauri::command]
async fn log_in<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    task: u64,
    path: String,
    draft: LoginDraft,
) -> Result<()> {
    let (app, task) = (app.inner().clone(), app.task(window.label(), task));
    wait(move || app.connections.log_in(&to_place(&path)?, draft, &|| task.cancelled())).await
}

#[tauri::command]
async fn reconnect(app: Shared<'_>, id: i64) -> Result<()> {
    let app = app.inner().clone();
    wait(move || app.connections.reconnect(id)).await
}

#[tauri::command]
async fn disconnect(app: Shared<'_>, id: i64) -> Result<()> {
    let app = app.inner().clone();
    wait(move || app.connections.disconnect(id, &|path| app.engine.uses(path))).await
}

#[tauri::command]
async fn remove_connection(app: Shared<'_>, id: i64) -> Result<()> {
    let app = app.inner().clone();
    wait(move || app.connections.remove(id)).await
}

#[tauri::command(async)]
fn rename_connection(app: Shared, id: i64, label: String) -> Result<()> {
    app.connections.rename(id, &label)
}

#[tauri::command(async)]
fn move_connection(app: Shared, id: i64, to: usize) -> Result<()> {
    app.connections.move_to(id, to)
}

#[tauri::command(async)]
fn set_read_only(app: Shared, id: i64, read_only: bool) -> Result<()> {
    app.connections.set_read_only(id, read_only)
}

// ── 파일 작업 ─────────────────────────────────────────────────

/// 옮기면 원본도 사라지므로 원본이 있는 곳도 바꿀 수 있어야 한다.
fn send(app: &App, window: &str, mode: Mode, from: &[String], dir: &str) -> Result<()> {
    let dir = change(app, dir)?;
    let from = if mode == Mode::Move { change_all(app, from)? } else { reach_all(app, from)? };
    app.engine.transfer(window, mode, from, dir);
    Ok(())
}

#[tauri::command]
async fn transfer<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    mode: Mode,
    paths: Vec<String>,
    dir: String,
) -> Result<()> {
    let app = app.inner().clone();
    wait(move || send(&app, window.label(), mode, &paths, &dir)).await
}

/// 바로 가기를 만들고, 만든 것의 경로를 돌려준다.
#[tauri::command]
async fn link(app: Shared<'_>, paths: Vec<String>, dir: String) -> Result<Vec<String>> {
    let app = app.inner().clone();
    wait(move || Ok(shown(&app.engine.link(&reach_all(&app, &paths)?, &change(&app, &dir)?)?))).await
}

#[tauri::command(async)]
fn move_targets(app: Shared) -> Result<Vec<String>> {
    Ok(shown(&app.store.move_targets()?))
}

#[tauri::command]
async fn trash<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, paths: Vec<String>) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        app.engine.trash(window.label(), change_all(&app, &paths)?);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn delete<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, paths: Vec<String>) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        app.engine.delete(window.label(), change_all(&app, &paths)?);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn rename<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    path: String,
    name: String,
    admin: bool,
) -> Result<String> {
    let app = app.inner().clone();
    let owner = admin.then(|| owner(&window));
    wait(move || Ok(paths::display(&app.engine.rename(&change(&app, &path)?, &name, owner)?))).await
}

#[tauri::command]
async fn rename_many(app: Shared<'_>, paths: Vec<String>, base: String) -> Result<Vec<String>> {
    let app = app.inner().clone();
    wait(move || Ok(shown(&app.engine.rename_many(&change_all(&app, &paths)?, &base)?))).await
}

#[tauri::command]
async fn new_folder<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, dir: String, admin: bool) -> Result<String> {
    let app = app.inner().clone();
    let owner = admin.then(|| owner(&window));
    wait(move || Ok(paths::display(&app.engine.new_folder(&change(&app, &dir)?, owner)?))).await
}

#[tauri::command]
async fn new_file(app: Shared<'_>, dir: String, ext: String) -> Result<String> {
    let app = app.inner().clone();
    wait(move || Ok(paths::display(&app.engine.new_file(&change(&app, &dir)?, &ext)?))).await
}

#[tauri::command]
async fn new_shortcut(app: Shared<'_>, dir: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || platform::new_shortcut(&change(&app, &dir)?)).await
}

#[tauri::command]
async fn new_templates() -> Result<Vec<NewTemplate>> {
    wait(|| Ok(platform::new_templates())).await
}

#[tauri::command]
async fn undo<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        check_again(&app, &app.engine.undo_paths())?;
        app.engine.undo(window.label());
        Ok(())
    })
    .await
}

#[tauri::command]
async fn redo<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        check_again(&app, &app.engine.redo_paths())?;
        app.engine.redo(window.label());
        Ok(())
    })
    .await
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

#[tauri::command]
async fn retry_job(app: Shared<'_>, id: u64) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        check_again(&app, &app.engine.retry_paths(id))?;
        app.engine.retry(id);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn elevate_job<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, id: u64) -> Result<()> {
    let (app, owner) = (app.inner().clone(), owner(&window));
    wait(move || {
        check_again(&app, &app.engine.retry_paths(id))?;
        app.engine.elevate(id, owner)
    })
    .await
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
fn copy<R: Runtime>(handle: AppHandle<R>, app: Shared, paths: Vec<String>, cut: bool) -> Result<()> {
    let paths: Vec<PathBuf> = paths.iter().map(|path| to_path(path)).collect::<Result<_>>()?;
    if cut {
        paths.iter().try_for_each(|path| app.connections.check_writable(path))?;
    }
    platform::set_clipboard(&paths, cut)?;
    emit(&handle, CoreEvent::Clipboard(system::clipboard()));
    Ok(())
}

/// 붙여넣는다. 잘라낸 것은 한 번만 붙여넣을 수 있다.
#[tauri::command]
async fn paste<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, dir: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let clipboard = system::clipboard();
        if clipboard.paths.is_empty() {
            return Ok(());
        }
        let mode = if clipboard.cut { Mode::Move } else { Mode::Copy };
        send(&app, window.label(), mode, &clipboard.paths, &dir)?;
        if clipboard.cut {
            platform::clear_clipboard();
            emit(window.app_handle(), CoreEvent::Clipboard(system::clipboard()));
        }
        Ok(())
    })
    .await
}

/// 창 밖으로 끌어낸 파일을 Windows에 넘긴다. 다른 프로그램에 놓을 때까지 돌아오지 않는다.
#[tauri::command]
async fn drag_out<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, paths: Vec<String>) -> Result<()> {
    let app = app.inner().clone();
    let paths = wait(move || {
        let paths = reach_all(&app, &paths)?;
        // 보기 전용인 곳에서는 복사만 할 수 있다. 옮기면 원본이 사라진다.
        let movable = paths.iter().all(|path| app.connections.check_writable(path).is_ok());
        Ok((paths, movable))
    });
    let (paths, movable) = paths.await?;
    let (tx, rx) = mpsc::channel();
    let owner = owner(&window);
    // 마우스를 잡고 있는 창의 스레드에서 시작해야 한다.
    let start = move || drop(tx.send(platform::drag_out(&paths, movable, owner)));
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
        let path = reach(&app, &path)?;
        platform::open(&path).map_err(|e| e.at(&path))?;
        app.store.add_recent(&path, now_ms())?;
        emit(&handle, CoreEvent::Recent);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn open_with<R: Runtime>(
    handle: AppHandle<R>,
    window: WebviewWindow<R>,
    app: Shared<'_>,
    path: String,
    program: Option<String>,
) -> Result<()> {
    let (app, owner) = (app.inner().clone(), owner(&window));
    wait(move || {
        let path = reach(&app, &path)?;
        match program {
            Some(program) => platform::open_with(&path, &program),
            None => platform::choose_program(&path, owner),
        }
        .map_err(|e| e.at(&path))?;
        app.store.add_recent(&path, now_ms())?;
        emit(&handle, CoreEvent::Recent);
        Ok(())
    })
    .await
}

/// Windows의 연결 프로그램 창. 여기에서 기본 프로그램을 바꾼다.
#[tauri::command]
async fn change_program(app: Shared<'_>, path: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || platform::change_program(&reach(&app, &path)?)).await
}

#[tauri::command]
async fn programs(path: String) -> Result<Programs> {
    wait(move || Ok(platform::programs(&to_path(&path)?))).await
}

#[tauri::command]
async fn run_as_admin(app: Shared<'_>, path: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || platform::run_as_admin(&reach(&app, &path)?)).await
}

#[tauri::command]
async fn open_terminal(app: Shared<'_>, dir: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || platform::open_terminal(&reach(&app, &dir)?)).await
}

#[tauri::command]
async fn open_in_explorer(app: Shared<'_>, path: String) -> Result<()> {
    let app = app.inner().clone();
    wait(move || {
        let place = to_place(&path)?;
        app.connections.reach(&place)?;
        platform::open_in_explorer(&place)
    })
    .await
}

#[tauri::command]
async fn open_website(url: String) -> Result<()> {
    wait(move || platform::open_website(&url)).await
}

#[tauri::command]
async fn show_properties<R: Runtime>(window: WebviewWindow<R>, app: Shared<'_>, paths: Vec<String>) -> Result<()> {
    let (app, owner) = (app.inner().clone(), owner(&window));
    wait(move || platform::show_properties(&reach_all(&app, &paths)?, owner)).await
}

/// 원래 탐색기의 우클릭 메뉴. `background`면 폴더의 빈 곳을 누른 메뉴다. 자리는 창의 왼쪽 위에서 잰 실제 픽셀이다.
/// 이 메뉴로는 이름을 바꾸고 지울 수 있어서 보기 전용인 곳에서는 띄우지 않는다.
#[tauri::command]
async fn windows_menu<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    paths: Vec<String>,
    background: bool,
    x: f64,
    y: f64,
) -> Result<()> {
    let at = window.inner_position().map_err(|e| AppError::other(e.to_string()))?;
    let (x, y) = (at.x + x as i32, at.y + y as i32);
    let (app, owner) = (app.inner().clone(), owner(&window));
    wait(move || platform::show_menu(&change_all(&app, &paths)?, background, owner, x, y)).await
}

#[tauri::command]
async fn shortcut_target(app: Shared<'_>, path: String) -> Result<Option<ShortcutTarget>> {
    let app = app.inner().clone();
    wait(move || {
        let path = reach(&app, &path)?;
        let target = platform::shortcut_target(&path);
        // 등록해 두고 아직 접속하지 않은 곳을 가리키면 접속한 뒤에 다시 본다.
        let asleep = |target: &ShortcutTarget| app.connections.peek(Path::new(&target.path)) == Peek::Asleep;
        match target {
            Some(target) if asleep(&target) => {
                app.connections.reach(Path::new(&target.path))?;
                Ok(platform::shortcut_target(&path))
            }
            target => Ok(target),
        }
    })
    .await
}

// ── 설정 ──────────────────────────────────────────────────────

#[tauri::command(async)]
fn set_settings<R: Runtime>(handle: AppHandle<R>, app: Shared, settings: Settings) -> Result<()> {
    app.store.set_settings(&settings)?;
    emit(&handle, CoreEvent::Settings(settings));
    Ok(())
}

/// 폴더 하나에서 바꾼 보기를 적는다.
#[tauri::command(async)]
fn set_view<R: Runtime>(handle: AppHandle<R>, app: Shared, path: String, view: ViewChange) -> Result<()> {
    app.store.set_folder_view(&to_path(&path)?, &view)?;
    emit(&handle, CoreEvent::FolderViews(app.store.folder_views()?));
    Ok(())
}

/// 모든 폴더에 같은 보기를 쓴다.
#[tauri::command(async)]
fn set_every_view<R: Runtime>(handle: AppHandle<R>, app: Shared, view: FolderView) -> Result<()> {
    app.store.clear_folder_views()?;
    emit(&handle, CoreEvent::Settings(app.store.change_settings(|settings| settings.default_view = view)?));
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
        check_update,
        install_update,
        cancel_update,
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
        read_address,
        add_connection,
        edit_connection,
        log_in,
        reconnect,
        disconnect,
        remove_connection,
        rename_connection,
        move_connection,
        set_read_only,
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
        change_program,
        programs,
        run_as_admin,
        open_terminal,
        open_in_explorer,
        open_website,
        show_properties,
        windows_menu,
        shortcut_target,
        set_settings,
        set_view,
        set_every_view,
        preview::preview_file,
        preview::preview_text,
        preview::preview_bytes,
        preview::picture_info,
        preview::thumbnail,
        preview::list_archive,
        preview::open_table,
        preview::table_rows,
        preview::sort_table,
        preview::find_in_table,
        preview::table_hit,
        preview::sum_table,
        preview::copy_table,
        preview::close_table,
    ]
}
