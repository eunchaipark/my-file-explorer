//! 셸의 메뉴와 속성 창은 메시지를 계속 받는 스레드가 있어야 움직인다. 그 스레드를 하나 둔다.

use crate::error::{AppError, Result};
use std::{
    cell::RefCell,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{mpsc, OnceLock},
    thread,
};
use windows::{
    core::{w, Interface},
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::{LibraryLoader::GetModuleHandleW, Ole::OleInitialize},
        UI::{
            Shell::{IContextMenu, IContextMenu2, IContextMenu3},
            WindowsAndMessaging::*,
        },
    },
};

type Work = Box<dyn FnOnce(HWND) + Send>;

const RUN: u32 = WM_APP + 1;

pub struct ShellThread {
    window: isize,
}

pub fn shell_thread() -> &'static ShellThread {
    static THREAD: OnceLock<ShellThread> = OnceLock::new();
    THREAD.get_or_init(ShellThread::start)
}

impl ShellThread {
    fn start() -> Self {
        let (tx, rx) = mpsc::channel();
        thread::Builder::new()
            .name("shell".into())
            .spawn(move || unsafe {
                let _ = OleInitialize(None);
                let instance = GetModuleHandleW(None).unwrap_or_default().into();
                let class = WNDCLASSW {
                    lpfnWndProc: Some(on_message),
                    hInstance: instance,
                    lpszClassName: w!("MyFileExplorerShell"),
                    ..Default::default()
                };
                RegisterClassW(&class);
                let window = CreateWindowExW(
                    WS_EX_TOOLWINDOW,
                    class.lpszClassName,
                    w!(""),
                    WS_POPUP,
                    0,
                    0,
                    0,
                    0,
                    None,
                    None,
                    Some(instance),
                    None,
                );
                let _ = tx.send(window.map_or(0, |w| w.0 as isize));
                let mut message = MSG::default();
                while GetMessageW(&mut message, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
            })
            .expect("셸 스레드를 만들지 못했습니다");
        Self { window: rx.recv().unwrap_or(0) }
    }

    /// 그 스레드에서 하고 결과를 기다린다. 메뉴가 떠 있는 동안에도 다른 일을 맡길 수 있다.
    pub fn run<T: Send + 'static>(&self, work: impl FnOnce(HWND) -> Result<T> + Send + 'static) -> Result<T> {
        if self.window == 0 {
            return Err(AppError::other("Windows 기능을 부르지 못했습니다"));
        }
        let (tx, rx) = mpsc::channel();
        let work: Work = Box::new(move |window| drop(tx.send(work(window))));
        let work = Box::into_raw(Box::new(work));
        let window = HWND(self.window as *mut _);
        if let Err(e) = unsafe { PostMessageW(Some(window), RUN, WPARAM(0), LPARAM(work as isize)) } {
            drop(unsafe { Box::from_raw(work) });
            return Err(e.into());
        }
        rx.recv().unwrap_or_else(|_| Err(AppError::other("Windows 기능을 부르지 못했습니다")))
    }
}

unsafe extern "system" fn on_message(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if message == RUN {
        let work = unsafe { Box::from_raw(lparam.0 as *mut Work) };
        // 셸 확장 하나가 잘못되어도 이 스레드는 살아 있어야 한다.
        let _ = catch_unwind(AssertUnwindSafe(|| work(window)));
        return LRESULT(0);
    }
    // 처리하는 동안 다른 메뉴가 열릴 수 있어 꺼내 온 뒤에 부른다.
    let menu = OPEN_MENU.with_borrow(Clone::clone);
    if let Some(result) = menu.and_then(|menu| menu.handle(message, wparam, lparam)) {
        return result;
    }
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

thread_local!(static OPEN_MENU: RefCell<Option<OpenMenu>> = const { RefCell::new(None) });

/// 떠 있는 Windows 메뉴. 아이콘을 직접 그리는 항목과 하위 메뉴는 메시지를 넘겨받아야 나온다.
#[derive(Clone)]
struct OpenMenu {
    v2: Option<IContextMenu2>,
    v3: Option<IContextMenu3>,
}

impl OpenMenu {
    fn handle(&self, message: u32, wparam: WPARAM, lparam: LPARAM) -> Option<LRESULT> {
        if !matches!(message, WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM | WM_MENUCHAR) {
            return None;
        }
        let mut result = LRESULT(0);
        let handled = unsafe {
            match (&self.v3, &self.v2) {
                (Some(menu), _) => menu.HandleMenuMsg2(message, wparam, lparam, Some(&mut result)).is_ok(),
                (None, Some(menu)) if message != WM_MENUCHAR => menu.HandleMenuMsg(message, wparam, lparam).is_ok(),
                _ => false,
            }
        };
        handled.then_some(match message {
            WM_MENUCHAR | WM_INITMENUPOPUP => result,
            _ => LRESULT(1),
        })
    }
}

/// `body`가 도는 동안 메뉴 메시지를 `menu`에 넘긴다.
pub fn with_menu<T>(menu: &IContextMenu, body: impl FnOnce() -> T) -> T {
    let open = OpenMenu { v2: menu.cast().ok(), v3: menu.cast().ok() };
    let before = OPEN_MENU.replace(Some(open));
    let result = body();
    OPEN_MENU.set(before);
    result
}
