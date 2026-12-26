//! 폴더 정리. 확인을 마친 계획대로 옮기고, 이름을 바꾸고, 빈 폴더를 없앤다.
//!
//! 덮어쓰지 않는다. 그사이에 같은 이름이 생겼거나 다른 프로그램이 쓰고 있으면 그것만 그대로 두고 알린다.

use super::{
    engine::{Engine, Flow, Job, Spec, PER_FILE},
    history::Action,
    partial_path, transfer,
};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::JobPhase,
    paths, platform,
    tidy::Steps,
};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

type Route = (PathBuf, PathBuf);

/// Windows나 맥이 폴더마다 남겨 두는 것. 이것만 남은 폴더는 빈 폴더다.
const LEFTOVERS: [&str; 3] = ["desktop.ini", "thumbs.db", ".ds_store"];

/// 옮기는 차례에서 한 걸음. 번호는 옮길 것의 차례다.
#[derive(Debug, PartialEq)]
enum Hop {
    /// 서로 자리를 바꾸는 것이라, 하나가 임시 이름으로 비켜선다
    Aside(usize),
    Go(usize),
}

impl Engine {
    pub fn tidy(self: &Arc<Self>, window: &str, steps: Steps) -> u64 {
        self.start(window, Spec::Tidy(Arc::new(steps)))
    }

    pub(super) fn run_tidy(&self, job: &Job, steps: &Steps, actions: &mut Vec<Action>) -> Result<(), Flow> {
        let sizes: Vec<u64> =
            steps.copies.iter().map(|(copy, _)| copy.metadata().map_or(0, |meta| meta.len())).collect();
        let small = steps.copies.len()
            + steps.folders.len()
            + steps.moves.len()
            + steps.lifted.len()
            + steps.emptied.len()
            + steps.renames.len();
        self.expect(job, small as u64, small as u64 * PER_FILE + sizes.iter().sum::<u64>());
        self.phase(job, JobPhase::Running);
        for (path, error) in &steps.refused {
            self.fail(job, path, error.clone());
        }

        let mut again = Steps { root: steps.root.clone(), ..Steps::default() };
        for ((copy, same), size) in steps.copies.iter().zip(sizes) {
            let before = job.meter.lock().done;
            let mut tick = |done: u64| {
                self.progress(job, before + done);
                self.checkpoint(job).is_ok()
            };
            let op = || {
                transfer::verify(same, copy, &mut tick)?;
                Ok(vec![transfer::trash(copy)?])
            };
            if !self.attempt(job, copy, PER_FILE + size, op, actions)? {
                again.copies.push((copy.clone(), same.clone()));
            }
        }
        for dir in &steps.folders {
            let made = |()| vec![Action::FolderMade(dir.clone())];
            let op = || if dir.is_dir() { Ok(Vec::new()) } else { fs::create_dir(dir).at(dir).map(made) };
            self.attempt(job, dir, PER_FILE, op, actions)?;
        }
        let mut aside = HashMap::new();
        let moved = self.hop(job, &steps.moves, &mut aside, &mut again, actions);
        // 그만두었더라도 임시 이름으로 남는 파일은 없어야 한다.
        for (at, path) in aside {
            actions.extend(put_back(&path, &steps.moves[at].0));
        }
        moved?;

        for dir in &steps.emptied {
            self.attempt(job, dir, PER_FILE, || self.remove_empty(dir), actions)?;
        }
        // 폴더의 이름이 바뀌면 그 안의 자리도 모두 바뀐다. 뒤에 할 것과 다시 할 것은 바뀐 자리에서 찾아야 한다.
        let mut changed: Vec<Route> = Vec::new();
        let now = |changed: &[Route], path: &Path| {
            changed.iter().fold(path.to_path_buf(), |path, (from, to)| paths::rebase(&path, from, to).unwrap_or(path))
        };
        for (inner, outer) in &steps.lifted {
            match self.attempt(job, inner, PER_FILE, || self.lift(inner, outer), actions)? {
                true => changed.push((inner.clone(), outer.clone())),
                false => again.lifted.push((inner.clone(), outer.clone())),
            }
        }
        for route in &steps.renames {
            let (from, to) = (now(&changed, &route.0), now(&changed, &route.1));
            let op = || {
                let _released = self.release(&from);
                platform::rename(&from, &to).at(&from)?;
                Ok(vec![Action::Moved { from: from.clone(), to: to.clone() }])
            };
            match self.attempt(job, &from, PER_FILE, op, actions)? {
                true => changed.push((from, to)),
                false => again.renames.push(route.clone()),
            }
        }

        let now = |path: &Path| now(&changed, path);
        // 남겨 두기로 한 짝은 이미 새 이름으로 옮겨 갔을 수 있다.
        for (_, same) in &mut again.copies {
            if let Some((_, to)) = steps.moves.iter().find(|route| route.0 == *same && !again.moves.contains(route)) {
                same.clone_from(to);
            }
        }
        for list in [&mut again.copies, &mut again.moves, &mut again.lifted, &mut again.renames] {
            list.iter_mut().for_each(|(from, to)| (*from, *to) = (now(from), now(to)));
        }
        again.folders = steps.folders.iter().map(|dir| now(dir)).collect();
        again.emptied = steps.emptied.iter().map(|dir| now(dir)).filter(|dir| dir.is_dir()).collect();
        *job.again.lock() = Some(Spec::Tidy(Arc::new(again)));
        Ok(())
    }

    /// 하나를 한다. 안 되면 까닭을 적고 거짓을 돌려준다.
    pub(super) fn attempt(
        &self,
        job: &Job,
        path: &Path,
        weight: u64,
        op: impl FnMut() -> Result<Vec<Action>>,
        actions: &mut Vec<Action>,
    ) -> Result<bool, Flow> {
        let before = job.meter.lock().done;
        let done = match self.persist(job, op) {
            Ok(mut new) => {
                actions.append(&mut new);
                true
            }
            Err(Flow::Failed(error)) => {
                self.fail(job, path, error);
                false
            }
            Err(flow) => return Err(flow),
        };
        job.view.lock().files_done += u64::from(done);
        self.progress(job, before + weight);
        Ok(done)
    }

    /// 파일을 새 자리로 옮긴다. `aside`에는 잠깐 비켜서 있는 파일의 임시 자리가 남는다.
    fn hop(
        &self,
        job: &Job,
        moves: &[Route],
        aside: &mut HashMap<usize, PathBuf>,
        again: &mut Steps,
        actions: &mut Vec<Action>,
    ) -> Result<(), Flow> {
        let mut stuck = None;
        for hop in in_order(moves) {
            match hop {
                Hop::Aside(at) => {
                    let (from, to) = &moves[at];
                    let away = partial_path(from.parent().unwrap_or(from));
                    let op = || {
                        platform::rename(from, &away).at(from)?;
                        Ok(vec![Action::Moved { from: from.clone(), to: away.clone() }])
                    };
                    if self.attempt(job, from, 0, op, actions)? {
                        aside.insert(at, away);
                    } else {
                        stuck = Some(at);
                        again.moves.push((from.clone(), to.clone()));
                    }
                }
                // 비켜서지 못했으면 그 자리에 이미 다른 파일이 와 있을 수 있다.
                Hop::Go(at) if stuck == Some(at) => {}
                Hop::Go(at) => {
                    let (from, to) = &moves[at];
                    let now = aside.get(&at).unwrap_or(from);
                    let op = || {
                        // 이 갈래는 파일만 옮긴다. 그사이에 같은 이름의 폴더로 바뀌었으면 두고 간다.
                        if now.symlink_metadata().at(from)?.is_dir() {
                            return Err(AppError::unsupported("그사이에 폴더로 바뀌었습니다").at(from));
                        }
                        platform::rename(now, to).map_err(|error| AppError::from(error).at(from))?;
                        Ok(vec![Action::Moved { from: now.clone(), to: to.clone() }])
                    };
                    if self.attempt(job, from, PER_FILE, op, actions)? {
                        aside.remove(&at);
                    } else {
                        if let Some(away) = aside.remove(&at) {
                            actions.extend(put_back(&away, from));
                        }
                        again.moves.push((from.clone(), to.clone()));
                    }
                }
            }
        }
        Ok(())
    }

    /// `outer` 안에 `inner` 하나뿐이면 둘을 하나로 줄인다. 안쪽 폴더가 바깥 폴더의 자리에 온다.
    fn lift(&self, inner: &Path, outer: &Path) -> Result<Vec<Action>> {
        let inside: Vec<_> = fs::read_dir(outer).at(outer)?.flatten().map(|item| item.path()).collect();
        if inside.len() != 1 || !paths::same(&inside[0], inner) {
            return Err(AppError::other("그사이에 폴더에 다른 것이 들어왔습니다").at(outer));
        }
        let _released = self.release(outer);
        let away = partial_path(outer.parent().unwrap_or(outer));
        platform::rename(inner, &away).at(inner)?;
        if let Err(error) = platform::remove_dir(outer).at(outer) {
            let _ = platform::rename(&away, inner);
            return Err(error);
        }
        if let Err(error) = platform::rename(&away, outer).at(outer) {
            let _ = fs::create_dir(outer).and_then(|()| platform::rename(&away, inner));
            return Err(error);
        }
        Ok(vec![
            Action::Moved { from: inner.to_path_buf(), to: away.clone() },
            Action::FolderRemoved(outer.to_path_buf()),
            Action::Moved { from: away, to: outer.to_path_buf() },
        ])
    }

    /// 비어 있으면 없앤다. 무엇이 남아 있거나 이미 없으면 그대로 둔다.
    fn remove_empty(&self, dir: &Path) -> Result<Vec<Action>> {
        let _released = self.release(dir);
        if platform::remove_dir(dir).is_ok() {
            return Ok(vec![Action::FolderRemoved(dir.to_path_buf())]);
        }
        let Ok(items) = fs::read_dir(dir) else { return Ok(Vec::new()) };
        let names: Vec<String> =
            items.flatten().map(|item| item.file_name().to_string_lossy().to_lowercase()).collect();
        let only_leftovers = !names.is_empty() && names.iter().all(|name| LEFTOVERS.contains(&name.as_str()));
        Ok(if only_leftovers { vec![transfer::trash(dir)?] } else { Vec::new() })
    }
}

/// 비켜서 있던 것을 제자리로. 그 자리를 이미 다른 파일이 차지했으면 번호를 붙인다.
fn put_back(away: &Path, home: &Path) -> Option<Action> {
    let (dir, name) = (home.parent()?, paths::file_name(home));
    loop {
        let to = paths::free_name(dir, &name, false, &|_| false);
        match platform::rename(away, &to).map_err(AppError::from) {
            Ok(()) => return Some(Action::Moved { from: away.to_path_buf(), to }),
            Err(error) if error.code == ErrorCode::AlreadyExists => {}
            Err(_) => return None,
        }
    }
}

/// 옮길 자리에 있던 파일이 먼저 비켜나도록 차례를 정한다.
fn in_order(moves: &[Route]) -> Vec<Hop> {
    let here: HashMap<String, usize> = moves.iter().enumerate().map(|(at, (from, _))| (paths::key(from), at)).collect();
    // 자리마다 있는 파일은 하나뿐이라, 기다리는 줄은 갈라지지 않는다.
    let holder = |at: usize| here.get(&paths::key(&moves[at].1)).copied().filter(|holder| *holder != at);
    let (mut hops, mut seen, mut gone) = (Vec::new(), vec![false; moves.len()], vec![false; moves.len()]);
    for start in 0..moves.len() {
        let mut line = Vec::new();
        let mut next = Some(start);
        while let Some(at) = next.filter(|at| !seen[*at]) {
            seen[at] = true;
            line.push(at);
            next = holder(at);
        }
        // 기다리는 줄이 자기에게 돌아왔다. 하나가 비켜서야 모두 움직인다.
        if let Some(at) = next.filter(|at| !gone[*at] && line.contains(at)) {
            hops.push(Hop::Aside(at));
        }
        for at in line.into_iter().rev() {
            gone[at] = true;
            hops.push(Hop::Go(at));
        }
    }
    hops
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hops(moves: &[(&str, &str)]) -> Vec<Hop> {
        let path = |name: &str| PathBuf::from("/").join(name);
        in_order(&moves.iter().map(|(from, to)| (path(from), path(to))).collect::<Vec<_>>())
    }

    #[test]
    fn whoever_holds_a_place_leaves_it_first() {
        use Hop::{Aside, Go};
        assert_eq!(hops(&[("a", "x"), ("b", "y")]), [Go(0), Go(1)]);
        assert_eq!(hops(&[("a", "b"), ("b", "c"), ("c", "d")]), [Go(2), Go(1), Go(0)]);
        assert_eq!(hops(&[("b", "c"), ("a", "b")]), [Go(0), Go(1)]);
        // 둘이 자리를 바꾸면 하나가 비켜선다.
        assert_eq!(hops(&[("a", "b"), ("b", "a")]), [Aside(0), Go(1), Go(0)]);
        assert_eq!(hops(&[("z", "a"), ("a", "b"), ("b", "c"), ("c", "a")]), [Aside(1), Go(3), Go(2), Go(1), Go(0)]);
        assert_eq!(hops(&[("a", "a")]), [Go(0)]);
    }

    #[test]
    fn long_lines_are_put_in_order_quickly() {
        let moves: Vec<Route> =
            (0..20_000).map(|n| (PathBuf::from(format!("/{n}")), PathBuf::from(format!("/{}", n + 1)))).collect();
        let hops = in_order(&moves);
        assert_eq!((hops.len(), &hops[0]), (20_000, &Hop::Go(19_999)));
    }
}
