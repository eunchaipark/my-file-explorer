//! 원래 탐색기의 왼쪽 목록에서 디스크와 나란히 있던 곳. 휴대폰, 클라우드, 네트워크, Linux

use super::{com, from_wide, known_folder, registry, responds, shell::Pidl, take_text};
use crate::{
    error::Result,
    model::{Location, LocationKind},
    paths,
};
use std::{fs, io, path::PathBuf, slice};
use windows::{
    core::{GUID, HSTRING},
    Win32::{
        Foundation::{HWND, S_OK},
        NetworkManagement::NetManagement::{NetApiBufferFree, MAX_PREFERRED_LENGTH},
        Storage::FileSystem::{NetShareEnum, SHARE_INFO_1, STYPE_DISKTREE, STYPE_MASK},
        System::Registry::{HKEY, HKEY_CURRENT_USER},
        UI::Shell::{
            BHID_SFObject, FOLDERID_NetworkFolder, FOLDERID_Profile, IShellFolder, IShellItem,
            SHCreateItemWithParent, SHGetKnownFolderItem, KF_FLAG_DEFAULT, SHCONTF_FOLDERS,
            SIGDN_DESKTOPABSOLUTEPARSING,
        },
    },
};

const LINUX: &str = "wsl.localhost";

/// 휴대폰과 클라우드, 네트워크, Linux 차례다.
pub fn locations() -> Vec<Location> {
    let mut found = synced_folders(HKEY_CURRENT_USER);
    if !found.iter().any(|location| location.kind == LocationKind::Phone) {
        found.splice(0..0, phone_folders());
    }
    found.push(Location { kind: LocationKind::Network, name: "네트워크".into(), path: r"\\".into() });
    if !distros(HKEY_CURRENT_USER).is_empty() {
        found.push(Location { kind: LocationKind::Linux, name: "Linux".into(), path: format!(r"\\{LINUX}") });
    }
    found
}

/// 내 컴퓨터의 폴더로 이어진 휴대폰과 클라우드.
/// OneDrive 같은 앱과 Windows의 ‘모바일 장치’는 Microsoft가 정한 자리에 이름과 폴더를 적어 둔다.
pub(super) fn synced_folders(user: HKEY) -> Vec<Location> {
    const SHOWN: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\Desktop\NameSpace";
    const CLASSES: &str = r"Software\Classes\CLSID";
    let Some(shown) = registry::open(user, SHOWN) else { return Vec::new() };
    let mut found: Vec<(u32, Location)> = registry::names(*shown)
        .filter_map(|id| {
            let class = registry::open(user, &format!(r"{CLASSES}\{id}"))?;
            // 탐색기의 왼쪽 목록에서 뺀 것은 여기에도 나오지 않는다.
            if registry::number(*class, "System.IsPinnedToNameSpaceTree") != Some(1) {
                return None;
            }
            let path = folder_of(*class).filter(|path| responds(path) && path.is_dir())?;
            let name = registry::text(*class, "").unwrap_or_else(|| paths::file_name(&path));
            let is_phone = path.components().any(|part| part.as_os_str().eq_ignore_ascii_case(PHONES));
            let kind = if is_phone { LocationKind::Phone } else { LocationKind::Cloud };
            let order = registry::number(*class, "SortOrderIndex").unwrap_or(u32::MAX);
            Some((order, Location { kind, name, path: paths::display(&path) }))
        })
        .collect();
    found.sort_by(|(a, x), (b, y)| (a, &x.name).cmp(&(b, &y.name)));
    found.dedup_by(|(_, a), (_, b)| paths::same(a.path.as_ref(), b.path.as_ref()));
    found.into_iter().map(|(_, location)| location).collect()
}

fn folder_of(class: HKEY) -> Option<PathBuf> {
    let bag = registry::open(class, r"Instance\InitPropertyBag")?;
    if let Some(path) = registry::text(*bag, "TargetFolderPath") {
        return Some(super::expand(&path));
    }
    let id = registry::text(*bag, "TargetKnownFolder")?;
    known_folder(&GUID::try_from(id.trim_matches(['{', '}'])).ok()?)
}

/// Windows가 휴대폰을 이어 두는 폴더. `C:\Users\나\CrossDevice\휴대폰 이름`
const PHONES: &str = "CrossDevice";

fn phone_folders() -> Vec<Location> {
    let Some(dir) = known_folder(&FOLDERID_Profile).map(|home| home.join(PHONES)) else { return Vec::new() };
    let folders = fs::read_dir(dir).into_iter().flatten().flatten().map(|item| item.path()).filter(|path| path.is_dir());
    folders
        .map(|path| Location {
            kind: LocationKind::Phone,
            name: paths::file_name(&path),
            path: paths::display(&path),
        })
        .collect()
}

/// 네트워크의 한 자리에 있는 것의 이름을 찾는 대로 알려 준다. `found`가 거짓을 돌려주면 그만둔다.
/// `server`가 비어 있으면 컴퓨터를, 아니면 그 컴퓨터가 공유하는 폴더를 찾는다.
pub fn network(server: &str, found: &mut dyn FnMut(String) -> bool) -> Result<()> {
    if server.is_empty() {
        return computers(found);
    }
    let is_linux = [LINUX, "wsl$"].iter().any(|name| server.eq_ignore_ascii_case(name));
    let names = if is_linux { distros(HKEY_CURRENT_USER) } else { shares(server)? };
    names.into_iter().all(found);
    Ok(())
}

/// 탐색기의 ‘네트워크’에 나오는 컴퓨터. 모두 찾는 데 몇 초가 걸린다.
fn computers(found: &mut dyn FnMut(String) -> bool) -> Result<()> {
    com(|| {
        let network: IShellItem = unsafe { SHGetKnownFolderItem(&FOLDERID_NetworkFolder, KF_FLAG_DEFAULT, None) }?;
        let network: IShellFolder = unsafe { network.BindToHandler(None, &BHID_SFObject) }?;
        let mut items = None;
        unsafe { network.EnumObjects(HWND::default(), SHCONTF_FOLDERS.0 as u32, &mut items) }.ok()?;
        let Some(items) = items else { return Ok(()) };
        loop {
            let mut next = [std::ptr::null_mut()];
            if unsafe { items.Next(&mut next, None) } != S_OK {
                return Ok(());
            }
            let item = Pidl(next[0]);
            let address = unsafe {
                SHCreateItemWithParent(None, &network, item.0)
                    .and_then(|item: IShellItem| item.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING))
            };
            // 프린터나 TV처럼 파일을 보여 주지 않는 장치의 주소는 `\\이름` 모양이 아니다.
            let address = PathBuf::from(address.map(take_text).unwrap_or_default());
            let name = paths::server(&address).unwrap_or_default();
            if !name.is_empty() && !found(name.to_string()) {
                return Ok(());
            }
        }
    })
}

fn shares(server: &str) -> Result<Vec<String>> {
    let server = HSTRING::from(format!(r"\\{server}"));
    let (mut buffer, mut count, mut total) = (std::ptr::null_mut::<u8>(), 0, 0);
    let code =
        unsafe { NetShareEnum(&server, 1, &mut buffer, MAX_PREFERRED_LENGTH, &mut count, &mut total, None) } as i32;
    if code != 0 {
        return Err(io::Error::from_raw_os_error(code).into());
    }
    if buffer.is_null() {
        return Ok(Vec::new());
    }
    let list = unsafe { slice::from_raw_parts(buffer.cast::<SHARE_INFO_1>(), count as usize) };
    let names = list
        .iter()
        .filter(|share| share.shi1_type.0 & STYPE_MASK.0 == STYPE_DISKTREE.0)
        .map(|share| from_wide(unsafe { share.shi1_netname.as_wide() }))
        // `C$`처럼 관리용으로 숨겨 둔 것이다.
        .filter(|name| !name.ends_with('$'))
        .collect();
    unsafe { NetApiBufferFree(Some(buffer.cast())) };
    Ok(names)
}

/// WSL에 설치한 Linux. 이름만 읽으므로 Linux를 켜지 않는다.
pub(super) fn distros(user: HKEY) -> Vec<String> {
    const INSTALLED: u32 = 1;
    let Some(list) = registry::open(user, r"Software\Microsoft\Windows\CurrentVersion\Lxss") else { return Vec::new() };
    let mut names: Vec<String> = registry::names(*list)
        .filter_map(|id| registry::open(*list, &id))
        .filter(|distro| registry::number(**distro, "State").is_none_or(|state| state == INSTALLED))
        .filter_map(|distro| registry::text(*distro, "DistributionName"))
        .collect();
    names.sort();
    names
}
