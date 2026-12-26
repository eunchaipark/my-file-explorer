//! 진짜 Windows 기능을 부르는 테스트.

use super::{takeover::Takeover, *};
use crate::{
    listing,
    model::{Clipboard, Location, LocationKind, Resolved},
    secret::Secret,
};
use std::{
    fs,
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
};
use windows::Win32::{
    Storage::FileSystem::{SetFileAttributesW, FILE_ATTRIBUTE_OFFLINE},
    System::{
        DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW},
        Ole::{CF_DIB, CF_UNICODETEXT},
        Registry::{
            RegCloseKey, RegCreateKeyW, RegDeleteTreeW, RegEnumValueW, RegSetKeyValueW, HKEY, REG_DWORD, REG_EXPAND_SZ,
            REG_VALUE_TYPE,
        },
    },
};

/// 클립보드는 하나뿐이라 차례로 쓴다.
static CLIPBOARD: Mutex<()> = Mutex::new(());

fn lab() -> (tempfile::TempDir, PathBuf) {
    let tmp = tempfile::tempdir().unwrap();
    let root = PathBuf::from(paths::display(&tmp.path().canonicalize().unwrap()));
    (tmp, root)
}

fn set_read_only(path: &Path, on: bool) {
    let mut permissions = fs::metadata(path).unwrap().permissions();
    permissions.set_readonly(on);
    fs::set_permissions(path, permissions).unwrap();
}

#[test]
fn typed_paths_are_expanded() {
    assert_eq!(expand(" \"c:/Users/../Windows\" "), Path::new(r"c:\Windows"));
    assert_eq!(expand("D:"), Path::new(r"D:\"));
    assert_eq!(expand(r"%SystemRoot%\system32"), Path::new(&std::env::var("SystemRoot").unwrap()).join("system32"));
    assert_eq!(expand(r"\\nas\자료\보고서"), Path::new(r"\\nas\자료\보고서"));
}

#[test]
fn passwords_are_kept_by_windows_and_forgotten_on_request() {
    let key = format!(r"\\explorer-test-{}\자료", std::process::id());
    assert!(saved_password(&key).is_none());
    for text in ["pw", "비밀 번호 \u{1f511} \\\"'", ""] {
        save_password(&key, "minji", &Secret::new(text)).unwrap();
        assert_eq!(saved_password(&key), Some(Secret::new(text)));
    }
    assert!(saved_password(&format!("{key}2")).is_none());
    forget_password(&key);
    assert!(saved_password(&key).is_none());
    // 이미 지웠어도 괜찮다.
    forget_password(&key);
}

#[test]
fn only_websites_are_opened_as_addresses() {
    for other in ["", "calc.exe", r"C:\Windows\notepad.exe", "file:///C:/a", "https:", "http://a b", "ms-settings:"] {
        assert_eq!(open_website(other).unwrap_err().code, ErrorCode::Unsupported, "{other}");
    }
}

#[test]
fn copying_reports_progress_and_never_overwrites() {
    if crate::platform::on_wine() {
        return;
    }
    let (_tmp, root) = lab();
    let (from, to) = (root.join("원본.bin"), root.join("복사본.bin"));
    fs::write(&from, vec![7u8; 3 << 20]).unwrap();
    set_read_only(&from, true);
    let mut last = 0;
    copy_file(&from, &to, &mut |done| {
        last = done;
        true
    })
    .unwrap();
    assert_eq!(last, 3 << 20);
    assert_eq!(fs::read(&to).unwrap(), fs::read(&from).unwrap());
    let again = copy_file(&from, &to, &mut |_| true).unwrap_err();
    assert_eq!(AppError::from(again).code, ErrorCode::AlreadyExists);
    // 읽기 전용으로 복사된 파일도 저장을 확인하고 지울 수 있다.
    flush(&to).unwrap();
    assert!(fs::metadata(&to).unwrap().permissions().readonly());
    remove_file(&to).unwrap();
    assert!(!to.exists());
    remove_file(&from).unwrap();
}

#[test]
fn read_only_files_can_be_copied_flushed_and_removed() {
    let (_tmp, root) = lab();
    let (from, to) = (root.join("원본.txt"), root.join("복사본.txt"));
    fs::write(&from, "내용").unwrap();
    set_read_only(&from, true);
    copy_file(&from, &to, &mut |_| true).unwrap();
    assert_eq!(AppError::from(copy_file(&from, &to, &mut |_| true).unwrap_err()).code, ErrorCode::AlreadyExists);
    set_read_only(&to, true);
    flush(&to).unwrap();
    assert!(fs::metadata(&to).unwrap().permissions().readonly());
    remove_file(&to).unwrap();
    assert!(!to.exists());
    remove_file(&from).unwrap();
}

#[test]
fn cancelling_a_copy_is_told_apart() {
    if crate::platform::on_wine() {
        return;
    }
    let (_tmp, root) = lab();
    let (from, to) = (root.join("a"), root.join("b"));
    fs::write(&from, vec![1u8; 4 << 20]).unwrap();
    let error = copy_file(&from, &to, &mut |_| false).unwrap_err();
    assert_eq!(AppError::from(error).code, ErrorCode::Cancelled);
}

#[test]
fn what_was_written_is_read_back_from_the_disk() {
    let (_tmp, root) = lab();
    let path = root.join("a");
    let data: Vec<u8> = (0..(2 << 20) + 123u32).map(|n| (n % 251) as u8).collect();
    fs::write(&path, &data).unwrap();
    let mut reader = UncachedReader::open(&path).unwrap();
    let mut read = Vec::new();
    loop {
        let block = reader.next_block().unwrap();
        if block.is_empty() {
            break;
        }
        read.extend_from_slice(block);
    }
    assert!(read == data);
}

#[test]
fn renaming_never_replaces() {
    let (_tmp, root) = lab();
    let (a, b) = (root.join("a.txt"), root.join("b.txt"));
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();
    assert_eq!(AppError::from(rename(&a, &b).unwrap_err()).code, ErrorCode::AlreadyExists);
    assert_eq!(fs::read_to_string(&b).unwrap(), "b");
    if crate::platform::on_wine() {
        return;
    }
    rename(&a, &root.join("A.TXT")).unwrap();
    assert!(fs::read_dir(&root).unwrap().flatten().any(|i| i.file_name() == "A.TXT"));
}

#[test]
fn paths_longer_than_260_letters_work() {
    let (_tmp, root) = lab();
    let mut dir = root.clone();
    while dir.as_os_str().len() < 400 {
        dir.push("아주 긴 이름의 폴더입니다 정말로 깁니다");
    }
    fs::create_dir_all(&dir).unwrap();
    let (from, to) = (dir.join("원본.txt"), dir.join("복사본.txt"));
    fs::write(&from, "내용").unwrap();
    copy_file(&from, &to, &mut |_| true).unwrap();
    rename(&to, &dir.join("바뀐 이름.txt")).unwrap();
    flush(&dir.join("바뀐 이름.txt")).unwrap();
    remove_file(&dir.join("바뀐 이름.txt")).unwrap();
    create_dir_like(&dir, &dir.join("안")).unwrap();
    remove_dir(&dir.join("안")).unwrap();
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
}

/// WSL이나 맥, NAS에서 온 파일에는 Windows가 만들지 못하는 이름이 있다.
#[test]
fn a_name_ending_with_a_dot_never_reaches_another_file() {
    let (_tmp, root) = lab();
    let (other, copy) = (root.join("보고서"), root.join("복사본"));
    fs::write(&other, "다른 파일").unwrap();
    for name in ["보고서.", "보고서 "] {
        let odd = root.join(name);
        fs::write(format!(r"\\?\{}", odd.display()), "이 파일").unwrap();
        copy_file(&odd, &copy, &mut |_| true).unwrap();
        assert_eq!(fs::read_to_string(&copy).unwrap(), "이 파일");
        remove_file(&copy).unwrap();
        let items = vec![odd.clone()];
        let mut refused = vec![open(&odd), show_menu(&items, false, 0, 0, 0), show_properties(&items, 0)];
        if !crate::platform::on_wine() {
            refused.push(crate::platform::trash(&odd, false).map(drop));
            refused.push(elevated(&crate::platform::Elevated::Delete(items), 0));
        }
        assert!(refused.iter().all(|r| r.as_ref().is_err_and(|e| e.code == ErrorCode::InvalidName)), "{refused:?}");
        rename(&odd, &copy).unwrap();
        assert_eq!(fs::read_to_string(&copy).unwrap(), "이 파일");
        remove_file(&copy).unwrap();
        assert_eq!(fs::read_to_string(&other).unwrap(), "다른 파일");
    }
}

#[test]
fn dates_are_carried_over() {
    let (_tmp, root) = lab();
    let (from, to) = (root.join("a"), root.join("b"));
    fs::write(&from, "a").unwrap();
    fs::write(&to, "a").unwrap();
    let then = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_600_000_000);
    fs::File::options().write(true).open(&from).unwrap().set_modified(then).unwrap();
    copy_times(&from, &to).unwrap();
    let meta = fs::metadata(&to).unwrap();
    assert_eq!(meta.modified().unwrap(), then);
    assert_eq!(meta.created().unwrap(), fs::metadata(&from).unwrap().created().unwrap());
}

#[test]
fn disks_have_a_letter_and_a_size() {
    let disks = disks();
    let c = disks.iter().find(|d| d.path == r"C:\").expect("C 드라이브가 없음");
    assert!(c.ready && c.total > 0 && c.free <= c.total, "{c:?}");
    assert!(c.name.ends_with("(C:)"), "{}", c.name);
    assert_eq!(disk_signature(), disk_signature());
}

#[test]
fn a_disk_that_was_pulled_out_is_told_apart_from_a_missing_folder() {
    let (_tmp, root) = lab();
    let used: Vec<String> = disks().into_iter().map(|d| d.path).collect();
    let pulled = ('D'..='Z').map(|letter| format!("{letter}:\\")).find(|path| !used.contains(path)).unwrap();
    let open = |dir: &Path| crate::listing::list(dir, &|| false, &mut |_| {}).unwrap_err().code;
    assert_eq!(open(&Path::new(&pulled).join("사진")), ErrorCode::Disconnected);
    assert_eq!(open(&root.join("없는 폴더")), ErrorCode::NotFound);
    assert!(is_ejectable(Path::new(&pulled)));
}

#[test]
fn a_path_that_does_not_exist_yet_belongs_to_its_disk() {
    let (_tmp, root) = lab();
    let here = volume_of(&root);
    assert_eq!(here, volume_of(&root.join("없는 폴더").join("없는 파일")));
    assert!(volume_alive(&here), "{here:?}");
    assert!(responds(&root));
    assert!(!is_ejectable(&root) && !is_ejectable(Path::new(r"\\nas\자료")));
}

#[test]
fn copied_files_come_back_from_the_clipboard() {
    let _turn = CLIPBOARD.lock().unwrap();
    let files = [PathBuf::from(r"C:\한글 이름.hwp"), PathBuf::from(r"C:\사진 원본")];
    for cut in [true, false] {
        let before = clipboard_signature();
        set_clipboard(&files, cut).unwrap();
        assert_ne!(clipboard_signature(), before);
        let found = clipboard();
        assert_eq!(found.paths, files.iter().map(|p| paths::display(p)).collect::<Vec<_>>());
        assert_eq!((found.cut, found.text, found.picture), (cut, false, false));
    }
    clear_clipboard();
    assert_eq!(clipboard(), Clipboard::default());
}

#[test]
fn copied_text_and_pictures_can_become_files() {
    let _turn = CLIPBOARD.lock().unwrap();
    let copy = |format: u32, content: &[u8]| unsafe {
        OpenClipboard(None).unwrap();
        EmptyClipboard().unwrap();
        clipboard::put(format, content).unwrap();
        CloseClipboard().unwrap();
    };
    let wide = |text: &str| text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect::<Vec<u8>>();
    copy(CF_UNICODETEXT.0.into(), &wide("첫 줄\r\n둘째 줄 🙂"));
    assert_eq!(clipboard(), Clipboard { text: true, ..Default::default() });
    assert_eq!(clipboard_text().as_deref(), Some("첫 줄\r\n둘째 줄 🙂"));
    assert_eq!(clipboard_picture(), None);
    copy(CF_UNICODETEXT.0.into(), &wide(""));
    assert_eq!(clipboard_text(), None);

    // 아래 줄부터 적은 두 줄짜리 그림. 위는 빨강과 초록, 아래는 파랑과 흰색이고 투명도 자리에는 뜻 없는 값이 있다.
    let head = [40u32, 2, 2, 32 << 16 | 1, 0, 0, 0, 0, 0, 0].map(u32::to_le_bytes).concat();
    let points = [[255, 0, 0, 9], [255, 255, 255, 0], [0, 0, 255, 0], [0, 255, 0, 200u8]].concat();
    copy(CF_DIB.0.into(), &[head, points].concat());
    assert_eq!(clipboard(), Clipboard { picture: true, ..Default::default() });
    let file = clipboard_picture().unwrap();
    let mut reader = png::Decoder::new(std::io::Cursor::new(&file)).read_info().unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut pixels).unwrap();
    assert_eq!((info.width, info.height, info.color_type), (2, 2, png::ColorType::Rgb));
    assert_eq!(pixels, [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255u8]].concat());

    // 그림 파일째로 들어 있으면 그대로 쓴다. 뒤에 붙은 빈자리는 뗀다.
    copy(unsafe { RegisterClipboardFormatW(w!("PNG")) }, &[&file[..], &[0; 40]].concat());
    assert_eq!((clipboard().picture, clipboard_picture()), (true, Some(file)));
    clear_clipboard();
}

#[test]
fn shortcuts_lead_to_their_target() {
    let (_tmp, root) = lab();
    let (file, dir) = (root.join("기획안.docx"), root.join("자료"));
    fs::write(&file, "").unwrap();
    fs::create_dir(&dir).unwrap();
    for target in [&file, &dir] {
        let link = root.join(format!("{} - 바로 가기.lnk", paths::file_name(target)));
        create_shortcut(target, &link).unwrap();
        let found = shortcut_target(&link).unwrap();
        assert!(paths::same(Path::new(&found.path), target), "{found:?}");
        assert_eq!((found.is_dir, found.exists), (target == &dir, true));
    }
    fs::remove_file(&file).unwrap();
    assert!(!shortcut_target(&root.join("기획안.docx - 바로 가기.lnk")).unwrap().exists);
    assert_eq!(shortcut_target(&file), None);
}

#[test]
fn text_documents_can_always_be_made() {
    let templates = new_templates();
    assert_eq!((templates[0].ext.as_str(), templates[0].name.as_str()), (".txt", "텍스트 문서"));
    let (_tmp, root) = lab();
    create_from_template(".TXT", &root.join("새 텍스트 문서.txt")).unwrap();
    assert_eq!(fs::read(root.join("새 텍스트 문서.txt")).unwrap(), b"");
    assert!(create_from_template(".txt", &root.join("새 텍스트 문서.txt")).is_err());
}

#[test]
fn the_shell_thread_answers() {
    let answer = sta::shell_thread().run(|window| Ok(window.0 as usize)).unwrap();
    assert_ne!(answer, 0);
    let panicked = sta::shell_thread().run(|_| -> crate::error::Result<()> { panic!("일부러") });
    assert!(panicked.is_err());
    assert_eq!(sta::shell_thread().run(|_| Ok(1)).unwrap(), 1);
}

/// 휴지통에는 버린 것(`$R…`)과, 그것이 어디서 왔는지 적은 것(`$I…`)이 나란히 있다. 꺼내면 둘 다 없어져야 한다.
#[test]
fn what_is_taken_out_leaves_nothing_in_the_bin() {
    if crate::platform::on_wine() {
        return;
    }
    // 꺼내면 Windows가 권한을 폴더에서 다시 물려받게 한다. 물려받았다는 표시 `(I)`는 빼고 견준다.
    let rights = |path: &Path| {
        let told = std::process::Command::new("icacls").arg(path).output().unwrap();
        assert!(told.status.success());
        String::from_utf8_lossy(&told.stdout).replace("(I)", "")
    };
    let (_tmp, root) = lab();
    for (name, inside) in [("꺼낼 글.txt", ""), ("꺼낼 폴더", "속.txt")] {
        let path = root.join(name);
        let file = if inside.is_empty() { path.clone() } else { path.join(inside) };
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, name).unwrap();
        let before = (rights(&path), rights(&file));
        let id = trash(&path, false).unwrap().unwrap();
        let item = trash::TrashItem {
            id: id.clone().into(),
            name: name.into(),
            original_parent: root.clone(),
            time_deleted: 0,
        };
        let kept = trash_place(&item);
        let note = kept.with_file_name(kept.file_name().unwrap().to_string_lossy().replacen("$R", "$I", 1));
        assert!(paths::exists(&kept) && paths::exists(&note), "{kept:?}");

        // 그사이에 같은 이름이 생겼으면 건드리지 않는다.
        fs::write(&path, "새것").unwrap();
        assert!(!take_out(&item) && paths::exists(&kept));
        assert_eq!(fs::read_to_string(&path).unwrap(), "새것");
        fs::remove_file(&path).unwrap();

        assert!(take_out(&item), "{name}");
        assert_eq!(fs::read_to_string(&file).unwrap(), name);
        assert_eq!((rights(&path), rights(&file)), before);
        assert!(!paths::exists(&kept));
        // 쪽지는 파일이 나간 다음에만 치운다.
        forget_trashed(&kept);
        assert!(!paths::exists(&note), "{note:?}");
        assert!(crate::platform::trash_items().unwrap().iter().all(|other| *other.id != *id));

        // 아주 지워도 쪽지가 남지 않는다.
        let id = trash(&path, false).unwrap().unwrap();
        let item = trash::TrashItem { id: id.into(), ..item };
        let kept = trash_place(&item);
        let note = kept.with_file_name(kept.file_name().unwrap().to_string_lossy().replacen("$R", "$I", 1));
        forget_trashed(&kept);
        assert!(paths::exists(&kept) && paths::exists(&note), "{kept:?}");
        crate::platform::purge(vec![item]).unwrap();
        assert!(!paths::exists(&kept) && !paths::exists(&note), "{kept:?}");
    }
}

#[test]
fn error_numbers_are_sorted() {
    use windows::Win32::{Foundation::E_ACCESSDENIED, UI::Shell::COPYENGINE_E_RECYCLE_SIZE_TOO_BIG};
    assert_eq!(trash_code(E_ACCESSDENIED.0), ErrorCode::AccessDenied);
    assert_eq!(trash_code(COPYENGINE_E_RECYCLE_SIZE_TOO_BIG.0), ErrorCode::NoRecycleBin);
    assert_eq!(trash_code(0x8007_0020_u32 as i32), ErrorCode::InUse);
    assert_eq!(trash_code(0x8007_0070_u32 as i32), ErrorCode::DiskFull);
}

#[test]
fn computers_and_their_shared_folders_can_be_typed() {
    assert_eq!(expand(r"\\nas"), Path::new(r"\\nas"));
    assert_eq!(expand(r" \\nas\ "), Path::new(r"\\nas"));
    assert_eq!(expand("//nas/자료"), Path::new(r"\\nas\자료"));
    assert_eq!(expand(r"\\"), Path::new(r"\\"));
    for place in [r"\\nas", r"\\", r"\\wsl.localhost"] {
        // 볼 수는 있지만 파일을 넣거나 지울 수는 없다.
        assert_eq!(listing::to_place(place).unwrap(), Path::new(place));
        assert!(listing::to_path(place).is_err());
        let typed = listing::resolve(place, Some(Path::new(r"C:\Windows")));
        assert_eq!(typed, Resolved::Folder { path: place.into() });
    }
    assert_eq!(listing::to_place(r"C:\Windows").unwrap(), Path::new(r"C:\Windows"));
    assert!(listing::to_place("이름만").is_err());
}

/// 시험에 쓰고 지우는 레지스트리. 진짜 설정은 건드리지 않는다.
struct Lab(HKEY, String);

impl Lab {
    fn new() -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let number = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("Software\\MyFileExplorerTest{}-{number}", std::process::id());
        let mut key = HKEY::default();
        assert_eq!(unsafe { RegCreateKeyW(HKEY_CURRENT_USER, &HSTRING::from(&name), &mut key) }, ERROR_SUCCESS);
        Self(key, name)
    }

    fn text(&self, key: &str, name: &str, text: &str) {
        let units: Vec<u16> = text.encode_utf16().chain([0]).collect();
        let bytes: Vec<u8> = units.iter().flat_map(|unit| unit.to_le_bytes()).collect();
        self.set(key, name, REG_EXPAND_SZ, &bytes);
    }

    fn number(&self, key: &str, name: &str, number: u32) {
        self.set(key, name, REG_DWORD, &number.to_le_bytes());
    }

    fn set(&self, key: &str, name: &str, kind: REG_VALUE_TYPE, data: &[u8]) {
        let (key, name) = (HSTRING::from(key), HSTRING::from(name));
        let result =
            unsafe { RegSetKeyValueW(self.0, &key, &name, kind.0, Some(data.as_ptr().cast()), data.len() as u32) };
        assert_eq!(result, ERROR_SUCCESS);
    }
}

impl Lab {
    /// 그 안에 적힌 것을 모두 한 줄씩. 바뀌기 전과 뒤를 견준다.
    fn all(&self, key: &str) -> Vec<String> {
        let Some(open) = registry::open(self.0, key) else { return Vec::new() };
        let mut lines = vec![key.to_string()];
        for index in 0.. {
            let (mut name, mut size, mut kind) = ([0u16; 256], 256, 0);
            let (mut data, mut length) = ([0u8; 1024], 1024);
            let result = unsafe {
                let (name, data) = (Some(PWSTR(name.as_mut_ptr())), Some(data.as_mut_ptr()));
                RegEnumValueW(*open, index, name, &mut size, None, Some(&mut kind), data, Some(&mut length))
            };
            if result != ERROR_SUCCESS {
                break;
            }
            lines.push(format!("{key} {} {kind} {:?}", from_wide(&name), &data[..length as usize]));
        }
        lines.extend(registry::names(*open).flat_map(|name| self.all(&format!(r"{key}\{name}"))));
        lines.sort();
        lines
    }

    fn takeover(&self, exe: &str) -> Takeover {
        let place = |name| format!(r"{}\{name}", self.1);
        Takeover { classes: place("Classes"), backup: place(r"App\Before"), exe: exe.into() }
    }

    fn read(&self, key: &str) -> Option<String> {
        registry::text(*registry::open(self.0, key)?, "")
    }
}

impl Drop for Lab {
    fn drop(&mut self) {
        unsafe {
            let _ = RegCloseKey(self.0);
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(&self.1));
        }
    }
}

#[test]
fn only_what_is_on_this_disk_takes_up_room() {
    if crate::platform::on_wine() {
        return;
    }
    let (_tmp, root) = lab();
    let file = root.join("같은 글자.txt");
    fs::write(&file, vec![b'a'; 4 << 20]).unwrap();
    let size = || {
        let item = fs::read_dir(&root).unwrap().next().unwrap().unwrap();
        size_on_disk(|| item.path(), &item.metadata().unwrap())
    };
    assert_eq!(size(), 4 << 20);
    // 압축하면 보이는 크기보다 적게 차지한다.
    assert!(std::process::Command::new("compact").arg("/c").arg(&file).output().unwrap().status.success());
    assert!((1..1 << 20).contains(&size()), "{}", size());
    unsafe { SetFileAttributesW(&HSTRING::from(file.as_path()), FILE_ATTRIBUTE_OFFLINE) }.unwrap();
    assert_eq!(size(), 0);
    assert_eq!(fs::metadata(&file).unwrap().len(), 4 << 20);
}

const EXE: &str = r"C:\앱\my-file-explorer.exe";
const OPEN: &str = r"Classes\Directory\shell\open\command";

#[test]
fn being_the_default_explorer_can_be_undone_exactly() {
    let registry = Lab::new();
    // 다른 프로그램이 적어 둔 것이 있던 사람
    registry.text(r"Classes\Directory\shell", "", "cmd,open");
    registry.text(r"Classes\Directory\shell\cmd\command", "", "cmd.exe");
    registry.text(OPEN, "", r#""%ProgramFiles%\다른 것\other.exe" "%1""#);
    registry.number(r"Classes\Directory\shell\open", "Position", 3);
    registry.text(r"Classes\Drive\shell", "무엇", "그대로");
    registry.text(r"Classes\.txt", "", "txtfile");
    let before = registry.all("Classes");
    let takeover = registry.takeover(EXE);
    assert!(!takeover.is_on());
    takeover.turn_off().unwrap();
    assert_eq!(registry.all("Classes"), before);
    for _ in 0..2 {
        takeover.turn_on().unwrap();
        assert!(takeover.is_on());
    }
    assert_eq!(registry.read(OPEN).unwrap(), format!("\"{EXE}\" \"%1\""));
    assert_eq!(registry.read(r"Classes\Drive\shell").unwrap(), "my_file_explorer_here,open");
    assert!(!registry.all("Classes").iter().any(|line| line.contains("Position")));
    assert!(registry.all("Classes").contains(&r"Classes\Directory\shell\cmd\command".to_string()));
    takeover.turn_off().unwrap();
    assert!(!takeover.is_on());
    assert_eq!(registry.all("Classes"), before);
    assert!(registry.all("App").is_empty());
}

#[test]
fn nothing_is_left_behind_when_there_was_nothing_before() {
    let registry = Lab::new();
    registry.text("Classes", "", "");
    let before = registry.all("Classes");
    let takeover = registry.takeover(EXE);
    takeover.turn_on().unwrap();
    assert!(registry.all("Classes").len() > 20);
    takeover.turn_off().unwrap();
    assert_eq!(registry.all("Classes"), before);
    assert!(registry.all("App").is_empty());
}

#[test]
fn an_app_installed_elsewhere_takes_over_its_own_settings() {
    let registry = Lab::new();
    registry.text(OPEN, "", "먼저 있던 것");
    let before = registry.all("Classes");
    registry.takeover(r"D:\예전\my-file-explorer.exe").turn_on().unwrap();
    let takeover = registry.takeover(EXE);
    assert!(!takeover.is_on());
    takeover.turn_on().unwrap();
    assert!(takeover.is_on());
    takeover.turn_off().unwrap();
    assert_eq!(registry.all("Classes"), before);
}

#[test]
fn what_another_program_set_afterwards_is_kept() {
    let registry = Lab::new();
    registry.text(OPEN, "", "먼저 있던 것");
    registry.text(r"Classes\Drive\shell\open\command", "", "먼저 있던 것");
    let takeover = registry.takeover(EXE);
    takeover.turn_on().unwrap();
    let other = r#""C:\다른 것\other.exe" "%1""#;
    registry.text(OPEN, "", other);
    registry.text(r"Classes\Directory\shell", "", "other");
    assert!(!takeover.is_on());
    takeover.turn_off().unwrap();
    assert_eq!(registry.read(OPEN).unwrap(), other);
    assert_eq!(registry.read(r"Classes\Directory\shell").unwrap(), "other");
    assert_eq!(registry.read(r"Classes\Drive\shell\open\command").unwrap(), "먼저 있던 것");
    assert!(!registry.all("Classes").iter().any(|line| line.contains("my_file_explorer_here")));
}

#[test]
fn phones_and_clouds_in_the_explorer_list_are_found() {
    let (_tmp, root) = lab();
    let (phone, cloud) = (root.join("CrossDevice").join("민지의 S24"), root.join("OneDrive"));
    fs::create_dir_all(&phone).unwrap();
    fs::create_dir_all(&cloud).unwrap();
    let registry = Lab::new();
    let add = |id: &str, name: &str, order: u32, pinned: u32, folder: &str| {
        let class = format!(r"Software\Classes\CLSID\{id}");
        registry.text(&format!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Desktop\NameSpace\{id}"), "", name);
        registry.text(&class, "", name);
        registry.number(&class, "System.IsPinnedToNameSpaceTree", pinned);
        registry.number(&class, "SortOrderIndex", order);
        registry.text(&format!(r"{class}\Instance\InitPropertyBag"), "TargetFolderPath", folder);
    };
    add("{11111111-1111-1111-1111-111111111111}", "OneDrive - 개인", 66, 1, &paths::display(&cloud));
    add("{22222222-2222-2222-2222-222222222222}", "민지의 S24", 50, 1, &paths::display(&phone));
    // 탐색기에서 숨긴 것, 폴더가 사라진 것, 같은 폴더를 거듭 가리키는 것은 나오지 않는다.
    add("{33333333-3333-3333-3333-333333333333}", "숨긴 것", 1, 0, r"%SystemRoot%");
    add("{44444444-4444-4444-4444-444444444444}", "사라진 것", 1, 1, &paths::display(&root.join("없는 폴더")));
    add("{55555555-5555-5555-5555-555555555555}", "또 OneDrive", 67, 1, &paths::display(&cloud));
    registry.text(
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\Desktop\NameSpace\{66666666-6666-6666-6666-666666666666}",
        "",
        "휴지통",
    );
    let place = |kind, name: &str, path: &Path| Location { kind, name: name.into(), path: paths::display(path) };
    assert_eq!(
        locations::synced_folders(registry.0),
        [place(LocationKind::Phone, "민지의 S24", &phone), place(LocationKind::Cloud, "OneDrive - 개인", &cloud)]
    );
}

#[test]
fn a_cloud_folder_can_be_named_by_its_number() {
    let registry = Lab::new();
    let id = "{77777777-7777-7777-7777-777777777777}";
    let class = format!(r"Software\Classes\CLSID\{id}");
    registry.text(&format!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Desktop\NameSpace\{id}"), "", "x");
    registry.number(&class, "System.IsPinnedToNameSpaceTree", 1);
    // 문서 폴더의 번호
    registry.text(
        &format!(r"{class}\Instance\InitPropertyBag"),
        "TargetKnownFolder",
        "{FDD39AD0-238F-46AF-ADB4-6C85480369C7}",
    );
    let documents = known_folder(&FOLDERID_Documents).unwrap();
    let found = locations::synced_folders(registry.0);
    assert_eq!(found.len(), 1);
    assert_eq!(Path::new(&found[0].path), documents);
    assert_eq!(found[0].name, paths::file_name(&documents));
}

#[test]
fn installed_linux_is_found_by_name() {
    let registry = Lab::new();
    assert!(locations::distros(registry.0).is_empty());
    let lxss = r"Software\Microsoft\Windows\CurrentVersion\Lxss";
    registry.text(lxss, "DefaultDistribution", "{a}");
    registry.text(&format!(r"{lxss}\{{a}}"), "DistributionName", "Ubuntu");
    registry.number(&format!(r"{lxss}\{{a}}"), "State", 1);
    registry.text(&format!(r"{lxss}\{{b}}"), "DistributionName", "Debian");
    // 설치하는 중
    registry.text(&format!(r"{lxss}\{{c}}"), "DistributionName", "Arch");
    registry.number(&format!(r"{lxss}\{{c}}"), "State", 3);
    assert_eq!(locations::distros(registry.0), ["Debian", "Ubuntu"]);
}

#[test]
fn the_network_is_always_there_and_can_be_read() {
    let network = locations().into_iter().find(|location| location.kind == LocationKind::Network).unwrap();
    // 컴퓨터가 하나도 없어도 오류는 아니다. 찾은 것은 모두 컴퓨터다.
    let found = listing::list(Path::new(&network.path), &|| false, &mut |_| {}).unwrap();
    assert!(found
        .iter()
        .all(|entry| entry.is_dir && paths::server(Path::new(&entry.path)) == Some(entry.name.as_str())));
    // 없는 컴퓨터는 어디를 열다가 생긴 일인지 알려 준다.
    let missing = listing::list(Path::new(r"\\no-such-computer-8c1f"), &|| false, &mut |_| {}).unwrap_err();
    assert_eq!(missing.path.as_deref(), Some(r"\\no-such-computer-8c1f"));
}

#[test]
fn pictures_are_turned_the_way_they_were_taken() {
    if crate::platform::on_wine() {
        return;
    }
    let (_tmp, root) = lab();
    // 왼쪽은 빨강, 오른쪽은 파랑인 가로 24, 세로 16 사진. 오른쪽으로 돌려 보라고 적혀 있다.
    let path = root.join("옆으로 찍은 사진.jpg");
    fs::write(&path, include_bytes!("turned.jpg")).unwrap();
    let file = decode_picture(&path).unwrap();
    let int = |at: usize| i32::from_le_bytes(file[at..at + 4].try_into().unwrap());
    assert_eq!((int(18), int(22)), (16, -24));
    // 돌리고 나면 위가 빨강, 아래가 파랑이다. 파일에는 파랑, 초록, 빨강 차례로 적는다.
    let pixel = |x: usize, y: usize| &file[54 + (y * 16 + x) * 3..][..3];
    for x in [1, 14] {
        assert!(pixel(x, 3)[2] > 200 && pixel(x, 3)[0] < 60, "{:?}", pixel(x, 3));
        assert!(pixel(x, 20)[0] > 200 && pixel(x, 20)[2] < 60, "{:?}", pixel(x, 20));
    }

    // 다른 컴퓨터에 있는 사진의 축소판도 이렇게 직접 만든다. 여기서는 PNG에 담는다.
    let small = small_picture(&path, 12).unwrap();
    let size = |at: usize| u32::from_be_bytes(small[at..at + 4].try_into().unwrap());
    assert_eq!((size(16), size(20)), (8, 12));

    fs::write(&path, b"not a picture").unwrap();
    assert!(decode_picture(&path).is_err());
    assert!(small_picture(&path, 12).is_err());
}

#[test]
fn network_drives_are_told_apart_from_disks() {
    let (_tmp, root) = lab();
    assert!(!is_far(&root));
    for path in [r"\\nas", r"\\nas\사진", r"\\nas\사진\제주\바다.jpg"] {
        assert!(is_far(Path::new(path)), "{path}");
    }
    for path in [r"C:\", r"C:\사진\바다.jpg", r"\\wsl.localhost\Ubuntu\home"] {
        assert!(!is_far(Path::new(path)), "{path}");
    }
}

#[test]
fn a_new_program_would_get_these_settings() {
    let vars = vars_now();
    assert!(vars["PATH"].to_lowercase().contains("system32"), "{:?}", vars.get("PATH"));
    assert!(Path::new(&vars["SYSTEMROOT"]).is_dir());
    assert!(!vars.contains_key(""));
}
