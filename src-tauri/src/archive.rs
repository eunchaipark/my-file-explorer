//! 압축 풀기와 압축하기 명령.

use crate::commands::{change_in, reach, reach_all, Shared};
use explorer_core::{
    archive::pack::{file_name, plan},
    error::{AppError, ErrorCode, Result},
    listing::to_path,
    model::PackPlan,
    ops::{Pack, Unpack},
    paths,
    secret::Secret,
    store::now_ms,
};
use tauri::{Runtime, WebviewWindow};

/// zip을 저마다 제 옆에 푼다. `dest`를 골랐으면 모두 그 폴더에 푼다.
/// 잠긴 zip에 맞는 비밀번호가 `passwords`에 없으면 아무것도 풀지 않고, 어느 zip인지 알린다.
#[tauri::command]
pub fn unpack<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    paths: Vec<String>,
    dest: Option<String>,
    passwords: Vec<Secret>,
) -> Result<()> {
    let list = paths.iter().map(|path| {
        let zip = reach(&app, path)?;
        let dest = match &dest {
            Some(dest) => change_in(&app, dest)?,
            None => change_in(&app, &paths::display(zip.parent().unwrap_or(&zip)))?,
        };
        Unpack::new(zip, dest, &passwords)
    });
    let list = list.collect::<Result<_>>()?;
    if let Some(dest) = dest {
        // 다음에 ‘다른 폴더로’에서 먼저 보여 준다.
        app.store.add_move_target(&to_path(&dest)?, now_ms())?;
    }
    app.engine.unpack(window.label(), list);
    Ok(())
}

/// 압축하기 창에 미리 적어 둘 이름과 자리. 자리를 바꾸면 그 폴더에서 쓸 수 있는 이름을 다시 준다.
#[tauri::command]
pub fn plan_pack(app: Shared, paths: Vec<String>, dest: Option<String>) -> Result<PackPlan> {
    let items = reach_all(&app, &paths)?;
    let dest = dest.map(|dest| reach(&app, &dest)).transpose()?;
    Ok(plan(&items, dest, &|dir| change_in(&app, &paths::display(dir)).is_ok()))
}

#[tauri::command]
pub fn pack<R: Runtime>(
    window: WebviewWindow<R>,
    app: Shared,
    paths: Vec<String>,
    dest: String,
    name: String,
    password: Option<Secret>,
) -> Result<()> {
    let name = file_name(&name)?;
    let (items, dest) = (reach_all(&app, &paths)?, change_in(&app, &dest)?);
    let to = dest.join(&name);
    if paths::exists(&to) {
        return Err(AppError::new(ErrorCode::AlreadyExists, "같은 이름이 이미 있습니다").at(&to));
    }
    app.engine.pack(window.label(), Pack { items, dest, name, password });
    Ok(())
}
