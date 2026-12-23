//! 화면(창)과 핵심을 잇는다. 파일을 다루는 코드는 모두 `explorer-core`에 있다.

mod app;
mod commands;
mod system;
mod windows;

pub use app::App;
pub use windows::save as save_windows;

use explorer_core::platform;
use std::path::PathBuf;
use tauri::{
    http::{header, Response, StatusCode},
    AppHandle, Builder, Manager, RunEvent, Runtime, WindowEvent,
};

pub fn run() {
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
        .invoke_handler(commands::handler())
        .register_asynchronous_uri_scheme_protocol("icon", |_, request, responder| {
            let path = percent_decode(request.uri().path().trim_start_matches('/'));
            tauri::async_runtime::spawn_blocking(move || responder.respond(icon(&path)));
        })
        .setup(move |app| {
            platform::quiet();
            let dir = match data_dir {
                Some(dir) => dir,
                None => app.path().app_data_dir()?,
            };
            App::start(app.handle(), &dir)?;
            windows::restore(app.handle(), folder.as_deref())?;
            Ok(())
        })
}

pub fn on_event<R: Runtime>(handle: &AppHandle<R>, event: &RunEvent) {
    let RunEvent::WindowEvent { label, event, .. } = event else { return };
    match event {
        WindowEvent::CloseRequested { api, .. } if label != windows::GHOST => {
            api.prevent_close();
            windows::close(handle, label);
        }
        WindowEvent::Focused(true) if label != windows::GHOST => windows::focused(handle, label),
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => windows::moved(handle, label),
        WindowEvent::Destroyed => windows::closed(handle, label),
        _ => {}
    }
}

/// 실행 파일과 바로 가기의 아이콘. 없으면 화면이 기본 아이콘을 그린다.
fn icon(path: &str) -> Response<Vec<u8>> {
    const SIZE: u32 = 64;
    let response = Response::builder().header(header::CACHE_CONTROL, "max-age=3600");
    match platform::icon(&platform::expand(path), SIZE) {
        Ok(png) => response.header(header::CONTENT_TYPE, "image/png").body(png),
        Err(_) => response.status(StatusCode::NOT_FOUND).body(Vec::new()),
    }
    .expect("정해진 머리글이라 실패하지 않는다")
}

fn percent_decode(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let [first, tail @ ..] = rest {
        let code = (*first == b'%').then(|| tail.get(..2)).flatten();
        let code = code.and_then(|hex| u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok());
        bytes.push(code.unwrap_or(*first));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icon_addresses_are_decoded() {
        assert_eq!(percent_decode("C%3A%5C%ED%95%9C%EA%B8%80%20100%25.lnk"), "C:\\한글 100%.lnk");
        assert_eq!(percent_decode("a%b%2"), "a%b%2");
    }
}
