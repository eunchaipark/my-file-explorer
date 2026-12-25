//! 프로젝트 폴더. 무엇으로 만들었는지 알아보고, 앱으로 만들고, 보내기 좋게 묶는다.

mod build;
mod bundle;
mod run;
mod tools;

pub use build::{Log, Order};
pub use bundle::{gather, usual_dest, Contents};

#[cfg(test)]
pub use build::tests::Computer;

use crate::{
    model::{BuildGoal, Project, ProjectKind, Unbuildable},
    paths, platform,
};
use std::{
    collections::{BTreeSet, HashMap},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

const GRADLE_SETTINGS: [&str; 2] = ["settings.gradle", "settings.gradle.kts"];
const GRADLE_BUILD: [&str; 2] = ["build.gradle", "build.gradle.kts"];
/// Gradle 프로젝트가 들고 다니는, 빌드를 시작하는 파일
const GRADLEW: &str = if cfg!(windows) { "gradlew.bat" } else { "gradlew" };

/// 폴더 바로 아래에 있는 것들. 이름은 소문자로 적어 두어 대소문자를 가리지 않는다.
struct Folder {
    dir: PathBuf,
    names: BTreeSet<String>,
}

impl Folder {
    fn read(dir: &Path) -> Option<Self> {
        let names = fs::read_dir(dir).ok()?.flatten().map(|item| item.file_name().to_string_lossy().to_lowercase());
        Some(Self { names: names.collect(), dir: dir.to_path_buf() })
    }

    fn has(&self, name: &str) -> bool {
        self.names.contains(name)
    }

    fn has_any(&self, names: &[&str]) -> bool {
        names.iter().any(|name| self.has(name))
    }

    fn has_kind(&self, endings: &[&str]) -> bool {
        self.names.iter().any(|name| endings.iter().any(|ending| name.ends_with(ending)))
    }

    /// 안에 든 설정 파일의 내용. 없으면 빈 글자다.
    fn text(&self, name: &str) -> String {
        if self.has(name) {
            text(&self.dir.join(name))
        } else {
            String::new()
        }
    }
}

/// 설정 파일을 읽는다. 없거나 읽지 못하면 빈 글자다. 설정 파일치고 너무 크면 앞부분만 본다.
fn text(path: &Path) -> String {
    const MOST: u64 = 1 << 20;
    let mut bytes = Vec::new();
    let _ = File::open(path).and_then(|file| file.take(MOST).read_to_end(&mut bytes));
    String::from_utf8_lossy(&bytes).into_owned()
}

/// 자바의 설정 파일(.properties). 경로의 `\`와 `:` 앞에는 `\`가 하나씩 붙고, 한글은 `\uD55C`처럼 적힌다.
fn properties(text: &str) -> HashMap<String, String> {
    let entry = |line: &str| {
        let line = line.trim_start().trim_start_matches('\u{FEFF}');
        if line.starts_with(['#', '!']) {
            return None;
        }
        let (mut key, mut value) = (None, String::new());
        let mut rest = line.chars();
        while let Some(letter) = rest.next() {
            match letter {
                '=' | ':' if key.is_none() => key = Some(std::mem::take(&mut value)),
                '\\' => match rest.next() {
                    Some('u') => {
                        let code: String = rest.by_ref().take(4).collect();
                        value.extend(u32::from_str_radix(&code, 16).ok().and_then(char::from_u32));
                    }
                    Some('t') => value.push('\t'),
                    Some(other) => value.push(other),
                    None => {}
                },
                other => value.push(other),
            }
        }
        Some((key?.trim().to_string(), value.trim().to_string()))
    };
    text.lines().filter_map(entry).collect()
}

/// 이 폴더가 프로젝트의 맨 위면 무엇으로 만든 것인지 알려 준다.
pub fn recognize(dir: &Path) -> Option<Project> {
    use ProjectKind::{Flutter, ReactNative};
    if paths::file_name(dir).eq_ignore_ascii_case("android") {
        // 앱 프로젝트에 딸린 폴더다. 빌드도 묶기도 바깥에서 해야 맞다.
        let outside = dir.parent().and_then(Folder::read).and_then(|folder| {
            let kind = kind_of(&folder).filter(|kind| matches!(kind, Flutter | ReactNative))?;
            Some(describe(&folder, kind))
        });
        if outside.is_some() {
            return outside;
        }
    }
    let folder = Folder::read(dir)?;
    Some(describe(&folder, kind_of(&folder)?))
}

/// `dir`가 프로젝트의 맨 위인지. `names`는 바로 안에 든 것의 이름을 소문자로 적은 것이다.
pub fn is_project(dir: &Path, names: BTreeSet<String>) -> bool {
    kind_of(&Folder { dir: dir.to_path_buf(), names }).is_some()
}

/// `dir` 바로 안의 폴더 `inside` 가운데, 지워도 빌드하거나 내려받으면 다시 생기는 것. `names`는 [`is_project`]와 같다.
pub fn rebuilt(dir: &Path, names: BTreeSet<String>, inside: Vec<PathBuf>) -> Vec<PathBuf> {
    let folder = Folder { dir: dir.to_path_buf(), names };
    let comes_back = |path: &PathBuf| bundle::is_rebuilt(&folder, &paths::file_name(path).to_lowercase(), true, path);
    inside.into_iter().filter(comes_back).collect()
}

fn kind_of(folder: &Folder) -> Option<ProjectKind> {
    use ProjectKind::*;
    Some(if uses_flutter(&folder.text("pubspec.yaml")) {
        Flutter
    } else if uses_react_native(&folder.text("package.json")) {
        ReactNative
    } else if folder.has_any(&GRADLE_SETTINGS) && makes_android_app(folder, 2) {
        Android
    } else if folder.has("assets") && folder.has("projectsettings") {
        Unity
    } else if folder.has("cargo.toml") {
        Rust
    } else if folder.has_kind(&[".sln", ".slnx", ".csproj", ".fsproj", ".vbproj"]) {
        Dotnet
    } else if folder.has("go.mod") {
        Go
    } else if folder.has("composer.json") {
        Php
    } else if folder.has("gemfile") {
        Ruby
    } else if folder.has("pom.xml") || folder.has_any(&GRADLE_SETTINGS) {
        Java
    } else if folder.has_any(&["pyproject.toml", "setup.py", "requirements.txt"]) {
        Python
    } else if folder.has("package.json") {
        Web
    } else if folder.has("cmakelists.txt") {
        Cpp
    } else if folder.has(".git") {
        Git
    } else {
        return None;
    })
}

fn uses_flutter(pubspec: &str) -> bool {
    pubspec.lines().any(|line| line.split('#').next().unwrap_or(line).split_whitespace().eq(["sdk:", "flutter"]))
}

/// 라이브러리를 만드는 프로젝트는 `react-native`를 `devDependencies`에 적으므로 앱과 구분된다.
fn uses_react_native(package: &str) -> bool {
    let package: serde_json::Value = serde_json::from_str(package).unwrap_or_default();
    package["dependencies"]["react-native"].is_string()
}

/// Android 앱을 만드는 Gradle 프로젝트인지. 앱을 만드는 모듈은 맨 위나 한두 단계 아래에 있다.
fn makes_android_app(folder: &Folder, depth: u32) -> bool {
    // com.android.application, libs.plugins.android.application, androidApplication을 모두 같은 것으로 본다.
    let applies =
        |name: &&str| folder.text(name).to_lowercase().replace(['.', '-', '_'], "").contains("androidapplication");
    if GRADLE_BUILD.iter().any(applies) {
        return true;
    }
    const NOT_MODULES: [&str; 5] = ["build", "gradle", "src", "node_modules", "libs"];
    depth > 0
        && folder.names.iter().filter(|name| !name.starts_with('.') && !NOT_MODULES.contains(&name.as_str())).any(
            |name| Folder::read(&folder.dir.join(name)).is_some_and(|module| makes_android_app(&module, depth - 1)),
        )
}

fn describe(folder: &Folder, kind: ProjectKind) -> Project {
    use BuildGoal::*;
    let android = folder.dir.join("android");
    let goals = match kind {
        // 시험용으로 만든 Flutter 앱은 느리고, React Native 앱은 컴퓨터의 개발 서버가 꺼지면 열리지 않는다.
        ProjectKind::Flutter | ProjectKind::ReactNative => vec![ReleaseApk, TestApk, StoreBundle],
        // 배포용은 서명할 열쇠를 정해 두어야 설치된다.
        ProjectKind::Android => vec![TestApk, ReleaseApk, StoreBundle],
        _ => Vec::new(),
    };
    let unbuildable = if goals.is_empty() {
        None
    } else if platform::is_far(&folder.dir) || paths::display(&folder.dir).starts_with(r"\\") {
        // 명령줄은 네트워크 주소를 지금 폴더로 삼지 못한다. 이 컴퓨터의 Linux도 마찬가지다.
        Some(Unbuildable::Far)
    } else {
        match kind {
            ProjectKind::Flutter if !android.join("app").is_dir() => Some(Unbuildable::NoAndroid),
            ProjectKind::ReactNative if !android.is_dir() => Some(Unbuildable::NoAndroid),
            ProjectKind::ReactNative if !android.join(GRADLEW).is_file() => Some(Unbuildable::NoWrapper),
            ProjectKind::Android if !folder.has(GRADLEW) => Some(Unbuildable::NoWrapper),
            _ => None,
        }
    };
    Project {
        path: paths::display(&folder.dir),
        name: paths::file_name(&folder.dir),
        kind,
        goals: if unbuildable.is_some() { Vec::new() } else { goals },
        unbuildable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 이름과 내용으로 폴더를 꾸민다. 이름이 `/`로 끝나면 빈 폴더다.
    pub fn plant(root: &Path, files: &[(&str, &str)]) {
        for (name, text) in files {
            let path = root.join(name);
            if name.ends_with('/') {
                fs::create_dir_all(&path).unwrap();
            } else {
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(&path, text).unwrap();
            }
        }
    }

    pub const GROOVY_APP: &str = "plugins {\n    id 'com.android.application'\n}\n";

    fn kind(files: &[(&str, &str)]) -> Option<ProjectKind> {
        let dir = tempfile::tempdir().unwrap();
        plant(dir.path(), files);
        recognize(dir.path()).map(|project| project.kind)
    }

    #[test]
    fn projects_are_told_apart_by_the_files_at_their_top() {
        use ProjectKind::*;
        let flutter = "dependencies:\n  flutter:\n    sdk: flutter # 앱\n";
        let app = r#"{"dependencies": {"react-native": "0.76.0", "react": "18"}}"#;
        let library = r#"{"devDependencies": {"react-native": "0.76.0"}}"#;
        type Case<'a> = (&'a [(&'a str, &'a str)], Option<ProjectKind>);
        let cases: &[Case] = &[
            (&[("pubspec.yaml", flutter), ("android/app/", "")], Some(Flutter)),
            (&[("pubspec.yaml", "name: cli\n")], None),
            (&[("package.json", app)], Some(ReactNative)),
            (&[("package.json", library)], Some(Web)),
            (&[("package.json", "{ 고치는 중")], Some(Web)),
            (&[("settings.gradle", ""), ("app/build.gradle", GROOVY_APP)], Some(Android)),
            (
                &[("settings.gradle.kts", ""), ("build.gradle.kts", "alias(libs.plugins.android.application)")],
                Some(Android),
            ),
            (
                &[("settings.gradle.kts", ""), ("ui/phone/build.gradle.kts", "alias(libs.plugins.androidApplication)")],
                Some(Android),
            ),
            (&[("settings.gradle", ""), ("server/build.gradle", "apply plugin: 'java'")], Some(Java)),
            // 모듈 하나는 프로젝트가 아니다. 그 위에서 빌드한다.
            (&[("build.gradle", GROOVY_APP), ("src/", "")], None),
            (&[("Assets/", ""), ("ProjectSettings/", "")], Some(Unity)),
            (&[("Cargo.toml", ""), ("package.json", "{}")], Some(Rust)),
            (&[("가게.sln", ""), (".git/", "")], Some(Dotnet)),
            (&[("composer.json", ""), ("package.json", "{}")], Some(Php)),
            (&[("requirements.txt", "")], Some(Python)),
            (&[(".git/", ""), ("보고서.hwp", "")], Some(Git)),
            (&[("사진.jpg", ""), ("메모.txt", "")], None),
        ];
        for (files, expected) in cases {
            assert_eq!(kind(files), *expected, "{files:?}");
        }
    }

    #[test]
    fn the_android_folder_of_an_app_speaks_for_the_app() {
        let dir = tempfile::tempdir().unwrap();
        let app = r#"{"dependencies": {"react-native": "0.76.0"}}"#;
        plant(
            dir.path(),
            &[("package.json", app), ("android/settings.gradle", ""), ("android/app/build.gradle", GROOVY_APP)],
        );
        let project = recognize(&dir.path().join("android")).unwrap();
        assert_eq!((project.kind, project.path), (ProjectKind::ReactNative, paths::display(dir.path())));
        // 혼자 있는 android 폴더는 그 자체가 프로젝트다.
        let alone = dir.path().join("다른 곳/android");
        plant(&alone, &[("settings.gradle", ""), ("app/build.gradle", GROOVY_APP)]);
        assert_eq!(recognize(&alone).unwrap().path, paths::display(&alone));
    }

    #[test]
    fn apps_that_cannot_be_built_say_why() {
        let dir = tempfile::tempdir().unwrap();
        let app = r#"{"dependencies": {"react-native": "0.76.0", "expo": "52"}}"#;
        plant(dir.path(), &[("package.json", app)]);
        let project = || recognize(dir.path()).unwrap();
        assert_eq!((project().unbuildable, project().goals.len()), (Some(Unbuildable::NoAndroid), 0));
        plant(dir.path(), &[("android/", "")]);
        assert_eq!(project().unbuildable, Some(Unbuildable::NoWrapper));
        plant(dir.path(), &[(&format!("android/{GRADLEW}"), "")]);
        // 권하는 것이 맨 앞이다. 시험용 앱은 개발 서버가 없으면 열리지 않는다.
        assert_eq!(project().goals, [BuildGoal::ReleaseApk, BuildGoal::TestApk, BuildGoal::StoreBundle]);
        assert_eq!(project().unbuildable, None);
    }

    #[test]
    fn java_settings_are_read_with_their_escapes() {
        let text =
            "# 설정\n  sdk.dir=C\\:\\\\Users\\\\\\uD64D\\\\Android\\\\Sdk\r\nflutter.sdk : /opt/flutter\nempty\n!x=1\n";
        let read = properties(text);
        assert_eq!(read["sdk.dir"], r"C:\Users\홍\Android\Sdk");
        assert_eq!(read["flutter.sdk"], "/opt/flutter");
        assert_eq!(read.len(), 2);
    }
}
