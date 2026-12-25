//! 이름 변경과 새로 만들기. 바로 끝나는 일이라 작업 목록에 올리지 않는다.

use super::{history::Action, partial_path, transfer::create_file, who_uses, Engine};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    paths,
    platform::{self, Elevated},
};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

impl Engine {
    /// `admin`은 권한이 없다고 알린 뒤 사용자가 계속하기로 했을 때의 창이다. Windows의 관리자 확인 창을 거친다.
    pub fn rename(&self, path: &Path, name: &str, admin: Option<isize>) -> Result<PathBuf> {
        paths::validate_name(name).map_err(|e| e.at(path))?;
        if paths::is_root(path) {
            return Err(AppError::unsupported("디스크의 이름은 Windows 메뉴에서 바꿀 수 있습니다").at(path));
        }
        let to = path.with_file_name(name);
        if to == path {
            return Ok(to);
        }
        // 대소문자만 바꾸는 것은 같은 파일이므로 막지 않는다.
        if paths::exists(&to) && !paths::same(path, &to) {
            return Err(AppError::new(ErrorCode::AlreadyExists, "같은 이름이 이미 있습니다").at(&to));
        }
        {
            let _released = self.watcher().release(path);
            match admin {
                None => platform::rename(path, &to).at(path).map_err(|e| who_uses(path, e))?,
                Some(owner) => platform::elevated(&Elevated::Move(vec![(path.to_path_buf(), to.clone())]), owner)?,
            }
        }
        self.record("이름 변경", vec![Action::Moved { from: path.to_path_buf(), to: to.clone() }]);
        Ok(to)
    }

    /// 고른 순서대로 `이름 (1).jpg`, `이름 (2).jpg`처럼 바꾼다. 확장자는 그대로 둔다.
    pub fn rename_many(&self, list: &[PathBuf], base: &str) -> Result<Vec<PathBuf>> {
        paths::validate_name(base)?;
        let sources: HashSet<String> = list.iter().map(|p| paths::key(p)).collect();
        let mut number = 0;
        let mut pairs = Vec::new();
        for from in list {
            let meta = from.symlink_metadata().at(from)?;
            let name = paths::file_name(from);
            let (_, ext) = paths::split_name(&name, meta.is_dir());
            let to = loop {
                number += 1;
                let to = from.with_file_name(format!("{base} ({number}){ext}"));
                // 고르지 않은 파일의 이름은 건너뛴다.
                if !paths::exists(&to) || sources.contains(&paths::key(&to)) {
                    break to;
                }
            };
            pairs.push((from.clone(), to));
        }

        let mut done: Vec<Action> = Vec::new();
        let mut move_one = |from: &Path, to: &Path| -> Result<()> {
            if from != to {
                let _released = self.watcher().release(from);
                platform::rename(from, to).at(from).map_err(|e| who_uses(from, e))?;
                done.push(Action::Moved { from: from.to_path_buf(), to: to.to_path_buf() });
            }
            Ok(())
        };
        // 새 이름이 아직 바꾸지 않은 다른 파일과 겹치면 임시 이름을 거친다.
        let overlaps = pairs.iter().any(|(from, to)| from != to && sources.contains(&paths::key(to)));
        let result = if overlaps {
            let steps: Vec<_> =
                pairs.iter().map(|(from, to)| (from, partial_path(from.parent().unwrap_or(from)), to)).collect();
            steps
                .iter()
                .try_for_each(|(from, aside, _)| move_one(from, aside))
                .and_then(|()| steps.iter().try_for_each(|(_, aside, to)| move_one(aside, to)))
        } else {
            pairs.iter().try_for_each(|(from, to)| move_one(from, to))
        };
        if result.is_err() {
            // 하나라도 안 되면 모두 원래대로 돌린다.
            for action in done.iter().rev() {
                if let Action::Moved { from, to } = action {
                    let _ = platform::rename(to, from);
                }
            }
            return result.map(|()| Vec::new());
        }
        self.record("이름 변경", done);
        Ok(pairs.into_iter().map(|(_, to)| to).collect())
    }

    pub fn new_folder(&self, dir: &Path, admin: Option<isize>) -> Result<PathBuf> {
        let path = paths::free_name(dir, "새 폴더", true, &|_| false);
        match admin {
            None => fs::create_dir(&path).at(&path)?,
            Some(owner) => platform::elevated(&Elevated::NewFolder(path.clone()), owner)?,
        }
        self.record("새 폴더", vec![Action::FolderMade(path.clone())]);
        Ok(path)
    }

    /// `dir`에 새 폴더를 만들고 고른 것을 모두 넣는다. 하나라도 안 되면 아무것도 바꾸지 않는다.
    pub fn new_folder_with(&self, list: &[PathBuf], dir: &Path) -> Result<PathBuf> {
        if let Some(path) = list.iter().find(|path| paths::is_inside(dir, path)) {
            return Err(AppError::new(ErrorCode::IntoItself, "폴더를 그 폴더 안으로 옮길 수 없습니다").at(path));
        }
        let folder = paths::free_name(dir, "새 폴더", true, &|_| false);
        fs::create_dir(&folder).at(&folder)?;
        let mut done: Vec<(PathBuf, PathBuf)> = Vec::new();
        let result = list.iter().try_for_each(|from| {
            let is_dir = from.symlink_metadata().at(from)?.is_dir();
            // 찾은 것을 묶을 때는 서로 다른 폴더에 있던 같은 이름이 만나기도 한다.
            let to = paths::free_name(&folder, &paths::file_name(from), is_dir, &|_| false);
            let _released = self.watcher().release(from);
            platform::rename(from, &to).at(from).map_err(|e| who_uses(from, e))?;
            done.push((from.clone(), to));
            Ok(())
        });
        if let Err(error) = result {
            for (from, to) in done.iter().rev() {
                let _ = platform::rename(to, from);
            }
            let _ = platform::remove_dir(&folder);
            return Err(error);
        }
        let moved = done.into_iter().map(|(from, to)| Action::Moved { from, to });
        self.record("새 폴더로 묶기", [Action::FolderMade(folder.clone())].into_iter().chain(moved).collect());
        Ok(folder)
    }

    /// `ext`는 `.txt`처럼 점까지 적는다.
    pub fn new_file(&self, dir: &Path, ext: &str) -> Result<PathBuf> {
        let template = platform::new_templates()
            .into_iter()
            .find(|t| t.ext.eq_ignore_ascii_case(ext))
            .ok_or_else(|| AppError::unsupported("만들 수 없는 종류입니다"))?;
        let path = paths::free_name(dir, &format!("새 {}{}", template.name, template.ext), false, &|_| false);
        platform::create_from_template(&template.ext, &path).map_err(|e| e.at(&path))?;
        self.record("새로 만들기", vec![Action::Created(path.clone())]);
        Ok(path)
    }

    /// 복사해 둔 글자나 그림을 새 파일로 적는다. 이름은 `그림 2026-12-25 021530.png`처럼 붙여넣은 때로 짓는다.
    pub fn new_file_with(&self, dir: &Path, kind: &str, ext: &str, content: &[u8]) -> Result<PathBuf> {
        let [year, month, day, hour, minute, second] = platform::local_time(SystemTime::now()).unwrap_or_default();
        let name = format!("{kind} {year}-{month:02}-{day:02} {hour:02}{minute:02}{second:02}{ext}");
        let made = create_file(dir, &name, |to| fs::write(to, content).at(dir).map(|()| true))?;
        let made = made.ok_or_else(AppError::cancelled)?;
        self.record("붙여넣기", vec![Action::Created(made.clone())]);
        Ok(made)
    }

    /// 고른 항목의 바로 가기를 `dir`에 만든다.
    pub fn link(&self, targets: &[PathBuf], dir: &Path) -> Result<Vec<PathBuf>> {
        let mut made = Vec::new();
        let mut result = Ok(());
        for target in targets {
            let name = format!("{} - 바로 가기{}", paths::file_name(target), platform::SHORTCUT_EXT);
            let path = paths::free_name(dir, &name, false, &|_| false);
            result = platform::create_shortcut(target, &path).map_err(|e| e.at(&path));
            if result.is_err() {
                break;
            }
            made.push(path);
        }
        self.record("바로 가기 만들기", made.iter().cloned().map(Action::Created).collect());
        result.map(|()| made)
    }

    /// 목록에서만 빠지고 폴더는 그대로다.
    pub fn remove_favorite(&self, id: i64) -> Result<()> {
        if let Some(removed) = self.store().remove_favorite(id)? {
            self.record("즐겨찾기 해제", vec![Action::FavoriteRemoved(removed)]);
        }
        Ok(())
    }
}
