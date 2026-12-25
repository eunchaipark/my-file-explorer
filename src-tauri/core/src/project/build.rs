//! 앱 프로젝트를 APK나 스토어용 묶음으로 만든다.
//!
//! 실행하는 명령은 모두 여기에서 정한다. 화면은 폴더와 만들 것(`BuildGoal`)만 고를 수 있다.

use super::{
    properties, recognize, run, text,
    tools::{gradle_version, JavaRange, Places},
    GRADLEW,
};
use crate::{
    error::{AppError, Result},
    listing::millis,
    model::{BuildCaution, BuildGoal, BuildLog, BuildNeeds, BuildPlan, BuildTrouble, Project, ProjectKind},
    paths, platform,
    store::Store,
};
use std::{
    collections::VecDeque,
    fs::{self, File},
    io::{BufReader, Read},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime},
};

/// 무엇을 어디에서 어떻게 실행할지 다 정한 빌드
#[derive(Clone)]
pub struct Order {
    pub project: Project,
    pub goal: BuildGoal,
    /// 명령을 실행할 폴더
    pub folder: PathBuf,
    /// 사용자에게 보여 주고 허락받는 명령
    pub command: String,
    /// 먼저 갖춰야 하는 것. 있으면 빌드하지 않는다
    pub needs: Option<BuildNeeds>,
    program: PathBuf,
    args: Vec<&'static str>,
    env: Vec<(&'static str, PathBuf)>,
    path: Option<String>,
}

impl Order {
    pub fn new(dir: &Path, goal: BuildGoal) -> Result<Self> {
        Self::with(dir, goal, &Places::here())
    }

    fn with(dir: &Path, goal: BuildGoal, places: &Places) -> Result<Self> {
        let project = recognize(dir).filter(|project| project.goals.contains(&goal));
        let project =
            project.ok_or_else(|| AppError::unsupported("앱으로 만들 수 있는 프로젝트가 아닙니다").at(dir))?;
        Ok(match project.kind {
            ProjectKind::Flutter => Self::flutter(project, goal, places),
            _ => Self::gradle(project, goal, places),
        })
    }

    fn flutter(project: Project, goal: BuildGoal, places: &Places) -> Self {
        let root = PathBuf::from(&project.path);
        let args = match goal {
            BuildGoal::TestApk => vec!["build", "apk", "--debug"],
            BuildGoal::ReleaseApk => vec!["build", "apk", "--release"],
            BuildGoal::StoreBundle => vec!["build", "appbundle", "--release"],
        };
        let program = places.flutter(&root);
        let needs = match program {
            None => Some(BuildNeeds::Flutter),
            Some(_) => plain_path(&root.join("android")),
        };
        let program = program.unwrap_or_else(|| PathBuf::from("flutter"));
        let command = shown(&paths::display(&program), &args);
        let path = places.path.clone();
        Self { project, goal, folder: root, command, needs, program, args, env: Vec::new(), path }
    }

    fn gradle(project: Project, goal: BuildGoal, places: &Places) -> Self {
        let root = PathBuf::from(&project.path);
        let is_native = project.kind == ProjectKind::Android;
        let folder = if is_native { root.clone() } else { root.join("android") };
        let task = match goal {
            BuildGoal::TestApk => "assembleDebug",
            BuildGoal::ReleaseApk => "assembleRelease",
            BuildGoal::StoreBundle => "bundleRelease",
        };
        // 다음 빌드를 기다리며 남는 프로그램이 폴더를 붙잡고 있지 않게 한다.
        let args = vec![task, "--no-daemon", "--console=plain"];
        let (gradle, numbers) = gradle_version(&folder).unzip();
        let range = JavaRange::of(numbers);
        let (java, sdk) = (places.java(range), places.android_sdk(&folder));
        let missing = if is_native { None } else { libraries(&root) };
        let needs = plain_path(&folder).or(missing).or_else(|| {
            let (gradle, JavaRange { from, to }) = (gradle.unwrap_or_default(), range);
            java.as_ref().err().map(|found| BuildNeeds::Java { gradle, from, to, found: found.clone() })
        });
        let needs = needs.or_else(|| sdk.is_none().then_some(BuildNeeds::AndroidSdk));
        // SDK를 적는 옛 이름과 새 이름이 서로 다른 곳을 가리키면 빌드 도구가 멈춘다.
        let sdk = sdk.iter().flat_map(|dir| ["ANDROID_HOME", "ANDROID_SDK_ROOT"].map(|name| (name, dir.clone())));
        let env = java.into_iter().map(|home| ("JAVA_HOME", home)).chain(sdk).collect();
        let (program, command, path) = (folder.join(GRADLEW), shown(GRADLEW, &args), places.path.clone());
        Self { project, goal, folder, command, needs, program, args, env, path }
    }

    pub fn plan(&self, store: &Store) -> Result<BuildPlan> {
        Ok(BuildPlan {
            project: self.project.clone(),
            goal: self.goal,
            folder: paths::display(&self.folder),
            command: self.command.clone(),
            allowed: self.is_allowed(store)?,
            downloaded: self.is_downloaded(),
            needs: self.needs.clone(),
        })
    }

    /// 이 프로젝트에서 이 명령을 실행해도 된다고 했는지. 같은 자리에 다른 프로젝트를 새로 받아 두었으면 다시 묻는다.
    pub fn is_allowed(&self, store: &Store) -> Result<bool> {
        store.is_build_allowed(Path::new(&self.project.path), self.created(), &self.command)
    }

    pub fn allow(&self, store: &Store) -> Result<()> {
        store.allow_build(Path::new(&self.project.path), self.created(), &self.command)
    }

    fn created(&self) -> i64 {
        millis(fs::metadata(&self.project.path).and_then(|meta| meta.created()))
    }

    /// 인터넷에서 받은 프로젝트인지. 압축을 푼 파일에도 받은 곳이 적혀 있다.
    fn is_downloaded(&self) -> bool {
        const TOLD: [&str; 5] = [GRADLEW, "settings.gradle", "settings.gradle.kts", "package.json", "pubspec.yaml"];
        let folders = [Path::new(&self.project.path), &self.folder];
        folders.iter().any(|dir| TOLD.iter().any(|name| platform::is_downloaded(&dir.join(name))))
    }

    /// 명령을 실행하고, 잘 끝났으면 참을 돌려준다.
    pub fn run(&self, cancelled: &dyn Fn() -> bool, on_line: &mut dyn FnMut(String)) -> Result<bool> {
        let mut command = Command::new(&self.program);
        command.args(&self.args).current_dir(&self.folder).env("NO_COLOR", "1");
        command.envs(self.env.iter().map(|(name, path)| (name, paths::display(path))));
        command.envs(self.path.iter().map(|path| ("PATH", path)));
        run::run(&mut command, cancelled, on_line).map_err(|error| error.at(&self.program))
    }

    /// 만들어진 파일. 바뀐 것이 없어 다시 만들지 않았으면 전에 만든 것을 돌려준다.
    pub fn outputs(&self, since: SystemTime) -> Vec<PathBuf> {
        let is_bundle = self.goal == BuildGoal::StoreBundle;
        let variant = if self.goal == BuildGoal::TestApk { "debug" } else { "release" };
        let places = match self.project.kind {
            // Flutter는 다 만든 것을 한곳에 모아 준다.
            ProjectKind::Flutter => {
                let kind = if is_bundle { "bundle" } else { "flutter-apk" };
                vec![["build", "app", "outputs", kind].iter().fold(self.folder.clone(), |dir, name| dir.join(name))]
            }
            _ => {
                let kind = if is_bundle { "bundle" } else { "apk" };
                let place = |module: PathBuf| module.join("build").join("outputs").join(kind);
                folders(&self.folder, 2).into_iter().map(place).collect()
            }
        };
        let extension = if is_bundle { "aab" } else { "apk" };
        let mut found = Vec::new();
        for file in places.iter().flat_map(|place| folders(place, 3)).flat_map(|dir| files(&dir)) {
            let name = paths::file_name(&file).to_lowercase();
            // 이름을 따로 정해 둔 프로젝트도 있어서 들어 있는 폴더도 본다.
            let dir = file.parent().map(paths::file_name).unwrap_or_default().to_lowercase();
            let fits = name.contains(variant) || dir.ends_with(variant);
            if fits && paths::split_name(&name, false).1 == format!(".{extension}") {
                let modified = file.metadata().and_then(|meta| meta.modified()).unwrap_or(SystemTime::UNIX_EPOCH);
                found.push((file, modified));
            }
        }
        // 파일의 시각을 2초 단위로 적는 디스크가 있다.
        let since = since - Duration::from_secs(2);
        let any_new = found.iter().any(|(_, modified)| *modified >= since);
        let mut files: Vec<PathBuf> =
            found.into_iter().filter(|(_, modified)| !any_new || *modified >= since).map(|(file, _)| file).collect();
        files.sort();
        files
    }

    /// 만든 파일을 쓰기 전에 알려 줄 것. 스토어에 올린 다음에야 알게 되는 일을 미리 알린다.
    pub fn caution(&self, files: &[PathBuf]) -> Option<BuildCaution> {
        let is_unsigned = |file: &PathBuf| paths::file_name(file).to_lowercase().contains("-unsigned");
        match self.goal {
            BuildGoal::TestApk => {
                (self.project.kind == ProjectKind::ReactNative && !files.is_empty()).then_some(BuildCaution::DevServer)
            }
            BuildGoal::ReleaseApk => files.iter().any(is_unsigned).then_some(BuildCaution::Unsigned),
            BuildGoal::StoreBundle => files.iter().find_map(|file| signature(file).unwrap_or(None)),
        }
    }
}

/// 화면에 보일 명령. 빈칸이 든 경로는 따옴표로 묶는다.
fn shown(program: &str, args: &[&str]) -> String {
    let program = if program.contains(' ') { format!("\"{program}\"") } else { program.to_string() };
    [&[program.as_str()], args].concat().join(" ")
}

/// Windows의 Android 빌드 도구는 프로젝트의 경로에 한글이 있으면 빌드를 시작하지 않는다. 그래도 하겠다고 적어 둔 프로젝트는 둔다.
fn plain_path(gradle: &Path) -> Option<BuildNeeds> {
    let home = std::env::home_dir().unwrap_or_default().join(".gradle");
    (cfg!(windows) && needs_plain_path(gradle, &home)).then_some(BuildNeeds::PlainPath)
}

fn needs_plain_path(gradle: &Path, home: &Path) -> bool {
    let waived = |dir: &Path| {
        let settings = properties(&text(&dir.join("gradle.properties")));
        settings.get("android.overridePathCheck").is_some_and(|value| value.eq_ignore_ascii_case("true"))
    };
    !paths::display(gradle).is_ascii() && !waived(gradle) && !waived(home)
}

/// React Native 프로젝트는 라이브러리를 내려받아야 빌드된다. 여러 프로젝트가 함께 쓰면 위쪽 폴더에 있기도 하다.
fn libraries(root: &Path) -> Option<BuildNeeds> {
    if root.ancestors().any(|dir| dir.join("node_modules/react-native").is_dir()) {
        return None;
    }
    let by_lock = [
        ("yarn.lock", "yarn install"),
        ("pnpm-lock.yaml", "pnpm install"),
        ("bun.lock", "bun install"),
        ("bun.lockb", "bun install"),
    ];
    let command =
        by_lock.iter().find(|(lock, _)| root.join(lock).is_file()).map_or("npm install", |(_, command)| command);
    Some(BuildNeeds::Libraries { command: command.to_string() })
}

/// 폴더와 그 아래 `depth`단계까지의 폴더. 빌드와 상관없이 큰 폴더는 보지 않는다.
fn folders(dir: &Path, depth: u32) -> Vec<PathBuf> {
    const SKIPPED: [&str; 5] = ["node_modules", "src", "build", "gradle", "androidTest"];
    let mut found = vec![dir.to_path_buf()];
    if depth > 0 {
        for item in fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = item.file_name();
            let name = name.to_string_lossy();
            let is_dir = item.file_type().is_ok_and(|kind| kind.is_dir());
            if is_dir && !name.starts_with('.') && !SKIPPED.contains(&name.as_ref()) {
                found.extend(folders(&item.path(), depth - 1));
            }
        }
    }
    found
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let items = fs::read_dir(dir).into_iter().flatten().flatten();
    items.filter(|item| item.file_type().is_ok_and(|kind| kind.is_file())).map(|item| item.path()).collect()
}

/// 스토어용 묶음을 누구의 열쇠로 서명했는지 본다.
fn signature(file: &Path) -> Result<Option<BuildCaution>, zip::result::ZipError> {
    const LARGEST: u64 = 1 << 20;
    /// Android 도구가 스스로 만드는 시험용 열쇠에 적힌 이름
    const TEST_KEY: &[u8] = b"Android Debug";
    let mut zip = zip::ZipArchive::new(BufReader::new(File::open(file)?))?;
    let is_signature = |name: &String| {
        let name = name.to_uppercase();
        name.starts_with("META-INF/") && [".RSA", ".DSA", ".EC"].iter().any(|ending| name.ends_with(ending))
    };
    let names: Vec<String> = zip.file_names().flatten().map(|name| name.into_owned()).filter(is_signature).collect();
    if names.is_empty() {
        return Ok(Some(BuildCaution::Unsigned));
    }
    for name in names {
        let mut bytes = Vec::new();
        zip.by_name(&name)?.take(LARGEST).read_to_end(&mut bytes)?;
        if bytes.windows(TEST_KEY.len()).any(|part| part == TEST_KEY) {
            return Ok(Some(BuildCaution::TestKey));
        }
    }
    Ok(None)
}

// ── 기록 ──────────────────────────────────────────────────────

/// 빌드 도구가 적은 것. 뒤쪽만 기억하고, 파일로는 남기지 않는다.
#[derive(Default)]
pub struct Log {
    lines: VecDeque<String>,
    dropped: u64,
}

impl Log {
    const MOST: usize = 5000;

    pub fn push(&mut self, line: String) {
        if self.lines.len() == Self::MOST {
            self.lines.pop_front();
            self.dropped += 1;
        }
        self.lines.push_back(line);
    }

    /// `from`번째 줄부터
    pub fn since(&self, from: u64) -> BuildLog {
        let first = from.clamp(self.dropped, self.dropped + self.lines.len() as u64);
        BuildLog { first, lines: self.lines.iter().skip((first - self.dropped) as usize).cloned().collect() }
    }

    /// 실패한 까닭만 추린다. 고칠 곳을 가리키는 줄과, Gradle이 무엇이 잘못되었는지 적은 부분이다.
    pub fn reason(&self) -> String {
        const MOST_ERRORS: usize = 6;
        const MOST_WRONG: usize = 12;
        const LAST: usize = 8;
        let errors = self.lines.iter().filter(|line| points_at_code(line)).take(MOST_ERRORS);
        let wrong = self.lines.iter().skip_while(|line| line.trim() != "* What went wrong:").skip(1);
        let wrong = wrong.take_while(|line| !line.starts_with("* ")).take(MOST_WRONG);
        let is_written = |line: &&String| !line.trim().is_empty();
        let mut reason: Vec<&str> = errors.chain(wrong).filter(is_written).map(String::as_str).collect();
        if reason.is_empty() {
            reason = self.lines.iter().rev().filter(is_written).take(LAST).map(String::as_str).collect();
            reason.reverse();
        }
        reason.join("\n")
    }

    pub fn trouble(&self) -> BuildTrouble {
        use BuildTrouble::*;
        // 앞에 적은 것일수록 다른 문제까지 함께 일으킨다.
        const SIGNS: [(BuildTrouble, &[&str]); 7] = [
            (DiskFull, &["not enough space on the disk", "no space left on device"]),
            (License, &["licences have not been accepted", "licenses have not been accepted", "license agreements"]),
            (
                AndroidSdk,
                &[
                    "sdk location not found",
                    "the sdk directory '",
                    "no android sdk found",
                    "failed to find target with hash string",
                    "failed to find build tools",
                    "failed to install the following sdk components",
                ],
            ),
            (
                Java,
                &[
                    "unsupported class file major version",
                    "requires java",
                    "requires jvm",
                    "java_home is",
                    "java home supplied is invalid",
                    "cannot find a java installation",
                    "invalid source release",
                ],
            ),
            (Signing, &["keystore", "signing config", "failed to read key"]),
            (
                Network,
                &[
                    "unknownhostexception",
                    "no such host",
                    "could not get '",
                    "could not head '",
                    "connect timed out",
                    "read timed out",
                    "connection refused",
                    "network is unreachable",
                    "for offline mode",
                ],
            ),
            (Code, &["compilation failed", "compilation error", "compiler error"]),
        ];
        const LATEST: usize = 400;
        let latest = self.lines.iter().rev().take(LATEST).map(|line| line.to_lowercase()).collect::<Vec<_>>();
        let shows = |signs: &[&str]| latest.iter().any(|line| signs.iter().any(|sign| line.contains(sign)));
        if let Some((trouble, _)) = SIGNS.iter().find(|(_, signs)| shows(signs)) {
            return *trouble;
        }
        if self.lines.iter().any(|line| points_at_code(line)) {
            Code
        } else {
            Unknown
        }
    }
}

/// 코드의 어디를 고쳐야 하는지 적은 줄. Kotlin은 `e: `, 자바와 Android 자원은 `error: `, Dart는 `Error: `로 적는다.
fn points_at_code(line: &str) -> bool {
    line.starts_with("e: ") || line.starts_with("error: ") || line.contains(": error: ") || line.contains(": Error: ")
}

#[cfg(test)]
pub mod tests {
    use super::{
        super::{
            tests::{plant, GROOVY_APP},
            tools::tests::plant_jdk,
        },
        *,
    };
    use crate::{error::ErrorCode, platform::UsualPlaces};
    use std::io::Write;

    /// 도구를 모두 갖춘 컴퓨터
    pub struct Computer(tempfile::TempDir);

    impl Computer {
        pub fn with_tools() -> Self {
            let computer = Self(tempfile::tempdir().unwrap());
            plant_jdk(&computer.at("jdk/17"), "17.0.9");
            let flutter = format!("flutter/bin/{}", if cfg!(windows) { "flutter.bat" } else { "flutter" });
            plant(computer.0.path(), &[("sdk/", ""), (&flutter, "")]);
            computer
        }

        pub fn at(&self, name: &str) -> PathBuf {
            name.split('/').fold(self.0.path().to_path_buf(), |dir, name| dir.join(name))
        }

        fn places(&self) -> Places {
            let usual =
                UsualPlaces { jdks: Vec::new(), jdk_folders: vec![self.at("jdk")], android_sdks: vec![self.at("sdk")] };
            Places::pretend(&[("PATH", &self.at("flutter/bin"))], usual)
        }

        fn order(&self, goal: BuildGoal) -> Order {
            Order::with(&self.at("app"), goal, &self.places()).unwrap()
        }

        fn android(&self) {
            plant(&self.at("app"), &[(GRADLEW, ""), ("settings.gradle", ""), ("app/build.gradle", GROOVY_APP)]);
        }

        /// `dir`에 Android 프로젝트를 꾸미고 시험용 APK를 시킨다. Gradle 대신 `script`가 돈다.
        pub fn asks(&self, dir: &Path, script: &str) -> Order {
            plant(dir, &[(GRADLEW, script), ("settings.gradle", ""), ("app/build.gradle", GROOVY_APP)]);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(dir.join(GRADLEW), fs::Permissions::from_mode(0o755)).unwrap();
            }
            Order::with(dir, BuildGoal::TestApk, &self.places()).unwrap()
        }
    }

    #[test]
    fn the_command_is_fixed_by_the_kind_of_project_and_the_goal() {
        let computer = Computer::with_tools();
        computer.android();
        let commands = |goals: [BuildGoal; 3]| goals.map(|goal| computer.order(goal).command);
        let goals = [BuildGoal::TestApk, BuildGoal::ReleaseApk, BuildGoal::StoreBundle];
        let gradle = |task: &str| format!("{GRADLEW} {task} --no-daemon --console=plain");
        assert_eq!(commands(goals), ["assembleDebug", "assembleRelease", "bundleRelease"].map(gradle));
        let order = computer.order(BuildGoal::TestApk);
        assert_eq!((order.needs, order.folder), (None, computer.at("app")));
        let (java, sdk) = (computer.at("jdk/17"), computer.at("sdk"));
        assert_eq!(order.env, [("JAVA_HOME", java), ("ANDROID_HOME", sdk.clone()), ("ANDROID_SDK_ROOT", sdk)]);

        fs::remove_dir_all(computer.at("app")).unwrap();
        plant(&computer.at("app"), &[("pubspec.yaml", "  sdk: flutter"), ("android/app/", "")]);
        let program =
            paths::display(&computer.at("flutter/bin").join(if cfg!(windows) { "flutter.bat" } else { "flutter" }));
        let flutter = |args: &str| format!("{program} {args}");
        assert_eq!(
            commands(goals),
            ["build apk --debug", "build apk --release", "build appbundle --release"].map(flutter)
        );

        fs::remove_dir_all(computer.at("app")).unwrap();
        let package = r#"{"dependencies": {"react-native": "0.76.0"}}"#;
        plant(&computer.at("app"), &[("package.json", package), (&format!("android/{GRADLEW}"), "")]);
        plant(&computer.at("app"), &[("node_modules/react-native/", "")]);
        let order = computer.order(BuildGoal::ReleaseApk);
        assert_eq!((order.command, order.folder), (gradle("assembleRelease"), computer.at("app/android")));
        let (test, made) = (computer.order(BuildGoal::TestApk), [computer.at("app-debug.apk")]);
        assert_eq!((test.caution(&made), test.caution(&[])), (Some(BuildCaution::DevServer), None));
        assert_eq!(shown(r"C:\Program Files\flutter.bat", &["build"]), r#""C:\Program Files\flutter.bat" build"#);
    }

    #[test]
    fn only_app_projects_can_be_built() {
        let computer = Computer::with_tools();
        plant(&computer.at("app"), &[("Cargo.toml", "")]);
        let refused = |name: &str| {
            Order::with(&computer.at(name), BuildGoal::TestApk, &computer.places()).err().map(|error| error.code)
        };
        assert_eq!(refused("app"), Some(ErrorCode::Unsupported));
        assert_eq!(refused("없는 폴더"), Some(ErrorCode::Unsupported));
    }

    #[test]
    fn what_is_missing_is_told_before_building() {
        let computer = Computer::with_tools();
        computer.android();
        let needs = |places: &Places| Order::with(&computer.at("app"), BuildGoal::TestApk, places).unwrap().needs;
        let wrapper = "distributionUrl=https\\://services.gradle.org/distributions/gradle-7.2-bin.zip";
        plant(&computer.at("app"), &[("gradle/wrapper/gradle-wrapper.properties", wrapper)]);
        let java = |found| Some(BuildNeeds::Java { gradle: "7.2".into(), from: 11, to: Some(16), found });
        assert_eq!(needs(&computer.places()), java(vec![17]));
        assert_eq!(needs(&Places::pretend(&[], Default::default())), java(vec![]));
        plant_jdk(&computer.at("jdk/11"), "11.0.21");
        assert_eq!(needs(&computer.places()), None);
        let no_sdk = UsualPlaces { jdk_folders: vec![computer.at("jdk")], ..Default::default() };
        assert_eq!(needs(&Places::pretend(&[], no_sdk)), Some(BuildNeeds::AndroidSdk));

        fs::remove_dir_all(computer.at("app")).unwrap();
        let package = r#"{"dependencies": {"react-native": "0.76.0"}}"#;
        plant(
            &computer.at("app"),
            &[("package.json", package), (&format!("android/{GRADLEW}"), ""), ("yarn.lock", "")],
        );
        let install = Some(BuildNeeds::Libraries { command: "yarn install".into() });
        assert_eq!(needs(&computer.places()), install);
        // 여러 프로젝트가 라이브러리를 함께 쓰는 폴더
        plant(computer.0.path(), &[("node_modules/react-native/", "")]);
        assert_eq!(needs(&computer.places()), None);

        fs::remove_dir_all(computer.at("app")).unwrap();
        plant(&computer.at("app"), &[("pubspec.yaml", "  sdk: flutter"), ("android/app/", "")]);
        assert_eq!(needs(&Places::pretend(&[], Default::default())), Some(BuildNeeds::Flutter));
    }

    #[test]
    fn paths_the_android_tools_refuse_are_noticed() {
        let dir = tempfile::tempdir().unwrap();
        let (app, home) = (dir.path().join("가계부"), dir.path().join("home"));
        plant(dir.path(), &[("가계부/", ""), ("home/", ""), ("app/", "")]);
        assert!(needs_plain_path(&app, &home));
        assert_eq!(needs_plain_path(&dir.path().join("app"), &home), !paths::display(dir.path()).is_ascii());
        plant(&home, &[("gradle.properties", "android.overridePathCheck=true\n")]);
        assert!(!needs_plain_path(&app, &home));
    }

    fn touch(path: &Path, seconds_ago: u64) {
        let time = SystemTime::now() - Duration::from_secs(seconds_ago);
        File::options().write(true).open(path).unwrap().set_modified(time).unwrap();
    }

    #[test]
    fn the_files_just_made_are_found() {
        let computer = Computer::with_tools();
        computer.android();
        let app = computer.at("app");
        let made = [
            "app/build/outputs/apk/debug/app-debug.apk",
            "app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk",
            "app/build/outputs/apk/debug/output-metadata.json",
            "app/build/outputs/apk/release/app-release-unsigned.apk",
            "app/build/outputs/bundle/release/app-release.aab",
            "feature/watch/build/outputs/apk/free/debug/시계 1.0.apk",
            "app/build/intermediates/apk/debug/app-debug.apk",
            "node_modules/lib/build/outputs/apk/debug/lib-debug.apk",
        ];
        plant(&app, &made.map(|name| (name, "")));
        let names = |order: &Order, since| -> Vec<String> {
            order.outputs(since).iter().map(|file| paths::file_name(file)).collect()
        };
        let (test, now) = (computer.order(BuildGoal::TestApk), SystemTime::now());
        assert_eq!(names(&test, now), ["app-debug.apk", "시계 1.0.apk"]);
        // 이번에 만든 것이 있으면 그것만, 바뀐 것이 없어 만들지 않았으면 전에 만든 것을 돌려준다.
        touch(&app.join(made[0]), 3600);
        assert_eq!(names(&test, now), ["시계 1.0.apk"]);
        touch(&app.join(made[5]), 3600);
        assert_eq!(names(&test, now), ["app-debug.apk", "시계 1.0.apk"]);
        let release = computer.order(BuildGoal::ReleaseApk);
        assert_eq!(names(&release, now), ["app-release-unsigned.apk"]);
        assert_eq!(release.caution(&release.outputs(now)), Some(BuildCaution::Unsigned));
        assert_eq!(names(&computer.order(BuildGoal::StoreBundle), now), ["app-release.aab"]);

        fs::remove_dir_all(&app).unwrap();
        let made = [
            "build/app/outputs/flutter-apk/app-release.apk",
            "build/app/outputs/flutter-apk/app-release.apk.sha1",
            "build/app/outputs/flutter-apk/app-debug.apk",
            "build/app/outputs/apk/release/app-release.apk",
        ];
        plant(&app, &made.map(|name| (name, "")));
        plant(&app, &[("pubspec.yaml", "  sdk: flutter"), ("android/app/", "")]);
        let release = computer.order(BuildGoal::ReleaseApk);
        assert_eq!(release.outputs(now), [app.join(made[0])]);
        assert_eq!(release.caution(&release.outputs(now)), None);
    }

    #[test]
    fn a_store_bundle_without_a_real_key_is_noticed() {
        let computer = Computer::with_tools();
        computer.android();
        let order = computer.order(BuildGoal::StoreBundle);
        let file = computer.at("app-release.aab");
        let signed = |entries: &[(&str, &[u8])]| {
            let mut zip = zip::ZipWriter::new(File::create(&file).unwrap());
            for (name, bytes) in entries {
                zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
                zip.write_all(bytes).unwrap();
            }
            zip.finish().unwrap();
            order.caution(std::slice::from_ref(&file))
        };
        assert_eq!(signed(&[("base/dex/classes.dex", b"")]), Some(BuildCaution::Unsigned));
        let test = b"0\x82\x03\x01U\x04\x03\x13\rAndroid Debug0\x82";
        assert_eq!(signed(&[("META-INF/ANDROIDD.RSA", test)]), Some(BuildCaution::TestKey));
        assert_eq!(signed(&[("META-INF/UPLOAD.RSA", b"0\x82\x03\x01U\x04\x03\x13\x05minji")]), None);
        fs::write(&file, "망가진 파일").unwrap();
        assert_eq!(order.caution(&[file]), None);
    }

    fn log(text: &str) -> Log {
        let mut log = Log::default();
        text.lines().for_each(|line| log.push(line.to_string()));
        log
    }

    #[test]
    fn the_reason_for_a_failure_is_picked_out_of_the_log() {
        let kotlin = log("> Task :app:compileDebugKotlin FAILED\n\
             e: file:///C:/app/MainActivity.kt:12:5 Unresolved reference 'foo'.\n\n\
             FAILURE: Build failed with an exception.\n\n\
             * What went wrong:\n\
             Execution failed for task ':app:compileDebugKotlin'.\n\
             > Compilation error. See log for more details\n\n\
             * Try:\n\
             > Run with --stacktrace option to get the stack trace.");
        assert_eq!(kotlin.trouble(), BuildTrouble::Code);
        assert_eq!(
            kotlin.reason(),
            "e: file:///C:/app/MainActivity.kt:12:5 Unresolved reference 'foo'.\n\
             Execution failed for task ':app:compileDebugKotlin'.\n\
             > Compilation error. See log for more details"
        );
        let cases = [
            (
                "> Could not GET 'https://dl.google.com/x'.\n> No such host is known (dl.google.com)",
                BuildTrouble::Network,
            ),
            (
                "> Failed to install the following Android SDK packages as some licences have not been accepted.",
                BuildTrouble::License,
            ),
            (
                "SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable",
                BuildTrouble::AndroidSdk,
            ),
            ("> Android Gradle plugin requires Java 17 to run. You are currently using Java 11.", BuildTrouble::Java),
            ("> Keystore file 'C:\\app\\upload.jks' not found for signing config 'release'.", BuildTrouble::Signing),
            ("java.io.IOException: There is not enough space on the disk", BuildTrouble::DiskFull),
            ("lib/main.dart:12:5: Error: Expected ';' after this.", BuildTrouble::Code),
            ("알 수 없는 문제", BuildTrouble::Unknown),
        ];
        for (text, expected) in cases {
            assert_eq!(log(text).trouble(), expected, "{text}");
        }
        assert_eq!(log("하나\n\n둘\n").reason(), "하나\n둘");
    }

    #[test]
    fn only_the_end_of_a_long_log_is_kept() {
        let mut log = Log::default();
        assert_eq!(log.since(0), BuildLog::default());
        (0..Log::MOST + 10).for_each(|n| log.push(n.to_string()));
        let all = log.since(0);
        assert_eq!((all.first, all.lines.len(), all.lines[0].as_str()), (10, Log::MOST, "10"));
        let last = (Log::MOST + 9) as u64;
        assert_eq!(log.since(last).lines, [last.to_string()]);
        assert_eq!(log.since(last + 1), BuildLog { first: last + 1, lines: vec![] });
        assert_eq!(log.since(last + 50).lines.len(), 0);
    }
}
