//! 프로젝트 폴더에서 쓰는 명령. 화면은 폴더와 만들 것만 고르고, 무엇을 실행할지는 핵심이 정한다.

use crate::commands::{change, change_in, reach, Shared};
use explorer_core::{
    archive::pack::usual_dest,
    connections::Peek,
    error::{AppError, Result},
    listing::to_path,
    model::{BuildGoal, BuildLog, BuildPlan, BundleExtras, BundlePlan, Project},
    paths,
    project::{self, Order},
};
use std::path::Path;
use tauri::{Runtime, WebviewWindow};

/// 이 폴더가 프로젝트인지. 화면이 저절로 묻는 것이라 이것 때문에 접속하지는 않는다.
#[tauri::command]
pub fn project_at(app: Shared, path: String) -> Result<Option<Project>> {
    let dir = to_path(&path)?;
    Ok((app.connections.peek(&dir) == Peek::Now).then(|| project::recognize(&dir)).flatten())
}

/// 빌드하면 무엇을 실행하는지, 먼저 갖춰야 하는 것이 있는지 알려 준다. 아직 아무것도 실행하지 않는다.
#[tauri::command]
pub fn plan_build(app: Shared, path: String, goal: BuildGoal) -> Result<BuildPlan> {
    Order::new(&to_path(&path)?, goal)?.plan(&app.store)
}

/// 정해 둔 명령으로 빌드한다. 이 프로젝트에서 처음 실행하는 명령이면 사용자가 보고 허락한 명령(`agreed`)이어야 한다.
#[tauri::command]
pub fn build<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    path: String,
    goal: BuildGoal,
    agreed: Option<String>,
) -> Result<u64> {
    let order = Order::new(&to_path(&path)?, goal)?;
    if order.needs.is_some() {
        return Err(AppError::other("빌드에 필요한 것이 아직 없습니다. 다시 눌러 확인해 주세요"));
    }
    if !order.is_allowed(&app.store)? {
        if agreed.as_deref() != Some(order.command.as_str()) {
            return Err(AppError::other("아직 허락하지 않은 빌드입니다. 다시 눌러 확인해 주세요"));
        }
        order.allow(&app.store)?;
    }
    app.engine.build(window.label(), order)
}

/// 빌드 도구가 적은 것을 `from`번째 줄부터
#[tauri::command]
pub fn build_log(app: Shared, id: u64, from: u64) -> Option<BuildLog> {
    app.engine.build_log(id, from)
}

/// 빌드해도 된다고 한 프로젝트들
#[tauri::command]
pub fn allowed_builds(app: Shared) -> Result<Vec<String>> {
    app.store.allowed_builds()
}

/// 허락을 모두 거둔다. 다음 빌드 때 다시 묻는다.
#[tauri::command]
pub fn forget_builds(app: Shared) -> Result<()> {
    app.store.forget_builds()
}

/// 묶으면 무엇이 들어가고 빠지는지, 어디에 둘지
#[tauri::command]
pub fn plan_bundle<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, path: String) -> Result<BundlePlan> {
    let (dir, task) = (reach(&app, &path)?, app.task(window.label(), id));
    let contents = project::gather(&dir, &|| task.cancelled())?;
    let is_open = |dir: &Path| change_in(&app, &paths::display(dir)).is_ok();
    Ok(contents.plan(&usual_dest(Path::new(&contents.project.path), &is_open)))
}

#[tauri::command]
pub fn bundle<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    path: String,
    dest: String,
    extras: BundleExtras,
) -> Result<()> {
    app.engine.bundle(window.label(), reach(&app, &path)?, change(&app, &dest)?, extras);
    Ok(())
}
