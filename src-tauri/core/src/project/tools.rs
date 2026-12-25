//! 앱을 만들 때 쓰는 도구를 이 컴퓨터에서 찾는다. 자바(JDK), Android SDK, Flutter

use super::{properties, text};
use crate::{
    paths,
    platform::{self, UsualPlaces},
};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

const JAVAC: &str = if cfg!(windows) { "javac.exe" } else { "javac" };
const FLUTTER: &str = if cfg!(windows) { "flutter.bat" } else { "flutter" };

/// (자바, 그 자바로 돌아가는 첫 Gradle). Gradle 문서의 호환표에서 옮겼다.
const FIRST_GRADLE: [(u32, (u32, u32)); 19] = [
    (9, (4, 3)),
    (10, (4, 7)),
    (11, (5, 0)),
    (12, (5, 4)),
    (13, (6, 0)),
    (14, (6, 3)),
    (15, (6, 7)),
    (16, (7, 0)),
    (17, (7, 3)),
    (18, (7, 5)),
    (19, (7, 6)),
    (20, (8, 3)),
    (21, (8, 5)),
    (22, (8, 8)),
    (23, (8, 10)),
    (24, (8, 14)),
    (25, (9, 1)),
    (26, (9, 4)),
    (27, (9, 8)),
];

/// Gradle 하나가 돌아가는 자바의 범위
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JavaRange {
    pub from: u32,
    /// 없으면 더 새로운 것도 된다
    pub to: Option<u32>,
}

impl JavaRange {
    /// 프로젝트가 쓰는 Gradle의 버전에 맞춘다. Android용 도구는 Gradle 7부터 자바 11, 8부터 자바 17이 있어야 한다.
    pub fn of(gradle: Option<(u32, u32)>) -> Self {
        let Some(gradle) = gradle else { return Self { from: 17, to: None } };
        let from = match gradle.0 {
            0..=6 => 8,
            7 => 11,
            _ => 17,
        };
        let newest = FIRST_GRADLE.iter().rposition(|(_, first)| *first <= gradle);
        let to = match newest {
            // 표보다 새로운 Gradle은 더 새로운 자바에서도 돌아갈 수 있다.
            Some(at) if at + 1 == FIRST_GRADLE.len() => None,
            Some(at) => Some(FIRST_GRADLE[at].0),
            None => Some(8),
        };
        Self { from, to }
    }

    fn holds(self, java: u32) -> bool {
        java >= self.from && self.to.is_none_or(|to| java <= to)
    }
}

/// 프로젝트가 쓰는 Gradle의 버전. ‘8.10.2’와 (8, 10)
pub fn gradle_version(dir: &Path) -> Option<(String, (u32, u32))> {
    let wrapper = properties(&text(&dir.join("gradle/wrapper/gradle-wrapper.properties")));
    // https://services.gradle.org/distributions/gradle-8.10.2-bin.zip
    let file = wrapper.get("distributionUrl")?.rsplit('/').next()?.strip_prefix("gradle-")?;
    let version = file.split('-').next()?;
    let mut numbers = version.split('.').map(|number| number.parse::<u32>().ok());
    Some((version.to_string(), (numbers.next()??, numbers.next().flatten().unwrap_or(0))))
}

/// 도구를 찾아보는 곳
pub struct Places {
    /// 도구의 자리를 적어 두는 환경 변수
    vars: HashMap<&'static str, String>,
    usual: UsualPlaces,
    /// 앱을 켠 다음에 설치한 프로그램까지 찾을 수 있는 PATH. 앱이 받은 것과 같으면 비어 있다
    pub path: Option<String>,
}

impl Places {
    pub fn here() -> Self {
        const VARS: [&str; 4] = ["JAVA_HOME", "ANDROID_HOME", "ANDROID_SDK_ROOT", "FLUTTER_ROOT"];
        let now = platform::vars_now();
        let written = |name| Some((name, std::env::var(name).ok().or_else(|| now.get(name).cloned())?));
        let mut vars: HashMap<_, _> = VARS.into_iter().filter_map(written).collect();
        let mine = std::env::var("PATH").unwrap_or_default();
        let path = longer_path(&mine, now.get("PATH").map(String::as_str).unwrap_or_default());
        vars.insert("PATH", path.clone().unwrap_or(mine));
        Self { vars, usual: platform::usual_places(), path }
    }

    #[cfg(test)]
    pub fn pretend(vars: &[(&'static str, &Path)], usual: UsualPlaces) -> Self {
        Self { vars: vars.iter().map(|(name, path)| (*name, paths::display(path))).collect(), usual, path: None }
    }

    /// 환경 변수에 적힌 폴더. 따옴표째 적어 둔 사람도 있다.
    fn folder(&self, name: &str) -> Option<PathBuf> {
        let dir = PathBuf::from(self.vars.get(name)?.trim().trim_matches('"'));
        (dir.is_absolute() && dir.is_dir()).then_some(dir)
    }

    /// 어디에서나 이름만으로 실행되게 해 둔 프로그램이 있는 폴더들
    fn on_path(&self, program: &str) -> Vec<PathBuf> {
        let list = self.vars.get("PATH").map(String::as_str).unwrap_or_default();
        std::env::split_paths(list).filter(|dir| dir.is_absolute() && dir.join(program).is_file()).collect()
    }

    /// 범위에 맞는 자바. 없으면 이 컴퓨터에 있는 버전을 모두 알려 준다.
    /// 터미널에서 쓰던 것이 먼저고, 그다음이 Android 스튜디오에 든 것, 그다음이 새로운 것이다.
    pub fn java(&self, range: JavaRange) -> Result<PathBuf, Vec<u32>> {
        let mine = self.folder("JAVA_HOME").into_iter();
        let mine = mine.chain(self.on_path(JAVAC).into_iter().filter_map(|bin| bin.parent().map(Path::to_path_buf)));
        let mut found: Vec<(u32, PathBuf)> = mine.chain(self.usual.jdks.clone()).filter_map(jdk).collect();
        let folders = self.usual.jdk_folders.iter().filter_map(|dir| fs::read_dir(dir).ok()).flatten().flatten();
        let mut others: Vec<(u32, PathBuf)> = folders.filter_map(|item| jdk(item.path())).collect();
        others.sort_by(|a, b| b.cmp(a));
        found.extend(others);
        if let Some((_, home)) = found.iter().find(|(version, _)| range.holds(*version)) {
            return Ok(home.clone());
        }
        let mut versions: Vec<u32> = found.into_iter().map(|(version, _)| version).collect();
        versions.sort();
        versions.dedup();
        Err(versions)
    }

    /// Android SDK를 찾는다. 프로젝트의 설정에 적힌 것이 먼저다. 다른 컴퓨터에서 가져온 프로젝트에는 없는 자리가 적혀 있기도 하다.
    pub fn android_sdk(&self, gradle: &Path) -> Option<PathBuf> {
        let written = properties(&text(&gradle.join("local.properties"))).remove("sdk.dir").map(PathBuf::from);
        let written = written.filter(|dir| dir.is_dir());
        written
            .or_else(|| self.folder("ANDROID_HOME"))
            .or_else(|| self.folder("ANDROID_SDK_ROOT"))
            .or_else(|| self.usual.android_sdks.iter().find(|dir| dir.is_dir()).cloned())
    }

    /// 이 프로젝트를 마지막으로 돌린 Flutter, 없으면 터미널에서 쓰는 Flutter.
    /// 프로젝트 안이나 다른 컴퓨터에 있는 것을 가리키면 쓰지 않는다. 받은 프로젝트가 엉뚱한 프로그램을 가리킬 수 있다.
    pub fn flutter(&self, project: &Path) -> Option<PathBuf> {
        let last = properties(&text(&project.join("android/local.properties"))).remove("flutter.sdk");
        let homes = last.map(PathBuf::from).into_iter().chain(self.folder("FLUTTER_ROOT"));
        let programs = homes.map(|home| home.join("bin")).chain(self.on_path(FLUTTER)).map(|bin| bin.join(FLUTTER));
        let is_ours = |program: &PathBuf| {
            let program = paths::normalize(program);
            program.is_absolute()
                && !paths::display(&program).starts_with(r"\\")
                && !platform::is_far(&program)
                && !paths::is_inside(&program, project)
                && program.is_file()
        };
        programs.into_iter().find(is_ours)
    }
}

/// `mine`에 없는 폴더가 `now`에 있으면 뒤에 덧붙인 PATH를 돌려준다.
fn longer_path(mine: &str, now: &str) -> Option<String> {
    let known: Vec<PathBuf> = std::env::split_paths(mine).collect();
    let added =
        std::env::split_paths(now).filter(|dir| dir.is_absolute() && !known.iter().any(|old| paths::same(old, dir)));
    let added: Vec<PathBuf> = added.collect();
    if added.is_empty() {
        return None;
    }
    std::env::join_paths(known.iter().chain(&added)).ok()?.into_string().ok()
}

/// 컴파일러까지 든 자바인지 보고 버전을 읽는다. 실행만 하는 자바로는 빌드할 수 없다.
fn jdk(home: PathBuf) -> Option<(u32, PathBuf)> {
    if !home.join("bin").join(JAVAC).is_file() {
        return None;
    }
    let release = text(&home.join("release"));
    let version = release.lines().find_map(|line| line.trim().strip_prefix("JAVA_VERSION="))?.trim_matches('"');
    let mut numbers = version.split(['.', '_', '-', '+']).map(|number| number.parse::<u32>().ok());
    // 8까지는 1.8.0처럼 적었다.
    let major = match (numbers.next()??, numbers.next().flatten()) {
        (1, Some(minor)) => minor,
        (major, _) => major,
    };
    Some((major, home))
}

#[cfg(test)]
pub mod tests {
    use super::{super::tests::plant, *};

    /// 가짜 JDK
    pub fn plant_jdk(home: &Path, version: &str) {
        let javac = format!("bin/{JAVAC}");
        plant(home, &[(&javac, ""), ("release", &format!("IMPLEMENTOR=\"x\"\nJAVA_VERSION=\"{version}\"\n"))]);
    }

    fn at(dir: &Path, names: &[&str]) -> Vec<PathBuf> {
        names.iter().map(|name| dir.join(name)).collect()
    }

    #[test]
    fn every_gradle_gets_a_java_it_can_run_on() {
        let range = |from, to| JavaRange { from, to };
        let cases = [
            ("4.1", range(8, Some(8))),
            ("6.7.1", range(8, Some(15))),
            ("7.2", range(11, Some(16))),
            ("7.5", range(11, Some(18))),
            ("8.0", range(17, Some(19))),
            ("8.10.2", range(17, Some(23))),
            ("8.14.3", range(17, Some(24))),
            ("9.0.0", range(17, Some(24))),
            ("9.9", range(17, None)),
            ("10.1", range(17, None)),
        ];
        let dir = tempfile::tempdir().unwrap();
        for (version, expected) in cases {
            let url = format!("distributionUrl=https\\://services.gradle.org/distributions/gradle-{version}-bin.zip\n");
            plant(dir.path(), &[("gradle/wrapper/gradle-wrapper.properties", &url)]);
            let (read, numbers) = gradle_version(dir.path()).unwrap();
            assert_eq!((read.as_str(), JavaRange::of(Some(numbers))), (version, expected));
        }
        assert_eq!(gradle_version(&dir.path().join("없음")), None);
        assert_eq!(JavaRange::of(None), range(17, None));
    }

    #[test]
    fn the_java_used_in_the_terminal_comes_first() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        for (name, version) in [("mine", "17.0.9"), ("studio", "21.0.3"), ("all/8", "1.8.0_392"), ("all/25", "25")] {
            plant_jdk(&dir.join(name), version);
        }
        // 실행만 하는 자바
        plant(dir, &[("all/jre/bin/java", ""), ("all/jre/release", "JAVA_VERSION=\"19\"\n")]);
        let usual = || UsualPlaces {
            jdks: at(dir, &["studio"]),
            jdk_folders: at(dir, &["all", "없는 폴더"]),
            android_sdks: Vec::new(),
        };
        let (mine, bare) =
            (Places::pretend(&[("JAVA_HOME", &dir.join("mine"))], usual()), Places::pretend(&[], usual()));
        let java = |places: &Places, from, to| places.java(JavaRange { from, to }).map(|home| paths::file_name(&home));
        assert_eq!(java(&mine, 17, None).unwrap(), "mine");
        assert_eq!(java(&mine, 21, None).unwrap(), "studio");
        assert_eq!(java(&bare, 17, None).unwrap(), "studio");
        assert_eq!(java(&bare, 22, None).unwrap(), "25");
        assert_eq!(java(&bare, 8, Some(16)).unwrap(), "8");
        assert_eq!(java(&mine, 11, Some(16)).unwrap_err(), [8, 17, 21, 25]);
        let path = Places::pretend(&[("PATH", &dir.join("all/25/bin"))], usual());
        assert_eq!(java(&path, 17, None).unwrap(), "25");
    }

    #[test]
    fn programs_installed_since_the_start_are_added_to_the_path() {
        let join = |dirs: &[&str]| std::env::join_paths(dirs).unwrap().into_string().unwrap();
        let [old, both, new] =
            if cfg!(windows) { [r"C:\old", r"C:\both", r"C:\new"] } else { ["/old", "/both", "/new"] };
        assert_eq!(longer_path(&join(&[old, both]), &join(&[both, new])), Some(join(&[old, both, new])));
        assert_eq!(longer_path(&join(&[old, both]), &join(&[both])), None);
        assert_eq!(longer_path(&join(&[old]), ""), None);
    }

    #[test]
    fn the_android_sdk_named_by_the_project_comes_first() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        plant(dir, &[("usual/", ""), ("mine/", ""), ("written/", ""), ("app/", "")]);
        let app = dir.join("app");
        let usual = UsualPlaces { android_sdks: at(dir, &["없음", "usual"]), ..Default::default() };
        let usual = Places::pretend(&[], usual);
        let gone = dir.join("지운 폴더");
        let mine =
            Places::pretend(&[("ANDROID_HOME", &gone), ("ANDROID_SDK_ROOT", &dir.join("mine"))], Default::default());
        assert_eq!(usual.android_sdk(&app), Some(dir.join("usual")));
        assert_eq!(mine.android_sdk(&app), Some(dir.join("mine")));
        assert_eq!(Places::pretend(&[], Default::default()).android_sdk(&app), None);
        for (sdk, found) in [("written", "written"), ("옛 컴퓨터", "mine")] {
            let sdk = paths::display(&dir.join(sdk)).replace('\\', "\\\\").replace(':', "\\:");
            plant(&app, &[("local.properties", &format!("sdk.dir={sdk}\n"))]);
            assert_eq!(mine.android_sdk(&app), Some(dir.join(found)));
        }
    }

    #[test]
    fn a_project_cannot_point_at_a_flutter_of_its_own() {
        let dir = tempfile::tempdir().unwrap();
        let (sdk, app) = (dir.path().join("flutter"), dir.path().join("app"));
        let program = format!("bin/{FLUTTER}");
        plant(&sdk, &[(&program, "")]);
        plant(&app, &[(&format!("속임수/{program}"), "")]);
        let written = |sdk: &Path| {
            let sdk = paths::display(sdk).replace('\\', "\\\\").replace(':', "\\:");
            plant(&app, &[("android/local.properties", &format!("flutter.sdk={sdk}\n"))]);
        };
        let bin = sdk.join("bin");
        let (none, path) =
            (Places::pretend(&[], Default::default()), Places::pretend(&[("PATH", &bin)], Default::default()));
        assert_eq!(none.flutter(&app), None);
        assert_eq!(path.flutter(&app), Some(sdk.join(&program)));
        for trick in [app.join("속임수"), app.join("android/../속임수"), PathBuf::from("속임수")] {
            written(&trick);
            assert_eq!(none.flutter(&app), None, "{}", trick.display());
            assert_eq!(path.flutter(&app), Some(sdk.join(&program)));
        }
        written(&sdk);
        assert_eq!(none.flutter(&app), Some(sdk.join(&program)));
    }
}
