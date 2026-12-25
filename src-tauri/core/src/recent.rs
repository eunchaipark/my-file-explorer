//! 최근 파일과 자주 가는 폴더.

use crate::{
    connections::Peek,
    error::Result,
    listing::millis,
    model::{FrequentFolder, RecentItem, VisitedFolder},
    paths, platform,
    store::{Store, Visit, DAY_MS},
};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

const MAX_ITEMS: usize = 400;
const DAYS: i64 = 90;
/// 등록하지 않은 폴더는 30일 안에 이만큼 열어야 ‘자주 가는 폴더’에 나온다.
const SUGGEST_AFTER: u32 = 5;
const FREQUENT: usize = 4;

/// 답하지 않는 네트워크 폴더에서 화면이 멈추지 않게, 드라이브나 서버마다 한 번만 물어본다.
#[derive(Default)]
pub struct Reachable(HashMap<PathBuf, bool>);

impl Reachable {
    pub fn check(&mut self, path: &Path) -> bool {
        let root = path.components().take(1).collect();
        *self.0.entry(root).or_insert_with(|| platform::responds(path))
    }
}

/// 운영체제가 기억하는 파일, 이 앱에서 연 파일, 즐겨찾기 폴더에서 바뀐 파일을 합친다.
/// `peek`은 그 자리를 들여다봐도 되는지 알려 준다. 접속하지 않은 다른 컴퓨터의 파일은 넣지 않는다.
pub fn files(store: &Store, now: i64, peek: &dyn Fn(&Path) -> Peek) -> Result<Vec<RecentItem>> {
    let mut latest: HashMap<String, (PathBuf, i64)> = HashMap::new();
    let mut add = |path: PathBuf, at: i64| {
        let slot = latest.entry(paths::key(&path)).or_insert_with(|| (path, at));
        slot.1 = slot.1.max(at);
    };
    for (path, at) in platform::recent_files().into_iter().chain(store.recent()?) {
        add(path, at);
    }
    let mut reachable = Reachable::default();
    let mut open = |path: &Path| peek(path) == Peek::Now && reachable.check(path);
    let favorites = store.favorites()?;
    for dir in favorites.iter().filter(|f| f.is_dir).map(|f| Path::new(&f.path)).filter(|dir| open(dir)) {
        for (path, at) in changed_files(dir) {
            add(path, at);
        }
    }

    let (cleared, hidden) = store.recent_hidden()?;
    let excluded: Vec<PathBuf> = store.excluded()?.into_iter().map(PathBuf::from).collect();
    let mut items: Vec<_> = latest
        .into_iter()
        .filter(|(key, (path, at))| {
            // 시계가 앞서 있던 파일이 맨 위에 붙어 있지 않게 미래 시각은 하루까지만 받는다.
            *at > now - DAYS * DAY_MS
                && *at < now + DAY_MS
                && *at > cleared
                && hidden.get(key).is_none_or(|hidden_at| at > hidden_at)
                && !excluded.iter().any(|dir| paths::is_inside(path, dir))
        })
        .map(|(_, item)| item)
        .collect();
    items.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    // 지워진 파일은 빼고, 필요한 만큼만 확인한다.
    let found = items.into_iter().filter(|(path, _)| open(path)).filter_map(|(path, time)| {
        let meta = fs::metadata(&path).ok().filter(|m| m.is_file())?;
        Some(RecentItem {
            name: paths::file_name(&path),
            folder: path.parent().map(paths::display).unwrap_or_default(),
            size: meta.len(),
            path: paths::display(&path),
            time,
        })
    });
    Ok(found.take(MAX_ITEMS).collect())
}

fn changed_files(dir: &Path) -> Vec<(PathBuf, i64)> {
    const PER_FOLDER: usize = 100;
    let mut files: Vec<_> =
        visible(dir).filter(|(_, meta)| meta.is_file()).map(|(path, meta)| (path, millis(meta.modified()))).collect();
    files.sort_by_key(|(_, at)| std::cmp::Reverse(*at));
    files.truncate(PER_FOLDER);
    files
}

fn visible(dir: &Path) -> impl Iterator<Item = (PathBuf, fs::Metadata)> {
    fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|item| {
        let meta = item.metadata().ok()?;
        let name = item.file_name().to_string_lossy().into_owned();
        let shown = !platform::flags(&name, &meta).hidden && !crate::ops::is_partial_name(&name);
        shown.then(|| (item.path(), meta))
    })
}

/// 30일 안에 연 폴더 가운데 지금도 있는 것. 많이 연 것부터 준다.
/// `shown`은 화면이 기억하는, 방금 보던 폴더다. 연 기록이 없어도 지금 있으면 맨 뒤에 넣는다.
pub fn visited(
    store: &Store,
    now: i64,
    shown: Vec<PathBuf>,
    peek: &dyn Fn(&Path) -> Peek,
) -> Result<Vec<VisitedFolder>> {
    let visits = store.visits(now)?;
    let recorded: HashSet<String> = visits.iter().map(|visit| paths::key(&visit.path)).collect();
    let others = shown.into_iter().filter(|path| !recorded.contains(&paths::key(path)));
    let others: Vec<_> = others.map(|path| Visit { path, count: 0, last: 0 }).collect();
    let mut reachable = Reachable::default();
    let visits = visits.into_iter().chain(others).filter(|visit| is_present(&visit.path, peek, &mut reachable));
    let folder =
        |visit: Visit| VisitedFolder { path: paths::display(&visit.path), count: visit.count, last: visit.last };
    Ok(visits.map(folder).collect())
}

/// 접속하지 않은 연결은 있는 것으로 본다. 누르면 접속해서 열린다.
fn is_present(path: &Path, peek: &dyn Fn(&Path) -> Peek, reachable: &mut Reachable) -> bool {
    match peek(path) {
        Peek::Now => reachable.check(path) && path.is_dir(),
        Peek::Asleep => true,
        Peek::Stranger => false,
    }
}

/// 많이 여는 폴더 4개. 기록이 모자라면 즐겨찾기 순서로 채운다.
pub fn frequent(store: &Store, now: i64, peek: &dyn Fn(&Path) -> Peek) -> Result<Vec<FrequentFolder>> {
    let favorites: Vec<_> = store.favorites()?.into_iter().filter(|f| f.is_dir).collect();
    let by_key: HashMap<String, &crate::model::Favorite> =
        favorites.iter().map(|f| (paths::key(Path::new(&f.path)), f)).collect();
    let visits = store.visits(now)?;
    let last_visit: HashMap<String, i64> = visits.iter().map(|v| (paths::key(&v.path), v.last)).collect();

    let mut reachable = Reachable::default();
    let mut present = |path: &Path| is_present(path, peek, &mut reachable);

    let visited = visits.iter().filter_map(|visit| {
        let key = paths::key(&visit.path);
        match by_key.get(&key) {
            Some(favorite) => Some((visit.path.clone(), favorite.name.clone(), true)),
            None if visit.count >= SUGGEST_AFTER && present(&visit.path) => {
                Some((visit.path.clone(), paths::file_name(&visit.path), false))
            }
            None => None,
        }
    });
    let rest = favorites.iter().map(|f| (PathBuf::from(&f.path), f.name.clone(), true));

    let mut seen = HashSet::new();
    let folders: Vec<_> =
        visited.chain(rest).filter(|(path, ..)| seen.insert(paths::key(path))).take(FREQUENT).collect();
    Ok(folders
        .into_iter()
        .map(|(path, name, favorite)| {
            let now_open = peek(&path) == Peek::Now;
            let missing = now_open && !present(&path);
            let since = last_visit.get(&paths::key(&path)).copied();
            let (mut new_files, mut last_changed) = (0, None);
            let inside = (now_open && !missing).then(|| visible(&path)).into_iter().flatten();
            for (_, meta) in inside {
                let created = millis(meta.created()).max(0);
                if meta.is_file() && since.is_some_and(|since| created > since) {
                    new_files += 1;
                }
                last_changed = last_changed.max(Some(millis(meta.modified())));
            }
            FrequentFolder { path: paths::display(&path), name, favorite, missing, new_files, last_changed }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::now_ms;

    fn names(store: &Store) -> Vec<String> {
        files(store, now_ms(), &|_| Peek::Now).unwrap().into_iter().map(|i| i.name).collect()
    }

    fn frequent(store: &Store, now: i64) -> Result<Vec<FrequentFolder>> {
        super::frequent(store, now, &|_| Peek::Now)
    }

    #[test]
    fn opened_and_changed_files_are_merged_once() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let (fav, other) = (tmp.path().join("즐겨찾기"), tmp.path().join("다른 곳"));
        fs::create_dir_all(&fav).unwrap();
        fs::create_dir_all(&other).unwrap();
        fs::write(fav.join("바뀐 파일.txt"), b"").unwrap();
        fs::write(other.join("연 파일.txt"), b"").unwrap();
        fs::write(other.join("안 연 파일.txt"), b"").unwrap();
        store.add_favorite(&fav, true, None, None).unwrap();
        store.add_recent(&other.join("연 파일.txt"), now_ms() + 1000).unwrap();
        store.add_recent(&fav.join("바뀐 파일.txt"), now_ms() - 1000).unwrap();
        store.add_recent(&other.join("지운 파일.txt"), now_ms()).unwrap();
        assert_eq!(names(&store), ["연 파일.txt", "바뀐 파일.txt"]);
    }

    #[test]
    fn a_hidden_file_returns_when_used_again() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let file = tmp.path().join("a.txt");
        fs::write(&file, b"").unwrap();
        store.add_recent(&file, now_ms()).unwrap();
        store.hide_recent(&file, now_ms()).unwrap();
        assert!(names(&store).is_empty());
        assert!(file.exists());
        store.add_recent(&file, now_ms() + 10).unwrap();
        assert_eq!(names(&store), ["a.txt"]);
        store.clear_recent(now_ms() + 20).unwrap();
        assert!(names(&store).is_empty());
    }

    #[test]
    fn a_folder_is_suggested_after_five_visits() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let (fav, blog) = (tmp.path().join("문서"), tmp.path().join("블로그"));
        fs::create_dir_all(&fav).unwrap();
        fs::create_dir_all(&blog).unwrap();
        store.add_favorite(&fav, true, None, None).unwrap();
        for n in 0..4 {
            store.add_visit(&blog, now_ms() - 1000 + n).unwrap();
        }
        assert_eq!(frequent(&store, now_ms()).unwrap().len(), 1);
        store.add_visit(&blog, now_ms() - 900).unwrap();
        let folders = frequent(&store, now_ms()).unwrap();
        assert_eq!((folders[0].name.as_str(), folders[0].favorite), ("블로그", false));
        assert_eq!((folders[1].name.as_str(), folders[1].favorite), ("문서", true));
    }

    #[test]
    fn other_computers_are_not_looked_into_before_they_are_opened() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let (fav, often) = (tmp.path().join("사진"), tmp.path().join("자료"));
        for dir in [&fav, &often] {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("새 파일.txt"), b"").unwrap();
        }
        store.add_favorite(&fav, true, None, None).unwrap();
        for n in 0..5 {
            store.add_visit(&often, now_ms() - 1000 + n).unwrap();
        }
        let look = |peek| {
            let files = files(&store, now_ms(), &|_| peek).unwrap().len();
            let folders = super::frequent(&store, now_ms(), &|_| peek).unwrap();
            (files, folders.iter().map(|f| (f.name.clone(), f.missing, f.last_changed.is_some())).collect::<Vec<_>>())
        };
        let name = |name: &str, seen| (name.to_string(), false, seen);
        assert_eq!(look(Peek::Now), (1, vec![name("자료", true), name("사진", true)]));
        assert_eq!(look(Peek::Asleep), (0, vec![name("자료", false), name("사진", false)]));
        // 등록하지 않은 주소는 권하지 않는다. 즐겨찾기는 사용자가 넣은 것이라 그대로 둔다.
        assert_eq!(look(Peek::Stranger), (0, vec![name("사진", false)]));
    }

    #[test]
    fn visited_folders_are_those_that_can_still_be_opened() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        let (often, once, gone) = (tmp.path().join("자주"), tmp.path().join("한 번"), tmp.path().join("지운 폴더"));
        fs::create_dir_all(&often).unwrap();
        fs::create_dir_all(&once).unwrap();
        let now = now_ms();
        for (dir, ago) in [(&often, 5000), (&often, 4000), (&gone, 3000), (&once, 2000)] {
            store.add_visit(dir, now - ago).unwrap();
        }
        let look = |peek| visited(&store, now, vec![], &|_| peek).unwrap();
        let folder = |dir: &Path, count, ago| VisitedFolder { path: paths::display(dir), count, last: now - ago };
        assert_eq!(look(Peek::Now), [folder(&often, 2, 4000), folder(&once, 1, 2000)]);
        // 접속하지 않은 곳은 있는지 확인하지 않고 권한다. 등록을 지운 곳은 권하지 않는다.
        assert_eq!(look(Peek::Asleep).len(), 3);
        assert!(look(Peek::Stranger).is_empty());
        // 화면이 방금 보던 폴더는 기록이 없어도 넣는다. 그사이에 지운 것은 넣지 않는다.
        let shown = vec![tmp.path().to_path_buf(), often.clone(), gone, tmp.path().join("없던 폴더")];
        let here = VisitedFolder { path: paths::display(tmp.path()), count: 0, last: 0 };
        let found = visited(&store, now, shown, &|_| Peek::Now).unwrap();
        assert_eq!(found, [folder(&often, 2, 4000), folder(&once, 1, 2000), here]);
    }

    #[test]
    fn counts_files_created_since_the_last_visit() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::in_memory().unwrap();
        store.add_favorite(tmp.path(), true, None, None).unwrap();
        fs::write(tmp.path().join("1"), b"").unwrap();
        assert_eq!(frequent(&store, now_ms()).unwrap()[0].new_files, 0);
        store.add_visit(tmp.path(), now_ms() - 60_000).unwrap();
        let folder = &frequent(&store, now_ms()).unwrap()[0];
        assert_eq!(folder.new_files, 1);
        assert!(folder.last_changed.unwrap() > now_ms() - 60_000);
        store.add_visit(tmp.path(), now_ms() + 1000).unwrap();
        assert_eq!(frequent(&store, now_ms() + 2000).unwrap()[0].new_files, 0);
    }
}
