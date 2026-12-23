//! 옮기기 전에 할 일을 모두 적어 둔다. 같은 이름은 이때 찾아서 한 번에 묻는다.

use super::engine::Volumes;
use crate::{
    error::{AppError, At, ErrorCode, Result},
    listing::millis,
    model::{Conflict, ConflictChoice, Decision, FileBrief},
    paths,
};
use serde::Deserialize;
use std::{
    collections::{HashMap, HashSet},
    fs::{self, Metadata},
    path::{Path, PathBuf},
};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts", rename = "TransferMode")]
pub enum Mode {
    Copy,
    Move,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Target {
    /// 이 폴더 안에 같은 이름으로
    Into(PathBuf),
    /// 정확히 이 경로로
    Exactly(PathBuf),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Pair {
    pub from: PathBuf,
    pub to: Target,
    /// 복사는 끝났고 원본만 지우지 못한 것
    pub finish: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    /// 같은 디스크 안에서 통째로 자리만 바꾼다
    Rename,
    Dir,
    File,
    Link,
    /// 복사본이 온전한지 다시 보고 원본을 지운다
    Finish,
}

#[derive(Debug, Clone)]
pub struct Node {
    pub from: PathBuf,
    pub to: PathBuf,
    pub kind: NodeKind,
    pub size: u64,
    pub replace: bool,
    conflict: Option<u32>,
}

/// 사용자가 고른 항목 하나와 그 안의 모든 것. 폴더가 안의 파일보다 먼저 온다.
#[derive(Debug, Clone)]
pub struct Item {
    pub from: PathBuf,
    pub to: PathBuf,
    /// 다른 디스크로 옮기므로 복사한 뒤 원본을 지워야 한다
    pub across: bool,
    pub nodes: Vec<Node>,
}

#[derive(Default)]
pub struct Plan {
    pub items: Vec<Item>,
    pub conflicts: Vec<Conflict>,
    pub failures: Vec<(Pair, AppError)>,
}

pub struct Planner<'a> {
    pub mode: Mode,
    pub volumes: &'a dyn Volumes,
    pub cancelled: &'a dyn Fn() -> bool,
    plan: Plan,
    /// 이번 작업에서 이미 쓰기로 한 자리
    taken: HashSet<String>,
}

impl Pair {
    pub fn target(&self) -> PathBuf {
        match &self.to {
            Target::Into(dir) => dir.join(self.from.file_name().unwrap_or_default()),
            Target::Exactly(to) => to.clone(),
        }
    }
}

impl<'a> Planner<'a> {
    pub fn new(mode: Mode, volumes: &'a dyn Volumes, cancelled: &'a dyn Fn() -> bool) -> Self {
        Self { mode, volumes, cancelled, plan: Plan::default(), taken: HashSet::new() }
    }

    pub fn build(mut self, pairs: &[Pair]) -> Result<Plan> {
        for pair in pairs {
            match self.item(pair) {
                Ok(Some(item)) => self.plan.items.push(item),
                Ok(None) => {}
                Err(e) if e.code == ErrorCode::Cancelled => return Err(e),
                Err(e) => self.plan.failures.push((pair.clone(), e)),
            }
        }
        Ok(self.plan)
    }

    fn item(&mut self, pair: &Pair) -> Result<Option<Item>> {
        let from = &pair.from;
        let meta = from.symlink_metadata().at(from)?;
        if paths::is_root(from) {
            return Err(AppError::unsupported("디스크 전체는 옮기거나 복사할 수 없습니다").at(from));
        }
        let (mut to, is_dir) = (pair.target(), meta.is_dir());
        let dir = to.parent().unwrap_or(&to).to_path_buf();
        if is_dir && paths::is_inside(&dir, from) {
            return Err(AppError::new(ErrorCode::IntoItself, "폴더를 그 폴더 안으로 옮길 수 없습니다").at(from));
        }
        if pair.finish {
            let mut nodes = Vec::new();
            finish(from, &to, &meta, &mut nodes)?;
            return Ok(Some(Item { from: from.clone(), to, across: true, nodes }));
        }
        let name = paths::file_name(&to);
        if paths::same(from, &to) {
            if self.mode == Mode::Move {
                return Ok(None);
            }
            // 같은 폴더에 붙여넣으면 복사본을 만든다.
            let taken = &self.taken;
            to = paths::copy_name(&dir, &name, is_dir, &|p| taken.contains(&paths::key(p)));
        } else if self.taken.contains(&paths::key(&to)) {
            // 이름이 같은 항목을 서로 다른 폴더에서 함께 골랐다. 둘 다 남긴다.
            let taken = &self.taken;
            to = paths::free_name(&dir, &name, is_dir, &|p| taken.contains(&paths::key(p)));
        }
        self.taken.insert(paths::key(&to));

        let across = self.mode == Mode::Move && self.volumes.of(from) != self.volumes.of(&dir);
        let mut nodes = Vec::new();
        if self.mode == Mode::Move && !across {
            self.rename(from, &to, &meta, &mut nodes)?;
        } else {
            self.transfer(from, &to, &meta, &mut nodes)?;
        }
        Ok(Some(Item { from: from.clone(), to, across, nodes }))
    }

    /// 같은 디스크 안의 이동. 이름이 겹치는 폴더만 안으로 들어가 하나씩 옮긴다.
    fn rename(&mut self, from: &Path, to: &Path, meta: &Metadata, nodes: &mut Vec<Node>) -> Result<()> {
        self.check()?;
        let there = to.symlink_metadata().ok();
        let merge = meta.is_dir() && there.as_ref().is_some_and(Metadata::is_dir);
        if !merge {
            let conflict = there.map(|there| self.conflict(from, meta, to, &there));
            nodes.push(Node {
                from: from.into(),
                to: to.into(),
                kind: NodeKind::Rename,
                size: 0,
                replace: false,
                conflict,
            });
            return Ok(());
        }
        nodes.push(Node {
            from: from.into(),
            to: to.into(),
            kind: NodeKind::Dir,
            size: 0,
            replace: false,
            conflict: None,
        });
        for (path, meta) in children(from)? {
            let to = to.join(path.file_name().unwrap_or_default());
            self.rename(&path, &to, &meta, nodes)?;
        }
        Ok(())
    }

    fn transfer(&mut self, from: &Path, to: &Path, meta: &Metadata, nodes: &mut Vec<Node>) -> Result<()> {
        self.check()?;
        let there = to.symlink_metadata().ok();
        let kind = match meta {
            m if m.is_symlink() => NodeKind::Link,
            m if m.is_dir() => NodeKind::Dir,
            _ => NodeKind::File,
        };
        let merge = kind == NodeKind::Dir && there.as_ref().is_some_and(Metadata::is_dir);
        let conflict = there.filter(|_| !merge).map(|there| self.conflict(from, meta, to, &there));
        let size = if kind == NodeKind::File { meta.len() } else { 0 };
        nodes.push(Node { from: from.into(), to: to.into(), kind, size, replace: false, conflict });
        if kind == NodeKind::Dir {
            // 폴더를 자기 자신 옆에 복사할 때 방금 만든 것을 다시 읽지 않도록 목록을 먼저 읽는다.
            for (path, meta) in children(from)? {
                let to = to.join(path.file_name().unwrap_or_default());
                self.transfer(&path, &to, &meta, nodes)?;
            }
        }
        Ok(())
    }

    fn conflict(&mut self, from: &Path, meta: &Metadata, to: &Path, there: &Metadata) -> u32 {
        let id = self.plan.conflicts.len() as u32;
        self.plan.conflicts.push(Conflict {
            id,
            source: brief(from, meta),
            target: brief(to, there),
            can_replace: !meta.is_dir() && !there.is_dir(),
        });
        id
    }

    fn check(&self) -> Result<()> {
        if (self.cancelled)() {
            Err(AppError::cancelled())
        } else {
            Ok(())
        }
    }
}

/// 이미 복사해 둔 것을 확인하고 원본을 지우는 일
fn finish(from: &Path, to: &Path, meta: &Metadata, nodes: &mut Vec<Node>) -> Result<()> {
    let (kind, size) = if meta.is_dir() { (NodeKind::Dir, 0) } else { (NodeKind::Finish, meta.len()) };
    nodes.push(Node { from: from.into(), to: to.into(), kind, size, replace: false, conflict: None });
    if meta.is_dir() {
        for (path, meta) in children(from)? {
            finish(&path, &to.join(path.file_name().unwrap_or_default()), &meta, nodes)?;
        }
    }
    Ok(())
}

/// 이름순. 같은 이름을 물을 때도 이 차례로 나온다.
fn children(dir: &Path) -> Result<Vec<(PathBuf, Metadata)>> {
    let mut out = Vec::new();
    for item in fs::read_dir(dir).at(dir)? {
        let item = item.at(dir)?;
        out.push((item.path(), item.metadata().at(item.path())?));
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

pub fn brief(path: &Path, meta: &Metadata) -> FileBrief {
    FileBrief {
        path: paths::display(path),
        name: paths::file_name(path),
        is_dir: meta.is_dir(),
        size: if meta.is_dir() { 0 } else { meta.len() },
        modified: millis(meta.modified()),
    }
}

impl Plan {
    /// 사용자의 답을 반영한다. 답이 없는 것은 건너뛴다. 조용히 덮어쓰는 길은 없다.
    pub fn decide(&mut self, decisions: &[Decision]) {
        let choices: HashMap<u32, ConflictChoice> = decisions.iter().map(|d| (d.id, d.choice)).collect();
        let mut taken: HashSet<String> = self.items.iter().flat_map(|i| &i.nodes).map(|n| paths::key(&n.to)).collect();
        for item in &mut self.items {
            let mut kept: Vec<Node> = Vec::with_capacity(item.nodes.len());
            let mut skipped: Vec<PathBuf> = Vec::new();
            let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
            for mut node in std::mem::take(&mut item.nodes) {
                if skipped.iter().any(|dir| node.from.starts_with(dir)) {
                    continue;
                }
                // 이름을 바꾼 폴더 안의 항목은 새 이름을 따라간다.
                if let Some((from, to)) = moved.iter().rev().find(|(from, _)| node.from.starts_with(from)) {
                    node.to = to.join(node.from.strip_prefix(from).unwrap_or(&node.from));
                }
                if let Some(id) = node.conflict.take() {
                    let can_replace = self.conflicts[id as usize].can_replace;
                    match choices.get(&id).copied().unwrap_or(ConflictChoice::Skip) {
                        ConflictChoice::Replace if can_replace => node.replace = true,
                        ConflictChoice::KeepBoth => {
                            let dir = node.to.parent().unwrap_or(&node.to).to_path_buf();
                            let is_dir = node.from.symlink_metadata().is_ok_and(|m| m.is_dir());
                            let name = paths::file_name(&node.to);
                            node.to = paths::free_name(&dir, &name, is_dir, &|p| taken.contains(&paths::key(p)));
                            taken.insert(paths::key(&node.to));
                            if node.kind == NodeKind::Dir {
                                moved.push((node.from.clone(), node.to.clone()));
                            }
                        }
                        _ => {
                            if node.kind == NodeKind::Dir {
                                skipped.push(node.from.clone());
                            }
                            continue;
                        }
                    }
                }
                kept.push(node);
            }
            if let Some(first) = kept.first().filter(|n| n.from == item.from) {
                item.to = first.to.clone();
            }
            item.nodes = kept;
        }
        self.items.retain(|item| !item.nodes.is_empty());
        self.conflicts.clear();
    }

    /// 내용을 실제로 옮겨 적는 일이 있는지. 자리만 바꾸는 일은 바로 끝난다.
    pub fn writes_data(&self) -> bool {
        self.items.iter().flat_map(|i| &i.nodes).any(|n| matches!(n.kind, NodeKind::File | NodeKind::Finish))
    }
}
