/**
 * 우클릭 메뉴. 누른 곳에 맞는 항목을 고름. 첫 단계는 열 줄 안팎
 * 자주 쓰는 일은 맨 위 한 줄(`handy`)에, 가끔 쓰는 일은 비슷한 것끼리 서랍(`drawer`)에 모음
 * 서랍에 든 것도 단축키와 이름으로 가기(Ctrl+K)로 곧바로 부를 수 있음
 */

import {
  AppWindow, Archive, ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, ArrowUpDown, BrushCleaning, Calculator, CalendarDays, ChartBarDecreasing, Check, ChevronDown,
  ChevronsDownUp, ChevronsUpDown, ChevronUp, ClipboardPaste, Columns2, Combine, Compass, Copy, CopyPlus, Download, ExternalLink,
  FileOutput, FileSymlink, FilePlus, FolderArchive, FolderInput, FolderOpen, FolderOutput, FolderPlus, FolderSearch, FolderTree, Group, History, Image, ImageDown, Inbox, Keyboard, LayoutGrid, Link,
  ListChecks, Network,
  PanelRightClose, Pencil, Pin, PinOff, Plus, RefreshCw, RotateCcw, Rows3, Ruler, ScanSearch, Scissors, Search, Settings2, Shapes, ShieldCheck, SlidersHorizontal,
  Package, PackageOpen, ScrollText, Smartphone, SquareArrowOutUpRight, SquareTerminal, Star, StarOff, Store, Trash2, Undo2, Unplug, WandSparkles, X, Ellipsis, Eye, EyeOff, ZoomIn, ZoomOut,
} from 'lucide-react';
import * as act from './actions';
import type {
  Connection, Disk, Entry, Favorite, FolderView, FrequentFolder, NewTemplate, Programs, Project, RecentItem, SavedSearch, SidebarSectionId, TransferMode,
  TrashEntry, ViewMode,
} from './bindings/core';
import { build, planBundle } from './build';
import { askMerge, askPages } from './convert';
import { CHOICES, conditionOf, isAsking, isSame, read, withCondition } from './lib/asked';
import { host } from './lib/host';
import { toward } from './lib/format';
import { isProgram, isShortcut, isArchive, isPhoto, kindOf } from './lib/kinds';
import { drawer, handy, menu, type Maybe, type MenuEntry, type MenuItem } from './lib/menu';
import { extOf, isLinux, onServer, parentOf, samePath, serverOf, volumeOf } from './lib/paths';
import { hasPreview } from './lib/preview';
import { GOALS, KINDS } from './lib/projects';
import { directionOf, SORT_KEYS, startsDescending } from './lib/views';
import { archiveAt, archiveOf, isPackedIn } from './state/archives';
import { canClean, searchAgain } from './state/clean';
import { changeSettings, changeView, connectionOf, core, isFavorite, isRemote, placeName, viewEverywhere } from './state/core';
import { readDir } from './state/dirs';
import { askProgramsAgain, isOwnArchive, programsOf, refreshHome, refreshTrash } from './state/places';
import { canStep, closePreview, previewFile, stepPreview, useViewer } from './state/preview';
import { buildingIn, findProject, knownProject } from './state/projects';
import { shownList } from './state/shown';
import { canSurvey, wakeSurveys } from './state/survey';
import * as tabs from './state/tabs';
import type { Pane, Place, Tab } from './state/tabs';
import { aimTidy, canTidy, lookAgain } from './state/tidy';
import { confirm, openDialog, openMenu, openMenuWith, report, useUi, type At } from './state/ui';
import { askPack, chooseWhereToUnpack, unpack } from './zip';

/** 서버에 있는 것인지. Windows가 모르는 곳이라 이 앱이 할 수 있는 일만 냄 */
const isFar = (paths: string[]) => paths.some(onServer);

const ELLIPSIS: MenuItem = { label: 'Windows 메뉴', icon: Ellipsis, keys: 'Shift+우클릭' };

/**
 * 다른 프로그램의 항목은 무엇이든 바꿀 수 있어, 보기 전용인 곳과 압축 파일 안에서는 내지 않음
 * 이름으로 부른 것이면 Windows의 메뉴를 띄울 자리(`at`)가 없음
 */
const windowsMenu = (pane: Pane, at: At | null): MenuItem | false =>
  at !== null && core().onWindows && !act.isSealed(tabs.pathOf(pane) ?? '') && !onServer(tabs.pathOf(pane) ?? '') && { ...ELLIPSIS, run: () => act.windowsMenu(pane, at.x, at.y) };

export const properties = (paths: string[]): MenuItem | false =>
  core().onWindows && !isPackedIn(paths) && !isFar(paths) && { label: '속성', icon: SlidersHorizontal, keys: 'Alt+Enter', run: () => act.showProperties(paths) };

const terminal = (dir: string): MenuItem | false =>
  core().onWindows && !connectionOf(core(), dir) && archiveAt(dir) === null && { label: '터미널에서 열기', icon: SquareTerminal, run: () => act.openTerminal(dir) };

const openOtherwise = (...entries: Maybe<MenuEntry>[]) => drawer('다른 방법으로 열기', SquareArrowOutUpRight, ...entries);

/** 폴더나 디스크를 여는 길. 새 탭은 자주 쓰므로 바로 보이고, 나머지는 한데 모음 */
const openElsewhere = (place: Place, ...more: Maybe<MenuEntry>[]): Maybe<MenuItem>[] => [
  { label: '새 탭에서 열기', icon: Plus, run: () => void tabs.openTab(place, { activate: false }) },
  openOtherwise(
    { label: '새 창에서 열기', icon: AppWindow, run: () => void act.openWindow(place) },
    { label: '나란히 열기', icon: Columns2, run: () => tabs.splitWith(place) },
    ...more,
  ),
];

const favoriteItem = (path: string): MenuItem | false =>
  isFavorite(core(), path)
    ? { label: '즐겨찾기 해제', icon: StarOff, run: () => act.toggleFavorite(path) }
    : archiveAt(path) === null && { label: '즐겨찾기 등록', icon: Star, run: () => act.toggleFavorite(path) };

/** 안에 든 것을 모두 세어, 자리를 많이 차지하는 것부터 보여 줌 */
const surveyItem = (path: string): MenuItem | false =>
  canSurvey(path) && { label: '용량 살펴보기', icon: ChartBarDecreasing, run: () => tabs.openSurvey(tabs.activePane().id, path) };

/** 파일 이름과 폴더를 어떻게 정리할지 그려 보이고, 고친 다음 한 번에 바꿈 */
const tidyItem = (path: string): MenuItem | false =>
  canTidy(path) && {
    label: '폴더 정리', icon: WandSparkles, also: ['이름 정리', '파일 정리', '정리 추천', '이름 추천', '이름 맞추기'],
    run: () => openTidying(path, null),
  };

/** `chosen`이 있으면 그것만 정리함 */
function openTidying(path: string, chosen: Entry[] | null) {
  aimTidy(path, chosen && chosen.map(({ name }) => name), chosen?.some(({ isDir }) => isDir));
  tabs.openTidy(tabs.activePane().id, path);
}

/** 한 폴더에서 고른 것만 골라서 정리함 */
const tidyChosen = (pane: Pane, entries: Entry[]): MenuItem | false => {
  const dir = tabs.folderOf(pane);
  return dir !== null && canTidy(dir) && entries.every(({ path }) => samePath(parentOf(path) ?? '', dir)) && {
    label: '고른 것만 정리', icon: WandSparkles, also: ['이름 정리', '파일 정리', '폴더 정리'], run: () => openTidying(dir, entries),
  };
};

const tidying = (...items: (MenuItem | false)[]) => drawer('정리와 용량', WandSparkles, ...items);

/** 지워도 되는 것을 찾아 보여 주고, 고른 것만 비움. 디스크를 통째로 봄 */
const cleanItem = (path: string): MenuItem | false =>
  canClean(path) && {
    label: '디스크 정리', icon: BrushCleaning, also: ['용량 늘리기', '공간 확보', '임시 파일 지우기', '캐시 지우기', '불필요한 파일', '디스크 최적화', '저장 공간'],
    run: () => tabs.openClean(tabs.activePane().id, path),
  };

/** 보기 전용으로 연결한 곳이나 압축 파일 안의 것인지. 그러면 바꾸는 일은 메뉴에 내지 않음 */
const locked = (paths: string[]) => paths.some((path) => act.isLocked(path));

const cutAndCopy = (paths: string[]): (MenuItem | false)[] => [
  !locked(paths) && { label: '잘라내기', icon: Scissors, keys: 'Ctrl+X', run: () => act.copyFiles(paths, true) },
  { label: '복사', icon: Copy, keys: 'Ctrl+C', run: () => act.copyFiles(paths, false) },
];

const download = (paths: string[]): MenuItem | false =>
  !isPackedIn(paths) && paths.every((path) => connectionOf(core(), path)) && { label: '내려받기', icon: Download, run: () => act.download(paths) };

export const copyPath = (paths: string[]): MenuItem => ({
  label: paths.every(act.isAddress) ? '주소 복사' : '경로 복사', icon: Link, keys: 'Ctrl+Shift+C', run: () => void act.copyPath(paths),
});

/** 네트워크에서 찾은 컴퓨터나 공유 폴더를 사이드바에 등록함 */
const register = (path: string): MenuItem | false => {
  const server = serverOf(path);
  return server !== '' && !isLinux(server ?? '') && !core().connections.some((item) => samePath(item.path, path)) && act.isAddress(path)
    && { label: '주소 연결', icon: Network, run: () => void act.connectTo(path) };
};

/** 네트워크에서 되지 않는 일은 원래 탐색기에서 함 */
const inExplorer = (path: string): MenuItem | false =>
  core().onWindows && archiveAt(path) === null && !onServer(path) && { label: '기본 탐색기로 열기', icon: ExternalLink, run: () => void host.openInExplorer(path).catch(report) };

/** 프로젝트에서 할 수 있는 일. 만들고 있는 동안에는 새로 시키는 대신 그것을 보거나 그만둠 */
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
      // 왜 안 되는지와 어떻게 하면 되는지는 눌렀을 때 알려 줌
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

const unpackItem = (paths: string[]): MenuItem | false => paths.every(isArchive) && !isFar(paths) && {
  label: '압축 풀기', icon: PackageOpen, also: ['압축 해제', 'unzip'], run: () => void unpack(paths),
};

/** 압축 파일 안을 보고 있을 때 그 압축 파일을 통째로 풀기 */
const unpackAll = (dir: string): MenuItem | false => archiveAt(dir) !== null && unpackItem([archiveAt(dir)!]);

const packItem = (paths: string[]): MenuItem | false => !isPackedIn(paths) && !isFar(paths) && {
  label: '압축하기', icon: FolderArchive, also: ['압축 파일 만들기', 'zip'], run: () => void askPack(paths),
};

/** 고른 것이 사진이나 PDF뿐일 때 나옴. 섞어 골랐으면 PDF 하나로 묶는 것만 할 수 있음 */
function remakeItems(entries: Entry[]): MenuItem[] {
  const paths = entries.map(({ path }) => path);
  const photos = entries.filter(({ name, isDir }) => !isDir && isPhoto(name)).length;
  const papers = entries.filter(({ name, isDir }) => !isDir && extOf(name) === 'pdf').length;
  if (photos + papers < entries.length || isPackedIn(paths) || isFar(paths)) return [];
  if (!photos) {
    return [papers > 1
      ? { label: 'PDF 합치기', icon: Combine, also: ['pdf 병합', '하나로'], run: () => void askMerge(entries) }
      : { label: 'PDF 쪽 빼내기', icon: FileOutput, also: ['pdf 나누기', 'pdf 분할', '페이지 추출'], run: () => void askPages(entries[0]!) }];
  }
  const bundle = {
    label: photos + papers > 1 ? 'PDF로 묶기' : 'PDF로 만들기', icon: Combine, also: ['사진 pdf', 'pdf 만들기', 'pdf 합치기', '스캔', '하나로'],
    run: () => void askMerge(entries),
  };
  return papers ? [bundle] : [{
    label: '사진 변환', icon: ImageDown, also: ['jpg', 'png', '크기 줄이기', 'heic', '사진 줄이기'], run: () => openDialog({ kind: 'convert', paths }),
  }, bundle];
}

/**
 * 즐겨찾기와 최근에 옮긴 폴더가 먼저 나옴
 * 압축 파일 안의 것은 꺼내기만 하고, 그때는 압축 파일이 있는 폴더가 맨 먼저
 */
export async function elsewhere(paths: string[]): Promise<MenuItem | false> {
  const packed = isPackedIn(paths);
  if (!packed && locked(paths)) return false;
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
  if (packed) {
    const beside = parentOf(archiveOf(paths.find((path) => archiveOf(path) !== null)!)!);
    return {
      label: '꺼내기', icon: PackageOpen, folders: true, also: ['압축 풀기', '추출'],
      items: menu(
        beside !== null && !act.isSealed(beside) && { label: placeName(core(), beside), keys: '압축 파일 옆', run: () => act.transfer('copy', paths, beside) },
        '-',
        ...send('copy').filter((item) => item === '-' || !('label' in item) || beside === null || item.label !== placeName(core(), beside)),
      ),
    };
  }
  return {
    label: '다른 폴더로', icon: FolderOutput,
    items: menu(
      { label: '이동', icon: ArrowRight, folders: true, items: send('move') },
      { label: '복사', icon: Copy, folders: true, items: send('copy') },
      paths.every(isArchive) && !isFar(paths) && {
        label: '압축 풀기', icon: PackageOpen, folders: true,
        items: into((dir) => void unpack(paths, dir), () => chooseWhereToUnpack(paths, tabs.folderOf(tabs.activePane()))),
      },
    ),
  };
}

/** 고른 것을 다른 데로 보내거나 모으는 일 */
async function sendItems(paths: string[], ...more: (MenuItem | false)[]): Promise<MenuItem | false> {
  const move = await elsewhere(paths);
  if (isPackedIn(paths)) return move;
  return drawer('다른 폴더로', FolderOutput, ...((move && move.items) || []), '-', shelfItem(paths), ...more);
}

/** 아래 도구막대의 ‘다른 폴더로’ */
export const openMoveMenu = (paths: string[], at: At) => openMenuWith(at, elsewhere(paths).then((item) => (item ? item.items! : null)));

const renameItem = (pane: Pane, paths: string[]): MenuItem | false => !locked(paths) && (paths.length < 2 || !isFar(paths)) && {
  label: paths.length > 1 ? '이름 한꺼번에 변경' : '이름 변경', short: '이름 변경', icon: Pencil, keys: 'F2', run: () => void act.renameSelected(pane),
};

const shelfItem = (paths: string[]): MenuItem => ({
  label: act.isShelved(paths) ? '모아 둔 것에서 빼기' : '모아 두기', icon: Inbox, keys: 'Ctrl+B', run: () => void act.toggleShelf(paths),
});

const wrapItem = (paths: string[]): MenuItem | false => !locked(paths) && {
  label: '고른 것으로 새 폴더', icon: FolderInput, keys: 'Ctrl+G', run: () => void act.newFolderWith(paths),
};

/** 안에 든 폴더들만 똑같이 만듦. 옆에 만들므로, 그 자리에 만들 수 있을 때만 나옴 */
const likeItem = ({ path, name }: Entry): MenuItem | false => {
  const dir = parentOf(path);
  return dir !== null && !act.isSealed(dir) && !isFar([path]) && {
    label: '같은 구성으로 새 폴더', icon: FolderTree, also: ['폴더 구조 복사', '빈 폴더 복사'], run: () => void act.askLike(path, name, dir),
  };
};

const trashItem = (paths: string[]): MenuItem | false => !locked(paths) && {
  label: paths.some(isRemote) ? '삭제' : '휴지통으로 이동', short: '삭제', icon: Trash2, keys: 'Delete', run: () => act.trashFiles(paths),
};

/** 고른 것에 가장 자주 하는 일 */
const basics = (pane: Pane, paths: string[]) => handy(...cutAndCopy(paths), renameItem(pane, paths), trashItem(paths));

// ── 목록 ──────────────────────────────────────────────────────

/** 이 파일을 열 수 있는 프로그램. 기본으로 여는 것이 맨 위 */
export function programChoices(path: string, found: Programs): MenuEntry[] {
  const pick = (program: string | null) => () => act.openWith(path, program);
  return menu(
    found.default && { label: `${toward(found.default.name)} 열기`, icon: ExternalLink, keys: '기본', run: pick(found.default.id) },
    ...found.others.map((program): MenuItem => ({ label: `${toward(program.name)} 열기`, icon: ExternalLink, run: pick(program.id) })),
    '-',
    { label: '다른 프로그램 고르기', icon: AppWindow, run: pick(null) },
    !onServer(path) && {
      label: '기본 프로그램 바꾸기', icon: ArrowLeftRight,
      run: () => void host.changeProgram(path).catch(report).finally(() => askProgramsAgain(path)),
    },
  );
}

/** `here`이면 여는 것이 곧 이 앱에서 폴더처럼 여는 것 */
async function programItems(path: string): Promise<{ open: string; here: boolean; others: MenuItem }> {
  // 처음 여는 종류라 오래 걸리면 이름 없이 먼저 보여 줌
  const late = new Promise<Programs>((resolve) => setTimeout(resolve, 150, { default: null, others: [] }));
  const found = await Promise.race([programsOf(path), late]);
  const here = isOwnArchive(path, found.default) && !onServer(path);
  return {
    open: found.default && !here ? `${toward(found.default.name)} 열기` : '열기', here,
    others: { label: '다른 프로그램', icon: AppWindow, items: programChoices(path, here ? found : { ...found, default: null }) },
  };
}

/** 다른 압축 프로그램을 정해 두었어도 이 앱에서 폴더처럼 열어 볼 수 있음 */
const lookInItem = (paneId: string, { name, path }: Pick<Entry, 'name' | 'path'>): MenuItem | false =>
  isArchive(name) && !onServer(path) && { label: '폴더처럼 열기', icon: FolderOpen, run: () => tabs.go(paneId, tabs.folder(path), [], true) };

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
    !program?.here && lookInItem(pane.id, entry), unpackItem(paths), previewItem(entry),
    isProgram(entry.name) && core().onWindows && !isPackedIn(paths) && !isFar(paths) && {
      label: '관리자 권한으로 실행', icon: ShieldCheck, run: () => void host.runAsAdmin(entry.path).catch(report),
    },
    isShortcut(entry.name) && !isPackedIn(paths) && !isFar(paths) && {
      label: '대상이 있는 폴더 열기', icon: FolderOpen, run: () => void act.openShortcutFolder(pane.id, entry.path),
    },
    core().onWindows && program?.others,
    tabs.isScattered(pane) && { label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => act.revealIn(pane.id, entry.path) },
    '-',
    download(paths), ...rest, send, ...remakeItems([entry]), !isArchive(entry.name) && packItem(paths),
    '-',
    copyPath(paths), properties(paths), windowsMenu(pane, at),
  );
}

async function folderMenu(pane: Pane, entry: Entry, at: At | null) {
  const paths = [entry.path];
  const place = tabs.folder(entry.path);
  // 디스크의 휴지통. 옮기거나 이름을 바꿀 수 없음
  if (place.kind === 'trash') return placeMenu(place);
  // 트리에서는 그 안을 바로 보고 있으므로 거기에 새로 만들 수도 있음
  const node = shownList(pane.id)?.nodes?.get(entry.path);
  const [project, send] = await Promise.all([findProject(entry.path), sendItems(paths, wrapItem(paths), likeItem(entry))]);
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
    // 붙여넣을 것이 있을 때만 나옴. 목록에서 단축키는 이 폴더가 아니라 보고 있는 폴더에 넣음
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
    // 여러 개를 골랐을 때 가장 쓸모 있는 일이라 서랍에 넣지 않음
    wrapItem(paths), tidyChosen(pane, entries),
    download(paths), ...rest, await sendItems(paths), ...remakeItems(entries), packItem(paths),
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
      items: view.columns.filter((column) => column.key !== 'name').map((column): MenuItem => ({
        label: SORT_KEYS.find(([key]) => key === column.key)![1], checked: column.visible,
        run: () => changeView(path, {
          columns: view.columns.map((other) => (other.key === column.key ? { ...other, visible: !other.visible } : other)),
        }),
      })),
    },
    shownItems(),
    '-',
    // 용량을 살펴보거나 한꺼번에 볼 때의 모양은 그때만 쓰는 것
    { label: '모든 폴더에 이 보기 쓰기', run: () => void viewEverywhere(tabs.paneView(core(), pane)).catch(report) },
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

/** 메뉴에 적을 것 가운데 Windows에 물어봐야 하는 것은 오래 걸려 미리 물어 둠 */
export const askAhead = () => void newTemplates();
/** 오른쪽 버튼을 누르고 떼는 사이에, 그 파일의 메뉴에 적을 것을 물어 둠 */
export const askAbout = (entry: Entry) => entry.isDir || isShortcut(entry.name) || isProgram(entry.name) || void programsOf(entry.path);

const newFolderItem = (dir: string): MenuItem | false =>
  !act.isSealed(dir) && { label: '새 폴더', icon: FolderPlus, keys: 'Ctrl+Shift+N', run: () => void act.newFolder(dir) };

async function newItems(dir: string): Promise<MenuItem | false> {
  if (act.isSealed(dir)) return false;
  const kinds = await newTemplates();
  return {
    label: '새로 만들기', icon: FilePlus,
    items: menu(
      { label: '폴더', icon: FolderPlus, keys: 'Ctrl+Shift+N', run: () => void act.newFolder(dir) },
      { label: '프로젝트 폴더', icon: FolderTree, also: ['폴더 여러 개', '폴더 구성'], run: () => act.askProjectFolders(dir) },
      core().onWindows && !onServer(dir) && { label: '바로 가기', icon: FileSymlink, run: () => act.newShortcut(dir) },
      '-',
      ...kinds.map(({ ext, name }): MenuItem => ({
        label: name, icon: kindOf({ name: `a${ext}`, isDir: false }).icon, run: () => void act.newFile(dir, ext),
      })),
    ),
  };
}

const pasteItem = (dir: string): MenuItem | false =>
  !act.isSealed(dir) && { label: '붙여넣기', icon: ClipboardPaste, keys: 'Ctrl+V', disabled: !act.canPaste(), run: () => void act.pasteInto(dir) };

/** 복사한 것을 그대로 말고 다르게 붙이는 길. 그럴 수 있는 것을 복사했을 때만 있음 */
function pasteAs(dir: string): MenuItem | false {
  if (act.isSealed(dir)) return false;
  const { paths, text, picture } = core().clipboard;
  if (paths.length) return !isFar([dir, ...paths]) && { label: '바로 가기로 붙여넣기', icon: FileSymlink, run: () => void act.pasteLinks(dir) };
  // 표를 복사하면 글자와 그림이 함께 옴. 그냥 붙여넣으면 글자가 들어감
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
    unpackAll(dir), await newItems(dir), pasteAs(dir), ...rest,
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

/** 네트워크의 컴퓨터나 공유 폴더. 여는 것 말고 할 수 있는 일이 거의 없음 */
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

/** 목록에서 고른 것의 메뉴. 고른 것이 없으면 빈 곳의 메뉴 */
async function listMenu(pane: Pane, entries: Entry[], at: At | null): Promise<MenuEntry[]> {
  const [first] = entries;
  const dir = tabs.folderOf(pane);
  if (!first) return dir === null ? [] : blankMenu(pane, dir, at);
  if (entries.length > 1) return manyMenu(pane, entries, at);
  return first.isDir ? folderMenu(pane, first, at) : fileMenu(pane, first, at);
}

/** 목록에서 우클릭했거나 메뉴 키를 눌렀을 때 */
export async function openListMenu(paneId: string, at: At) {
  const pane = tabs.useTabs.getState().panes[paneId];
  if (!pane) return;
  const entries = act.selectedEntries(pane);
  const [place, kind] = [tabs.placeOf(pane), tabs.listKind(pane)];
  if (kind === 'network' && 'path' in place) return openMenu(at, networkMenu(pane, place.path, entries));
  // 컴퓨터 전체에서 찾은 것의 빈 곳은 어느 폴더도 아니라서 할 일이 없음
  if (kind === 'folder' && (entries.length || tabs.folderOf(pane) !== null)) await openMenuWith(at, listMenu(pane, entries, at));
}

/** 위쪽 막대의 더보기. 보기와 프로젝트는 바로 옆에 버튼이 있어서 넣지 않음 */
export async function openMoreMenu(paneId: string, at: At) {
  const jump = { label: '이름으로 가기', icon: Compass, keys: 'Ctrl+K', run: () => useUi.setState({ jumping: true }) };
  await openMenuWith(at, moreItems(tabs.useTabs.getState().panes[paneId]!, jump));
}

async function moreItems(pane: Pane, jump?: MenuItem): Promise<MenuEntry[]> {
  const place = tabs.placeOf(pane);
  const dir = tabs.folderOf(pane);
  const split = tabs.useTabs.getState().shown.length > 1;
  const { top, rest } = dir === null ? handy() : hereBasics(dir);
  return menu(
    ...top,
    dir !== null && unpackAll(dir), dir !== null && (await newItems(dir)), ...rest,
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
          title: '최근 파일과 찾은 말을 모두 잊습니다', body: '파일 자체는 지워지지 않습니다', action: '기록 지우기',
        });
        if (yes) await host.hideRecent(null).catch(report);
      },
    },
    place.kind !== 'folder' && refreshItem(place),
    place.kind === 'network' && inExplorer(place.path),
    '-',
    jump,
    split
      ? { label: '나란히 보기 끝내기', icon: Columns2, run: tabs.mergePanels }
      : { label: '나란히 보기', icon: Columns2, run: () => tabs.splitWith(place) },
    drawer(
      '창', AppWindow,
      { label: '새 창', icon: AppWindow, keys: 'Ctrl+N', run: () => void act.openWindow(place) },
      { label: '모든 창 닫기', icon: X, run: () => void tabs.closeWindow(true) },
    ),
    '-',
    { label: '단축키 안내', icon: Keyboard, keys: 'F1', also: ['도움말', '키보드'], run: () => openDialog({ kind: 'shortcuts' }) },
    { label: '설정', icon: Settings2, run: () => openDialog({ kind: 'settings' }) },
  );
}

/** 이름으로 부를 수 있는 일. `on`은 그 일을 할 것의 이름. 고른 것이 없어도 되면 비어 있음 */
export async function commands(): Promise<{ on: string; entries: MenuEntry[] }[]> {
  const pane = tabs.activePane();
  const dir = tabs.folderOf(pane);
  const picked = tabs.listKind(pane) === 'folder' ? act.selectedEntries(pane) : [];
  const { shelf } = core();
  const [chosen, here, more] = await Promise.all([
    picked.length ? listMenu(pane, picked, null) : [],
    dir === null ? [] : blankMenu(pane, dir, null),
    moreItems(pane),
  ]);
  const send = (mode: TransferMode, word: string): (MenuItem | false)[] => [
    dir !== null && { label: `여기로 ${word}`, disabled: act.isSealed(dir), run: () => act.sendShelf(mode, dir) },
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
      // 디스크 안의 폴더를 보고 있어도 부를 수 있게 함. 메뉴에는 디스크를 볼 때만 둠
      cleanItem(volumeOf(dir ?? core().home)),
      { label: '폴더 등록', icon: Star, run: () => openDialog({ kind: 'addFavorite', path: null }) },
      { label: '주소 연결', icon: Network, run: () => void act.connectTo(null) },
      emptyTrash(),
    ) },
  ];
}

/** 크게 미리 보는 중의 더보기와 우클릭 메뉴. 우클릭이면 `target`은 누른 것 */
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

/** 보고 있는 곳을 다시 읽음. 트리에서 펼친 폴더와 크게 미리 보던 파일도 다시 열기 */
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

function invertSelection(paneId: string) {
  const list = shownList(paneId);
  const selected = tabs.useTabs.getState().panes[paneId]?.selected;
  if (list && selected) tabs.setSelection(paneId, list.entries.map((entry) => entry.path).filter((path) => !selected.has(path)));
}

// ── 사이드바 ──────────────────────────────────────────────────

const openHere = (place: Place): MenuItem => ({
  label: '열기', icon: FolderOpen, run: () => tabs.go(tabs.activePane().id, place),
});

/** 왼쪽 목록에서 한 칸 위나 아래로. 끌어서 옮겨도 됨 */
const shiftItem = (index: number, count: number, move: (to: number) => () => void) => drawer(
  '자리 옮기기', ArrowUpDown,
  { label: '위로 이동', icon: ArrowUp, disabled: index <= 0, run: move(index - 1) },
  { label: '아래로 이동', icon: ArrowDown, disabled: index >= count - 1, run: move(index + 1) },
);

const emptyTrash = (): MenuItem => ({ label: '휴지통 비우기', icon: Trash2, run: act.emptyTrash });

const placeMenu = (place: Place): MenuEntry[] =>
  menu(openHere(place), ...openElsewhere(place), '-', place.kind === 'trash' && emptyTrash());

export const openPlaceMenu = (place: Place, at: At) => openMenu(at, placeMenu(place));

/** 뒤로와 앞으로의 목록에 한 번에 나오는 수. 더 먼 곳은 하나를 고른 다음 다시 열기 */
const MOST_VISITS = 10;

/** 뒤로(-1)나 앞으로(1) 가면 나올 곳들. 가까운 곳부터 나옴 */
export function openVisitsMenu(paneId: string, by: -1 | 1, at: At) {
  const pane = tabs.useTabs.getState().panes[paneId];
  if (!pane) return;
  const near = pane.visits
    .map(({ place, tidy, clean }, to) => ({ place, to, title: tabs.titleOf(core(), place), work: tidy !== undefined ? '폴더 정리' : clean !== undefined ? '디스크 정리' : '' }))
    .filter(({ to }) => (to - pane.at) * by > 0);
  if (by < 0) near.reverse();
  const some = near.slice(0, MOST_VISITS);
  const names = some.map(({ title }) => title.name);
  openMenu(at, some.map(({ place, to, title: { name, icon }, work }) => {
    // 이름이 같은 폴더가 또 있으면 어느 폴더에 든 것인지 함께 적음
    const parent = 'path' in place && names.filter((other) => other === name).length > 1 ? parentOf(place.path) : null;
    return { label: name, icon, keys: work || (parent === null ? undefined : placeName(core(), parent)), run: () => tabs.stepTo(paneId, to) };
  }));
}

export function openFavoriteMenu(favorite: Favorite, at: At) {
  const index = core().favorites.findIndex((other) => other.id === favorite.id);
  const move = (to: number) => () => void host.moveFavorite(favorite.id, to).catch(report);
  openMenu(at, menu(
    openHere(tabs.folder(favorite.path)), ...openElsewhere(tabs.folder(favorite.path)),
    '-',
    {
      label: '표시 이름 변경', icon: Pencil,
      run: () => openDialog({
        kind: 'label', name: favorite.name, body: '실제 폴더 이름은 그대로입니다', hint: '비워 두면 폴더 이름을 씁니다',
        done: (label) => host.renameFavorite(favorite.id, label),
      }),
    },
    shiftItem(index, core().favorites.length, move),
    '-',
    { label: '즐겨찾기 해제', icon: StarOff, run: () => void act.removeFavorite(favorite.id) },
  ));
}

export function openSavedSearchMenu(saved: SavedSearch, at: At) {
  const start = saved.root === null ? tabs.HOME : tabs.folder(saved.root);
  openMenu(at, menu(
    { label: '열기', icon: Search, run: () => tabs.openSearch(tabs.activePane().id, saved) },
    {
      label: '새 탭에서 열기', icon: Plus,
      run: () => {
        tabs.openTab(start);
        tabs.openSearch(tabs.activePane().id, saved);
      },
    },
    '-',
    {
      label: '표시 이름 변경', icon: Pencil,
      run: () => openDialog({
        kind: 'label', name: saved.name, body: '찾는 말은 그대로입니다', hint: '비워 두면 찾는 말을 씁니다',
        done: (label) => host.renameSearch(saved.id, label),
      }),
    },
    { label: '저장한 검색 빼기', icon: StarOff, run: () => void act.removeSearch(saved) },
  ));
}

const CONDITIONS = [['kind', '종류', Shapes], ['size', '크기', Ruler], ['date', '날짜', CalendarDays]] as const;

/** 찾기 칸의 조건. 고른 것은 찾기 칸에 글로 적힘 */
export function openAskMenu(paneId: string, at: At) {
  const pane = tabs.useTabs.getState().panes[paneId]!;
  const { query, found } = pane;
  const { kind } = tabs.placeOf(pane);
  const reading = read(query);
  const asking = isAsking(reading.asked);
  /** 이미 찾은 것을 보고 있었으면 바꾼 조건으로 다시 찾음 */
  const apply = (text: string) => {
    tabs.setQuery(paneId, text);
    if (found?.text) tabs.searchDeep(paneId, found.everywhere);
  };
  const { recent } = core().searches;
  openMenu(at, menu(
    ...CONDITIONS.map(([key, label, icon]): MenuItem => ({
      label, icon,
      items: CHOICES[key].map(([name, value]) => ({
        label: name, checked: isSame(conditionOf(reading, key), value), run: () => apply(withCondition(query, key, value)),
      })),
    })),
    '-',
    kind === 'folder' && !tabs.isFlat(pane) && { label: '하위 폴더까지 찾기', icon: FolderSearch, keys: 'Enter', disabled: !asking, run: () => tabs.searchDeep(paneId) },
    { label: '컴퓨터 전체에서 찾기', icon: ScanSearch, keys: kind === 'home' ? 'Enter' : 'Ctrl+Enter', disabled: !asking, run: () => tabs.searchDeep(paneId, true) },
    kind !== 'trash' && !onServer(tabs.pathOf(pane) ?? '') && { label: '문서 안의 글자로 찾기', checked: reading.asked.inside !== '', run: () => act.searchInside(paneId) },
    '-',
    recent.length > 0 && {
      label: '최근에 찾은 말', icon: History,
      items: menu(
        ...recent.map((text): MenuItem => ({ label: text, icon: Search, run: () => apply(text) })),
        '-',
        { label: '모두 지우기', icon: X, run: () => void host.forgetSearched().catch(report) },
      ),
    },
    kind !== 'trash' && { label: '이 검색 저장', icon: Star, disabled: !asking, run: () => void act.saveSearch(paneId) },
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
        kind: 'label', name: connection.name, body: '연결한 폴더의 이름은 그대로입니다',
        hint: onServer(connection.path) ? '비워 두면 주소의 이름을 씁니다' : '비워 두면 공유 폴더의 이름을 씁니다',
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
    isFolder && core().onWindows && !act.isSealed(path) && !onServer(path) && { ...ELLIPSIS, run: () => void host.windowsMenu([path], false, at.x, at.y).catch(report) },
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

export const openRecentMenu = (paneId: string, item: RecentItem, at: At) => openMenuWith(at, recentItems(paneId, item));

async function recentItems(paneId: string, item: RecentItem): Promise<MenuEntry[]> {
  const entry = { path: item.path, name: item.name, isDir: false };
  const [program, send] = await Promise.all([programItems(item.path), sendItems([item.path])]);
  return menu(
    { label: program.open, icon: ExternalLink, keys: 'Enter', run: () => void act.openEntry(paneId, entry) },
    !program.here && lookInItem(paneId, entry), unpackItem([item.path]), previewItem(entry),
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
  );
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

/** `beside`는 나란히 보는 항목. 더보기에도 있는 것이라, 함께 늘어놓을 때는 뺌 */
function tabItems(tab: Tab, beside: MenuItem | false = false): MenuEntry[] {
  const { tabs: all, closed } = tabs.useTabs.getState();
  const last = all.length === 1;
  return menu(
    { label: '새 탭', icon: Plus, keys: 'Ctrl+T', run: () => void tabs.openTab(tabs.HOME, { side: tab.side }) },
    { label: '복제', icon: CopyPlus, keys: 'Ctrl+끌기', run: () => tabs.duplicateTab(tab.id) },
    tab.pinned
      ? { label: '고정 풀기', icon: PinOff, run: () => tabs.pinTab(tab.id, false) }
      : { label: '고정', icon: Pin, run: () => tabs.pinTab(tab.id, true) },
    beside,
    { label: '새 창으로 떼기', icon: AppWindow, disabled: last, run: () => void detach(tab) },
    '-',
    { label: '닫기', icon: X, keys: 'Ctrl+W', run: () => tabs.closeTab(tab.id) },
    { label: '다른 탭 모두 닫기', disabled: tabs.sideTabs(tab.side).length === 1, run: () => tabs.closeOthers(tab.id) },
    { label: '방금 닫은 탭 열기', icon: Undo2, keys: 'Ctrl+Shift+T', disabled: !closed.length, run: tabs.reopenTab },
  );
}

export function openTabMenu(tab: Tab, at: At) {
  const place = tabs.placeOf(tabs.tabPane(tab));
  openMenu(at, tabItems(tab, tabs.useTabs.getState().shown.length > 1
    ? { label: '나란히 보기 끝내기', icon: Columns2, run: tabs.mergePanels }
    : tab.id === tabs.useTabs.getState().active
    ? { label: '나란히 보기', icon: Columns2, run: () => tabs.splitWith(place) }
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
  if (isPackedIn(paths)) {
    return openMenu(at, menu({ label: '여기로 꺼내기', icon: Check, run: () => act.transfer('copy', paths, dir) }, '-', { label: '취소' }));
  }
  openMenu(at, menu(
    { label: '여기로 이동', icon: mode === 'move' ? Check : undefined, disabled: !act.canDrop(paths, dir, 'move'), run: () => act.transfer('move', paths, dir) },
    { label: '여기에 복사', icon: mode === 'copy' ? Check : undefined, run: () => act.transfer('copy', paths, dir) },
    !isFar([dir, ...paths]) && { label: '여기에 바로 가기 만들기', run: () => void act.makeLinks(paths, dir) },
    '-',
    { label: '취소' },
  ));
}
