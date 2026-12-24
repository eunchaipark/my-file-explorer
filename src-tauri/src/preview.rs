//! 미리보기가 쓰는 명령. 읽기만 한다.

use crate::{
    app::Task,
    commands::{asleep, reach, wait, Shared},
    App,
};
use explorer_core::{
    connections::{percent_decode, Peek},
    error::{AppError, ErrorCode, Result},
    listing::{self, to_path},
    model::{
        Archive, Encoding, Entry, PictureInfo, TableBlock, TableCell, TableHits, TableInfo, TableOptions, TableRow,
        TableSum, TextPart,
    },
    platform,
    preview::{archive, picture, serve, table::Table, text, thumb},
};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{
    http::{header, Response, StatusCode},
    ipc, Runtime, WebviewWindow,
};

/// 펼쳐 둔 표
pub struct OpenTable {
    path: PathBuf,
    table: Table,
}

/// 이미 보고 있는 파일을 이어서 읽는다. 저절로 이어지는 일이라 이것 때문에 접속하지는 않는다.
fn seen<T>(app: &App, path: &Path, work: impl FnMut() -> Result<T>) -> Result<T> {
    if app.connections.peek(path) == Peek::Asleep {
        return Err(asleep(path));
    }
    app.connections.with_login(path, work)
}

/// 사용자가 미리 보려는 파일의 지금 모습. 연결한 곳이면 먼저 접속한다.
#[tauri::command]
pub async fn preview_file(app: Shared<'_>, path: String) -> Result<Entry> {
    let app = app.inner().clone();
    wait(move || {
        let path = reach(&app, &path)?;
        app.connections.with_login(&path, || listing::entry(&path).map_err(|e| AppError::from(e).at(&path)))
    })
    .await
}

/// 글자 파일의 한 부분. 처음에는 글자를 적은 방식도 알아낸다.
#[tauri::command]
pub async fn preview_text<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    path: String,
    encoding: Option<Encoding>,
    from: u64,
) -> Result<TextPart> {
    let app = app.inner().clone();
    wait(move || {
        let (path, task) = (to_path(&path)?, app.task(window.label(), id));
        seen(&app, &path, || text::read(&path, encoding, from, &|| task.cancelled()))
    })
    .await
}

/// 파일의 한 부분을 그대로 준다. 문서를 푸는 엔진이 필요한 자리만 골라 읽는다.
#[tauri::command]
pub async fn preview_bytes(app: Shared<'_>, path: String, from: u64, to: u64) -> Result<ipc::Response> {
    /// 한 번에 주는 양
    const MOST: u64 = 16 << 20;
    let app = app.inner().clone();
    wait(move || {
        let path = to_path(&path)?;
        let read =
            || text::bytes(&path, from, to.min(from.saturating_add(MOST))).map_err(|e| AppError::from(e).at(&path));
        seen(&app, &path, read).map(ipc::Response::new)
    })
    .await
}

#[tauri::command]
pub async fn picture_info(app: Shared<'_>, path: String) -> Result<PictureInfo> {
    let app = app.inner().clone();
    wait(move || {
        let path = to_path(&path)?;
        seen(&app, &path, || Ok(picture::read(&path)))
    })
    .await
}

/// 목록에 놓을 축소판(PNG). 만들 수 없는 파일이면 비어 있다.
#[tauri::command]
pub async fn thumbnail(app: Shared<'_>, path: String, side: u32) -> Result<ipc::Response> {
    let app = app.inner().clone();
    wait(move || {
        let path = to_path(&path)?;
        let made = seen(&app, &path, || thumb::make(&path, side.clamp(16, 1024)))?;
        Ok(ipc::Response::new(made.unwrap_or_default()))
    })
    .await
}

#[tauri::command]
pub async fn list_archive(app: Shared<'_>, path: String) -> Result<Archive> {
    let app = app.inner().clone();
    wait(move || {
        let path = to_path(&path)?;
        seen(&app, &path, || archive::list(&path))
    })
    .await
}

// ── 표 ────────────────────────────────────────────────────────

/// 표를 펼친다. `id`는 화면이 정한 번호이고, 다 보면 `close_table`로 덮는다.
#[tauri::command]
pub async fn open_table<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    path: String,
    options: TableOptions,
) -> Result<TableInfo> {
    let app = app.inner().clone();
    wait(move || {
        let (path, task) = (to_path(&path)?, app.task(window.label(), id));
        let table = seen(&app, &path, || Table::open(&path, &options, &|| task.cancelled()))?;
        // 읽는 동안 화면이 다른 파일로 넘어갔으면 들고 있지 않는다.
        if task.cancelled() {
            return Err(AppError::cancelled());
        }
        let info = table.info();
        app.tables.lock().insert((window.label().to_string(), id), Arc::new(OpenTable { path, table }));
        Ok(info)
    })
    .await
}

/// 펼쳐 둔 표에서 하는 일. `task`가 있으면 화면이 그 번호로 그만두게 할 수 있다.
async fn with_table<R: Runtime, T: Send + 'static>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    task: Option<u64>,
    work: impl Fn(&Table, &dyn Fn() -> bool) -> Result<T> + Send + 'static,
) -> Result<T> {
    let app = app.inner().clone();
    wait(move || {
        let open = app.tables.lock().get(&(window.label().to_string(), id)).cloned();
        let open = open.ok_or_else(|| AppError::new(ErrorCode::Changed, "덮은 표입니다"))?;
        let task = task.map(|task| app.task(window.label(), task));
        let cancelled = || task.as_ref().is_some_and(Task::cancelled);
        seen(&app, &open.path, || work(&open.table, &cancelled))
    })
    .await
}

#[tauri::command]
pub async fn table_rows<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    from: u32,
    count: u32,
) -> Result<Vec<TableRow>> {
    with_table(window, app, id, None, move |table, _| table.rows(from, count.min(1000))).await
}

#[tauri::command]
pub async fn sort_table<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    task: u64,
    column: Option<u32>,
    descending: bool,
) -> Result<()> {
    with_table(window, app, id, Some(task), move |table, cancelled| table.sort(column, descending, cancelled)).await
}

#[tauri::command]
pub async fn find_in_table<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    task: u64,
    query: String,
    from: u32,
) -> Result<TableHits> {
    with_table(window, app, id, Some(task), move |table, cancelled| table.find(&query, from, cancelled)).await
}

#[tauri::command]
pub async fn table_hit<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    at: u32,
) -> Result<Option<TableCell>> {
    with_table(window, app, id, None, move |table, _| Ok(table.hit(at))).await
}

#[tauri::command]
pub async fn sum_table<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    task: u64,
    block: TableBlock,
) -> Result<TableSum> {
    with_table(window, app, id, Some(task), move |table, cancelled| table.sum(block, cancelled)).await
}

#[tauri::command]
pub async fn copy_table<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared<'_>,
    id: u64,
    block: TableBlock,
    titles: bool,
) -> Result<String> {
    with_table(window, app, id, None, move |table, _| table.copy(block, titles, &|| false)).await
}

#[tauri::command(async)]
pub fn close_table<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) {
    app.cancel(window.label(), id);
    app.tables.lock().remove(&(window.label().to_string(), id));
}

// ── 그림과 영상 ───────────────────────────────────────────────

/// 그림과 영상을 화면에 바로 내보내는 길. `path`는 화면이 주소에 적은 경로다.
pub fn reply(app: &App, path: &str, range: Option<&str>) -> Response<Vec<u8>> {
    let path = platform::expand(&percent_decode(path.trim_start_matches('/')));
    let reply = seen(app, &path, || serve::serve(&path, range));
    let response = Response::builder().header(header::CACHE_CONTROL, "no-store");
    match reply {
        Ok(reply) => {
            let mut response = response.status(reply.status).header(header::ACCEPT_RANGES, "bytes");
            if !reply.kind.is_empty() {
                response = response.header(header::CONTENT_TYPE, reply.kind);
            }
            if let Some(range) = reply.range {
                response = response.header(header::CONTENT_RANGE, range);
            }
            response.body(reply.body)
        }
        Err(_) => response.status(StatusCode::NOT_FOUND).body(Vec::new()),
    }
    .expect("정해진 머리글이라 실패하지 않는다")
}
