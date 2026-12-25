//! 화면 시험에서 진짜 핵심을 쓰게 해 준다. 창만 가짜이고, 파일을 다루는 것은 모두 진짜다.
//!
//! 표준 입력으로 `{id, window, cmd, args}`를 한 줄씩 받아 `{id, ok}`나 `{id, error}`로 답하고,
//! 알림은 `{window, event, payload}`로, 새로 열린 창은 `{opened}`로 알린다.
//! 글자가 아닌 답은 `{id, raw}`에 담는다. `{id, file, range}`는 그림과 영상을 달라는 것이다.
//! `{id, again}`은 켜 둔 앱을 그 폴더나 빈 글자로 다시 실행한 것이다.
//!
//! 앱을 켜면서 넘겨받은 폴더는 환경 변수 `EXPLORER_FOLDER`에 적는다.
//! 업데이트는 환경 변수 `EXPLORER_UPDATES`에 적힌 주소에 물어보고, `EXPLORER_UPDATE_KEY`로 서명을 확인한다.

use my_file_explorer_lib::{configure, on_event, preview_reply, reopen, save_windows, App};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{self, BufRead, Write},
    path::PathBuf,
    process,
    sync::Arc,
    thread,
    time::Duration,
};
use tauri::{
    ipc::{CallbackFn, InvokeBody, InvokeResponseBody},
    test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY},
    webview::InvokeRequest,
    AppHandle, Emitter, Listener, Manager,
};

fn main() {
    let data_dir = PathBuf::from(std::env::args_os().nth(1).expect("설정을 둘 폴더를 넘겨 주세요"));
    let mut context = mock_context(noop_assets());
    let given = |name| std::env::var(name).ok();
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({
            "pubkey": given("EXPLORER_UPDATE_KEY").unwrap_or_default(),
            "endpoints": given("EXPLORER_UPDATES").into_iter().collect::<Vec<_>>(),
            "requireSignedVersion": true,
        }),
    );
    if let Some(version) = given("EXPLORER_VERSION") {
        context.package_info_mut().version = version.parse().expect("버전이 아닙니다");
    }
    let folder = given("EXPLORER_FOLDER").map(PathBuf::from);
    let app = configure(mock_builder(), Some(data_dir), folder).build(context).expect("시작하지 못했습니다");

    // 다른 스레드가 알림을 보내는 순간에 듣기를 등록하면 Tauri는 그것을 미뤄 둔다. 미룬 것은 누군가 듣고 있는 알림이
    // 나갈 때에야 하므로, 아무도 보내지 않는 지금 하나를 등록해 두었다가 창이 열릴 때마다 보낸다.
    app.listen_any("settle", |_| {});

    let handle = app.handle().clone();
    thread::spawn(move || {
        let mut known = HashSet::new();
        let mut unsettled = 0;
        loop {
            let mut windows: Vec<_> = handle.webview_windows().into_iter().collect();
            windows.sort_by_key(|(label, _)| (label.len(), label.clone()));
            for (label, window) in windows {
                if !known.insert(label.clone()) {
                    continue;
                }
                for event in ["core", "tauri://drag-enter"] {
                    let label = label.clone();
                    window.listen(event, move |sent| {
                        let payload: Value = serde_json::from_str(sent.payload()).unwrap_or_default();
                        say(&json!({ "window": label, "event": event, "payload": payload }));
                    });
                }
                say(&json!({ "opened": label }));
                unsettled = 20;
            }
            if unsettled > 0 {
                unsettled -= 1;
                let _ = handle.emit("settle", ());
            }
            thread::sleep(Duration::from_millis(5));
        }
    });

    let handle = app.handle().clone();
    thread::spawn(move || {
        for line in io::stdin().lock().lines().map_while(Result::ok) {
            let handle = handle.clone();
            thread::spawn(move || answer(&handle, &line));
        }
        // 앱을 끌 때처럼 창의 모습을 적고 끝낸다.
        save_windows(&handle);
        process::exit(0);
    });
    app.run(|handle, event| on_event(handle, &event));
}

fn answer(handle: &AppHandle<MockRuntime>, line: &str) {
    let mut asked: Value = serde_json::from_str(line).expect("JSON이 아닙니다");
    let id = asked["id"].take();
    if let Some(path) = asked["file"].as_str() {
        let reply = preview_reply(&handle.state::<Arc<App>>(), path, asked["range"].as_str());
        let head = |name: &str| reply.headers().get(name).and_then(|value| value.to_str().ok());
        let headers = json!({ "content-type": head("content-type"), "content-range": head("content-range") });
        let (status, raw) = (reply.status().as_u16(), base64(reply.body()));
        return say(&json!({ "id": id, "status": status, "headers": headers, "raw": raw }));
    }
    if let Some(folder) = asked["again"].as_str() {
        reopen(handle, [folder.to_string()].into_iter());
        return say(&json!({ "id": id, "ok": null }));
    }
    let window = handle.get_webview_window(asked["window"].as_str().unwrap_or_default());
    let result = window.ok_or_else(|| json!("창이 없습니다")).and_then(|window| {
        let request = InvokeRequest {
            cmd: asked["cmd"].as_str().unwrap_or_default().to_string(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: if cfg!(windows) { "http://tauri.localhost" } else { "tauri://localhost" }
                .parse()
                .expect("정해진 주소"),
            body: InvokeBody::Json(asked["args"].take()),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        };
        get_ipc_response(&window, request)
    });
    say(&match result {
        Ok(InvokeResponseBody::Raw(bytes)) => json!({ "id": id, "raw": base64(&bytes) }),
        Ok(InvokeResponseBody::Json(text)) => {
            json!({ "id": id, "ok": serde_json::from_str::<Value>(&text).unwrap_or_default() })
        }
        Err(error) => json!({ "id": id, "error": error }),
    });
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let bits = chunk.iter().fold(0u32, |bits, byte| bits << 8 | u32::from(*byte)) << (8 * (3 - chunk.len()));
        for at in 0..4 {
            let letter = LETTERS[(bits >> (18 - 6 * at) & 63) as usize];
            out.push(if at <= chunk.len() { letter as char } else { '=' });
        }
    }
    out
}

fn say(line: &Value) {
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}
