/** 핵심(Rust)에 시킬 수 있는 일 전부. 이름은 src-tauri/src/commands.rs와 같다. */

import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import type {
  Address,
  AppError,
  Archive,
  Boot,
  BuildGoal,
  BuildLog,
  BuildPlan,
  BundleExtras,
  BundlePlan,
  CleanView,
  Connection,
  ConnectionDraft,
  CoreEvent,
  Decision,
  Encoding,
  Entry,
  FolderView,
  FrequentFolder,
  LoginDraft,
  Modifiers,
  NewTemplate,
  PackPlan,
  PictureInfo,
  Programs,
  Project,
  RecentItem,
  Resolved,
  SearchProgress,
  Settings,
  SheetInfo,
  ShortcutTarget,
  SurveyView,
  TableBlock,
  TableCell,
  TableHits,
  TableInfo,
  TableOptions,
  TidyDetail,
  TidyLook,
  TidyPlan,
  TableRow,
  TableSum,
  TextPart,
  TransferMode,
  TrashEntry,
  ViewChange,
  VisitedFolder,
  WordsPart,
} from '../bindings/core';

export type Dropped = 'left' | 'windowMoved';

type Args = Record<string, unknown>;

/** `again`이면 문제가 풀렸으니 다시 하고, `declined`면 사용자가 그만둔 것이다. */
export type Recovery = 'again' | 'declined' | 'pass';
let recover: (error: AppError) => Promise<Recovery> = () => Promise.resolve('pass');
/** 로그인처럼 사용자가 답해야 풀리는 문제를 맡을 곳을 정한다. */
export const recoverWith = (handle: typeof recover) => void (recover = handle);

/** 사용자가 시킨 일. 로그인이나 수정 허용이 필요하면 물어본 다음, 하려던 일을 그대로 이어서 한다. */
async function ask<T>(cmd: string, args?: Args, keepError = false): Promise<T> {
  for (;;) {
    try {
      return await invoke<T>(cmd, args);
    } catch (error) {
      const problem = toAppError(error);
      const answer = await recover(problem);
      if (answer === 'again') continue;
      throw answer === 'declined' && !keepError ? { ...problem, code: 'cancelled' } : problem;
    }
  }
}

export const host = {
  // 창
  boot: () => invoke<Boot>('boot'),
  ready: () => invoke<void>('ready'),
  saveTabs: (tabs: unknown) => invoke<void>('save_tabs', { tabs }),
  openWindow: (tabs: unknown) => invoke<void>('open_window', { tabs }),
  /** 바탕화면이나 다른 프로그램에서 연 폴더. 한 번 가져가면 비워진다. */
  askedFolders: () => invoke<string[]>('asked_folders'),
  closeWindow: (all = false) => invoke<void>('close_window', { all }),
  leave: (finish: boolean) => invoke<void>('leave', { finish }),
  dragTab: (title: string, outside: boolean) => invoke<void>('drag_tab', { title, outside }),
  dragTabEnd: () => invoke<void>('drag_tab_end'),
  dropTab: (tab: unknown, only: boolean, still: boolean) => invoke<Dropped>('drop_tab', { tab, only, still }),

  // 업데이트
  checkUpdate: () => invoke<void>('check_update'),
  /** 잘되면 앱이 꺼졌다 켜지므로 답이 오지 않는다. */
  installUpdate: () => invoke<void>('install_update'),
  cancelUpdate: () => invoke<void>('cancel_update'),

  // 보기
  /** `quiet`이면 사용자가 시킨 것이 아니다. 새로 접속하지도, 로그인을 묻지도 않는다. */
  listDir: (id: number, path: string, visit: boolean, quiet: boolean) =>
    quiet ? invoke<Entry[]>('list_dir', { id, path, visit, quiet }) : ask<Entry[]>('list_dir', { id, path, visit, quiet }, true),
  cancel: (id: number) => invoke<void>('cancel', { id }),
  /** `dirs` 가운데 `trees`는 안의 폴더를 펼쳐 보고 있는 것이고, `whole`은 하위 폴더의 파일까지 한꺼번에 보고 있는 것이다. */
  watch: (dirs: string[], trees: string[], whole: string[]) => invoke<void>('watch', { dirs, trees, whole }),
  entry: (path: string) => invoke<Entry>('entry', { path }),
  resolve: (text: string, base: string | null) => ask<Resolved>('resolve', { text, base }),
  complete: (text: string) => invoke<string[]>('complete', { text }),
  folderSize: (id: number, path: string) => ask<void>('folder_size', { id, path }),
  /** `root` 안의 크기를 모두 세기 시작한다. 센 것은 `surveyLook`으로 가져온다. */
  survey: (id: number, root: string) => ask<void>('survey', { id, root }),
  /** `dir`에서 지금까지 센 것. 세는 중이면 `patience`밀리초까지 기다렸다가 온다. 핵심이 이미 버렸으면 null이다. */
  surveyLook: (id: number, dir: string, largest: boolean, patience: number) =>
    invoke<SurveyView | null>('survey_look', { id, dir, largest, patience }),
  /** 이미 센 폴더를 다시 읽게 한다. 달라진 것은 `surveyLook`으로 가져온다. */
  surveyReread: (id: number, dir: string) => invoke<void>('survey_reread', { id, dir }),
  surveyPause: (id: number, paused: boolean) => invoke<void>('survey_pause', { id, paused }),
  surveyForget: (id: number) => invoke<void>('survey_forget', { id }),

  // 폴더 정리. `root` 안의 자리는 모두 `root`에서부터 `/`로 이어 적은 것이다.
  tidyLook: (id: number, root: string) => ask<TidyLook>('tidy_look', { id, root }),
  /** 이름을 짓는 데 쓸, 파일 안에 적힌 것. 차례는 `paths`와 같다. */
  tidyDetails: (id: number, root: string, paths: string[]) => invoke<TidyDetail[]>('tidy_details', { id, root, paths }),
  /** 크기가 같은 파일 가운데 내용까지 똑같은 것끼리 */
  tidySame: (id: number, root: string, paths: string[]) => invoke<string[][]>('tidy_same', { id, root, paths }),
  tidy: (root: string, plan: TidyPlan) => ask<void>('tidy', { root, plan }),

  // 디스크 정리. 지울 때는 찾아 준 것의 번호만 보낸다.
  cleanStart: (id: number, disk: string) => invoke<void>('clean_start', { id, disk }),
  /** `since` 뒤로 달라진 것. 찾는 중이면 잠깐 기다렸다가 온다. 핵심이 이미 버렸으면 null이다. */
  cleanLook: (id: number, since: number) => invoke<CleanView | null>('clean_look', { id, since }),
  /** 찾은 것이 아직 그대로인지 다시 보게 한다. 달라진 것은 `cleanLook`으로 가져온다. */
  cleanRecheck: (id: number) => invoke<void>('clean_recheck', { id }),
  cleanForget: (id: number) => invoke<void>('clean_forget', { id }),
  clean: (id: number, picks: number[]) => invoke<void>('clean', { id, picks }),
  openStorageSettings: () => invoke<void>('open_storage_settings'),
  openDriveOptimizer: () => invoke<void>('open_drive_optimizer'),

  /** 하위 폴더까지 찾기 시작하고 먼저 찾은 것을 받는다. 다 찾은 것이 아니면 `searchMore`로 이어서 받는다. `text`가 비어 있으면 파일을 모두 모은다. */
  search: (id: number, root: string, text: string, includeHidden: boolean) =>
    ask<SearchProgress>('search_in', { id, root, text, includeHidden }),
  searchMore: (id: number) => ask<SearchProgress>('search_more', { id }),

  // 미리보기. 첫 번째 것만 새로 접속하거나 로그인을 묻는다. `id`와 `task`는 그만둘 때 `cancel`에 넘기는 번호다.
  previewFile: (path: string) => ask<Entry>('preview_file', { path }),
  previewText: (id: number, path: string, encoding: Encoding | null, from: number) =>
    invoke<TextPart>('preview_text', { id, path, encoding, from }),
  previewBytes: (path: string, from: number, to: number) => invoke<ArrayBuffer>('preview_bytes', { path, from, to }),
  pictureInfo: (path: string) => invoke<PictureInfo>('picture_info', { path }),
  /** 가장 긴 변이 `side`인 축소판(PNG). 만들 수 없는 파일이면 비어 있다. */
  thumbnail: (path: string, side: number) => invoke<ArrayBuffer>('thumbnail', { path, side }),
  listArchive: (path: string) => invoke<Archive>('list_archive', { path }),
  /** 모양을 그릴 수 없는 워드와 PPT 문서에서 글만 */
  readWords: (path: string) => invoke<WordsPart[]>('read_words', { path }),
  /** 엑셀 파일의 시트. `id`는 그만둘 때 `cancel`에 넘기는 번호다. */
  listSheets: (id: number, path: string) => invoke<SheetInfo[]>('list_sheets', { id, path }),
  /** 다 본 표는 `closeTable`로 덮는다. 나머지는 모두 여기서 준 번호로 부른다. */
  openTable: (id: number, path: string, options: TableOptions) => invoke<TableInfo>('open_table', { id, path, options }),
  tableRows: (id: number, from: number, count: number) => invoke<TableRow[]>('table_rows', { id, from, count }),
  sortTable: (id: number, task: number, column: number | null, descending: boolean) =>
    invoke<void>('sort_table', { id, task, column, descending }),
  findInTable: (id: number, task: number, query: string, from: number) => invoke<TableHits>('find_in_table', { id, task, query, from }),
  tableHit: (id: number, at: number) => invoke<TableCell | null>('table_hit', { id, at }),
  sumTable: (id: number, task: number, block: TableBlock) => invoke<TableSum>('sum_table', { id, task, block }),
  copyTable: (id: number, block: TableBlock, titles: boolean) => invoke<string>('copy_table', { id, block, titles }),
  closeTable: (id: number) => invoke<void>('close_table', { id }),

  // 최근 파일과 자주 가는 폴더
  recentFiles: () => invoke<RecentItem[]>('recent_files'),
  frequentFolders: () => invoke<FrequentFolder[]>('frequent_folders'),
  visitedFolders: (shown: string[]) => invoke<VisitedFolder[]>('visited_folders', { shown }),
  hideRecent: (path: string | null) => invoke<void>('hide_recent', { path }),
  excludedFolders: () => invoke<string[]>('excluded_folders'),
  excludeFolder: (path: string, excluded: boolean) => invoke<void>('exclude_folder', { path, excluded }),

  // 즐겨찾기
  addFavorite: (path: string, label: string | null = null, at: number | null = null) =>
    ask<boolean>('add_favorite', { path, label, at }),
  removeFavorite: (id: number) => invoke<void>('remove_favorite', { id }),
  renameFavorite: (id: number, label: string) => invoke<void>('rename_favorite', { id, label }),
  moveFavorite: (id: number, to: number) => invoke<void>('move_favorite', { id, to }),
  relocateFavorite: (from: string, to: string) => ask<void>('relocate_favorite', { from, to }),

  // 연결한 주소. `task`는 기다리다가 그만둘 때 `cancel`에 넘기는 번호다.
  readAddress: (text: string) => invoke<Address | null>('read_address', { text }),
  addConnection: (task: number, draft: ConnectionDraft) => invoke<Connection>('add_connection', { task, draft }),
  editConnection: (task: number, id: number, draft: ConnectionDraft) => invoke<Connection>('edit_connection', { task, id, draft }),
  logIn: (task: number, path: string, draft: LoginDraft) => invoke<void>('log_in', { task, path, draft }),
  reconnect: (id: number) => invoke<void>('reconnect', { id }),
  disconnect: (id: number) => invoke<void>('disconnect', { id }),
  removeConnection: (id: number) => invoke<void>('remove_connection', { id }),
  renameConnection: (id: number, label: string) => invoke<void>('rename_connection', { id, label }),
  moveConnection: (id: number, to: number) => invoke<void>('move_connection', { id, to }),
  setReadOnly: (id: number, readOnly: boolean) => invoke<void>('set_read_only', { id, readOnly }),

  // 파일 작업
  transfer: (mode: TransferMode, paths: string[], dir: string) => ask<void>('transfer', { mode, paths, dir }),
  link: (paths: string[], dir: string) => ask<string[]>('link', { paths, dir }),
  moveTargets: () => invoke<string[]>('move_targets'),
  trash: (paths: string[]) => ask<void>('trash', { paths }),
  delete: (paths: string[]) => ask<void>('delete', { paths }),
  rename: (path: string, name: string, admin: boolean) => ask<string>('rename', { path, name, admin }),
  renameMany: (paths: string[], base: string) => ask<string[]>('rename_many', { paths, base }),
  newFolder: (dir: string, admin: boolean) => ask<string>('new_folder', { dir, admin }),
  /** `paths`를 모두 넣은 새 폴더를 `dir`에 만든다. */
  newFolderWith: (paths: string[], dir: string) => ask<string>('new_folder_with', { paths, dir }),
  newFile: (dir: string, ext: string) => ask<string>('new_file', { dir, ext }),
  newShortcut: (dir: string) => ask<void>('new_shortcut', { dir }),
  newTemplates: () => invoke<NewTemplate[]>('new_templates'),
  undo: () => ask<void>('undo'),
  redo: () => ask<void>('redo'),
  pauseJob: (id: number, paused: boolean) => invoke<void>('pause_job', { id, paused }),
  cancelJob: (id: number) => invoke<void>('cancel_job', { id }),
  decide: (id: number, decisions: Decision[]) => invoke<void>('decide', { id, decisions }),
  retryJob: (id: number) => ask<void>('retry_job', { id }),
  elevateJob: (id: number) => ask<void>('elevate_job', { id }),
  dismissJob: (id: number) => invoke<void>('dismiss_job', { id }),

  // 모아 두기
  /** 새로 담은 수. 이미 담았거나 담아 둔 폴더의 안에 있는 것이면 세지 않는다. */
  shelve: (paths: string[]) => ask<number>('shelve', { paths }),
  unshelve: (paths: string[]) => invoke<void>('unshelve', { paths }),
  /** 앱 밖에서 지워진 것을 뺀다. */
  checkShelf: () => invoke<void>('check_shelf'),
  sendShelf: (mode: TransferMode, dir: string) => ask<void>('send_shelf', { mode, dir }),

  // 프로젝트. 무엇을 실행할지는 핵심이 정하고, 여기서는 폴더와 만들 것만 고른다.
  projectAt: (path: string) => invoke<Project | null>('project_at', { path }),
  planBuild: (path: string, goal: BuildGoal) => invoke<BuildPlan>('plan_build', { path, goal }),
  /** 이 프로젝트에서 처음 실행하는 명령이면 `agreed`에 사용자가 보고 허락한 명령을 넣는다. */
  build: (path: string, goal: BuildGoal, agreed: string | null) => invoke<number>('build', { path, goal, agreed }),
  /** 빌드 도구가 적은 것을 `from`번째 줄부터. 치운 작업이면 null */
  buildLog: (id: number, from: number) => invoke<BuildLog | null>('build_log', { id, from }),
  allowedBuilds: () => invoke<string[]>('allowed_builds'),
  forgetBuilds: () => invoke<void>('forget_builds'),
  /** `id`는 그만둘 때 `cancel`에 넘기는 번호다. */
  planBundle: (id: number, path: string) => ask<BundlePlan>('plan_bundle', { id, path }),
  bundle: (path: string, dest: string, extras: BundleExtras) => ask<void>('bundle', { path, dest, extras }),

  // 압축
  /** 잠긴 zip에 맞는 비밀번호가 없으면 아무것도 풀지 않고 `locked` 오류로 그 zip을 알린다. */
  unpack: (paths: string[], dest: string | null, passwords: string[]) => ask<void>('unpack', { paths, dest, passwords }),
  /** `dest`가 없으면 고른 것의 옆이다. 거기에 쓸 수 없으면 다른 폴더를 권한다. */
  planPack: (paths: string[], dest: string | null) => ask<PackPlan>('plan_pack', { paths, dest }),
  pack: (paths: string[], dest: string, name: string, password: string | null) => ask<void>('pack', { paths, dest, name, password }),

  // 휴지통
  trashEntries: () => invoke<TrashEntry[]>('trash_entries'),
  restore: (ids: string[]) => invoke<void>('restore', { ids }),
  purge: (ids: string[] | null) => invoke<void>('purge', { ids }),

  // 클립보드와 끌어 놓기
  copy: (paths: string[], cut: boolean) => ask<void>('copy', { paths, cut }),
  /** 글자나 그림을 복사해 두었으면 파일로 만들어 그 경로를 준다. `picture`이면 글자와 함께 있는 그림을 붙여넣는다. */
  paste: (dir: string, picture: boolean) => ask<string | null>('paste', { dir, picture }),
  dragOut: (paths: string[]) => ask<void>('drag_out', { paths }),
  modifiers: () => invoke<Modifiers>('modifiers'),

  // Windows 기능
  open: (path: string) => ask<void>('open', { path }),
  openWith: (path: string, program: string | null) => ask<void>('open_with', { path, program }),
  programs: (path: string) => invoke<Programs>('programs', { path }),
  /** 이 종류의 파일을 늘 어떤 프로그램으로 열지 Windows가 묻는다. */
  changeProgram: (path: string) => ask<void>('change_program', { path }),
  runAsAdmin: (path: string) => ask<void>('run_as_admin', { path }),
  openTerminal: (dir: string) => ask<void>('open_terminal', { dir }),
  openWebsite: (url: string) => invoke<void>('open_website', { url }),
  openInExplorer: (path: string) => ask<void>('open_in_explorer', { path }),
  showProperties: (paths: string[]) => ask<void>('show_properties', { paths }),
  windowsMenu: (paths: string[], background: boolean, x: number, y: number) =>
    ask<void>('windows_menu', { paths, background, x: x * devicePixelRatio, y: y * devicePixelRatio }),
  shortcutTarget: (path: string) => ask<ShortcutTarget | null>('shortcut_target', { path }),

  /** Win+E와 바탕화면의 폴더를 이 앱으로 여는지 */
  defaultExplorer: () => invoke<boolean>('default_explorer'),
  setDefaultExplorer: (on: boolean) => invoke<void>('set_default_explorer', { on }),

  // 설정
  setSettings: (settings: Settings) => invoke<void>('set_settings', { settings }),
  setView: (path: string, view: ViewChange) => invoke<void>('set_view', { path, view }),
  /** 폴더마다 바꾼 것을 지우고 모두 이 보기로 한다. */
  setEveryView: (view: FolderView) => invoke<void>('set_every_view', { view }),
};

export const appWindow = getCurrentWebviewWindow();

/** 이 창에 오는 알림. 다른 창에만 보낸 것은 오지 않는다. */
export const onCore = (handle: (event: CoreEvent) => void) =>
  appWindow.listen<CoreEvent>('core', (event) => handle(event.payload));

/** 실행 파일과 바로 가기의 아이콘 주소. 파일이 바뀌면 새로 읽도록 시각을 붙인다. */
export const iconUrl = (path: string, modified: number) => `${convertFileSrc(path, 'icon')}?v=${modified}`;

/** 그림과 영상의 주소. 파일이 바뀌면 새로 읽도록 시각을 붙인다. */
export const previewUrl = (path: string, modified = 0) => `${convertFileSrc(path, 'preview')}?v=${modified}`;

/** 핵심이 한 번에 주는 양 */
const PIECE = 16 * 1024 * 1024;

/** 파일을 통째로 읽는다. 엔진이 문서 전체를 달라고 할 때 쓴다. */
export async function wholeFile(path: string, size: number, signal: AbortSignal): Promise<ArrayBuffer> {
  if (size <= PIECE) return host.previewBytes(path, 0, size);
  const whole = new Uint8Array(size);
  for (let from = 0; from < size; from += PIECE) {
    signal.throwIfAborted();
    whole.set(new Uint8Array(await host.previewBytes(path, from, Math.min(from + PIECE, size))), from);
  }
  return whole.buffer;
}

let lastId = 0;
/** 읽거나 찾는 일에 붙이는 번호. 그만둘 때 쓴다. */
export const nextId = () => ++lastId;

/** 핵심이 준 오류인지. 화면에서 난 오류에도 `code`가 붙은 것이 있는데, 그것은 모두 `Error`이다. */
export const isAppError = (error: unknown): error is AppError =>
  typeof error === 'object' && error !== null && !(error instanceof Error) && 'code' in error && 'message' in error;

export const toAppError = (error: unknown): AppError =>
  isAppError(error) ? error : { code: 'other', message: String(error), path: null, program: null };
