//! 레지스트리 읽고 쓰기.

use super::from_wide;
use crate::error::Result;
use windows::{
    core::{Owned, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR},
        System::Registry::{
            RegCopyTreeW, RegCreateKeyExW, RegDeleteKeyValueW, RegDeleteTreeW, RegEnumKeyExW, RegGetValueW,
            RegOpenKeyExW, RegQueryInfoKeyW, RegSetKeyValueW, HKEY, KEY_ALL_ACCESS, KEY_READ, REG_OPTION_NON_VOLATILE,
            REG_SZ, REG_VALUE_TYPE, RRF_NOEXPAND, RRF_RT_ANY,
        },
    },
};

pub fn open(parent: HKEY, name: &str) -> Option<Owned<HKEY>> {
    let mut key = HKEY::default();
    let result = unsafe { RegOpenKeyExW(parent, &HSTRING::from(name), None, KEY_READ, &mut key) };
    (result == ERROR_SUCCESS).then(|| unsafe { Owned::new(key) })
}

/// 바로 아래에 있는 키들의 이름
pub fn names(key: HKEY) -> impl Iterator<Item = String> {
    (0..).map_while(move |index| {
        let mut buffer = [0u16; 256];
        let mut size = buffer.len() as u32;
        let name = Some(PWSTR(buffer.as_mut_ptr()));
        let result = unsafe { RegEnumKeyExW(key, index, name, &mut size, None, None, None, None) };
        (result == ERROR_SUCCESS).then(|| from_wide(&buffer))
    })
}

pub fn value(key: HKEY, name: &str) -> Option<Vec<u8>> {
    raw(key, name).map(|(_, data)| data)
}

fn raw(key: HKEY, name: &str) -> Option<(REG_VALUE_TYPE, Vec<u8>)> {
    let name = HSTRING::from(name);
    let flags = RRF_RT_ANY | RRF_NOEXPAND;
    let mut kind = REG_VALUE_TYPE::default();
    let mut size = 0;
    unsafe {
        if RegGetValueW(key, PCWSTR::null(), &name, flags, Some(&mut kind), None, Some(&mut size)) != ERROR_SUCCESS {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        let result =
            RegGetValueW(key, PCWSTR::null(), &name, flags, None, Some(data.as_mut_ptr().cast()), Some(&mut size));
        data.truncate(size as usize);
        (result == ERROR_SUCCESS).then_some((kind, data))
    }
}

pub fn text(key: HKEY, name: &str) -> Option<String> {
    let data = value(key, name)?;
    let units: Vec<u16> = data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    Some(from_wide(&units)).filter(|text| !text.is_empty())
}

pub fn number(key: HKEY, name: &str) -> Option<u32> {
    Some(u32::from_le_bytes(value(key, name)?.try_into().ok()?))
}

/// 글자를 적는다. 없는 키는 만든다.
pub fn set_text(parent: HKEY, path: &str, name: &str, text: &str) -> Result<()> {
    let data: Vec<u8> = text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
    set(parent, path, name, REG_SZ, &data)
}

fn set(parent: HKEY, path: &str, name: &str, kind: REG_VALUE_TYPE, data: &[u8]) -> Result<()> {
    let (path, name) = (HSTRING::from(path), HSTRING::from(name));
    let (start, size) = (data.as_ptr().cast(), data.len() as u32);
    Ok(unsafe { RegSetKeyValueW(parent, &path, &name, kind.0, Some(start), size) }.ok()?)
}

/// `from` 안에 든 것을 모두 `to`에 옮겨 적는다. `to`에만 있던 것은 그대로 남는다.
pub fn copy(parent: HKEY, from: &str, to: &str) -> Result<()> {
    let mut key = HKEY::default();
    unsafe {
        let (to, how) = (HSTRING::from(to), REG_OPTION_NON_VOLATILE);
        RegCreateKeyExW(parent, &to, None, PCWSTR::null(), how, KEY_ALL_ACCESS, None, &mut key, None).ok()?;
        let key = Owned::new(key);
        Ok(RegCopyTreeW(parent, &HSTRING::from(from), *key).ok()?)
    }
}

/// `from`의 값 하나를 종류까지 그대로 `to`에 적는다. 없으면 아무 일도 하지 않는다.
pub fn copy_value(parent: HKEY, from: &str, to: &str, name: &str) -> Result<()> {
    match open(parent, from).and_then(|key| raw(*key, name)) {
        Some((kind, data)) => set(parent, to, name, kind, &data),
        None => Ok(()),
    }
}

/// 이미 없는 것은 지운 것으로 친다.
fn removed(result: WIN32_ERROR) -> Result<()> {
    Ok(if result == ERROR_FILE_NOT_FOUND { ERROR_SUCCESS } else { result }.ok()?)
}

/// 안에 든 것까지 지운다.
pub fn remove(parent: HKEY, path: &str) -> Result<()> {
    removed(unsafe { RegDeleteTreeW(parent, &HSTRING::from(path)) })
}

pub fn remove_value(parent: HKEY, path: &str, name: &str) -> Result<()> {
    removed(unsafe { RegDeleteKeyValueW(parent, &HSTRING::from(path), &HSTRING::from(name)) })
}

pub fn remove_if_empty(parent: HKEY, path: &str) {
    let Some(key) = open(parent, path) else { return };
    let (mut keys, mut values) = (0, 0);
    let result = unsafe {
        RegQueryInfoKeyW(*key, None, None, None, Some(&mut keys), None, None, Some(&mut values), None, None, None, None)
    };
    if result == ERROR_SUCCESS && keys + values == 0 {
        let _ = remove(parent, path);
    }
}
