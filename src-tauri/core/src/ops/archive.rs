//! 압축 풀기와 압축하기. 푸는 자리는 늘 새로 만들고 그 안에만 적는다. 이미 있던 것은 건드리지 않는다.

use super::{
    engine::{Engine, Flow, Job, Spec, PER_FILE},
    history::Action,
    transfer,
};
use crate::{
    archive::{
        pack::{Parcel, Progress},
        Contents, Entry, Key, Top, Zip,
    },
    error::{AppError, At, ErrorCode, Result},
    model::BundleExtras,
    paths, platform, project,
    secret::Secret,
};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Arc,
    time::SystemTime,
};

/// 풀 zip 하나
#[derive(Clone)]
pub struct Unpack {
    pub zip: PathBuf,
    /// 이 폴더 안에 푼다
    pub dest: PathBuf,
    /// 잠긴 zip에만 있다
    key: Option<Key>,
    files: u64,
    size: u64,
    /// 일부를 풀지 못해 다시 할 때 쓴다
    rest: Option<Rest>,
}

/// 전에 풀던 자리와 아직 풀지 못한 것
#[derive(Clone)]
struct Rest {
    base: PathBuf,
    skip: usize,
    /// 그사이에 zip을 다시 받았어도 맞는 것을 찾도록 이름으로 적어 둔다
    left: HashSet<Vec<String>>,
}

impl Unpack {
    /// 풀기 전에 zip을 열어 본다. 잠긴 것은 `secrets`에 맞는 비밀번호가 있어야 하고, 없으면 여기서 멈춘다.
    /// 다른 문제는 여러 개를 풀 때 나머지까지 막지 않도록 그 zip을 풀 차례에 알린다.
    pub fn new(zip: PathBuf, dest: PathBuf, secrets: &[Secret]) -> Result<Self> {
        let looked =
            Zip::open(&zip).and_then(|(mut opened, contents)| Ok((opened.unlock(&contents, secrets)?, contents)));
        let (key, contents) = match looked {
            Err(error) if error.code == ErrorCode::Locked => return Err(error),
            looked => looked.unwrap_or_default(),
        };
        Ok(Self { zip, dest, key, files: contents.files(), size: contents.size(), rest: None })
    }
}

/// 고른 것을 zip 하나로 만드는 일
#[derive(Clone)]
pub struct Pack {
    pub items: Vec<PathBuf>,
    pub dest: PathBuf,
    /// 만들 zip의 이름. 그사이에 같은 이름이 생겼으면 번호가 붙는다
    pub name: String,
    pub password: Option<Secret>,
}

/// zip 하나를 푸는 자리
struct Place {
    /// 푼 것을 놓는 폴더
    base: PathBuf,
    /// 새로 만든 맨 위의 폴더. 파일 하나만 풀 때와 다시 풀 때는 없다
    root: Option<PathBuf>,
    is_again: bool,
    /// 맨 위의 폴더 이름은 이미 `base`에 들어 있어서 떼고 본다
    skip: usize,
    /// zip 안의 폴더가 놓인 자리. Windows는 대문자와 소문자만 다른 이름을 같은 폴더로 본다
    folders: HashMap<String, PathBuf>,
    made_folders: Vec<PathBuf>,
    made_files: Vec<PathBuf>,
    times: Vec<(PathBuf, SystemTime)>,
    /// 인터넷에서 받은 zip이면 푼 파일에도 그 표시를 남긴다
    origin: Option<u8>,
    small: Vec<u8>,
}

impl Place {
    fn new(order: &Unpack, contents: &Contents) -> Result<Self> {
        let mut place = Self {
            base: order.dest.clone(),
            root: None,
            is_again: order.rest.is_some(),
            skip: 0,
            folders: HashMap::new(),
            made_folders: Vec::new(),
            made_files: Vec::new(),
            times: Vec::new(),
            origin: platform::origin(&order.zip),
            small: Vec::new(),
        };
        if let Some(Rest { base, skip, .. }) = &order.rest {
            fs::create_dir_all(base).at(base)?;
            place.base.clone_from(base);
            place.skip = *skip;
            return Ok(place);
        }
        let zip_name = paths::file_name(&order.zip);
        let name = match contents.top() {
            None | Some(Top::File(_)) => return Ok(place),
            Some(Top::Folder(name)) => {
                place.skip = 1;
                name.to_string()
            }
            Some(Top::Several) => paths::usable_name(paths::split_name(&zip_name, false).0),
        };
        place.base = new_folder(&order.dest, &name)?;
        place.root = Some(place.base.clone());
        Ok(place)
    }

    /// zip 안의 폴더가 놓일 자리. 없으면 만든다.
    fn folder(&mut self, parts: &[String]) -> Result<PathBuf> {
        let (mut dir, mut key) = (self.base.clone(), String::new());
        for name in parts {
            key.push('/');
            key.push_str(&name.to_lowercase());
            if let Some(known) = self.folders.get(&key) {
                dir.clone_from(known);
                continue;
            }
            let mut path = dir.join(name);
            match fs::create_dir(&path) {
                Ok(()) => self.made_folders.push(path.clone()),
                // 다시 풀 때는 전에 만든 폴더가 있다.
                Err(_) if path.symlink_metadata().is_ok_and(|meta| meta.is_dir()) => {}
                // 같은 이름의 파일이 먼저 나왔다.
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    path = new_folder(&dir, name)?;
                    self.made_folders.push(path.clone());
                }
                Err(error) => return Err(error).at(&path),
            }
            self.folders.insert(key.clone(), path.clone());
            dir = path;
        }
        Ok(dir)
    }

    /// 하나를 푼다. 다 풀어서 온전한 것을 확인한 다음에만 제 이름을 갖는다.
    fn put(
        &mut self,
        zip: &mut Zip,
        entry: &Entry,
        key: Option<&Key>,
        progress: &mut dyn FnMut(u64) -> bool,
    ) -> Result<()> {
        /// 이보다 작으면 메모리에서 다 풀어 본 다음 한 번에 적는다
        const SMALL: u64 = 1 << 20;
        let parts = &entry.parts[self.skip.min(entry.parts.len())..];
        if entry.is_dir {
            let dir = self.folder(parts)?;
            // 맨 위의 폴더는 방금 생긴 것으로 보여야 찾기 쉽다.
            if !parts.is_empty() {
                self.times.extend(zip.modified(entry).map(|time| (dir, time)));
            }
            return Ok(());
        }
        let Some((name, above)) = parts.split_last() else { return Ok(()) };
        let dir = self.folder(above)?;
        let origin = self.origin;
        let finish = |file: File, path: &Path, time: Option<SystemTime>| {
            // 표시를 적으면 날짜가 바뀌므로 날짜를 나중에 적는다. 표시나 날짜를 적을 수 없는 디스크도 있고, 못 적어도 파일은 온전하다.
            if let Some(origin) = origin {
                let _ = platform::set_origin(path, origin);
            }
            if let Some(time) = time {
                let _ = file.set_modified(time);
            }
        };
        let path = if entry.size <= SMALL {
            let mut data = std::mem::take(&mut self.small);
            data.clear();
            let done = zip.unpack(entry, key, &mut data, progress).and_then(|time| {
                let (mut file, path) = new_file(&dir, name)?;
                file.write_all(&data).inspect_err(|_| _ = platform::remove_file(&path)).at(&path)?;
                finish(file, &path, time);
                Ok(path)
            });
            self.small = data;
            done?
        } else {
            let made = transfer::create_file(&dir, name, |path| {
                let mut file = File::create_new(path).at(path)?;
                let time = zip.unpack(entry, key, &mut file, progress)?;
                finish(file, path, time);
                Ok(true)
            })?;
            made.unwrap_or_else(|| dir.join(name))
        };
        self.made_files.push(path);
        Ok(())
    }

    /// 풀지 못한 것을 알릴 때 쓰는, 원래 놓였어야 할 자리
    fn target(&self, entry: &Entry) -> PathBuf {
        self.base.join(entry.parts[self.skip.min(entry.parts.len())..].iter().collect::<PathBuf>())
    }

    /// 폴더에 파일을 넣으면 날짜가 바뀌므로 다 넣은 다음에 적는다.
    fn set_times(&self) {
        for (dir, time) in self.times.iter().rev() {
            let _ = platform::set_modified(dir, *time);
        }
    }

    /// 만든 것을 모두 치운다. 그사이에 다른 것이 들어온 폴더는 남긴다.
    fn clear(&self) {
        for file in &self.made_files {
            let _ = platform::remove_file(file);
        }
        for dir in self.made_folders.iter().rev().chain(&self.root) {
            let _ = platform::remove_dir(dir);
        }
    }

    /// 되돌릴 때 치울 것. 다시 풀 때 전에 만든 폴더에 채운 것은 그 폴더에 딸려 있다.
    fn made(&self) -> Option<PathBuf> {
        self.root.clone().or_else(|| self.made_files.first().filter(|_| !self.is_again).cloned())
    }
}

/// 비어 있는 이름으로 새 폴더를 만든다.
fn new_folder(dir: &Path, name: &str) -> Result<PathBuf> {
    loop {
        let path = paths::free_name(dir, name, true, &|_| false);
        match fs::create_dir(&path) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            done => return done.at(&path).map(|()| path),
        }
    }
}

fn new_file(dir: &Path, name: &str) -> Result<(File, PathBuf)> {
    let mut path = dir.join(name);
    loop {
        match File::create_new(&path) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                path = paths::free_name(dir, name, false, &|_| false);
            }
            done => return done.at(&path).map(|file| (file, path)),
        }
    }
}

impl Engine {
    pub fn unpack(self: &Arc<Self>, window: &str, list: Vec<Unpack>) -> u64 {
        self.start(window, Spec::Unpack(list))
    }

    pub fn pack(self: &Arc<Self>, window: &str, order: Pack) -> u64 {
        self.start(window, Spec::Pack(order))
    }

    pub(super) fn run_unpack(&self, job: &Arc<Job>, list: &[Unpack], actions: &mut Vec<Action>) -> Result<(), Flow> {
        let total =
            list.iter().fold(0, |sum: u64, one| sum.saturating_add(one.files * PER_FILE).saturating_add(one.size));
        self.expect(job, list.iter().map(|one| one.files).sum(), total);
        self.wait_turn(job)?;
        let (mut again, mut places) = (Vec::new(), Vec::new());
        for order in list {
            match self.unpack_one(job, order, &mut places) {
                Ok(left) => again.extend(left),
                Err(Flow::Failed(error)) => {
                    self.fail(job, &order.zip, error);
                    again.push(order.clone());
                }
                Err(Flow::Cancelled) => {
                    places.iter().rev().for_each(Place::clear);
                    return Err(Flow::Cancelled);
                }
            }
        }
        actions.extend(places.iter().filter_map(Place::made).map(Action::Created));
        *job.again.lock() = (!again.is_empty()).then_some(Spec::Unpack(again));
        Ok(())
    }

    /// zip 하나를 푼다. 푼 자리는 `places`의 끝에 넣고, 풀지 못한 것이 있으면 다시 할 것을 돌려준다.
    fn unpack_one(&self, job: &Job, order: &Unpack, places: &mut Vec<Place>) -> Result<Option<Unpack>, Flow> {
        let (mut zip, mut contents) = self.persist(job, || Zip::open(&order.zip))?;
        if let Some(Rest { left, .. }) = &order.rest {
            contents.entries.retain(|entry| left.contains(&entry.parts));
        } else {
            if contents.entries.is_empty() && contents.links == 0 && contents.refused.is_empty() {
                self.fail(job, &order.zip, AppError::other("비어 있는 압축 파일입니다"));
            }
            job.view.lock().links += contents.links;
            for (name, error) in std::mem::take(&mut contents.refused) {
                self.fail_as(job, &order.zip, name, error);
            }
        }
        let need = contents.size();
        let mut place = self.persist(job, || match platform::space(&order.dest) {
            Some(space) if space.free < need => {
                Err(AppError::new(ErrorCode::DiskFull, "풀 자리가 모자랍니다").at(&order.dest))
            }
            _ => Place::new(order, &contents),
        })?;
        let mut left = Vec::new();
        let mut is_stale = false;
        for entry in &contents.entries {
            let before = job.meter.lock().done;
            let mut tick = |done| {
                self.progress(job, before + done);
                self.checkpoint(job).is_ok()
            };
            let done = self.persist(job, || {
                // 디스크가 빠졌다가 돌아오면 전에 열어 둔 것으로는 읽을 수 없다.
                if std::mem::take(&mut is_stale) {
                    zip.reopen().inspect_err(|_| is_stale = true)?;
                }
                place.put(&mut zip, entry, order.key.as_ref(), &mut tick).inspect_err(|_| is_stale = true)
            });
            match done {
                Ok(()) => job.view.lock().files_done += u64::from(!entry.is_dir),
                Err(Flow::Failed(error)) => {
                    self.fail(job, &place.target(entry), error);
                    left.push(entry);
                }
                Err(Flow::Cancelled) => {
                    places.push(place);
                    return Err(Flow::Cancelled);
                }
            }
            if !entry.is_dir {
                self.progress(job, before + PER_FILE + entry.size);
            }
        }
        // 하나도 풀지 못했으면 빈 폴더를 남기지 않고, 다시 할 때 처음부터 한다.
        let is_empty = place.made_files.is_empty() && place.made_folders.is_empty();
        if is_empty && !left.is_empty() {
            place.clear();
            return Ok(Some(order.clone()));
        }
        place.set_times();
        let again = (!left.is_empty()).then(|| Unpack {
            files: left.iter().filter(|entry| !entry.is_dir).count() as u64,
            size: left.iter().map(|entry| entry.size).sum(),
            rest: Some(Rest {
                base: place.base.clone(),
                skip: place.skip,
                left: left.iter().map(|entry| entry.parts.clone()).collect(),
            }),
            ..order.clone()
        });
        places.push(place);
        Ok(again)
    }

    pub(super) fn run_pack(&self, job: &Arc<Job>, order: &Pack, actions: &mut Vec<Action>) -> Result<(), Flow> {
        let parcel = Parcel::gather(&order.items, &|| self.cancelled(job)).map_err(|_| Flow::Cancelled)?;
        job.view.lock().links = parcel.links;
        let sizes = parcel.items.iter().map(|item| item.size);
        let write = |to: &Path, progress: Progress| parcel.write(to, order.password.as_ref(), progress);
        self.write_zip(job, &order.dest, &order.name, sizes, write, actions)
    }

    pub(super) fn run_bundle(
        &self,
        job: &Arc<Job>,
        project: &Path,
        dest: &Path,
        extras: BundleExtras,
        actions: &mut Vec<Action>,
    ) -> Result<(), Flow> {
        let contents = match project::gather(project, &|| self.cancelled(job)) {
            Ok(contents) => contents,
            Err(error) if error.code == ErrorCode::Cancelled => return Err(Flow::Cancelled),
            Err(error) => {
                self.fail(job, project, error);
                return Ok(());
            }
        };
        let write = |to: &Path, progress: Progress| contents.write(to, extras, progress);
        self.write_zip(job, dest, &contents.file_name(), contents.sizes(extras), write, actions)
    }

    /// `dest`에 zip 하나를 만든다. `sizes`는 넣을 것 하나하나의 크기다. 읽지 못한 것이 있으면 만들지 않는다.
    fn write_zip(
        &self,
        job: &Arc<Job>,
        dest: &Path,
        name: &str,
        sizes: impl Iterator<Item = u64>,
        write: impl Fn(&Path, Progress) -> Result<Vec<(PathBuf, AppError)>>,
        actions: &mut Vec<Action>,
    ) -> Result<(), Flow> {
        // 항목마다, 그것을 넣기 시작할 때까지 끝난 몫
        let (mut starts, mut total) = (Vec::new(), 0);
        for size in sizes {
            starts.push(total);
            total += PER_FILE + size;
        }
        self.expect(job, starts.len() as u64, total);
        self.wait_turn(job)?;
        let made = self.persist(job, || {
            let mut failed = Vec::new();
            let made = transfer::create_file(dest, name, |to| {
                failed = write(to, &mut |index, read| {
                    job.view.lock().files_done = index as u64;
                    self.progress(job, starts[index] + read);
                    self.checkpoint(job).is_ok()
                })?;
                Ok(failed.is_empty())
            })?;
            Ok((made, failed))
        });
        match made {
            Ok((made, failed)) => {
                failed.into_iter().for_each(|(path, error)| self.fail(job, &path, error));
                actions.extend(made.map(Action::Created));
            }
            Err(Flow::Failed(error)) => self.fail(job, dest, error),
            Err(flow) => return Err(flow),
        }
        Ok(())
    }
}
