use super::{
    pack::{file_name, plan, usual_dest, Parcel},
    *,
};
use crate::paths;
use ::zip::unstable::write::FileOptionsExt;
use encoding_rs::EUC_KR;
use std::{fs, io::Cursor};
use unicode_normalization::UnicodeNormalization;

/// 다른 프로그램이 만든 것처럼, 한 바이트씩 적어 만드는 zip의 파일 하나. 누르지 않고 그대로 넣는다.
#[derive(Clone, Default)]
pub struct Raw {
    pub name: Vec<u8>,
    pub data: Vec<u8>,
    pub flags: u16,
    pub method: u16,
    /// 만든 곳. Windows는 0, Unix는 3
    pub made_by: u8,
    pub mode: u32,
    pub extra: Vec<u8>,
    /// 실제와 다르게 적을 크기
    pub claims: Option<u32>,
}

pub fn raw(name: impl AsRef<[u8]>, data: impl AsRef<[u8]>) -> Raw {
    Raw { name: name.as_ref().to_vec(), data: data.as_ref().to_vec(), ..Raw::default() }
}

/// 2024-05-03 14:13:20
const TIME: [u16; 2] = [14 << 11 | 13 << 5 | 10, 44 << 9 | 5 << 5 | 3];

pub fn zip_of(items: &[Raw]) -> Vec<u8> {
    let (mut out, mut list) = (Vec::new(), Vec::new());
    for item in items {
        let at = out.len() as u32;
        let mut common = Vec::new();
        for value in [20, item.flags, item.method, TIME[0], TIME[1]] {
            common.extend_from_slice(&u16::to_le_bytes(value));
        }
        let length = item.data.len() as u32;
        for value in [crc32fast::hash(&item.data), length, item.claims.unwrap_or(length)] {
            common.extend_from_slice(&value.to_le_bytes());
        }
        common.extend_from_slice(&(item.name.len() as u16).to_le_bytes());
        common.extend_from_slice(&(item.extra.len() as u16).to_le_bytes());
        out.extend([&b"PK\x03\x04"[..], &common, &item.name, &item.extra, &item.data].concat());
        list.extend([&b"PK\x01\x02"[..], &[20, item.made_by], &common, &[0; 6]].concat());
        list.extend([&(item.mode << 16).to_le_bytes()[..], &at.to_le_bytes(), &item.name, &item.extra].concat());
    }
    let count = (items.len() as u16).to_le_bytes();
    let (from, length) = ((out.len() as u32).to_le_bytes(), (list.len() as u32).to_le_bytes());
    out.extend([&list[..], b"PK\x05\x06", &[0; 4], &count, &count, &length, &from, &[0, 0]].concat());
    out
}

struct Lab(tempfile::TempDir);

impl Lab {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    fn put(&self, name: &str, bytes: impl AsRef<[u8]>) -> PathBuf {
        let path = self.0.path().join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, bytes).unwrap();
        path
    }

    fn open(&self, items: &[Raw]) -> (Zip, Contents) {
        Zip::open(&self.put("묶음.zip", zip_of(items))).unwrap()
    }

    /// 고른 것을 압축한다.
    fn pack(&self, paths: &[PathBuf], password: Option<&str>) -> PathBuf {
        let to = self.0.path().join("만든 것.zip");
        let _ = fs::remove_file(&to);
        let password = password.map(Secret::new);
        let failed = Parcel::gather(paths, &|| false).unwrap().write(&to, password.as_ref(), &mut |_, _| true).unwrap();
        assert!(failed.is_empty(), "{failed:?}");
        to
    }
}

fn names(contents: &Contents) -> Vec<String> {
    let name = |entry: &Entry| entry.parts.join("/") + if entry.is_dir { "/" } else { "" };
    contents.entries.iter().map(name).collect()
}

fn read(zip: &mut Zip, entry: &Entry, key: Option<&Key>) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    zip.unpack(entry, key, &mut out, &mut |_| true).map(|_| out)
}

#[test]
fn lists_what_will_be_made() {
    let lab = Lab::new();
    let old = |name| EUC_KR.encode(name).0.into_owned();
    let (mut zip, contents) = lab.open(&[
        raw(old("사진/"), ""),
        raw(old("사진/바다.jpg"), "파도"),
        raw(old("사진\\메모.txt"), "메모"),
        raw("__MACOSX/._a", "표시"),
        raw("photo/.DS_Store", "표시"),
        // 이름 끝에 `/`를 적지 않고 폴더라는 표시만 해 둔 것
        Raw { made_by: 3, mode: 0o040_755, ..raw(old("사진/빈 폴더"), "") },
    ]);
    assert_eq!(names(&contents), ["사진/", "사진/바다.jpg", "사진/메모.txt", "사진/빈 폴더/"]);
    assert_eq!(contents.top(), Some(Top::Folder("사진")));
    assert_eq!((contents.files(), contents.size()), (2, 12));
    assert_eq!(read(&mut zip, &contents.entries[1], None).unwrap(), "파도".as_bytes());
    // 적힌 시각은 이 컴퓨터의 시각이다.
    let time = zip.modified(&contents.entries[1]).unwrap();
    assert_eq!(platform::local_time(time), Some([2024, 5, 3, 14, 13, 20]));
}

#[test]
fn what_is_at_the_top() {
    let lab = Lab::new();
    for (items, wanted) in [
        (vec!["a.txt"], Some(Top::File("a.txt"))),
        (vec!["a/"], Some(Top::Folder("a"))),
        (vec!["a/b.txt"], Some(Top::Folder("a"))),
        (vec!["a/b.txt", "a/c/d.txt", "A/e.txt"], Some(Top::Folder("a"))),
        (vec!["a.txt", "b.txt"], Some(Top::Several)),
        (vec!["a/b.txt", "c.txt"], Some(Top::Several)),
        // 이름이 같은 파일과 폴더
        (vec!["a", "a/b.txt"], Some(Top::Several)),
        (vec!["__MACOSX/a", "a.txt"], Some(Top::File("a.txt"))),
        (vec![], None),
        (vec!["/"], None),
    ] {
        let items: Vec<_> = items.iter().map(|name| raw(name, "")).collect();
        assert_eq!(lab.open(&items).1.top(), wanted, "{:?}", names(&lab.open(&items).1));
    }
}

#[test]
fn nothing_escapes_and_links_are_left_out() {
    let lab = Lab::new();
    let link = Raw { made_by: 3, mode: 0o120_777, ..raw("자료/바로 가는 곳", "/etc") };
    let certificate = Raw { flags: 0x41, ..raw("인증서.txt", "x") };
    let contents =
        lab.open(&[raw("../밖.txt", "x"), raw("a/../../밖.txt", "x"), link, certificate, raw("C:\\w\\안.txt", "x")]);
    let contents = contents.1;
    assert_eq!(names(&contents), ["w/안.txt"]);
    assert_eq!(contents.links, 1);
    let refused: Vec<_> = contents.refused.iter().map(|(name, error)| (name.as_str(), error.code)).collect();
    let code = ErrorCode::Unsupported;
    assert_eq!(refused, [("../밖.txt", code), ("a/../../밖.txt", code), ("인증서.txt", code)]);
}

#[test]
fn a_zip_that_lies_about_its_size_is_stopped() {
    let lab = Lab::new();
    let more = Raw { claims: Some(3), ..raw("더.txt", "0123456789") };
    let less = Raw { claims: Some(30), ..raw("덜.txt", "0123456789") };
    let (mut zip, contents) = lab.open(&[more, less]);
    for entry in &contents.entries {
        let mut out = Vec::new();
        let error = zip.unpack(entry, None, &mut out, &mut |_| true).unwrap_err();
        assert_eq!(error.message, damaged().message);
        assert!(out.len() <= 10);
    }
}

#[test]
fn damaged_files_do_not_spoil_the_others() {
    let lab = Lab::new();
    let mut bytes = zip_of(&[raw("하나.txt", "처음 것"), raw("둘.txt", "다음 것"), raw("셋.txt", "끝의 것")]);
    let at = bytes.windows(4).position(|part| part == "다음".as_bytes().split_at(4).0).unwrap();
    bytes[at] ^= 0x55;
    let (mut zip, contents) = Zip::open(&lab.put("묶음.zip", &bytes)).unwrap();
    let each: Vec<_> = contents.entries.iter().map(|entry| read(&mut zip, entry, None).ok()).collect();
    assert_eq!(each, [Some("처음 것".into()), None, Some("끝의 것".into())]);
    // 한 바이트씩 망가뜨려도 멈추거나 꺼지지 않고, 밖을 가리키는 이름이 나오지 않는다.
    let whole = zip_of(&[raw("a/b.txt", "내용"), Raw { made_by: 3, ..raw("c.txt", "다른 내용") }]);
    for at in 0..whole.len() {
        for value in [0, 0x7F, 0xFF, b'/'] {
            let mut broken = whole.clone();
            broken[at] = value;
            let Ok((mut zip, contents)) = Zip::open(&lab.put("망가진 것.zip", &broken)) else { continue };
            for entry in &contents.entries {
                assert!(!entry.parts.iter().any(|part| part == ".." || part.contains(['/', '\\', ':'])));
                let _ = (zip.modified(entry), read(&mut zip, entry, None));
            }
        }
    }
}

#[test]
fn unreadable_files_say_why() {
    let lab = Lab::new();
    let open =
        |name: &str, bytes: &[u8]| Zip::open(&lab.put(name, bytes)).err().map(|error| (error.code, error.message));
    let not_zip = Some((ErrorCode::Other, "압축 파일이 손상되었거나 zip이 아니어서 열 수 없습니다".to_string()));
    let whole = zip_of(&[raw("a.txt", "내용")]);
    for bytes in [&b""[..], b"PK", b"not a zip at all", &whole[..whole.len() - 10]] {
        assert_eq!(open("망가진 것.zip", bytes), not_zip);
    }
    lab.put("나눈 것.z01", "앞부분");
    let split = open("나눈 것.zip", &whole[10..]).unwrap();
    assert_eq!(split, (ErrorCode::Unsupported, "여러 개로 나눈 압축 파일은 아직 풀 수 없습니다".into()));
    let missing = Zip::open(&lab.0.path().join("없는 것.zip")).err().unwrap();
    assert_eq!(missing.code, ErrorCode::NotFound);
    let (mut zip, contents) = lab.open(&[Raw { method: 97, ..raw("소리.wav", "x") }]);
    let error = read(&mut zip, &contents.entries[0], None).unwrap_err();
    assert_eq!(error.message, "이 앱이 아직 풀지 못하는 방식으로 압축한 파일입니다");
}

#[test]
fn a_changed_zip_is_not_continued() {
    let lab = Lab::new();
    let (mut zip, contents) = lab.open(&[raw("a.txt", "내용")]);
    zip.reopen().unwrap();
    assert_eq!(read(&mut zip, &contents.entries[0], None).unwrap(), "내용".as_bytes());
    lab.put("묶음.zip", zip_of(&[raw("a.txt", "다른 내용")]));
    assert_eq!(zip.reopen().unwrap_err().code, ErrorCode::Changed);
}

#[test]
fn optional_times_are_used_when_written() {
    let lab = Lab::new();
    let ticks = (11_644_473_600 + 1_700_000_000u64) * 10_000_000 + 5_000_000;
    let ntfs = [&0x0Au16.to_le_bytes()[..], &32u16.to_le_bytes(), &[0; 4], &[1, 0, 24, 0]].concat();
    let ntfs = [&ntfs[..], &ticks.to_le_bytes(), &[0; 16]].concat();
    let unix = [&b"UT"[..], &5u16.to_le_bytes(), &[1], &1_600_000_000u32.to_le_bytes()].concat();
    let (mut zip, contents) =
        lab.open(&[Raw { extra: [&unix[..], &ntfs].concat(), ..raw("a", "") }, Raw { extra: unix, ..raw("b", "") }]);
    let times: Vec<_> = contents.entries.iter().map(|entry| zip.modified(entry).unwrap()).collect();
    let at = |millis| SystemTime::UNIX_EPOCH + Duration::from_millis(millis);
    assert_eq!(times, [at(1_700_000_000_500), at(1_600_000_000_000)]);
}

#[test]
fn odd_extra_data_does_not_close_the_zip() {
    let lab = Lab::new();
    let name = "하늘.txt".as_bytes();
    let field = |id: u16, data: &[u8]| [&id.to_le_bytes()[..], &(data.len() as u16).to_le_bytes(), data].concat();
    let utf8 = |crc: u32| field(0x7075, &[&[1][..], &crc.to_le_bytes(), name].concat());
    for (extra, wanted) in [
        (utf8(crc32fast::hash(b"??.txt")), "하늘.txt"),
        (field(0xCAFE, b""), "__.txt"),
        (vec![0], "__.txt"),
        (vec![0; 7], "__.txt"),
        (field(0x0A, &[0; 4]), "__.txt"),
    ] {
        let (mut zip, contents) = lab.open(&[Raw { extra, ..raw("??.txt", "내용") }]);
        assert_eq!(names(&contents), [wanted]);
        assert_eq!(read(&mut zip, &contents.entries[0], None).unwrap(), "내용".as_bytes());
    }
}

#[test]
fn packs_and_unpacks_the_same_things() {
    let lab = Lab::new();
    let long: String = (0..90_000).map(|n| format!("{n}\n")).collect();
    let photos = lab.put("일/사진/바다.jpg", "파도").parent().unwrap().to_path_buf();
    lab.put("일/사진/깊은 곳/긴 글.txt", &long);
    fs::create_dir(photos.join("빈 폴더")).unwrap();
    let old = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    fs::File::options().write(true).open(photos.join("바다.jpg")).unwrap().set_modified(old).unwrap();
    let script = lab.put("일/실행.sh", "#!/bin/sh\n");
    // 다른 폴더에서 고른 같은 이름
    let other = lab.put("둘/사진", "이름만 같은 파일");
    for password in [None, Some("비밀 번호 1!")] {
        let to = lab.pack(&[photos.clone(), script.clone(), other.clone()], password);
        let (mut zip, contents) = Zip::open(&to).unwrap();
        let wanted = ["사진/", "사진/깊은 곳/", "사진/깊은 곳/긴 글.txt", "사진/바다.jpg", "사진/빈 폴더/"];
        assert_eq!(names(&contents), [&wanted[..], &["실행.sh", "사진 (2)"]].concat());
        assert_eq!(contents.top(), Some(Top::Several));
        let key = zip.unlock(&contents, &password.map(Secret::new).into_iter().collect::<Vec<_>>()).unwrap();
        assert_eq!(key.is_some(), password.is_some());
        let mut of = |at: usize| read(&mut zip, &contents.entries[at], key.as_ref()).unwrap();
        assert!(of(2) == long.as_bytes());
        assert_eq!(of(3), "파도".as_bytes());
        assert_eq!(of(6), "이름만 같은 파일".as_bytes());
        assert_eq!(zip.modified(&contents.entries[3]), Some(old));
        if password.is_some() {
            let mut code = |secrets: &[&str]| {
                let secrets: Vec<_> = secrets.iter().map(|text| Secret::new(*text)).collect();
                zip.unlock(&contents, &secrets).map(|_| ()).map_err(|error| error.code)
            };
            assert_eq!(code(&[]), Err(ErrorCode::Locked));
            assert_eq!(code(&["틀린 것", "비밀 번호"]), Err(ErrorCode::Locked));
            assert_eq!(code(&["틀린 것", "비밀 번호 1!"]), Ok(()));
        }
    }
}

#[test]
fn unreadable_files_leave_no_zip() {
    let lab = Lab::new();
    let good = lab.put("있는 것.txt", "내용");
    let parcel = Parcel::gather(&[good, lab.0.path().join("없는 것.txt")], &|| false).unwrap();
    let to = lab.0.path().join("만든 것.zip");
    let failed = parcel.write(&to, None, &mut |_, _| true).unwrap();
    assert_eq!(failed.iter().map(|(_, error)| error.code).collect::<Vec<_>>(), [ErrorCode::NotFound]);
    let parcel = Parcel::gather(&[lab.put("a.txt", "내용")], &|| true);
    assert_eq!(parcel.unwrap_err().code, ErrorCode::Cancelled);
}

/// 옛 방식(ZipCrypto)으로 잠근 zip. 한글 Windows의 압축 프로그램이 아직도 많이 쓴다.
fn old_lock(name: &str, data: &[u8], password: &[u8]) -> Vec<u8> {
    let mut zip = ::zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = ::zip::write::SimpleFileOptions::default().with_deprecated_encryption(password).unwrap();
    zip.start_file(name, options).unwrap();
    zip.write_all(data).unwrap();
    zip.finish().unwrap().into_inner()
}

#[test]
fn passwords_of_old_programs_fit_too() {
    let lab = Lab::new();
    for password in ["1234", "비밀번호"] {
        let old = EUC_KR.encode(password).0;
        for written in [password.as_bytes(), &old] {
            let path = lab.put("잠긴 것.zip", old_lock("견적서.txt", "3,000원".as_bytes(), written));
            let (mut zip, contents) = Zip::open(&path).unwrap();
            // 틀린 비밀번호는 256번에 한 번 앞부분만으로는 맞는 것처럼 보인다.
            let wrong: Vec<_> = (0..600).map(|n| Secret::new(format!("틀림{n}"))).collect();
            assert_eq!(zip.unlock(&contents, &wrong).unwrap_err().code, ErrorCode::Locked);
            let key = zip.unlock(&contents, &[Secret::new(password)]).unwrap();
            assert_eq!(read(&mut zip, &contents.entries[0], key.as_ref()).unwrap(), "3,000원".as_bytes());
        }
    }
}

#[test]
fn names_from_a_mac_are_joined() {
    let lab = Lab::new();
    let name = "한글 문서.hwp".nfd().collect::<String>();
    let (_, contents) = lab.open(&[Raw { made_by: 3, ..raw(&name, "x") }]);
    assert_eq!(names(&contents), ["한글 문서.hwp"]);
}

#[test]
fn a_new_zip_is_named_after_what_goes_in() {
    let lab = Lab::new();
    let folder = lab.0.path().join("견적서 모음");
    fs::create_dir_all(folder.join("v1.2")).unwrap();
    let [a, b] = ["기획안.docx", "표지.hwp"].map(|name| {
        fs::write(folder.join(name), "내용").unwrap();
        folder.join(name)
    });
    let named = |items: &[PathBuf]| plan(items, None, &|_| true);
    assert_eq!(named(std::slice::from_ref(&a)).name, "기획안.zip");
    assert_eq!(named(&[folder.join("v1.2")]).name, "v1.2.zip");
    assert_eq!(named(&[a.clone(), b.clone()]).name, "견적서 모음.zip");
    assert_eq!(named(std::slice::from_ref(&a)).dest, paths::display(&folder));
    // 한 폴더에서 고르지 않았으면 부를 이름이 없다.
    let far = lab.put("표.xlsx", "내용");
    assert_eq!(named(&[a.clone(), b, far]).name, "기획안 외 2개.zip");
    // 이미 있는 이름은 권하지 않는다. 다른 폴더를 고르면 그 폴더에서 다시 본다.
    fs::write(folder.join("기획안.zip"), "").unwrap();
    assert_eq!(named(std::slice::from_ref(&a)).name, "기획안 (2).zip");
    assert_eq!(plan(&[a], Some(lab.0.path().to_path_buf()), &|_| true).name, "기획안.zip");
    // 맥에서 자음과 모음이 풀어진 이름과, Windows에서 쓰지 못하는 글자
    let odd = lab.put(&"회의: 1차.txt".nfd().collect::<String>(), "내용");
    assert_eq!(named(&[odd]).name, "회의_ 1차.zip");
}

#[test]
fn the_new_zip_goes_beside_unless_that_is_not_allowed() {
    let item = Path::new(if cfg!(windows) { r"D:\일\앱" } else { "/일/앱" });
    let beside = item.parent().unwrap();
    assert_eq!(usual_dest(item, &|_| true), beside);
    // 다운로드 폴더가 없는 컴퓨터에서는 달리 둘 데가 없다.
    let downloads = platform::known_folders().into_iter().find(|folder| folder.name == "다운로드");
    let elsewhere = downloads.map_or(beside.to_path_buf(), |folder| folder.path.into());
    assert_eq!(usual_dest(item, &|_| false), elsewhere);
}

#[test]
fn a_typed_name_always_ends_with_zip() {
    for (typed, name) in [
        ("견적서.zip", "견적서.zip"),
        ("  견적서 ", "견적서.zip"),
        ("견적서 .ZIP", "견적서.zip"),
        ("v1.2", "v1.2.zip"),
        ("보관.zip.zip", "보관.zip.zip"),
    ] {
        assert_eq!(file_name(typed).unwrap(), name);
    }
    for typed in ["", "   ", ".zip", " .zip", "a/b", "CON", "a:b.zip"] {
        assert_eq!(file_name(typed).unwrap_err().code, ErrorCode::InvalidName, "{typed:?}");
    }
}
