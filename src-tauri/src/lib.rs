//! 화면(창)과 핵심을 잇는다. 파일을 다루는 코드는 모두 `explorer-core`에 있다.

mod app;
mod archive;
mod clean;
mod commands;
mod preview;
mod project;
mod system;
mod tidy;
mod update;
mod windows;

pub use app::App;
pub use preview::reply as preview_reply;
pub use windows::{reopen, save as save_windows};

use explorer_core::{
    connections::{percent_decode, Peek},
    platform,
};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{
    http::{header, Response, StatusCode},
    AppHandle, Builder, Manager, RunEvent, Runtime, WindowEvent,
};

/// 앱을 지울 때 지우는 프로그램이 이 말을 붙여 부른다. `nsis.nsh`에 같은 말이 적혀 있다.
const RESTORE_EXPLORER: &str = "--restore-explorer";

pub fn run() {
    if std::env::args().nth(1).as_deref() == Some(RESTORE_EXPLORER) {
        // 지운 앱을 가리키는 채로 두면 폴더가 열리지 않는다. 창은 띄우지 않는다.
        let _ = platform::set_default_explorer(false);
        return;
    }
    // 배포한 앱에는 콘솔이 없다. 켜지지 못하면 까닭을 창으로 알린다.
    #[cfg(not(debug_assertions))]
    std::panic::set_hook(Box::new(|crash| {
        if std::thread::current().name() == Some("main") {
            platform::alert(windows::TITLE, &format!("앱을 계속할 수 없어 닫습니다.\n\n{crash}"));
        }
    }));
    let mut context = tauri::generate_context!();
    if cfg!(debug_assertions) {
        // 설치해서 쓰는 앱을 켜 둔 채로 개발 중인 앱을 따로 켤 수 있다. 기록도 따로 둔다.
        context.config_mut().identifier.push_str(".dev");
    }
    let builder = Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|handle, args, _| {
        windows::reopen(handle, args.into_iter().skip(1))
    }));
    let folder = windows::folder_in(std::env::args_os().skip(1).map(|arg| arg.to_string_lossy().into_owned()));
    configure(builder, None, folder)
        .build(context)
        .expect("앱을 시작하지 못했습니다")
        .run(|handle, event| on_event(handle, &event));
}

/// `folder`는 앱을 켜면서 넘겨받은 폴더다.
/// 테스트에서는 같은 설정을 가짜 창 위에 얹고 `data_dir`를 따로 준다.
pub fn configure<R: Runtime>(builder: Builder<R>, data_dir: Option<PathBuf>, folder: Option<PathBuf>) -> Builder<R> {
    builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(commands::handler())
        .register_asynchronous_uri_scheme_protocol("icon", |context, request, responder| {
            let path = platform::expand(&percent_decode(request.uri().path().trim_start_matches('/')));
            let app = context.app_handle().state::<Arc<App>>().inner().clone();
            // 목록이 화면에 남아 있어도, 끊긴 곳의 아이콘을 읽으려고 다시 접속하지는 않는다.
            let asleep = app.connections.peek(&path) == Peek::Asleep;
            tauri::async_runtime::spawn_blocking(move || responder.respond(icon(&path, asleep)));
        })
        .register_asynchronous_uri_scheme_protocol("preview", |context, request, responder| {
            let app = context.app_handle().state::<Arc<App>>().inner().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let range = request.headers().get(header::RANGE).and_then(|range| range.to_str().ok());
                responder.respond(preview_reply(&app, request.uri().path(), range));
            });
        })
        .setup(move |app| {
            platform::quiet();
            let dir = match data_dir {
                Some(dir) => dir,
                None => app.path().app_data_dir()?,
            };
            App::start(app.handle(), &dir)?;
            windows::restore(app.handle(), folder.as_deref())?;
            #[cfg(windows)]
            windows::clear_old_browser(app.handle());
            Ok(())
        })
}

pub fn on_event<R: Runtime>(handle: &AppHandle<R>, event: &RunEvent) {
    let (label, event) = match event {
        RunEvent::WindowEvent { label, event, .. } => (label, event),
        // 비밀번호를 저장하지 않은 곳이 앱을 닫은 뒤에도 열려 있지 않게 한다.
        RunEvent::Exit => return handle.try_state::<Arc<App>>().iter().for_each(|app| app.connections.close()),
        _ => return,
    };
    match event {
        WindowEvent::CloseRequested { api, .. } if label != windows::GHOST => {
            api.prevent_close();
            windows::close(handle, label);
        }
        WindowEvent::Focused(true) if label != windows::GHOST => windows::focused(handle, label),
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => windows::moved(handle, label),
        WindowEvent::ScaleFactorChanged { .. } if label != windows::GHOST => {
            handle.get_webview_window(label).iter().for_each(windows::set_icon);
        }
        WindowEvent::Destroyed => windows::closed(handle, label),
        _ => {}
    }
}

/// 실행 파일과 바로 가기의 아이콘. 없으면 화면이 기본 아이콘을 그린다.
fn icon(path: &Path, asleep: bool) -> Response<Vec<u8>> {
    const SIZE: u32 = 64;
    let response = Response::builder();
    if asleep {
        return response.status(StatusCode::NOT_FOUND).body(Vec::new()).expect("정해진 머리글이라 실패하지 않는다");
    }
    let response = response.header(header::CACHE_CONTROL, "max-age=3600");
    match platform::icon(path, SIZE) {
        Ok(png) => response.header(header::CONTENT_TYPE, "image/png").body(png),
        Err(_) => response.status(StatusCode::NOT_FOUND).body(Vec::new()),
    }
    .expect("정해진 머리글이라 실패하지 않는다")
}
