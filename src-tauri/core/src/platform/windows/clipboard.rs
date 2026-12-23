//! 원래 탐색기나 다른 프로그램과 파일을 주고받는다.

use super::shell::data_object;
use crate::{
    error::{AppError, Result},
    model::Clipboard,
    paths,
    platform::Modifiers,
};
use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf, thread, time::Duration};
use windows::{
    core::Owned,
    Win32::{
        Foundation::{HANDLE, HGLOBAL, HWND},
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber, OpenClipboard,
                RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
            Ole::{OleInitialize, CF_HDROP, DROPEFFECT_COPY, DROPEFFECT_LINK, DROPEFFECT_MOVE},
        },
        UI::{
            Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_LBUTTON, VK_MENU, VK_RBUTTON, VK_SHIFT},
            Shell::{DragQueryFileW, SHDoDragDrop, CFSTR_PREFERREDDROPEFFECT, HDROP},
            WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
        },
    },
};

struct Opened;

impl Opened {
    /// 다른 프로그램이 잠깐 쓰고 있으면 조금 기다린다.
    fn new() -> Result<Self> {
        let mut last = None;
        for _ in 0..10 {
            match unsafe { OpenClipboard(None) } {
                Ok(()) => return Ok(Self),
                Err(e) => last = Some(e),
            }
            thread::sleep(Duration::from_millis(15));
        }
        Err(last.map_or_else(|| AppError::other("클립보드를 열지 못했습니다"), AppError::from))
    }
}

impl Drop for Opened {
    fn drop(&mut self) {
        let _ = unsafe { CloseClipboard() };
    }
}

/// 복사인지 잘라내기인지를 적는 형식
fn effect_format() -> u32 {
    unsafe { RegisterClipboardFormatW(CFSTR_PREFERREDDROPEFFECT) }
}

pub fn set_clipboard(paths: &[PathBuf], cut: bool) -> Result<()> {
    // DROPFILES: 목록이 시작하는 자리, 놓은 점(쓰지 않음), 창 기준인지, 유니코드인지
    let mut files: Vec<u8> = [20u32, 0, 0, 0, 1].iter().flat_map(|n| n.to_le_bytes()).collect();
    for path in paths {
        files.extend(paths::display(path).encode_utf16().chain([0]).flat_map(u16::to_le_bytes));
    }
    files.extend([0, 0]);
    let effect = if cut { DROPEFFECT_MOVE.0 } else { DROPEFFECT_COPY.0 | DROPEFFECT_LINK.0 };
    let _opened = Opened::new()?;
    unsafe {
        EmptyClipboard()?;
        put(u32::from(CF_HDROP.0), &files)?;
        put(effect_format(), &effect.to_le_bytes())
    }
}

unsafe fn put(format: u32, data: &[u8]) -> Result<()> {
    unsafe {
        let memory = Owned::new(GlobalAlloc(GMEM_MOVEABLE, data.len())?);
        let at = GlobalLock(*memory);
        if at.is_null() {
            return Err(windows::core::Error::from_thread().into());
        }
        std::ptr::copy_nonoverlapping(data.as_ptr(), at.cast(), data.len());
        let _ = GlobalUnlock(*memory);
        SetClipboardData(format, Some(HANDLE(memory.0)))?;
        // 이제 Windows가 이 메모리를 맡는다.
        std::mem::forget(memory);
    }
    Ok(())
}

/// 클립보드에 든 파일들. 파일이 아니면 `None`
pub fn clipboard() -> Option<Clipboard> {
    let _opened = Opened::new().ok()?;
    unsafe {
        let drop = HDROP(GetClipboardData(u32::from(CF_HDROP.0)).ok()?.0);
        let count = DragQueryFileW(drop, u32::MAX, None);
        let paths: Vec<String> = (0..count)
            .map(|n| {
                let mut buffer = vec![0u16; DragQueryFileW(drop, n, None) as usize + 1];
                let size = DragQueryFileW(drop, n, Some(&mut buffer)) as usize;
                OsString::from_wide(&buffer[..size]).to_string_lossy().into_owned()
            })
            .collect();
        let effect = GetClipboardData(effect_format()).ok().and_then(|handle| read_u32(HGLOBAL(handle.0)));
        let cut = effect.is_some_and(|e| e & DROPEFFECT_MOVE.0 != 0 && e & DROPEFFECT_COPY.0 == 0);
        (!paths.is_empty()).then_some(Clipboard { paths, cut })
    }
}

unsafe fn read_u32(memory: HGLOBAL) -> Option<u32> {
    unsafe {
        if GlobalSize(memory) < 4 {
            return None;
        }
        let at = GlobalLock(memory).cast::<u32>();
        let value = (!at.is_null()).then(|| at.read_unaligned());
        let _ = GlobalUnlock(memory);
        value
    }
}

/// 잘라낸 파일을 옮긴 뒤에는 다시 붙여넣을 수 없게 비운다.
pub fn clear_clipboard() {
    if let Ok(_opened) = Opened::new() {
        let _ = unsafe { EmptyClipboard() };
    }
}

/// 클립보드가 바뀌면 달라지는 값
pub fn clipboard_signature() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

/// 다른 프로그램으로 끌어 놓는다. 놓을 때까지 돌아오지 않으며, 창을 만든 스레드에서 불러야 한다.
/// 무엇을 할지는 받는 쪽이 정하고, 원본을 옮기는 일도 받는 쪽이 한다. `movable`이 거짓이면 복사만 하게 한다.
pub fn drag_out(paths: &[PathBuf], movable: bool, owner: isize) -> Result<()> {
    // 놓은 뒤에도 받는 쪽이 내용을 가져갈 수 있어, 한 번 준비하면 앱을 끌 때까지 둔다.
    thread_local!(static OLE: bool = unsafe { OleInitialize(None) }.is_ok());
    OLE.with(|_| ());
    let data = data_object(paths)?;
    let copied = DROPEFFECT_COPY | DROPEFFECT_LINK;
    let allowed = if movable { copied | DROPEFFECT_MOVE } else { copied };
    unsafe { SHDoDragDrop(Some(HWND(owner as *mut _)), &data, None, allowed) }?;
    Ok(())
}

pub fn modifiers() -> Modifiers {
    let pressed = |key: u16| unsafe { GetAsyncKeyState(i32::from(key)) } < 0;
    // 왼손잡이 설정이면 물리 버튼이 바뀌어 있다.
    let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
    Modifiers {
        ctrl: pressed(VK_CONTROL.0),
        shift: pressed(VK_SHIFT.0),
        alt: pressed(VK_MENU.0),
        right_button: pressed(if swapped { VK_LBUTTON.0 } else { VK_RBUTTON.0 }),
    }
}
