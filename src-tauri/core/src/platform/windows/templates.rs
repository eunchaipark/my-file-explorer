//! ‘새로 만들기’. 설치된 프로그램이 Windows에 등록해 둔 문서 종류를 쓴다.

use super::{known_folder, registry, shell::associated};
use crate::{
    error::{AppError, At, Result},
    model::NewTemplate,
    paths,
};
use std::{
    fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::OnceLock,
};
use windows::{
    core::HSTRING,
    Win32::{
        System::Registry::HKEY_CLASSES_ROOT,
        UI::Shell::{FOLDERID_CommonTemplates, FOLDERID_Templates, FOLDERID_Windows, ASSOCSTR_FRIENDLYDOCNAME},
    },
};

const TEXT: &str = ".txt";

#[derive(Clone)]
enum Source {
    Empty,
    Bytes(Vec<u8>),
    /// 이 파일을 복사한다
    File(PathBuf),
}

/// 텍스트 문서가 맨 앞이고 나머지는 이름순이다.
pub fn new_templates() -> Vec<NewTemplate> {
    registered().iter().map(|(template, _)| template.clone()).collect()
}

fn registered() -> &'static [(NewTemplate, Source)] {
    static LIST: OnceLock<Vec<(NewTemplate, Source)>> = OnceLock::new();
    LIST.get_or_init(|| {
        let mut list: Vec<(NewTemplate, Source)> = extensions()
            .into_iter()
            .filter(|ext| ext != TEXT && ext != ".lnk" && ext != ".library-ms")
            .filter_map(|ext| {
                let source = source(&ext)?;
                let name = associated(&HSTRING::from(&ext), ASSOCSTR_FRIENDLYDOCNAME)?;
                Some((NewTemplate { ext, name }, source))
            })
            .collect();
        list.sort_by(|a, b| a.0.name.cmp(&b.0.name));
        list.dedup_by(|a, b| a.0.name == b.0.name);
        list.insert(0, (NewTemplate { ext: TEXT.into(), name: "텍스트 문서".into() }, Source::Empty));
        list
    })
}

pub fn create_from_template(ext: &str, to: &Path) -> Result<()> {
    let (_, source) = registered()
        .iter()
        .find(|(template, _)| template.ext.eq_ignore_ascii_case(ext))
        .ok_or_else(|| AppError::unsupported("만들 수 없는 종류입니다"))?;
    match source {
        Source::Empty => fs::File::options().write(true).create_new(true).open(to).map(drop).at(to),
        Source::Bytes(bytes) => {
            use std::io::Write;
            let mut file = fs::File::options().write(true).create_new(true).open(to).at(to)?;
            file.write_all(bytes).at(to)
        }
        Source::File(template) => super::copy_file(template, to, &mut |_| true).at(to),
    }
}

/// Windows의 ‘바로 가기 만들기’ 창을 연다. 빈 바로 가기를 먼저 두면 그 창이 채운다.
pub fn new_shortcut(dir: &Path) -> Result<()> {
    let link = paths::free_name(dir, "새 바로 가기.lnk", false, &|_| false);
    fs::File::create_new(&link).at(&link)?;
    // Windows에 등록된 명령처럼 경로를 따옴표 없이 넘긴다.
    let command = format!("appwiz.cpl,NewLinkHere {}", paths::display(&link));
    let started = Command::new("rundll32.exe").raw_arg(command).spawn();
    if started.is_err() {
        let _ = fs::remove_file(&link);
    }
    started.map(drop).at(&link)
}

fn extensions() -> Vec<String> {
    registry::names(HKEY_CLASSES_ROOT).filter(|name| name.starts_with('.')).collect()
}

/// `.xlsx\ShellNew` 또는 `.xlsx\Excel.Sheet.12\ShellNew`
fn source(ext: &str) -> Option<Source> {
    let key = registry::open(HKEY_CLASSES_ROOT, ext)?;
    let nested = registry::text(*key, "").and_then(|class| registry::open(*key, &format!("{class}\\ShellNew")));
    let new = nested.or_else(|| registry::open(*key, "ShellNew"))?;
    if let Some(file) = registry::text(*new, "FileName") {
        return find_template(&file).map(Source::File);
    }
    if let Some(bytes) = registry::value(*new, "Data") {
        return Some(Source::Bytes(bytes));
    }
    registry::value(*new, "NullFile").map(|_| Source::Empty)
}

fn find_template(name: &str) -> Option<PathBuf> {
    let path = super::expand(name);
    let places = [
        known_folder(&FOLDERID_Templates),
        known_folder(&FOLDERID_CommonTemplates),
        known_folder(&FOLDERID_Windows).map(|dir| dir.join("ShellNew")),
    ];
    std::iter::once(path.clone())
        .filter(|path| path.is_absolute())
        .chain(places.into_iter().flatten().map(|dir| dir.join(&path)))
        .find(|path| path.is_file())
}
