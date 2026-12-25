//! 실행 취소와 다시 실행.

use crate::{model::HistoryState, store::RemovedFavorite};
use std::path::PathBuf;

const MAX_STEPS: usize = 100;

/// 이미 한 일. 되돌린 결과도 여기에 있는 것으로 적히므로 다시 실행도 되돌리기와 같다.
#[derive(Debug, Clone, PartialEq)]
pub enum Action {
    Moved {
        from: PathBuf,
        to: PathBuf,
    },
    /// 복사했거나 새로 만들었음. 되돌리면 휴지통으로 간다
    Created(PathBuf),
    /// 빈 폴더를 새로 만들었음. 되돌릴 때도 비어 있으면 휴지통을 거치지 않고 지운다
    FolderMade(PathBuf),
    /// 새로 만들었던 빈 폴더를 지웠음. 되돌리면 다시 만든다
    FolderRemoved(PathBuf),
    /// 휴지통으로 보냈음. `id`는 같은 자리에서 지운 다른 파일과 구분해야 할 때만 적는다
    Trashed {
        path: PathBuf,
        at_secs: i64,
        id: Option<String>,
    },
    FavoriteRemoved(RemovedFavorite),
    FavoriteAdded(PathBuf),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Step {
    /// 몇 번째로 시킨 일인지. 뒤에 시킨 것일수록 크다
    pub id: u64,
    pub label: String,
    pub actions: Vec<Action>,
}

#[derive(Default)]
pub struct History {
    undo: Vec<Step>,
    redo: Vec<Step>,
}

impl History {
    /// 새로 한 일을 적는다. 그 뒤로는 예전에 취소한 일을 다시 실행할 수 없다.
    pub fn record(&mut self, step: Step) {
        self.redo.clear();
        push(&mut self.undo, step);
    }

    pub fn push_undo(&mut self, step: Step) {
        push(&mut self.undo, step);
    }

    pub fn push_redo(&mut self, step: Step) {
        push(&mut self.redo, step);
    }

    pub fn take_undo(&mut self) -> Option<Step> {
        self.undo.pop()
    }

    pub fn take_redo(&mut self) -> Option<Step> {
        self.redo.pop()
    }

    pub fn next_undo(&self) -> Option<&Step> {
        self.undo.last()
    }

    pub fn next_redo(&self) -> Option<&Step> {
        self.redo.last()
    }

    /// 되돌릴 일을 시킨 차례. 없으면 0이다.
    pub fn last(&self) -> u64 {
        self.undo.last().map_or(0, |step| step.id)
    }

    pub fn state(&self) -> HistoryState {
        let label = |steps: &[Step]| steps.last().map(|s| s.label.clone());
        HistoryState { undo: label(&self.undo), redo: label(&self.redo) }
    }
}

fn push(steps: &mut Vec<Step>, step: Step) {
    if step.actions.is_empty() {
        return;
    }
    if steps.len() == MAX_STEPS {
        steps.remove(0);
    }
    steps.push(step);
}
