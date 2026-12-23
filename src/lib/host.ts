/** 핵심(Rust)에 시킬 수 있는 일 전부. 이름은 src-tauri/src/commands.rs와 같다. */

import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import type {
  AppError,
  Boot,
  CoreEvent,
  Decision,
  Entry,
  FolderView,
  FrequentFolder,
  Modifiers,
  NewTemplate,
  Programs,
  RecentItem,
  Resolved,
  Settings,
  ShortcutTarget,
  TransferMode,
  TrashEntry,
} from '../bindings/core';

export type Dropped = 'left' | 'windowMoved';

export const host = {
  // 창
  boot: () => invoke<Boot>('boot'),
  ready: () => invoke<void>('ready'),
  saveTabs: (tabs: unknown) => invoke<void>('save_tabs', { tabs }),
  openWindow: (tabs: unknown) => invoke<void>('open_window', { tabs }),
  closeWindow: (all = false) => invoke<void>('close_window', { all }),
  leave: (finish: boolean) => invoke<void>('leave', { finish }),
  dragTab: (title: string, outside: boolean) => invoke<void>('drag_tab', { title, outside }),
  dragTabEnd: () => invoke<void>('drag_tab_end'),
  dropTab: (tab: unknown, only: boolean, still: boolean) => invoke<Dropped>('drop_tab', { tab, only, still }),

  // 보기
  listDir: (id: number, path: string, visit: boolean) => invoke<Entry[]>('list_dir', { id, path, visit }),
  cancel: (id: number) => invoke<void>('cancel', { id }),
  watch: (dirs: string[]) => invoke<void>('watch', { dirs }),
  entry: (path: string) => invoke<Entry>('entry', { path }),
  resolve: (text: string, base: string | null) => invoke<Resolved>('resolve', { text, base }),
  complete: (text: string) => invoke<string[]>('complete', { text }),
  folderSize: (id: number, path: string) => invoke<void>('folder_size', { id, path }),
  search: (id: number, root: string, text: string, includeHidden: boolean) =>
    invoke<void>('search_in', { id, root, text, includeHidden }),

  // 최근 파일과 자주 가는 폴더
  recentFiles: () => invoke<RecentItem[]>('recent_files'),
  frequentFolders: () => invoke<FrequentFolder[]>('frequent_folders'),
  hideRecent: (path: string | null) => invoke<void>('hide_recent', { path }),
  excludedFolders: () => invoke<string[]>('excluded_folders'),
  excludeFolder: (path: string, excluded: boolean) => invoke<void>('exclude_folder', { path, excluded }),

  // 즐겨찾기
  addFavorite: (path: string, label: string | null = null, at: number | null = null) =>
    invoke<boolean>('add_favorite', { path, label, at }),
  removeFavorite: (id: number) => invoke<void>('remove_favorite', { id }),
  renameFavorite: (id: number, label: string) => invoke<void>('rename_favorite', { id, label }),
  moveFavorite: (id: number, to: number) => invoke<void>('move_favorite', { id, to }),
  relocateFavorite: (from: string, to: string) => invoke<void>('relocate_favorite', { from, to }),

  // 파일 작업
  transfer: (mode: TransferMode, paths: string[], dir: string) => invoke<void>('transfer', { mode, paths, dir }),
  link: (paths: string[], dir: string) => invoke<string[]>('link', { paths, dir }),
  moveTargets: () => invoke<string[]>('move_targets'),
  trash: (paths: string[]) => invoke<void>('trash', { paths }),
  delete: (paths: string[]) => invoke<void>('delete', { paths }),
  rename: (path: string, name: string, admin: boolean) => invoke<string>('rename', { path, name, admin }),
  renameMany: (paths: string[], base: string) => invoke<string[]>('rename_many', { paths, base }),
  newFolder: (dir: string, admin: boolean) => invoke<string>('new_folder', { dir, admin }),
  newFile: (dir: string, ext: string) => invoke<string>('new_file', { dir, ext }),
  newShortcut: (dir: string) => invoke<void>('new_shortcut', { dir }),
  newTemplates: () => invoke<NewTemplate[]>('new_templates'),
  undo: () => invoke<void>('undo'),
  redo: () => invoke<void>('redo'),
  pauseJob: (id: number, paused: boolean) => invoke<void>('pause_job', { id, paused }),
  cancelJob: (id: number) => invoke<void>('cancel_job', { id }),
  decide: (id: number, decisions: Decision[]) => invoke<void>('decide', { id, decisions }),
  retryJob: (id: number) => invoke<void>('retry_job', { id }),
  elevateJob: (id: number) => invoke<void>('elevate_job', { id }),
  dismissJob: (id: number) => invoke<void>('dismiss_job', { id }),

  // 휴지통
  trashEntries: () => invoke<TrashEntry[]>('trash_entries'),
  restore: (ids: string[]) => invoke<void>('restore', { ids }),
  purge: (ids: string[] | null) => invoke<void>('purge', { ids }),

  // 클립보드와 끌어 놓기
  copy: (paths: string[], cut: boolean) => invoke<void>('copy', { paths, cut }),
  paste: (dir: string) => invoke<void>('paste', { dir }),
  dragOut: (paths: string[]) => invoke<void>('drag_out', { paths }),
  modifiers: () => invoke<Modifiers>('modifiers'),

  // Windows 기능
  open: (path: string) => invoke<void>('open', { path }),
  openWith: (path: string, program: string | null) => invoke<void>('open_with', { path, program }),
  programs: (path: string) => invoke<Programs>('programs', { path }),
  runAsAdmin: (path: string) => invoke<void>('run_as_admin', { path }),
  openTerminal: (dir: string) => invoke<void>('open_terminal', { dir }),
  openInExplorer: (path: string) => invoke<void>('open_in_explorer', { path }),
  showProperties: (paths: string[]) => invoke<void>('show_properties', { paths }),
  windowsMenu: (paths: string[], background: boolean, x: number, y: number) =>
    invoke<void>('windows_menu', { paths, background, x: x * devicePixelRatio, y: y * devicePixelRatio }),
  shortcutTarget: (path: string) => invoke<ShortcutTarget | null>('shortcut_target', { path }),

  // 설정
  setSettings: (settings: Settings) => invoke<void>('set_settings', { settings }),
  setView: (path: string | null, view: FolderView) => invoke<void>('set_view', { path, view }),
};

export const appWindow = getCurrentWebviewWindow();

/** 이 창에 오는 알림. 다른 창에만 보낸 것은 오지 않는다. */
export const onCore = (handle: (event: CoreEvent) => void) =>
  appWindow.listen<CoreEvent>('core', (event) => handle(event.payload));

/** 실행 파일과 바로 가기의 아이콘 주소. 파일이 바뀌면 새로 읽도록 시각을 붙인다. */
export const iconUrl = (path: string, modified: number) => `${convertFileSrc(path, 'icon')}?v=${modified}`;

let lastId = 0;
/** 읽거나 찾는 일에 붙이는 번호. 그만둘 때 쓴다. */
export const nextId = () => ++lastId;

export const isAppError = (error: unknown): error is AppError =>
  typeof error === 'object' && error !== null && 'code' in error && 'message' in error;

export const toAppError = (error: unknown): AppError =>
  isAppError(error) ? error : { code: 'other', message: String(error), path: null, program: null };
