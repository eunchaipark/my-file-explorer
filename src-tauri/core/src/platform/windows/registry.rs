//! 레지스트리 읽기.

use super::from_wide;
use windows::{
    core::{Owned, HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::ERROR_SUCCESS,
        System::Registry::{
            RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, KEY_READ, REG_VALUE_TYPE, RRF_NOEXPAND, RRF_RT_ANY,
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
        (result == ERROR_SUCCESS).then_some(data)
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
