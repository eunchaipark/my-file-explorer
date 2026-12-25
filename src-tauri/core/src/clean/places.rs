//! 지워도 되는 것이 놓이는 자리. 프로그램이 다시 만들거나 다시 내려받을 수 있는 것만 적는다.
//!
//! 설정, 로그인 정보, 대화 기록이 든 폴더는 적지 않는다. 같은 폴더 안에 있어도 캐시 폴더의 이름만 하나씩 집는다.

use super::{measure, Piece, DAY};
use crate::{
    model::CleanKind,
    paths,
    platform::{self, DataPlaces},
    store::now_ms,
};
use std::{
    fs,
    path::{Path, PathBuf},
};

/// 크롬과 같은 엔진을 쓰는 프로그램이 프로필마다 두는 캐시. 로그인 정보는 `Network`에, 저장한 것은 `Local Storage`에 있다.
const CHROMIUM: [&str; 8] = [
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    // VS Code가 자기 화면과 확장 프로그램을 두는 곳
    "CachedData",
    "CachedExtensionVSIXs",
];
/// 프로필이 함께 쓰는 캐시
const SHARED: [&str; 5] =
    ["ShaderCache", "GrShaderCache", "GraphiteDawnCache", "component_crx_cache", "extensions_crx_cache"];
/// 켜져 있는 동안 놓지 않는 파일
const HELD: [&str; 5] =
    ["lockfile", "Cache/Cache_Data/index", "Cache/Cache_Data/data_0", "Cache/Cache_Data/data_1", "GPUCache/data_0"];

/// (부르는 이름, `Local` 안에서 사용자 정보를 두는 자리)
const BROWSERS: [(&str, &str); 8] = [
    ("Chrome", "Google/Chrome/User Data"),
    ("Edge", "Microsoft/Edge/User Data"),
    ("웨일", "Naver/Naver Whale/User Data"),
    ("Brave", "BraveSoftware/Brave-Browser/User Data"),
    ("Opera", "Opera Software/Opera Stable"),
    ("Opera GX", "Opera Software/Opera GX Stable"),
    ("Vivaldi", "Vivaldi/User Data"),
    ("Chromium", "Chromium/User Data"),
];
/// 폴더 이름이 평소에 부르는 이름과 다른 앱
const CALLED: [(&str, &str); 4] = [
    ("Code", "VS Code"),
    ("discord", "Discord"),
    ("Code - Insiders", "VS Code Insiders"),
    ("Teams", "Microsoft Teams"),
];
/// 이 앱이 쓰는 폴더
const OURS: &str = "kr.my-file-explorer";

#[derive(Clone, Copy)]
enum Base {
    Local,
    Roaming,
    Profile,
}
use Base::*;

/// (이름, 자리들, 쓰는 동안 놓지 않는 파일). 자리 끝의 `*`는 그 안에 든 폴더마다라는 뜻이다.
type Row = (&'static str, Base, &'static [&'static str], &'static [&'static str]);

const APPS: [Row; 3] = [
    (
        "그래픽 셰이더",
        Local,
        &[
            "D3DSCache",
            "NVIDIA/DXCache",
            "NVIDIA/GLCache",
            "AMD/DxCache",
            "AMD/DxcCache",
            "AMD/GLCache",
            "AMD/VkCache",
            "Intel/ShaderCache",
        ],
        &[],
    ),
    (
        "Adobe 미디어 캐시",
        Roaming,
        &["Adobe/Common/Media Cache", "Adobe/Common/Media Cache Files", "Adobe/Common/Peak Files"],
        &[],
    ),
    ("Spotify", Local, &["Spotify/Browser/Cache", "Spotify/Browser/Code Cache", "Spotify/Browser/GPUCache"], &[]),
];

const REPORTS: [Row; 2] = [
    ("멈춘 프로그램의 기록", Local, &["CrashDumps"], &[]),
    (
        "Windows 오류 보고",
        Local,
        &["Microsoft/Windows/WER/ReportArchive", "Microsoft/Windows/WER/ReportQueue", "Microsoft/Windows/WER/Temp"],
        &[],
    ),
];

/// Maven의 `.m2`는 넣지 않는다. 직접 만들어 넣은 것이 섞여 있어, 지우면 다시 내려받을 수 없다.
/// pnpm의 저장소도 넣지 않는다. 프로젝트들과 같은 파일을 나눠 쓰고 있어서 지워도 자리가 나지 않는다.
const TOOLS: [Row; 12] = [
    ("npm", Local, &["npm-cache/_cacache", "npm-cache/_npx", "npm-cache/_logs"], &[]),
    ("Yarn", Local, &["Yarn/Cache", "Yarn/Berry/cache"], &[]),
    ("pnpm", Local, &["pnpm-cache"], &[]),
    ("pip", Local, &["pip/Cache", "pip/cache"], &[]),
    ("uv", Local, &["uv/cache"], &[]),
    (
        "Gradle",
        Profile,
        &[".gradle/caches", ".gradle/daemon"],
        &[".gradle/caches/journal-1/journal-1.lock", ".gradle/caches/modules-2/modules-2.lock"],
    ),
    ("NuGet", Profile, &[".nuget/packages"], &[]),
    ("NuGet 내려받기", Local, &["NuGet/v3-cache", "NuGet/plugins-cache"], &[]),
    (
        "Cargo",
        Profile,
        &[".cargo/registry/cache", ".cargo/registry/src", ".cargo/git/checkouts", ".cargo/git/db"],
        &[".cargo/.package-cache"],
    ),
    ("Go", Local, &["go-build"], &[]),
    ("Electron", Local, &["electron/Cache", "electron-builder/Cache"], &[]),
    ("Android", Profile, &[".android/cache", ".android/build-cache"], &[]),
];

/// 무엇을 한 덩어리로 보고 지우는지
#[derive(Debug, Clone, Copy, PartialEq)]
enum Way {
    /// 적어 둔 것을 통째로
    Whole,
    /// 적어 둔 폴더는 남기고, 그 안에 든 것을 하나씩. 폴더가 없으면 곤란해하는 프로그램이 있다
    Inside,
}

/// 지워도 되는 것 하나
#[derive(Debug, PartialEq)]
pub struct Spot {
    pub name: String,
    /// 어디에 있는지 보여 줄 때 여는 자리
    pub home: PathBuf,
    paths: Vec<PathBuf>,
    /// 다른 프로그램이 이 가운데 하나라도 쓰고 있으면 지우지 않는다
    pub guards: Vec<PathBuf>,
    way: Way,
    /// 누가 쓰고 있는지 알 수 없어서, 하루가 지난 것만 지울지
    aged: bool,
}

impl Spot {
    /// 지금 지워도 되는 덩어리. 볼 때마다 다시 잰다.
    pub fn pieces(&self, quit: &dyn Fn() -> bool) -> Vec<Piece> {
        let inside = |dir: &PathBuf| fs::read_dir(dir).into_iter().flatten().flatten().map(|item| item.path());
        let paths: Vec<PathBuf> = match self.way {
            Way::Whole => self.paths.clone(),
            Way::Inside => self.paths.iter().flat_map(inside).collect(),
        };
        let old = now_ms() - DAY;
        let pieces = paths.into_iter().map(|path| Piece { measure: measure(&path, quit), path });
        pieces.filter(|piece| piece.measure.files > 0 && (!self.aged || piece.measure.newest < old)).collect()
    }

    pub fn is_used(&self) -> bool {
        let guards: Vec<&Path> = self.guards.iter().map(PathBuf::as_path).collect();
        !guards.is_empty() && !platform::programs_using(&guards).is_empty()
    }
}

/// `base`에서 `inside`까지 링크를 하나도 거치지 않는 폴더. 다른 곳으로 옮겨 놓고 이어 둔 것은 건드리지 않는다.
fn plain(base: &Path, inside: &str) -> Option<PathBuf> {
    let mut at = base.to_path_buf();
    for part in inside.split('/') {
        at.push(part);
        if !at.symlink_metadata().ok()?.is_dir() {
            return None;
        }
    }
    Some(at)
}

fn children(dir: &Path) -> Vec<(String, PathBuf)> {
    let items = fs::read_dir(dir).into_iter().flatten().flatten();
    let folders = items.filter(|item| item.file_type().is_ok_and(|kind| kind.is_dir()));
    let mut out: Vec<_> =
        folders.filter_map(|item| Some((item.file_name().to_str()?.to_string(), item.path()))).collect();
    out.sort();
    out
}

/// 있는 파일만. `inside`는 `/`로 나눠 적는다.
fn files(base: &Path, inside: &[&str]) -> Vec<PathBuf> {
    let path = |inside: &&str| inside.split('/').fold(base.to_path_buf(), |at, part| at.join(part));
    inside.iter().map(path).filter(|path| path.is_file()).collect()
}

fn is_chromium(dir: &Path) -> bool {
    ["Cache/Cache_Data", "Code Cache", "GPUCache"].iter().any(|inside| plain(dir, inside).is_some())
}

/// `home`에 사용자 정보를 두는 프로그램의 캐시. 사용자마다, 따로 떼어 놓은 창마다 폴더가 있다.
fn chromium(name: &str, home: PathBuf) -> Spot {
    let is_profile = |name: &str| name == "Default" || name.starts_with("Profile ");
    let people = children(&home).into_iter().filter(|(name, _)| is_profile(name));
    let inside = people.chain(children(&home.join("Partitions"))).map(|(_, path)| path);
    let profiles: Vec<PathBuf> = [home.clone()].into_iter().chain(inside).filter(|path| is_chromium(path)).collect();
    let caches = profiles.iter().flat_map(|dir| CHROMIUM.iter().filter_map(|name| plain(dir, name)));
    let paths = caches.chain(SHARED.iter().filter_map(|name| plain(&home, name))).collect();
    let guards = [home.clone()].iter().chain(&profiles).flat_map(|dir| files(dir, &HELD)).collect();
    Spot { name: name.to_string(), home, paths, guards, way: Way::Whole, aged: false }
}

/// 지워도 되는 것을 갈래의 차례대로 준다. 있는 것만 담고, 크기는 아직 재지 않는다.
pub fn spots(data: &DataPlaces) -> impl Iterator<Item = (CleanKind, Vec<Spot>)> + '_ {
    const KINDS: [CleanKind; 5] =
        [CleanKind::Temp, CleanKind::Browser, CleanKind::App, CleanKind::Report, CleanKind::Tool];
    KINDS.into_iter().map(|kind| {
        let mut spots = match kind {
            CleanKind::Temp => leftovers(data),
            CleanKind::Browser => browsers(data),
            CleanKind::App => apps(data),
            CleanKind::Report => listed(data, &REPORTS, Way::Inside),
            _ => listed(data, &TOOLS, Way::Whole),
        };
        spots.retain(|spot| !spot.paths.is_empty());
        (kind, spots)
    })
}

fn listed(data: &DataPlaces, rows: &[Row], way: Way) -> Vec<Spot> {
    let row = |&(name, base, inside, held): &Row| {
        let base = match base {
            Local => &data.local,
            Roaming => &data.roaming,
            Profile => &data.profile,
        };
        let mut paths: Vec<PathBuf> = inside.iter().filter_map(|inside| plain(base, inside)).collect();
        // Windows는 대소문자를 가리지 않아 같은 폴더를 두 번 찾기도 한다.
        paths.dedup_by(|a, b| paths::same(a, b));
        let home = paths.first().unwrap_or(base).clone();
        Spot { name: name.to_string(), home, paths, guards: files(base, held), way, aged: false }
    };
    rows.iter().map(row).collect()
}

/// 캐시만 `Local`에 두고 나머지는 `Roaming`에 두는 브라우저도 있다.
fn browser_homes(data: &DataPlaces) -> Vec<(&'static str, PathBuf)> {
    let both = |&(name, inside): &(&'static str, &str)| {
        [&data.local, &data.roaming]
            .into_iter()
            .filter_map(|base| Some((name, plain(base, inside)?)))
            .collect::<Vec<_>>()
    };
    BROWSERS.iter().flat_map(both).collect()
}

/// 이름이 같으면 한 프로그램의 것이다. 하나로 묶는다.
fn put(out: &mut Vec<Spot>, new: Spot) {
    match out.iter_mut().find(|spot| spot.name == new.name) {
        Some(spot) => {
            spot.paths.extend(new.paths);
            spot.guards.extend(new.guards);
        }
        None => out.push(new),
    }
}

fn browsers(data: &DataPlaces) -> Vec<Spot> {
    let mut out = Vec::new();
    browser_homes(data).into_iter().for_each(|(name, home)| put(&mut out, chromium(name, home)));

    const FIREFOX: &str = "Mozilla/Firefox/Profiles";
    let profiles = |base: &Path| plain(base, FIREFOX).map(|dir| children(&dir)).unwrap_or_default();
    let caches = |(_, dir): &(String, PathBuf)| ["cache2", "startupCache"].map(|name| plain(dir, name));
    out.push(Spot {
        name: "Firefox".to_string(),
        home: FIREFOX.split('/').fold(data.local.clone(), |at, part| at.join(part)),
        paths: profiles(&data.local).iter().flat_map(caches).flatten().collect(),
        guards: profiles(&data.roaming).iter().flat_map(|(_, dir)| files(dir, &["parent.lock"])).collect(),
        way: Way::Whole,
        aged: false,
    });
    out
}

fn apps(data: &DataPlaces) -> Vec<Spot> {
    let taken = browser_homes(data);
    let mut out: Vec<Spot> = Vec::new();
    // 이 앱과 브라우저의 것은 안쪽도 보지 않게, 이미 담은 것으로 친다.
    let mut add = |name: &str, dir: &Path| {
        if name == OURS || taken.iter().any(|(_, browser)| paths::is_inside(dir, browser)) {
            return true;
        }
        // Edge로 화면을 그리는 앱은 한 겹 안에 둔다.
        let home = plain(dir, "EBWebView").unwrap_or_else(|| dir.to_path_buf());
        let called = CALLED.iter().find(|(folder, _)| *folder == name).map_or(name, |(_, called)| called);
        let spot = chromium(called, home);
        let found = !spot.paths.is_empty();
        if found {
            put(&mut out, spot);
        }
        found
    };
    for base in [&data.roaming, &data.local] {
        for (name, dir) in children(base) {
            if !add(&name, &dir) {
                // `Microsoft\Teams`처럼 회사 이름 아래에 든 앱
                for (name, dir) in children(&dir) {
                    add(&name, &dir);
                }
            }
        }
    }
    let updaters = children(&data.local).into_iter().filter(|(name, _)| name.ends_with("-updater"));
    out.extend(listed(data, &APPS, Way::Inside));
    out.push(Spot {
        name: "업데이트하고 남은 설치 파일".to_string(),
        home: data.local.clone(),
        paths: updaters.filter_map(|(_, dir)| plain(&dir, "pending")).collect(),
        guards: Vec::new(),
        way: Way::Inside,
        aged: true,
    });
    out
}

/// 임시 폴더에 든 것은 하나씩, 앱마다 나뉜 것은 하나로 묶는다.
fn leftovers(data: &DataPlaces) -> Vec<Spot> {
    let spot = |name: &str, home: PathBuf, paths, way| Spot {
        name: name.to_string(),
        home,
        paths,
        guards: Vec::new(),
        way,
        aged: true,
    };
    let mut out = Vec::new();
    // 임시 폴더를 엉뚱한 곳으로 정해 둔 컴퓨터에서 남의 것을 지우지 않는다.
    let named = matches!(paths::file_name(&data.temp).to_lowercase().as_str(), "temp" | "tmp");
    if named && !paths::is_root(&data.temp) && !paths::is_inside(&data.profile, &data.temp) {
        let items = fs::read_dir(&data.temp).into_iter().flatten().flatten();
        for item in items.filter(|item| item.file_type().is_ok_and(|kind| !kind.is_symlink())) {
            let path = item.path();
            out.push(spot(&item.file_name().to_string_lossy(), path.clone(), vec![path], Way::Whole));
        }
    }
    let web = data.local.join("Microsoft").join("Windows").join("INetCache");
    let folders = ["IE", "Low"].iter().filter_map(|name| plain(&web, name)).collect();
    out.push(spot("Windows의 인터넷 임시 파일", web, folders, Way::Inside));
    let store = data.local.join("Packages");
    let folders = |(_, dir): (String, PathBuf)| ["TempState", "AC/Temp", "AC/INetCache"].map(|name| plain(&dir, name));
    let folders = children(&store).into_iter().flat_map(folders).flatten().collect();
    out.push(spot("스토어 앱의 임시 파일", store, folders, Way::Inside));
    out
}
