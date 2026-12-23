//! 다른 컴퓨터의 공유 폴더에 접속하고, 비밀번호를 Windows 자격 증명 관리자에 맡긴다.

use super::win32;
use crate::{
    error::{AppError, ErrorCode, Result},
    model::Space,
    paths,
    platform::Login,
    secret::{wipe, Secret},
};
use std::{
    io,
    path::{Path, PathBuf},
    slice, thread,
    time::Duration,
};
use windows::{
    core::{HSTRING, PCWSTR, PWSTR},
    Win32::{
        Foundation::{
            ERROR_BAD_NET_NAME, ERROR_DEVICE_IN_USE, ERROR_EXTENDED_ERROR, ERROR_NOT_CONNECTED, ERROR_NOT_FOUND,
            ERROR_OPEN_FILES, ERROR_SESSION_CREDENTIAL_CONFLICT, ERROR_SUCCESS, WIN32_ERROR,
        },
        NetworkManagement::WNet::{
            WNetAddConnection2W, WNetCancelConnection2W, WNetGetLastErrorW, CONNECT_TEMPORARY, NETRESOURCEW,
            NET_CONNECT_FLAGS, RESOURCETYPE_ANY, RESOURCETYPE_DISK,
        },
        Security::Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        },
        Storage::FileSystem::GetDiskFreeSpaceExW,
    },
};

/// 0으로 끝나는 글자. 비밀번호를 담기도 해서 버릴 때 지운다.
struct Wide(Vec<u16>);

impl Wide {
    fn new(text: &str) -> Self {
        Self(text.encode_utf16().chain([0]).collect())
    }

    fn read(&self) -> PCWSTR {
        PCWSTR(self.0.as_ptr())
    }

    fn write(&mut self) -> PWSTR {
        PWSTR(self.0.as_mut_ptr())
    }
}

impl Drop for Wide {
    fn drop(&mut self) {
        wipe(&mut self.0);
    }
}

pub fn share_of(path: &Path) -> Option<PathBuf> {
    paths::share(path)
}

/// Windows가 접속하는 이름. 컴퓨터만 적은 주소는 누구나 갖고 있는 `IPC$`로 로그인한다.
fn remote_name(share: &Path) -> String {
    let shown = paths::display(share);
    if paths::server(share).is_some() {
        format!(r"{shown}\IPC$")
    } else {
        shown
    }
}

/// 드라이브 문자를 쓰지 않고 접속한다. Windows에 다시 로그인하면 사라지는 접속이다.
pub fn connect(share: &Path, login: &Login) -> Result<()> {
    let name = remote_name(share);
    let mut done = add(&name, share, login);
    if done == ERROR_SESSION_CREDENTIAL_CONFLICT {
        // 한 컴퓨터에는 한 아이디로만 접속할 수 있다. 쓰지 않고 남아 있는 접속이면 끊고 다시 한다.
        let computer = name.split('\\').nth(2).unwrap_or_default();
        for left in [name.clone(), format!(r"\\{computer}\IPC$")] {
            let _ = cancel(&left);
        }
        done = add(&name, share, login);
    }
    if done == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(refused(done))
    }
}

fn add(name: &str, share: &Path, login: &Login) -> WIN32_ERROR {
    let mut name = Wide::new(name);
    let kind = if paths::server(share).is_some() { RESOURCETYPE_ANY } else { RESOURCETYPE_DISK };
    let resource = NETRESOURCEW { dwType: kind, lpRemoteName: name.write(), ..Default::default() };
    let (user, password) = match login {
        Login::Windows => (None, None),
        Login::Guest => (Some(Wide::new("guest")), Some(Wide::new(""))),
        Login::User { name, password } => (Some(Wide::new(name)), Some(Wide::new(password.reveal()))),
    };
    let text = |text: &Option<Wide>| text.as_ref().map_or(PCWSTR::null(), Wide::read);
    unsafe { WNetAddConnection2W(&resource, text(&password), text(&user), CONNECT_TEMPORARY) }
}

fn refused(code: WIN32_ERROR) -> AppError {
    if code == ERROR_EXTENDED_ERROR {
        // 네트워크 프로그램이 알려 준 까닭을 그대로 전한다.
        let (mut number, mut text, mut provider) = (0, [0u16; 512], [0u16; 128]);
        let _ = unsafe { WNetGetLastErrorW(&mut number, &mut text, &mut provider) };
        let text = super::from_wide(&text);
        if !text.trim().is_empty() {
            return AppError::other(text.trim());
        }
    }
    let mut error = AppError::from(io::Error::from_raw_os_error(code.0 as i32));
    if code == ERROR_BAD_NET_NAME {
        // 컴퓨터는 답했지만 그런 이름으로 공유한 폴더가 없다.
        error.code = ErrorCode::NotFound;
    }
    error
}

/// 열려 있는 파일이 있으면 끊지 않고 `InUse`를 돌려준다.
pub fn disconnect(share: &Path) -> Result<()> {
    cancel(&remote_name(share))
}

fn cancel(name: &str) -> Result<()> {
    let name = Wide::new(name);
    let mut wait = Duration::from_millis(40);
    loop {
        match unsafe { WNetCancelConnection2W(name.read(), NET_CONNECT_FLAGS(0), false) } {
            ERROR_SUCCESS | ERROR_NOT_CONNECTED => return Ok(()),
            // 방금 닫은 파일을 Windows가 마저 정리하는 동안 기다린다.
            ERROR_OPEN_FILES | ERROR_DEVICE_IN_USE if wait < Duration::from_millis(400) => {
                thread::sleep(wait);
                wait *= 2;
            }
            ERROR_OPEN_FILES | ERROR_DEVICE_IN_USE => {
                return Err(AppError::new(ErrorCode::InUse, "쓰고 있는 파일이 있어 연결을 끊을 수 없습니다"));
            }
            code => return Err(refused(code)),
        }
    }
}

/// 남은 용량. 알려 주지 않는 서버도 있다.
pub fn space(path: &Path) -> Option<Space> {
    if paths::server(path).is_some() {
        return None;
    }
    let root = HSTRING::from(format!(r"{}\", paths::display(path).trim_end_matches('\\')));
    let (mut free, mut total) = (0, 0);
    unsafe { GetDiskFreeSpaceExW(&root, Some(&mut free), Some(&mut total), None) }.ok()?;
    (total > 0).then_some(Space { total, free })
}

// ── 비밀번호 ──────────────────────────────────────────────────

/// 자격 증명 관리자에 보이는 이름
fn target(key: &str) -> Wide {
    Wide::new(&format!("MyFileExplorer:{key}"))
}

pub fn save_password(key: &str, user: &str, password: &Secret) -> Result<()> {
    let (mut target, mut user) = (target(key), Wide::new(user));
    let mut secret = Wide::new(password.reveal());
    let credential = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.write(),
        // 끝의 0은 빼고 맡긴다.
        CredentialBlobSize: ((secret.0.len() - 1) * size_of::<u16>()) as u32,
        CredentialBlob: secret.0.as_mut_ptr().cast(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        UserName: user.write(),
        ..Default::default()
    };
    Ok(unsafe { CredWriteW(&credential, 0) }?)
}

pub fn saved_password(key: &str) -> Option<Secret> {
    let mut found: *mut CREDENTIALW = std::ptr::null_mut();
    unsafe {
        CredReadW(target(key).read(), CRED_TYPE_GENERIC, None, &mut found).ok()?;
        let size = (*found).CredentialBlobSize as usize / size_of::<u16>();
        let blob = (*found).CredentialBlob.cast::<u16>();
        let secret =
            if size == 0 { Some(String::new()) } else { String::from_utf16(slice::from_raw_parts(blob, size)).ok() };
        if size > 0 {
            wipe(slice::from_raw_parts_mut(blob, size));
        }
        CredFree(found.cast());
        secret.map(Secret::new)
    }
}

pub fn forget_password(key: &str) {
    if let Err(e) = unsafe { CredDeleteW(target(key).read(), CRED_TYPE_GENERIC, None) } {
        debug_assert_eq!(win32(e.code()), Some(ERROR_NOT_FOUND.0 as i32));
    }
}
