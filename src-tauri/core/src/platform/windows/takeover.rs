//! 이 앱을 기본 탐색기로 지정하기. 지금 사용자의 Windows 설정만 바꾸고, 바꾸기 전의 것을 그대로 되돌린다.
//!
//! Windows가 정해 둔 방법은 없어서 폴더를 여는 동작을 덮어쓴다. 원래 탐색기의 창 안에서는 앞에 적은 `HERE`가 쓰여 폴더가
//! 그 창에서 열리고, 창이 아닌 곳에서는 그것이 없는 셈이 되어 다음에 적은 `open`이 이 앱을 부른다.

use super::registry;
use crate::error::Result;
use std::path::Path;
use windows::Win32::{
    System::Registry::HKEY_CURRENT_USER,
    UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST},
};

/// 원래 탐색기의 창 안에서만 나오는 동작
const HERE: &str = "my_file_explorer_here";
/// 폴더를 보던 창에서 그대로 여는 Windows의 기능
const IN_PLACE: &str = "{11dbb47c-a525-400b-9e80-a54615a090c0}";
/// Win+E를 누르면 불리는 것
const WIN_E: &str = r"CLSID\{52205fd8-5dfb-447d-801a-d0b52f2e83e1}\shell\opennewwindow";
const KINDS: [&str; 2] = ["Directory", "Drive"];
/// 바꾸기 전의 것을 빠짐없이 적어 두었다는 표시
const COMPLETE: &str = "Complete";

pub fn is_default_explorer() -> bool {
    Takeover::of_this_app().is_ok_and(|takeover| takeover.is_on())
}

pub fn set_default_explorer(on: bool) -> Result<()> {
    let takeover = Takeover::of_this_app()?;
    let result = if on { takeover.turn_on() } else { takeover.turn_off() };
    // 켜져 있는 탐색기와 바탕화면이 바로 알아차리게 한다.
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
    result
}

/// 무엇을 어디에 적을지. 자리는 모두 지금 사용자의 레지스트리 안이다.
pub(super) struct Takeover {
    pub classes: String,
    pub backup: String,
    pub exe: String,
}

/// 우리 것으로 바꿔 적는 동작
fn verbs() -> impl Iterator<Item = String> {
    let of_folders = KINDS.iter().flat_map(|kind| ["open", "explore"].map(|verb| format!(r"{kind}\shell\{verb}")));
    of_folders.chain([WIN_E.to_string()])
}

/// `"C:\앱\앱.exe" "%1"`에서 `앱.exe`
fn program(command: &str) -> Option<&str> {
    let exe = command.trim_start().strip_prefix('"')?.split('"').next()?;
    exe.rsplit('\\').next()
}

impl Takeover {
    fn of_this_app() -> Result<Self> {
        Ok(Self {
            classes: r"Software\Classes".into(),
            backup: r"Software\kr.my-file-explorer\BeforeDefaultExplorer".into(),
            exe: crate::paths::display(&std::env::current_exe()?),
        })
    }

    fn list() -> String {
        format!("{HERE},open")
    }

    fn command(&self, verb: &str) -> Option<String> {
        let key = registry::open(HKEY_CURRENT_USER, &format!(r"{}\{verb}\command", self.classes))?;
        registry::text(*key, "")
    }

    pub fn is_on(&self) -> bool {
        let ours = format!("\"{}\"", self.exe);
        verbs().all(|verb| self.command(&verb).is_some_and(|command| command.starts_with(&ours)))
    }

    /// 이 앱이 적은 것인지. 앱을 다른 폴더에 다시 설치했어도 알아본다.
    fn is_ours(&self, verb: &str) -> bool {
        let name = Path::new(&self.exe).file_name().unwrap_or_default();
        self.command(verb).as_deref().and_then(program).is_some_and(|program| name.eq_ignore_ascii_case(program))
    }

    fn has(&self, path: &str) -> bool {
        registry::open(HKEY_CURRENT_USER, path).is_some()
    }

    fn default_verbs(&self, kind: &str) -> Option<String> {
        registry::text(*registry::open(HKEY_CURRENT_USER, &format!(r"{}\{kind}\shell", self.classes))?, "")
    }

    fn saved(&self) -> String {
        format!(r"{}\Classes", self.backup)
    }

    pub fn turn_on(&self) -> Result<()> {
        let is_backed_up =
            registry::open(HKEY_CURRENT_USER, &self.backup).is_some_and(|key| registry::text(*key, COMPLETE).is_some());
        if !is_backed_up {
            self.back_up()?;
        }
        // 반쯤 바뀐 채로 두면 폴더를 열 길이 막힌다.
        self.write().inspect_err(|_| drop(self.turn_off()))
    }

    fn back_up(&self) -> Result<()> {
        let (classes, saved) = (&self.classes, self.saved());
        registry::remove(HKEY_CURRENT_USER, &self.backup)?;
        for verb in verbs().filter(|verb| !self.is_ours(verb)) {
            let from = format!(r"{classes}\{verb}");
            if self.has(&from) {
                registry::copy(HKEY_CURRENT_USER, &from, &format!(r"{saved}\{verb}"))?;
            }
        }
        for kind in KINDS.iter().filter(|kind| self.default_verbs(kind).is_some_and(|list| list != Self::list())) {
            registry::copy_value(
                HKEY_CURRENT_USER,
                &format!(r"{classes}\{kind}\shell"),
                &format!(r"{saved}\{kind}\shell"),
                "",
            )?;
        }
        registry::set_text(HKEY_CURRENT_USER, &self.backup, COMPLETE, "1")
    }

    fn write(&self) -> Result<()> {
        let set = |path: &str, name: &str, text: &str| {
            registry::set_text(HKEY_CURRENT_USER, &format!(r"{}\{path}", self.classes), name, text)
        };
        for verb in verbs() {
            registry::remove(HKEY_CURRENT_USER, &format!(r"{}\{verb}", self.classes))?;
        }
        for kind in KINDS {
            let shell = format!(r"{kind}\shell");
            for verb in ["open", "explore"] {
                set(&format!(r"{shell}\{verb}\command"), "", &format!("\"{}\" \"%1\"", self.exe))?;
            }
            set(&format!(r"{shell}\open"), "MUIVerb", "나만의 파일 탐색기로 열기")?;
            set(&format!(r"{shell}\open"), "Icon", &self.exe)?;
            // 메뉴에는 `열기` 하나면 된다. 이 동작을 부르는 프로그램만 쓴다.
            set(&format!(r"{shell}\explore"), "ProgrammaticAccessOnly", "")?;
            set(&format!(r"{shell}\{HERE}\command"), "DelegateExecute", IN_PLACE)?;
            set(&format!(r"{shell}\{HERE}"), "MUIVerb", "이 창에서 열기")?;
            set(&format!(r"{shell}\{HERE}"), "OnlyInBrowserWindow", "")?;
            set(&format!(r"{shell}\{HERE}"), "MultiSelectModel", "Document")?;
            set(&shell, "", &Self::list())?;
        }
        set(&format!(r"{WIN_E}\command"), "", &format!("\"{}\"", self.exe))?;
        // 원래 적혀 있던 기능이 앞서지 않게 비워 둔다.
        set(&format!(r"{WIN_E}\command"), "DelegateExecute", "")
    }

    pub fn turn_off(&self) -> Result<()> {
        let (classes, saved) = (&self.classes, self.saved());
        for verb in verbs() {
            let now = format!(r"{classes}\{verb}");
            // 그 뒤에 다른 프로그램이 제 것으로 바꿔 적었으면 그 프로그램의 것을 남긴다.
            let is_theirs = self.has(&now) && !self.is_ours(&verb);
            registry::remove(HKEY_CURRENT_USER, &if is_theirs { format!(r"{saved}\{verb}") } else { now })?;
        }
        for kind in KINDS {
            let is_theirs = self.default_verbs(kind).is_some_and(|list| list != Self::list());
            let place = if is_theirs { &saved } else { classes };
            registry::remove_value(HKEY_CURRENT_USER, &format!(r"{place}\{kind}\shell"), "")?;
            registry::remove(HKEY_CURRENT_USER, &format!(r"{classes}\{kind}\shell\{HERE}"))?;
        }
        if self.has(&saved) {
            registry::copy(HKEY_CURRENT_USER, &saved, classes)?;
        }
        registry::remove(HKEY_CURRENT_USER, &self.backup)?;
        // 우리가 만들어 이제 빈 것까지 치운다.
        for verb in verbs() {
            let mut place = verb.as_str();
            while let Some((parent, _)) = place.rsplit_once('\\') {
                registry::remove_if_empty(HKEY_CURRENT_USER, &format!(r"{classes}\{parent}"));
                place = parent;
            }
        }
        if let Some((parent, _)) = self.backup.rsplit_once('\\') {
            registry::remove_if_empty(HKEY_CURRENT_USER, parent);
        }
        Ok(())
    }
}
