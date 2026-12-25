//! 폴더 정리에 쓰는 명령. 화면은 본 것으로 계획을 짜고, 핵심은 그 폴더를 벗어나지 않는지 확인한 다음에 옮긴다.

use crate::commands::{change, reach, Shared};
use explorer_core::{
    error::Result,
    model::{TidyDetail, TidyLook, TidyPlan},
    tidy::{self, Steps},
};
use tauri::{Runtime, WebviewWindow};

/// `root` 안에 든 파일과 폴더. 많으면 오래 걸리므로 `id`로 그만둘 수 있다.
#[tauri::command]
pub fn tidy_look<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, root: String) -> Result<TidyLook> {
    let task = app.task(window.label(), id);
    tidy::look(&reach(&app, &root)?, &|| task.cancelled())
}

/// 이름을 짓는 데 쓸, 파일 안에 적힌 것. `paths`는 `root`에서부터의 자리고, 돌려주는 차례도 그대로다.
#[tauri::command]
pub fn tidy_details<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    id: u64,
    root: String,
    paths: Vec<String>,
) -> Result<Vec<TidyDetail>> {
    let task = app.task(window.label(), id);
    tidy::details(&reach(&app, &root)?, &paths, &|| task.cancelled())
}

/// 크기가 같은 `paths` 가운데 내용까지 똑같은 것끼리
#[tauri::command]
pub fn tidy_same<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    id: u64,
    root: String,
    paths: Vec<String>,
) -> Result<Vec<Vec<String>>> {
    let task = app.task(window.label(), id);
    tidy::same(&reach(&app, &root)?, &paths, &|| task.cancelled())
}

#[tauri::command]
pub fn tidy<R: Runtime>(window: WebviewWindow<R>, app: Shared, root: String, plan: TidyPlan) -> Result<()> {
    let steps = Steps::check(&change(&app, &root)?, &plan)?;
    app.engine.tidy(window.label(), steps);
    Ok(())
}
