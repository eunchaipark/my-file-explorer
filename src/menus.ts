/**
 * 우클릭 메뉴. 누른 곳에 맞는 항목을 고른다.
 *
 * 한눈에 보이게 첫 단계는 열 줄 안팎으로 한다. 가장 자주 쓰는 일은 맨 위 한 줄에 나란히 놓고(`handy`),
 * 가끔 쓰는 일은 비슷한 것끼리 서랍(`drawer`)에 모은다. 그래도 단축키와 이름으로 가기(Ctrl+K)로는 곧바로 부를 수 있다.
 */

import {
  AppWindow, Archive, ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, ArrowUpDown, BrushCleaning, Calculator, ChartBarDecreasing, Check, ChevronDown,
  ChevronsDownUp, ChevronsUpDown, ChevronUp, ClipboardPaste, Columns2, Compass, Copy, CopyPlus, Download, ExternalLink,
  FileSymlink, FilePlus, FolderArchive, FolderInput, FolderOpen, FolderOutput, FolderPlus, Group, History, Image, Inbox, LayoutGrid, Link, ListChecks, Network,
  PanelRightClose, Pencil, Pin, PinOff, Plus, RefreshCw, RotateCcw, Rows3, Scissors, Settings2, ShieldCheck, SlidersHorizontal,
  Package, PackageOpen, ScrollText, Smartphone, SquareArrowOutUpRight, SquareTerminal, Star, StarOff, Store, Trash2, Undo2, Unplug, WandSparkles, X, Ellipsis, Eye, EyeOff, ZoomIn, ZoomOut,
} from 'lucide-react';
import * as act from './actions';
import type {
  Connection, Disk, Entry, Favorite, FolderView, FrequentFolder, NewTemplate, Programs, Project, RecentItem, SidebarSectionId, TransferMode,
  TrashEntry, ViewMode,
} from './bindings/core';
import { build, planBundle } from './build';
import { host } from './lib/host';
import { toward } from './lib/format';
import { isProgram, isShortcut, isZip, kindOf } from './lib/kinds';
import { drawer, handy, menu, type Maybe, type MenuEntry, type MenuItem } from './lib/menu';
import { isLinux, parentOf, samePath, serverOf, volumeOf } from './lib/paths';
import { hasPreview } from './lib/preview';
import { GOALS, KINDS } from './lib/projects';
import { directionOf, SORT_KEYS, startsDescending } from './lib/views';
import { canClean, searchAgain } from './state/clean';
import { changeSettings, changeView, connectionOf, core, isFavorite, isRemote, placeName } from './state/core';
import { readDir } from './state/dirs';
import { askProgramsAgain, isOwnZip, programsOf, refreshHome, refreshTrash } from './state/places';
import { canStep, closePreview, previewFile, stepPreview, useViewer } from './state/preview';
import { buildingIn, findProject, knownProject } from './state/projects';
import { shownList } from './state/shown';
import { canSurvey, wakeSurveys } from './state/survey';
import * as tabs from './state/tabs';
import type { Pane, Place, Tab } from './state/tabs';
import { canTidy, lookAgain } from './state/tidy';
import { confirm, openDialog, openMenu, report, useUi, type At } from './state/ui';
import { askPack, chooseWhereToUnpack, unpack } from './zip';

const ELLIPSIS: MenuItem = { label: 'Windows 메뉴', icon: Ellipsis, keys: 'Shift+우클릭' };

/**
 * 다른 프로그램이 넣은 항목은 무엇이든 바꿀 수 있어, 보기 전용으로 연결한 곳에서는 내지 않는다.
 * 이름으로 부른 것이면 Windows의 메뉴를 띄울 자리(`at`)가 없다.
 */
const windowsMenu = (pane: Pane, at: At | null): MenuItem | false =>
  at !== null && core().onWindows && !act.isLocked(tabs.pathOf(pane) ?? '') && { ...ELLIPSIS, run: () => act.windowsMenu(pane, at.x, at.y) };

export const properties = (paths: string[]): MenuItem | false =>
  core().onWindows && { label: '속성', icon: SlidersHorizontal, keys: 'Alt+Enter', run: () => act.showProperties(paths) };

const terminal = (dir: string): MenuItem | false =>
  core().onWindows && !connectionOf(core(), dir) && { label: '터미널에서 열기', icon: SquareTerminal, run: () => act.openTerminal(dir) };

const openOtherwise = (...entries: Maybe<MenuEntry>[]) => drawer('다른 방법으로 열기', SquareArrowOutUpRight, ...entries);

/** 폴더나 디스크를 여는 길. 새 탭은 자주 쓰므로 바로 보이고, 나머지는 한데 모은다. */
const openElsewhere = (place: Place, ...more: Maybe<MenuEntry>[]): Maybe<MenuItem>[] => [
  { label: '새 탭에서 열기', icon: Plus, run: () => void tabs.openTab(place, { activate: false }) },
  openOtherwise(
    { label: '새 창에서 열기', icon: AppWindow, run: () => void act.openWindow(place) },
    { label: '나란히 열기', icon: Columns2, run: () => tabs.splitWith(place) },
    ...more,
  ),
];

const favoriteItem = (path: string): MenuItem =>
  isFavorite(core(), path)
    ? { label: '즐겨찾기 해제', icon: StarOff, run: () => act.toggleFavorite(path) }
    : { label: '즐겨찾기 등록', icon: Star, run: () => act.toggleFavorite(path) };

/** 안에 든 것을 모두 세어, 자리를 많이 차지하는 것부터 보여 준다. */
const surveyItem = (path: string): MenuItem | false =>
  canSurvey(path) && { label: '용량 살펴보기', icon: ChartBarDecreasing, run: () => tabs.openSurvey(tabs.activePane().id, path) };

/** 파일 이름과 폴더를 어떻게 정리할지 그려 보이고, 고친 다음 한 번에 바꾼다. */
const tidyItem = (path: string): MenuItem | false =>
  canTidy(path) && {
    label: '폴더 정리', icon: WandSparkles, also: ['이름 정리', '파일 정리', '정리 추천', '이름 추천', '이름 맞추기'],
    run: () => tabs.openTidy(tabs.activePane().id, path),
  };

const tidying = (...items: (MenuItem | false)[]) => drawer('정리와 용량', WandSparkles, ...items);

/** 지워도 되는 것을 찾아 보여 주고, 고른 것만 비운다. 디스크를 통째로 본다. */
const cleanItem = (path: string): MenuItem | false =>
  canClean(path) && {
    label: '디스크 정리', icon: BrushCleaning, also: ['용량 늘리기', '공간 확보', '임시 파일 지우기', '캐시 지우기', '불필요한 파일', '디스크 최적화', '저장 공간'],
    run: () => tabs.openClean(tabs.activePane().id, path),
  };

/** 보기 전용으로 연결한 곳의 것인지. 그러면 바꾸는 일은 메뉴에 내지 않는다. */
const locked = (paths: string[]) => paths.some((path) => act.isLocked(path));

const cutAndCopy = (paths: string[]): (MenuItem | false)[] => [
  !locked(paths) && { label: '잘라내기', icon: Scissors, keys: 'Ctrl+X', run: () => act.copyFiles(paths, true) },
  { label: '복사', icon: Copy, keys: 'Ctrl+C', run: () => act.copyFiles(paths, false) },
];

const download = (paths: string[]): MenuItem | false =>
  paths.every((path) => connectionOf(core(), path)) && { label: '내려받기', icon: Download, run: () => act.download(paths) };

export const copyPath = (paths: string[]): MenuItem => ({
  label: paths.every(act.isAddress) ? '주소 복사' : '경로 복사', icon: Link, run: () => void act.copyPath(paths),
});

/** 네트워크에서 찾은 컴퓨터나 공유 폴더를 사이드바에 등록한다. */
const register = (path: string): MenuItem | false => {
  const server = serverOf(path);
  return server !== '' && !isLinux(server ?? '') && !core().connections.some((item) => samePath(item.path, path)) && act.isAddress(path)
    && { label: '주소 연결', icon: Network, run: () => void act.connectTo(path) };
};

/** 네트워크에서 되지 않는 일은 원래 탐색기에서 한다. */
const inExplorer = (path: string): MenuItem | false =>
  core().onWindows && { label: '기본 탐색기로 열기', icon: ExternalLink, run: () => void host.openInExplorer(path).catch(report) };

/** 프로젝트에서 할 수 있는 일. 만들고 있는 동안에는 새로 시키는 대신 그것을 보거나 그만둔다. */
function projectChoices(project: Project): MenuEntry[] {
  const { path, name, kind, goals: [first, ...others], unbuildable } = project;
  const running = buildingIn(path);
  return menu(
    { title: KINDS[kind] },
    ...(running ? [
      { label: '빌드 진행 보기', icon: ScrollText, run: () => openDialog({ kind: 'record', job: running.id }) },
      { label: '빌드 그만두기', icon: X, run: () => void host.cancelJob(running.id).catch(report) },
    ] : [
      first && { label: 'APK 만들기', icon: Smartphone, keys: GOALS[first].tag, run: () => void build(path, first) },
      ...others.map((goal): MenuItem => ({
        label: `${GOALS[goal].name} 만들기`, icon: goal === 'storeBundle' ? Store : Smartphone,
        keys: goal === 'storeBundle' ? GOALS[goal].tag : undefined, run: () => void build(path, goal),
      })),
      // 왜 안 되는지와 어떻게 하면 되는지는 눌렀을 때 알려 준다.
      unbuildable && { label: 'APK 만들기', icon: Smartphone, run: () => void build(path, null) },
    ]),
    '-',
    { label: '보내기용으로 묶기', icon: Archive, keys: 'ZIP', run: () => void planBundle(path, name) },
  );
}

const projectItem = (project: Project | null): MenuItem | false =>
  project !== null && { label: '프로젝트', icon: Package, items: projectChoices(project) };

/** 위쪽 막대의 ‘프로젝트’ */
export const openProjectMenu = (project: Project, at: At) => openMenu(at, projectChoices(project));

const unpackItem = (paths: string[]): MenuItem | false => paths.every(isZip) && {
  label: '압축 풀기', icon: PackageOpen, also: ['압축 해제', 'unzip'], run: () => void unpack(paths),
};

const packItem = (paths: string[]): MenuItem => ({
  label: '압축하기', icon: FolderArchive, also: ['압축 파일 만들기', 'zip'], run: () => void askPack(paths),
});

/** 즐겨찾기와 최근에 옮긴 폴더가 먼저 나온다. */
export async function elsewhere(paths: string[]): Promise<MenuItem | false> {
  if (locked(paths)) return false;
  const recent = await host.moveTargets().catch(() => []);
  const favorites = core().favorites.filter((favorite) => favorite.isDir);
  const others = recent.filter((path) => !favorites.some((favorite) => samePath(favorite.path, path))).slice(0, 5);
  const into = (run: (dir: string) => void, choose: () => void, can = (_dir: string) => true) => {
    const item = (path: string, label: string): MenuItem => ({ label, disabled: !can(path), run: () => run(path) });
    return menu(
      ...favorites.slice(0, 9).map((favorite) => item(favorite.path, favorite.name)),
      '-',
      ...others.map((path) => item(path, placeName(core(), path))),
      '-',
      { label: '다른 폴더 고르기', icon: FolderOpen, run: choose },
    );
  };
  const send = (mode: TransferMode) =>
    into((dir) => act.transfer(mode, paths, dir), () => act.chooseFolder(mode, paths), (dir) => act.canDrop(paths, dir, mode));
  return {
    label: '다른 폴더로', icon: FolderOutput,
    items: menu(
      { label: '이동', icon: ArrowRight, folders: true, items: send('move') },
      { label: '복사', icon: Copy, folders: true, items: send('copy') },
      paths.every(isZip) && {
        label: '압축 풀기', icon: PackageOpen, folders: true,
        items: into((dir) => void unpack(paths, dir), () => chooseWhereToUnpack(paths, tabs.folderOf(tabs.activePane()))),
      },
    ),
  };
}

/** 고른 것을 다른 데로 보내거나 모으는 일 */
async function sendItems(paths: string[], ...more: (MenuItem | false)[]): Promise<MenuItem | false> {
  const move = await elsewhere(paths);
  return drawer('다른 폴더로', FolderOutput, ...((move && move.items) || []), '-', shelfItem(paths), ...more);
}

/** 아래 도구막대의 ‘다른 폴더로’ */
export async function openMoveMenu(paths: string[], at: At) {
  const item = await elsewhere(paths);
  if (item) openMenu(at, item.items!);
}

const renameItem = (pane: Pane, paths: string[]): MenuItem | false => !locked(paths) && {
  label: paths.length > 1 ? '이름 한꺼번에 변경' : '이름 변경', short: '이름 변경', icon: Pencil, keys: 'F2', run: () => void act.renameSelected(pane),
};

const shelfItem = (paths: string[]): MenuItem => ({
  label: act.isShelved(paths) ? '모아 둔 것에서 빼기' : '모아 두기', icon: Inbox, keys: 'Ctrl+B', run: () => void act.toggleShelf(paths),
});

const wrapItem = (paths: string[]): MenuItem | false => !locked(paths) && {
  label: '고른 것으로 새 폴더', icon: FolderInput, keys: 'Ctrl+G', run: () => void act.newFolderWith(paths),
};

const trashItem = (paths: string[]): MenuItem | false => !locked(paths) && {
  label: paths.some(isRemote) ? '삭제' : '휴지통으로 이동', short: '삭제', icon: Trash2, keys: 'Delete', run: () => act.trashFiles(paths),
};

/** 고른 것에 가장 자주 하는 일 */
const basics = (pane: Pane, paths: string[]) => handy(...cutAndCopy(paths), renameItem(pane, paths), trashItem(paths));

// ── 목록 ──────────────────────────────────────────────────────

/** 이 파일을 열 수 있는 프로그램. 기본으로 여는 것이 맨 위다. */
export function programChoices(path: string, found: Programs): MenuEntry[] {
  const pick = (program: string | null) => () => void host.openWith(path, program).catch(report);
  return menu(
    found.default && { label: `${toward(found.default.name)} 열기`, icon: ExternalLink, keys: '기본', run: pick(found.default.id) },
    ...found.others.map((program): MenuItem => ({ label: `${toward(program.name)} 열기`, icon: ExternalLink, run: pick(program.id) })),
    '-',
    { label: '다른 프로그램 고르기', icon: AppWindow, run: pick(null) },
    {
      label: '기본 프로그램 바꾸기', icon: ArrowLeftRight,
      run: () => void host.changeProgram(path).catch(report).finally(() => askProgramsAgain(path)),
    },
  );
}

/** `here`이면 여는 것이 곧 이 앱의 미리보기다. */
async function programItems(path: string): Promise<{ open: string; here: boolean; others: MenuItem }> {
  // 처음 여는 종류라 오래 걸리면 이름 없이 먼저 보여 준다.
  const late = new Promise<Programs>((resolve) => setTimeout(resolve, 150, { default: null, others: [] }));
  const found = await Promise.race([programsOf(path), late]);
  const here = isOwnZip(path, found.default);
  return {
    open: found.default && !here ? `${toward(found.default.name)} 열기` : '열기', here,
    others: { label: '다른 프로그램', icon: AppWindow, items: programChoices(path, here ? found : { ...found, default: null }) },
  };
}

const previewItem = (file: Pick<Entry, 'name' | 'path' | 'isDir'>): MenuItem | false =>
  hasPreview(file) && { label: '미리보기', icon: Eye, keys: 'Space', run: () => previewFile(file.path) };

async function fileMenu(pane: Pane, entry: Entry, at: At | null) {
  const paths = [entry.path];
  const own = isShortcut(entry.name) || isProgram(entry.name);
  const [program, send] = await Promise.all([own ? null : programItems(entry.path), sendItems(paths, wrapItem(paths))]);
  const { top, rest } = basics(pane, paths);
  return menu(
    ...top,
    { label: program?.open ?? '열기', icon: ExternalLink, keys: 'Enter', run: () => void act.openEntry(pane.id, entry) },
    unpackItem(paths),
    !program?.here && previewItem(entry),
    isProgram(entry.name) && core().onWindows && {
      label: '관리자 권한으로 실행', icon: ShieldCheck, run: () => void host.runAsAdmin(entry.path).catch(report),
    },
    isShortcut(entry.name) && {
      label: '대상이 있는 폴더 열기', icon: FolderOpen, run: () => void act.openShortcutFolder(pane.id, entry.path),
    },
    core().onWindows && program?.others,
    tabs.isScattered(pane) && { label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => act.revealIn(pane.id, entry.path) },
    '-',
    download(paths), ...rest, send, !isZip(entry.name) && packItem(paths),
    '-',
    copyPath(paths), properties(paths), windowsMenu(pane, at),
  );
}

async function folderMenu(pane: Pane, entry: Entry, at: At | null) {
  const paths = [entry.path];
  const place = tabs.folder(entry.path);
  // 디스크의 휴지통이다. 옮기거나 이름을 바꿀 수 없다.
  if (place.kind === 'trash') return placeMenu(place);
  // 트리에서는 그 안을 바로 보고 있으므로 거기에 새로 만들 수도 있다.
  const node = shownList(pane.id)?.nodes?.get(entry.path);
  const [project, send] = await Promise.all([findProject(entry.path), sendItems(paths, wrapItem(paths))]);
  const { top, rest } = basics(pane, paths);
  return menu(
    ...top,
    { label: '열기', icon: FolderOpen, keys: 'Enter', run: () => void act.openEntry(pane.id, entry) },
    ...openElsewhere(
      place, terminal(entry.path),
      '-',
      node && {
        label: node.open ? '접기' : '펼치기', icon: node.open ? ChevronUp : ChevronDown, keys: node.open ? '←' : '→',
        run: () => act.toggleFold(pane.id, entry.path),
      },
      node && { label: '안쪽까지 모두 펼치기', icon: ChevronsUpDown, keys: 'Ctrl+→', run: () => void act.unfoldAll(pane.id, paths) },
    ),
    tabs.isScattered(pane) && { label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => act.revealIn(pane.id, entry.path) },
    '-',
    node && (await newItems(entry.path)),
    // 붙여넣을 것이 있을 때만 나온다. 목록에서 단축키는 이 폴더가 아니라 보고 있는 폴더에 넣는다.
    !locked(paths) && act.canPaste() && {
      label: '이 폴더에 붙여넣기', icon: ClipboardPaste, keys: act.pasteTo(pane) === entry.path ? 'Ctrl+V' : undefined,
      run: () => void act.pasteInto(entry.path),
    },
    download(paths), ...rest, send, packItem(paths),
    tidying(
      tidyItem(entry.path), surveyItem(entry.path), { label: '크기 계산', icon: Calculator, run: () => act.measureFolder(entry.path) },
    ),
    projectItem(project), favoriteItem(entry.path),
    '-',
    copyPath(paths), properties(paths), windowsMenu(pane, at),
  );
}

async function manyMenu(pane: Pane, entries: Entry[], at: At | null) {
  const paths = entries.map((entry) => entry.path);
  const { top, rest } = basics(pane, paths);
  return menu(
    ...top,
    { label: '모두 열기', icon: ExternalLink, keys: 'Enter', run: () => void act.openEntries(pane.id, entries) },
    entries.every((entry) => !entry.isDir) && unpackItem(paths),
    '-',
    // 여러 개를 골랐을 때 가장 쓸모 있는 일이라 서랍에 넣지 않는다.
    wrapItem(paths),
    download(paths), ...rest, await sendItems(paths), packItem(paths),
    '-',
    copyPath(paths), properties(paths), windowsMenu(pane, at),
  );
}

export const VIEW_MODES: [ViewMode, string][] = [
  ['extraLarge', '아주 큰 아이콘'], ['large', '큰 아이콘'], ['medium', '보통 아이콘'], ['small', '작은 아이콘'],
  ['list', '목록'], ['details', '자세히'], ['tiles', '타일'], ['content', '내용'], ['tree', '트리'], ['columns', '단'],
];

/** 오른쪽 패널에 보일 것 */
const panelItems = (): MenuItem[] => {
  const { settings } = core();
  const open = act.isPanelOpen();
  return [
    { label: '파일 미리보기', keys: 'Alt+P', checked: open && settings.panelPreview, run: () => act.togglePart('panelPreview') },
    { label: '파일 정보', keys: 'Alt+Shift+P', checked: open && settings.panelInfo, run: () => act.togglePart('panelInfo') },
  ];
};

export const openPanelMenu = (at: At) =>
  openMenu(at, menu(...panelItems(), '-', { label: '패널 접기', icon: PanelRightClose, run: act.togglePanel }));

const shownItems = (): MenuItem => {
  const { settings } = core();
  const toggle = (label: string, key: 'showHidden' | 'showExtensions' | 'showCheckboxes'): MenuItem => ({
    label, checked: settings[key], run: () => changeSettings({ [key]: !settings[key] }),
  });
  return {
    label: '표시',
    items: [
      toggle('숨긴 항목', 'showHidden'), toggle('파일 확장자', 'showExtensions'), toggle('선택 확인란', 'showCheckboxes'), '-', ...panelItems(),
    ],
  };
};

const viewItems = (pane: Pane, path: string, view: FolderView): MenuItem => ({
  label: '보기', icon: LayoutGrid,
  items: menu(
    ...VIEW_MODES.map(([mode, label], i): MenuItem => ({
      label, checked: view.mode === mode, keys: `Ctrl+Shift+${(i + 1) % 10}`, run: () => tabs.changeMode(pane.id, mode),
    })),
    '-',
    { label: '하위 폴더까지 한꺼번에 보기', checked: tabs.isFlat(pane), keys: 'Ctrl+Shift+H', run: () => tabs.showFlat(pane.id, !tabs.isFlat(pane)) },
    { label: '간단히 보기', checked: core().settings.compact, run: () => changeSettings({ compact: !core().settings.compact }) },
    (view.mode === 'details' || view.mode === 'tree') && !tabs.surveyOf(pane) && {
      label: '열 추가',
      items: view.columns.map((column): MenuItem => ({
        label: SORT_KEYS.find(([key]) => key === column.key)![1], checked: column.visible,
        run: () => changeView(path, {
          columns: view.columns.map((other) => (other.key === column.key ? { ...other, visible: !other.visible } : other)),
        }),
      })),
    },
    shownItems(),
    '-',
    // 용량을 살펴보거나 한꺼번에 볼 때의 모양은 그때만 쓰는 것이다.
    { label: '모든 폴더에 이 보기 쓰기', run: () => void host.setEveryView(tabs.paneView(core(), pane)).catch(report) },
  ),
});

const sortItems = (pane: Pane, view: FolderView): MenuItem => ({
  label: '정렬', icon: ArrowUpDown,
  items: menu(
    ...SORT_KEYS.map(([sort, label]): MenuItem => ({
      label, checked: view.sort === sort, run: () => void (view.sort === sort || tabs.sortBy(pane.id, sort)),
    })),
    '-',
    ...[startsDescending(view.sort), !startsDescending(view.sort)].map((descending): MenuItem => ({
      label: directionOf(view.sort, descending), checked: view.descending === descending, run: () => tabs.changeOrder(pane.id, { descending }),
    })),
  ),
});

const groupItems = (pane: Pane, view: FolderView): MenuItem => ({
  label: '묶어 보기', icon: Group,
  items: menu(
    { label: '묶지 않음', checked: view.group === null, run: () => tabs.changeOrder(pane.id, { group: null }) },
    '-',
    ...SORT_KEYS.map(([group, label]): MenuItem => ({ label, checked: view.group === group, run: () => tabs.changeOrder(pane.id, { group }) })),
  ),
});

let templates: Promise<NewTemplate[]> | null = null;
const newTemplates = () => (templates ??= host.newTemplates().catch(() => []));

/** 메뉴에 적을 것 가운데 Windows에 물어봐야 하는 것은 미리 물어 둔다. 처음에는 오래 걸린다. */
export const askAhead = () => void newTemplates();
/** 오른쪽 버튼을 누르고 떼는 사이에, 그 파일의 메뉴에 적을 것을 물어 둔다. */
export const askAbout = (entry: Entry) => entry.isDir || isShortcut(entry.name) || isProgram(entry.name) || void programsOf(entry.path);

const newFolderItem = (dir: string): MenuItem | false =>
  !locked([dir]) && { label: '새 폴더', icon: FolderPlus, keys: 'Ctrl+Shift+N', run: () => void act.newFolder(dir) };

async function newItems(dir: string): Promise<MenuItem | false> {
  if (locked([dir])) return false;
  const kinds = await newTemplates();
  return {
    label: '새로 만들기', icon: FilePlus,
    items: menu(
      { label: '폴더', icon: FolderPlus, keys: 'Ctrl+Shift+N', run: () => void act.newFolder(dir) },
      core().onWindows && { label: '바로 가기', icon: FileSymlink, run: () => act.newShortcut(dir) },
      '-',
      ...kinds.map(({ ext, name }): MenuItem => ({
        label: name, icon: kindOf({ name: `a${ext}`, isDir: false }).icon, run: () => void act.newFile(dir, ext),
      })),
    ),
  };
}

const pasteItem = (dir: string): MenuItem | false =>
  !locked([dir]) && { label: '붙여넣기', icon: ClipboardPaste, keys: 'Ctrl+V', disabled: !act.canPaste(), run: () => void act.pasteInto(dir) };

/** 복사한 것을 그대로 말고 다르게 붙이는 길. 그럴 수 있는 것을 복사했을 때만 있다. */
function pasteAs(dir: string): MenuItem | false {
  if (locked([dir])) return false;
  const { paths, text, picture } = core().clipboard;
  if (paths.length) return { label: '바로 가기로 붙여넣기', icon: FileSymlink, run: () => void act.pasteLinks(dir) };
  // 표를 복사하면 글자와 그림이 함께 온다. 그냥 붙여넣으면 글자가 들어간다.
  return text && picture && { label: '그림으로 붙여넣기', icon: Image, run: () => void act.pasteInto(dir, true) };
}

const undoItem = (): MenuItem => {
  const { undo } = core().history;
  return { label: undo ? `실행 취소: ${undo}` : '실행 취소', short: '실행 취소', icon: Undo2, keys: 'Ctrl+Z', disabled: !undo, run: act.undo };
};

const refreshItem = (place: Place): MenuItem => ({ label: '새로 고침', icon: RefreshCw, keys: 'F5', run: () => refresh(place) });

/** 보고 있는 폴더에 가장 자주 하는 일 */
const hereBasics = (dir: string) => handy(newFolderItem(dir), pasteItem(dir), undoItem(), refreshItem(tabs.folder(dir)));

async function blankMenu(pane: Pane, dir: string, at: At | null) {
  const view = tabs.viewShown(core(), pane);
  const { top, rest } = hereBasics(dir);
  return menu(
    ...top,
    await newItems(dir), pasteAs(dir), ...rest,
    '-',
    viewItems(pane, dir, view), sortItems(pane, view), groupItems(pane, view),
    view.mode === 'tree' && (tabs.unfolded(pane).length > 0
      ? { label: '모두 접기', icon: ChevronsDownUp, run: () => act.toggleAll(pane.id) }
      : { label: '모두 펼치기', icon: ChevronsUpDown, run: () => act.toggleAll(pane.id) }),
    '-',
    tidying(tidyItem(dir), surveyItem(dir), cleanItem(dir)), terminal(dir), projectItem(knownProject(dir)),
    '-',
    properties([dir]), windowsMenu({ ...pane, selected: new Set() }, at),
  );
}

/** 네트워크의 컴퓨터나 공유 폴더. 여는 것 말고 할 수 있는 일이 거의 없다. */
function networkMenu(pane: Pane, path: string, entries: Entry[]) {
  const [first] = entries;
  if (!first) {
    return menu(refreshItem(tabs.folder(path)), '-', register(path), inExplorer(path));
  }
  if (entries.length > 1) {
    return menu(
      { label: '모두 열기', icon: ExternalLink, keys: 'Enter', run: () => void act.openEntries(pane.id, entries) },
      '-',
      copyPath(entries.map((entry) => entry.path)),
    );
  }
  return menu(
    { label: '열기', icon: FolderOpen, keys: 'Enter', run: () => void act.openEntry(pane.id, first) },
    ...openElsewhere(tabs.folder(first.path)),
    '-',
    register(first.path), serverOf(first.path) === null && favoriteItem(first.path), copyPath([first.path]),
    '-',
    inExplorer(first.path),
  );
}

/** 목록에서 고른 것의 메뉴. 고른 것이 없으면 빈 곳의 메뉴다. */
function listMenu(pane: Pane, dir: string, entries: Entry[], at: At | null): Promise<MenuEntry[]> {
  const [first] = entries;
  if (!first) return blankMenu(pane, dir, at);
  if (entries.length > 1) return manyMenu(pane, entries, at);
  return first.isDir ? folderMenu(pane, first, at) : fileMenu(pane, first, at);
}

/** 목록에서 우클릭했거나 메뉴 키를 눌렀을 때 */
export async function openListMenu(paneId: string, at: At) {
  const pane = tabs.useTabs.getState().panes[paneId];
  if (!pane) return;
  const entries = act.selectedEntries(pane);
  const place = tabs.placeOf(pane);
  if (place.kind === 'network') return openMenu(at, networkMenu(pane, place.path, entries));
  const dir = tabs.folderOf(pane);
  if (dir !== null) openMenu(at, await listMenu(pane, dir, entries, at));
}

/** 위쪽 막대의 더보기. 보기와 프로젝트는 바로 옆에 버튼이 있어서 넣지 않는다. */
export async function openMoreMenu(paneId: string, at: At) {
  const jump = { label: '이름으로 가기', icon: Compass, keys: 'Ctrl+K', run: () => useUi.setState({ jumping: true }) };
  openMenu(at, await moreItems(tabs.useTabs.getState().panes[paneId]!, jump));
}

async function moreItems(pane: Pane, jump?: MenuItem): Promise<MenuEntry[]> {
  const place = tabs.placeOf(pane);
  const dir = tabs.folderOf(pane);
  const tab = tabs.activeTab();
  const { top, rest } = dir === null ? handy() : hereBasics(dir);
  return menu(
    ...top,
    dir !== null && (await newItems(dir)), ...rest,
    dir !== null && drawer(
      '고르기', ListChecks,
      { label: '모두 선택', icon: ListChecks, keys: 'Ctrl+A', run: () => selectAll(pane.id) },
      { label: '선택 반전', icon: Rows3, run: () => invertSelection(pane.id) },
    ),
    dir !== null && tidying(tidyItem(dir), surveyItem(dir), cleanItem(dir)),
    dir !== null && openOtherwise(terminal(dir), inExplorer(dir)),
    place.kind === 'home' && {
      label: '최근 기록 지우기', icon: History, run: async () => {
        const yes = await confirm({
          title: '최근 파일 기록을 모두 지웁니다', body: '파일 자체는 지워지지 않습니다.', action: '기록 지우기',
        });
        if (yes) await host.hideRecent(null).catch(report);
      },
    },
    place.kind !== 'folder' && refreshItem(place),
    place.kind === 'network' && inExplorer(place.path),
    '-',
    jump,
    tab.panes.length > 1
      ? { label: '나란히 보기 끝내기', icon: Columns2, run: () => tabs.closePane(tab.panes[1]!) }
      : { label: '나란히 보기', icon: Columns2, run: () => tabs.splitWith(place) },
    drawer(
      '창', AppWindow,
      { label: '새 창', icon: AppWindow, keys: 'Ctrl+N', run: () => void act.openWindow(place) },
      { label: '모든 창 닫기', icon: X, run: () => void tabs.closeWindow(true) },
    ),
    '-',
    { label: '설정', icon: Settings2, run: () => openDialog({ kind: 'settings' }) },
  );
}

/** 이름으로 부를 수 있는 일. `on`은 그 일을 할 것의 이름이고, 고른 것이 없어도 되는 일이면 비어 있다. */
export async function commands(): Promise<{ on: string; entries: MenuEntry[] }[]> {
  const pane = tabs.activePane();
  const dir = tabs.folderOf(pane);
  const picked = dir === null ? [] : act.selectedEntries(pane);
  const { shelf } = core();
  const [chosen, here, more] = await Promise.all([
    dir === null || !picked.length ? [] : listMenu(pane, dir, picked, null),
    dir === null ? [] : blankMenu(pane, dir, null),
    moreItems(pane),
  ]);
  const send = (mode: TransferMode, word: string): (MenuItem | false)[] => [
    dir !== null && { label: `여기로 ${word}`, disabled: act.isLocked(dir), run: () => act.sendShelf(mode, dir) },
    { label: `폴더 골라 ${word}`, run: () => act.chooseForShelf(mode) },
  ];
  return [
    { on: picked.length > 1 ? `${picked.length}개 항목` : (picked[0]?.name.normalize('NFC') ?? ''), entries: chosen },
    { on: '', entries: menu(
      ...here, ...more,
      dir !== null && { label: '이 폴더', icon: FolderOpen, items: menu(favoriteItem(dir), copyPath([dir])) },
      { label: '탭', icon: Plus, items: tabItems(tabs.activeTab()) },
      { label: act.isPanelOpen() ? '오른쪽 패널 접기' : '오른쪽 패널 열기', icon: PanelRightClose, run: act.togglePanel },
      shelf.length > 0 && {
        label: '모아 둔 것', icon: Inbox, items: menu(...send('copy', '복사'), ...send('move', '옮기기'), { label: '모두 비우기', run: () => void act.clearShelf() }),
      },
      // 디스크 안의 폴더를 보고 있어도 부를 수 있게 한다. 메뉴에는 디스크를 볼 때만 둔다.
      cleanItem(volumeOf(dir ?? core().home)),
      { label: '폴더 등록', icon: Star, run: () => openDialog({ kind: 'addFavorite', path: null }) },
      { label: '주소 연결', icon: Network, run: () => void act.connectTo(null) },
      emptyTrash(),
    ) },
  ];
}

/** 크게 미리 보는 중의 더보기와 우클릭 메뉴. 우클릭이면 `target`은 누른 것이다. */
export function openPreviewMenu(at: At, target?: Element) {
  const pane = tabs.activePane();
  const path = pane.cursor;
  if (path === null) return;
  const { viewer } = useViewer.getState();
  const here = tabs.folderOf(pane);
  const copy = viewer?.copy?.();
  const { top, rest } = handy(
    { label: '이전 파일', icon: ArrowLeft, keys: '←', disabled: !canStep(-1), run: () => stepPreview(-1) },
    { label: '다음 파일', icon: ArrowRight, keys: '→', disabled: !canStep(1), run: () => stepPreview(1) },
    viewer?.zoom && { label: '축소', icon: ZoomOut, keys: '−', run: () => viewer.zoom!(-1) },
    viewer?.zoom && { label: '확대', icon: ZoomIn, keys: '+', run: () => viewer.zoom!(1) },
  );
  openMenu(at, menu(
    ...top,
    ...((target && viewer?.menu?.(target)) ?? []),
    '-',
    viewer?.copy && { label: '복사', icon: Copy, keys: 'Ctrl+C', disabled: !copy, run: copy ?? undefined },
    viewer?.selectAll && { label: '모두 선택', icon: ListChecks, keys: 'Ctrl+A', run: viewer.selectAll },
    '-',
    ...rest,
    '-',
    (here === null || !samePath(here, parentOf(path) ?? '')) && {
      label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => act.revealIn(pane.id, path),
    },
    shelfItem([path]), copyPath([path]), properties([path]),
    '-',
    refreshItem(tabs.placeOf(pane)),
    { label: '미리보기 닫기', icon: X, keys: 'Space', run: closePreview },
  ));
}

/** 보고 있는 곳을 다시 읽는다. 트리에서 펼친 폴더와 크게 미리 보던 파일도 다시 연다. */
export function refresh(place: Place) {
  useViewer.setState(({ reloads }) => ({ reloads: reloads + 1 }));
  for (const path of tabs.alongside(tabs.activePane())) void readDir(path);
  tabs.gatherAgain(tabs.activePane().id);
  wakeSurveys(true);
  lookAgain(tabs.tidyOf(tabs.activePane()));
  searchAgain(tabs.cleanOf(tabs.activePane()));
  if ('path' in place) void readDir(place.path, false, false);
  else if (place.kind === 'home') refreshHome(true);
  else refreshTrash(true);
}

export function selectAll(paneId: string) {
  const list = shownList(paneId);
  if (list) tabs.setSelection(paneId, list.entries.map((entry) => entry.path));
}

export function invertSelection(paneId: string) {
  const list = shownList(paneId);
  const selected = tabs.useTabs.getState().panes[paneId]?.selected;
  if (list && selected) tabs.setSelection(paneId, list.entries.map((entry) => entry.path).filter((path) => !selected.has(path)));
}

// ── 사이드바 ──────────────────────────────────────────────────

const openHere = (place: Place): MenuItem => ({
  label: '열기', icon: FolderOpen, run: () => tabs.go(tabs.activePane().id, place),
});

/** 왼쪽 목록에서 한 칸 위나 아래로. 끌어서 옮겨도 된다. */
const shiftItem = (index: number, count: number, move: (to: number) => () => void) => drawer(
  '자리 옮기기', ArrowUpDown,
  { label: '위로 이동', icon: ArrowUp, disabled: index <= 0, run: move(index - 1) },
  { label: '아래로 이동', icon: ArrowDown, disabled: index >= count - 1, run: move(index + 1) },
);

const emptyTrash = (): MenuItem => ({ label: '휴지통 비우기', icon: Trash2, run: act.emptyTrash });

const placeMenu = (place: Place): MenuEntry[] =>
  menu(openHere(place), ...openElsewhere(place), '-', place.kind === 'trash' && emptyTrash());

export const openPlaceMenu = (place: Place, at: At) => openMenu(at, placeMenu(place));

export function openFavoriteMenu(favorite: Favorite, at: At) {
  const index = core().favorites.findIndex((other) => other.id === favorite.id);
  const move = (to: number) => () => void host.moveFavorite(favorite.id, to).catch(report);
  openMenu(at, menu(
    openHere(tabs.folder(favorite.path)), ...openElsewhere(tabs.folder(favorite.path)),
    '-',
    {
      label: '표시 이름 변경', icon: Pencil,
      run: () => openDialog({
        kind: 'label', name: favorite.name, body: '실제 폴더 이름은 그대로입니다.', hint: '비워 두면 폴더 이름을 씁니다',
        done: (label) => host.renameFavorite(favorite.id, label),
      }),
    },
    shiftItem(index, core().favorites.length, move),
    '-',
    { label: '즐겨찾기 해제', icon: StarOff, run: () => void act.removeFavorite(favorite.id) },
  ));
}

export function openConnectionMenu(connection: Connection, at: At) {
  const { connections } = core();
  const index = connections.findIndex((other) => other.id === connection.id);
  const move = (to: number) => () => void host.moveConnection(connection.id, to).catch(report);
  const place = tabs.folder(connection.path);
  openMenu(at, menu(
    openHere(place), ...openElsewhere(place),
    '-',
    { label: '다시 연결', icon: RefreshCw, run: () => void act.reconnect(connection) },
    { label: '연결 끊기', icon: Unplug, disabled: !connection.live, run: () => void act.disconnect(connection) },
    '-',
    copyPath([connection.path]),
    {
      label: '표시 이름 변경', icon: Pencil,
      run: () => openDialog({
        kind: 'label', name: connection.name, body: '연결한 폴더의 이름은 그대로입니다.', hint: '비워 두면 공유 폴더의 이름을 씁니다',
        done: (label) => host.renameConnection(connection.id, label),
      }),
    },
    { label: '주소 편집', icon: Settings2, run: () => openDialog({ kind: 'editConnection', connection }) },
    shiftItem(index, connections.length, move),
    '-',
    { label: '목록에서 빼기', icon: X, run: () => void act.removeConnection(connection) },
  ));
}

export function openDiskMenu(disk: Disk, at: At) {
  const place = tabs.folder(disk.path);
  openMenu(at, menu(
    openHere(place), ...openElsewhere(place),
    '-',
    surveyItem(disk.path), cleanItem(disk.path),
    '-',
    favoriteItem(disk.path), properties([disk.path]),
    core().onWindows && { ...ELLIPSIS, run: () => void host.windowsMenu([disk.path], false, at.x, at.y).catch(report) },
  ));
}

/** 사이드바에서 펼친 폴더와, 디스크 아래에 있는 휴대폰이나 네트워크 */
export function openTreeMenu(path: string, at: At) {
  const place = tabs.folder(path);
  const isFolder = place.kind === 'folder';
  const isShare = isFolder && samePath(volumeOf(path), path) && !connectionOf(core(), path);
  openMenu(at, menu(
    openHere(place), ...openElsewhere(place, isFolder && terminal(path)),
    '-',
    (isShare || !isFolder) && register(path),
    isFolder && favoriteItem(path), serverOf(path) !== '' && copyPath([path]),
    isFolder ? properties([path]) : inExplorer(path),
    isFolder && core().onWindows && !act.isLocked(path) && { ...ELLIPSIS, run: () => void host.windowsMenu([path], false, at.x, at.y).catch(report) },
  ));
}

export function openSectionMenu(id: SidebarSectionId, at: At) {
  const { sidebar } = core().settings;
  const index = sidebar.findIndex((section) => section.id === id);
  const swap = (to: number) => () => {
    const next = [...sidebar];
    [next[index], next[to]] = [next[to]!, next[index]!];
    changeSettings({ sidebar: next });
  };
  openMenu(at, menu(
    { label: '구역 위로', icon: ArrowUp, disabled: index <= 0, run: swap(index - 1) },
    { label: '구역 아래로', icon: ArrowDown, disabled: index >= sidebar.length - 1, run: swap(index + 1) },
    '-',
    {
      label: '구역 숨기기', icon: EyeOff,
      run: () => changeSettings({ sidebar: sidebar.map((section) => (section.id === id ? { ...section, hidden: true } : section)) }),
    },
  ));
}

// ── 홈과 휴지통 ───────────────────────────────────────────────

export async function openRecentMenu(paneId: string, item: RecentItem, at: At) {
  const entry = { path: item.path, name: item.name, isDir: false };
  const [program, send] = await Promise.all([programItems(item.path), sendItems([item.path])]);
  openMenu(at, menu(
    { label: program.open, icon: ExternalLink, keys: 'Enter', run: () => void act.openEntry(paneId, entry) },
    unpackItem([item.path]),
    !program.here && previewItem(entry),
    core().onWindows && program.others,
    { label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => act.revealIn(paneId, item.path) },
    '-',
    { label: '복사', icon: Copy, run: () => act.copyFiles([item.path], false) },
    send, copyPath([item.path]),
    '-',
    { label: '최근 파일에서 빼기', icon: X, run: () => void host.hideRecent(item.path).catch(report) },
    {
      label: '이 폴더는 기록하지 않기', icon: EyeOff,
      run: () => void host.excludeFolder(parentOf(item.path) ?? item.path, true).catch(report),
    },
    '-',
    properties([item.path]),
  ));
}

export function openFrequentMenu(item: FrequentFolder, at: At) {
  const place = tabs.folder(item.path);
  openMenu(at, menu(openHere(place), ...openElsewhere(place), '-', favoriteItem(item.path), properties([item.path])));
}

export function openTrashMenu(entries: TrashEntry[], total: number, at: At) {
  const ids = entries.map((entry) => entry.id);
  openMenu(at, menu(
    ids.length > 0 && { label: '복원', icon: RotateCcw, run: () => void host.restore(ids).catch(report) },
    ids.length > 0 && { label: '완전 삭제', icon: X, keys: 'Delete', run: () => void act.purgeTrash(ids, ids.length) },
    '-',
    ids.length > 0 && properties(ids),
    '-',
    { label: '휴지통 비우기', icon: Trash2, disabled: total === 0, run: () => void act.purgeTrash(null, total) },
  ));
}

// ── 탭 ────────────────────────────────────────────────────────

/** `beside`는 나란히 보는 항목. 더보기에도 있는 것이라, 함께 늘어놓을 때는 뺀다. */
function tabItems(tab: Tab, beside: MenuItem | false = false): MenuEntry[] {
  const { tabs: all, closed } = tabs.useTabs.getState();
  const last = all.length === 1;
  return menu(
    { label: '새 탭', icon: Plus, keys: 'Ctrl+T', run: () => void tabs.openTab(tabs.HOME) },
    { label: '복제', icon: CopyPlus, keys: 'Ctrl+끌기', run: () => tabs.duplicateTab(tab.id) },
    tab.pinned
      ? { label: '고정 풀기', icon: PinOff, run: () => tabs.pinTab(tab.id, false) }
      : { label: '고정', icon: Pin, run: () => tabs.pinTab(tab.id, true) },
    beside,
    { label: '새 창으로 떼기', icon: AppWindow, disabled: last, run: () => void detach(tab) },
    '-',
    { label: '닫기', icon: X, keys: 'Ctrl+W', run: () => tabs.closeTab(tab.id) },
    { label: '다른 탭 모두 닫기', disabled: last, run: () => tabs.closeOthers(tab.id) },
    { label: '방금 닫은 탭 열기', icon: Undo2, keys: 'Ctrl+Shift+T', disabled: !closed.length, run: tabs.reopenTab },
  );
}

export function openTabMenu(tab: Tab, at: At) {
  const place = tabs.placeOf(tabs.tabPane(tab));
  openMenu(at, tabItems(tab, tab.id === tabs.useTabs.getState().active
    ? { label: '나란히 보기', icon: Columns2, disabled: tab.panes.length > 1, run: () => tabs.splitWith(place) }
    : { label: '지금 탭과 나란히 보기', icon: Columns2, run: () => tabs.splitWithTab(tab.id) }));
}

async function detach(tab: Tab) {
  try {
    await host.openWindow({ tab: tabs.saveTab(tab) });
    tabs.removeTab(tab.id, false);
  } catch (error) {
    report(error);
  }
}

/** 오른쪽 버튼으로 끌어다 놓았을 때 */
export function openDropMenu(paths: string[], dir: string, at: At) {
  const mode = act.defaultMode(paths, dir);
  openMenu(at, menu(
    { label: '여기로 이동', icon: mode === 'move' ? Check : undefined, disabled: !act.canDrop(paths, dir, 'move'), run: () => act.transfer('move', paths, dir) },
    { label: '여기에 복사', icon: mode === 'copy' ? Check : undefined, run: () => act.transfer('copy', paths, dir) },
    { label: '여기에 바로 가기 만들기', run: () => void act.makeLinks(paths, dir) },
    '-',
    { label: '취소' },
  ));
}
