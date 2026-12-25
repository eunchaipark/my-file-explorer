//! 원래 탐색기나 다른 프로그램과 파일, 글자, 그림을 주고받는다.

use super::shell::{data_object, pixels_of};
use crate::{
    error::{AppError, Result},
    model::Clipboard,
    paths,
    platform::Modifiers,
    preview::picture,
};
use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf, thread, time::Duration};
use windows::{
    core::{w, Owned},
    Win32::{
        Foundation::{HANDLE, HGLOBAL, HWND},
        Graphics::Gdi::HBITMAP,
        System::{
            DataExchange::{
                CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
                IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
            },
            Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
            Ole::{
                OleInitialize, CF_BITMAP, CF_HDROP, CF_UNICODETEXT, CLIPBOARD_FORMAT, DROPEFFECT_COPY, DROPEFFECT_LINK,
                DROPEFFECT_MOVE,
            },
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

/// 투명한 데까지 담은 그림. 웹 브라우저와 캡처 도구가 넣어 준다.
fn png_format() -> u32 {
    unsafe { RegisterClipboardFormatW(w!("PNG")) }
}

fn has(format: u32) -> bool {
    unsafe { IsClipboardFormatAvailable(format) }.is_ok()
}

fn number(format: CLIPBOARD_FORMAT) -> u32 {
    u32::from(format.0)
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
        put(number(CF_HDROP), &files)?;
        put(effect_format(), &effect.to_le_bytes())
    }
}

pub(super) unsafe fn put(format: u32, data: &[u8]) -> Result<()> {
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

/// 복사해 둔 것. 글자와 그림은 있는지만 본다. 붙여넣기 전에는 읽지 않는다.
pub fn clipboard() -> Clipboard {
    let (paths, cut) = files().unwrap_or_default();
    let picture = has(png_format()) || has(number(CF_BITMAP));
    Clipboard { paths, cut, text: has(number(CF_UNICODETEXT)), picture }
}

fn files() -> Option<(Vec<String>, bool)> {
    if !has(number(CF_HDROP)) {
        return None;
    }
    let _opened = Opened::new().ok()?;
    unsafe {
        let drop = HDROP(GetClipboardData(number(CF_HDROP)).ok()?.0);
        let count = DragQueryFileW(drop, u32::MAX, None);
        let paths: Vec<String> = (0..count)
            .map(|n| {
                let mut buffer = vec![0u16; DragQueryFileW(drop, n, None) as usize + 1];
                let size = DragQueryFileW(drop, n, Some(&mut buffer)) as usize;
                OsString::from_wide(&buffer[..size]).to_string_lossy().into_owned()
            })
            .collect();
        let effect = get(effect_format()).and_then(|bytes| Some(u32::from_le_bytes(*bytes.first_chunk()?)));
        let cut = effect.is_some_and(|e| e & DROPEFFECT_MOVE.0 != 0 && e & DROPEFFECT_COPY.0 == 0);
        Some((paths, cut))
    }
}

/// 클립보드를 연 다음에 부른다.
unsafe fn get(format: u32) -> Option<Vec<u8>> {
    unsafe {
        let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
        let at = GlobalLock(memory).cast::<u8>();
        if at.is_null() {
            return None;
        }
        let bytes = std::slice::from_raw_parts(at, GlobalSize(memory)).to_vec();
        let _ = GlobalUnlock(memory);
        Some(bytes)
    }
}

/// 복사해 둔 글자. 비어 있으면 없는 것으로 본다.
pub fn clipboard_text() -> Option<String> {
    let _opened = Opened::new().ok()?;
    let bytes = unsafe { get(number(CF_UNICODETEXT)) }?;
    let units = bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]]));
    let text: Vec<u16> = units.take_while(|unit| *unit != 0).collect();
    (!text.is_empty()).then(|| String::from_utf16_lossy(&text))
}

/// 복사해 둔 그림. 그림 파일(PNG)에 담아 돌려준다.
pub fn clipboard_picture() -> Option<Vec<u8>> {
    let _opened = Opened::new().ok()?;
    let ready = unsafe { get(png_format()) };
    if let Some(whole) = ready.as_deref().and_then(picture::whole_png) {
        return Some(whole.to_vec());
    }
    let bitmap = HBITMAP(unsafe { GetClipboardData(number(CF_BITMAP)) }.ok()?.0);
    let (mut pixels, width, height) = unsafe { pixels_of(bitmap) }?;
    // 화면을 찍은 그림에는 투명도 자리에 뜻 없는 값이 남아 있곤 하다. 투명한 그림은 위의 PNG로 온다.
    pixels.chunks_exact_mut(4).for_each(|pixel| pixel[3] = 255);
    picture::png(pixels, width, height)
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
