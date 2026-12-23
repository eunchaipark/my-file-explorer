//! 화면과 주고받는 값. 화면이 쓰는 타입(src/bindings/core.ts)을 여기에서 만든다.
//! 시각은 모두 1970년 이후 밀리초, 크기는 바이트다.

use crate::error::AppError;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: i64,
    pub created: i64,
    pub hidden: bool,
    /// Windows가 보호하는 시스템 항목
    pub system: bool,
    pub read_only: bool,
    /// 심볼릭 링크나 정션
    pub is_link: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum DiskKind {
    Fixed,
    Removable,
    Network,
    Optical,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Disk {
    /// 맨 위 경로. `C:\`
    pub path: String,
    /// `로컬 디스크 (C:)`
    pub name: String,
    pub kind: DiskKind,
    pub total: u64,
    pub free: u64,
    /// 디스크가 들어 있고 읽을 수 있는지
    pub ready: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Favorite {
    pub id: i64,
    pub path: String,
    /// 사용자가 정한 표시 이름이 없으면 실제 이름
    pub name: String,
    pub renamed: bool,
    pub is_dir: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct FrequentFolder {
    pub path: String,
    pub name: String,
    pub favorite: bool,
    pub missing: bool,
    /// 마지막으로 연 뒤에 새로 생긴 파일 수
    pub new_files: u32,
    pub last_changed: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct RecentItem {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub time: i64,
    pub size: u64,
}

/// 바탕화면, 문서처럼 이름이 정해진 폴더
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct KnownFolder {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum LocationKind {
    /// 내 컴퓨터의 폴더로 이어진 휴대폰
    Phone,
    /// OneDrive처럼 내 컴퓨터의 폴더로 이어진 클라우드
    Cloud,
    Network,
    Linux,
}

/// 원래 탐색기의 왼쪽 목록에서 디스크와 나란히 있던 곳
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Location {
    pub kind: LocationKind,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum ViewMode {
    ExtraLarge,
    Large,
    Medium,
    Small,
    List,
    Details,
    Tiles,
    Content,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum SortKey {
    Name,
    Modified,
    Created,
    Kind,
    Size,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Column {
    pub key: SortKey,
    pub width: u32,
    pub visible: bool,
}

/// 폴더마다 기억하는 보기 방식
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "core.ts")]
pub struct FolderView {
    pub mode: ViewMode,
    pub sort: SortKey,
    pub descending: bool,
    pub group: Option<SortKey>,
    pub columns: Vec<Column>,
}

impl Default for FolderView {
    fn default() -> Self {
        let column = |key, width, visible| Column { key, width, visible };
        Self {
            mode: ViewMode::Details,
            sort: SortKey::Name,
            descending: false,
            group: None,
            columns: vec![
                column(SortKey::Modified, 156, true),
                column(SortKey::Created, 156, false),
                column(SortKey::Kind, 100, true),
                column(SortKey::Size, 80, true),
            ],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct SidebarSection {
    pub id: SidebarSectionId,
    pub collapsed: bool,
    pub hidden: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum SidebarSectionId {
    Favorites,
    Places,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "core.ts")]
pub struct Settings {
    pub show_hidden: bool,
    pub show_protected: bool,
    pub show_extensions: bool,
    pub show_checkboxes: bool,
    pub single_click: bool,
    pub compact: bool,
    pub right_panel: bool,
    /// 앱을 켤 때 먼저 보일 폴더. 없으면 홈
    pub start_folder: Option<String>,
    pub restore_windows: bool,
    pub sidebar: Vec<SidebarSection>,
    /// 폴더마다 따로 정하지 않았을 때의 보기
    pub default_view: FolderView,
}

impl Default for Settings {
    fn default() -> Self {
        let section = |id| SidebarSection { id, collapsed: false, hidden: false };
        Self {
            show_hidden: false,
            show_protected: false,
            show_extensions: true,
            show_checkboxes: false,
            single_click: false,
            compact: false,
            right_panel: true,
            start_folder: None,
            restore_windows: true,
            sidebar: vec![section(SidebarSectionId::Favorites), section(SidebarSectionId::Places)],
            default_view: FolderView::default(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum JobKind {
    Copy,
    Move,
    Trash,
    Delete,
    Restore,
    Undo,
    Redo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum JobPhase {
    Preparing,
    /// 같은 이름을 어떻게 할지 사용자의 답을 기다림
    NeedsDecision,
    /// 같은 디스크를 쓰는 앞선 작업을 기다림
    Waiting,
    Running,
    Paused,
    /// 디스크나 연결이 끊겨 돌아오기를 기다림
    Disconnected,
    /// 공간이 부족해 멈춤
    DiskFull,
    Done,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct FileBrief {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Conflict {
    pub id: u32,
    pub source: FileBrief,
    pub target: FileBrief,
    /// 파일과 폴더의 이름이 같으면 바꿀 수 없다
    pub can_replace: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum ConflictChoice {
    Replace,
    Skip,
    KeepBoth,
}

#[derive(Debug, Clone, PartialEq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Decision {
    pub id: u32,
    pub choice: ConflictChoice,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Failure {
    pub path: String,
    pub name: String,
    pub error: AppError,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Job {
    pub id: u64,
    pub kind: JobKind,
    pub phase: JobPhase,
    /// 결과를 보여 줄 창
    pub window: String,
    /// 사용자가 고른 항목 수
    pub count: u32,
    pub first_name: String,
    pub dest: Option<String>,
    pub files_done: u64,
    pub files_total: u64,
    /// 0에서 1 사이
    pub progress: f64,
    pub eta_secs: Option<u64>,
    /// 복사가 온전한지 확인하는 중
    pub verifying: bool,
    pub conflicts: Vec<Conflict>,
    pub failures: Vec<Failure>,
    /// 끝난 뒤에 생긴 항목의 경로. 화면이 새로 온 것을 골라 준다
    pub results: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct HistoryState {
    /// `3개 이동`처럼 되돌릴 일의 이름
    pub undo: Option<String>,
    pub redo: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TrashEntry {
    pub id: String,
    pub name: String,
    pub original_folder: String,
    pub deleted: i64,
    pub is_dir: bool,
    pub size: u64,
}

/// 파일을 열 수 있는 프로그램
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Program {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Programs {
    pub default: Option<Program>,
    pub others: Vec<Program>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct ShortcutTarget {
    pub path: String,
    pub is_dir: bool,
    pub exists: bool,
}

/// ‘새로 만들기’에 나오는 문서 종류
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct NewTemplate {
    /// `.hwp`
    pub ext: String,
    pub name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Clipboard {
    pub paths: Vec<String>,
    pub cut: bool,
}

/// 경로 입력칸에 넣은 글자가 가리키는 것
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[ts(export, export_to = "core.ts")]
pub enum Resolved {
    Folder { path: String },
    File { path: String, folder: String },
    /// 인터넷 주소. 파일 목록을 보여 줄 수 없다
    Website { url: String },
    Missing { path: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct SearchProgress {
    pub id: u64,
    pub entries: Vec<Entry>,
    pub scanned: u64,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct FolderSize {
    pub id: u64,
    pub bytes: u64,
    pub files: u64,
    pub folders: u64,
    pub done: bool,
}

/// 폴더를 읽는 데 오래 걸릴 때 먼저 보내는 앞부분
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct ListingPart {
    pub id: u64,
    pub entries: Vec<Entry>,
}

/// 끌고 있는 탭이 다른 창의 탭 줄 위에 있을 때 그 창에 알리는 자리
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TabDrop {
    #[ts(type = "unknown")]
    pub tab: serde_json::Value,
    /// 창의 왼쪽에서 잰 실제 픽셀
    pub x: f64,
}

/// 창이 처음 뜰 때 받는 것
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Boot {
    /// 이 창의 이름표
    pub window: String,
    pub on_windows: bool,
    pub settings: Settings,
    /// ‘기본값으로 되돌리기’에 쓴다
    pub defaults: Settings,
    pub folder_views: FolderViews,
    pub favorites: Vec<Favorite>,
    pub disks: Vec<Disk>,
    pub locations: Vec<Location>,
    pub known: Vec<KnownFolder>,
    /// 사용자 폴더. 홈에서 찾을 때 여기서부터 찾는다
    pub home: String,
    pub jobs: Vec<Job>,
    pub history: HistoryState,
    pub clipboard: Clipboard,
    pub text_scale: f64,
    /// 지난번에 열려 있던 탭들
    #[ts(type = "unknown")]
    pub tabs: serde_json::Value,
}

/// 폴더마다 정해 둔 보기. 열쇠는 `paths::key`
pub type FolderViews = std::collections::BTreeMap<String, FolderView>;

/// 핵심에서 모든 창으로 보내는 알림
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "type", content = "data")]
#[ts(export, export_to = "core.ts")]
pub enum CoreEvent {
    Jobs(Vec<Job>),
    History(HistoryState),
    /// 내용이 바뀐 폴더
    Dirs(Vec<String>),
    /// 자리가 바뀐 항목. (예전 경로, 새 경로)
    Moved(Vec<(String, String)>),
    Favorites(Vec<Favorite>),
    Disks(Vec<Disk>),
    Locations(Vec<Location>),
    Settings(Settings),
    FolderViews(FolderViews),
    Clipboard(Clipboard),
    Recent,
    Trash,
    /// Windows에서 정한 글자 크기. 1이 100%
    TextScale(f64),

    // 여기부터는 부탁한 창에만 보낸다.
    Listing(ListingPart),
    Search(SearchProgress),
    FolderSize(FolderSize),
    /// 옮기는 중에 마지막 창을 닫으려 함
    Closing,
    /// 다른 창의 탭이 이 창의 탭 줄 위에 있음. 창의 왼쪽에서 잰 실제 픽셀이고, 벗어나면 비어 있다
    TabOver(Option<f64>),
    TabDrop(TabDrop),
    /// 끌고 있는 것의 이름. 포인터를 따라다니는 작은 창이 받는다
    Ghost(String),
}
