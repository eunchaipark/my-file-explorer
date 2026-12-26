//! 화면과 주고받는 값. 화면이 쓰는 타입(src/bindings/core.ts)을 여기에서 만든다.
//! 시각은 모두 1970년 이후 밀리초, 크기는 바이트다.

use crate::{error::AppError, secret::Secret};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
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

/// 30일 안에 연 폴더
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct VisitedFolder {
    pub path: String,
    /// 연 횟수
    pub count: u32,
    /// 마지막으로 연 때
    pub last: i64,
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
    /// 왼쪽과 오른쪽 패널의 너비. 글자 크기 100%일 때의 값
    pub side_width: u32,
    pub panel_width: u32,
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
            side_width: 240,
            panel_width: 320,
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
    /// 엑셀 파일이면 몇 번째 시트의 값을 볼지. 0부터 센다
    pub sheet: Option<u32>,
}

/// 모양을 그릴 수 없는 문서에서 글만 꺼낸 것의 한 부분
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct WordsPart {
    /// ‘슬라이드 3’이나 ‘각주’. 워드 문서의 본문에는 없다
    pub title: Option<String>,
    pub lines: Vec<String>,
}

/// 엑셀 파일에 든 시트 하나
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct SheetInfo {
    pub name: String,
    pub hidden: bool,
    /// 서식까지 그리기에는 칸이 너무 많은지
    pub large: bool,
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
    /// 비밀번호를 알아야 풀 수 있는 파일이 있는지
    pub locked: bool,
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
    pub locked: bool,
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
    /// 프로젝트를 앱으로 만들기
    Build,
    /// 프로젝트를 zip으로 묶기
    Bundle,
    /// 압축 풀기
    Unpack,
    /// 압축하기
    Pack,
    /// 폴더 정리
    Tidy,
    /// 디스크 정리
    Clean,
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
    /// 압축하거나 풀 때, 다른 곳으로 이어져서 뺀 링크의 수
    pub links: u32,
    /// 빌드일 때만 있다
    pub build: Option<BuildProgress>,
    /// 디스크 정리가 끝났을 때만 있다
    pub cleaned: Option<Cleaned>,
}

// ── 프로젝트 ──────────────────────────────────────────────────

/// 무엇으로 만든 프로젝트인지. 여러 가지가 섞여 있으면 여기에 먼저 적은 것으로 부른다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum ProjectKind {
    Flutter,
    ReactNative,
    Android,
    Unity,
    Rust,
    Dotnet,
    Java,
    Go,
    Php,
    Ruby,
    Python,
    Web,
    Cpp,
    /// 무엇인지는 모르지만 Git으로 관리하는 폴더
    Git,
}

/// 앱 프로젝트로 만들 수 있는 것. 화면은 이 가운데 하나만 시킬 수 있고, 실행할 명령은 핵심이 정한다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum BuildGoal {
    /// 만드는 동안 휴대폰에 넣어 보는 APK
    TestApk,
    /// 다른 사람에게 나눠 주는 APK
    ReleaseApk,
    /// 스토어에 올리는 묶음(AAB)
    StoreBundle,
}

/// 앱 프로젝트인데도 만들 수 없는 까닭
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum Unbuildable {
    /// android 폴더가 없음
    NoAndroid,
    /// 빌드를 시작하는 파일(gradlew)이 없음
    NoWrapper,
    /// 다른 컴퓨터에 있음
    Far,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Project {
    /// 프로젝트의 맨 위 폴더
    pub path: String,
    pub name: String,
    pub kind: ProjectKind,
    /// 만들 수 있는 것. 권하는 것이 맨 앞이다
    pub goals: Vec<BuildGoal>,
    pub unbuildable: Option<Unbuildable>,
}

/// 빌드하기 전에 사용자가 갖춰야 하는 것
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum BuildNeeds {
    /// 이 프로젝트의 Gradle이 돌아가는 자바. `from`부터 `to`까지고, `to`가 없으면 더 새로운 것도 된다
    Java {
        gradle: String,
        from: u32,
        to: Option<u32>,
        found: Vec<u32>,
    },
    AndroidSdk,
    Flutter,
    /// 아직 내려받지 않은 라이브러리. `command`를 터미널에서 실행하면 받는다
    Libraries {
        command: String,
    },
    /// Windows의 Android 빌드 도구는 경로에 한글이 있으면 멈춘다
    PlainPath,
}

/// 빌드하면 무엇을 실행하는지. 처음에는 이것을 보여 주고 묻는다.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct BuildPlan {
    pub project: Project,
    pub goal: BuildGoal,
    /// 명령을 실행할 폴더
    pub folder: String,
    pub command: String,
    /// 이 프로젝트에서 이 명령을 실행해도 된다고 했는지
    pub allowed: bool,
    /// 인터넷에서 받은 프로젝트인지
    pub downloaded: bool,
    pub needs: Option<BuildNeeds>,
}

/// 빌드가 실패한 까닭 가운데 알아볼 수 있는 것
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum BuildTrouble {
    /// 코드에 고칠 곳이 있음
    Code,
    Network,
    /// Android SDK의 약관에 아직 동의하지 않음
    License,
    AndroidSdk,
    Java,
    Signing,
    DiskFull,
    Unknown,
}

/// 만든 파일을 쓰기 전에 알아야 하는 것
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum BuildCaution {
    /// 서명하지 않아 휴대폰에 설치하거나 스토어에 올릴 수 없음
    Unsigned,
    /// 시험용 열쇠로 서명해 스토어에 올릴 수 없음
    TestKey,
    /// 컴퓨터에서 개발 서버를 켜 두어야 열림
    DevServer,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct BuildProgress {
    /// 프로젝트의 맨 위 폴더
    pub project: String,
    pub goal: BuildGoal,
    /// 시작한 때
    pub since: i64,
    /// 빌드 도구가 방금 적은 줄
    pub line: String,
    pub trouble: Option<BuildTrouble>,
    pub caution: Option<BuildCaution>,
}

/// 빌드 도구가 적은 것
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct BuildLog {
    /// `lines`의 첫 줄이 몇 번째 줄인지. 오래된 줄은 버리므로 물어본 것보다 뒤일 수 있다
    pub first: u64,
    pub lines: Vec<String>,
}

/// 파일 수와 크기의 합
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Amount {
    pub files: u64,
    pub size: u64,
}

/// 묶을 때 빼는 것. 이름이 같은 것은 한데 센다
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct LeftOut {
    pub name: String,
    pub count: u32,
}

/// 프로젝트를 zip으로 묶으면 무엇이 들어가고 빠지는지
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct BundlePlan {
    pub project: Project,
    /// 만들 zip의 이름. 같은 이름이 있으면 뒤에 번호가 붙는다
    pub file: String,
    /// zip을 둘 폴더
    pub dest: String,
    /// 늘 들어가는 것
    pub contents: Amount,
    /// 빌드하거나 내려받으면 다시 생겨서 빼는 것
    pub left_out: Vec<LeftOut>,
    /// 링크는 가리키는 것이 다른 컴퓨터에 없어서 뺀다
    pub links: u32,
    /// Git 기록. 없으면 비어 있다
    pub git: Amount,
    /// 비밀번호나 열쇠가 들어 있어 보이는 파일의 경로. 프로젝트 폴더에서부터 적는다
    pub secrets: Vec<String>,
    pub secret: Amount,
}

/// 압축하기 창에 미리 적어 둘 것
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct PackPlan {
    /// 만들 zip의 이름. 그 폴더에 아직 없는 이름이다
    pub name: String,
    /// zip을 둘 폴더
    pub dest: String,
}

/// 묶을 때 더 넣을 것
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct BundleExtras {
    pub git: bool,
    pub secrets: bool,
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
    /// 파일을 복사해 두지 않았으면 비어 있다
    pub paths: Vec<String>,
    pub cut: bool,
    /// 새 파일로 적을 수 있는 글자와 그림
    pub text: bool,
    pub picture: bool,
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

/// 용량 살펴보기에서 보고 있는 폴더의 크기
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct SurveyView {
    /// 안쪽까지 모두 더한 크기
    pub bytes: u64,
    pub files: u32,
    /// 열 권한이 없어 세지 못한 폴더 수
    pub locked: u32,
    /// 세기 시작한 곳 전체에서 지금까지 센 크기
    pub counted: u64,
    /// 바로 안에 든 폴더. 파일은 보이는 크기와 차지하는 크기가 다른 것만 들어 있다
    pub items: Vec<SizedItem>,
    /// 안쪽까지 뒤져 찾은 큰 파일. 큰 것부터 준다
    pub largest: Vec<Entry>,
    pub done: bool,
    pub paused: bool,
    /// 세지 않는 곳이다. 링크를 따라 들어간 폴더가 그렇다
    pub outside: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct SizedItem {
    pub name: String,
    pub bytes: u64,
    /// 안쪽까지 다 세었는지
    pub done: bool,
}

/// 디스크 정리에서 찾는 것의 갈래. 앞의 여섯은 지워도 되는 것이고, 뒤의 여섯은 살펴볼 내 파일이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum CleanKind {
    /// 휴지통에 있는 것
    Trash,
    /// 프로그램이 쓰고 남긴 임시 파일
    Temp,
    Browser,
    /// 다른 앱이 빨리 열리려고 담아 둔 것
    App,
    /// 프로그램이 멈출 때 남긴 기록
    Report,
    /// 개발 도구가 내려받아 둔 것
    Tool,
    /// 똑같은 파일이 다른 곳에 또 있는 것
    Copy,
    Installer,
    /// 이미 풀어 둔 압축 파일
    Archive,
    /// 크고 오래 안 쓴 것
    Large,
    /// 메신저로 받은 오래된 것
    Received,
    /// 오래 안 연 프로젝트에서 다시 내려받을 수 있는 폴더
    Project,
}

/// 디스크 정리에서 지난번에 본 뒤로 달라진 것
#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct CleanView {
    /// 다음에 볼 때 알려 줄 차례. 이 뒤로 달라진 것만 다시 준다
    pub turn: u32,
    /// 새로 찾았거나 달라진 것
    pub items: Vec<CleanItem>,
    /// 이제 없는 것의 번호
    pub gone: Vec<u32>,
    /// 아직 찾는 중인 갈래
    pub searching: Vec<CleanKind>,
    /// 지금까지 살펴본 내 파일의 수
    pub seen: u32,
}

/// 지울 수 있는 것 하나. 지울 때는 번호만 보낸다
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct CleanItem {
    pub id: u32,
    pub kind: CleanKind,
    pub name: String,
    /// 있는 자리. 휴지통에 있는 것은 없다
    pub path: Option<String>,
    pub is_dir: bool,
    pub bytes: u64,
    pub files: u32,
    /// 마지막으로 바뀐 때
    pub modified: Option<i64>,
    /// 그 프로그램이 켜져 있어서 지금은 지울 수 없는지
    pub in_use: bool,
    /// 처음부터 골라 둘지
    pub suggested: bool,
    /// 똑같은 파일 가운데 남겨 둘 것의 경로
    pub keep: Option<String>,
}

/// 디스크 정리가 끝나고 알릴 것
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct Cleaned {
    /// 바로 비운 크기
    pub freed: u64,
    /// 휴지통으로 옮긴 내 파일의 수와 크기
    pub moved: u32,
    pub moved_bytes: u64,
    /// 다른 프로그램이 쓰고 있어서 두고 온 파일의 수
    pub left: u32,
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
    /// 모아 둔 것
    pub shelf: Vec<Entry>,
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
    Shelf(Vec<Entry>),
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
    /// 바탕화면이나 다른 프로그램에서 폴더를 열었음. `asked_folders`로 가져간다
    Asked,
    /// 다른 창의 탭이 이 창의 탭 줄 위에 있음. 창의 왼쪽에서 잰 실제 픽셀이고, 벗어나면 비어 있다
    TabOver(Option<f64>),
    TabDrop(TabDrop),
    /// 끌고 있는 것의 이름. 포인터를 따라다니는 작은 창이 받는다
    Ghost(String),
}

// ── 폴더 정리 ─────────────────────────────────────────────────

/// 정리하지 않는 곳
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum Untidy {
    /// Windows와 프로그램이 쓰는 폴더
    System,
    /// 사용자 폴더의 바로 아래처럼, 정해진 폴더들이 놓인 자리
    Home,
    Project,
    Program,
}

/// 둘러보다가 안을 보지 않고 그대로 두는 폴더
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub enum KeptFolder {
    Project,
    Program,
    /// 웹 페이지와 거기에 딸린 파일
    Web,
    /// 바탕화면과 문서처럼 Windows가 자리를 정해 둔 폴더
    Place,
    Hidden,
    Link,
    /// 열 권한이 없거나, 파일이 너무 많아 거기까지 보지 않음
    Unread,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyFolder {
    /// 정리하는 폴더에서 이어지는 자리. `/`로 나누고, 정리하는 폴더 자신은 빈 글자다
    pub path: String,
    pub kept: Option<KeptFolder>,
    /// 바로 안에 든 것의 수. 숨긴 것까지 센다
    pub items: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyFile {
    /// 들어 있는 폴더. `TidyLook::folders`에서의 번호다
    pub folder: u32,
    pub name: String,
    pub size: u64,
    pub modified: i64,
    pub hidden: bool,
}

/// 정리하기 전에 둘러본 것
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyLook {
    /// 정리하는 폴더가 맨 앞이고, 바깥 폴더가 안쪽 폴더보다 먼저 온다
    pub folders: Vec<TidyFolder>,
    pub files: Vec<TidyFile>,
    /// 여기가 정리하면 안 되는 곳이면 그 까닭. 그러면 아무것도 담지 않는다
    pub refused: Option<Untidy>,
    /// 파일이 너무 많아 다 담지 못했는지
    pub cut: bool,
}

/// 이름을 짓는 데 쓰는, 파일 안에 적힌 것
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyDetail {
    /// 사진을 찍은 곳의 시각. `2024-05-03T14:13:20`
    pub taken: Option<String>,
    /// 동영상을 찍은 때
    pub filmed: Option<i64>,
    /// 문서의 첫 줄
    pub title: Option<String>,
}

/// 자리는 모두 정리하는 폴더에서부터, 정리하기 전의 폴더 이름으로 적는다.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyMove {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyCopy {
    /// 휴지통으로 보낼 것
    pub path: String,
    /// 내용이 똑같아서 남겨 두는 것
    pub same: String,
}

/// 화면이 짠 정리 계획. 적힌 갈래의 차례대로 한다.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "core.ts")]
pub struct TidyPlan {
    pub copies: Vec<TidyCopy>,
    /// 새로 만들 폴더. 바깥 것부터 적는다
    pub folders: Vec<String>,
    pub moves: Vec<TidyMove>,
    /// 비었으면 없앨 폴더. 안쪽 것부터 적는다
    pub emptied: Vec<String>,
    /// 폴더 안에 든 것이 폴더 하나뿐일 때 둘을 하나로. `from`이 안쪽, `to`가 바깥쪽이고 안쪽 것부터 적는다
    pub lifted: Vec<TidyMove>,
    /// 이름을 바꿀 폴더. 안쪽 것부터 적는다
    pub renames: Vec<TidyMove>,
}
