//! 모아 둔 것. 파일은 제자리에 있고, 무엇을 담았는지만 적어 둔다.

use crate::{
    error::{AppError, Result},
    listing,
    model::Entry,
    paths, platform,
};
use parking_lot::Mutex;
use std::{
    collections::HashSet,
    io::ErrorKind,
    path::{Path, PathBuf},
};

/// 이보다 많으면 폴더째 담는 편이 낫다.
const MAX_ITEMS: usize = 5000;

#[derive(Default)]
pub struct Shelf(Mutex<State>);

#[derive(Default)]
struct State {
    items: Vec<Held>,
    /// 지금 가져가는 중인 것. 화면에는 보이지 않고, 다 가져가지 못하면 되돌아온다
    out: Vec<Held>,
}

/// 담아 둔 것 하나
#[derive(Debug, Clone)]
pub struct Held {
    /// `paths::key`. 많이 담겨 있어도 빨리 견주려고 미리 만들어 둔다
    key: String,
    entry: Entry,
}

impl Held {
    fn new(entry: Entry) -> Self {
        Self { key: paths::key(Path::new(&entry.path)), entry }
    }

    pub fn path(&self) -> &Path {
        Path::new(&self.entry.path)
    }

    /// `dir` 자신이거나 그 안에 있는지. `dir`도 `paths::key`다.
    fn is_inside(&self, dir: &str) -> bool {
        let rest = self.key.strip_prefix(dir);
        rest.is_some_and(|rest| rest.is_empty() || rest.starts_with(std::path::MAIN_SEPARATOR))
    }

    fn is_covered(&self, by: &HashSet<String>) -> bool {
        Path::new(&self.key).ancestors().any(|dir| dir.to_str().is_some_and(|dir| by.contains(dir)))
    }
}

fn keys(items: &[Held]) -> HashSet<String> {
    items.iter().map(|item| item.key.clone()).collect()
}

/// `list`에 있는 것과, 그것이 들어 있는 폴더들
fn holders(list: &[PathBuf]) -> HashSet<String> {
    let mut found = HashSet::new();
    for key in list.iter().map(|path| paths::key(path)) {
        found.extend(Path::new(&key).ancestors().map(|dir| dir.to_string_lossy().into_owned()));
    }
    found
}

fn entries<'a>(items: impl Iterator<Item = &'a Held>) -> Vec<Entry> {
    items.map(|item| item.entry.clone()).collect()
}

impl Shelf {
    pub fn new(entries: Vec<Entry>) -> Self {
        Self(Mutex::new(State { items: entries.into_iter().map(Held::new).collect(), out: Vec::new() }))
    }

    pub fn entries(&self) -> Vec<Entry> {
        entries(self.0.lock().items.iter())
    }

    /// 적어 둘 것. 앱이 갑자기 꺼져도 잃지 않도록 가져가는 중인 것까지 담는다.
    pub fn to_save(&self) -> Vec<Entry> {
        let state = self.0.lock();
        entries(state.out.iter().chain(&state.items))
    }

    /// 새로 담은 수를 돌려준다. 이미 담긴 것과 담긴 폴더 안의 것은 다시 담지 않는다.
    pub fn add(&self, new: Vec<Entry>) -> Result<usize> {
        let mut state = self.0.lock();
        let held = keys(&state.items);
        let new: Vec<Held> = new.into_iter().map(Held::new).filter(|item| !item.is_covered(&held)).collect();
        let added = keys(&new);
        let kept = state.items.iter().filter(|item| !item.is_covered(&added)).count();
        if kept + new.len() > MAX_ITEMS {
            return Err(AppError::unsupported(format!("한 번에 {MAX_ITEMS}개까지 모아 둘 수 있습니다")));
        }
        state.items.retain(|item| !item.is_covered(&added));
        state.items.extend(new);
        Ok(added.len())
    }

    pub fn remove(&self, list: &[PathBuf]) -> bool {
        let gone: HashSet<String> = list.iter().map(|path| paths::key(path)).collect();
        self.keep(|item| !gone.contains(&item.key))
    }

    /// 지운 폴더와 그 안에 있던 것을 뺀다.
    pub fn drop_inside(&self, dir: &Path) -> bool {
        let dir = paths::key(dir);
        self.keep(|item| !item.is_inside(&dir))
    }

    fn keep(&self, wanted: impl Fn(&Held) -> bool) -> bool {
        let mut state = self.0.lock();
        let before = state.items.len();
        state.items.retain(wanted);
        state.items.len() != before
    }

    /// 자리가 바뀐 것과 그 안에 있던 것이 새 자리를 가리키게 한다.
    pub fn follow(&self, from: &Path, to: &Path) -> bool {
        let old = paths::key(from);
        let mut changed = false;
        for item in self.0.lock().items.iter_mut().filter(|item| item.is_inside(&old)) {
            if let Some(path) = paths::rebase(item.path(), from, to) {
                let entry = Entry { name: paths::file_name(&path), path: paths::display(&path), ..item.entry.clone() };
                *item = Held::new(entry);
                changed = true;
            }
        }
        changed
    }

    /// 앱 밖에서 지워진 것을 빼고, 바뀐 크기와 날짜를 다시 적는다. `open`은 지금 들여다봐도 되는 자리인지 알려 준다.
    pub fn check(&self, open: &mut dyn FnMut(&Path) -> bool) -> bool {
        // 디스크가 깨어나는 데 오래 걸리기도 한다. 읽는 동안 잡고 있지 않는다.
        let (mut gone, mut fresh) = (Vec::new(), Vec::new());
        for before in self.entries() {
            let path = Path::new(&before.path);
            if !open(path) {
                continue;
            }
            match listing::entry(path) {
                Ok(now) if now != before => fresh.push(Held::new(now)),
                Err(error) if error.kind() == ErrorKind::NotFound && platform::is_connected(path) => {
                    gone.push(path.to_path_buf());
                }
                _ => {}
            }
        }
        for now in &fresh {
            self.0.lock().items.iter_mut().filter(|item| item.key == now.key).for_each(|item| *item = now.clone());
        }
        self.remove(&gone) || !fresh.is_empty()
    }

    /// 담긴 것을 모두 꺼낸다. 다 가져간 뒤에는 `settle`을 부른다.
    pub fn take_all(&self) -> Vec<Held> {
        self.take(|_| true)
    }

    /// `list`에 있는 것과 그것이 들어 있는 폴더만 꺼낸다.
    pub fn take_with(&self, list: &[PathBuf]) -> Vec<Held> {
        let wanted = holders(list);
        self.take(|item| wanted.contains(&item.key))
    }

    fn take(&self, wanted: impl Fn(&Held) -> bool) -> Vec<Held> {
        let mut state = self.0.lock();
        let (taken, rest): (Vec<Held>, Vec<Held>) = std::mem::take(&mut state.items).into_iter().partition(wanted);
        state.items = rest;
        state.out.extend(taken.iter().cloned());
        taken
    }

    /// 가져가지 못한 `left`나 그것이 든 폴더는 다시 담는다. 그사이에 사라진 것은 담지 않는다.
    pub fn settle(&self, taken: &[Held], left: &[PathBuf]) {
        let left = holders(left);
        let is_there = |path: &Path| paths::exists(path) || !platform::is_connected(path);
        let back = taken.iter().filter(|item| left.contains(&item.key) && is_there(item.path()));
        let back: Vec<Held> = back.cloned().collect();
        let mut state = self.0.lock();
        let (done, returned) = (keys(taken), keys(&back));
        state.out.retain(|item| !done.contains(&item.key));
        state.items.retain(|item| !item.is_covered(&returned));
        state.items.splice(0..0, back);
    }
}
