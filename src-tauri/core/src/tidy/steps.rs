//! 화면이 짠 계획을 실제 경로로 바꾼다. 정리하는 폴더를 벗어나거나 그대로 두기로 한 폴더를 건드리면 듣지 않는다.

use super::{join, kept, kept_unread, names_in, Borders};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::{TidyMove, TidyPlan},
    paths,
};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

/// 지금 자리와 새 자리
pub type Route = (PathBuf, PathBuf);

/// 확인을 마친 계획. 자리는 모두 정리하기 전의 폴더 이름으로 적혀 있고, 적힌 갈래의 차례대로 한다.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Steps {
    pub root: PathBuf,
    /// 할 수 없는 것. 나머지는 하고, 이것만 까닭을 알린다
    pub refused: Vec<(PathBuf, AppError)>,
    /// 휴지통으로 보낼 것과, 똑같아서 남겨 두는 것
    pub copies: Vec<Route>,
    pub folders: Vec<PathBuf>,
    pub moves: Vec<Route>,
    pub emptied: Vec<PathBuf>,
    pub lifted: Vec<Route>,
    pub renames: Vec<Route>,
}

impl Steps {
    pub fn check(root: &Path, plan: &TidyPlan) -> Result<Self> {
        Self::check_within(&Borders::now(), root, plan)
    }

    /// 정리하면 안 되는 자리인지는 보지 않는다. 시험용 임시 폴더는 앱의 자료를 두는 곳 안에 생긴다.
    #[cfg(test)]
    pub fn check_anywhere(root: &Path, plan: &TidyPlan) -> Result<Self> {
        Self::check_within(&Borders::default(), root, plan)
    }

    fn check_within(borders: &Borders, root: &Path, plan: &TidyPlan) -> Result<Self> {
        if borders.refused(root).is_some() {
            return Err(outside(root));
        }
        let mut guard = Guard { borders, root, open: HashSet::new() };
        let mut steps = Self { root: root.to_path_buf(), ..Self::default() };
        for copy in &plan.copies {
            let pair = guard.known(&copy.path).and_then(|path| Ok((path, guard.known(&copy.same)?)));
            steps.take(root, &copy.path, pair, |steps| &mut steps.copies)?;
        }
        for path in &plan.folders {
            let made = guard.make(path);
            steps.take(root, path, made, |steps| &mut steps.folders)?;
        }
        for TidyMove { from, to } in &plan.moves {
            let route = guard.known(from).and_then(|path| Ok((path, guard.fresh(to)?)));
            steps.take(root, from, route, |steps| &mut steps.moves)?;
        }
        for path in &plan.emptied {
            let dir = if path.is_empty() { Err(outside(root)) } else { guard.folder(path) };
            steps.take(root, path, dir, |steps| &mut steps.emptied)?;
        }
        for TidyMove { from, to } in &plan.lifted {
            let route = guard.folder(from).and_then(|inner| match split(from) {
                (parent, _) if parent == to && !to.is_empty() => Ok((inner, guard.folder(to)?)),
                _ => Err(outside(&inner)),
            });
            steps.take(root, from, route, |steps| &mut steps.lifted)?;
        }
        for TidyMove { from, to } in &plan.renames {
            let route = guard.folder(from).and_then(|dir| match (split(from), split(to)) {
                ((here, name), (there, _)) if here == there && !name.is_empty() => Ok((dir, guard.fresh(to)?)),
                _ => Err(outside(&dir)),
            });
            steps.take(root, from, route, |steps| &mut steps.renames)?;
        }
        Ok(steps)
    }

    /// 벗어난 자리가 하나라도 있으면 아무것도 하지 않는다. 그사이에 없어졌거나 쓸 수 없는 이름이면 그것만 뺀다.
    fn take<T>(
        &mut self,
        root: &Path,
        path: &str,
        checked: Result<T>,
        list: impl Fn(&mut Self) -> &mut Vec<T>,
    ) -> Result<()> {
        match checked {
            Ok(step) => list(self).push(step),
            Err(error) if error.code == ErrorCode::Unsupported => return Err(error),
            Err(error) => self.refused.push((join(root, path), error)),
        }
        Ok(())
    }
}

fn outside(path: &Path) -> AppError {
    AppError::unsupported("정리할 수 없는 자리입니다").at(path)
}

/// 들어 있는 폴더와 이름
fn split(path: &str) -> (&str, &str) {
    path.rsplit_once('/').unwrap_or(("", path))
}

struct Guard<'a> {
    borders: &'a Borders,
    root: &'a Path,
    /// 안의 것을 옮겨도 된다고 확인한 폴더. 새로 만들 폴더도 들어 있다
    open: HashSet<String>,
}

impl Guard<'_> {
    /// 안의 것을 옮겨도 되는 폴더인지 바깥 폴더부터 차례로 본다.
    fn folder(&mut self, path: &str) -> Result<PathBuf> {
        let dir = join(self.root, path);
        if path.is_empty() || self.open.contains(path) {
            return Ok(dir);
        }
        let dir = self.known(path)?;
        let name = paths::file_name(&dir);
        let meta = dir.symlink_metadata().at(&dir)?;
        let is_kept =
            kept_unread(self.borders, &dir, &name, &meta).is_some() || kept(&dir, names_in(&dir).at(&dir)?).is_some();
        if !meta.is_dir() || is_kept {
            return Err(outside(&dir));
        }
        self.open.insert(path.to_string());
        Ok(dir)
    }

    /// 있는 파일이나 폴더. 이름은 다른 운영체제에서 지은 것일 수도 있으므로 경로를 벗어나는 것만 막는다.
    fn known(&mut self, path: &str) -> Result<PathBuf> {
        let (parent, name) = split(path);
        let escapes =
            path.starts_with('/') || matches!(name, "" | "." | "..") || (cfg!(windows) && name.contains(['\\', ':']));
        if escapes {
            return Err(outside(&self.root.join(path)));
        }
        Ok(self.folder(parent)?.join(name))
    }

    /// 새로 지은 이름
    fn fresh(&mut self, path: &str) -> Result<PathBuf> {
        let full = self.known(path)?;
        paths::validate_name(split(path).1).at(&full)?;
        Ok(full)
    }

    /// 새로 만들 폴더. 그사이에 생겼으면 그것을 쓴다.
    fn make(&mut self, path: &str) -> Result<PathBuf> {
        let dir = self.fresh(path)?;
        if paths::exists(&dir) {
            return self.folder(path);
        }
        self.open.insert(path.to_string());
        Ok(dir)
    }
}
