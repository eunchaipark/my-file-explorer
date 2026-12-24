//! 디스크와 네트워크 드라이브.

use super::from_wide;
use crate::{
    model::{Disk, DiskKind},
    ops::Volume,
    paths,
};
use std::{
    fs::OpenOptions,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Component, Path, PathBuf, Prefix},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use windows::{
    core::{HSTRING, PWSTR},
    Win32::{
        Foundation::{ERROR_SUCCESS, HANDLE},
        NetworkManagement::WNet::WNetGetConnectionW,
        Storage::FileSystem::{
            GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW, GetVolumePathNameW,
        },
        System::{
            Ioctl::{IOCTL_STORAGE_GET_HOTPLUG_INFO, STORAGE_HOTPLUG_INFO},
            WindowsProgramming::{
                DRIVE_CDROM, DRIVE_FIXED, DRIVE_NO_ROOT_DIR, DRIVE_REMOTE, DRIVE_REMOVABLE, DRIVE_UNKNOWN,
            },
            IO::DeviceIoControl,
        },
    },
};

/// 꺼져 있는 네트워크 드라이브 하나가 전체를 붙잡지 않게 하는 시간
const PATIENCE: Duration = Duration::from_millis(1500);

fn letters() -> Vec<char> {
    let drives = unsafe { GetLogicalDrives() };
    (0..26u8).filter(|n| drives & (1 << n) != 0).map(|n| (b'A' + n) as char).collect()
}

pub fn disks() -> Vec<Disk> {
    let (tx, rx) = mpsc::channel();
    let mut out: Vec<Disk> = letters().into_iter().filter_map(placeholder).collect();
    for (index, disk) in out.iter().enumerate() {
        let (tx, disk) = (tx.clone(), disk.clone());
        thread::spawn(move || tx.send((index, read(disk))));
    }
    drop(tx);
    // 제때 답하지 않은 디스크는 끊긴 것으로 보여 준다.
    let until = Instant::now() + PATIENCE;
    while let Ok((index, disk)) = rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
        out[index] = disk;
    }
    out
}

/// 디스크를 읽기 전에 알 수 있는 것
fn placeholder(letter: char) -> Option<Disk> {
    let path = format!("{letter}:\\");
    let kind = match unsafe { GetDriveTypeW(&HSTRING::from(&path)) } {
        DRIVE_UNKNOWN | DRIVE_NO_ROOT_DIR => return None,
        DRIVE_REMOVABLE => DiskKind::Removable,
        DRIVE_REMOTE => DiskKind::Network,
        DRIVE_CDROM => DiskKind::Optical,
        _ => DiskKind::Fixed,
    };
    let label = match kind {
        DiskKind::Fixed => "로컬 디스크".to_string(),
        DiskKind::Removable => "USB 드라이브".to_string(),
        DiskKind::Optical => "CD 드라이브".to_string(),
        DiskKind::Network => share_name(letter).unwrap_or_else(|| "네트워크 드라이브".to_string()),
    };
    Some(Disk { path, name: format!("{label} ({letter}:)"), kind, total: 0, free: 0, ready: false })
}

/// `\\nas\자료` → `자료 (\\nas)`
fn share_name(letter: char) -> Option<String> {
    let mut buffer = [0u16; 1024];
    let mut size = buffer.len() as u32;
    let drive = HSTRING::from(format!("{letter}:"));
    let result = unsafe { WNetGetConnectionW(&drive, Some(PWSTR(buffer.as_mut_ptr())), &mut size) };
    if result != ERROR_SUCCESS {
        return None;
    }
    let remote = from_wide(&buffer);
    let (server, share) = remote.rsplit_once('\\')?;
    Some(format!("{share} ({server})"))
}

fn read(mut disk: Disk) -> Disk {
    let root = HSTRING::from(&disk.path);
    let mut label = [0u16; 261];
    let (mut free, mut total) = (0, 0);
    unsafe {
        disk.ready = GetVolumeInformationW(&root, Some(&mut label), None, None, None, None).is_ok();
        if disk.ready && GetDiskFreeSpaceExW(&root, Some(&mut free), Some(&mut total), None).is_ok() {
            (disk.free, disk.total) = (free, total);
        }
    }
    let label = from_wide(&label);
    if disk.kind != DiskKind::Network && !label.is_empty() {
        disk.name = format!("{label} ({})", disk.path.trim_end_matches('\\'));
    }
    disk
}

/// 디스크가 연결되거나 빠졌는지 가볍게 보는 값
pub fn disk_signature() -> u64 {
    letters().into_iter().fold(0, |sum: u64, letter| {
        let root = HSTRING::from(format!("{letter}:\\"));
        // 카드 리더처럼 자리는 그대로이고 안의 카드만 바뀌는 것도 알아챈다.
        let serial = match unsafe { GetDriveTypeW(&root) } {
            DRIVE_REMOVABLE | DRIVE_CDROM => serial_of(&root).unwrap_or(1),
            _ => 0,
        };
        sum.wrapping_mul(31).wrapping_add(u64::from(letter as u32) << 32 | u64::from(serial))
    })
}

fn serial_of(root: &HSTRING) -> Option<u32> {
    let mut serial = 0;
    unsafe { GetVolumeInformationW(root, None, Some(&mut serial), None, None, None) }.ok()?;
    Some(serial)
}

/// 경로가 들어 있는 디스크. 정션을 거치면 실제로 저장되는 디스크를 찾는다.
pub fn volume_of(path: &Path) -> Volume {
    let there = path.ancestors().find(|p| p.exists()).unwrap_or(path);
    let real = there.canonicalize().unwrap_or_else(|_| there.to_path_buf());
    let mut buffer = [0u16; 1024];
    let root = match unsafe { GetVolumePathNameW(&HSTRING::from(real.as_os_str()), &mut buffer) } {
        Ok(()) => from_wide(&buffer),
        Err(_) => real.ancestors().last().unwrap_or(&real).to_string_lossy().into_owned(),
    };
    let id = volume_id(&root);
    Volume { root: PathBuf::from(root), id }
}

fn volume_id(root: &str) -> String {
    format!("{}|{:x}", root.to_lowercase(), serial_of(&HSTRING::from(root)).unwrap_or(0))
}

pub fn volume_alive(volume: &Volume) -> bool {
    volume.root.is_dir() && volume_id(&volume.root.to_string_lossy()) == volume.id
}

/// `C:`처럼 경로가 시작하는 드라이브와 그 종류. 공유 폴더의 주소에는 없다.
fn drive_of(path: &Path) -> Option<(String, u32)> {
    let Some(Component::Prefix(prefix)) = path.components().next() else { return None };
    let (Prefix::Disk(letter) | Prefix::VerbatimDisk(letter)) = prefix.kind() else { return None };
    let drive = format!("{}:", letter as char);
    let kind = unsafe { GetDriveTypeW(&HSTRING::from(format!("{drive}\\"))) };
    Some((drive, kind))
}

/// 그 드라이브가 지금 있는지. USB를 빼면 Windows는 ‘경로를 찾을 수 없음’이라고만 알린다.
pub fn is_connected(path: &Path) -> bool {
    !matches!(drive_of(path), Some((_, DRIVE_NO_ROOT_DIR)))
}

/// 다른 컴퓨터에 있는지. 공유 폴더의 주소이거나 네트워크 드라이브다.
pub fn is_far(path: &Path) -> bool {
    paths::server(path).is_some() || matches!(drive_of(path), Some((_, DRIVE_REMOTE)))
}

/// ‘안전하게 제거’로 꺼낼 수 있는 디스크에 있는지. Windows가 깔린 디스크는 꺼낼 일이 없다.
pub fn is_ejectable(path: &Path) -> bool {
    let Some((drive, kind)) = drive_of(path) else { return false };
    match kind {
        // 빼 둔 디스크도 다시 꽂을 수 있다.
        DRIVE_REMOVABLE | DRIVE_CDROM | DRIVE_NO_ROOT_DIR => return true,
        DRIVE_FIXED if std::env::var("SystemDrive").is_ok_and(|system| system.eq_ignore_ascii_case(&drive)) => {
            return false
        }
        DRIVE_FIXED => {}
        _ => return false,
    }
    // 외장 하드와 SSD도 Windows는 고정 디스크라고 알려 준다. 그래서 디스크에 직접 물어본다.
    let Ok(volume) = OpenOptions::new().access_mode(0).open(format!(r"\\.\{drive}")) else { return false };
    let (mut info, mut size) = (STORAGE_HOTPLUG_INFO::default(), 0);
    let asked = unsafe {
        DeviceIoControl(
            HANDLE(volume.as_raw_handle()),
            IOCTL_STORAGE_GET_HOTPLUG_INFO,
            None,
            0,
            Some((&raw mut info).cast()),
            size_of::<STORAGE_HOTPLUG_INFO>() as u32,
            Some(&mut size),
            None,
        )
    };
    asked.is_ok() && (info.MediaRemovable || info.MediaHotplug || info.DeviceHotplug)
}

/// 네트워크 폴더가 잠깐 안에 답하는지. 내 컴퓨터의 디스크는 묻지 않는다.
pub fn responds(path: &Path) -> bool {
    let Some(Component::Prefix(prefix)) = path.components().next() else { return true };
    let remote = match prefix.kind() {
        Prefix::UNC(..) | Prefix::VerbatimUNC(..) => true,
        Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => {
            let root = HSTRING::from(format!("{}:\\", letter as char));
            matches!(unsafe { GetDriveTypeW(&root) }, DRIVE_REMOTE | DRIVE_NO_ROOT_DIR)
        }
        _ => false,
    };
    if !remote {
        return true;
    }
    let root = PathBuf::from(format!("{}\\", paths::display(Path::new(prefix.as_os_str()))));
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || tx.send(root.is_dir()));
    rx.recv_timeout(Duration::from_millis(800)).unwrap_or(false)
}
