//! 화면이 부를 수 있는 명령 전부. 화면은 여기에 없는 일을 할 수 없다.

use crate::{
    app::{emit, no_window},
    archive, clean, preview, project, tidy, update,
    windows::{self, owner, Dropped},
    App,
};
use explorer_core::{
    connections::{read_address as read_text, Peek},
    error::{guarded, AppError, At, ErrorCode, Result},
    listing::{self, to_path, to_place},
    model::{
        Address, AddressKind, Boot, Connection, ConnectionDraft, CoreEvent, Decision, Entry, FolderView,
        FrequentFolder, ListingPart, LoginDraft, NewTemplate, Programs, RecentItem, Resolved, SearchProgress, Settings,
        ShortcutTarget, SurveyView, TrashEntry, ViewChange, VisitedFolder,
    },
    ops::Mode,
    paths,
    platform::{self, Modifiers},
    recent::{self, Reachable},
    search::{self, Finds, Query},
    store::now_ms,
    survey::Survey,
    watch::Wanted,
};
use serde_json::Value;
use std::{
    iter,
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
    thread,
    time::Duration,
};
use tauri::{ipc::Invoke, AppHandle, Manager, Runtime, State, WebviewWindow};

pub type Shared<'a> = State<'a, Arc<App>>;

/// 읽거나 여는 것. 연결한 곳이면 먼저 접속한다.
pub fn reach(app: &App, path: &str) -> Result<PathBuf> {
    let path = to_path(path)?;
    app.connections.reach(&path)?;
    Ok(path)
}

pub fn reach_all(app: &App, list: &[String]) -> Result<Vec<PathBuf>> {
    list.iter().map(|path| reach(app, path)).collect()
}

/// 바꾸거나 지우는 것. 보기 전용으로 연결한 곳이면 거절한다.
pub fn change(app: &App, path: &str) -> Result<PathBuf> {
    app.connections.check_writable(&to_path(path)?)?;
    reach(app, path)
}

fn change_all(app: &App, list: &[String]) -> Result<Vec<PathBuf>> {
    list.iter().map(|path| change(app, path)).collect()
}

/// 새로 만들 것을 둘 폴더. 쓸 권한이 없는 곳이면 오래 걸리는 일을 시작하기 전에 거절한다.
pub fn change_in(app: &App, dir: &str) -> Result<PathBuf> {
    let dir = change(app, dir)?;
    platform::can_add(&dir).at(&dir)?;
    Ok(dir)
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

#[tauri::command]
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
        clipboard: platform::clipboard(),
        shelf: app.engine.shelf(),
        text_scale: app.system.text_scale(),
        update: app.updates.state(),
        updated: windows::is_newest(window.app_handle(), window.label()) && app.updates.take_fresh(),
        tabs: windows::first_tabs(window.app_handle(), window.label()),
    })
}

#[tauri::command]
fn ready<R: Runtime>(window: WebviewWindow<R>) {
    windows::ready(&window);
}

#[tauri::command]
fn save_tabs<R: Runtime>(window: WebviewWindow<R>, tabs: Value) {
    windows::save_tabs(window.app_handle(), window.label(), tabs);
}

/// 새 창은 메인 스레드 밖에서 만들어야 한다.
#[tauri::command]
fn open_window<R: Runtime>(window: WebviewWindow<R>, tabs: Value) -> Result<()> {
    windows::open_beside(window.app_handle(), Some(window.label()), tabs)
}

#[tauri::command]
fn close_window<R: Runtime>(window: WebviewWindow<R>, all: bool) {
    if all {
        windows::close_all(window.app_handle(), window.label());
    } else {
        windows::close(window.app_handle(), window.label());
    }
}

/// 바탕화면이나 다른 프로그램에서 연 폴더. 이 창의 새 탭으로 연다.
#[tauri::command]
fn asked_folders<R: Runtime>(window: WebviewWindow<R>) -> Vec<String> {
    windows::take_asked(window.app_handle(), window.label())
}

/// Win+E와 바탕화면의 폴더가 이 앱으로 열리게 해 두었는지. Windows에 적힌 것이라 볼 때마다 새로 읽는다.
#[tauri::command]
fn default_explorer() -> bool {
    platform::is_default_explorer()
}

#[tauri::command]
fn set_default_explorer(on: bool) -> Result<()> {
    platform::set_default_explorer(on)
}

#[tauri::command]
fn leave<R: Runtime>(handle: AppHandle<R>, finish: bool) {
    windows::leave(&handle, finish);
}

#[tauri::command]
fn drag_tab<R: Runtime>(window: WebviewWindow<R>, title: String, outside: bool) -> Result<()> {
    windows::drag(window.app_handle(), window.label(), &title, outside)
}

#[tauri::command]
fn drag_tab_end<R: Runtime>(handle: AppHandle<R>) {
    windows::drag_end(&handle);
}

#[tauri::command]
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

#[tauri::command]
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
fn list_dir<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    id: u64,
    path: String,
    visit: bool,
    quiet: bool,
) -> Result<Vec<Entry>> {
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
    let measuring = app.inner().clone();
    let place = dir.clone();
    tauri::async_runtime::spawn_blocking(move || measuring.connections.measure(&place));
    // 자주 가는 곳으로 권할 수 있는 것은 폴더뿐이다.
    if visit && paths::server(&dir).is_none() {
        app.store.add_visit(&dir, now_ms())?;
    }
    Ok(entries)
}

#[tauri::command]
fn cancel<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) {
    app.cancel(window.label(), id);
}

/// 이 창에 보이는 폴더들. 바뀌면 알려 준다.
/// 그 가운데 `trees`는 안의 폴더를 펼쳐 보고 있는 것이고, `whole`은 하위 폴더의 파일까지 한꺼번에 보고 있는 것이다.
#[tauri::command]
fn watch<R: Runtime>(window: WebviewWindow<R>, app: Shared, dirs: Vec<String>, trees: Vec<String>, whole: Vec<String>) {
    let paths = |list: Vec<String>| list.iter().filter_map(|dir| to_path(dir).ok()).collect();
    app.engine.watcher().set(window.label(), Wanted { dirs: paths(dirs), trees: paths(trees), whole: paths(whole) });
}

/// 항목 하나의 정보. 오른쪽 패널이 저절로 묻는 것이라 이것 때문에 접속하지는 않는다.
#[tauri::command]
fn entry(app: Shared, path: String) -> Result<Entry> {
    let path = to_path(&path)?;
    if app.connections.peek(&path) == Peek::Asleep {
        return Err(asleep(&path));
    }
    app.connections.with_login(&path, || listing::entry(&path).map_err(|e| AppError::from(e).at(&path)))
}

/// 등록하지 않은 다른 컴퓨터의 주소면 접속하지 않고 주소라고만 알린다.
#[tauri::command]
fn resolve(app: Shared, text: String, base: Option<String>) -> Result<Resolved> {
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
}

#[tauri::command]
fn complete(app: Shared, text: String) -> Result<Vec<String>> {
    // 적는 동안에 접속하지는 않는다.
    let open = app.connections.peek(&platform::expand(&text)) == Peek::Now;
    Ok(if open { listing::complete(&text) } else { Vec::new() })
}

#[tauri::command]
fn folder_size<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, path: String) -> Result<()> {
    let task = app.task(window.label(), id);
    listing::folder_size(id, &reach(&app, &path)?, &|| task.cancelled(), &mut |sum| {
        crate::app::emit_to(window.app_handle(), window.label(), CoreEvent::FolderSize(sum.clone()));
    });
    Ok(())
}

/// `root` 안에 든 것의 크기를 모두 세기 시작한다. 센 것은 `survey_look`으로 가져간다.
#[tauri::command]
fn survey<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, root: String) -> Result<()> {
    app.engine.surveys.open(window.label(), id, Survey::start(reach(&app, &root)?));
    Ok(())
}

/// `dir`에 대해 지금까지 센 것. 세어 둔 것을 이미 버렸으면 `None`이다. 세는 중이면 `patience`밀리초까지 기다렸다가 준다.
#[tauri::command]
fn survey_look<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    id: u64,
    dir: String,
    largest: bool,
    patience: u64,
) -> Result<Option<SurveyView>> {
    let dir = to_path(&dir)?;
    let patience = Duration::from_millis(patience.min(1000));
    Ok(app.engine.surveys.get(window.label(), id).map(|survey| survey.look(&dir, largest, patience)))
}

/// 이미 센 폴더를 다시 읽는다. 보고 있지 않은 동안 다른 프로그램이 바꾼 것을 맞춘다.
#[tauri::command]
fn survey_reread<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, dir: String) -> Result<()> {
    let dir = to_path(&dir)?;
    if let Some(survey) = app.engine.surveys.get(window.label(), id) {
        survey.changed(iter::once(&*dir));
    }
    Ok(())
}

/// 세기를 멈추거나 이어서 센다.
#[tauri::command]
fn survey_pause<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, paused: bool) {
    if let Some(survey) = app.engine.surveys.get(window.label(), id) {
        survey.pause(paused);
    }
}

#[tauri::command]
fn survey_forget<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) {
    app.engine.surveys.forget(window.label(), id);
}

/// 하위 폴더까지 찾기 시작하고 먼저 찾은 것을 돌려준다. 그다음 것은 `search_more`로 가져간다.
#[tauri::command]
fn search_in<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    id: u64,
    root: String,
    text: String,
    include_hidden: bool,
) -> Result<SearchProgress> {
    let root = reach(&app, &root)?;
    let (task, finds) = (app.task(window.label(), id), Arc::new(Finds::default()));
    app.finds.lock().insert((window.label().to_string(), id), finds.clone());
    thread::spawn(move || {
        search::run(&Query { root: &root, text: &text, include_hidden }, &|| task.cancelled(), &finds);
    });
    Ok(app.found(window.label(), id))
}

#[tauri::command]
fn search_more<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) -> SearchProgress {
    app.found(window.label(), id)
}

// ── 최근 파일과 자주 가는 폴더 ────────────────────────────────

#[tauri::command]
fn recent_files(app: Shared) -> Result<Vec<RecentItem>> {
    recent::files(&app.store, now_ms(), &|path| app.connections.peek(path))
}

#[tauri::command]
fn frequent_folders(app: Shared) -> Result<Vec<FrequentFolder>> {
    recent::frequent(&app.store, now_ms(), &|path| app.connections.peek(path))
}

/// 이름으로 갈 수 있는, 최근에 연 폴더들. `shown`은 그 창에서 방금 보던 폴더다.
#[tauri::command]
fn visited_folders(app: Shared, shown: Vec<PathBuf>) -> Result<Vec<VisitedFolder>> {
    recent::visited(&app.store, now_ms(), shown, &|path| app.connections.peek(path))
}

#[tauri::command]
fn hide_recent<R: Runtime>(handle: AppHandle<R>, app: Shared, path: Option<String>) -> Result<()> {
    match path {
        Some(path) => app.store.hide_recent(&to_path(&path)?, now_ms())?,
        None => app.store.clear_recent(now_ms())?,
    }
    emit(&handle, CoreEvent::Recent);
    Ok(())
}

#[tauri::command]
fn excluded_folders(app: Shared) -> Result<Vec<String>> {
    app.store.excluded()
}

#[tauri::command]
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
fn add_favorite<R: Runtime>(
    handle: AppHandle<R>,
    app: Shared,
    path: String,
    label: Option<String>,
    at: Option<i64>,
) -> Result<bool> {
    let path = reach(&app, &path)?;
    let meta = std::fs::metadata(&path).map_err(|e| AppError::from(e).at(&path))?;
    let label = label.filter(|label| !label.trim().is_empty() && *label != paths::file_name(&path));
    let added = app.store.add_favorite(&path, meta.is_dir(), label.as_deref(), at)?;
    favorites_changed(&handle, &app)?;
    Ok(added)
}

#[tauri::command]
fn remove_favorite(app: Shared, id: i64) -> Result<()> {
    app.engine.remove_favorite(id)
}

#[tauri::command]
fn rename_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared, id: i64, label: String) -> Result<()> {
    app.store.rename_favorite(id, &label)?;
    favorites_changed(&handle, &app)
}

#[tauri::command]
fn move_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared, id: i64, to: usize) -> Result<()> {
    app.store.move_favorite(id, to)?;
    favorites_changed(&handle, &app)
}

/// 사라진 폴더의 위치를 다시 지정한다.
#[tauri::command]
fn relocate_favorite<R: Runtime>(handle: AppHandle<R>, app: Shared, from: String, to: String) -> Result<()> {
    let to = reach(&app, &to)?;
    if !to.is_dir() {
        return Err(AppError::new(ErrorCode::NotFound, "폴더가 아닙니다").at(&to));
    }
    app.store.relocate(&to_path(&from)?, &to)?;
    favorites_changed(&handle, &app)
}

// ── 연결한 주소 ───────────────────────────────────────────────

/// 주소를 적는 동안 종류를 알려 준다. 접속하지는 않는다.
#[tauri::command]
fn read_address(text: String) -> Option<Address> {
    read_text(&text, true)
}

/// 답하지 않는 주소는 오래 걸린다. `task`는 기다리다가 그만둘 때 `cancel`에 넘기는 번호다.
#[tauri::command]
fn add_connection<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    task: u64,
    draft: ConnectionDraft,
) -> Result<Connection> {
    let task = app.task(window.label(), task);
    app.connections.add(draft, &|| task.cancelled())
}

#[tauri::command]
fn edit_connection<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    task: u64,
    id: i64,
    draft: ConnectionDraft,
) -> Result<Connection> {
    let task = app.task(window.label(), task);
    app.connections.edit(id, draft, &|| task.cancelled())
}

/// `path`는 로그인이 필요하다고 알린 오류의 경로다.
#[tauri::command]
fn log_in<R: Runtime>(window: WebviewWindow<R>, app: Shared, task: u64, path: String, draft: LoginDraft) -> Result<()> {
    let task = app.task(window.label(), task);
    app.connections.log_in(&to_place(&path)?, draft, &|| task.cancelled())
}

#[tauri::command]
fn reconnect(app: Shared, id: i64) -> Result<()> {
    app.connections.reconnect(id)
}

#[tauri::command]
fn disconnect(app: Shared, id: i64) -> Result<()> {
    app.connections.disconnect(id, &|path| app.engine.uses(path))
}

#[tauri::command]
fn remove_connection(app: Shared, id: i64) -> Result<()> {
    app.connections.remove(id)
}

#[tauri::command]
fn rename_connection(app: Shared, id: i64, label: String) -> Result<()> {
    app.connections.rename(id, &label)
}

#[tauri::command]
fn move_connection(app: Shared, id: i64, to: usize) -> Result<()> {
    app.connections.move_to(id, to)
}

#[tauri::command]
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
fn transfer<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    mode: Mode,
    paths: Vec<String>,
    dir: String,
) -> Result<()> {
    send(&app, window.label(), mode, &paths, &dir)
}

/// 바로 가기를 만들고, 만든 것의 경로를 돌려준다.
#[tauri::command]
fn link(app: Shared, paths: Vec<String>, dir: String) -> Result<Vec<String>> {
    Ok(shown(&app.engine.link(&reach_all(&app, &paths)?, &change(&app, &dir)?)?))
}

#[tauri::command]
fn move_targets(app: Shared) -> Result<Vec<String>> {
    Ok(shown(&app.store.move_targets()?))
}

#[tauri::command]
fn trash<R: Runtime>(window: WebviewWindow<R>, app: Shared, paths: Vec<String>) -> Result<()> {
    app.engine.trash(window.label(), change_all(&app, &paths)?);
    Ok(())
}

#[tauri::command]
fn delete<R: Runtime>(window: WebviewWindow<R>, app: Shared, paths: Vec<String>) -> Result<()> {
    app.engine.delete(window.label(), change_all(&app, &paths)?);
    Ok(())
}

#[tauri::command]
fn rename<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    path: String,
    name: String,
    admin: bool,
) -> Result<String> {
    let owner = admin.then(|| owner(&window));
    Ok(paths::display(&app.engine.rename(&change(&app, &path)?, &name, owner)?))
}

#[tauri::command]
fn rename_many(app: Shared, paths: Vec<String>, base: String) -> Result<Vec<String>> {
    Ok(shown(&app.engine.rename_many(&change_all(&app, &paths)?, &base)?))
}

#[tauri::command]
fn new_folder<R: Runtime>(window: WebviewWindow<R>, app: Shared, dir: String, admin: bool) -> Result<String> {
    let owner = admin.then(|| owner(&window));
    Ok(paths::display(&app.engine.new_folder(&change(&app, &dir)?, owner)?))
}

/// 새 폴더를 만들어 고른 것을 모두 넣는다.
#[tauri::command]
fn new_folder_with(app: Shared, paths: Vec<String>, dir: String) -> Result<String> {
    Ok(paths::display(&app.engine.new_folder_with(&change_all(&app, &paths)?, &change(&app, &dir)?)?))
}

#[tauri::command]
fn new_file(app: Shared, dir: String, ext: String) -> Result<String> {
    Ok(paths::display(&app.engine.new_file(&change(&app, &dir)?, &ext)?))
}

#[tauri::command]
fn new_shortcut(app: Shared, dir: String) -> Result<()> {
    platform::new_shortcut(&change(&app, &dir)?)
}

#[tauri::command]
fn new_templates() -> Result<Vec<NewTemplate>> {
    Ok(platform::new_templates())
}

#[tauri::command]
fn undo<R: Runtime>(window: WebviewWindow<R>, app: Shared) -> Result<()> {
    let _turn = app.engine.turn_to_undo(false)?;
    check_again(&app, &app.engine.undo_paths())?;
    app.engine.undo(window.label());
    Ok(())
}

#[tauri::command]
fn redo<R: Runtime>(window: WebviewWindow<R>, app: Shared) -> Result<()> {
    let _turn = app.engine.turn_to_undo(true)?;
    check_again(&app, &app.engine.redo_paths())?;
    app.engine.redo(window.label());
    Ok(())
}

#[tauri::command]
fn pause_job(app: Shared, id: u64, paused: bool) {
    app.engine.pause(id, paused);
}

#[tauri::command]
fn cancel_job(app: Shared, id: u64) {
    app.engine.cancel(id);
}

#[tauri::command]
fn decide(app: Shared, id: u64, decisions: Vec<Decision>) {
    app.engine.decide(id, decisions);
}

#[tauri::command]
fn retry_job(app: Shared, id: u64) -> Result<()> {
    check_again(&app, &app.engine.retry_paths(id))?;
    app.engine.retry(id);
    Ok(())
}

#[tauri::command]
fn elevate_job<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) -> Result<()> {
    let owner = owner(&window);
    check_again(&app, &app.engine.retry_paths(id))?;
    app.engine.elevate(id, owner)
}

#[tauri::command]
fn dismiss_job(app: Shared, id: u64) {
    app.engine.dismiss(id);
}

// ── 모아 두기 ─────────────────────────────────────────────────

/// 담고, 새로 담은 수를 돌려준다. 이미 담긴 폴더 안의 것뿐이면 0이다.
#[tauri::command]
fn shelve(app: Shared, paths: Vec<String>) -> Result<usize> {
    app.engine.shelve(&reach_all(&app, &paths)?)
}

#[tauri::command]
fn unshelve(app: Shared, paths: Vec<String>) -> Result<()> {
    app.engine.unshelve(&paths.iter().map(|path| to_path(path)).collect::<Result<Vec<_>>>()?);
    Ok(())
}

/// 앱 밖에서 지워진 것을 뺀다. 접속하지 않은 곳의 것은 그대로 둔다.
#[tauri::command]
fn check_shelf(app: Shared) {
    let mut reachable = Reachable::default();
    app.engine.check_shelf(&mut |path| app.connections.peek(path) == Peek::Now && reachable.check(path));
}

/// 모아 둔 것을 모두 `dir`로 보낸다.
#[tauri::command]
fn send_shelf<R: Runtime>(window: WebviewWindow<R>, app: Shared, mode: Mode, dir: String) -> Result<()> {
    let dir = change(&app, &dir)?;
    for entry in app.engine.shelf() {
        if mode == Mode::Move {
            change(&app, &entry.path)?;
        } else {
            reach(&app, &entry.path)?;
        }
    }
    app.engine.send_shelf(window.label(), mode, dir);
    Ok(())
}

// ── 휴지통 ────────────────────────────────────────────────────

#[tauri::command]
fn trash_entries() -> Result<Vec<TrashEntry>> {
    platform::trash_entries()
}

#[tauri::command]
fn restore<R: Runtime>(window: WebviewWindow<R>, app: Shared, ids: Vec<String>) {
    app.engine.restore(window.label(), ids);
}

/// 고른 것만, 또는 `ids`가 없으면 모두 완전히 지운다.
#[tauri::command]
fn purge<R: Runtime>(handle: AppHandle<R>, app: Shared, ids: Option<Vec<String>>) -> Result<()> {
    let result = match ids {
        Some(ids) => platform::purge_ids(&ids),
        None => platform::empty_trash(),
    };
    app.engine.surveys.trash_changed();
    emit(&handle, CoreEvent::Trash);
    app.system.refresh();
    result
}

// ── 클립보드와 끌어 놓기 ──────────────────────────────────────

#[tauri::command]
fn copy<R: Runtime>(handle: AppHandle<R>, app: Shared, paths: Vec<String>, cut: bool) -> Result<()> {
    let paths: Vec<PathBuf> = paths.iter().map(|path| to_path(path)).collect::<Result<_>>()?;
    if cut {
        paths.iter().try_for_each(|path| app.connections.check_writable(path))?;
    }
    platform::set_clipboard(&paths, cut)?;
    emit(&handle, CoreEvent::Clipboard(platform::clipboard()));
    Ok(())
}

/// 붙여넣는다. 파일이면 작업을 시작하고, 글자나 그림이면 새 파일로 적어 그 경로를 돌려준다.
/// `picture`면 다른 것이 함께 있어도 그림을 붙여넣는다. 잘라낸 것은 한 번만 붙여넣을 수 있다.
#[tauri::command]
fn paste<R: Runtime>(window: WebviewWindow<R>, app: Shared, dir: String, picture: bool) -> Result<Option<String>> {
    let clipboard = platform::clipboard();
    if !clipboard.paths.is_empty() && !picture {
        let mode = if clipboard.cut { Mode::Move } else { Mode::Copy };
        send(&app, window.label(), mode, &clipboard.paths, &dir)?;
        if clipboard.cut {
            platform::clear_clipboard();
            emit(window.app_handle(), CoreEvent::Clipboard(platform::clipboard()));
        }
        return Ok(None);
    }
    let dir = change(&app, &dir)?;
    let text = if picture { None } else { platform::clipboard_text() };
    let made = if let Some(text) = text {
        app.engine.new_file_with(&dir, "글자", ".txt", text.as_bytes())?
    } else if let Some(file) = platform::clipboard_picture() {
        app.engine.new_file_with(&dir, "그림", ".png", &file)?
    } else if clipboard.text || clipboard.picture {
        return Err(AppError::other("복사한 것을 읽지 못했습니다"));
    } else {
        return Ok(None);
    };
    Ok(Some(paths::display(&made)))
}

/// 창 밖으로 끌어낸 파일을 Windows에 넘긴다. 다른 프로그램에 놓을 때까지 돌아오지 않는다.
#[tauri::command]
fn drag_out<R: Runtime>(window: WebviewWindow<R>, app: Shared, paths: Vec<String>) -> Result<()> {
    let paths = reach_all(&app, &paths)?;
    // 보기 전용인 곳에서는 복사만 할 수 있다. 옮기면 원본이 사라진다.
    let movable = paths.iter().all(|path| app.connections.check_writable(path).is_ok());
    let (tx, rx) = mpsc::channel();
    let owner = owner(&window);
    // 마우스를 잡고 있는 창의 스레드에서 시작해야 한다.
    let start = move || drop(tx.send(platform::drag_out(&paths, movable, owner)));
    window.run_on_main_thread(start).map_err(|e| AppError::other(e.to_string()))?;
    rx.recv().unwrap_or_else(|_| Err(no_window()))
}

#[tauri::command]
fn modifiers() -> Modifiers {
    platform::modifiers()
}

// ── Windows 기능 ──────────────────────────────────────────────

#[tauri::command]
fn open<R: Runtime>(handle: AppHandle<R>, app: Shared, path: String) -> Result<()> {
    let path = reach(&app, &path)?;
    platform::open(&path).map_err(|e| e.at(&path))?;
    app.store.add_recent(&path, now_ms())?;
    emit(&handle, CoreEvent::Recent);
    Ok(())
}

#[tauri::command]
fn open_with<R: Runtime>(
    handle: AppHandle<R>,
    window: WebviewWindow<R>,
    app: Shared,
    path: String,
    program: Option<String>,
) -> Result<()> {
    let owner = owner(&window);
    let path = reach(&app, &path)?;
    match program {
        Some(program) => platform::open_with(&path, &program),
        None => platform::choose_program(&path, owner),
    }
    .map_err(|e| e.at(&path))?;
    app.store.add_recent(&path, now_ms())?;
    emit(&handle, CoreEvent::Recent);
    Ok(())
}

/// Windows의 연결 프로그램 창. 여기에서 기본 프로그램을 바꾼다.
#[tauri::command]
fn change_program(app: Shared, path: String) -> Result<()> {
    platform::change_program(&reach(&app, &path)?)
}

#[tauri::command]
fn programs(path: String) -> Result<Programs> {
    Ok(platform::programs(&to_path(&path)?))
}

#[tauri::command]
fn run_as_admin(app: Shared, path: String) -> Result<()> {
    platform::run_as_admin(&reach(&app, &path)?)
}

#[tauri::command]
fn open_terminal(app: Shared, dir: String) -> Result<()> {
    platform::open_terminal(&reach(&app, &dir)?)
}

#[tauri::command]
fn open_in_explorer(app: Shared, path: String) -> Result<()> {
    let place = to_place(&path)?;
    app.connections.reach(&place)?;
    platform::open_in_explorer(&place)
}

#[tauri::command]
fn open_website(url: String) -> Result<()> {
    platform::open_website(&url)
}

#[tauri::command]
fn show_properties<R: Runtime>(window: WebviewWindow<R>, app: Shared, paths: Vec<String>) -> Result<()> {
    let owner = owner(&window);
    platform::show_properties(&reach_all(&app, &paths)?, owner)
}

/// 원래 탐색기의 우클릭 메뉴. `background`면 폴더의 빈 곳을 누른 메뉴다. 자리는 창의 왼쪽 위에서 잰 실제 픽셀이다.
/// 이 메뉴로는 이름을 바꾸고 지울 수 있어서 보기 전용인 곳에서는 띄우지 않는다.
#[tauri::command]
fn windows_menu<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    paths: Vec<String>,
    background: bool,
    x: f64,
    y: f64,
) -> Result<()> {
    let at = window.inner_position().map_err(|e| AppError::other(e.to_string()))?;
    let (x, y) = (at.x + x as i32, at.y + y as i32);
    let owner = owner(&window);
    platform::show_menu(&change_all(&app, &paths)?, background, owner, x, y)
}

#[tauri::command]
fn shortcut_target(app: Shared, path: String) -> Result<Option<ShortcutTarget>> {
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
}

// ── 설정 ──────────────────────────────────────────────────────

#[tauri::command]
fn set_settings<R: Runtime>(handle: AppHandle<R>, app: Shared, settings: Settings) -> Result<()> {
    app.store.set_settings(&settings)?;
    emit(&handle, CoreEvent::Settings(settings));
    Ok(())
}

/// 폴더 하나에서 바꾼 보기를 적는다.
#[tauri::command]
fn set_view<R: Runtime>(handle: AppHandle<R>, app: Shared, path: String, view: ViewChange) -> Result<()> {
    app.store.set_folder_view(&to_path(&path)?, &view)?;
    emit(&handle, CoreEvent::FolderViews(app.store.folder_views()?));
    Ok(())
}

/// 모든 폴더에 같은 보기를 쓴다.
#[tauri::command]
fn set_every_view<R: Runtime>(handle: AppHandle<R>, app: Shared, view: FolderView) -> Result<()> {
    app.store.clear_folder_views()?;
    emit(&handle, CoreEvent::Settings(app.store.change_settings(|settings| settings.default_view = view)?));
    emit(&handle, CoreEvent::FolderViews(app.store.folder_views()?));
    Ok(())
}

pub fn handler<R: Runtime>() -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    apart(all())
}

/// 화면이 부른 것을 저마다 다른 스레드에서 돌린다. 그래서 명령은 디스크나 Windows가 답할 때까지 그냥 기다려도 된다.
///
/// Tauri가 함께 쓰는 스레드는 코어 수만큼뿐이다. 거기에서 기다리면 꺼진 컴퓨터를 몇 번 부른 것만으로 앱의 모든 명령이 멈춘다.
fn apart<R: Runtime>(
    run: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    /// 나중에 부른 것이 이겨야 하는 일. 모두 금방 끝나므로 한 스레드에서 부른 차례대로 한다.
    const IN_TURN: [&str; 5] = ["save_tabs", "watch", "set_settings", "set_view", "set_every_view"];
    /// 되돌릴 수 있는 일. 부르는 대로 적어 두어서, 바로 이어서 되돌리면 이것이 끝나기를 기다린다.
    const UNDOABLE: [&str; 17] = [
        "transfer",
        "send_shelf",
        "paste",
        "link",
        "trash",
        "restore",
        "rename",
        "rename_many",
        "new_folder",
        "new_folder_with",
        "new_file",
        "bundle",
        "unpack",
        "pack",
        "tidy",
        "clean",
        "remove_favorite",
    ];
    let run = Arc::new(run);
    let (line, waiting) = mpsc::channel();
    let next = run.clone();
    thread::spawn(move || waiting.into_iter().for_each(|invoke| answer(&*next, invoke)));
    move |invoke| {
        if IN_TURN.contains(&invoke.message.command()) {
            let _ = line.send(invoke);
        } else {
            let run = run.clone();
            let app = invoke.message.webview_ref().try_state::<Arc<App>>();
            let asked = app.filter(|_| UNDOABLE.contains(&invoke.message.command())).map(|app| app.engine.ask());
            tauri::async_runtime::spawn_blocking(move || {
                answer(&*run, invoke);
                drop(asked);
            });
        }
        true
    }
}

/// 뜻밖의 문제로 멈추어도 화면이 대답을 끝없이 기다리지 않게 한다.
fn answer<R: Runtime>(run: &impl Fn(Invoke<R>) -> bool, invoke: Invoke<R>) {
    let resolver = invoke.resolver.clone();
    match guarded(|| run(invoke)) {
        Ok(true) => {}
        Ok(false) => resolver.reject(AppError::unsupported("없는 기능입니다")),
        Err(error) => resolver.reject(error),
    }
}

fn all<R: Runtime>() -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        boot,
        ready,
        save_tabs,
        open_window,
        close_window,
        asked_folders,
        default_explorer,
        set_default_explorer,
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
        survey,
        survey_look,
        survey_reread,
        survey_pause,
        survey_forget,
        search_in,
        search_more,
        recent_files,
        frequent_folders,
        visited_folders,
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
        new_folder_with,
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
        shelve,
        unshelve,
        check_shelf,
        send_shelf,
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
        preview::list_sheets,
        preview::read_words,
        preview::open_table,
        preview::table_rows,
        preview::sort_table,
        preview::find_in_table,
        preview::table_hit,
        preview::sum_table,
        preview::copy_table,
        preview::close_table,
        project::project_at,
        project::plan_build,
        project::build,
        project::build_log,
        project::allowed_builds,
        project::forget_builds,
        project::plan_bundle,
        project::bundle,
        archive::unpack,
        archive::plan_pack,
        archive::pack,
        tidy::tidy_look,
        tidy::tidy_details,
        tidy::tidy_same,
        tidy::tidy,
        clean::clean_start,
        clean::clean_look,
        clean::clean_recheck,
        clean::clean_forget,
        clean::clean,
        clean::open_storage_settings,
        clean::open_drive_optimizer,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use parking_lot::Mutex;
    use serde_json::json;
    use std::{sync::mpsc::Receiver, time::Duration};
    use tauri::{
        ipc::{CallbackFn, InvokeBody, InvokeResponse},
        test::{mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY},
        webview::InvokeRequest,
        App, WebviewWindowBuilder,
    };

    static SILENT: Mutex<()> = Mutex::new(());
    static SAVED: Mutex<Vec<u64>> = Mutex::new(Vec::new());

    mod fake {
        use super::{SAVED, SILENT};

        /// 꺼진 컴퓨터를 부른 것처럼 답하지 않는다.
        #[tauri::command]
        pub fn stuck() {
            drop(SILENT.lock());
        }

        #[tauri::command]
        pub fn quick() {}

        #[tauri::command]
        pub fn crash() {
            panic!("일부러 멈춘다");
        }

        #[tauri::command]
        pub fn save_tabs(tabs: u64) {
            SAVED.lock().push(tabs);
        }
    }

    fn start() -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
        let app = mock_builder()
            .invoke_handler(apart(tauri::generate_handler![fake::stuck, fake::quick, fake::crash, fake::save_tabs]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let window = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        (app, window)
    }

    fn call(window: &WebviewWindow<MockRuntime>, cmd: &str, args: Value) -> Receiver<InvokeResponse> {
        let request = InvokeRequest {
            cmd: cmd.to_string(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }.parse().unwrap(),
            body: InvokeBody::Json(args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        let (tx, rx) = mpsc::channel();
        let answered = move |_, _, response, _, _| drop(tx.send(response));
        window.as_ref().clone().on_message(request, Box::new(answered));
        rx
    }

    fn answered(rx: &Receiver<InvokeResponse>) -> InvokeResponse {
        rx.recv_timeout(Duration::from_secs(10)).expect("답하지 않았습니다")
    }

    #[test]
    fn commands_that_wait_do_not_hold_up_the_others() {
        let (_app, window) = start();
        let silent = SILENT.lock();
        let many = 4 * thread::available_parallelism().map_or(4, usize::from);
        let waiting: Vec<_> = (0..many).map(|_| call(&window, "stuck", json!({}))).collect();
        assert!(matches!(answered(&call(&window, "quick", json!({}))), InvokeResponse::Ok(_)));
        drop(silent);
        waiting.iter().for_each(|rx| drop(answered(rx)));
    }

    #[test]
    fn a_command_that_breaks_down_still_answers() {
        let (_app, window) = start();
        for cmd in ["crash", "없는 명령"] {
            assert!(matches!(answered(&call(&window, cmd, json!({}))), InvokeResponse::Err(_)));
        }
    }

    #[test]
    fn what_was_asked_last_wins() {
        let (_app, window) = start();
        let asked: Vec<_> = (0..300).map(|tabs| call(&window, "save_tabs", json!({ "tabs": tabs }))).collect();
        asked.iter().for_each(|rx| drop(answered(rx)));
        assert_eq!(*SAVED.lock(), (0..300).collect::<Vec<_>>());
    }
}
