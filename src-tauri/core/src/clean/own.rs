//! 살펴볼 내 파일. 다운로드나 문서처럼 늘 쓰는 폴더부터 보고, 그다음에 디스크의 나머지를 본다.
//!
//! 프로그램과 Windows의 폴더는 들여다보지 않고, 사람이 만들거나 받는 종류의 파일만 본다. 처음부터 골라 두는 것은 없다.

use super::{found, measure, Measure, Search, What, DAY};
use crate::{
    listing::millis,
    model::{CleanItem, CleanKind, KeptFolder, KnownFolder},
    paths,
    platform::{self, OffLimits},
    preview::archive,
    project,
    store::now_ms,
    tidy::{is_hidden, kept},
};
use std::{
    cmp::Reverse,
    collections::{BTreeSet, HashMap, HashSet},
    fs::{self, File, Metadata},
    hash::{DefaultHasher, Hasher},
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{atomic::Ordering, Arc},
};

const MB: u64 = 1 << 20;
/// 크고 오래 안 쓴 것으로 칠 크기와 날
const LARGE: u64 = 100 * MB;
const UNUSED: i64 = 180 * DAY;
/// 받은 지 이만큼 지난 설치 파일은 이미 설치했을 것이다
const INSTALLED: i64 = 30 * DAY;
/// 이만큼 손대지 않은 프로젝트만 본다
const ASLEEP: i64 = 90 * DAY;
/// 이보다 작은 폴더는 프로젝트에서 골라내지 않는다
const HEAVY: u64 = 10 * MB;

/// 프로그램이 저마다 쓰는 폴더. 안에 든 영상이나 압축 파일도 그 프로그램의 것이다.
const CLOSED: [&str; 20] = [
    "windows",
    "windows.old",
    "program files",
    "program files (x86)",
    "programdata",
    "perflogs",
    "msocache",
    "appdata",
    "steamapps",
    "epic games",
    "riot games",
    "xboxgames",
    "windowsapps",
    "battle.net",
    "ea games",
    "gog games",
    "ubisoft",
    "nexon",
    "kakaogames",
    "wechat files",
];
/// 메신저가 받은 것을 담는 폴더. 대화 기록은 여기에 두지 않는다.
const MESSENGERS: [&str; 5] =
    ["카카오톡 받은 파일", "kakaotalk downloads", "telegram desktop", "네이트온 받은 파일", "nateon downloads"];

const SETUPS: [&str; 9] = ["exe", "msi", "msix", "msixbundle", "appx", "appxbundle", "apk", "dmg", "pkg"];
/// 사람이 만들거나 받는 파일. 여기에 없는 것은 어느 프로그램의 것인지 알 수 없어서 말하지 않는다.
const MADE: [&str; 74] = [
    "jpg", "jpeg", "jfif", "png", "gif", "bmp", "webp", "heic", "heif", "avif", "tif", "tiff", "dng", "cr2", "cr3",
    "nef", "arw", "orf", "rw2", "raf", "psd", "psb", "ai", "eps", "mp4", "m4v", "mov", "avi", "mkv", "wmv", "flv",
    "webm", "mpg", "mpeg", "mts", "m2ts", "3gp", "vob", "mp3", "wav", "flac", "m4a", "aac", "ogg", "wma", "aiff",
    "pdf", "hwp", "hwpx", "doc", "docx", "docm", "ppt", "pptx", "pptm", "xls", "xlsx", "xlsm", "xlsb", "csv", "txt",
    "epub", "zip", "7z", "rar", "alz", "egg", "tar", "gz", "tgz", "bz2", "xz", "iso", "img",
];

/// 찾은 내 파일 하나. 지우기 전에 그대로인지 다시 본다.
#[derive(Debug)]
pub struct Mine {
    pub kind: CleanKind,
    pub path: PathBuf,
    /// 똑같은 파일 가운데 남겨 둘 것
    pub keep: Option<PathBuf>,
    /// 찾았을 때의 크기와 바뀐 때. 폴더면 없다
    seen: Option<(u64, i64)>,
    pub bytes: u64,
}

impl Mine {
    /// 찾았을 때의 그것이 그 자리에 그대로 있는지
    pub fn is_there(&self) -> bool {
        let Ok(meta) = self.path.symlink_metadata() else { return false };
        match self.seen {
            Some(seen) => meta.is_file() && seen == stamp(&meta),
            None => meta.is_dir(),
        }
    }
}

fn stamp(meta: &Metadata) -> (u64, i64) {
    (meta.len(), millis(meta.modified()))
}

/// 어떤 폴더 안인지. 안쪽 폴더로 그대로 이어진다.
#[derive(Clone, Copy, Default)]
struct Zone {
    /// 다운로드와 바탕화면. 받은 것이 모인다
    arrivals: bool,
    messenger: bool,
    backup: bool,
}

struct Seen {
    path: PathBuf,
    size: u64,
    modified: i64,
    arrivals: bool,
    /// 다른 갈래에 이미 담은 번호
    find: Option<u32>,
    /// 그 갈래에서 이미 버려도 되는 것으로 알렸는지
    told: bool,
}

pub(super) struct Walk<'a> {
    search: &'a Search,
    /// 먼저 보는 폴더
    folders: Vec<(PathBuf, Zone)>,
    /// 들어가지 않는 폴더. 먼저 보는 폴더도 여기에 넣어 두 번 보지 않는다
    closed: HashSet<String>,
    /// 여러 가지가 모이는 자리
    gathers: HashSet<String>,
    /// 다른 사람의 것도 놓이는 자리
    people: Option<String>,
    now: i64,
    /// 크기가 같은 것끼리 견줘 볼 파일
    seen: Vec<Seen>,
}

impl<'a> Walk<'a> {
    pub fn new(search: &'a Search, folders: Vec<KnownFolder>, profile: Option<PathBuf>, off: OffLimits) -> Self {
        // 다운로드와 바탕화면은 받은 것이 모이는 곳이다.
        let zone = |name: &str| Zone { arrivals: ["다운로드", "바탕화면"].contains(&name), ..Zone::default() };
        let folders: Vec<_> = folders
            .into_iter()
            .map(|folder| (PathBuf::from(folder.path), zone(&folder.name)))
            .filter(|(dir, _)| paths::is_inside(dir, &search.root))
            .collect();
        let first = || folders.iter().map(|(dir, _)| paths::key(dir));
        let keys = |list: Vec<PathBuf>| list.into_iter().map(|dir| paths::key(&dir)).collect::<Vec<_>>();
        let people = profile.as_deref().and_then(Path::parent).filter(|dir| !paths::is_root(dir)).map(paths::key);
        Self {
            search,
            closed: first().chain(keys(off.closed)).collect(),
            gathers: first().chain(keys(off.bare)).chain(profile.as_deref().map(paths::key)).collect(),
            people,
            folders,
            now: now_ms(),
            seen: Vec::new(),
        }
    }

    pub fn run(mut self) {
        // 뒤에서부터 꺼낸다. 늘 쓰는 폴더가 먼저 나오게 거꾸로 넣는다.
        let mut waiting = vec![(self.search.root.clone(), Zone::default())];
        waiting.extend(self.folders.iter().rev().cloned());
        while let Some((dir, zone)) = waiting.pop() {
            if self.search.is_over() {
                return;
            }
            waiting.extend(self.visit(&dir, zone).into_iter().rev());
        }
        use CleanKind::*;
        self.search.finish(&[Installer, Archive, Large, Received, Project]);
        self.copies();
    }

    fn is_closed(&self, name: &str, path: &Path, parent: &str) -> bool {
        let key = paths::key(path);
        let of_others = || self.people.as_deref() == Some(parent) && !self.gathers.contains(&key);
        CLOSED.contains(&name) || self.closed.contains(&key) || of_others()
    }

    /// 폴더 하나에 바로 든 것을 보고, 들어가 볼 폴더를 돌려준다.
    fn visit(&mut self, dir: &Path, zone: Zone) -> Vec<(PathBuf, Zone)> {
        let items: Vec<(String, Metadata)> = fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|item| Some((item.file_name().into_string().ok()?, item.metadata().ok()?)))
            .collect();
        let names: BTreeSet<String> = items.iter().map(|(name, _)| name.to_lowercase()).collect();
        let key = paths::key(dir);
        // 다운로드나 사용자 폴더에는 남의 설정 파일이 하나쯤 섞여 있기도 하다. 그런 곳을 프로젝트로 보지 않는다.
        if !paths::same(dir, &self.search.root) && !self.gathers.contains(&key) {
            match kept(dir, names.clone()) {
                Some(KeptFolder::Project) if project::is_project(dir, names) => {
                    self.project(dir);
                    return Vec::new();
                }
                Some(_) => return Vec::new(),
                None => {}
            }
        }
        let runs = items.iter().any(|(name, _)| name.to_lowercase().ends_with(".dll"));
        let mut inside = Vec::new();
        for (name, meta) in items {
            // 인터넷에만 있는 것은 자리를 차지하지 않고, 열면 내려받는다.
            if meta.is_symlink() || is_hidden(&name, &meta) || platform::is_online(&meta) {
                continue;
            }
            let path = dir.join(&name);
            let name = name.to_lowercase();
            if meta.is_dir() {
                if !self.is_closed(&name, &path, &key) {
                    let messenger = zone.messenger || MESSENGERS.contains(&name.as_str());
                    // 일부러 하나 더 둔 것은 똑같은 파일로 치지 않는다.
                    let backup = zone.backup || name.contains("백업") || name.contains("backup");
                    inside.push((path, Zone { messenger, backup, ..zone }));
                }
            } else {
                self.search.seen.fetch_add(1, Ordering::Relaxed);
                self.file(path, &name, &meta, zone, runs);
            }
        }
        inside.sort_by(|(a, _), (b, _)| a.cmp(b));
        inside
    }

    /// `runs`는 같은 폴더에 프로그램의 부품이 있는지다. 그 옆의 실행 파일은 풀어 놓고 쓰는 프로그램이다.
    fn file(&mut self, path: PathBuf, name: &str, meta: &Metadata, zone: Zone, runs: bool) {
        let ext = name.rsplit_once('.').map_or("", |(_, ext)| ext);
        let is_setup = SETUPS.contains(&ext) && zone.arrivals && !runs;
        if !is_setup && !MADE.contains(&ext) {
            return;
        }
        let (size, modified) = stamp(meta);
        let idle = self.now - platform::last_used(meta);
        let kind = if is_setup {
            (idle >= INSTALLED).then_some(CleanKind::Installer)
        } else if ext == "zip" && size >= MB && is_unpacked(&path) {
            Some(CleanKind::Archive)
        } else if zone.messenger && idle >= UNUSED {
            Some(CleanKind::Received)
        } else {
            (size >= LARGE && idle >= UNUSED).then_some(CleanKind::Large)
        };
        let find = kind.and_then(|kind| self.tell(kind, &path, (size, modified), None));
        if size >= MB && !zone.backup {
            let told = matches!(kind, Some(CleanKind::Installer | CleanKind::Archive));
            self.seen.push(Seen { path, size, modified, arrivals: zone.arrivals || zone.messenger, find, told });
        }
    }

    fn tell(&self, kind: CleanKind, path: &Path, seen: (u64, i64), keep: Option<&Path>) -> Option<u32> {
        let measure = Measure { bytes: seen.0, files: 1, newest: seen.1 };
        let item = CleanItem {
            path: Some(paths::display(path)),
            keep: keep.map(paths::display),
            ..found(kind, paths::file_name(path), measure)
        };
        let mine =
            Mine { kind, path: path.into(), keep: keep.map(Path::to_path_buf), seen: Some(seen), bytes: measure.bytes };
        self.search.add(item, What::Mine(Arc::new(mine)))
    }

    /// 오래 손대지 않은 프로젝트에서, 다시 내려받거나 만들 수 있는 폴더를 찾는다.
    fn project(&self, root: &Path) {
        let mut heavy = Vec::new();
        let mut waiting = vec![root.to_path_buf()];
        while let Some(dir) = waiting.pop() {
            if self.search.is_over() {
                return;
            }
            let (mut names, mut inside, mut newest) = (BTreeSet::new(), Vec::new(), 0);
            for item in fs::read_dir(&dir).into_iter().flatten().flatten() {
                let Ok(meta) = item.metadata() else { continue };
                let name = item.file_name().to_string_lossy().to_lowercase();
                if meta.is_file() {
                    self.search.seen.fetch_add(1, Ordering::Relaxed);
                    newest = newest.max(platform::arrived(&meta));
                } else if name == ".git" {
                    // 커밋하거나 내려받으면 바로 안의 파일이 바뀐다.
                    newest = newest.max(newest_in(&item.path()));
                } else if meta.is_dir() {
                    inside.push(item.path());
                }
                names.insert(name);
            }
            if self.now - newest < ASLEEP {
                return;
            }
            let rebuilt = project::rebuilt(&dir, names, inside.clone());
            waiting.extend(inside.into_iter().filter(|path| !rebuilt.contains(path)));
            heavy.extend(rebuilt);
        }
        for path in heavy {
            let measure = measure(&path, &|| self.search.is_over());
            if measure.bytes >= HEAVY && !self.search.is_over() {
                let item = CleanItem {
                    path: Some(paths::display(&path)),
                    is_dir: true,
                    ..found(CleanKind::Project, paths::file_name(&path), measure)
                };
                let mine = Mine { kind: CleanKind::Project, path, keep: None, seen: None, bytes: measure.bytes };
                self.search.add(item, What::Mine(Arc::new(mine)));
            }
        }
    }

    /// 똑같은 파일을 큰 것부터 찾아, 하나를 남기고 나머지를 알린다.
    fn copies(mut self) {
        self.seen.sort_by_key(|one| Reverse(one.size));
        for alike in self.seen.chunk_by(|a, b| a.size == b.size) {
            for mut same in identical(alike, &|| self.search.is_over()) {
                same.sort_by_cached_key(|one| {
                    let name = paths::file_name(&one.path).to_lowercase();
                    (one.told, one.arrivals, is_copy_name(&name), one.modified, one.path.clone())
                });
                let keep = &same[0].path;
                for one in same[1..].iter().filter(|one| !one.told) {
                    if let Some(id) = one.find {
                        self.search.state.lock().change(id, |find| find.gone = true);
                    }
                    self.tell(CleanKind::Copy, &one.path, (one.size, one.modified), Some(keep));
                }
            }
        }
    }
}

/// 이름을 바꾸지 않고 하나 더 만들었을 때 붙는 표시가 있는지
fn is_copy_name(name: &str) -> bool {
    let stem = paths::split_name(name, false).0.trim_end();
    let numbered = stem.strip_suffix(')').and_then(|rest| rest.rsplit_once('('));
    numbered.is_some_and(|(_, number)| !number.is_empty() && number.chars().all(|digit| digit.is_ascii_digit()))
        || stem.ends_with("복사본")
        || stem.ends_with("copy")
}

/// 크기가 같은 파일들 가운데 내용까지 같은 것끼리. 처음과 가운데와 끝만 견준다. 지우기 전에 핵심이 끝까지 견준다.
fn identical<'a>(alike: &'a [Seen], quit: &dyn Fn() -> bool) -> Vec<Vec<&'a Seen>> {
    let mut groups: Vec<Vec<&Seen>> = vec![alike.iter().collect()];
    for ends in [false, true] {
        let mut next = Vec::new();
        for group in groups.into_iter().filter(|group| group.len() > 1) {
            let mut found: HashMap<u64, Vec<&Seen>> = HashMap::new();
            for one in group {
                if quit() {
                    return Vec::new();
                }
                if let Some(print) = print(one, ends) {
                    found.entry(print).or_default().push(one);
                }
            }
            next.extend(found.into_values());
        }
        groups = next;
    }
    groups.retain(|group| group.len() > 1);
    groups
}

fn print(one: &Seen, ends: bool) -> Option<u64> {
    const PART: u64 = 64 << 10;
    let mut file = File::open(&one.path).ok()?;
    let mut hasher = DefaultHasher::new();
    let mut buffer = vec![0; PART as usize];
    let spots: &[u64] = if ends { &[one.size / 2, one.size.saturating_sub(PART)] } else { &[0] };
    for &at in spots {
        file.seek(SeekFrom::Start(at)).ok()?;
        let length = (one.size - at).min(PART) as usize;
        file.read_exact(&mut buffer[..length]).ok()?;
        hasher.write(&buffer[..length]);
    }
    Some(hasher.finish())
}

/// 안에 든 것이 모두 바로 옆에 같은 크기로 풀려 있는지
pub fn is_unpacked(path: &Path) -> bool {
    let (Some(dir), Some(stem)) = (path.parent(), path.file_stem()) else { return false };
    let Ok(archive) = archive::list(path) else { return false };
    let files: Vec<_> = archive.entries.iter().filter(|entry| !entry.is_dir).collect();
    // 너무 많으면 앞쪽의 목록만 온다. 그러면 다 풀렸는지 알 수 없다.
    if files.is_empty() || files.len() != archive.files as usize {
        return false;
    }
    let is_in = |base: &Path| {
        files.iter().all(|entry| {
            let inside = Path::new(&entry.path);
            inside.components().all(|part| matches!(part, Component::Normal(_)))
                && base.join(inside).symlink_metadata().is_ok_and(|meta| meta.is_file() && meta.len() == entry.size)
        })
    };
    is_in(&dir.join(stem)) || is_in(dir)
}

/// 바로 안에 든 파일 가운데 가장 나중에 바뀐 때
fn newest_in(dir: &Path) -> i64 {
    let items = fs::read_dir(dir).into_iter().flatten().flatten();
    let times =
        items.filter_map(|item| item.metadata().ok()).filter(Metadata::is_file).map(|meta| platform::arrived(&meta));
    times.max().unwrap_or_default()
}
