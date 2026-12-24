//! 화면과 주고받는 값. 화면이 쓰는 타입(src/bindings/core.ts)을 여기에서 만든다.
//! 시각은 모두 1970년 이후 밀리초, 크기는 바이트다.

use crate::{error::AppError, secret::Secret};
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Space {
    pub total: u64,
    pub free: u64,
}

/// 사용자가 등록한 주소
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Connection {
    pub id: i64,
    /// `\\192.168.0.10\자료`
    pub path: String,
    /// 사용자가 정한 표시 이름이 없으면 주소로 만든 이름
    pub name: String,
    pub renamed: bool,
    pub user: Option<String>,
    pub guest: bool,
    /// 비밀번호를 Windows 자격 증명 관리자에 맡겨 두었는지
    pub saved: bool,
    pub read_only: bool,
    /// 지금 접속해 있는지
    pub live: bool,
    /// 연결하지 못했거나 사용자가 끊음
    pub broken: bool,
    /// 알려 주지 않는 서버도 있다
    pub space: Option<Space>,
}

/// 주소 연결 창과 주소 편집 창에서 적은 것
#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct ConnectionDraft {
    pub address: String,
    /// 비어 있으면 주소로 만든 이름을 쓴다
    pub name: String,
    pub login: LoginDraft,
    pub read_only: bool,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct LoginDraft {
    pub guest: bool,
    /// 비어 있으면 지금 Windows에 로그인한 사람으로 접속한다
    pub user: String,
    /// 없으면 저장해 둔 비밀번호를 쓴다
    #[ts(type = "string | null")]
    pub password: Option<Secret>,
    /// 비밀번호를 저장할지
    pub save: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum AddressKind {
    /// 공유 폴더(SMB)
    Share,
    Sftp,
    Ftp,
    /// 인터넷 주소. 파일 목록을 보여 줄 수 없다
    Website,
}

/// 입력한 주소에서 알아낸 것
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Address {
    pub kind: AddressKind,
    /// 앱이 여는 경로. 공유 폴더가 아니면 입력한 그대로다
    pub path: String,
    /// 표시 이름을 정하지 않았을 때 쓰는 이름
    pub name: String,
    /// 주소에 함께 적힌 아이디
    pub user: Option<String>,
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
    /// 폴더를 그 자리에서 펼쳐 여러 단계를 한 목록으로 본다
    Tree,
    /// 위 폴더부터 고른 폴더의 안까지 옆으로 나란히 본다
    Columns,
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

/// 폴더 하나를 보여 주는 방식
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

/// 정렬과 묶기
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Order {
    pub sort: SortKey,
    pub descending: bool,
    pub group: Option<SortKey>,
}

/// 사용자가 이 폴더에서 바꾼 것만 적는다. 나머지는 위 폴더에서 바꾼 것을, 그것도 없으면 기본 보기를 따른다
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "core.ts")]
pub struct ViewChange {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub mode: Option<ViewMode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub order: Option<Order>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub columns: Option<Vec<Column>>,
}

impl ViewChange {
    /// 보기를 통째로 적어 두던 때의 것에서 기본 보기와 다른 것만 남긴다.
    pub fn between(default: &FolderView, view: FolderView) -> Self {
        let order = |view: &FolderView| Order { sort: view.sort, descending: view.descending, group: view.group };
        Self {
            mode: (view.mode != default.mode).then_some(view.mode),
            order: (order(&view) != order(default)).then(|| order(&view)),
            columns: (view.columns != default.columns).then_some(view.columns),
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

impl From<SidebarSectionId> for SidebarSection {
    fn from(id: SidebarSectionId) -> Self {
        Self { id, collapsed: false, hidden: false }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum SidebarSectionId {
    Favorites,
    Connections,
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
    /// 열고 닫고 넘길 때 부드럽게 움직일지. Windows의 애니메이션 설정과는 상관없다
    pub motion: bool,
    pub right_panel: bool,
    /// 오른쪽 패널에 고른 파일의 내용을 보일지
    pub panel_preview: bool,
    /// 오른쪽 패널에 고른 파일의 크기와 날짜를 보일지
    pub panel_info: bool,
    /// 새 버전이 나왔는지 앱이 스스로 물어볼지
    pub check_updates: bool,
    /// 앱을 켤 때 먼저 보일 폴더. 없으면 홈
    pub start_folder: Option<String>,
    pub restore_windows: bool,
    pub sidebar: Vec<SidebarSection>,
    /// 폴더마다 따로 정하지 않았을 때의 보기
    pub default_view: FolderView,
    /// 단으로 볼 때 한 단의 너비. 글자 크기 100%일 때의 값
    pub column_width: u32,
    /// 목록으로 볼 때와 아이콘으로 볼 때 마지막에 고른 모양. 다른 보기에 다녀와도 그 모양으로 돌아온다
    pub list_mode: ViewMode,
    pub icon_mode: ViewMode,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            show_hidden: false,
            show_protected: false,
            show_extensions: true,
            show_checkboxes: false,
            single_click: false,
            compact: false,
            motion: true,
            right_panel: true,
            panel_preview: true,
            panel_info: true,
            check_updates: true,
            start_folder: None,
            restore_windows: true,
            sidebar: [SidebarSectionId::Favorites, SidebarSectionId::Connections, SidebarSectionId::Places]
                .map(SidebarSection::from)
                .into(),
            default_view: FolderView::default(),
            column_width: 240,
            list_mode: ViewMode::Details,
            icon_mode: ViewMode::Large,
        }
    }
}

/// 글자를 적은 방식
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum Encoding {
    Utf8,
    /// EUC-KR에 글자를 더한 것. 옛 메모장과 엑셀이 쓴다
    Cp949,
    Utf16Le,
    Utf16Be,
}

/// 글자 파일의 한 부분
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TextPart {
    pub text: String,
    pub encoding: Encoding,
    /// 이어서 읽을 자리. 끝까지 읽었으면 없다
    pub next: Option<u64>,
}

/// 표에서 칸을 나누는 기호
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum Delimiter {
    Comma,
    Tab,
    Semicolon,
}

/// 표를 읽는 방법. 비워 둔 것은 스스로 알아낸다
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "core.ts")]
pub struct TableOptions {
    pub encoding: Option<Encoding>,
    pub delimiter: Option<Delimiter>,
    /// 첫 줄이 제목인지
    pub header: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableInfo {
    pub encoding: Encoding,
    pub delimiter: Delimiter,
    pub header: bool,
    pub columns: Vec<TableColumn>,
    /// 제목을 뺀 줄 수
    pub rows: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableColumn {
    /// 제목 줄이 없으면 빈 글자
    pub title: String,
    /// 숫자만 들어 있는지
    pub numeric: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableRow {
    /// 파일에서 몇 번째 줄인지. 제목 줄이 1이다
    pub number: u32,
    pub cells: Vec<String>,
}

/// 고른 칸들. 끝도 들어간다
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableBlock {
    pub top: u32,
    pub bottom: u32,
    pub left: u32,
    pub right: u32,
}

/// 고른 칸 가운데 숫자만 더한 것. 자릿수가 많아도 틀리지 않게 글자로 보낸다
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableSum {
    pub count: u32,
    pub sum: String,
    pub average: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableHits {
    pub count: u32,
    /// 보던 줄에서 가장 가까운 것
    pub nearest: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TableCell {
    pub row: u32,
    pub column: u32,
}

/// 사진을 찍을 때 남은 기록
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct PictureInfo {
    /// 찍은 곳의 시각. `2024-05-03T14:13:20`
    pub taken: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    /// 조리개 값. f/1.8의 1.8
    pub aperture: Option<f64>,
    /// 노출 시간(초)
    pub exposure: Option<f64>,
    pub iso: Option<u32>,
}

/// 압축 파일에 든 것
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Archive {
    /// 너무 많으면 앞쪽만 담는다
    pub entries: Vec<ArchiveEntry>,
    /// 폴더를 뺀 파일 수
    pub files: u32,
    /// 풀었을 때의 크기
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct ArchiveEntry {
    /// 압축 파일 안에서의 경로. `사진/바다.jpg`
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    /// 압축한 곳의 시각. `2024-05-03T14:13:20`
    pub modified: Option<String>,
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
    Folder {
        path: String,
    },
    File {
        path: String,
        folder: String,
    },
    /// 인터넷 주소. 파일 목록을 보여 줄 수 없다
    Website {
        url: String,
    },
    /// 아직 등록하지 않은 주소. 등록한 뒤에만 접속한다
    Address {
        address: String,
    },
    Missing {
        path: String,
    },
}

/// 찾은 것의 일부. 앞서 넘긴 다음에 새로 찾은 것만 담는다
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct SearchProgress {
    pub entries: Vec<Entry>,
    pub scanned: u64,
    /// 이것이 마지막인지
    pub done: bool,
    /// 너무 많아서 여기까지만 모았는지
    pub full: bool,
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

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum UpdatePhase {
    #[default]
    Idle,
    Checking,
    Downloading,
    /// 옮기던 파일을 다 옮길 때까지 기다림
    Waiting,
    /// 곧 앱이 꺼졌다가 새 버전으로 다시 켜짐
    Installing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct NewVersion {
    pub version: String,
    /// 바뀐 점
    pub notes: String,
}

/// 새 버전이 있는지와, 받아서 설치하는 일이 어디까지 왔는지
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct UpdateState {
    /// 지금 쓰는 버전
    pub version: String,
    /// 새 버전을 어디서 받을지 아는 앱인지. 직접 빌드한 앱은 모른다
    pub supported: bool,
    pub found: Option<NewVersion>,
    pub phase: UpdatePhase,
    /// 내려받은 만큼. 1이 전부
    pub progress: f64,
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
    pub connections: Vec<Connection>,
    pub disks: Vec<Disk>,
    pub locations: Vec<Location>,
    pub known: Vec<KnownFolder>,
    /// 사용자 폴더. 홈에서 찾을 때 여기서부터 찾는다
    pub home: String,
    pub jobs: Vec<Job>,
    pub history: HistoryState,
    pub clipboard: Clipboard,
    pub text_scale: f64,
    pub update: UpdateState,
    /// 업데이트하고 처음 켜졌는지. 맨 앞 창에만 한 번 알린다
    pub updated: bool,
    /// 지난번에 열려 있던 탭들
    #[ts(type = "unknown")]
    pub tabs: serde_json::Value,
}

/// 폴더마다 정해 둔 보기. 열쇠는 `paths::key`
pub type FolderViews = std::collections::BTreeMap<String, ViewChange>;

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
    Connections(Vec<Connection>),
    Disks(Vec<Disk>),
    Locations(Vec<Location>),
    Settings(Settings),
    FolderViews(FolderViews),
    Clipboard(Clipboard),
    Recent,
    Trash,
    /// Windows에서 정한 글자 크기. 1이 100%
    TextScale(f64),
    Update(UpdateState),

    // 여기부터는 부탁한 창에만 보낸다.
    Listing(ListingPart),
    FolderSize(FolderSize),
    /// 옮기는 중에 마지막 창을 닫으려 함
    Closing,
    /// 다른 창의 탭이 이 창의 탭 줄 위에 있음. 창의 왼쪽에서 잰 실제 픽셀이고, 벗어나면 비어 있다
    TabOver(Option<f64>),
    TabDrop(TabDrop),
    /// 끌고 있는 것의 이름. 포인터를 따라다니는 작은 창이 받는다
    Ghost(String),
}
