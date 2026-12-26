//! 다른 프로그램을 창 없이 실행하고, 그것이 띄운 것까지 한꺼번에 끝낸다.

use super::{known_folder, registry};
use crate::{
    error::{AppError, Result},
    platform::UsualPlaces,
};
use std::{
    collections::HashMap,
    ffi::{c_void, OsString},
    fs, io,
    mem::size_of,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command},
    time::{Duration, SystemTime},
};
use windows::{
    core::{Owned, PCWSTR},
    Win32::{
        Foundation::{FILETIME, HANDLE, SYSTEMTIME},
        Security::{TOKEN_DUPLICATE, TOKEN_QUERY},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
            },
            Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock},
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
            Registry::HKEY_LOCAL_MACHINE,
            Threading::{
                GetCurrentProcess, OpenProcessToken, OpenThread, ResumeThread, CREATE_NO_WINDOW, CREATE_SUSPENDED,
                THREAD_SUSPEND_RESUME,
            },
            Time::{
                FileTimeToSystemTime, SystemTimeToFileTime, SystemTimeToTzSpecificLocalTime,
                TzSpecificLocalTimeToSystemTime,
            },
        },
        UI::Shell::{FOLDERID_LocalAppData, FOLDERID_Profile, FOLDERID_ProgramFiles, FOLDERID_ProgramFilesX86},
    },
};

/// 실행한 프로그램과 그것이 띄운 것 모두. 버리거나 앱이 꺼지면 함께 끝난다.
pub struct Group {
    child: Child,
    _job: Owned<HANDLE>,
}

impl Group {
    pub fn start(command: &mut Command) -> Result<Self> {
        let job = unsafe { Owned::new(CreateJobObjectW(None, PCWSTR::null())?) };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let size = size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
        unsafe { SetInformationJobObject(*job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size) }?;
        // 묶기 전에 다른 프로그램을 띄우면 그것은 놓친다. 멈춘 채로 만들어 묶은 다음에 움직이게 한다.
        let mut child = command.creation_flags((CREATE_NO_WINDOW | CREATE_SUSPENDED).0).spawn()?;
        let tied = unsafe { AssignProcessToJobObject(*job, HANDLE(child.as_raw_handle())) };
        if let Err(error) = tied.map_err(AppError::from).and_then(|()| wake(child.id())) {
            let _ = child.kill();
            return Err(error);
        }
        Ok(Self { child, _job: job })
    }

    pub fn child(&mut self) -> &mut Child {
        &mut self.child
    }
}

/// 멈춘 채로 만든 프로그램을 움직이게 한다. 아직 스레드가 하나뿐이다.
fn wake(process: u32) -> Result<()> {
    unsafe {
        let list = Owned::new(CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0)?);
        let mut thread = THREADENTRY32 { dwSize: size_of::<THREADENTRY32>() as u32, ..Default::default() };
        let mut next = Thread32First(*list, &mut thread);
        while next.is_ok() {
            if thread.th32OwnerProcessID == process {
                let found = Owned::new(OpenThread(THREAD_SUSPEND_RESUME, false, thread.th32ThreadID)?);
                if ResumeThread(*found) == u32::MAX {
                    return Err(std::io::Error::last_os_error().into());
                }
                return Ok(());
            }
            next = Thread32Next(*list, &mut thread);
        }
    }
    Err(AppError::other("프로그램을 시작하지 못했습니다"))
}

pub fn usual_places() -> UsualPlaces {
    let folder = |id| known_folder(id).unwrap_or_default();
    let (programs, local, home) =
        (folder(&FOLDERID_ProgramFiles), folder(&FOLDERID_LocalAppData), folder(&FOLDERID_Profile));
    let studio = registry::open(HKEY_LOCAL_MACHINE, r"SOFTWARE\Android Studio");
    let written = |name: &str| studio.as_ref().and_then(|key| registry::text(**key, name)).map(PathBuf::from);
    let studios = written("Path").into_iter().chain([
        programs.join(r"Android\Android Studio"),
        local.join(r"Programs\Android Studio"),
        folder(&FOLDERID_ProgramFilesX86).join(r"Android\Android Studio"),
    ]);
    // 자바를 나눠 주는 곳마다 저마다의 폴더에 깐다.
    const MAKERS: [&str; 9] = [
        "Java",
        "Eclipse Adoptium",
        "Eclipse Foundation",
        "Microsoft",
        "Zulu",
        "Amazon Corretto",
        "BellSoft",
        "SapMachine",
        "AdoptOpenJDK",
    ];
    let mut jdk_folders: Vec<PathBuf> = MAKERS.iter().map(|maker| programs.join(maker)).collect();
    jdk_folders.extend(MAKERS.iter().map(|maker| local.join("Programs").join(maker)));
    jdk_folders.extend([home.join(".jdks"), home.join(r".gradle\jdks")]);
    UsualPlaces {
        // 예전 Android 스튜디오는 자바를 jre 폴더에 넣어 두었다.
        jdks: studios.flat_map(|dir| [dir.join("jbr"), dir.join("jre")]).collect(),
        jdk_folders,
        android_sdks: written("SdkPath").into_iter().chain([local.join(r"Android\Sdk")]).collect(),
    }
}

/// 지금 새로 켜는 프로그램이 받을 환경 변수. 앱을 켠 다음에 바꾼 것도 들어 있다. 이름은 대문자로 적는다.
pub fn vars_now() -> HashMap<String, String> {
    let mut vars = HashMap::new();
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_DUPLICATE, &mut token).is_err() {
            return vars;
        }
        let token = Owned::new(token);
        let mut block: *mut c_void = std::ptr::null_mut();
        if CreateEnvironmentBlock(&mut block, Some(*token), false).is_err() {
            return vars;
        }
        // ‘이름=값’이 이어지고, 빈 것이 나오면 끝이다.
        let mut next = PCWSTR(block.cast());
        while !next.is_null() && !next.as_wide().is_empty() {
            let line = String::from_utf16_lossy(next.as_wide());
            // `=C:=C:\`처럼 `=`로 시작하는 것은 Windows가 혼자 쓴다.
            if let Some((name, value)) = line.split_once('=').filter(|(name, _)| !name.is_empty()) {
                vars.insert(name.to_uppercase(), value.to_string());
            }
            next = PCWSTR(next.0.add(next.as_wide().len() + 1));
        }
        let _ = DestroyEnvironmentBlock(block);
    }
    vars
}

/// 인터넷에서 받은 파일에는 Windows가 어디에서 왔는지 적어 둔다.
fn mark_of(file: &Path) -> OsString {
    let mut mark = file.as_os_str().to_owned();
    mark.push(":Zone.Identifier");
    mark
}

pub fn is_downloaded(file: &Path) -> bool {
    origin(file).is_some()
}

/// 인터넷에서 받은 파일이라는 표시. 3과 4가 인터넷이다.
pub fn origin(file: &Path) -> Option<u8> {
    let mark = fs::read_to_string(mark_of(file)).ok()?;
    let zone = mark.lines().find_map(|line| line.trim().strip_prefix("ZoneId="))?;
    zone.parse().ok().filter(|zone| matches!(zone, 3 | 4))
}

/// 받은 압축 파일에서 푼 것에 같은 표시를 남긴다. 받은 주소는 적지 않는다.
pub fn set_origin(file: &Path, origin: u8) -> io::Result<()> {
    fs::write(mark_of(file), format!("[ZoneTransfer]\r\nZoneId={origin}\r\n"))
}

/// 1601년부터 1970년까지를 100나노초로 센 것
const TO_1970: u64 = 116_444_736_000_000_000;

/// 이 컴퓨터의 시각으로 적힌 때
pub fn from_local([year, month, day, hour, minute, second]: [u16; 6]) -> Option<SystemTime> {
    let local = SYSTEMTIME {
        wYear: year,
        wMonth: month,
        wDay: day,
        wHour: hour,
        wMinute: minute,
        wSecond: second,
        ..Default::default()
    };
    let (mut world, mut time) = (SYSTEMTIME::default(), FILETIME::default());
    unsafe { TzSpecificLocalTimeToSystemTime(None, &local, &mut world).ok()? };
    unsafe { SystemTimeToFileTime(&world, &mut time).ok()? };
    let ticks = u64::from(time.dwHighDateTime) << 32 | u64::from(time.dwLowDateTime);
    SystemTime::UNIX_EPOCH.checked_add(Duration::from_nanos(ticks.checked_sub(TO_1970)? * 100))
}

/// 이 컴퓨터의 시각. 연, 월, 일, 시, 분, 초
pub fn local_time(time: SystemTime) -> Option<[u16; 6]> {
    let ticks = time.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_nanos() as u64 / 100 + TO_1970;
    let time = FILETIME { dwLowDateTime: ticks as u32, dwHighDateTime: (ticks >> 32) as u32 };
    let (mut world, mut local) = (SYSTEMTIME::default(), SYSTEMTIME::default());
    unsafe { FileTimeToSystemTime(&time, &mut world).ok()? };
    unsafe { SystemTimeToTzSpecificLocalTime(None, &world, &mut local).ok()? };
    Some([local.wYear, local.wMonth, local.wDay, local.wHour, local.wMinute, local.wSecond])
}
