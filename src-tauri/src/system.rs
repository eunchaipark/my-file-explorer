//! 디스크, 클립보드, 글자 크기처럼 다른 프로그램이나 Windows가 바꾸는 것을 지켜본다.

use crate::{app::emit, windows, App};
use explorer_core::{
    error::guarded,
    model::{CoreEvent, Disk, Location},
    ops, platform,
};
use parking_lot::{Condvar, Mutex};
use std::{
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, Runtime};

const TICK: Duration = Duration::from_secs(2);
/// 파일을 많이 옮길 때 알림마다 다시 읽지 않게 모은다.
const GATHER: Duration = Duration::from_millis(400);
/// 아무 일이 없어도 이만큼 지나면 남은 용량을 다시 읽는다.
const DISKS_AT_LEAST: Duration = Duration::from_secs(30);
/// 오래 쓰지 않은 연결이 있는지 보는 간격
const TIDY: Duration = Duration::from_secs(30);
/// 뜻밖의 문제로 멈춘 다음 다시 볼 때까지
const AFTER_TROUBLE: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct System {
    disks: Mutex<Vec<Disk>>,
    locations: Mutex<Vec<Location>>,
    text_scale: Mutex<Option<f64>>,
    asked: Mutex<bool>,
    wake: Condvar,
}

impl System {
    pub fn disks(&self) -> Vec<Disk> {
        self.disks.lock().clone()
    }

    pub fn locations(&self) -> Vec<Location> {
        self.locations.lock().clone()
    }

    pub fn text_scale(&self) -> f64 {
        *self.text_scale.lock().get_or_insert_with(platform::text_scale)
    }

    /// 창으로 돌아왔거나 파일을 옮겼을 때 곧바로 다시 읽게 한다.
    pub fn refresh(&self) {
        *self.asked.lock() = true;
        self.wake.notify_all();
    }

    fn wait(&self) -> bool {
        let mut asked = self.asked.lock();
        if !*asked {
            self.wake.wait_for(&mut asked, TICK);
        }
        if *asked {
            drop(asked);
            thread::sleep(GATHER);
            asked = self.asked.lock();
        }
        std::mem::take(&mut *asked)
    }
}

/// 오래 쓰지 않은 연결을 끊는다. 서버가 답하지 않으면 오래 걸리므로 다른 일과 섞지 않는다.
pub fn tidy<R: Runtime>(handle: AppHandle<R>) {
    let tidy = move || loop {
        thread::sleep(TIDY);
        let app = handle.state::<Arc<App>>();
        let _ = guarded(|| app.connections.tidy(&|path| app.engine.uses(path)));
    };
    thread::Builder::new().name("tidy".into()).spawn(tidy).expect("연결을 살피는 스레드를 만들지 못했습니다");
}

pub fn watch<R: Runtime>(handle: AppHandle<R>) {
    let watch = move || {
        let app = handle.state::<Arc<App>>().inner().clone();
        let system = &app.system;
        let (mut connected, mut read_at) = (None, Instant::now());
        let mut copied = platform::clipboard_signature();
        let mut look = || {
            let asked = connected.is_some() && system.wait();
            let now_connected = Some(platform::disk_signature());
            let plugged = now_connected != connected;
            if plugged || asked || read_at.elapsed() > DISKS_AT_LEAST {
                (connected, read_at) = (now_connected, Instant::now());
                let disks = platform::disks();
                if disks != *system.disks.lock() {
                    *system.disks.lock() = disks.clone();
                    emit(&handle, CoreEvent::Disks(disks));
                }
                let locations = platform::locations();
                if locations != *system.locations.lock() {
                    *system.locations.lock() = locations.clone();
                    emit(&handle, CoreEvent::Locations(locations));
                }
            }
            if plugged {
                ops::sweep();
            }
            let signature = platform::clipboard_signature();
            if signature != copied {
                copied = signature;
                emit(&handle, CoreEvent::Clipboard(platform::clipboard()));
            }
            let scale = platform::text_scale();
            if system.text_scale.lock().replace(scale).is_some_and(|before| before != scale) {
                emit(&handle, CoreEvent::TextScale(scale));
            }
            windows::save(&handle);
        };
        loop {
            // 장치 하나가 이상하게 답했다고 그만두면, 그 뒤로는 디스크를 꽂아도 창을 옮겨도 모른다.
            if guarded(&mut look).is_err() {
                thread::sleep(AFTER_TROUBLE);
            }
        }
    };
    thread::Builder::new().name("system".into()).spawn(watch).expect("지켜보는 스레드를 만들지 못했습니다");
}
