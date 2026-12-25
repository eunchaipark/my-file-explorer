//! 둘러보기와 계획 확인을 실제 파일로 확인한다.

use super::*;
use crate::{
    error::ErrorCode,
    model::{TidyCopy, TidyMove, TidyPlan},
};
use std::io::Write;

/// 이름과 내용으로 폴더를 꾸민다. 이름이 `/`로 끝나면 빈 폴더다.
fn planted(files: &[(&str, &[u8])]) -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("정리할 곳");
    fs::create_dir(&root).unwrap();
    for (name, bytes) in files {
        let path = join(&root, name);
        if name.ends_with('/') {
            fs::create_dir_all(&path).unwrap();
        } else {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, bytes).unwrap();
        }
    }
    (tmp, root)
}

fn seen(root: &Path) -> TidyLook {
    look_within(&Borders::default(), root, &|| false).unwrap()
}

/// `폴더: 그대로 두는 까닭, 든 것의 수`
fn folders(look: &TidyLook) -> Vec<(&str, Option<KeptFolder>, u32)> {
    look.folders.iter().map(|folder| (folder.path.as_str(), folder.kept, folder.items)).collect()
}

fn files(look: &TidyLook) -> Vec<String> {
    let place = |file: &TidyFile| match look.folders[file.folder as usize].path.as_str() {
        "" => file.name.clone(),
        path => format!("{path}/{}", file.name),
    };
    look.files.iter().map(place).collect()
}

#[test]
fn a_look_lists_files_and_folders_from_the_outside_in() {
    let (_tmp, root) = planted(&[
        ("나.txt", b"12"),
        ("가.txt", b"1"),
        ("영수증/5월/a.pdf", b""),
        ("영수증/b.pdf", b""),
        ("빈 폴더/", b""),
        (".숨김/x.txt", b""),
        (".메모", b""),
    ]);
    let look = seen(&root);
    assert_eq!(files(&look), [".메모", "가.txt", "나.txt", "영수증/b.pdf", "영수증/5월/a.pdf"]);
    let shown: Vec<_> = folders(&look).into_iter().filter(|(path, ..)| !path.starts_with(".숨김")).collect();
    assert_eq!(shown, [("", None, 6), ("빈 폴더", None, 0), ("영수증", None, 2), ("영수증/5월", None, 1)]);
    assert!(look.folders.iter().any(|folder| folder.path == ".숨김" && folder.kept == Some(KeptFolder::Hidden)));
    assert_eq!((look.files[2].size, look.files[0].hidden), (2, true));
    assert!(!look.cut && look.refused.is_none());
}

#[test]
fn folders_whose_files_need_each_other_are_kept_whole() {
    let (_tmp, root) = planted(&[
        ("앱/package.json", b"{}"),
        ("앱/src/a.ts", b""),
        ("게임/game.exe", b""),
        ("게임/data.dll", b""),
        ("설치한 것/unins000.exe", b""),
        ("설치한 것/설명서.pdf", b""),
        ("기사.html", b""),
        ("기사_files/그림.png", b""),
        ("누리집/index.html", b""),
        ("누리집/css/a.css", b""),
        ("영상/여행.prproj", b""),
        ("영상/바다.mp4", b""),
        ("컴퓨터/win.vmx", b""),
        ("My Games/세이브/1.sav", b""),
        // 문서가 여럿이면 프로그램이 하나 섞여 있어도 사람이 쓰는 폴더다.
        ("받은 것/tool.exe", b""),
        ("받은 것/tool.dll", b""),
        ("받은 것/1.pdf", b""),
        ("받은 것/2.hwp", b""),
        ("받은 것/3.docx", b""),
        // 짝이 되는 페이지가 없으면 이름만 그런 폴더다.
        ("my_files/a.txt", b""),
        ("index만/index.html", b""),
    ]);
    use KeptFolder::*;
    let look = seen(&root);
    let kept: Vec<_> = look.folders[1..].iter().map(|folder| (folder.path.as_str(), folder.kept)).collect();
    let wanted = [
        ("My Games", Some(Program)),
        ("index만", None),
        ("my_files", None),
        ("게임", Some(Program)),
        ("기사_files", Some(Web)),
        ("누리집", Some(Web)),
        ("받은 것", None),
        ("설치한 것", Some(Program)),
        ("앱", Some(Project)),
        ("영상", Some(Project)),
        ("컴퓨터", Some(Program)),
    ];
    let sorted = |list: &[(&str, Option<KeptFolder>)]| {
        let mut list: Vec<String> = list.iter().map(|one| format!("{one:?}")).collect();
        list.sort();
        list
    };
    assert_eq!(sorted(&kept), sorted(&wanted));
    // 그대로 두는 폴더의 안은 보지 않는다.
    assert!(!files(&look).iter().any(|path| path.contains("a.ts") || path.contains("바다.mp4")));
}

#[test]
fn places_programs_depend_on_are_refused() {
    let (_tmp, root) = planted(&[
        ("Windows/System32/a.dll", b""),
        ("Users/minji/Downloads/requirements.txt", b""),
        ("Users/minji/Downloads/받은 것/a.pdf", b""),
        ("앱/package.json", b""),
        ("앱/그림/a.png", b""),
        ("자료/a.pdf", b""),
    ]);
    let at = |path: &str| join(&root, path);
    let borders = Borders {
        off: OffLimits { closed: vec![at("Windows")], bare: vec![root.clone(), at("Users"), at("Users/minji")] },
        places: vec![at("Users/minji/Downloads")],
    };
    let refused = |path: &str| look_within(&borders, &at(path), &|| false).unwrap().refused;
    assert_eq!(refused(""), Some(Untidy::Home));
    assert_eq!(refused("Users/minji"), Some(Untidy::Home));
    assert_eq!(refused("Windows"), Some(Untidy::System));
    assert_eq!(refused("Windows/System32"), Some(Untidy::System));
    assert_eq!(refused("앱"), Some(Untidy::Project));
    assert_eq!(refused("앱/그림"), Some(Untidy::Project));
    assert_eq!(refused("자료"), None);
    // 다운로드에 남의 설정 파일이 섞여 있어도 다운로드는 정리할 수 있다.
    assert_eq!(refused("Users/minji/Downloads"), None);
    assert_eq!(refused("Users/minji/Downloads/받은 것"), None);
    // 안에서 만난 바탕화면이나 문서는 자리째 그대로 둔다.
    let open = Borders { off: OffLimits::default(), ..borders };
    let look = look_within(&open, &at("Users"), &|| false).unwrap();
    assert_eq!(folders(&look)[2], ("minji/Downloads", Some(KeptFolder::Place), 0));
}

#[test]
fn too_many_files_are_cut_with_the_nearest_first() {
    let (_tmp, root) = planted(&[("안/깊은 것.txt", b"")]);
    for n in 0..MOST_FILES {
        fs::write(root.join(format!("{n}")), b"").unwrap();
    }
    let look = seen(&root);
    assert_eq!((look.files.len(), look.cut), (MOST_FILES, true));
    assert_eq!(look.folders[1].kept, Some(KeptFolder::Unread));
}

#[cfg(unix)]
#[test]
fn links_are_not_followed() {
    let (_tmp, root) = planted(&[("진짜/a.txt", b""), ("파일.txt", b"")]);
    std::os::unix::fs::symlink(root.join("진짜"), root.join("가리키는 폴더")).unwrap();
    std::os::unix::fs::symlink(root.join("파일.txt"), root.join("가리키는 파일.txt")).unwrap();
    let look = seen(&root);
    assert_eq!(files(&look), ["파일.txt", "진짜/a.txt"]);
    assert_eq!(folders(&look)[1], ("가리키는 폴더", Some(KeptFolder::Link), 0));
}

/// 크기와 이름을 앞에 적은 MP4의 상자
fn boxed(name: &[u8; 4], body: &[u8]) -> Vec<u8> {
    [&(body.len() as u32 + 8).to_be_bytes(), &name[..], body].concat()
}

#[test]
fn facts_for_names_are_read_from_inside_the_files() {
    let film = |seconds: u32| {
        let times = [&[0, 0, 0, 0], &seconds.to_be_bytes()[..], &[0; 92]].concat();
        let inside = [boxed(b"udta", &[1, 2, 3]), boxed(b"mvhd", &times)].concat();
        [boxed(b"ftyp", b"isom"), boxed(b"mdat", &[0; 5000]), boxed(b"moov", &inside)].concat()
    };
    // 2024-05-03T05:13:20Z
    let when = 1_714_713_200u32 + 2_082_844_800;
    let mut hwpx = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    hwpx.start_file("Preview/PrvText.txt", zip::write::SimpleFileOptions::default()).unwrap();
    hwpx.write_all("\r\n<제주 여행 계획><2026년>\r\n본문".as_bytes()).unwrap();
    let hwpx = hwpx.finish().unwrap().into_inner();
    let mut hwp = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())).unwrap();
    let text: Vec<u8> = "\r\n  회의록  \r\n".encode_utf16().flat_map(u16::to_le_bytes).collect();
    hwp.create_stream("PrvText").unwrap().write_all(&text).unwrap();
    let hwp = hwp.into_inner().into_inner();
    let (_tmp, root) = planted(&[
        ("a.mp4", &film(when)),
        ("모름.mov", &film(0)),
        ("깨짐.mp4", b"\0\0\0\x01moov"),
        ("새 문서.hwpx", &hwpx),
        ("새 문서.hwp", &hwp),
        ("새 텍스트 문서.txt", "\n---\n# 장보기  목록\n우유".as_bytes()),
        ("빈 것.txt", b""),
        ("그림.jpg", b"not a picture"),
        ("모르는 것.xyz", b"abc"),
    ]);
    let read = |name: &str| details(&root, &[name.to_string()], &|| false).unwrap().remove(0);
    let title = |name: &str| read(name).title;
    assert_eq!(read("a.mp4").filmed, Some(1_714_713_200_000));
    assert_eq!((read("모름.mov").filmed, read("깨짐.mp4").filmed), (None, None));
    assert_eq!(title("새 문서.hwpx").as_deref(), Some("제주 여행 계획"));
    assert_eq!(title("새 문서.hwp").as_deref(), Some("회의록"));
    assert_eq!(title("새 텍스트 문서.txt").as_deref(), Some("장보기 목록"));
    for name in ["빈 것.txt", "그림.jpg", "모르는 것.xyz", "없는 것.txt"] {
        assert_eq!(read(name), Default::default(), "{name}");
    }
    let cancelled = details(&root, &["a.mp4".into()], &|| true).unwrap_err();
    assert_eq!(cancelled.code, ErrorCode::Cancelled);
}

#[test]
fn files_with_the_same_content_are_found_together() {
    let long = vec![7u8; 200_000];
    let mut other = long.clone();
    *other.last_mut().unwrap() = 8;
    let (_tmp, root) =
        planted(&[("가", &long), ("나", &long), ("다", &other), ("라", b"1"), ("마", b"1"), ("바", b"2")]);
    let list: Vec<String> = ["다", "나", "가", "바", "마", "라", "없음"].map(String::from).to_vec();
    assert_eq!(same(&root, &list, &|| false).unwrap(), [["가", "나"], ["라", "마"]]);
    assert_eq!(same(&root, &list, &|| true).unwrap_err().code, ErrorCode::Cancelled);
}

fn route(from: &str, to: &str) -> TidyMove {
    TidyMove { from: from.into(), to: to.into() }
}

#[test]
fn a_plan_may_not_reach_outside_the_folder_or_into_kept_ones() {
    let (_tmp, root) = planted(&[
        ("a.txt", b""),
        ("앱/package.json", b""),
        ("앱/b.txt", b""),
        ("묶음/c.txt", b""),
        ("겹침/겹침/d.txt", b""),
    ]);
    let check = |plan: TidyPlan| Steps::check_anywhere(&root, &plan).map_err(|error| error.code);
    let moves = |from: &str, to: &str| check(TidyPlan { moves: vec![route(from, to)], ..Default::default() });
    let outside = Err(ErrorCode::Unsupported);
    assert_eq!(moves("a.txt", "묶음/a.txt").unwrap().moves, [(root.join("a.txt"), root.join("묶음").join("a.txt"))]);
    for (from, to) in [
        ("../a.txt", "a.txt"),
        ("a.txt", "../a.txt"),
        ("a.txt", "묶음/../../a.txt"),
        ("a.txt", ""),
        ("a.txt", "묶음//a.txt"),
        ("a.txt", "/a.txt"),
        ("앱/b.txt", "b.txt"),
        ("a.txt", "앱/a.txt"),
    ] {
        assert_eq!(moves(from, to), outside, "{from} → {to}");
    }
    if cfg!(windows) {
        for to in [r"묶음\..\..\a.txt", r"C:\a.txt", "a.txt:b"] {
            assert_eq!(moves("a.txt", to), outside, "{to}");
        }
    }
    let copies = vec![TidyCopy { path: "앱/b.txt".into(), same: "a.txt".into() }];
    assert_eq!(check(TidyPlan { copies, ..Default::default() }), outside);
    assert_eq!(check(TidyPlan { emptied: vec!["".into()], ..Default::default() }), outside);
    assert_eq!(check(TidyPlan { emptied: vec!["앱".into()], ..Default::default() }), outside);
    assert_eq!(check(TidyPlan { renames: vec![route("묶음", "겹침/묶음")], ..Default::default() }), outside);
    assert_eq!(check(TidyPlan { lifted: vec![route("겹침/겹침", "묶음")], ..Default::default() }), outside);
    assert_eq!(check(TidyPlan { lifted: vec![route("묶음", "")], ..Default::default() }), outside);
}

#[test]
fn steps_that_cannot_be_done_do_not_hold_up_the_rest() {
    let (_tmp, root) = planted(&[("a.txt", b""), ("b.txt", b""), ("묶음/", b"")]);
    let plan = TidyPlan {
        folders: vec!["새것".into(), "새것/안".into(), "묶음".into(), "con".into()],
        moves: vec![
            route("a.txt", "새것/안/a.txt"),
            route("b.txt", "없는 폴더/b.txt"),
            route("b.txt", "묶음/끝나는 점."),
        ],
        emptied: vec!["사라진 것".into()],
        ..Default::default()
    };
    let steps = Steps::check_anywhere(&root, &plan).unwrap();
    assert_eq!(steps.folders, [root.join("새것"), root.join("새것").join("안"), root.join("묶음")]);
    assert_eq!(steps.moves.len(), 1);
    let refused: Vec<_> = steps.refused.iter().map(|(path, error)| (paths::file_name(path), error.code)).collect();
    use ErrorCode::*;
    let wanted = [("con", InvalidName), ("b.txt", NotFound), ("b.txt", InvalidName), ("사라진 것", NotFound)];
    assert_eq!(refused, wanted.map(|(name, code)| (name.to_string(), code)));
}
