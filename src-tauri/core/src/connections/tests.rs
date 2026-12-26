//! 연결의 규칙을 가짜 공유 폴더로 확인한다. 가짜가 하는 일은 `platform/other.rs`에 적혀 있다.
//! Windows의 진짜 함수는 `platform/windows/tests.rs`에서 본다.

use super::*;

#[test]
fn the_kind_is_read_from_the_address() {
    let read = |text: &str| read_address(text, true).map(|a| (a.kind, a.name, a.user));
    let is = |kind, name: &str, user: Option<&str>| Some((kind, name.to_string(), user.map(String::from)));
    assert_eq!(read("sftp://192.168.0.20/home"), is(AddressKind::Sftp, "192.168.0.20", None));
    assert_eq!(read(" ftp://minji@example.com:21/a "), is(AddressKind::Ftp, "example.com", Some("minji")));
    assert_eq!(read("FTPS://example.com"), is(AddressKind::Ftp, "example.com", None));
    assert_eq!(read("https://example.com/dav"), is(AddressKind::Website, "example.com", None));
    for other in ["", "   ", r"C:\Users", "ftp://", "mailto://a", r"\\"] {
        assert_eq!(read(other), None, "{other}");
    }
    // 주소에 비밀번호를 적었어도 돌려주지 않는다.
    let address = read_address("smb://minji:secret@nas/a", true).or(read_address("sftp://minji:secret@nas/a", true));
    assert_eq!(address.unwrap().user.as_deref(), Some("minji"));
    assert_eq!(percent_decode("C%3A%5C%ED%95%9C%EA%B8%80%20100%25.lnk"), "C:\\한글 100%.lnk");
    assert_eq!(percent_decode("a%b%2"), "a%b%2");
}

#[cfg(windows)]
#[test]
fn shared_folder_addresses_are_understood_in_every_spelling() {
    let read = |text: &str, loose| read_address(text, loose).map(|a| (a.path, a.name));
    let nas = Some((r"\\nas\자료".to_string(), "자료 (nas)".to_string()));
    for text in
        [r"\\nas\자료", "//nas/자료/", "\"\\\\nas\\자료\"", "smb://nas/%EC%9E%90%EB%A3%8C", "SMB://minji@nas:445/자료"]
    {
        assert_eq!(read(text, false), nas, "{text}");
    }
    assert_eq!(read(r"nas\자료", true), nas);
    assert_eq!(read("nas/자료", true), nas);
    assert_eq!(read(r"nas\자료", false), None);
    assert_eq!(read(r"\\192.168.0.10", false).unwrap().0, r"\\192.168.0.10");
    // 이 컴퓨터의 Linux는 연결하지 않아도 열린다.
    assert_eq!(read(r"\\wsl.localhost\Ubuntu", false), None);
}

#[cfg(not(windows))]
mod with_pretend_shares {
    use super::*;
    use std::sync::{LazyLock, OnceLock};

    struct Lab {
        dir: PathBuf,
        store: Arc<Store>,
        lists: Arc<Mutex<Vec<Vec<Connection>>>>,
        connections: Connections,
    }

    /// 시험마다 다른 컴퓨터를 하나씩 쓴다.
    impl Lab {
        fn new(computer: &str) -> Self {
            Self::idle_after(computer, IDLE)
        }

        fn idle_after(computer: &str, idle: Duration) -> Self {
            static ROOT: LazyLock<tempfile::TempDir> = LazyLock::new(|| {
                let dir = tempfile::tempdir().unwrap();
                platform::pretend_shares(dir.path());
                dir
            });
            let dir = ROOT.path().join(computer);
            fs::create_dir_all(&dir).unwrap();
            let store = Arc::new(Store::in_memory().unwrap());
            let lists = Arc::new(Mutex::new(Vec::new()));
            let connections = start(&store, &lists, idle);
            Self { dir, store, lists, connections }
        }

        /// 앱을 껐다 켠 것과 같다.
        fn restart(&mut self) {
            self.connections.close();
            self.connections = start(&self.store, &self.lists, IDLE);
        }

        fn share(&self, name: &str, accounts: &str) -> String {
            let share = self.dir.join(name);
            fs::create_dir_all(share.join("사진")).unwrap();
            if !accounts.is_empty() {
                fs::write(share.join(".login"), accounts).unwrap();
            }
            paths::display(&share)
        }

        fn log(&self) -> Vec<String> {
            let text = fs::read_to_string(self.dir.parent().unwrap().join(".log")).unwrap_or_default();
            let mine = |line: &&str| {
                fs::read_dir(&self.dir)
                    .unwrap()
                    .flatten()
                    .any(|share| line.split(' ').nth(1) == Some(share.file_name().to_string_lossy().as_ref()))
            };
            text.lines().filter(mine).map(String::from).collect()
        }

        fn only(&self) -> Connection {
            let list = self.connections.list();
            assert_eq!(list.len(), 1);
            list.into_iter().next().unwrap()
        }

        fn reach(&self, path: &str) -> Result<()> {
            self.connections.reach(Path::new(path))
        }

        fn add(&self, draft: ConnectionDraft) -> Result<Connection> {
            self.connections.add(draft, &|| false)
        }

        fn edit(&self, id: i64, draft: ConnectionDraft) -> Result<Connection> {
            self.connections.edit(id, draft, &|| false)
        }

        fn log_in(&self, path: &Path, draft: LoginDraft) -> Result<()> {
            self.connections.log_in(path, draft, &|| false)
        }
    }

    fn start(store: &Arc<Store>, lists: &Arc<Mutex<Vec<Vec<Connection>>>>, idle: Duration) -> Connections {
        let lists = lists.clone();
        let watcher = Arc::new(DirWatcher::new(|_| {}));
        Connections::with(store.clone(), watcher, move |list| lists.lock().push(list), idle).unwrap()
    }

    fn login(user: &str, password: &str, save: bool) -> LoginDraft {
        let password = Some(password).filter(|p| !p.is_empty()).map(crate::secret::Secret::new);
        LoginDraft { guest: false, user: user.into(), password, save }
    }

    fn draft(address: &str, login: LoginDraft) -> ConnectionDraft {
        ConnectionDraft { address: address.into(), name: String::new(), login, read_only: true }
    }

    fn code<T: std::fmt::Debug>(result: Result<T>) -> ErrorCode {
        result.unwrap_err().code
    }

    #[test]
    fn an_address_is_registered_only_after_it_opens() {
        let lab = Lab::new("add");
        let share = lab.share("add-자료", "minji secret-1");
        assert_eq!(code(lab.add(draft(&share, login("", "", false)))), ErrorCode::LoginNeeded);
        let wrong = lab.add(draft(&share, login("minji", "oops-2", true))).unwrap_err();
        assert_eq!((wrong.code, wrong.path.as_deref()), (ErrorCode::WrongPassword, Some(share.as_str())));
        assert!(lab.connections.list().is_empty());
        assert_eq!(code(lab.add(draft(&format!("{share}2"), login("", "", false)))), ErrorCode::NotFound);

        let added = lab.add(draft(&share, login(" minji ", "secret-1", true))).unwrap();
        assert_eq!(
            (added.user.as_deref(), added.saved, added.live, added.read_only),
            (Some("minji"), true, true, true)
        );
        assert_eq!(added.space.unwrap().free, 1_200_000_000_000);
        assert_eq!(code(lab.add(draft(&share, login("minji", "secret-1", true)))), ErrorCode::AlreadyExists);
        // 비밀번호는 알림에도 오류에도 접속 기록에도 없다.
        let told = format!("{:?} {wrong:?} {:?}", lab.lists.lock(), lab.log());
        assert!(!told.contains("secret-1") && !told.contains("oops-2"), "{told}");
    }

    #[test]
    fn giving_up_while_waiting_leaves_nothing_behind() {
        let lab = Lab::new("cancel");
        let share = lab.share("cancel-자료", "minji pw");
        let key = paths::key(Path::new(&share));
        let given_up = lab.connections.add(draft(&share, login("minji", "pw", true)), &|| true);
        assert_eq!(code(given_up), ErrorCode::Cancelled);
        assert_eq!(lab.log().last().unwrap(), "disconnect cancel-자료");
        assert!(lab.connections.list().is_empty() && platform::saved_password(&key).is_none());

        let id = lab.add(draft(&share, login("minji", "pw", false))).unwrap().id;
        lab.connections.disconnect(id, &|_| false).unwrap();
        let given_up = lab.connections.log_in(Path::new(&share), login("minji", "pw", true), &|| true);
        assert_eq!(code(given_up), ErrorCode::Cancelled);
        let now = lab.only();
        assert_eq!((now.live, now.saved), (false, false));
        assert!(platform::saved_password(&key).is_none());
        let given_up = lab.connections.edit(id, draft(&share, login("minji", "pw", true)), &|| true);
        assert_eq!((code(given_up), lab.only().saved), (ErrorCode::Cancelled, false));
    }

    #[test]
    fn a_saved_connection_opens_without_asking_after_a_restart() {
        let mut lab = Lab::new("saved");
        let share = lab.share("saved-자료", "minji pw");
        lab.add(draft(&share, login("minji", "pw", true))).unwrap();
        lab.restart();
        // 켜기만 해서는 접속하지 않는다.
        assert_eq!(lab.log().last().unwrap(), "disconnect saved-자료");
        assert!(!lab.only().live);
        assert_eq!(lab.connections.peek(Path::new(&share)), Peek::Asleep);
        lab.reach(&format!("{share}/사진")).unwrap();
        lab.reach(&share).unwrap();
        assert_eq!(
            lab.log(),
            ["connect saved-자료 \"minji\" ok", "disconnect saved-자료", "connect saved-자료 \"minji\" ok"]
        );
        assert!(lab.only().live);
        assert_eq!(lab.connections.peek(Path::new(&share)), Peek::Now);
        assert_eq!(lab.connections.peek(&lab.dir.join("다른 폴더")), Peek::Stranger);
        assert_eq!(lab.connections.peek(Path::new("/tmp")), Peek::Now);
    }

    #[test]
    fn without_a_saved_password_it_asks_again_and_goes_on() {
        let mut lab = Lab::new("asked");
        let share = lab.share("asked-자료", "minji pw\nguest");
        lab.add(draft(&share, login("minji", "pw", false))).unwrap();
        lab.restart();
        let before = lab.log().len();
        let asked = lab.reach(&share).unwrap_err();
        assert_eq!((asked.code, asked.path), (ErrorCode::LoginNeeded, Some(share.clone())));
        // 비밀번호 없이 서버를 두드리지 않는다.
        assert_eq!(lab.log().len(), before);
        assert!(!lab.only().broken);
        let log_in = |user: &str, password: &str, save| lab.log_in(Path::new(&share), login(user, password, save));
        assert_eq!(code(log_in("minji", "틀림", true)), ErrorCode::WrongPassword);
        log_in("minji", "pw", true).unwrap();
        lab.reach(&share).unwrap();
        assert!(lab.only().live && lab.only().saved);
        // 손님으로 바꾸면 저장해 둔 비밀번호도 지운다.
        lab.log_in(Path::new(&share), LoginDraft { guest: true, ..login("", "", false) }).unwrap();
        let now = lab.only();
        assert_eq!((now.guest, now.user, now.saved), (true, None, false));
        assert!(platform::saved_password(&paths::key(Path::new(&share))).is_none());
    }

    #[test]
    fn a_refused_password_is_not_tried_again() {
        let mut lab = Lab::new("refused");
        let share = lab.share("refused-자료", "minji old");
        lab.add(draft(&share, login("minji", "old", true))).unwrap();
        fs::write(Path::new(&share).join(".login"), "minji new").unwrap();
        lab.restart();
        assert_eq!(code(lab.reach(&share)), ErrorCode::WrongPassword);
        let tried = lab.log().len();
        for _ in 0..3 {
            assert_eq!(code(lab.reach(&share)), ErrorCode::LoginNeeded);
        }
        assert_eq!(lab.log().len(), tried);
        // 사용자가 ‘다시 연결’을 누르면 한 번 더 해 본다.
        assert_eq!(code(lab.connections.reconnect(lab.only().id)), ErrorCode::WrongPassword);
        assert_eq!(lab.log().len(), tried + 1);
        lab.log_in(Path::new(&share), login("minji", "new", true)).unwrap();
        lab.restart();
        lab.reach(&share).unwrap();
    }

    #[test]
    fn idle_connections_are_dropped_but_not_while_files_are_moving() {
        let lab = Lab::idle_after("idle", Duration::from_millis(60));
        let share = lab.share("idle-자료", "");
        lab.add(draft(&share, login("", "", false))).unwrap();
        lab.connections.tidy(&|_| false);
        assert!(lab.only().live, "방금 쓴 연결은 끊지 않는다");
        thread::sleep(Duration::from_millis(80));
        lab.connections.tidy(&|path| path == Path::new(&share));
        assert!(lab.only().live, "옮기는 중에는 끊지 않는다");
        thread::sleep(Duration::from_millis(80));
        lab.connections.tidy(&|_| false);
        let now = lab.only();
        assert_eq!((now.live, now.broken), (false, false));
        assert_eq!(lab.log().last().unwrap(), "disconnect idle-자료");
        lab.reach(&share).unwrap();
        assert!(lab.only().live);
    }

    /// 대답하지 않는 서버는 끊는 데에도 한참 걸린다. 그동안 연결을 고치면 서로 기다리느라 앱이 멈춘 적이 있다.
    #[test]
    fn connections_can_be_changed_while_an_idle_one_is_dropped() {
        let lab = Lab::idle_after("held", Duration::ZERO);
        lab.add(draft(&lab.share("held-자료", ""), login("", "", false))).unwrap();
        let id = lab.only().id;
        thread::scope(|scope| {
            lab.connections.tidy(&|_| {
                let (told, renamed) = std::sync::mpsc::channel();
                let connections = &lab.connections;
                scope.spawn(move || told.send(connections.rename(id, "바꾼 이름").is_ok()));
                assert_eq!(renamed.recv_timeout(Duration::from_secs(10)), Ok(true));
                false
            });
        });
        assert_eq!((lab.only().name.as_str(), lab.only().live), ("바꾼 이름", false));
    }

    #[test]
    fn a_connection_that_cannot_be_reached_is_marked_until_it_opens() {
        let lab = Lab::new("broken");
        let share = lab.share("broken-자료", "");
        lab.add(draft(&share, login("", "", false))).unwrap();
        let away = lab.dir.with_file_name("broken-치움");
        fs::rename(&lab.dir, &away).unwrap();
        let path = Path::new(&share);
        let lost = lab.connections.with_login(path, || crate::listing::list(path, &|| false, &mut |_| {}));
        assert_eq!(code(lost), ErrorCode::Disconnected);
        let now = lab.only();
        assert_eq!((now.live, now.broken), (false, true));
        assert_eq!(code(lab.reach(&share)), ErrorCode::Disconnected);
        fs::rename(&away, &lab.dir).unwrap();
        lab.reach(&share).unwrap();
        assert!(!lab.only().broken);
        // 사용자가 끊은 것도 끊김이다. 쓰는 중이면 끊지 않는다.
        assert_eq!(code(lab.connections.disconnect(now.id, &|_| true)), ErrorCode::InUse);
        assert!(lab.only().live);
        lab.connections.disconnect(now.id, &|_| false).unwrap();
        assert!(lab.only().broken);
    }

    #[test]
    fn an_expired_login_is_renewed_once_with_the_saved_password() {
        let lab = Lab::new("expired");
        let share = lab.share("expired-자료", "minji pw");
        lab.add(draft(&share, login("minji", "pw", true))).unwrap();
        let mut answers = vec![Ok(7), Err(AppError::new(ErrorCode::WrongPassword, "풀림"))];
        assert_eq!(lab.connections.with_login(Path::new(&share), || answers.pop().unwrap()).unwrap(), 7);
        let mut tried = 0;
        let always: Result<()> = lab.connections.with_login(Path::new(&share), || {
            tried += 1;
            Err(AppError::new(ErrorCode::LoginNeeded, "풀림"))
        });
        assert_eq!((code(always), tried), (ErrorCode::LoginNeeded, 2));
    }

    #[test]
    fn only_the_connection_itself_is_read_only() {
        let lab = Lab::new("readonly");
        let share = lab.share("ro-자료", "");
        let id = lab.add(draft(&share, login("", "", false))).unwrap().id;
        let inside = Path::new(&share).join("사진");
        let refused = lab.connections.check_writable(&inside).unwrap_err();
        assert_eq!((refused.code, refused.path), (ErrorCode::ReadOnly, Some(share)));
        lab.connections.check_writable(&lab.dir).unwrap();
        lab.connections.set_read_only(id, false).unwrap();
        lab.connections.check_writable(&inside).unwrap();
    }

    #[test]
    fn names_and_order_are_kept_and_removing_forgets_the_password() {
        let mut lab = Lab::new("order");
        let shares = ["order-가", "order-나", "order-다"].map(|name| lab.share(name, "minji pw"));
        for share in &shares {
            lab.add(draft(share, login("minji", "pw", true))).unwrap();
        }
        let ids: Vec<i64> = lab.connections.list().iter().map(|c| c.id).collect();
        lab.connections.rename(ids[2], "  집 NAS ").unwrap();
        lab.connections.move_to(ids[2], 0).unwrap();
        lab.restart();
        let names = |lab: &Lab| lab.connections.list().into_iter().map(|c| c.name).collect::<Vec<_>>();
        assert_eq!(names(&lab), ["집 NAS", "order-가", "order-나"]);
        lab.connections.rename(ids[2], " ").unwrap();
        assert_eq!(names(&lab), ["order-다", "order-가", "order-나"]);
        lab.connections.remove(ids[0]).unwrap();
        assert_eq!(names(&lab), ["order-다", "order-나"]);
        assert!(platform::saved_password(&paths::key(Path::new(&shares[0]))).is_none());
        assert!(platform::saved_password(&paths::key(Path::new(&shares[1]))).is_some());
        assert!(!lab.connections.knows(Path::new(&shares[0])));
    }

    #[test]
    fn editing_checks_the_new_address_and_keeps_what_was_not_changed() {
        let lab = Lab::new("edit");
        let (one, two) = (lab.share("edit-하나", "minji pw\nyuna pw2"), lab.share("edit-둘", "minji pw"));
        let id = lab.add(draft(&one, login("minji", "pw", true))).unwrap().id;
        // 이름과 보기 전용만 바꾸면 다시 접속하지 않는다.
        let tried = lab.log().len();
        let renamed = ConnectionDraft { name: "집".into(), read_only: false, ..draft(&one, login("minji", "", true)) };
        let now = lab.edit(id, renamed).unwrap();
        assert_eq!((now.name.as_str(), now.read_only, now.saved, now.live), ("집", false, true, true));
        assert_eq!(lab.log().len(), tried);
        // 주소만 바꾸면 저장해 둔 비밀번호를 그대로 쓴다.
        let moved = lab.edit(id, draft(&two, login("minji", "", true))).unwrap();
        assert_eq!((moved.path.as_str(), moved.saved), (two.as_str(), true));
        assert!(platform::saved_password(&paths::key(Path::new(&one))).is_none());
        // 열리지 않으면 예전 것을 그대로 둔다.
        let other = format!("{one}-없음");
        assert_eq!(code(lab.edit(id, draft(&other, login("minji", "", true)))), ErrorCode::NotFound);
        assert_eq!(lab.only().path, two);
        // 아이디를 바꿨으면 비밀번호도 새로 적어야 한다.
        assert_eq!(code(lab.edit(id, draft(&one, login("yuna", "", true)))), ErrorCode::LoginNeeded);
        let now = lab.edit(id, draft(&one, login("yuna", "pw2", false))).unwrap();
        assert_eq!((now.user.as_deref(), now.saved), (Some("yuna"), false));
    }

    #[test]
    fn connections_to_one_shared_folder_are_hung_up_together() {
        let lab = Lab::new("twice");
        let share = lab.share("twice-자료", "");
        let outer = lab.add(draft(&share, login("", "", false))).unwrap().id;
        let inner = lab.add(draft(&format!("{share}/사진"), login("", "", false))).unwrap().id;
        assert_eq!(lab.connections.find(&Path::new(&share).join("사진/2026")).unwrap().id, inner);
        assert_eq!(lab.connections.find(&Path::new(&share).join("문서")).unwrap().id, outer);
        let hung_up = || lab.log().iter().any(|line| line.starts_with("disconnect"));
        lab.connections.disconnect(outer, &|_| false).unwrap();
        assert!(!hung_up());
        lab.connections.disconnect(inner, &|_| false).unwrap();
        assert!(hung_up());
    }

    #[test]
    fn many_requests_log_in_once() {
        static LAB: OnceLock<Lab> = OnceLock::new();
        let lab = LAB.get_or_init(|| Lab::new("together"));
        let share = lab.share("together-자료", "");
        let id = lab.add(draft(&share, login("", "", false))).unwrap().id;
        lab.connections.disconnect(id, &|_| false).unwrap();
        let tried = lab.log().len();
        let threads: Vec<_> = (0..8)
            .map(|_| {
                let share = share.clone();
                thread::spawn(move || lab.reach(&share).unwrap())
            })
            .collect();
        threads.into_iter().for_each(|thread| thread.join().unwrap());
        assert_eq!(lab.log().len(), tried + 1);
    }

    #[test]
    fn a_job_reconnects_what_was_cut_off() {
        let lab = Lab::new("resume");
        let share = lab.share("resume-자료", "");
        lab.add(draft(&share, login("", "", false))).unwrap();
        let volume = lab.connections.of(&Path::new(&share).join("사진"));
        assert!(lab.connections.alive(&volume));
        let away = lab.dir.with_file_name("resume-치움");
        fs::rename(&lab.dir, &away).unwrap();
        assert!(!lab.connections.alive(&volume));
        assert!(lab.only().broken);
        fs::rename(&away, &lab.dir).unwrap();
        assert!(lab.connections.alive(&volume));
    }
}
