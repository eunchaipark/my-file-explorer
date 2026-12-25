//! 창을 열고 닫고, 지난번 모습으로 되살리고, 탭을 창 사이로 옮긴다.

use crate::{
    app::{emit_to, no_window},
    App,
};
use explorer_core::{
    error::{AppError, Result},
    model::{CoreEvent, JobPhase, TabDrop},
    platform,
};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    cmp::Reverse,
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{
    window::Color, AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalRect, PhysicalSize,
    Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

pub const TITLE: &str = "나만의 파일 탐색기";
const SIZE: (f64, f64) = (1280.0, 800.0);
const MIN_SIZE: (f64, f64) = (720.0, 520.0);
const BACKGROUND: Color = Color(0xF7, 0xF7, 0xF8, 0xFF);
/// 창 왼쪽 위에서 첫 탭을 잡았을 때의 자리
const GRIP: LogicalPosition<f64> = LogicalPosition { x: 300.0, y: 20.0 };

/// 화면을 그리는 WebView2에 넘기는 인자. 앞의 둘은 wry가 원래 넣는 것이라, 직접 정할 때는 함께 적어야 한다.
///
/// 마지막 것은 휠과 키로 넘길 때 목록이 이어서 움직이게 한다. 적지 않으면 Windows의 애니메이션 설정이 꺼져 있을 때
/// 목록이 뚝뚝 끊겨 넘어간다.
#[cfg(windows)]
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --autoplay-policy=no-user-gesture-required --enable-smooth-scrolling";
/// WebView2가 쓰는 폴더. 인자가 다른 WebView2 둘은 한 폴더를 함께 쓰지 못한다. 업데이트한 직후에는 앞 버전의 것이 아직
/// 끝나는 중일 수 있으므로, `BROWSER_ARGS`를 고치면 이 이름도 바꾼다. 그러지 않으면 창이 뜨지 않을 수 있다.
#[cfg(windows)]
const BROWSER_DATA: &str = "web";
/// 앞 버전에서 쓰던 폴더
#[cfg(windows)]
const OLD_BROWSER_DATA: &str = "EBWebView";

/// 끌고 있는 것을 따라다니는 작은 창
pub const GHOST: &str = "ghost";
const GHOST_SIZE: (f64, f64) = (240.0, 160.0);

#[derive(Default)]
pub struct Windows {
    open: Mutex<HashMap<String, Saved>>,
    /// 최근에 쓴 창부터
    order: Mutex<Vec<String>>,
    /// 마지막으로 연 창. 여러 창을 함께 되살릴 때 준비되는 순서와 상관없이 맨 앞에 온다.
    newest: Mutex<String>,
    changed: Mutex<HashSet<String>>,
    /// 지금 탭을 끌어 올려 둔 창
    under: Mutex<Option<String>>,
    ghost_title: Mutex<String>,
    /// 창마다 새 탭으로 열어 달라고 한 폴더. 화면이 아직 준비되지 않았을 수 있어 가져갈 때까지 둔다
    asked: Mutex<HashMap<String, Vec<String>>>,
    /// 작은 창을 키우는 중에 다른 일이 생기면 바뀐다
    ghost_turn: AtomicU32,
    /// 옮기기가 끝나면 앱을 끝내기로 했는지
    leaving: AtomicBool,
    next: AtomicU32,
}

/// 다음에 켤 때 되살릴 창의 모습. 자리와 크기는 모니터의 실제 픽셀이다.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    frame: Option<Frame>,
    maximized: bool,
    tabs: Value,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Frame {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// 끌던 탭을 놓은 결과. 원래 창은 이것을 보고 탭을 빼거나 그대로 둔다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Dropped {
    /// 다른 창이나 새 창으로 갔다
    Left,
    /// 하나뿐인 탭이라 창을 통째로 옮겼다
    WindowMoved,
}

fn app<R: Runtime>(handle: &AppHandle<R>) -> Arc<App> {
    handle.state::<Arc<App>>().inner().clone()
}

fn labels<R: Runtime>(handle: &AppHandle<R>) -> Vec<String> {
    let app = app(handle);
    let open = app.windows.open.lock();
    let mut labels: Vec<String> = app.windows.order.lock().iter().filter(|l| open.contains_key(*l)).cloned().collect();
    labels.extend(open.keys().filter(|l| !labels.contains(l)).cloned().collect::<Vec<_>>());
    labels
}

fn error(err: tauri::Error) -> AppError {
    AppError::other(err.to_string())
}

/// 이 앱의 창을 만들 준비. WebView2에 넘기는 인자는 모든 창이 같아야 한다.
fn builder<'a, R: Runtime>(handle: &'a AppHandle<R>, label: &str) -> Result<WebviewWindowBuilder<'a, R, AppHandle<R>>> {
    let builder = WebviewWindowBuilder::new(handle, label, WebviewUrl::default()).title(TITLE);
    #[cfg(windows)]
    let builder = builder
        .additional_browser_args(BROWSER_ARGS)
        .data_directory(handle.path().app_local_data_dir().map_err(error)?.join(BROWSER_DATA));
    Ok(builder)
}

/// 앞 버전의 WebView2가 쓰던 폴더를 치운다. 임시로 받아 둔 화면뿐이라 잃는 것이 없다. 아직 쓰는 중이면 다음에 켤 때 치운다.
#[cfg(windows)]
pub fn clear_old_browser<R: Runtime>(handle: &AppHandle<R>) {
    if let Ok(dir) = handle.path().app_local_data_dir() {
        thread::spawn(move || std::fs::remove_dir_all(dir.join(OLD_BROWSER_DATA)));
    }
}

// ── 열기 ──────────────────────────────────────────────────────

/// 지난번에 열려 있던 창을 모두 연다. 폴더를 넘겨받았으면 맨 앞에 오는 창의 새 탭에 연다. 아무것도 없으면 홈을 연다.
pub fn restore<R: Runtime>(handle: &AppHandle<R>, folder: Option<&Path>) -> Result<()> {
    let app = app(handle);
    let mut windows = app.store.windows()?;
    if !app.store.settings()?.restore_windows && !app.updates.is_fresh() {
        windows.clear();
    }
    app.store.forget_windows()?;
    if windows.is_empty() {
        return open(handle, Saved { tabs: folder.map_or(Value::Null, one_tab), ..Default::default() });
    }
    for (_, saved) in windows {
        open(handle, serde_json::from_value(saved).unwrap_or_default())?;
    }
    if let Some(folder) = folder {
        let front = app.windows.newest.lock().clone();
        ask(handle, &front, folder);
    }
    Ok(())
}

/// 앱을 다시 실행하면 새 창을 연다. 폴더를 넘겨받았으면 쓰던 창의 새 탭에 연다.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn reopen<R: Runtime>(handle: &AppHandle<R>, args: impl Iterator<Item = String>) {
    let was_leaving = app(handle).windows.leaving.swap(false, Ordering::Relaxed);
    if was_leaving {
        show_all(handle);
    }
    let folder = folder_in(args);
    let last = labels(handle).into_iter().find_map(|label| handle.get_webview_window(&label));
    if let (Some(folder), Some(window)) = (&folder, &last) {
        ask(handle, window.label(), folder);
        let _ = window.unminimize();
        let _ = window.set_focus();
        return;
    }
    if was_leaving {
        return;
    }
    let tabs = folder.as_deref().map_or(Value::Null, one_tab);
    let handle = handle.clone();
    // Windows에서는 메인 스레드가 기다리는 동안 창을 만들 수 없다.
    thread::spawn(move || open_beside(&handle, last.as_ref().map(|window| window.label()), tabs));
}

fn ask<R: Runtime>(handle: &AppHandle<R>, label: &str, folder: &Path) {
    let folder = explorer_core::paths::display(folder);
    app(handle).windows.asked.lock().entry(label.to_string()).or_default().push(folder);
    emit_to(handle, label, CoreEvent::Asked);
}

/// 새 탭으로 열어 달라고 한 폴더. 한 번 가져가면 비운다.
pub fn take_asked<R: Runtime>(handle: &AppHandle<R>, label: &str) -> Vec<String> {
    app(handle).windows.asked.lock().remove(label).unwrap_or_default()
}

/// 앱을 켤 때 넘겨받은 것 가운데 첫 폴더
pub fn folder_in(mut args: impl Iterator<Item = String>) -> Option<PathBuf> {
    args.find_map(|arg| Some(platform::expand(&arg)).filter(|path| path.is_absolute() && path.is_dir()))
}

fn one_tab(folder: &Path) -> Value {
    json!({ "folder": explorer_core::paths::display(folder) })
}

/// 원래 창 옆에 같은 크기로 연다. 원래 창을 최대로 키워 두었으면 새 창도 그렇게 연다.
pub fn open_beside<R: Runtime>(handle: &AppHandle<R>, beside: Option<&str>, tabs: Value) -> Result<()> {
    let window = beside.and_then(|label| handle.get_webview_window(label));
    let frame = window.as_ref().and_then(|window| {
        let monitor = window.current_monitor().ok().flatten();
        Some(step_aside(usual_frame(window)?, monitor.as_ref().map(|monitor| monitor.work_area())))
    });
    let maximized = window.is_some_and(|window| window.is_maximized().unwrap_or(false));
    open(handle, Saved { frame, maximized, tabs })
}

/// 조금 비켜난 자리. `room` 밖으로 넘치면 `room`의 왼쪽 위에 놓는다.
fn step_aside(frame: Frame, room: Option<&PhysicalRect<i32, u32>>) -> Frame {
    const STEP: i32 = 32;
    let aside = Frame { x: frame.x + STEP, y: frame.y + STEP, ..frame };
    let overflows = |room: &&PhysicalRect<i32, u32>| {
        aside.x + aside.width as i32 > room.position.x + room.size.width as i32
            || aside.y + aside.height as i32 > room.position.y + room.size.height as i32
    };
    match room.filter(overflows) {
        Some(room) => Frame { x: room.position.x, y: room.position.y, ..frame },
        None => aside,
    }
}

fn open<R: Runtime>(handle: &AppHandle<R>, saved: Saved) -> Result<()> {
    let app = app(handle);
    let label = format!("w{}", app.windows.next.fetch_add(1, Ordering::Relaxed) + 1);
    app.store.save_window(&label, &serde_json::to_value(&saved)?)?;
    app.windows.open.lock().insert(label.clone(), saved.clone());
    app.windows.order.lock().insert(0, label.clone());
    *app.windows.newest.lock() = label.clone();

    let builder = builder(handle, &label)?
        .inner_size(SIZE.0, SIZE.1)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .decorations(false)
        .shadow(true)
        .background_color(BACKGROUND)
        // 화면이 다 그려지면 `ready`에서 보여 준다.
        .visible(false)
        // F5, Ctrl+F 같은 키를 브라우저가 가로채지 않게 한다.
        .browser_accelerator_keys(false)
        .general_autofill_enabled(false)
        // 작업 표시줄에서 어느 폴더의 창인지 알 수 있게 한다.
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        .on_navigation(|url| {
            matches!(url.host_str(), Some("tauri.localhost" | "localhost")) || url.scheme() == "tauri"
        });
    let window = builder.build().map_err(error)?;
    set_icon(&window);
    match saved.frame.filter(|frame| is_visible(&window, *frame)) {
        Some(frame) => {
            let _ = window.set_position(PhysicalPosition::new(frame.x, frame.y));
            let _ = window.set_size(PhysicalSize::new(frame.width, frame.height));
        }
        None => settle(&window),
    }
    // 화면을 만들다 멈춰도 창은 나와야 무엇이 잘못됐는지 보이고 닫을 수 있다.
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(5));
        if !window.is_visible().unwrap_or(true) {
            reveal(&window);
        }
    });
    Ok(())
}

/// 모니터의 배율에 맞는 아이콘을 넣는다. 배율이 다른 모니터로 옮기면 다시 부른다.
pub fn set_icon<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(windows)]
    platform::set_app_icon(owner(window));
    #[cfg(not(windows))]
    let _ = window;
}

/// 자리를 기억해 둔 적이 없는 창을 가운데에 놓는다. 화면이 작으면 맨 위의 탭 줄이 화면 밖으로 나가지 않게 줄인다.
fn settle<R: Runtime>(window: &WebviewWindow<R>) {
    const MARGIN: u32 = 32;
    if let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), window.inner_size()) {
        let room = monitor.work_area().size;
        let fitted = PhysicalSize::new(
            size.width.min(room.width.saturating_sub(MARGIN)),
            size.height.min(room.height.saturating_sub(MARGIN)),
        );
        if fitted != size {
            let _ = window.set_size(fitted);
        }
    }
    let _ = window.center();
}

/// 모니터를 뺀 뒤에도 창을 잡을 수 있게, 탭 줄이 화면 안에 있는지 본다.
fn is_visible<R: Runtime>(window: &WebviewWindow<R>, frame: Frame) -> bool {
    const GRIP_WIDTH: i32 = 120;
    window.available_monitors().unwrap_or_default().iter().any(|monitor| {
        let (at, size) = (monitor.position(), monitor.size());
        let (right, bottom) = (at.x + size.width as i32, at.y + size.height as i32);
        frame.x + GRIP_WIDTH < right
            && frame.x + frame.width as i32 - GRIP_WIDTH > at.x
            && frame.y >= at.y - 8
            && frame.y < bottom - 40
    })
}

/// 여러 창을 되살렸을 때 맨 앞에 올 창인지
pub fn is_newest<R: Runtime>(handle: &AppHandle<R>, label: &str) -> bool {
    *app(handle).windows.newest.lock() == label
}

pub fn first_tabs<R: Runtime>(handle: &AppHandle<R>, label: &str) -> Value {
    app(handle).windows.open.lock().get(label).map(|saved| saved.tabs.clone()).unwrap_or_default()
}

/// 첫 화면이 그려졌다.
pub fn ready<R: Runtime>(window: &WebviewWindow<R>) {
    let maximized = app(window.app_handle()).windows.open.lock().get(window.label()).is_some_and(|s| s.maximized);
    if maximized {
        let _ = window.maximize();
    }
    reveal(window);
}

fn reveal<R: Runtime>(window: &WebviewWindow<R>) {
    let handle = window.app_handle();
    let _ = window.show();
    let newest = app(handle).windows.newest.lock().clone();
    if let Some(front) = handle.get_webview_window(&newest).filter(|front| front.is_visible().unwrap_or(false)) {
        let _ = front.set_focus();
    }
    hide_ghost(handle);
}

// ── 기억하기 ──────────────────────────────────────────────────

pub fn focused<R: Runtime>(handle: &AppHandle<R>, label: &str) {
    let app = app(handle);
    let mut order = app.windows.order.lock();
    order.retain(|other| other != label);
    order.insert(0, label.to_string());
    drop(order);
    moved(handle, label);
    app.system.refresh();
}

/// 자리나 크기, 앞뒤 순서가 바뀌었다. 저장은 잠시 뒤에 모아서 한다.
pub fn moved<R: Runtime>(handle: &AppHandle<R>, label: &str) {
    app(handle).windows.changed.lock().insert(label.to_string());
}

pub fn save_tabs<R: Runtime>(handle: &AppHandle<R>, label: &str, tabs: Value) {
    let app = app(handle);
    let mut open = app.windows.open.lock();
    if let Some(saved) = open.get_mut(label) {
        saved.tabs = tabs;
        app.windows.changed.lock().insert(label.to_string());
    }
}

fn frame_of<R: Runtime>(window: &WebviewWindow<R>) -> Option<Frame> {
    let (at, size) = (window.outer_position().ok()?, window.inner_size().ok()?);
    (size.width > 0 && size.height > 0).then_some(Frame { x: at.x, y: at.y, width: size.width, height: size.height })
}

/// 창의 자리와 크기. 최대로 키웠거나 내려 둔 창이면 그러기 전의 것
fn usual_frame<R: Runtime>(window: &WebviewWindow<R>) -> Option<Frame> {
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return app(window.app_handle()).windows.open.lock().get(window.label()).and_then(|saved| saved.frame);
    }
    frame_of(window)
}

/// 바뀐 창의 모습을 저장한다.
pub fn save<R: Runtime>(handle: &AppHandle<R>) {
    let app = app(handle);
    let mut changed: Vec<String> = app.windows.changed.lock().drain().collect();
    // 최근에 쓴 창일수록 나중에 적어, 다음에 켤 때 맨 앞에 오게 한다.
    let order = labels(handle);
    changed.sort_by_key(|label| Reverse(order.iter().position(|other| other == label)));
    for label in changed {
        let Some(window) = handle.get_webview_window(&label) else { continue };
        let maximized = window.is_maximized().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        let frame = frame_of(&window).filter(|_| !maximized && !minimized);
        let state = {
            let mut open = app.windows.open.lock();
            let Some(saved) = open.get_mut(&label) else { continue };
            if !minimized {
                saved.maximized = maximized;
            }
            // 최대로 키운 창은 원래 크기를 그대로 기억해 둔다.
            saved.frame = frame.or(saved.frame);
            serde_json::to_value(&*saved)
        };
        if let Ok(state) = state {
            let _ = app.store.save_window(&label, &state);
        }
    }
}

// ── 닫기 ──────────────────────────────────────────────────────

pub fn close<R: Runtime>(handle: &AppHandle<R>, label: &str) {
    let app = app(handle);
    save(handle);
    let next = labels(handle).into_iter().find(|other| other != label);
    match next {
        Some(next) => {
            app.engine.hand_over(label, &next);
            app.windows.open.lock().remove(label);
            if let Some(window) = handle.get_webview_window(label) {
                let _ = window.destroy();
            }
            // 작업 표시줄에서 모든 창을 한꺼번에 닫으면 창마다 차례로 닫힌다.
            // 곧바로 앱이 끝나면 다음에 이 창도 되살리도록 잠깐 뒤에 잊는다.
            let (store, label) = (app.store.clone(), label.to_string());
            thread::spawn(move || {
                thread::sleep(Duration::from_millis(1500));
                let _ = store.forget_window(&label);
            });
        }
        None if app.engine.busy() => emit_to(handle, label, CoreEvent::Closing),
        None => handle.exit(0),
    }
}

/// 모든 창을 닫는다. 다음에 켤 때 모두 되살린다.
pub fn close_all<R: Runtime>(handle: &AppHandle<R>, asked_in: &str) {
    save(handle);
    if app(handle).engine.busy() {
        emit_to(handle, asked_in, CoreEvent::Closing);
    } else {
        handle.exit(0);
    }
}

pub fn closed<R: Runtime>(handle: &AppHandle<R>, label: &str) {
    let app = app(handle);
    app.forget(label);
    app.windows.open.lock().remove(label);
    app.windows.asked.lock().remove(label);
    app.windows.order.lock().retain(|other| other != label);
}

pub fn show_all<R: Runtime>(handle: &AppHandle<R>) {
    for window in labels(handle).iter().rev().filter_map(|label| handle.get_webview_window(label)) {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// 하던 일을 마치고 끝내거나(`finish`), 그만두고 끝낸다.
pub fn leave<R: Runtime>(handle: &AppHandle<R>, finish: bool) {
    let app = app(handle);
    app.windows.leaving.store(true, Ordering::Relaxed);
    if finish {
        for window in labels(handle).iter().filter_map(|label| handle.get_webview_window(label)) {
            let _ = window.hide();
        }
    } else {
        app.engine.cancel_all();
    }
    let handle = handle.clone();
    thread::spawn(move || {
        while app.windows.leaving.load(Ordering::Relaxed) {
            if !app.engine.busy() && !needs_answer(&app) {
                return handle.exit(0);
            }
            if needs_answer(&app) {
                // 물어볼 것이 생기면 창을 다시 보여 준다.
                app.windows.leaving.store(false, Ordering::Relaxed);
                show_all(&handle);
            }
            thread::sleep(Duration::from_millis(200));
        }
    });
}

fn needs_answer(app: &App) -> bool {
    app.engine.jobs().iter().any(|job| {
        matches!(job.phase, JobPhase::NeedsDecision | JobPhase::Disconnected | JobPhase::DiskFull | JobPhase::Paused)
            || !job.failures.is_empty()
    })
}

// ── 탭을 끌어 창 사이로 옮기기 ────────────────────────────────

/// 창의 자리를 여러 번 물어야 하는 일은 메인 스레드에서 한 번에 한다.
/// 물을 때마다 스레드를 오가면 작은 창이 포인터를 따라가지 못한다.
fn on_main<R: Runtime, T: Send + 'static>(
    handle: &AppHandle<R>,
    work: impl FnOnce(&AppHandle<R>) -> T + Send + 'static,
) -> Result<T> {
    let (sender, answer) = mpsc::channel();
    let there = handle.clone();
    handle.run_on_main_thread(move || drop(sender.send(work(&there)))).map_err(error)?;
    answer.recv().map_err(|_| no_window())
}

/// 포인터가 탭 줄 위에 있는 다른 창과, 그 창의 왼쪽에서 잰 자리
fn under_pointer<R: Runtime>(handle: &AppHandle<R>, source: &str) -> Option<(String, f64)> {
    let pointer = handle.cursor_position().ok()?;
    let top = platform::window_at(pointer.x as i32, pointer.y as i32);
    labels(handle)
        .into_iter()
        .find_map(|label| {
            let window = handle.get_webview_window(&label)?;
            let (at, size) = (window.inner_position().ok()?, window.inner_size().ok()?);
            let (x, y) = (pointer.x - f64::from(at.x), pointer.y - f64::from(at.y));
            let inside = x >= 0.0 && y >= 0.0 && x < f64::from(size.width) && y < f64::from(size.height);
            let on_top = top.is_none_or(|top| top == owner(&window));
            if !inside || !on_top || !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
                return None;
            }
            Some((label, x, y / window.scale_factor().ok()?))
        })
        .filter(|(label, _, y)| label != source && *y < strip(handle))
        .map(|(label, x, _)| (label, x))
}

/// 탭 줄의 높이. Windows의 글자 크기를 키우면 함께 높아진다. 조금 아래에 놓아도 받아 준다.
fn strip<R: Runtime>(handle: &AppHandle<R>) -> f64 {
    40.0 * app(handle).system.text_scale()
}

/// 끄는 동안 되풀이해서 부른다. 다른 창의 탭 줄 위라면 그 창에 끼워 넣을 자리를 보여 준다.
/// 아직 창 안에 있을 때는(`outside`가 거짓) 곧바로 보일 수 있게 작은 창을 만들어 두기만 한다.
pub fn drag<R: Runtime>(handle: &AppHandle<R>, source: &str, title: &str, outside: bool) -> Result<()> {
    let ghost = match handle.get_webview_window(GHOST) {
        Some(ghost) => ghost,
        None => ghost(handle, title)?,
    };
    let app = app(handle);
    let before = std::mem::replace(&mut *app.windows.ghost_title.lock(), title.to_string());
    if before != title {
        emit_to(handle, GHOST, CoreEvent::Ghost(title.to_string()));
    }
    if !outside {
        return Ok(());
    }
    app.windows.ghost_turn.fetch_add(1, Ordering::Relaxed);
    let source = source.to_string();
    on_main(handle, move |handle| {
        let found = under_pointer(handle, &source);
        set_under(handle, found.as_ref());
        if let Ok(pointer) = handle.cursor_position() {
            let scale = ghost.scale_factor().unwrap_or(1.0);
            let _ = ghost.set_position(PhysicalPosition::new(pointer.x + 12.0 * scale, pointer.y + 12.0 * scale));
        }
        show_ghost(&ghost, found.is_none());
    })
}

fn ghost<R: Runtime>(handle: &AppHandle<R>, title: &str) -> Result<WebviewWindow<R>> {
    let builder = builder(handle, GHOST)?
        // 화면이 준비되기 전에 보낸 이름은 놓치므로, 처음 이름은 화면에 넣어 둔다.
        .initialization_script(format!("window.dragged = {}", json!(title)))
        .inner_size(GHOST_SIZE.0, GHOST_SIZE.1)
        .resizable(false)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.transparent(true);
    let ghost = builder.build().map_err(error)?;
    // 리눅스에서는 아직 보인 적 없는 창에 이 설정을 하면 앱이 멈춘다. 거기서는 시험만 하므로 건너뛴다.
    #[cfg(windows)]
    let _ = ghost.set_ignore_cursor_events(true);
    Ok(ghost)
}

fn set_under<R: Runtime>(handle: &AppHandle<R>, found: Option<&(String, f64)>) {
    let app = app(handle);
    let mut under = app.windows.under.lock();
    if let Some(before) = under.take().filter(|before| Some(before) != found.map(|(label, _)| label).as_ref().copied())
    {
        emit_to(handle, &before, CoreEvent::TabOver(None));
    }
    if let Some((label, x)) = found {
        emit_to(handle, label, CoreEvent::TabOver(Some(*x)));
        *under = Some(label.clone());
    }
}

/// 창 안으로 돌아오거나 그만두면 부른다.
pub fn drag_end<R: Runtime>(handle: &AppHandle<R>) {
    set_under(handle, None);
    hide_ghost(handle);
}

fn hide_ghost<R: Runtime>(handle: &AppHandle<R>) {
    app(handle).windows.ghost_turn.fetch_add(1, Ordering::Relaxed);
    if let Some(ghost) = handle.get_webview_window(GHOST) {
        show_ghost(&ghost, false);
        let _ = ghost.set_size(LogicalSize::new(GHOST_SIZE.0, GHOST_SIZE.1));
    }
}

/// `show()`는 창을 앞으로 가져오며 포커스도 옮긴다. 그러면 끄는 동안 Esc가 원래 창에 닿지 않는다.
fn show_ghost<R: Runtime>(ghost: &WebviewWindow<R>, visible: bool) {
    #[cfg(windows)]
    platform::show_window(owner(ghost), visible);
    #[cfg(not(windows))]
    let _ = if visible { ghost.show() } else { ghost.hide() };
}

/// 창 밖에 놓았다. `only`는 그 창의 하나뿐인 탭이라는 뜻이고, `still`은 움직임을 꺼 두었다는 뜻이다.
pub fn drop_tab<R: Runtime>(
    handle: &AppHandle<R>,
    source: &str,
    tab: Value,
    only: bool,
    still: bool,
) -> Result<Dropped> {
    let pointer = handle.cursor_position().map_err(error)?;
    let from = source.to_string();
    if let Some((label, x)) = on_main(handle, move |handle| under_pointer(handle, &from))? {
        drag_end(handle);
        emit_to(handle, &label, CoreEvent::TabDrop(TabDrop { tab, x }));
        if let Some(window) = handle.get_webview_window(&label) {
            let _ = window.set_focus();
        }
        return Ok(Dropped::Left);
    }
    let window = handle.get_webview_window(source).ok_or_else(no_window)?;
    let monitor = handle.monitor_from_point(pointer.x, pointer.y).ok().flatten();
    let scale = monitor.as_ref().map_or(1.0, |monitor| monitor.scale_factor());
    // 화면의 위쪽 끝에 놓아도 제목 표시줄이 화면 밖으로 나가지 않게 한다.
    let top = monitor.map_or(i32::MIN, |monitor| monitor.position().y);
    let at = PhysicalPosition::new((pointer.x - GRIP.x * scale) as i32, ((pointer.y - GRIP.y * scale) as i32).max(top));
    if only {
        drag_end(handle);
        let _ = window.unmaximize();
        window.set_position(at).map_err(error)?;
        return Ok(Dropped::WindowMoved);
    }
    let frame = usual_frame(&window);
    // 배율이 다른 모니터에 놓아도 눈에 보이는 크기는 같게 한다.
    let ratio = scale / window.scale_factor().unwrap_or(scale);
    let size = frame.map_or_else(
        || LogicalSize::new(SIZE.0, SIZE.1).to_physical(scale),
        |frame| PhysicalSize::new((f64::from(frame.width) * ratio) as u32, (f64::from(frame.height) * ratio) as u32),
    );
    let frame = Frame { x: at.x, y: at.y, width: size.width, height: size.height };
    if still {
        drag_end(handle);
    } else {
        // Windows의 창 둘레에는 보이지 않는 틀이 있다. 작은 창은 눈에 보이는 자리까지만 키운다.
        let (inner, outer) = (window.inner_position().map_err(error)?, window.outer_position().map_err(error)?);
        let left = f64::from(inner.x - outer.x) * ratio;
        let top = (f64::from(inner.y - outer.y) * ratio).min(scale);
        grow(handle, Frame { x: frame.x + left as i32, y: frame.y + top as i32, ..frame });
    }
    let opened = open(handle, Saved { frame: Some(frame), maximized: false, tabs: json!({ "tab": tab }) });
    if opened.is_err() {
        hide_ghost(handle);
    }
    opened.map(|()| Dropped::Left)
}

/// 놓은 작은 창을 새 창의 크기로 키운다. 새 창이 화면을 다 그릴 때까지 그 자리를 채운다.
fn grow<R: Runtime>(handle: &AppHandle<R>, to: Frame) {
    const TIME: f64 = 0.28;
    let turns = app(handle);
    let turn = turns.windows.ghost_turn.fetch_add(1, Ordering::Relaxed) + 1;
    let Some(ghost) = handle.get_webview_window(GHOST) else { return };
    let Some(from) = frame_of(&ghost) else { return };
    thread::spawn(move || {
        let start = Instant::now();
        while turns.windows.ghost_turn.load(Ordering::Relaxed) == turn {
            let time = (start.elapsed().as_secs_f64() / TIME).min(1.0);
            let part = 1.0 - (1.0 - time).powi(3);
            let mix = |from: f64, to: f64| from + (to - from) * part;
            place(
                &ghost,
                Frame {
                    x: mix(from.x.into(), to.x.into()) as i32,
                    y: mix(from.y.into(), to.y.into()) as i32,
                    width: mix(from.width.into(), to.width.into()) as u32,
                    height: mix(from.height.into(), to.height.into()) as u32,
                },
            );
            if time >= 1.0 {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
    });
}

fn place<R: Runtime>(window: &WebviewWindow<R>, frame: Frame) {
    // 새 창을 만드느라 메인 스레드가 바쁜 동안에도 움직이게 Windows에 바로 시킨다.
    #[cfg(windows)]
    platform::place_window(owner(window), frame.x, frame.y, frame.width as i32, frame.height as i32);
    #[cfg(not(windows))]
    {
        let _ = window.set_position(PhysicalPosition::new(frame.x, frame.y));
        let _ = window.set_size(PhysicalSize::new(frame.width, frame.height));
    }
}

/// Windows가 띄우는 창의 주인으로 쓸 창 번호
pub fn owner<R: Runtime>(window: &WebviewWindow<R>) -> isize {
    #[cfg(windows)]
    return window.hwnd().map_or(0, |hwnd| hwnd.0 as isize);
    #[cfg(not(windows))]
    {
        let _ = window;
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_window_steps_aside_but_stays_on_the_screen() {
        // 왼쪽에 모니터가 하나 더 있고, 작업 표시줄이 아래에 있다.
        let room = PhysicalRect { position: PhysicalPosition::new(-1920, 0), size: PhysicalSize::new(1920, 1032) };
        let place = |x, y, width, height| {
            let frame = step_aside(Frame { x, y, width, height }, Some(&room));
            assert_eq!((frame.width, frame.height), (width, height));
            (frame.x, frame.y)
        };
        assert_eq!(place(-1800, 100, 1280, 800), (-1768, 132));
        assert_eq!(place(-1800, 220, 1280, 800), (-1920, 0));
        assert_eq!(place(-660, 100, 1280, 800), (-1920, 0));
        assert_eq!(step_aside(Frame { x: 900, y: 900, width: 1280, height: 800 }, None).x, 932);
    }
}
