//! 파일 작업 엔진을 실제 파일로 확인한다.
//!
//! 임시 폴더 바로 아래의 폴더 하나를 디스크 하나로 본다(`C`, `D`).
//! 폴더를 치워 두면 케이블을 뺀 것과 같다.

use super::*;
use crate::{
    archive::tests::{raw, zip_of, Raw},
    clean::{tests::age, Scan},
    error::ErrorCode,
    model::{
        BuildTrouble, BundleExtras, CleanKind, Cleaned, ConflictChoice, CoreEvent, Decision, Job, JobKind, JobPhase,
        KnownFolder, TidyCopy, TidyMove, TidyPlan,
    },
    paths,
    platform::{self, DataPlaces, OffLimits},
    project::{Computer, Order},
    secret::Secret,
    store::Store,
    tidy::Steps,
    watch::DirWatcher,
};
use parking_lot::Mutex;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

struct FakeDisks(PathBuf);

impl Volumes for FakeDisks {
    fn of(&self, path: &Path) -> Volume {
        let first = path.strip_prefix(&self.0).ok().and_then(|p| p.components().next());
        let root = first.map_or(self.0.clone(), |c| self.0.join(c));
        Volume { id: root.display().to_string(), root }
    }

    fn alive(&self, volume: &Volume) -> bool {
        volume.root.is_dir()
    }
}

/// 켜 두면 작업을 하다가 `함정.txt`를 만났을 때 뜻밖의 문제로 멈춘다.
struct Trap(FakeDisks, Arc<AtomicBool>);

impl Volumes for Trap {
    fn of(&self, path: &Path) -> Volume {
        let in_job = thread::current().name().is_some_and(|name| name.starts_with("job-"));
        assert!(!(in_job && path.ends_with("함정.txt") && self.1.load(Ordering::Relaxed)), "함정에 빠졌다");
        self.0.of(path)
    }

    fn alive(&self, volume: &Volume) -> bool {
        self.0.alive(volume)
    }
}

struct Lab {
    _tmp: tempfile::TempDir,
    root: PathBuf,
    engine: Arc<Engine>,
    store: Arc<Store>,
    events: Arc<Mutex<Vec<CoreEvent>>>,
}

impl Lab {
    fn new() -> Self {
        Self::with(&Arc::default())
    }

    fn with(trap: &Arc<AtomicBool>) -> Self {
        platform::private_trash();
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let root = PathBuf::from(paths::display(&root));
        for disk in ["C", "D", "E", "F"] {
            fs::create_dir(root.join(disk)).unwrap();
        }
        let store = Arc::new(Store::in_memory().unwrap());
        let events = Arc::new(Mutex::new(Vec::new()));
        let log = events.clone();
        let engine = Engine::new(
            store.clone(),
            Arc::new(Trap(FakeDisks(root.clone()), trap.clone())),
            Arc::new(DirWatcher::new(|_| {})),
            Arc::new(move |event| log.lock().push(event)),
        );
        Self { _tmp: tmp, root, engine, store, events }
    }

    fn path(&self, path: &str) -> PathBuf {
        path.split('/').fold(self.root.clone(), |dir, part| dir.join(part))
    }

    fn write(&self, path: &str, text: &str) -> PathBuf {
        let path = self.path(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    }

    fn read(&self, path: &str) -> Option<String> {
        fs::read_to_string(self.path(path)).ok()
    }

    /// 아래의 모든 파일과 폴더. 폴더는 `/`로 끝난다.
    fn tree(&self, dir: &str) -> Vec<String> {
        fn walk(base: &Path, dir: &Path, out: &mut Vec<String>) {
            for item in fs::read_dir(dir).unwrap().flatten() {
                let path = item.path();
                let name = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                if path.is_dir() {
                    out.push(format!("{name}/"));
                    walk(base, &path, out);
                } else {
                    out.push(name);
                }
            }
        }
        let base = self.path(dir);
        let mut out = Vec::new();
        walk(&base, &base, &mut out);
        out.sort();
        out
    }

    fn copy(&self, from: &[&str], to: &str) -> u64 {
        self.engine.transfer("main", Mode::Copy, from.iter().map(|p| self.path(p)).collect(), self.path(to))
    }

    fn move_(&self, from: &[&str], to: &str) -> u64 {
        self.engine.transfer("main", Mode::Move, from.iter().map(|p| self.path(p)).collect(), self.path(to))
    }

    fn until(&self, id: u64, what: &str, ready: impl Fn(&Job) -> bool) -> Job {
        let started = Instant::now();
        loop {
            let job = self.engine.jobs().into_iter().find(|j| j.id == id).unwrap();
            if ready(&job) {
                return job;
            }
            // 큰 파일을 쓰는 시험이 겹치면 느린 디스크에서는 1분도 모자란다.
            assert!(started.elapsed() < Duration::from_secs(180), "{what}: {job:?}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    /// `C/정리`를 정리한다. 자리는 그 폴더에서부터 적는다.
    fn tidy(&self, plan: &TidyPlan) -> u64 {
        self.engine.tidy("main", Steps::check_anywhere(&self.path("C/정리"), plan).unwrap())
    }

    fn done(&self, id: u64) -> Job {
        let job = self.engine.wait(id);
        assert_eq!(job.phase, JobPhase::Done);
        assert!(job.failures.is_empty(), "{:?}", job.failures);
        job
    }

    fn answer(&self, id: u64, choice: ConflictChoice) -> Job {
        let job = self.until(id, "묻기를 기다림", |j| j.phase == JobPhase::NeedsDecision);
        self.engine.decide(id, job.conflicts.iter().map(|c| Decision { id: c.id, choice }).collect());
        job
    }

    fn undo(&self) {
        let id = self.engine.undo("main").expect("되돌릴 일이 없음");
        self.done(id);
    }

    fn redo(&self) {
        let id = self.engine.redo("main").expect("다시 할 일이 없음");
        self.done(id);
    }
}

#[test]
fn copies_a_folder_with_everything_inside() {
    let lab = Lab::new();
    lab.write("C/사진/제주/1.jpg", "하나");
    lab.write("C/사진/메모.txt", "메모");
    fs::create_dir(lab.path("C/사진/빈 폴더")).unwrap();
    let old = std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    fs::File::options().write(true).open(lab.path("C/사진/메모.txt")).unwrap().set_modified(old).unwrap();

    lab.done(lab.copy(&["C/사진"], "D"));
    assert_eq!(lab.tree("D"), ["사진/", "사진/메모.txt", "사진/빈 폴더/", "사진/제주/", "사진/제주/1.jpg"]);
    assert_eq!(lab.tree("C"), lab.tree("D"));
    assert_eq!(fs::metadata(lab.path("D/사진/메모.txt")).unwrap().modified().unwrap(), old);
}

#[test]
fn moves_within_a_disk_and_to_another_disk() {
    let lab = Lab::new();
    lab.write("C/a/1.txt", "1");
    lab.write("C/b.txt", "b");
    fs::create_dir(lab.path("C/dst")).unwrap();
    lab.done(lab.move_(&["C/a", "C/b.txt"], "C/dst"));
    assert_eq!(lab.tree("C"), ["dst/", "dst/a/", "dst/a/1.txt", "dst/b.txt"]);
    lab.done(lab.move_(&["C/dst"], "D"));
    assert!(lab.tree("C").is_empty());
    assert_eq!(lab.read("D/dst/a/1.txt").unwrap(), "1");
}

#[test]
fn never_overwrites_without_asking() {
    for mode in [Mode::Copy, Mode::Move] {
        for dst in ["C/dst", "D/dst"] {
            let lab = Lab::new();
            lab.write("C/src/a.txt", "새 것");
            lab.write(&format!("{dst}/a.txt"), "예전 것");
            let id = lab.engine.transfer("main", mode, vec![lab.path("C/src/a.txt")], lab.path(dst));
            let job = lab.until(id, "묻기", |j| j.phase == JobPhase::NeedsDecision);
            assert_eq!(job.conflicts.len(), 1);
            assert!(job.conflicts[0].can_replace);
            // 답하기 전에는 아무것도 바뀌지 않는다.
            thread::sleep(Duration::from_millis(50));
            assert_eq!(lab.read(&format!("{dst}/a.txt")).unwrap(), "예전 것");
            // 답에 빠진 항목은 건너뛴다.
            lab.engine.decide(id, vec![]);
            lab.done(id);
            assert_eq!(lab.read(&format!("{dst}/a.txt")).unwrap(), "예전 것");
            assert_eq!(lab.read("C/src/a.txt").unwrap(), "새 것");
        }
    }
}

#[test]
fn replacing_keeps_the_old_file_in_the_trash_until_undo() {
    if platform::on_wine() {
        return;
    }
    for mode in [Mode::Copy, Mode::Move] {
        for dst in ["C/dst", "D/dst"] {
            let lab = Lab::new();
            lab.write("C/src/a.txt", "새 것");
            lab.write(&format!("{dst}/a.txt"), "예전 것");
            let id = lab.engine.transfer("main", mode, vec![lab.path("C/src/a.txt")], lab.path(dst));
            lab.answer(id, ConflictChoice::Replace);
            lab.done(id);
            assert_eq!(lab.read(&format!("{dst}/a.txt")).unwrap(), "새 것", "{mode:?} {dst}");
            assert_eq!(lab.read("C/src/a.txt").is_some(), mode == Mode::Copy);
            lab.undo();
            assert_eq!(lab.read(&format!("{dst}/a.txt")).unwrap(), "예전 것", "{mode:?} {dst}");
            assert_eq!(lab.read("C/src/a.txt").unwrap(), "새 것");
            lab.redo();
            assert_eq!(lab.read(&format!("{dst}/a.txt")).unwrap(), "새 것", "{mode:?} {dst}");
        }
    }
}

#[test]
fn keeping_both_picks_a_free_name() {
    let lab = Lab::new();
    lab.write("C/a.txt", "새 것");
    lab.write("D/a.txt", "1");
    lab.write("D/a (2).txt", "2");
    let id = lab.move_(&["C/a.txt"], "D");
    lab.answer(id, ConflictChoice::KeepBoth);
    lab.done(id);
    assert_eq!(lab.tree("D"), ["a (2).txt", "a (3).txt", "a.txt"]);
    assert_eq!(lab.read("D/a (3).txt").unwrap(), "새 것");
    assert_eq!(lab.read("C/a.txt"), None);
}

#[test]
fn folders_with_the_same_name_are_merged() {
    for dst in ["C/dst", "D/dst"] {
        let lab = Lab::new();
        lab.write("C/src/앨범/새 사진.jpg", "새");
        lab.write("C/src/앨범/안/깊은.jpg", "깊");
        lab.write("C/src/앨범/겹침.jpg", "원본");
        lab.write(&format!("{dst}/앨범/겹침.jpg"), "있던 것");
        lab.write(&format!("{dst}/앨범/안/있던.jpg"), "있던 것");
        let id = lab.move_(&["C/src/앨범"], dst);
        let job = lab.answer(id, ConflictChoice::Skip);
        assert_eq!(job.conflicts.len(), 1);
        lab.done(id);
        assert_eq!(
            lab.tree(dst),
            ["앨범/", "앨범/겹침.jpg", "앨범/새 사진.jpg", "앨범/안/", "앨범/안/깊은.jpg", "앨범/안/있던.jpg"]
        );
        // 건너뛴 파일만 원래 자리에 남는다.
        assert_eq!(lab.tree("C/src"), ["앨범/", "앨범/겹침.jpg"]);
        lab.undo();
        assert_eq!(lab.tree("C/src"), ["앨범/", "앨범/겹침.jpg", "앨범/새 사진.jpg", "앨범/안/", "앨범/안/깊은.jpg"]);
        assert_eq!(lab.tree(dst), ["앨범/", "앨범/겹침.jpg", "앨범/안/", "앨범/안/있던.jpg"]);
    }
}

#[test]
fn a_file_cannot_replace_a_folder() {
    let lab = Lab::new();
    lab.write("C/자료", "파일");
    lab.write("D/자료/안.txt", "폴더 안");
    let id = lab.copy(&["C/자료"], "D");
    let job = lab.answer(id, ConflictChoice::Replace);
    assert!(!job.conflicts[0].can_replace);
    lab.done(id);
    assert_eq!(lab.read("D/자료/안.txt").unwrap(), "폴더 안");
}

#[test]
fn pasting_into_the_same_folder_makes_a_copy() {
    let lab = Lab::new();
    lab.write("C/기획안.docx", "1");
    lab.done(lab.copy(&["C/기획안.docx"], "C"));
    lab.done(lab.copy(&["C/기획안.docx"], "C"));
    assert_eq!(lab.tree("C"), ["기획안 - 복사본 (2).docx", "기획안 - 복사본.docx", "기획안.docx"]);
    // 같은 자리로 옮기면 아무 일도 없다.
    lab.done(lab.move_(&["C/기획안.docx"], "C"));
    assert_eq!(lab.tree("C").len(), 3);
}

#[test]
fn same_names_from_different_folders_are_both_kept() {
    let lab = Lab::new();
    lab.write("C/x/a.txt", "x");
    lab.write("C/y/a.txt", "y");
    lab.done(lab.copy(&["C/x/a.txt", "C/y/a.txt"], "D"));
    assert_eq!(lab.tree("D"), ["a (2).txt", "a.txt"]);
}

#[test]
fn a_folder_does_not_go_into_itself() {
    let lab = Lab::new();
    lab.write("C/a/b/1.txt", "1");
    for id in [lab.move_(&["C/a"], "C/a/b"), lab.copy(&["C/a"], "C/a")] {
        let job = lab.engine.wait(id);
        assert_eq!(job.failures[0].error.code, ErrorCode::IntoItself);
    }
    assert_eq!(lab.tree("C"), ["a/", "a/b/", "a/b/1.txt"]);
}

#[test]
fn undo_and_redo_walk_back_and_forth() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    lab.write("C/a.txt", "a");
    lab.done(lab.copy(&["C/a.txt"], "D"));
    lab.done(lab.move_(&["D/a.txt"], "E"));
    let renamed = lab.engine.rename(&lab.path("E/a.txt"), "b.txt", None).unwrap();
    assert_eq!(renamed, lab.path("E/b.txt"));
    assert_eq!(lab.engine.history().undo.as_deref(), Some("이름 변경"));
    lab.undo();
    assert_eq!(lab.tree("E"), ["a.txt"]);
    lab.undo();
    assert_eq!((lab.tree("D"), lab.tree("E")), (vec!["a.txt".to_string()], vec![]));
    lab.undo();
    assert!(lab.tree("D").is_empty());
    assert_eq!(lab.engine.history().undo, None);
    lab.redo();
    lab.redo();
    lab.redo();
    assert_eq!(lab.read("E/b.txt").unwrap(), "a");
    assert_eq!(lab.engine.history().redo, None);
    // 새 일을 하면 다시 실행할 것은 사라진다.
    lab.undo();
    lab.engine.new_folder(&lab.path("C"), None).unwrap();
    assert_eq!(lab.engine.history().redo, None);
}

#[test]
fn undo_waits_for_what_was_asked_last() {
    let lab = Lab::new();
    lab.write("C/먼저.txt", "");
    lab.engine.rename(&lab.path("C/먼저.txt"), "바꿈.txt", None).unwrap();
    // 이름을 한 번 더 바꾸라고 했지만 아직 바꾸지 못했다.
    let asked = lab.engine.ask();
    let engine = lab.engine.clone();
    let undone = thread::spawn(move || {
        let _turn = engine.turn_to_undo(false).unwrap();
        engine.undo("main").unwrap()
    });
    thread::sleep(Duration::from_millis(60));
    assert_eq!(lab.engine.history().undo.as_deref(), Some("이름 변경"));
    lab.engine.rename(&lab.path("C/바꿈.txt"), "또 바꿈.txt", None).unwrap();
    drop(asked);
    lab.done(undone.join().unwrap());
    assert_eq!(lab.tree("C"), ["바꿈.txt"]);

    // 연달아 되돌리면 앞의 것이 끝난 다음에 하나씩 한다.
    drop(lab.engine.turn_to_undo(true).unwrap());
    lab.redo();
    let first = lab.engine.undo("main").unwrap();
    let turn = lab.engine.turn_to_undo(false).unwrap();
    assert_eq!(lab.engine.wait(first).phase, JobPhase::Done);
    lab.undo();
    drop(turn);
    assert_eq!(lab.tree("C"), ["먼저.txt"]);

    // 끝나지 않으면 그 앞의 일을 되돌리지 않고 알린다.
    let _asked = lab.engine.ask();
    assert!(lab.engine.turn_to_undo(false).is_err());
    assert!(lab.engine.turn_to_undo(true).is_ok());
}

#[test]
fn undo_never_overwrites_a_newer_file() {
    let lab = Lab::new();
    lab.write("C/a.txt", "옮긴 것");
    lab.done(lab.move_(&["C/a.txt"], "D"));
    lab.write("C/a.txt", "새로 생긴 것");
    let job = lab.engine.wait(lab.engine.undo("main").unwrap());
    assert_eq!(job.failures[0].error.code, ErrorCode::AlreadyExists);
    assert_eq!(lab.read("C/a.txt").unwrap(), "새로 생긴 것");
    assert_eq!(lab.read("D/a.txt").unwrap(), "옮긴 것");
}

#[test]
fn what_could_not_be_undone_can_be_tried_again() {
    let lab = Lab::new();
    for name in ["가.txt", "나.txt", "폴더/다.txt"] {
        lab.write(&format!("C/{name}"), name);
    }
    lab.done(lab.move_(&["C/가.txt", "C/나.txt", "C/폴더"], "D"));
    let blocking = lab.write("C/가.txt", "새로 생긴 것");
    let id = lab.engine.undo("main").unwrap();
    let job = lab.engine.wait(id);
    assert_eq!((job.failures.len(), job.files_done), (1, 2));
    assert_eq!(lab.tree("D"), ["가.txt"]);

    // 자리를 비우고 다시 시도하면 남은 것만 되돌린다. 되돌린 것이므로 다시 할 수 있다.
    fs::remove_file(blocking).unwrap();
    let job = lab.done(lab.engine.retry(id).unwrap());
    assert_eq!((job.kind, job.count), (JobKind::Undo, 1));
    assert_eq!(lab.read("C/가.txt").unwrap(), "가.txt");
    assert!(lab.tree("D").is_empty());
    assert!(lab.engine.history().undo.is_none());
    lab.redo();
    lab.redo();
    assert_eq!(lab.tree("D"), ["가.txt", "나.txt", "폴더/", "폴더/다.txt"]);
}

#[test]
fn a_job_that_breaks_down_ends_and_can_go_on() {
    let trap = Arc::new(AtomicBool::new(false));
    let lab = Lab::with(&trap);
    for name in ["가.txt", "함정.txt", "하.txt"] {
        lab.write(&format!("C/{name}"), name);
    }
    let all = ["C/가.txt", "C/함정.txt", "C/하.txt"];
    trap.store(true, Ordering::Relaxed);
    let id = lab.move_(&all, "D");
    let job = lab.engine.wait(id);
    assert_eq!((job.phase, job.failures.len()), (JobPhase::Cancelled, 3));
    assert!(!lab.engine.busy());
    trap.store(false, Ordering::Relaxed);
    lab.done(lab.engine.retry(id).unwrap());
    assert_eq!(lab.tree("D"), ["가.txt", "하.txt", "함정.txt"]);

    // 하나씩 되돌리다가 멈춰도 거기까지 한 것과 남은 것을 안다.
    trap.store(true, Ordering::Relaxed);
    let id = lab.engine.undo("main").unwrap();
    assert_eq!(lab.engine.wait(id).failures.len(), 1);
    assert_eq!(lab.tree("C"), ["하.txt"]);
    trap.store(false, Ordering::Relaxed);
    lab.done(lab.engine.retry(id).unwrap());
    assert_eq!(lab.tree("C"), ["가.txt", "하.txt", "함정.txt"]);
    lab.redo();
    lab.redo();
    assert!(lab.tree("C").is_empty());
}

#[test]
fn a_job_ends_even_when_the_news_cannot_be_told() {
    let lab = Lab::new();
    let engine = Engine::new(
        lab.store.clone(),
        Arc::new(FakeDisks(lab.root.clone())),
        Arc::new(DirWatcher::new(|_| {})),
        Arc::new(|event| assert!(!matches!(event, CoreEvent::Dirs(_)), "알리지 못했다")),
    );
    let file = lab.write("C/가.txt", "가");
    let job = engine.wait(engine.transfer("main", Mode::Copy, vec![file], lab.path("D")));
    assert_eq!((job.phase, engine.busy()), (JobPhase::Done, false));
    assert_eq!(lab.read("D/가.txt").unwrap(), "가");
}

#[test]
fn trashing_can_be_undone() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    lab.write("C/폴더/안.txt", "안");
    let file = lab.write("C/파일.txt", "파일");
    lab.done(lab.engine.trash("main", vec![lab.path("C/폴더"), file]));
    assert!(lab.tree("C").is_empty());
    lab.undo();
    assert_eq!(lab.tree("C"), ["파일.txt", "폴더/", "폴더/안.txt"]);
    lab.redo();
    assert!(lab.tree("C").is_empty());
}

/// 이 이름으로 바로 꺼내야, 휴지통이 가득해도 되돌리는 데 오래 걸리지 않는다.
#[test]
fn the_trash_tells_how_it_calls_what_it_took() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let file = lab.write("C/a.txt", "a");
    let id = platform::trash(&file, true).unwrap().unwrap();
    let item = platform::trash_items().unwrap().into_iter().find(|item| item.id.to_string_lossy() == *id).unwrap();
    assert!(paths::same(&item.original_path(), &file));
    assert_eq!(fs::read_to_string(platform::trash_place(&item)).unwrap(), "a");
}

#[test]
fn what_was_trashed_through_a_link_comes_back() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    lab.write("D/진짜/a.txt", "a");
    if !make_dir_link(&lab.path("D/진짜"), &lab.path("C/링크")) {
        return;
    }
    lab.done(lab.engine.trash("main", vec![lab.path("C/링크/a.txt")]));
    assert_eq!(lab.read("D/진짜/a.txt"), None);
    lab.undo();
    assert_eq!(lab.read("D/진짜/a.txt").unwrap(), "a");
}

/// 파일이 많을 때 얼마나 걸리는지 적어 둔다.
/// `cargo test -p explorer-core --lib -- --ignored --nocapture many_files`
#[test]
#[ignore = "시간을 재는 시험이라 따로 돌린다"]
fn many_files_are_handled_in_time() {
    if platform::on_wine() {
        return;
    }
    const MANY: usize = 1000;
    let lab = Lab::new();
    let files: Vec<PathBuf> = (0..MANY).map(|n| lab.write(&format!("C/가/{n:04}.txt"), "가")).collect();
    let bin = platform::trash_items().unwrap().len();
    println!("파일 {MANY}개, 휴지통에 이미 {bin}개");
    let time = |what: &str, work: &dyn Fn()| {
        let from = Instant::now();
        work();
        let took = from.elapsed();
        println!("{what}: {} ms", took.as_millis());
        assert!(took < Duration::from_secs(120), "{what}: {took:?}");
    };
    let send = |mode| lab.engine.transfer("main", mode, files.clone(), lab.path("C/나"));
    fs::create_dir(lab.path("C/나")).unwrap();
    time("옮기기", &|| drop(lab.done(send(Mode::Move))));
    time("옮긴 것 되돌리기", &|| lab.undo());
    time("복사", &|| drop(lab.done(send(Mode::Copy))));
    time("모두 바꾸며 복사", &|| {
        let id = send(Mode::Copy);
        lab.answer(id, ConflictChoice::Replace);
        lab.done(id);
    });
    time("바꾼 것 되돌리기", &|| lab.undo());
    time("휴지통으로", &|| drop(lab.done(lab.engine.trash("main", files.clone()))));
    time("휴지통에서 되돌리기", &|| lab.undo());
    time("휴지통 읽기", &|| drop(platform::trash_entries().unwrap()));
    time("압축하기", &|| drop(lab.done(pack(&lab, &["C/가"], "가.zip"))));
    time("압축 풀기", &|| drop(lab.done(unpack(&lab, &["D/가.zip"], "E"))));
    assert_eq!(lab.tree("E").len(), MANY + 1);
    time("푼 것 되돌리기", &|| lab.undo());
}

#[test]
fn deleting_reports_what_is_missing_and_removes_the_rest() {
    let lab = Lab::new();
    lab.write("C/a/1.txt", "1");
    lab.write("C/a/b/2.txt", "2");
    let id = lab.engine.delete("main", vec![lab.path("C/없음"), lab.path("C/a")]);
    let job = lab.engine.wait(id);
    assert_eq!((job.failures.len(), job.files_done), (1, 2));
    assert_eq!(job.failures[0].error.code, ErrorCode::NotFound);
    assert!(lab.tree("C").is_empty());
}

#[test]
fn a_link_is_deleted_without_its_target() {
    let lab = Lab::new();
    lab.write("C/진짜/소중한 파일.txt", "소중");
    fs::create_dir(lab.path("C/지울 폴더")).unwrap();
    if !make_dir_link(&lab.path("C/진짜"), &lab.path("C/지울 폴더/링크")) {
        return;
    }
    lab.done(lab.engine.delete("main", vec![lab.path("C/지울 폴더")]));
    assert_eq!(lab.read("C/진짜/소중한 파일.txt").unwrap(), "소중");
}

fn make_dir_link(target: &Path, link: &Path) -> bool {
    #[cfg(not(windows))]
    let made = std::os::unix::fs::symlink(target, link);
    #[cfg(windows)]
    let made = std::os::windows::fs::symlink_dir(target, link);
    made.is_ok()
}

/// 뽑았다가 다시 꽂을 수 있는 디스크
struct Removable {
    disk: PathBuf,
    /// 뽑아 둔 동안 내용이 있는 곳
    away: PathBuf,
    linked: bool,
}

impl Removable {
    /// Windows는 열린 파일이 든 폴더의 이름을 바꾸지 못하게 한다. 그래서 내용은 처음부터 다른 곳에 두고,
    /// 디스크의 자리에는 그리로 가는 연결만 둔다. 연결은 파일이 열려 있어도 없앨 수 있다.
    fn new(lab: &Lab, disk: &str) -> Self {
        let mut it = Self { disk: lab.path(disk), away: lab.path("뺀 디스크"), linked: false };
        it.unplug();
        it.linked = cfg!(windows) && it.link();
        if !it.linked {
            it.plug();
        }
        it
    }

    fn link(&self) -> bool {
        let made = Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&self.disk).arg(&self.away).output();
        made.is_ok() && self.disk.is_dir()
    }

    fn unplug(&self) {
        if self.linked { fs::remove_dir(&self.disk) } else { fs::rename(&self.disk, &self.away) }.unwrap();
    }

    fn plug(&self) {
        if self.linked {
            assert!(self.link());
        } else {
            fs::rename(&self.away, &self.disk).unwrap();
        }
    }
}

/// 멈춰 두고 볼 수 있을 만큼 큰 파일
fn big(lab: &Lab, path: &str) -> PathBuf {
    let path = lab.path(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let file = fs::File::create(&path).unwrap();
    file.set_len(600 << 20).unwrap();
    path
}

/// 큰 파일을 복사하는 도중에 디스크를 뺀다.
fn pull_while_copying(lab: &Lab, usb: &Removable, id: u64) -> Job {
    lab.until(id, "큰 파일 복사", |j| j.phase == JobPhase::Running && j.progress > 0.01);
    lab.engine.pause(id, true);
    lab.until(id, "멈춤", |j| j.phase == JobPhase::Paused);
    usb.unplug();
    lab.engine.pause(id, false);
    lab.until(id, "끊김", |j| j.phase == JobPhase::Disconnected)
}

/// 다 복사한 다음, 원본을 지워도 되는지 처음부터 다시 읽어 보는 중
fn checking_again(job: &Job) -> bool {
    job.files_done == job.files_total && job.verifying
}

#[test]
fn unplugging_a_disk_keeps_the_original_and_resumes_when_it_returns() {
    let lab = Lab::new();
    let usb = Removable::new(&lab, "D");
    big(&lab, "C/영상/강의.mp4");
    lab.write("C/영상/자막.srt", "자막");
    let id = lab.move_(&["C/영상"], "D");
    let job = pull_while_copying(&lab, &usb, id);
    assert!(job.failures.is_empty());
    assert_eq!(lab.tree("C"), ["영상/", "영상/강의.mp4", "영상/자막.srt"]);
    usb.plug();
    // 다시 읽어 보는 동안 다 끝난 것처럼 100%에 머물지 않는다.
    lab.until(id, "다시 확인", |j| checking_again(j) && j.progress < 0.9);
    lab.done(id);
    assert!(lab.tree("C").is_empty());
    assert_eq!(lab.tree("D"), ["영상/", "영상/강의.mp4", "영상/자막.srt"]);
    assert_eq!(fs::metadata(lab.path("D/영상/강의.mp4")).unwrap().len(), 600 << 20);
}

#[test]
fn copies_made_before_the_disk_was_pulled_are_checked_again() {
    let lab = Lab::new();
    let usb = Removable::new(&lab, "D");
    lab.write("C/영상/1 자막.srt", "자막");
    big(&lab, "C/영상/2 강의.mp4");
    let id = lab.move_(&["C/영상"], "D");
    assert_eq!(pull_while_copying(&lab, &usb, id).files_done, 1);
    // 디스크를 갑자기 빼면 방금 쓴 내용이 사라질 수 있다.
    fs::write(usb.away.join("영상/1 자막.srt"), "").unwrap();
    usb.plug();
    let job = lab.engine.wait(id);
    assert_eq!(job.failures.len(), 1);
    assert_eq!((job.failures[0].name.as_str(), job.failures[0].error.code), ("1 자막.srt", ErrorCode::VerifyFailed));
    assert_eq!(lab.read("C/영상/1 자막.srt").unwrap(), "자막");
    assert_eq!(lab.tree("C"), ["영상/", "영상/1 자막.srt"]);
}

#[test]
fn giving_up_while_checking_again_leaves_everything_as_it_was() {
    let lab = Lab::new();
    let usb = Removable::new(&lab, "D");
    lab.write("C/영상/1 자막.srt", "자막");
    big(&lab, "C/영상/2 강의.mp4");
    let before = lab.tree("C");
    let id = lab.move_(&["C/영상"], "D");
    pull_while_copying(&lab, &usb, id);
    usb.plug();
    lab.until(id, "다시 확인", checking_again);
    lab.engine.pause(id, true);
    assert!(checking_again(&lab.until(id, "멈춤", |j| j.phase == JobPhase::Paused)));
    lab.engine.cancel(id);
    assert_eq!(lab.engine.wait(id).phase, JobPhase::Cancelled);
    assert_eq!(lab.tree("C"), before);
    assert!(lab.tree("D").is_empty(), "{:?}", lab.tree("D"));
    assert_eq!(lab.engine.history().undo, None);
}

#[test]
fn cancelling_a_move_to_another_disk_leaves_everything_as_it_was() {
    let lab = Lab::new();
    lab.write("C/영상/1.txt", "1");
    big(&lab, "C/영상/강의.mp4");
    let before = lab.tree("C");
    let id = lab.move_(&["C/영상"], "D");
    lab.until(id, "복사 시작", |j| j.phase == JobPhase::Running && j.progress > 0.01);
    lab.engine.cancel(id);
    assert_eq!(lab.engine.wait(id).phase, JobPhase::Cancelled);
    assert_eq!(lab.tree("C"), before);
    assert!(lab.tree("D").is_empty(), "{:?}", lab.tree("D"));
    assert_eq!(lab.engine.history().undo, None);
}

#[test]
fn a_failed_file_stays_and_can_be_retried() {
    let lab = Lab::new();
    lab.write("C/묶음/1.txt", "1");
    lab.write("C/묶음/2.txt", "2");
    // 폴더가 있어야 할 자리에 파일이 있으면 그 안으로 옮길 수 없다.
    lab.write("C/묶음/안/3.txt", "3");
    let id = lab.move_(&["C/묶음"], "D");
    lab.done(id);
    lab.undo();
    assert_eq!(lab.tree("C").len(), 5);

    // 읽는 동안 사라진 파일은 실패로 모이고 나머지는 옮겨진다.
    let lab = Lab::new();
    lab.write("C/a.txt", "a");
    let id = lab.move_(&["C/a.txt", "C/b.txt"], "D");
    let job = lab.engine.wait(id);
    assert_eq!(job.failures.len(), 1);
    assert_eq!(job.failures[0].name, "b.txt");
    assert_eq!(lab.tree("D"), ["a.txt"]);
    lab.write("C/b.txt", "b");
    lab.done(lab.engine.retry(id).unwrap());
    assert_eq!(lab.tree("D"), ["a.txt", "b.txt"]);
    assert!(lab.engine.retry(id).is_none());
}

#[test]
fn work_on_the_same_disk_waits_but_other_disks_run_together() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    big(&lab, "C/1.mp4");
    big(&lab, "C/2.mp4");
    big(&lab, "E/3.mp4");
    let first = lab.copy(&["C/1.mp4"], "D");
    lab.until(first, "시작", |j| j.phase == JobPhase::Running && j.progress > 0.0);
    lab.engine.pause(first, true);
    lab.until(first, "멈춤", |j| j.phase == JobPhase::Paused);
    lab.engine.pause(first, false);
    lab.until(first, "계속", |j| j.phase == JobPhase::Running);
    let second = lab.copy(&["C/2.mp4"], "D");
    let third = lab.copy(&["E/3.mp4"], "F");
    lab.until(second, "줄 서기", |j| j.phase == JobPhase::Waiting);
    lab.until(third, "함께 진행", |j| j.phase == JobPhase::Running || j.phase == JobPhase::Done);
    // 자리만 바꾸는 이동은 기다리지 않는다.
    lab.write("C/작은.txt", "작은");
    fs::create_dir(lab.path("C/dst")).unwrap();
    lab.done(lab.move_(&["C/작은.txt"], "C/dst"));
    assert_ne!(lab.engine.jobs().iter().find(|j| j.id == second).unwrap().phase, JobPhase::Done);
    for id in [first, second, third] {
        lab.done(id);
    }
    // 겹쳐서 진행한 순간이 없어야 한다.
    for event in lab.events.lock().iter() {
        if let CoreEvent::Jobs(jobs) = event {
            let running = jobs.iter().filter(|j| [first, second].contains(&j.id) && j.phase == JobPhase::Running);
            assert!(running.count() <= 1);
        }
    }
}

#[test]
fn unfinished_files_are_never_listed_under_their_own_name() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    big(&lab, "C/강의.mp4");
    let id = lab.copy(&["C/강의.mp4"], "D");
    lab.until(id, "복사 시작", |j| j.phase == JobPhase::Running && j.progress > 0.01);
    lab.engine.pause(id, true);
    lab.until(id, "멈춤", |j| j.phase == JobPhase::Paused);
    assert_eq!(lab.read("D/강의.mp4"), None);
    let listed = crate::listing::list(&lab.path("D"), &|| false, &mut |_| {}).unwrap();
    assert!(listed.is_empty());
    assert_eq!(lab.tree("D").len(), 1);
    lab.engine.cancel(id);
    lab.engine.wait(id);
    assert!(lab.tree("D").is_empty());
}

#[test]
fn renames_check_the_new_name() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let a = lab.write("C/a.txt", "a");
    lab.write("C/b.txt", "b");
    assert_eq!(lab.engine.rename(&a, "b.txt", None).unwrap_err().code, ErrorCode::AlreadyExists);
    assert_eq!(lab.engine.rename(&a, "a:b", None).unwrap_err().code, ErrorCode::InvalidName);
    assert_eq!(lab.engine.rename(&a, "A.TXT", None).unwrap(), lab.path("C/A.TXT"));
    assert_eq!(lab.tree("C"), ["A.TXT", "b.txt"]);
}

#[test]
fn many_files_are_numbered_in_order() {
    let lab = Lab::new();
    let list: Vec<PathBuf> =
        ["사진 (2).jpg", "c.png", "사진 (1).jpg"].iter().map(|n| lab.write(&format!("C/{n}"), n)).collect();
    lab.write("C/사진 (3).png", "다른 파일");
    let renamed = lab.engine.rename_many(&list, "사진").unwrap();
    let names: Vec<_> = renamed.iter().map(|p| paths::file_name(p)).collect();
    assert_eq!(names, ["사진 (1).jpg", "사진 (2).png", "사진 (3).jpg"]);
    assert_eq!(lab.read("C/사진 (1).jpg").unwrap(), "사진 (2).jpg");
    assert_eq!(lab.read("C/사진 (3).jpg").unwrap(), "사진 (1).jpg");
    lab.undo();
    assert_eq!(lab.read("C/사진 (2).jpg").unwrap(), "사진 (2).jpg");
    assert_eq!(lab.read("C/c.png").unwrap(), "c.png");
    assert_eq!(lab.tree("C").len(), 4);
}

#[test]
fn favorites_follow_a_moved_folder_and_removal_can_be_undone() {
    let lab = Lab::new();
    fs::create_dir(lab.path("C/프로젝트")).unwrap();
    lab.store.add_favorite(&lab.path("C/프로젝트"), true, Some("일"), None).unwrap();
    lab.done(lab.move_(&["C/프로젝트"], "D"));
    let favorite = lab.store.favorites().unwrap().remove(0);
    assert_eq!((PathBuf::from(&favorite.path), favorite.name.as_str()), (lab.path("D/프로젝트"), "일"));
    lab.engine.remove_favorite(favorite.id).unwrap();
    assert!(lab.store.favorites().unwrap().is_empty());
    assert!(lab.path("D/프로젝트").is_dir());
    lab.undo();
    assert_eq!(lab.store.favorites().unwrap()[0].name, "일");
    lab.redo();
    assert!(lab.store.favorites().unwrap().is_empty());
}

#[test]
fn new_items_get_free_names() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let names = |path: PathBuf| paths::file_name(&path);
    assert_eq!(names(lab.engine.new_folder(&lab.path("C"), None).unwrap()), "새 폴더");
    assert_eq!(names(lab.engine.new_folder(&lab.path("C"), None).unwrap()), "새 폴더 (2)");
    assert_eq!(names(lab.engine.new_file(&lab.path("C"), ".txt").unwrap()), "새 텍스트 문서.txt");
    lab.undo();
    lab.undo();
    assert_eq!(lab.tree("C"), ["새 폴더/"]);
}

#[test]
fn an_undone_empty_folder_does_not_pile_up_in_the_trash() {
    let lab = Lab::new();
    let folder = lab.engine.new_folder(&lab.path("C"), None).unwrap();
    lab.undo();
    assert!(!folder.exists());
    lab.redo();
    assert!(folder.is_dir());
    if platform::on_wine() {
        return;
    }
    let trashed = || {
        let items = platform::trash_items().unwrap();
        items.into_iter().filter(|item| paths::same(&item.original_path(), &folder)).count()
    };
    assert_eq!(trashed(), 0);
    // 그사이에 넣은 것이 있으면 폴더째 휴지통에 남는다.
    lab.write("C/새 폴더/메모.txt", "메모");
    lab.undo();
    assert_eq!((folder.exists(), trashed()), (false, 1));
    lab.redo();
    assert_eq!(lab.read("C/새 폴더/메모.txt").unwrap(), "메모");
}

#[test]
fn chosen_items_go_into_a_new_folder_in_one_step() {
    let lab = Lab::new();
    lab.write("C/사진/1.jpg", "1");
    let chosen = [lab.write("C/a.txt", "겉"), lab.write("C/안/a.txt", "안"), lab.path("C/사진")];
    let before = lab.tree("C");
    let folder = lab.engine.new_folder_with(&chosen, &lab.path("C")).unwrap();
    assert_eq!(paths::file_name(&folder), "새 폴더");
    let after = ["새 폴더/", "새 폴더/a (2).txt", "새 폴더/a.txt", "새 폴더/사진/", "새 폴더/사진/1.jpg", "안/"];
    assert_eq!(lab.tree("C"), after);
    assert_eq!(lab.read("C/새 폴더/a (2).txt").unwrap(), "안");
    lab.undo();
    assert_eq!(lab.tree("C"), before);
    lab.redo();
    assert_eq!(lab.tree("C"), after);
}

#[test]
fn a_new_folder_takes_everything_chosen_or_nothing() {
    let lab = Lab::new();
    let file = lab.write("C/a.txt", "a");
    let gather = |list: &[PathBuf], dir: &str| lab.engine.new_folder_with(list, &lab.path(dir)).unwrap_err().code;
    assert_eq!(gather(&[file, lab.path("C/없음.txt")], "C"), ErrorCode::NotFound);
    lab.write("C/안/b.txt", "b");
    assert_eq!(gather(&[lab.path("C/안")], "C/안"), ErrorCode::IntoItself);
    assert_eq!(lab.tree("C"), ["a.txt", "안/", "안/b.txt"]);
    assert_eq!(lab.engine.history().undo, None);
}

#[test]
fn copied_text_becomes_a_file_named_after_the_moment() {
    let lab = Lab::new();
    let paste = |text: &str| lab.engine.new_file_with(&lab.path("C"), "글자", ".txt", text.as_bytes()).unwrap();
    let files = [paste("첫째"), paste("둘째")];
    assert_eq!(files.each_ref().map(|file| fs::read_to_string(file).unwrap()), ["첫째", "둘째"]);
    let shape = |file: &PathBuf| paths::file_name(file).replace(|c: char| c.is_ascii_digit(), "0");
    assert!(shape(&files[0]).starts_with("글자 0000-00-00 000000"), "{files:?}");
    assert_eq!(lab.tree("C").len(), 2);
    let error = lab.engine.new_file_with(&lab.path("C/없음"), "글자", ".txt", b"").unwrap_err();
    assert_eq!((error.code, error.path), (ErrorCode::NotFound, Some(paths::display(&lab.path("C/없음")))));
}

#[test]
fn restoring_from_the_trash_puts_files_back() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let file = lab.write("C/안/a.txt", "a");
    lab.done(lab.engine.trash("main", vec![file.clone()]));
    fs::remove_dir(lab.path("C/안")).unwrap();
    let item = platform::trash_items().unwrap().into_iter().find(|i| paths::same(&i.original_path(), &file)).unwrap();
    lab.done(lab.engine.restore("main", vec![item.id.to_string_lossy().into_owned()]));
    assert_eq!(lab.read("C/안/a.txt").unwrap(), "a");
}

// ── 모아 두기 ─────────────────────────────────────────────────

impl Lab {
    fn shelve(&self, list: &[&str]) -> usize {
        self.engine.shelve(&list.iter().map(|path| self.path(path)).collect::<Vec<_>>()).unwrap()
    }

    /// 담긴 것의 경로. 시험 폴더에서부터 적는다.
    fn shelf(&self) -> Vec<String> {
        let list = self.engine.shelf().into_iter();
        list.map(|e| Path::new(&e.path).strip_prefix(&self.root).unwrap().to_string_lossy().replace('\\', "/"))
            .collect()
    }
}

#[test]
fn a_shelf_from_many_folders_is_sent_in_one_step() {
    let lab = Lab::new();
    for path in ["C/가/1.txt", "C/나/2.txt", "D/다/3.txt", "C/사진/4.jpg"] {
        lab.write(path, path);
    }
    assert_eq!(lab.shelve(&["C/가/1.txt", "C/나/2.txt"]), 2);
    assert_eq!(lab.shelve(&["D/다/3.txt", "C/사진", "C/가/1.txt"]), 2);
    assert_eq!(lab.shelf(), ["C/가/1.txt", "C/나/2.txt", "D/다/3.txt", "C/사진"]);
    fs::create_dir(lab.path("C/모음")).unwrap();
    lab.done(lab.engine.send_shelf("main", Mode::Copy, lab.path("E")).unwrap());
    assert_eq!(lab.tree("E"), ["1.txt", "2.txt", "3.txt", "사진/", "사진/4.jpg"]);
    assert!(lab.shelf().is_empty());
    assert_eq!(lab.engine.send_shelf("main", Mode::Move, lab.path("E")), None);

    lab.shelve(&["C/가/1.txt", "D/다/3.txt", "C/사진"]);
    lab.done(lab.engine.send_shelf("main", Mode::Move, lab.path("C/모음")).unwrap());
    assert_eq!(lab.tree("C/모음"), ["1.txt", "3.txt", "사진/", "사진/4.jpg"]);
    if platform::on_wine() {
        return;
    }
    lab.undo();
    assert_eq!(lab.read("D/다/3.txt").unwrap(), "D/다/3.txt");
    assert!(lab.tree("C/모음").is_empty() && lab.path("C/사진/4.jpg").is_file());
}

#[test]
fn what_is_inside_a_shelved_folder_is_not_shelved_twice() {
    let lab = Lab::new();
    for path in ["C/사진/여름/1.jpg", "C/사진/2.jpg", "C/사진첩/3.jpg"] {
        lab.write(path, "");
    }
    assert_eq!(lab.shelve(&["C/사진/여름/1.jpg", "C/사진첩/3.jpg", "C/사진/2.jpg"]), 3);
    assert_eq!(lab.shelve(&["C/사진"]), 1);
    assert_eq!(lab.shelf(), ["C/사진첩/3.jpg", "C/사진"]);
    assert_eq!(lab.shelve(&["C/사진/2.jpg"]), 0);
    lab.engine.unshelve(&[lab.path("C/사진")]);
    assert_eq!(lab.shelf(), ["C/사진첩/3.jpg"]);
    assert!(lab.engine.shelve(&[lab.path("C/없음")]).is_err());
}

#[test]
fn the_shelf_follows_moved_files_and_forgets_deleted_ones() {
    let lab = Lab::new();
    for path in ["C/사진/1.jpg", "C/사진/2.jpg", "C/메모.txt"] {
        lab.write(path, "");
    }
    lab.shelve(&["C/사진/1.jpg", "C/사진/2.jpg", "C/메모.txt"]);
    lab.engine.rename(&lab.path("C/사진"), "여행", None).unwrap();
    lab.done(lab.move_(&["C/메모.txt"], "D"));
    assert_eq!(lab.shelf(), ["C/여행/1.jpg", "C/여행/2.jpg", "D/메모.txt"]);
    lab.done(lab.engine.delete("main", vec![lab.path("C/여행/1.jpg")]));
    // 앱 밖에서 지운 것은 다시 볼 때 알아본다. 들여다보면 안 되는 자리는 그대로 둔다.
    fs::remove_file(lab.path("C/여행/2.jpg")).unwrap();
    lab.engine.check_shelf(&mut |_| false);
    assert_eq!(lab.shelf(), ["C/여행/2.jpg", "D/메모.txt"]);
    lab.engine.check_shelf(&mut |_| true);
    assert_eq!(lab.shelf(), ["D/메모.txt"]);
    if platform::on_wine() {
        return;
    }
    lab.done(lab.engine.trash("main", vec![lab.path("D/메모.txt")]));
    assert!(lab.shelf().is_empty());
}

#[test]
fn what_could_not_be_sent_stays_on_the_shelf() {
    let lab = Lab::new();
    lab.write("C/a.txt", "a");
    lab.write("C/묶음/안/b.txt", "b");
    lab.shelve(&["C/a.txt", "C/묶음"]);
    // 폴더는 자기 안으로 들어갈 수 없다.
    let id = lab.engine.send_shelf("main", Mode::Move, lab.path("C/묶음/안")).unwrap();
    assert_eq!(lab.engine.wait(id).failures.len(), 1);
    assert_eq!(lab.shelf(), ["C/묶음"]);
    assert_eq!(lab.tree("C"), ["묶음/", "묶음/안/", "묶음/안/a.txt", "묶음/안/b.txt"]);

    // 묻는 동안 그만두면 처음 그대로 담겨 있다.
    lab.write("C/c.txt", "c");
    lab.write("D/c.txt", "먼저 있던 것");
    lab.shelve(&["C/c.txt"]);
    let id = lab.engine.send_shelf("main", Mode::Move, lab.path("D")).unwrap();
    lab.until(id, "묻기를 기다림", |job| job.phase == JobPhase::NeedsDecision);
    assert!(lab.shelf().is_empty());
    lab.engine.cancel(id);
    assert_eq!(lab.engine.wait(id).phase, JobPhase::Cancelled);
    assert_eq!(lab.shelf(), ["C/묶음", "C/c.txt"]);

    // 건너뛰기로 한 것은 가져오지 않기로 정한 것이라 더 묻지 않는다.
    lab.engine.unshelve(&[lab.path("C/묶음")]);
    let id = lab.engine.send_shelf("main", Mode::Move, lab.path("D")).unwrap();
    lab.done(lab.answer(id, ConflictChoice::Skip).id);
    assert!(lab.shelf().is_empty() && lab.path("C/c.txt").is_file());
}

#[test]
fn files_that_failed_leave_the_shelf_once_a_retry_works() {
    let lab = Lab::new();
    lab.write("C/a.txt", "a");
    lab.write("C/b.txt", "b");
    lab.shelve(&["C/a.txt", "C/b.txt"]);
    // 폴더가 있어야 할 자리에 파일이 있어 모두 실패한다.
    lab.write("D/자리", "");
    let id = lab.engine.send_shelf("main", Mode::Move, lab.path("D/자리")).unwrap();
    assert_eq!(lab.engine.wait(id).failures.len(), 2);
    assert_eq!(lab.shelf(), ["C/a.txt", "C/b.txt"]);
    fs::remove_file(lab.path("D/자리")).unwrap();
    fs::create_dir(lab.path("D/자리")).unwrap();
    lab.done(lab.engine.retry(id).unwrap());
    assert_eq!(lab.tree("D"), ["자리/", "자리/a.txt", "자리/b.txt"]);
    assert!(lab.shelf().is_empty());
}

#[test]
fn the_shelf_is_still_there_after_a_restart() {
    let lab = Lab::new();
    let again = || {
        let (disks, watcher) = (Arc::new(FakeDisks(lab.root.clone())), Arc::new(DirWatcher::new(|_| {})));
        Engine::new(lab.store.clone(), disks, watcher, Arc::new(|_| {})).shelf()
    };
    lab.write("C/a.txt", "a");
    lab.write("D/a.txt", "먼저 있던 것");
    lab.shelve(&["C/a.txt"]);
    assert_eq!(again(), lab.engine.shelf());
    // 가져가는 도중에 앱이 갑자기 꺼져도 잃지 않는다.
    let id = lab.engine.send_shelf("main", Mode::Move, lab.path("D")).unwrap();
    lab.until(id, "묻기를 기다림", |job| job.phase == JobPhase::NeedsDecision);
    assert_eq!(again().len(), 1);
    lab.engine.cancel(id);
    lab.engine.wait(id);
}

// ── 용량 살펴보기 ─────────────────────────────────────────────

impl Lab {
    /// `C`를 세고, 그 안의 폴더가 얼마나 차지하는지 알려 준다.
    fn count(&self) -> impl Fn(&str) -> u64 + '_ {
        self.engine.surveys.open("main", 1, crate::survey::Survey::start(self.path("C")));
        |dir| {
            let survey = self.engine.surveys.get("main", 1).unwrap();
            let view = survey.look(&self.path(dir), false, Duration::from_secs(30));
            assert!(view.done && !view.outside);
            view.bytes
        }
    }
}

#[test]
fn sizes_follow_what_is_copied_moved_and_deleted() {
    let lab = Lab::new();
    for (path, size) in [("C/사진/여름/1.jpg", 300), ("C/사진/2.jpg", 20), ("C/문서/3.txt", 4)] {
        lab.write(path, &"a".repeat(size));
    }
    let size = lab.count();
    assert_eq!((size("C"), size("C/사진")), (324, 320));
    lab.done(lab.copy(&["C/사진"], "C/문서"));
    assert_eq!((size("C"), size("C/문서"), size("C/문서/사진/여름")), (644, 324, 300));
    lab.done(lab.move_(&["C/사진/여름"], "D"));
    assert_eq!((size("C"), size("C/사진")), (344, 20));
    lab.done(lab.engine.delete("main", vec![lab.path("C/문서/사진/여름/1.jpg")]));
    assert_eq!((size("C"), size("C/문서/사진/여름")), (44, 0));
    lab.engine.rename(&lab.path("C/사진"), "여행", None).unwrap();
    assert_eq!((size("C"), size("C/여행")), (44, 20));
    if platform::on_wine() {
        return;
    }
    lab.done(lab.engine.trash("main", vec![lab.path("C/여행")]));
    assert_eq!(size("C"), 24);
    lab.undo();
    assert_eq!((size("C"), size("C/여행")), (44, 20));
}

// ── 프로젝트 ──────────────────────────────────────────────────

/// Gradle 대신 도는 스크립트. 하는 일은 같고 Windows에서만 배치 파일로 적는다.
fn script(unix: &str, windows: &str) -> String {
    if cfg!(windows) {
        format!("@echo off\r\n{}\r\n", windows.replace('\n', "\r\n"))
    } else {
        format!("#!/bin/sh\n{unix}\n")
    }
}

/// `go`라는 파일이 생길 때까지 도는 빌드
fn waiting_for_go(lab: &Lab, computer: &Computer, name: &str) -> Order {
    let unix = "echo 기다림\nwhile [ ! -e go ]; do sleep 0.02; done";
    let windows = "echo waiting\n:again\nif exist go exit /b 0\nping -n 1 127.0.0.1 >nul\ngoto again";
    computer.asks(&lab.path(name), &script(unix, windows))
}

#[test]
fn a_build_tells_what_it_made_and_leaves_the_history_alone() {
    let (lab, computer) = (Lab::new(), Computer::with_tools());
    let made = "app/build/outputs/apk/debug";
    let unix = format!("echo \"$1 $JAVA_HOME\"\nmkdir -p {made}\n: > {made}/app-debug.apk\necho 'BUILD SUCCESSFUL'");
    let dir = made.replace('/', "\\");
    let windows = format!("echo %1 %JAVA_HOME%\nmkdir {dir}\ntype nul > {dir}\\app-debug.apk\necho BUILD SUCCESSFUL");
    let order = computer.asks(&lab.path("C/가계부"), &script(&unix, &windows));
    let id = lab.engine.build("main", order.clone()).unwrap();
    let job = lab.done(id);
    assert_eq!(job.results, [paths::display(&lab.path(&format!("C/가계부/{made}/app-debug.apk")))]);
    assert_eq!((job.first_name.as_str(), job.progress), ("가계부", 1.0));
    assert_eq!(job.build.unwrap().line, "BUILD SUCCESSFUL");
    let log = lab.engine.build_log(id, 0).unwrap();
    let java = paths::display(&computer.at("jdk/17"));
    assert_eq!(log.lines, [format!("assembleDebug {java}"), "BUILD SUCCESSFUL".to_string()]);
    assert_eq!(lab.engine.build_log(id, 1).unwrap().lines, ["BUILD SUCCESSFUL"]);
    // 만든 파일은 되돌리기로 지우지 않는다. 다음 빌드에 다시 쓴다.
    assert_eq!(lab.engine.history().undo, None);
    // 다른 일을 해도 결과는 남아 있고, 같은 프로젝트를 다시 만들면 새 결과로 바뀐다.
    lab.write("C/a.txt", "a");
    lab.done(lab.copy(&["C/a.txt"], "D"));
    assert!(lab.engine.build_log(id, 0).is_some());
    let again = lab.engine.build("main", order).unwrap();
    assert!(lab.engine.build_log(id, 0).is_none());
    lab.done(again);
    lab.engine.dismiss(again);
    assert!(lab.engine.build_log(again, 0).is_none());
}

#[test]
fn the_last_line_is_told_even_when_the_tool_goes_quiet() {
    let (lab, computer) = (Lab::new(), Computer::with_tools());
    let id = lab.engine.build("main", waiting_for_go(&lab, &computer, "C/app")).unwrap();
    let has_line = |job: &Job| job.build.as_ref().is_some_and(|build| !build.line.is_empty());
    lab.until(id, "첫 줄", has_line);
    let is_told = || {
        let tells = |event: &CoreEvent| matches!(event, CoreEvent::Jobs(jobs) if jobs.iter().any(has_line));
        lab.events.lock().iter().any(tells)
    };
    let started = Instant::now();
    while !is_told() {
        assert!(started.elapsed() < Duration::from_secs(10));
        thread::sleep(Duration::from_millis(5));
    }
    lab.engine.cancel(id);
    lab.engine.wait(id);
}

#[test]
fn a_failed_build_says_why() {
    let (lab, computer) = (Lab::new(), Computer::with_tools());
    let lines = ["e: file:///app/Main.kt:3:5 Unresolved reference", "* What went wrong:", "Compilation error."];
    let unix = lines.map(|line| format!("echo '{line}'")).join("\n") + "\nexit 1";
    let windows = lines.map(|line| format!("echo {line}")).join("\n") + "\nexit /b 1";
    let order = computer.asks(&lab.path("C/app"), &script(&unix, &windows));
    let id = lab.engine.build("main", order).unwrap();
    let job = lab.engine.wait(id);
    assert_eq!((job.phase, job.failures.len()), (JobPhase::Done, 1));
    assert_eq!(job.failures[0].error.message, format!("{}\n{}", lines[0], lines[2]));
    assert_eq!(job.build.unwrap().trouble, Some(BuildTrouble::Code));
    // 다시 만들 때도 화면에서 처음부터 시킨다.
    assert!(lab.engine.retry(id).is_none());
}

#[test]
fn builds_wait_for_each_other_but_not_for_files() {
    let (lab, computer) = (Lab::new(), Computer::with_tools());
    let (first, second) = (waiting_for_go(&lab, &computer, "C/하나"), waiting_for_go(&lab, &computer, "D/둘"));
    let again = first.clone();
    let first = lab.engine.build("main", first).unwrap();
    lab.until(first, "시작", |j| j.build.as_ref().is_some_and(|build| !build.line.is_empty()));
    let second = lab.engine.build("main", second).unwrap();
    lab.until(second, "줄 서기", |j| j.phase == JobPhase::Waiting);
    assert!(lab.engine.build("main", again.clone()).is_err());
    lab.write("C/a.txt", "a");
    lab.done(lab.copy(&["C/a.txt"], "D"));
    // 그동안 한 복사는 되돌릴 수 있다.
    assert!(lab.engine.history().undo.is_some());
    lab.engine.cancel(first);
    assert_eq!(lab.engine.wait(first).phase, JobPhase::Cancelled);
    lab.write("D/둘/go", "");
    lab.done(second);
    lab.write("C/하나/go", "");
    lab.done(lab.engine.build("main", again).unwrap());
}

#[test]
fn a_project_becomes_a_zip_that_can_be_undone() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    lab.write("C/shop/package.json", "{}");
    lab.write("C/shop/node_modules/a/index.js", "x");
    lab.write("C/shop/.env", "A=1");
    lab.write("D/shop.zip", "먼저 있던 파일");
    let id = lab.engine.bundle("main", lab.path("C/shop"), lab.path("D"), BundleExtras::default());
    let job = lab.done(id);
    assert_eq!(job.results, [paths::display(&lab.path("D/shop (2).zip"))]);
    assert_eq!(job.files_total, 2);
    let listed = crate::preview::archive::list(&lab.path("D/shop (2).zip")).unwrap();
    assert_eq!(
        listed.entries.iter().map(|entry| entry.path.as_str()).collect::<Vec<_>>(),
        ["shop", "shop/package.json"]
    );
    lab.undo();
    assert_eq!(lab.tree("D"), ["shop.zip"]);
    assert_eq!(lab.read("D/shop.zip").unwrap(), "먼저 있던 파일");
}

#[test]
fn a_stopped_zip_leaves_nothing() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    lab.write("C/shop/package.json", "{}");
    big(&lab, "C/shop/강의.mp4");
    let bundle = || lab.engine.bundle("main", lab.path("C/shop"), lab.path("D"), BundleExtras::default());
    let id = bundle();
    lab.until(id, "묶기", |j| j.phase == JobPhase::Running && j.progress > 0.01);
    lab.engine.pause(id, true);
    lab.until(id, "멈춤", |j| j.phase == JobPhase::Paused);
    // 다 적기 전에는 제 이름을 갖지 않는다.
    assert!(!lab.path("D/shop.zip").exists());
    lab.engine.cancel(id);
    assert_eq!(lab.engine.wait(id).phase, JobPhase::Cancelled);
    assert!(lab.tree("D").is_empty());
    // 프로젝트가 아닌 폴더
    fs::remove_file(lab.path("C/shop/package.json")).unwrap();
    let job = lab.engine.wait(bundle());
    assert_eq!(job.failures[0].error.code, ErrorCode::Unsupported);
}

// ── 압축 ──────────────────────────────────────────────────────

fn unpack(lab: &Lab, zips: &[&str], to: &str) -> u64 {
    let of = |zip: &&str| Unpack::new(lab.path(zip), lab.path(to), &[]).unwrap();
    lab.engine.unpack("main", zips.iter().map(of).collect())
}

fn pack(lab: &Lab, items: &[&str], name: &str) -> u64 {
    let items = items.iter().map(|item| lab.path(item)).collect();
    lab.engine.pack("main", Pack { items, dest: lab.path("D"), name: name.into(), password: None })
}

fn put_zip(lab: &Lab, path: &str, items: &[Raw]) {
    lab.write(path, "");
    fs::write(lab.path(path), zip_of(items)).unwrap();
}

#[test]
fn a_zip_is_unpacked_without_scattering_or_covering() {
    let lab = Lab::new();
    lab.write("C/자료/전에 있던 것.txt", "그대로");
    lab.write("C/하나.txt", "그대로");
    put_zip(&lab, "C/폴더째.zip", &[raw("자료/", ""), raw("자료/안/깊은 글.txt", "글"), raw("자료/표.csv", "1,2")]);
    put_zip(&lab, "C/자료.zip", &[raw("a.txt", "a"), raw("b.txt", "b")]);
    put_zip(&lab, "C/한 개.zip", &[raw("하나.txt", "새것")]);
    let job = lab.done(unpack(&lab, &["C/폴더째.zip", "C/자료.zip", "C/한 개.zip"], "C"));
    let made = ["C/자료 (2)", "C/자료 (3)", "C/하나 (2).txt"].map(|path| paths::display(&lab.path(path)));
    assert_eq!(job.results, made);
    assert_eq!((job.kind, job.files_done, job.files_total), (JobKind::Unpack, 5, 5));
    assert_eq!(lab.tree("C/자료 (2)"), ["안/", "안/깊은 글.txt", "표.csv"]);
    assert_eq!(lab.tree("C/자료 (3)"), ["a.txt", "b.txt"]);
    assert_eq!(lab.read("C/하나 (2).txt").unwrap(), "새것");
    assert_eq!(lab.read("C/하나.txt").unwrap(), "그대로");
    assert_eq!(lab.tree("C/자료"), ["전에 있던 것.txt"]);
    // 압축한 날의 날짜가 그대로 남는다.
    let modified = lab.path("C/자료 (2)/표.csv").metadata().unwrap().modified().unwrap();
    assert_eq!(platform::local_time(modified), Some([2024, 5, 3, 14, 13, 20]));
    if platform::on_wine() {
        return;
    }
    lab.undo();
    assert_eq!(lab.tree("C"), ["자료.zip", "자료/", "자료/전에 있던 것.txt", "폴더째.zip", "하나.txt", "한 개.zip"]);
}

#[test]
fn what_cannot_be_unpacked_is_told_and_tried_again() {
    let lab = Lab::new();
    let good = [raw("일/하나.txt", "처음 것"), raw("일/안/둘.txt", "다음 것"), raw("../밖.txt", "x")];
    put_zip(&lab, "C/일.zip", &good);
    let whole = fs::read(lab.path("C/일.zip")).unwrap();
    let mut broken = whole.clone();
    let at = broken.windows(9).position(|part| part == "다음 것".as_bytes().split_at(9).0).unwrap();
    broken[at] ^= 0x55;
    fs::write(lab.path("C/일.zip"), broken).unwrap();
    lab.write("C/아닌 것.zip", "zip이 아니다");
    let id = unpack(&lab, &["C/아닌 것.zip", "C/일.zip"], "D");
    let job = lab.engine.wait(id);
    let failed: Vec<_> = job.failures.iter().map(|failure| failure.name.as_str()).collect();
    assert_eq!(failed, ["아닌 것.zip", "../밖.txt", "둘.txt"]);
    assert_eq!(job.failures[2].path, paths::display(&lab.path("D/일/안/둘.txt")));
    assert_eq!(lab.tree("D"), ["일/", "일/안/", "일/하나.txt"]);
    // 다시 받은 다음 다시 시도하면 풀던 자리에 마저 푼다.
    fs::write(lab.path("C/일.zip"), &whole).unwrap();
    put_zip(&lab, "C/아닌 것.zip", &[raw("맞는 것.txt", "맞다")]);
    let again = lab.engine.retry(id).unwrap();
    let job = lab.done(again);
    assert_eq!(job.results, [paths::display(&lab.path("D/맞는 것.txt"))]);
    assert_eq!(lab.tree("D"), ["맞는 것.txt", "일/", "일/안/", "일/안/둘.txt", "일/하나.txt"]);
    assert_eq!(lab.read("D/일/안/둘.txt").unwrap(), "다음 것");
}

#[test]
fn nothing_useful_in_a_zip_leaves_nothing() {
    let lab = Lab::new();
    put_zip(&lab, "C/빈 것.zip", &[]);
    put_zip(&lab, "C/밖.zip", &[raw("../a.txt", "x")]);
    put_zip(&lab, "C/못 읽는 것.zip", &[Raw { method: 97, ..raw("일/a.wav", "x") }]);
    let job = lab.engine.wait(unpack(&lab, &["C/빈 것.zip", "C/밖.zip", "C/못 읽는 것.zip"], "D"));
    assert_eq!(job.failures.len(), 3);
    assert_eq!(job.failures[0].error.message, "비어 있는 압축 파일입니다");
    assert!(job.results.is_empty() && lab.tree("D").is_empty());
    let link = Raw { made_by: 3, mode: 0o120_777, ..raw("일/바로 가는 곳", "/etc") };
    put_zip(&lab, "C/링크.zip", &[raw("일/a.txt", "x"), link]);
    let job = lab.done(unpack(&lab, &["C/링크.zip"], "D"));
    assert_eq!((job.links, lab.tree("D")), (1, vec!["일/".to_string(), "일/a.txt".to_string()]));
}

#[test]
fn names_that_collide_inside_a_zip_are_kept_apart() {
    let lab = Lab::new();
    let items =
        [raw("일/a", "파일"), raw("일/a/b.txt", "폴더 안"), raw("일/what?.txt", "하나"), raw("일/what*.txt", "둘")];
    put_zip(&lab, "C/일.zip", &items);
    lab.done(unpack(&lab, &["C/일.zip"], "D"));
    assert_eq!(lab.tree("D/일"), ["a", "a (2)/", "a (2)/b.txt", "what_ (2).txt", "what_.txt"]);
    // Windows에서는 대문자와 소문자만 다른 이름이 같은 파일이다.
    if cfg!(windows) {
        put_zip(
            &lab,
            "C/둘.zip",
            &[raw("둘/Aa.txt", "1"), raw("둘/aA.txt", "2"), raw("둘/폴더X/1", ""), raw("둘/폴더x/2", "")],
        );
        lab.done(unpack(&lab, &["C/둘.zip"], "D"));
        assert_eq!(lab.tree("D/둘"), ["Aa.txt", "aA (2).txt", "폴더X/", "폴더X/1", "폴더X/2"]);
    }
}

#[test]
fn a_locked_zip_opens_only_with_its_password() {
    let lab = Lab::new();
    lab.write("C/견적/견적서.txt", "3,000원");
    let password = Secret::new("비밀 1!");
    let order = Pack {
        items: vec![lab.path("C/견적")],
        dest: lab.path("D"),
        name: "견적.zip".into(),
        password: Some(password.clone()),
    };
    lab.done(lab.engine.pack("main", order));
    let open = |secrets: &[Secret]| Unpack::new(lab.path("D/견적.zip"), lab.path("E"), secrets);
    let error = open(&[]).err().unwrap();
    assert_eq!((error.code, &error.path), (ErrorCode::Locked, &Some(paths::display(&lab.path("D/견적.zip")))));
    let wrong = open(&[Secret::new("비밀")]).err().unwrap();
    assert_eq!((wrong.code, wrong.path), (ErrorCode::Locked, Some(paths::display(&lab.path("D/견적.zip")))));
    assert_ne!(wrong.message, error.message);
    lab.done(lab.engine.unpack("main", vec![open(&[Secret::new("비밀"), password]).unwrap()]));
    assert_eq!(lab.read("E/견적/견적서.txt").unwrap(), "3,000원");
}

#[test]
fn a_stopped_unpacking_leaves_nothing() {
    let lab = Lab::new();
    big(&lab, "C/일/강의.mp4");
    lab.write("C/일/a.txt", "작은 것");
    lab.done(pack(&lab, &["C/일"], "일.zip"));
    put_zip(&lab, "D/먼저.zip", &[raw("먼저/안/a.txt", "x"), raw("먼저/b.txt", "x")]);
    let before = lab.tree("D");
    let id = unpack(&lab, &["D/먼저.zip", "D/일.zip"], "D");
    lab.until(id, "풀기", |j| j.phase == JobPhase::Running && j.progress > 0.01);
    lab.engine.pause(id, true);
    lab.until(id, "멈춤", |j| j.phase == JobPhase::Paused);
    assert!(lab.path("D/먼저/안/a.txt").exists() && !lab.path("D/일/강의.mp4").exists());
    lab.engine.cancel(id);
    assert_eq!(lab.engine.wait(id).phase, JobPhase::Cancelled);
    assert_eq!(lab.tree("D"), before);
    // 이어서 다시 풀면 온전하다.
    lab.done(unpack(&lab, &["D/일.zip"], "E"));
    assert!(fs::read(lab.path("E/일/강의.mp4")).unwrap() == fs::read(lab.path("C/일/강의.mp4")).unwrap());
}

#[test]
fn unpacking_waits_for_a_disk_that_was_pulled_out() {
    let lab = Lab::new();
    big(&lab, "C/일/강의.mp4");
    lab.done(pack(&lab, &["C/일"], "일.zip"));
    let id = unpack(&lab, &["D/일.zip"], "E");
    lab.until(id, "풀기", |j| j.phase == JobPhase::Running && j.progress > 0.01);
    lab.engine.pause(id, true);
    lab.until(id, "멈춤", |j| j.phase == JobPhase::Paused);
    // Windows는 열어 둔 파일이 있는 폴더의 이름을 바꾸지 못하게 한다.
    if fs::rename(lab.path("E"), lab.path("치워 둔 것")).is_err() {
        lab.engine.cancel(id);
        return;
    }
    lab.engine.pause(id, false);
    lab.until(id, "끊김", |j| j.phase == JobPhase::Disconnected);
    fs::rename(lab.path("치워 둔 것"), lab.path("E")).unwrap();
    lab.done(id);
    assert_eq!(lab.tree("E"), ["일/", "일/강의.mp4"]);
    assert!(fs::read(lab.path("E/일/강의.mp4")).unwrap() == fs::read(lab.path("C/일/강의.mp4")).unwrap());
}

#[test]
fn a_zip_too_big_for_the_disk_does_not_start() {
    let lab = Lab::new();
    let items: Vec<_> =
        (0..2000).map(|n| Raw { claims: Some(u32::MAX - 1), ..raw(format!("일/{n}.bin"), "x") }).collect();
    put_zip(&lab, "C/일.zip", &items);
    let id = unpack(&lab, &["C/일.zip"], "D");
    lab.until(id, "자리 기다림", |j| j.phase == JobPhase::DiskFull);
    assert!(lab.tree("D").is_empty());
    lab.engine.cancel(id);
    assert_eq!(lab.engine.wait(id).phase, JobPhase::Cancelled);
    assert!(lab.tree("D").is_empty());
}

#[test]
fn chosen_things_become_one_zip() {
    let lab = Lab::new();
    lab.write("C/일/글.txt", "글");
    lab.write("C/일/.숨긴 것", "x");
    lab.write("C/메모.txt", "메모");
    lab.write("D/일.zip", "먼저 있던 파일");
    let job = lab.done(pack(&lab, &["C/일", "C/메모.txt"], "일.zip"));
    assert_eq!((job.kind, job.results), (JobKind::Pack, vec![paths::display(&lab.path("D/일 (2).zip"))]));
    lab.done(unpack(&lab, &["D/일 (2).zip"], "E"));
    assert_eq!(lab.tree("E/일 (2)"), ["메모.txt", "일/", "일/.숨긴 것", "일/글.txt"]);
    // 읽을 수 없는 것이 있으면 빠진 채로 만들지 않는다.
    fs::rename(lab.path("C/메모.txt"), lab.path("C/잠깐.txt")).unwrap();
    let id = pack(&lab, &["C/일", "C/메모.txt"], "둘.zip");
    let job = lab.engine.wait(id);
    assert_eq!(job.failures.iter().map(|failure| failure.name.as_str()).collect::<Vec<_>>(), ["메모.txt"]);
    assert!(!lab.path("D/둘.zip").exists());
    fs::rename(lab.path("C/잠깐.txt"), lab.path("C/메모.txt")).unwrap();
    lab.done(lab.engine.retry(id).unwrap());
    assert!(lab.path("D/둘.zip").exists());
    if platform::on_wine() {
        return;
    }
    lab.undo();
    assert_eq!(lab.tree("D"), ["일 (2).zip", "일.zip"]);
    assert_eq!(lab.read("D/일.zip").unwrap(), "먼저 있던 파일");
}

/// 인터넷에서 받은 zip에서 푼 파일도 받은 파일로 여겨야, Windows와 오피스가 열기 전에 조심한다.
#[cfg(windows)]
#[test]
fn unpacked_files_keep_the_mark_of_the_internet() {
    let lab = Lab::new();
    put_zip(&lab, "C/받은 것.zip", &[raw("일/a.exe", "x"), raw("일/b.docx", "x")]);
    if platform::set_origin(&lab.path("C/받은 것.zip"), 3).is_err() || platform::on_wine() {
        return;
    }
    lab.done(unpack(&lab, &["C/받은 것.zip"], "D"));
    for name in ["D/일/a.exe", "D/일/b.docx"] {
        assert!(platform::is_downloaded(&lab.path(name)));
        let modified = lab.path(name).metadata().unwrap().modified().unwrap();
        assert_eq!(platform::local_time(modified), Some([2024, 5, 3, 14, 13, 20]));
    }
    put_zip(&lab, "C/내 것.zip", &[raw("내 것.txt", "x")]);
    lab.done(unpack(&lab, &["C/내 것.zip"], "D"));
    assert!(!platform::is_downloaded(&lab.path("D/내 것.txt")));
}

#[test]
fn a_new_file_gets_its_name_only_when_it_is_whole() {
    let lab = Lab::new();
    let dir = lab.path("C");
    let make = |text: &str, is_whole: bool| {
        transfer::create_file(&dir, "a.zip", |to| {
            fs::write(to, text)?;
            Ok(is_whole)
        })
    };
    assert_eq!(make("하나", false).unwrap(), None);
    assert!(lab.tree("C").is_empty());
    assert_eq!(make("하나", true).unwrap(), Some(dir.join("a.zip")));
    assert_eq!(make("둘", true).unwrap(), Some(dir.join("a (2).zip")));
    assert_eq!(lab.read("C/a.zip").unwrap(), "하나");
    assert!(transfer::create_file(&dir, "b", |_| Err(crate::error::AppError::other("x"))).is_err());
    assert_eq!(lab.tree("C"), ["a (2).zip", "a.zip"]);
}

// ── 폴더 정리 ─────────────────────────────────────────────────

fn routes(list: &[(&str, &str)]) -> Vec<TidyMove> {
    list.iter().map(|(from, to)| TidyMove { from: (*from).into(), to: (*to).into() }).collect()
}

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|name| (*name).into()).collect()
}

/// 어질러진 `C/정리`와 그것을 정리하는 계획
fn messy(lab: &Lab) -> TidyPlan {
    for (name, text) in [
        ("하나.txt", "하나"),
        ("둘.txt", "둘"),
        ("영수증 5월.pdf", "영수증"),
        ("영수증 5월 (1).pdf", "영수증"),
        ("새 폴더 (2)/견적서.pdf", "견적"),
        ("새 폴더 (2)/Thumbs.db", ""),
        ("다 옮길 폴더/사진.jpg", "사진"),
        ("다 옮길 폴더/desktop.ini", ""),
        ("압축 푼 것/압축 푼 것/안쪽/읽어 주세요.txt", "글"),
        ("압축 푼 것/압축 푼 것/새 폴더/영수증 6월.pdf", "6월"),
        ("이름 없음/뜻 있음/a.txt", "a"),
    ] {
        lab.write(&format!("C/정리/{name}"), text);
    }
    for name in ["빈 폴더", "압축 푼 것/비는 곳", "압축 푼 것/압축 푼 것/빈 것"] {
        fs::create_dir(lab.path(&format!("C/정리/{name}"))).unwrap();
    }
    TidyPlan {
        copies: vec![TidyCopy { path: "영수증 5월 (1).pdf".into(), same: "영수증 5월.pdf".into() }],
        folders: names(&["영수증", "영수증/2026", "사진"]),
        moves: routes(&[
            ("영수증 5월.pdf", "영수증/2026/2026-05 영수증.pdf"),
            // 둘이 이름을 바꾼다.
            ("하나.txt", "둘.txt"),
            ("둘.txt", "하나.txt"),
            ("다 옮길 폴더/사진.jpg", "사진/사진.jpg"),
            ("새 폴더 (2)/견적서.pdf", "새 폴더 (2)/카페 견적서.pdf"),
        ]),
        // 빈 폴더가 곁에 있으면, 그것을 없앤 다음에야 폴더 하나만 남는다.
        emptied: names(&["압축 푼 것/압축 푼 것/빈 것", "압축 푼 것/비는 곳", "빈 폴더", "다 옮길 폴더"]),
        lifted: routes(&[("압축 푼 것/압축 푼 것", "압축 푼 것"), ("이름 없음/뜻 있음", "이름 없음")]),
        renames: routes(&[
            // 하나로 줄인 폴더 안에서는 자리가 달라져 있다.
            ("압축 푼 것/압축 푼 것/새 폴더", "압축 푼 것/압축 푼 것/6월"),
            ("새 폴더 (2)", "카페 하루"),
            ("이름 없음", "뜻 있음"),
        ]),
    }
}

const TIDIED: [&str; 16] = [
    "둘.txt",
    "뜻 있음/",
    "뜻 있음/a.txt",
    "사진/",
    "사진/사진.jpg",
    "압축 푼 것/",
    "압축 푼 것/6월/",
    "압축 푼 것/6월/영수증 6월.pdf",
    "압축 푼 것/안쪽/",
    "압축 푼 것/안쪽/읽어 주세요.txt",
    "영수증/",
    "영수증/2026/",
    "영수증/2026/2026-05 영수증.pdf",
    "카페 하루/",
    "카페 하루/카페 견적서.pdf",
    "하나.txt",
];

#[test]
fn a_tidy_changes_everything_at_once_and_goes_back_at_once() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let plan = messy(&lab);
    let before = lab.tree("C/정리");
    lab.done(lab.tidy(&plan));
    let tidied: Vec<String> = lab.tree("C/정리").into_iter().filter(|name| !name.ends_with("Thumbs.db")).collect();
    assert_eq!(tidied, TIDIED);
    assert_eq!(lab.read("C/정리/하나.txt").as_deref(), Some("둘"));
    assert_eq!(lab.read("C/정리/둘.txt").as_deref(), Some("하나"));
    assert_eq!(lab.engine.history().undo.as_deref(), Some("폴더 정리"));

    // 한 번에 모두 돌아오고, 다시 하면 다시 정리된다. 돌아온 것을 모두 골라 두면 어지러워서 고를 것은 알리지 않는다.
    for _ in 0..2 {
        assert!(lab.done(lab.engine.undo("main").unwrap()).results.is_empty());
        assert_eq!(lab.tree("C/정리"), before);
        assert_eq!(lab.read("C/정리/하나.txt").as_deref(), Some("하나"));
        assert!(lab.done(lab.engine.redo("main").unwrap()).results.is_empty());
        assert_eq!(lab.read("C/정리/카페 하루/카페 견적서.pdf").as_deref(), Some("견적"));
    }
    assert_eq!(lab.tree("C/정리").iter().filter(|name| !name.ends_with("Thumbs.db")).count(), TIDIED.len());
}

#[test]
fn what_is_in_the_way_of_a_tidy_is_never_overwritten() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let plan = messy(&lab);
    let steps = Steps::check_anywhere(&lab.path("C/정리"), &plan).unwrap();
    // 계획을 짠 다음에 생긴 것과 바뀐 것
    lab.write("C/정리/새 폴더 (2)/카페 견적서.pdf", "남의 것");
    lab.write("C/정리/영수증 5월 (1).pdf", "고쳐 쓴 것");
    lab.write("C/정리/빈 폴더/막 넣은 것.txt", "새것");
    let id = lab.engine.tidy("main", steps);
    let job = lab.engine.wait(id);
    assert_eq!(job.phase, JobPhase::Done);
    let failed: Vec<_> = job.failures.iter().map(|one| (one.name.as_str(), one.error.code)).collect();
    use ErrorCode::*;
    assert_eq!(failed, [("영수증 5월 (1).pdf", VerifyFailed), ("견적서.pdf", AlreadyExists)]);
    assert_eq!(lab.read("C/정리/영수증 5월 (1).pdf").as_deref(), Some("고쳐 쓴 것"));
    assert_eq!(lab.read("C/정리/빈 폴더/막 넣은 것.txt").as_deref(), Some("새것"));
    // 나머지는 끝까지 했다. 폴더의 이름은 이미 바뀌어 있다.
    assert_eq!(lab.read("C/정리/카페 하루/카페 견적서.pdf").as_deref(), Some("남의 것"));
    assert_eq!(lab.read("C/정리/카페 하루/견적서.pdf").as_deref(), Some("견적"));
    assert!(lab.path("C/정리/사진/사진.jpg").is_file());

    // 길을 비켜 주고 다시 하면 바뀐 자리에서 이어서 한다.
    fs::remove_file(lab.path("C/정리/카페 하루/카페 견적서.pdf")).unwrap();
    lab.write("C/정리/영수증 5월 (1).pdf", "영수증");
    lab.done(lab.engine.retry(id).unwrap());
    assert_eq!(lab.read("C/정리/카페 하루/카페 견적서.pdf").as_deref(), Some("견적"));
    // 남기기로 한 짝이 새 이름으로 옮겨 갔어도 찾아서 견준다.
    assert!(!lab.path("C/정리/영수증 5월 (1).pdf").exists());
    assert_eq!(lab.read("C/정리/영수증/2026/2026-05 영수증.pdf").as_deref(), Some("영수증"));
}

#[test]
fn undoing_a_tidy_keeps_what_was_added_since() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    let plan = messy(&lab);
    lab.done(lab.tidy(&plan));
    lab.write("C/정리/영수증/2026/새로 받은 것.pdf", "새것");
    lab.done(lab.engine.undo("main").unwrap());
    assert_eq!(lab.read("C/정리/영수증/2026/새로 받은 것.pdf").as_deref(), Some("새것"));
    assert_eq!(lab.read("C/정리/영수증 5월.pdf").as_deref(), Some("영수증"));
    assert!(!lab.path("C/정리/사진").exists());
}

#[test]
fn a_file_that_cannot_step_aside_leaves_the_swap_undone() {
    let lab = Lab::new();
    lab.write("C/정리/가.txt", "가");
    lab.write("C/정리/나.txt", "나");
    let plan = TidyPlan { moves: routes(&[("가.txt", "나.txt"), ("나.txt", "가.txt")]), ..Default::default() };
    let steps = Steps::check_anywhere(&lab.path("C/정리"), &plan).unwrap();
    fs::remove_file(lab.path("C/정리/가.txt")).unwrap();
    let job = lab.engine.wait(lab.engine.tidy("main", steps));
    assert_eq!(job.failures.len(), 1);
    assert_eq!(lab.tree("C/정리"), ["가.txt"]);
    assert_eq!(lab.read("C/정리/가.txt").as_deref(), Some("나"));
}

// ── 디스크 정리 ───────────────────────────────────────────────

impl Lab {
    /// `C`를 다운로드 폴더와 앱의 캐시가 있는 디스크로 보고 끝까지 찾는다.
    fn scan(&self) -> Arc<Scan> {
        let place = |name: &str| self.path(&format!("C/minji/{name}"));
        let folder = |dir: &str, name: &str| KnownFolder { path: paths::display(&place(dir)), name: name.into() };
        let data = DataPlaces {
            temp: place("Temp"),
            local: place("Local"),
            roaming: place("Roaming"),
            profile: self.path("C/minji"),
        };
        let off = OffLimits { closed: vec![place("Temp"), place("Local"), place("Roaming")], bare: Vec::new() };
        let folders = vec![folder("Downloads", "다운로드"), folder("Documents", "문서")];
        let scan = Scan::start_within(self.path("C"), Some(data), folders, off);
        scan.finished();
        Arc::new(scan)
    }

    /// 화면에 보이는 이름으로 골라 정리한다.
    fn clean(&self, scan: &Arc<Scan>, names: &[&str]) -> Job {
        let ids: Vec<u32> =
            scan.finished().items.iter().filter(|item| names.contains(&&*item.name)).map(|item| item.id).collect();
        assert_eq!(ids.len(), names.len());
        self.engine.wait(self.engine.clean("main", scan.clone(), ids))
    }
}

/// 캐시와 다 쓴 설치 파일이 있는 디스크
fn cluttered(lab: &Lab) {
    lab.write("C/minji/Local/Google/Chrome/User Data/Default/Cache/Cache_Data/data_1", "캐시");
    lab.write("C/minji/Local/Google/Chrome/User Data/Default/Cache/Cache_Data/f_000001", "캐시");
    lab.write("C/minji/Local/Google/Chrome/User Data/Default/History", "방문 기록");
    lab.write("C/minji/Local/CrashDumps/a.dmp", "기록");
    lab.write("C/minji/Temp/a.tmp", "임시");
    lab.write("C/minji/Temp/b/c.tmp", "임시");
    lab.write("C/minji/Downloads/setup.exe", "설치");
    lab.write("C/minji/Downloads/프로그램.msi", "설치");
    lab.write("C/minji/Documents/보고서.txt", "보고서");
    age(&lab.path("C/minji"), 200);
}

#[test]
fn cleaning_wipes_caches_and_puts_own_files_in_the_trash() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    cluttered(&lab);
    let scan = lab.scan();
    let job = lab.clean(&scan, &["Chrome", "b", "setup.exe"]);
    assert_eq!(job.phase, JobPhase::Done);
    assert!(job.failures.is_empty(), "{:?}", job.failures);
    let size = |text: &str| text.len() as u64;
    let freed = size("캐시") * 2 + size("임시");
    assert_eq!(job.cleaned, Some(Cleaned { freed, moved: 1, moved_bytes: size("설치"), left: 0 }));
    let files = |lab: &Lab| {
        let tree = lab.tree("C/minji").into_iter();
        tree.filter(|name| !name.ends_with('/') && !name.ends_with("desktop.ini")).collect::<Vec<_>>()
    };
    let left = [
        "Documents/보고서.txt",
        "Downloads/프로그램.msi",
        "Local/CrashDumps/a.dmp",
        "Local/Google/Chrome/User Data/Default/History",
        "Temp/a.tmp",
    ];
    assert_eq!(files(&lab), left);

    // 화면은 새로 찾지 않아도 없어진 것을 안다.
    let names = || {
        let mut names: Vec<_> = scan.finished().items.into_iter().map(|item| item.name).collect();
        names.sort();
        names
    };
    assert_eq!(names(), ["a.tmp", "멈춘 프로그램의 기록", "프로그램.msi"]);

    // 되돌리면 내 파일만 돌아온다.
    assert_eq!(lab.engine.history().undo.as_deref(), Some("디스크 정리"));
    lab.done(lab.engine.undo("main").unwrap());
    assert_eq!(lab.read("C/minji/Downloads/setup.exe").as_deref(), Some("설치"));
    assert!(!lab.path("C/minji/Temp/b").exists());
    scan.recheck();
    assert_eq!(names(), ["a.tmp", "setup.exe", "멈춘 프로그램의 기록", "프로그램.msi"]);
}

#[test]
fn only_what_was_shown_can_be_cleaned() {
    let lab = Lab::new();
    cluttered(&lab);
    let before = lab.tree("C/minji");
    let scan = lab.scan();
    let job = lab.engine.wait(lab.engine.clean("main", scan.clone(), vec![999, u32::MAX]));
    assert_eq!((job.phase, job.cleaned), (JobPhase::Done, Some(Cleaned::default())));
    assert_eq!(lab.tree("C/minji"), before);
    assert_eq!(lab.engine.history().undo, None);
}

#[test]
fn own_files_that_changed_since_the_look_are_left() {
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    cluttered(&lab);
    let big = "똑같은 내용".repeat(100_000);
    lab.write("C/minji/Documents/여행.txt", &big);
    lab.write("C/minji/Downloads/여행.txt", &big);
    lab.write("C/minji/Documents/바다.txt", &big.replace('똑', "콕"));
    lab.write("C/minji/Downloads/바다.txt", &big.replace('똑', "콕"));
    age(&lab.path("C/minji"), 200);
    let scan = lab.scan();
    let copies: Vec<_> = scan.finished().items.into_iter().filter(|item| item.kind == CleanKind::Copy).collect();
    assert_eq!(copies.len(), 2);

    // 하나는 그사이에 고쳐 썼고, 하나는 남겨 둘 짝이 달라졌다.
    lab.write("C/minji/Downloads/setup.exe", "새로 받음");
    lab.write("C/minji/Documents/바다.txt", &big.replace('내', "네"));
    let job = lab.clean(&scan, &["setup.exe", "프로그램.msi", "여행.txt", "바다.txt"]);
    let mut failed: Vec<_> = job.failures.iter().map(|one| (one.name.as_str(), one.error.code)).collect();
    failed.sort_by_key(|one| one.0);
    assert_eq!(failed, [("setup.exe", ErrorCode::VerifyFailed), ("바다.txt", ErrorCode::VerifyFailed)]);
    assert_eq!(lab.read("C/minji/Downloads/setup.exe").as_deref(), Some("새로 받음"));
    assert!(lab.path("C/minji/Downloads/바다.txt").is_file());
    assert!(!lab.path("C/minji/Downloads/여행.txt").exists() && lab.path("C/minji/Documents/여행.txt").is_file());
    assert_eq!(job.cleaned.unwrap().moved, 2);
}

/// 켜져 있는 프로그램의 것을 반쯤 지우면 그 프로그램이 망가진다. 하나라도 쓰고 있으면 통째로 둔다.
#[test]
fn a_cache_someone_uses_is_left_whole() {
    #[cfg(windows)]
    if platform::on_wine() {
        return;
    }
    let lab = Lab::new();
    cluttered(&lab);
    let scan = lab.scan();
    let cache = "C/minji/Local/Google/Chrome/User Data/Default/Cache";
    // 앞의 것은 크롬이 늘 열어 두는 파일이라 알고, 뒤의 것은 Windows가 폴더의 이름을 바꿔 주지 않아서 안다.
    let held = [("data_1", "a.tmp"), ("f_000001", "b")];
    for (name, other) in &held[..if cfg!(windows) { 2 } else { 1 }] {
        // Windows에서도 다른 프로그램이 지울 수 있게 열린다. 크롬이 그렇게 연다.
        let open = fs::File::open(lab.path(&format!("{cache}/Cache_Data/{name}"))).unwrap();
        let job = lab.clean(&scan, &["Chrome", other]);
        let size = "임시".len() as u64;
        assert_eq!(job.cleaned, Some(Cleaned { freed: size, left: 2, ..Cleaned::default() }), "{name}");
        assert!(job.failures.is_empty());
        assert_eq!(lab.tree(cache), ["Cache_Data/", "Cache_Data/data_1", "Cache_Data/f_000001"]);
        drop(open);
    }
    assert_eq!(lab.clean(&scan, &["Chrome"]).cleaned.unwrap().left, 0);
    assert!(!lab.path(cache).exists());
}

/// 멈추면 지운 데까지만 지워지고, 남은 것은 남은 만큼으로 다시 재어 보인다.
#[test]
fn cleaning_can_be_stopped_and_says_what_is_left() {
    let lab = Lab::new();
    cluttered(&lab);
    for i in 0..3000 {
        lab.write(&format!("C/minji/Temp/모음 {}/{i}.tmp", i % 3), "임시");
    }
    age(&lab.path("C/minji/Temp"), 200);
    let scan = lab.scan();
    let found = || {
        let items = scan.finished().items.into_iter();
        items.filter(|item| item.name.starts_with("모음")).map(|item| (item.id, item.files)).collect::<Vec<_>>()
    };
    let count = || found().iter().map(|(_, files)| files).sum::<u32>();
    assert_eq!(count(), 3000);
    let ids = found().into_iter().map(|(id, _)| id).collect();
    let id = lab.engine.clean("main", scan.clone(), ids);
    lab.until(id, "지우기 시작", |job| job.files_done > 0);
    lab.engine.cancel(id);
    let job = lab.engine.wait(id);
    let left = lab.tree("C/minji/Temp").iter().filter(|path| path.contains("모음") && path.ends_with(".tmp")).count();
    assert_eq!(count(), left as u32);
    if job.phase == JobPhase::Cancelled {
        assert_eq!(job.cleaned.unwrap().freed, (3000 - left as u64) * "임시".len() as u64);
    } else {
        assert_eq!(left, 0);
    }
    assert!(lab.path("C/minji/Documents/보고서.txt").exists());
}

/// Windows에서는 버린 때를 마음대로 적을 수 없다.
#[cfg(not(windows))]
#[test]
fn what_was_thrown_away_long_ago_is_emptied_and_the_rest_stays() {
    let lab = Lab::new();
    let trash = platform::private_trash().join("Trash");
    let throw = |name: &str, date: &str| {
        fs::create_dir_all(trash.join("info")).unwrap();
        fs::create_dir_all(trash.join("files").join(name)).unwrap();
        fs::write(trash.join("files").join(name).join("안.txt"), "버린 것").unwrap();
        let info = format!("[Trash Info]\nPath=/tmp/{name}\nDeletionDate={date}T10:00:00\n");
        fs::write(trash.join("info").join(format!("{name}.trashinfo")), info).unwrap();
    };
    throw("오래된 폴더", "2020-01-02");
    throw("요즘 폴더", "2099-01-02");
    let scan =
        Arc::new(Scan::start_within(platform::private_trash().to_path_buf(), None, Vec::new(), OffLimits::default()));
    let old = scan.finished().items.into_iter().find(|item| item.name == "버린 지 30일이 지난 것").unwrap();
    assert_eq!((old.kind, old.bytes, old.files, old.suggested), (CleanKind::Trash, 10, 1, true));
    let job = lab.clean(&scan, &["버린 지 30일이 지난 것"]);
    assert_eq!(job.cleaned, Some(Cleaned { freed: 10, ..Cleaned::default() }));
    let is_there = |name: &str| trash.join("files").join(name).exists();
    assert_eq!((is_there("오래된 폴더"), is_there("요즘 폴더")), (false, true));
    assert!(scan.finished().items.iter().all(|item| item.name != "버린 지 30일이 지난 것"));
}
