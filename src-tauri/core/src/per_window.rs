//! 창마다 열어 둔 것. 다른 창에서는 볼 수 없고, 창을 닫으면 함께 버린다.

use parking_lot::Mutex;
use std::{collections::BTreeMap, sync::Arc};

/// (창, 번호)로 찾는다. 번호는 화면이 붙이고, 나중 것이 크다.
pub struct PerWindow<T> {
    all: Mutex<BTreeMap<(String, u64), Arc<T>>>,
    /// 창 하나가 함께 열어 둘 수 있는 수
    most: usize,
}

impl<T> PerWindow<T> {
    pub fn new(most: usize) -> Self {
        Self { all: Mutex::default(), most }
    }

    /// 많이 열어 두면 메모리를 많이 쓰므로, 창마다 먼저 연 것부터 버린다.
    pub fn open(&self, window: &str, id: u64, value: T) {
        let mut all = self.all.lock();
        let mine: Vec<_> = all.keys().filter(|key| key.0 == window).cloned().collect();
        for key in mine.iter().rev().skip(self.most - 1) {
            all.remove(key);
        }
        all.insert((window.to_string(), id), Arc::new(value));
    }

    pub fn get(&self, window: &str, id: u64) -> Option<Arc<T>> {
        self.all.lock().get(&(window.to_string(), id)).cloned()
    }

    pub fn forget(&self, window: &str, id: u64) {
        self.all.lock().remove(&(window.to_string(), id));
    }

    pub fn forget_window(&self, window: &str) {
        self.all.lock().retain(|key, _| key.0 != window);
    }

    pub fn all(&self) -> Vec<Arc<T>> {
        self.all.lock().values().cloned().collect()
    }
}
