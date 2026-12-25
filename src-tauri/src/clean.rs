//! 디스크 정리에 쓰는 명령. 화면은 핵심이 찾아 준 것의 번호만 되돌려 보낸다.

use crate::commands::{reach, Shared};
use explorer_core::{
    clean::Scan,
    error::{AppError, Result},
    model::{CleanView, DiskKind},
    paths, platform,
};
use std::time::Duration;
use tauri::{Runtime, WebviewWindow};

/// 이 컴퓨터에 달린 디스크 하나를 살펴보기 시작한다. 찾은 것은 `clean_look`으로 가져간다.
#[tauri::command]
pub fn clean_start<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, disk: String) -> Result<()> {
    let root = reach(&app, &disk)?;
    let is_here = platform::disks().iter().any(|disk| {
        matches!(disk.kind, DiskKind::Fixed | DiskKind::Removable) && paths::same(disk.path.as_ref(), &root)
    });
    if !is_here {
        return Err(AppError::unsupported("이 컴퓨터에 달린 디스크만 정리할 수 있습니다").at(&root));
    }
    app.engine.scans.open(window.label(), id, Scan::start(root));
    Ok(())
}

/// `since` 뒤로 달라진 것. 이미 닫은 화면이면 `None`이다. 찾는 중이면 0.5초까지 기다렸다가 준다.
#[tauri::command]
pub fn clean_look<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, since: u32) -> Option<CleanView> {
    app.engine.scans.get(window.label(), id).map(|scan| scan.look(since, Duration::from_millis(500)))
}

/// 찾은 것이 아직 그대로인지, 켜져 있던 앱을 껐는지 다시 본다.
#[tauri::command]
pub fn clean_recheck<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) {
    if let Some(scan) = app.engine.scans.get(window.label(), id) {
        scan.recheck();
    }
}

#[tauri::command]
pub fn clean_forget<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64) {
    app.engine.scans.forget(window.label(), id);
}

/// 보여 준 것 가운데 고른 것을 지운다. 다시 생기는 것은 바로, 내 파일은 휴지통으로 보낸다.
#[tauri::command]
pub fn clean<R: Runtime>(window: WebviewWindow<R>, app: Shared, id: u64, picks: Vec<u32>) -> Result<()> {
    let scan = app.engine.scans.get(window.label(), id);
    let scan = scan.ok_or_else(|| AppError::other("찾아 둔 것이 없습니다. 다시 찾아 주세요"))?;
    app.engine.clean(window.label(), scan, picks);
    Ok(())
}

#[tauri::command]
pub fn open_storage_settings() -> Result<()> {
    platform::open_storage_settings()
}

#[tauri::command]
pub fn open_drive_optimizer() -> Result<()> {
    platform::open_drive_optimizer()
}
