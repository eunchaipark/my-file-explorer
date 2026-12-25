//! 프로젝트를 보내기 좋게 zip 하나로 묶는다. 빌드하거나 내려받으면 다시 생기는 것은 빼고,
//! 비밀번호나 열쇠가 들어 있어 보이는 파일은 따로 세어 둔다.

use super::{recognize, text, Folder, GRADLE_BUILD, GRADLE_SETTINGS};
use crate::{
    error::{AppError, At, ErrorCode, Result},
    model::{Amount, BundleExtras, BundlePlan, LeftOut, Project},
    ops::is_partial_name,
    paths, platform,
};
use std::{
    cmp::Reverse,
    collections::BTreeMap,
    fs::{self, File},
    io::{self, BufWriter, Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};
use zip::{result::ZipError, write::SimpleFileOptions, CompressionMethod, DateTime, System, ZipWriter};

/// (옆에 있어야 하는 파일, 그러면 빼도 되는 것). 빌드하거나 내려받으면 그대로 다시 생긴다.
const REBUILT: [(&[&str], &[&str]); 7] = [
    (
        &["package.json"],
        &[
            "node_modules",
            "bower_components",
            ".next",
            ".nuxt",
            ".output",
            ".svelte-kit",
            ".angular",
            ".astro",
            ".turbo",
            ".vite",
            ".parcel-cache",
            ".expo",
        ],
    ),
    // local.properties에는 이 컴퓨터에서 SDK가 있는 자리가 적혀 있다. 받은 사람에게는 맞지 않는다.
    (&GRADLE_BUILD, &["build", ".gradle", ".kotlin", ".cxx", ".externalnativebuild", "local.properties"]),
    (&GRADLE_SETTINGS, &["build", ".gradle", ".kotlin", "local.properties"]),
    (&["pubspec.yaml"], &["build", ".dart_tool", ".flutter-plugins", ".flutter-plugins-dependencies"]),
    (&["cargo.toml", "pom.xml"], &["target"]),
    (&["podfile"], &["pods"]),
    (&["composer.json"], &["vendor"]),
];
/// 이름만으로는 빌드로 생긴 것인지 알 수 없다. `.gitignore`에 적혀 있을 때만 뺀다.
const PERHAPS: [&str; 15] = [
    "dist",
    "build",
    "builds",
    "out",
    "coverage",
    "bin",
    "obj",
    "target",
    "tmp",
    "temp",
    "logs",
    ".cache",
    "debug",
    "release",
    "deriveddata",
];
/// 어디에 있든 프로그램이 스스로 다시 만드는 것
const ANYWHERE: [&str; 8] = [
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".tox",
    ".ipynb_checkpoints",
    ".ds_store",
    "thumbs.db",
];
/// 더 줄지 않는 파일. 누르느라 시간을 쓰지 않고 그대로 넣는다.
const SQUEEZED: [&str; 34] = [
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".heic", ".mp4", ".mov", ".mkv", ".webm", ".avi", ".mp3",
    ".m4a", ".aac", ".ogg", ".flac", ".zip", ".7z", ".rar", ".gz", ".tgz", ".bz2", ".xz", ".zst", ".jar", ".aar",
    ".apk", ".aab", ".woff", ".woff2", ".docx", ".xlsx", ".pptx",
];

#[derive(Clone, Copy, PartialEq)]
enum Part {
    Plain,
    Git,
    Secret,
}

struct Item {
    path: PathBuf,
    /// zip 안에서의 경로. 프로젝트 폴더의 이름부터 `/`로 나눠 적는다
    name: String,
    part: Part,
    is_dir: bool,
    size: u64,
    modified: Option<SystemTime>,
}

/// 묶을 수 있는 것 전부
pub struct Contents {
    pub project: Project,
    /// zip의 이름이자 그 안에 든 맨 위 폴더의 이름
    name: String,
    items: Vec<Item>,
    left_out: BTreeMap<String, u32>,
    links: u32,
    /// 열 수 없는 폴더
    closed: Vec<(PathBuf, AppError)>,
}

/// 프로젝트 폴더를 돌아보고 넣을 것과 뺄 것을 나눈다. 빼는 폴더는 들어가 보지 않는다.
pub fn gather(dir: &Path, cancelled: &dyn Fn() -> bool) -> Result<Contents> {
    let project = recognize(dir).ok_or_else(|| AppError::unsupported("프로젝트 폴더가 아닙니다").at(dir))?;
    let root = PathBuf::from(&project.path);
    // 디스크의 맨 위면 이름이 `D:\`처럼 나온다.
    let name: String = project.name.chars().filter(|c| !matches!(c, ':' | '\\' | '/')).collect();
    let name = if name.is_empty() { "프로젝트".to_string() } else { name };
    let mut contents =
        Contents { project, items: Vec::new(), left_out: BTreeMap::new(), links: 0, closed: Vec::new(), name };
    let ignored = text(&root.join(".gitignore"));
    let top = Item {
        name: contents.name.clone(),
        part: Part::Plain,
        is_dir: true,
        size: 0,
        modified: root.metadata().and_then(|meta| meta.modified()).ok(),
        path: root,
    };
    contents.walk(top, &ignored, cancelled)?;
    Ok(contents)
}

impl Contents {
    fn walk(&mut self, dir: Item, ignored: &str, cancelled: &dyn Fn() -> bool) -> Result<()> {
        if cancelled() {
            return Err(AppError::cancelled());
        }
        let is_top = self.items.is_empty();
        let mut inside: Vec<(String, fs::DirEntry)> = match fs::read_dir(&dir.path) {
            Ok(items) => items.flatten().map(|item| (item.file_name().to_string_lossy().into_owned(), item)).collect(),
            Err(error) => {
                self.closed.push((dir.path.clone(), AppError::from(error).at(&dir.path)));
                return Ok(());
            }
        };
        inside.sort_by(|a, b| a.0.cmp(&b.0));
        let names = inside.iter().map(|(name, _)| name.to_lowercase()).collect();
        let folder = Folder { dir: dir.path.clone(), names };
        let here = if is_top { String::new() } else { folder.text(".gitignore") };
        let (prefix, part) = (format!("{}/", dir.name), dir.part);
        self.items.push(dir);
        for (name, item) in inside {
            let Ok(meta) = item.metadata() else { continue };
            let (path, lower) = (item.path(), name.to_lowercase());
            if is_partial_name(&name) {
                continue;
            }
            if meta.is_symlink() {
                self.links += 1;
                continue;
            }
            let is_named =
                |ignored: &str, is_top: bool| PERHAPS.contains(&lower.as_str()) && ignores(ignored, &lower, is_top);
            let part = if part == Part::Git || lower == ".git" {
                Part::Git
            } else if is_rebuilt(&folder, &lower, meta.is_dir(), &path)
                || meta.is_dir() && (is_named(ignored, is_top) || is_named(&here, true))
            {
                *self.left_out.entry(name).or_default() += 1;
                continue;
            } else if !meta.is_dir() && is_secret(&lower, &path, meta.len()) {
                Part::Secret
            } else {
                Part::Plain
            };
            let size = if meta.is_dir() { 0 } else { meta.len() };
            let name = format!("{prefix}{name}");
            let item = Item { path, name, part, is_dir: meta.is_dir(), size, modified: meta.modified().ok() };
            if item.is_dir {
                self.walk(item, ignored, cancelled)?;
            } else {
                self.items.push(item);
            }
        }
        Ok(())
    }

    fn amount(&self, part: Part) -> Amount {
        let files = self.items.iter().filter(|item| item.part == part && !item.is_dir);
        files.fold(Amount::default(), |sum, item| Amount { files: sum.files + 1, size: sum.size + item.size })
    }

    pub fn plan(&self, dest: &Path) -> BundlePlan {
        let inside = |item: &Item| item.name.split_once('/').map_or(item.name.clone(), |(_, rest)| rest.to_string());
        let mut left_out: Vec<LeftOut> =
            self.left_out.iter().map(|(name, count)| LeftOut { name: name.clone(), count: *count }).collect();
        left_out.sort_by_key(|left| Reverse(left.count));
        BundlePlan {
            project: self.project.clone(),
            file: self.file_name(),
            dest: paths::display(dest),
            contents: self.amount(Part::Plain),
            left_out,
            links: self.links,
            git: self.amount(Part::Git),
            secrets: self.items.iter().filter(|item| item.part == Part::Secret).map(inside).collect(),
            secret: self.amount(Part::Secret),
        }
    }

    pub fn file_name(&self) -> String {
        format!("{}.zip", self.name)
    }

    fn chosen(&self, extras: BundleExtras) -> impl Iterator<Item = &Item> {
        self.items.iter().filter(move |item| match item.part {
            Part::Plain => true,
            Part::Git => extras.git,
            Part::Secret => extras.secrets,
        })
    }

    /// 넣을 항목마다의 크기. 진행률을 셀 때 쓴다.
    pub fn sizes(&self, extras: BundleExtras) -> impl Iterator<Item = u64> + '_ {
        self.chosen(extras).map(|item| item.size)
    }

    /// 새 파일 `to`에 묶는다. 읽지 못한 것이 하나라도 있으면 묶기를 그만두고 읽지 못한 것을 모두 돌려준다.
    /// `progress`에는 다 넣은 항목 수와 지금 넣는 파일에서 읽은 크기를 알린다. `false`를 받으면 멈춘다.
    pub fn write(
        &self,
        to: &Path,
        extras: BundleExtras,
        progress: &mut dyn FnMut(usize, u64) -> bool,
    ) -> Result<Vec<(PathBuf, AppError)>> {
        let mut failed: Vec<(PathBuf, AppError)> = self.closed.clone();
        let mut zip = ZipWriter::new(BufWriter::with_capacity(1 << 20, File::create_new(to).at(to)?));
        let mut buffer = vec![0; 256 << 10];
        for (index, item) in self.chosen(extras).enumerate() {
            if !progress(index, 0) {
                return Err(AppError::cancelled());
            }
            if !failed.is_empty() {
                // 어차피 버릴 zip이다. 무엇을 더 읽지 못하는지만 마저 본다.
                if !item.is_dir {
                    failed.extend(
                        File::open(&item.path).err().map(|e| (item.path.clone(), AppError::from(e).at(&item.path))),
                    );
                }
                continue;
            }
            match add(&mut zip, item, &mut buffer, &mut |read| progress(index, read)) {
                Ok(()) => {}
                // 디스크가 빠졌으면 돌아온 다음에 처음부터 다시 한다.
                Err(Trouble::Source(error)) if error.code != ErrorCode::Disconnected => {
                    failed.push((item.path.clone(), error.at(&item.path)));
                }
                Err(Trouble::Source(error)) => return Err(error.at(&item.path)),
                Err(Trouble::Zip(error)) => return Err(error.at(to)),
            }
        }
        if failed.is_empty() {
            let mut file = zip.finish().map_err(broken).at(to)?;
            file.flush().at(to)?;
        }
        Ok(failed)
    }
}

/// 넣다가 생긴 문제가 원본을 읽다가 난 것인지, zip에 적다가 난 것인지
enum Trouble {
    Source(AppError),
    Zip(AppError),
}

impl From<ZipError> for Trouble {
    fn from(error: ZipError) -> Self {
        Self::Zip(broken(error))
    }
}

fn broken(error: ZipError) -> AppError {
    match error {
        ZipError::Io(error) => error.into(),
        error => AppError::other(error.to_string()),
    }
}

fn add(
    zip: &mut ZipWriter<BufWriter<File>>,
    item: &Item,
    buffer: &mut [u8],
    progress: &mut dyn FnMut(u64) -> bool,
) -> Result<(), Trouble> {
    // zip에는 만든 곳의 시각을 그대로 적는다.
    let time = item.modified.and_then(platform::local_time);
    let time = time.and_then(|t| {
        let [month, day, hour, minute, second] = [t[1], t[2], t[3], t[4], t[5]].map(|n| n as u8);
        DateTime::from_date_and_time(t[0], month, day, hour, minute, second).ok()
    });
    let options = SimpleFileOptions::default().last_modified_time(time.unwrap_or_default());
    if item.is_dir {
        return Ok(zip.add_directory(item.name.as_str(), options)?);
    }
    let mut read = {
        let mut file = File::open(&item.path).map_err(|error| Trouble::Source(error.into()))?;
        move |buffer: &mut [u8]| fill(&mut file, buffer).map_err(|error| Trouble::Source(error.into()))
    };
    let mut length = read(buffer)?;
    let name = item.name.to_lowercase();
    let is_squeezed = SQUEEZED.contains(&paths::split_name(&name, false).1);
    // Windows에서 묶어도 맥과 Linux에서 바로 실행할 수 있게 스크립트에 실행 표시를 한다.
    let is_script = buffer[..length].starts_with(b"#!");
    let options = options
        .compression_method(if is_squeezed { CompressionMethod::Stored } else { CompressionMethod::Deflated })
        .unix_permissions(if is_script { 0o755 } else { 0o644 })
        .system(System::Unix)
        .large_file(item.size >= u64::from(u32::MAX) / 2);
    zip.start_file(item.name.as_str(), options)?;
    let mut done = 0;
    while length > 0 {
        zip.write_all(&buffer[..length]).map_err(|error| Trouble::Zip(error.into()))?;
        done += length as u64;
        if !progress(done) {
            return Err(Trouble::Zip(AppError::cancelled()));
        }
        length = read(buffer)?;
    }
    Ok(())
}

/// 버퍼를 채울 때까지 읽는다. 덜 찼으면 끝까지 읽은 것이다.
fn fill(file: &mut File, buffer: &mut [u8]) -> io::Result<usize> {
    let mut length = 0;
    while length < buffer.len() {
        match file.read(&mut buffer[length..]) {
            Ok(0) => break,
            Ok(read) => length += read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(length)
}

pub(super) fn is_rebuilt(folder: &Folder, name: &str, is_dir: bool, path: &Path) -> bool {
    ANYWHERE.contains(&name)
        // 문서를 열어 둔 동안 오피스가 붙잡고 있는 파일. 읽을 수도 없다.
        || name.starts_with("~$")
        || REBUILT.iter().any(|(beside, rebuilt)| rebuilt.contains(&name) && folder.has_any(beside))
        || is_dir
            && match name {
                "bin" | "obj" => folder.has_kind(&[".csproj", ".fsproj", ".vbproj"]),
                ".vs" => folder.has_kind(&[".sln", ".slnx", ".csproj", ".fsproj", ".vbproj"]),
                "library" | "temp" | "logs" | "usersettings" => folder.has("assets") && folder.has("projectsettings"),
                // 파이썬의 가상 환경은 이름을 마음대로 짓는다.
                _ => path.join("pyvenv.cfg").is_file(),
            }
}

/// `.gitignore`에 이 이름의 폴더를 통째로 빼라고 적혀 있는지. `is_top`은 그 파일과 같은 자리에 있는 폴더인지다.
fn ignores(gitignore: &str, name: &str, is_top: bool) -> bool {
    gitignore.lines().any(|line| {
        let line = line.trim().trim_end_matches('*').trim_end_matches('/').to_lowercase();
        match line.strip_prefix('/') {
            Some(line) => is_top && line == name,
            None => line.strip_prefix("**/").unwrap_or(&line) == name,
        }
    })
}

/// 비밀번호나 열쇠가 들어 있어 보이는 파일인지. 이름만으로 알 수 없으면 앞부분을 읽어 본다.
fn is_secret(name: &str, path: &Path, size: u64) -> bool {
    const NAMES: [&str; 21] = [
        "key.properties",
        "keystore.properties",
        "signing.properties",
        "secrets.properties",
        "secrets.json",
        "secrets.yml",
        "secrets.yaml",
        "secrets.toml",
        "credentials.json",
        "local.settings.json",
        "master.key",
        ".envrc",
        ".netrc",
        "_netrc",
        ".pypirc",
        ".git-credentials",
        ".htpasswd",
        "id_rsa",
        "id_dsa",
        "id_ecdsa",
        "id_ed25519",
    ];
    /// 값을 비워 둔 본보기
    const EXAMPLES: [&str; 5] = [".example", ".sample", ".template", ".dist", ".defaults"];
    const SMALL: u64 = 32 << 10;
    if name.ends_with(".env") || name.starts_with(".env.") {
        return !EXAMPLES.iter().any(|ending| name.ends_with(ending));
    }
    let holds = |words: &str| size <= SMALL && text(path).contains(words);
    NAMES.contains(&name)
        || match paths::split_name(name, false).1 {
            // Android 도구가 만드는 시험용 열쇠는 누구나 가진 것이다.
            ".jks" | ".keystore" => name != "debug.keystore",
            ".p12" | ".pfx" | ".p8" | ".ppk" => true,
            // 공개해도 되는 인증서나 Keynote 문서일 수도 있다.
            ".pem" | ".key" => holds("PRIVATE KEY"),
            // 서버에 접속하는 계정의 열쇠
            ".json" => name.starts_with("client_secret") || holds("\"private_key\""),
            _ => matches!(name, ".npmrc" | ".yarnrc.yml") && holds("uthToken"),
        }
}

/// 따로 고르지 않으면 zip을 둘 폴더. 프로젝트 폴더의 옆이 찾기 쉽다.
/// 디스크의 맨 위에는 관리자만 파일을 만들 수 있기도 해서, 그때는 다운로드 폴더에 둔다.
pub fn usual_dest(project: &Path, is_writable: &dyn Fn(&Path) -> bool) -> PathBuf {
    if let Some(beside) = project.parent().filter(|dir| !paths::is_root(dir) && is_writable(dir)) {
        return beside.to_path_buf();
    }
    let downloads = platform::known_folders().into_iter().find(|folder| folder.name == "다운로드");
    downloads.map_or_else(|| project.to_path_buf(), |folder| PathBuf::from(folder.path))
}

#[cfg(test)]
mod tests {
    use super::{super::tests::plant, *};
    use crate::preview;
    use std::io::Read;

    fn names(contents: &Contents) -> Vec<String> {
        let list = contents.chosen(BundleExtras::default()).filter(|item| !item.is_dir);
        list.map(|item| item.name.split_once('/').unwrap().1.to_string()).collect()
    }

    fn at(files: &[(&str, &str)]) -> (tempfile::TempDir, Contents) {
        let dir = tempfile::tempdir().unwrap();
        plant(&dir.path().join("내 앱"), files);
        let contents = gather(&dir.path().join("내 앱"), &|| false).unwrap();
        (dir, contents)
    }

    #[test]
    fn what_comes_back_by_building_is_left_out() {
        let (_dir, contents) = at(&[
            ("package.json", "{}"),
            ("node_modules/react/index.js", "x"),
            ("packages/web/package.json", "{}"),
            ("packages/web/node_modules/vite/index.js", "x"),
            ("packages/web/.next/cache/1", "x"),
            ("src/node_modules.ts", "x"),
            ("server/Cargo.toml", ""),
            ("server/target/debug/app", "x"),
            ("server/src/target/mod.rs", "x"),
            ("app/build.gradle", ""),
            ("app/build/outputs/app.apk", "x"),
            ("app/local.properties", "sdk.dir=C"),
            ("app/src/build/Tool.kt", "x"),
            ("tools/가상환경/pyvenv.cfg", ""),
            ("tools/가상환경/Lib/x.py", "x"),
            ("tools/run.py", "x"),
            ("tools/__pycache__/run.pyc", "x"),
            ("shop/Shop.csproj", ""),
            ("shop/bin/Debug/Shop.dll", "x"),
            ("scripts/bin/deploy.sh", "x"),
            ("docs/~$설계.docx", "x"),
            ("Thumbs.db", "x"),
        ]);
        assert_eq!(
            names(&contents),
            [
                "app/build.gradle",
                "app/src/build/Tool.kt",
                "package.json",
                "packages/web/package.json",
                "scripts/bin/deploy.sh",
                "server/Cargo.toml",
                "server/src/target/mod.rs",
                "shop/Shop.csproj",
                "src/node_modules.ts",
                "tools/run.py",
            ]
        );
        let plan = contents.plan(Path::new("/tmp"));
        assert_eq!(plan.left_out[0], LeftOut { name: "node_modules".into(), count: 2 });
        assert_eq!(plan.left_out.iter().map(|left| left.count).sum::<u32>(), 11);
        assert_eq!(plan.contents, Amount { files: 10, size: 9 });
    }

    #[test]
    fn folders_with_everyday_names_go_only_when_git_ignores_them() {
        let files = [("package.json", "{}"), ("dist/app.js", "x"), ("docs/dist/a.md", "x"), ("web/out/a", "x")];
        assert_eq!(names(&at(&files).1), ["dist/app.js", "docs/dist/a.md", "package.json", "web/out/a"]);
        let with = |gitignore| at(&[&files[..], &[(".gitignore", gitignore)]].concat()).1;
        assert_eq!(names(&with("# 결과\n/dist\n")), [".gitignore", "docs/dist/a.md", "package.json", "web/out/a"]);
        assert_eq!(names(&with("dist/\r\n**/out/*\r\n")), [".gitignore", "package.json"]);
        assert_eq!(names(&with("!dist\ndist/*.map\n*.log")).len(), 5);
        // 안쪽 폴더에 따로 적어 둔 것
        let nested = at(&[&files[..], &[("web/.gitignore", "/out/")]].concat()).1;
        assert_eq!(names(&nested), ["dist/app.js", "docs/dist/a.md", "package.json", "web/.gitignore"]);
    }

    #[test]
    fn secrets_and_history_are_counted_apart() {
        let key = "-----BEGIN PRIVATE KEY-----\n";
        let (_dir, contents) = at(&[
            ("pubspec.yaml", "sdk: flutter"),
            (".git/config", "12345"),
            (".git/objects/ab/node_modules", "1"),
            (".env", "TOKEN=1"),
            (".env.production", "TOKEN=1"),
            (".env.example", "TOKEN="),
            ("docker/db.env", "PASSWORD=1"),
            ("android/key.properties", "storePassword=1"),
            ("android/app/upload.JKS", "x"),
            ("android/app/debug.keystore", "x"),
            ("certs/server.pem", key),
            ("certs/public.pem", "-----BEGIN CERTIFICATE-----"),
            ("발표.key", "PK"),
            ("firebase.json", "{\"private_key\": \"x\"}"),
            ("data.json", "{\"key\": 1}"),
            (".npmrc", "registry=https://example.com"),
        ]);
        let plan = contents.plan(Path::new("/tmp"));
        assert_eq!(
            plan.secrets,
            [
                ".env",
                ".env.production",
                "android/app/upload.JKS",
                "android/key.properties",
                "certs/server.pem",
                "docker/db.env",
                "firebase.json",
            ]
        );
        assert_eq!((plan.git, plan.secret.files, plan.contents.files), (Amount { files: 2, size: 6 }, 7, 7));
    }

    #[test]
    fn a_folder_that_is_not_a_project_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        plant(dir.path(), &[("메모.txt", "x")]);
        assert_eq!(gather(dir.path(), &|| false).err().unwrap().code, ErrorCode::Unsupported);
        plant(dir.path(), &[("package.json", "{}")]);
        assert_eq!(gather(dir.path(), &|| true).err().unwrap().code, ErrorCode::Cancelled);
    }

    #[test]
    fn the_zip_reads_back_as_it_was() {
        let long = "가나다라".repeat(200_000);
        let (dir, contents) = at(&[
            ("package.json", "{}"),
            ("한글 이름.txt", &long),
            ("gradlew", "#!/bin/sh\n"),
            ("그림.png", "png"),
            ("빈 폴더/", ""),
            (".git/HEAD", "ref"),
            (".env", "A=1"),
        ]);
        let file = dir.path().join("a.zip");
        let mut seen = Vec::new();
        let extras = BundleExtras { git: true, secrets: false };
        let failed = contents.write(&file, extras, &mut |index, read| {
            seen.push((index, read));
            true
        });
        assert!(failed.unwrap().is_empty());
        let total: u64 = contents.sizes(extras).sum();
        assert_eq!(total, long.len() as u64 + 2 + 10 + 3 + 3);
        assert!(seen.is_sorted() && seen.iter().any(|(_, read)| *read == long.len() as u64));

        let mut zip = zip::ZipArchive::new(File::open(&file).unwrap()).unwrap();
        let mut read = String::new();
        zip.by_name("내 앱/한글 이름.txt").unwrap().read_to_string(&mut read).unwrap();
        assert!(read == long);
        assert_eq!(zip.by_name("내 앱/gradlew").unwrap().unix_mode(), Some(0o100755));
        assert!(file.metadata().unwrap().len() < long.len() as u64 / 10);
        // 앱의 미리보기로도 같은 것이 보인다.
        let listed = preview::archive::list(&file).unwrap();
        let mut paths: Vec<&str> = listed.entries.iter().map(|entry| entry.path.as_str()).collect();
        paths.sort();
        let expected = [
            "내 앱",
            "내 앱/.git",
            "내 앱/.git/HEAD",
            "내 앱/gradlew",
            "내 앱/package.json",
            "내 앱/그림.png",
            "내 앱/빈 폴더",
            "내 앱/한글 이름.txt",
        ];
        assert_eq!(paths, expected);
        let now = platform::local_time(SystemTime::now()).unwrap();
        assert!(listed.entries[0].modified.as_ref().unwrap().starts_with(&format!("{:04}-{:02}", now[0], now[1])));
    }

    #[cfg(unix)]
    #[test]
    fn links_are_left_out_and_unreadable_files_are_all_named() {
        let (dir, _) = at(&[("package.json", "{}"), ("a.txt", "x"), ("b.txt", "x"), ("c.txt", "x")]);
        let root = dir.path().join("내 앱");
        std::os::unix::fs::symlink("/", root.join("뿌리")).unwrap();
        let contents = gather(&root, &|| false).unwrap();
        assert_eq!(contents.plan(&root).links, 1);
        // 목록을 만든 다음에 사라진 파일
        fs::remove_file(root.join("a.txt")).unwrap();
        fs::remove_file(root.join("c.txt")).unwrap();
        let failed = contents.write(&dir.path().join("a.zip"), Default::default(), &mut |_, _| true).unwrap();
        let names: Vec<String> = failed.iter().map(|(path, _)| paths::file_name(path)).collect();
        assert_eq!(names, ["a.txt", "c.txt"]);
        assert_eq!(failed[0].1.code, ErrorCode::NotFound);
        let stopped = contents.write(&dir.path().join("b.zip"), Default::default(), &mut |index, _| index < 2);
        assert_eq!(stopped.unwrap_err().code, ErrorCode::Cancelled);
    }

    #[test]
    fn the_zip_goes_beside_the_project_unless_that_is_not_allowed() {
        let project = Path::new(if cfg!(windows) { r"D:\일\앱" } else { "/일/앱" });
        let beside = usual_dest(project, &|_| true);
        assert_eq!(beside, project.parent().unwrap());
        assert_ne!(usual_dest(project, &|_| false), beside);
        let top = project.parent().unwrap();
        assert_ne!(usual_dest(top, &|_| true), top.parent().unwrap());
    }
}
