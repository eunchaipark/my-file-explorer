//! 폴더 정리. 무엇이 들어 있는지 둘러보고, 이름을 짓는 데 쓸 것을 파일에서 읽고, 화면이 짠 계획을 확인한다.
//!
//! 어디로 옮기고 무엇이라고 부를지는 화면이 정한다. 실제로 옮기는 일은 [`ops`](crate::ops)가 한다.

mod facts;
mod steps;

pub use facts::{details, same};
pub use steps::Steps;

use crate::{
    error::{AppError, At, Result},
    listing::millis,
    model::{KeptFolder, TidyFile, TidyFolder, TidyLook, Untidy},
    ops::is_partial_name,
    paths,
    platform::{self, OffLimits},
    project,
};
use std::{
    collections::BTreeSet,
    fs::{self, DirEntry, Metadata},
    io,
    path::{Path, PathBuf},
};

/// 이보다 많으면 여기까지만 본다.
const MOST_FILES: usize = 20_000;

/// 사람이 쓴 문서. 프로그램 폴더에도 설명서 한두 개는 들어 있다.
const PAPERS: [&str; 9] = [".hwp", ".hwpx", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".pdf"];
/// 가상 컴퓨터 하나를 이루는 폴더
const MACHINES: [&str; 2] = [".vmx", ".vbox"];
/// 다른 파일을 끌어다 쓰는 작업 파일. 곁의 사진이나 영상을 옮기면 열었을 때 찾지 못한다.
const WORKS: [&str; 9] = [".prproj", ".aep", ".veg", ".kdenlive", ".indd", ".als", ".cpr", ".tex", ".ptx"];
/// 프로그램이 ‘문서’ 안에 만들어 놓고 이름으로 찾아 쓰는 폴더
const OWNED: [&str; 19] = [
    "adobe",
    "arduino",
    "custom office templates",
    "iisexpress",
    "matlab",
    "my data sources",
    "my games",
    "my shapes",
    "my web sites",
    "onenote notebooks",
    "onenote 전자 필기장",
    "outlook files",
    "outlook 파일",
    "powershell",
    "rockstar games",
    "windowspowershell",
    "내 데이터 원본",
    "내 셰이프",
    "사용자 지정 office 서식 파일",
];

/// 정리하는 곳을 가르는 선
#[derive(Default)]
struct Borders {
    off: OffLimits,
    /// 바탕화면과 문서처럼 Windows가 자리를 정해 둔 폴더
    places: Vec<PathBuf>,
}

impl Borders {
    fn now() -> Self {
        let places = platform::known_folders().into_iter().map(|folder| folder.path.into()).collect();
        Self { off: platform::off_limits(), places }
    }

    fn is_place(&self, dir: &Path) -> bool {
        self.places.iter().any(|place| paths::same(dir, place))
    }

    /// 이 폴더를 정리하면 안 되는 까닭. 프로젝트나 프로그램의 안쪽 폴더도 하지 않는다.
    fn refused(&self, root: &Path) -> Option<Untidy> {
        if paths::server(root).is_some() || self.off.closed.iter().any(|dir| paths::is_inside(root, dir)) {
            return Some(Untidy::System);
        }
        let is_bare = |dir: &Path| self.off.bare.iter().any(|bare| paths::same(dir, bare));
        if is_bare(root) {
            return Some(Untidy::Home);
        }
        // 다운로드에는 남의 설정 파일이 하나쯤 섞여 있기도 하다. 그런 곳을 프로젝트로 보지 않는다.
        root.ancestors().take_while(|dir| !paths::is_root(dir) && !is_bare(dir) && !self.is_place(dir)).find_map(
            |dir| match kept(dir, names_in(dir).ok()?)? {
                KeptFolder::Project => Some(Untidy::Project),
                _ => Some(Untidy::Program),
            },
        )
    }
}

/// 바로 안에 든 것의 이름을 소문자로
fn names_in(dir: &Path) -> io::Result<BTreeSet<String>> {
    Ok(fs::read_dir(dir)?.flatten().map(|item| item.file_name().to_string_lossy().to_lowercase()).collect())
}

/// 안에 든 것이 서로를 찾아 쓰는 폴더라서 통째로 그대로 두어야 하는지. `names`는 [`names_in`]이 준 것이다.
pub(crate) fn kept(dir: &Path, names: BTreeSet<String>) -> Option<KeptFolder> {
    let count = |endings: &[&str]| names.iter().filter(|name| endings.iter().any(|end| name.ends_with(end))).count();
    let has_any = |list: &[&str]| list.iter().any(|name| names.contains(*name));
    let name = paths::file_name(dir);
    let small = name.to_lowercase();

    let installed = names.iter().any(|name| name.starts_with("unins0") && name.ends_with(".exe"));
    let runs = count(&[".exe"]) > 0 && count(&[".dll"]) > 0 && count(&PAPERS) < 3;
    let owned = OWNED.contains(&small.as_str()) || small.starts_with("visual studio ") || small.ends_with(".app");
    if installed || runs || owned || count(&MACHINES) > 0 {
        return Some(KeptFolder::Program);
    }
    // 웹 페이지를 저장하면 그림을 따로 담아 두는 폴더
    let page = name.strip_suffix("_files").or(name.strip_suffix(".files"));
    let is_part = |page: &str| {
        ["html", "htm", "mht", "mhtml"].iter().any(|ext| dir.with_file_name(format!("{page}.{ext}")).is_file())
    };
    let is_site = has_any(&["index.html", "index.htm"])
        && (count(&[".css", ".js"]) > 0 || has_any(&["css", "js", "assets", "images", "img", "static"]));
    if page.is_some_and(is_part) || is_site {
        return Some(KeptFolder::Web);
    }
    (count(&WORKS) > 0 || project::is_project(dir, names)).then_some(KeptFolder::Project)
}

/// 정리할 폴더에 무엇이 들어 있는지 안쪽까지 본다.
pub fn look(root: &Path, cancelled: &dyn Fn() -> bool) -> Result<TidyLook> {
    look_within(&Borders::now(), root, cancelled)
}

fn look_within(borders: &Borders, root: &Path, cancelled: &dyn Fn() -> bool) -> Result<TidyLook> {
    if let Some(refused) = borders.refused(root) {
        return Ok(TidyLook { refused: Some(refused), ..TidyLook::default() });
    }
    let folder = |path: String, kept| TidyFolder { path, kept, items: 0 };
    let mut look = TidyLook { folders: vec![folder(String::new(), None)], ..TidyLook::default() };
    let mut at = 0;
    // 찾은 폴더를 뒤에 붙여 가며 앞에서부터 본다. 그래서 바로 안에 든 파일이 먼저 오고, 바깥 폴더가 안쪽 폴더보다 먼저 온다.
    while at < look.folders.len() {
        if cancelled() {
            return Err(AppError::cancelled());
        }
        let here = &look.folders[at];
        let dir = join(root, &here.path);
        if here.kept.is_none() && look.files.len() >= MOST_FILES {
            look.cut = true;
            look.folders[at].kept = Some(KeptFolder::Unread);
        }
        if look.folders[at].kept.is_none() {
            match fs::read_dir(&dir) {
                Ok(items) => read(borders, &dir, items.flatten().collect(), at, &mut look),
                Err(error) if at == 0 => return Err(error).at(root),
                Err(_) => look.folders[at].kept = Some(KeptFolder::Unread),
            }
        }
        at += 1;
    }
    Ok(look)
}

/// 폴더 하나에 바로 든 것을 `look`에 담는다. `at`은 그 폴더의 번호다.
fn read(borders: &Borders, dir: &Path, mut items: Vec<DirEntry>, at: usize, look: &mut TidyLook) {
    look.folders[at].items = items.len() as u32;
    if at > 0 {
        let names = items.iter().map(|item| item.file_name().to_string_lossy().to_lowercase()).collect();
        look.folders[at].kept = kept(dir, names);
        if look.folders[at].kept.is_some() {
            return;
        }
    }
    items.sort_by_cached_key(DirEntry::file_name);
    let path = look.folders[at].path.clone();
    for item in items {
        // 글자로 옮길 수 없는 이름은 가리킬 방법이 없으므로 건드리지 않는다.
        let (Ok(meta), Some(name)) = (item.metadata(), item.file_name().to_str().map(str::to_string)) else { continue };
        if is_partial_name(&name) {
            continue;
        }
        let full = item.path();
        let is_dir = if meta.is_symlink() { full.is_dir() } else { meta.is_dir() };
        if is_dir {
            let kept = kept_unread(borders, &full, &name, &meta);
            let path = if path.is_empty() { name } else { format!("{path}/{name}") };
            look.folders.push(TidyFolder { path, kept, items: 0 });
        } else if meta.is_file() && look.files.len() < MOST_FILES {
            let hidden = is_hidden(&name, &meta);
            let (size, modified) = (meta.len(), millis(meta.modified()));
            look.files.push(TidyFile { folder: at as u32, name, size, modified, hidden });
        } else if meta.is_file() {
            look.cut = true;
        }
    }
}

/// Windows에서는 점으로 시작해도 보인다. 그래도 `.obsidian`이나 `.ssh`처럼 프로그램이 찾아 쓰는 것이다.
pub(crate) fn is_hidden(name: &str, meta: &Metadata) -> bool {
    let flags = platform::flags(name, meta);
    name.starts_with('.') || flags.hidden || flags.system
}

/// 안을 읽어 보지 않아도 그대로 두어야 하는 폴더인지
fn kept_unread(borders: &Borders, dir: &Path, name: &str, meta: &Metadata) -> Option<KeptFolder> {
    if meta.is_symlink() {
        Some(KeptFolder::Link)
    } else if is_hidden(name, meta) {
        Some(KeptFolder::Hidden)
    } else {
        borders.is_place(dir).then_some(KeptFolder::Place)
    }
}

/// `/`로 나눈 자리를 `root`에 이어 붙인다.
fn join(root: &Path, path: &str) -> PathBuf {
    path.split('/').filter(|part| !part.is_empty()).fold(root.to_path_buf(), |dir, part| dir.join(part))
}

#[cfg(test)]
mod tests;
