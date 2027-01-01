/**
 * 단축키. 원래 탐색기와 같고, 한글 입력 중에도 되도록 글자 대신 자리로 알아봄
 * 더한 것: Alt+1~9, Alt+V, Ctrl+Shift+T, Ctrl+Shift+H, Ctrl+G, Ctrl+B, Ctrl+K, F1
 * 키를 더하면 안내(lib/shortcuts.ts)에도 적음
 */

import * as act from './actions';
import type { ViewMode } from './bindings/core';
import { glide, heading } from './lib/glide';
import { appWindow } from './lib/host';
import { findLabel } from './lib/preview';
import { openCleanMenu, openFinding, ownPaths, previewFinding, selectKind, stepKind, turnRows } from './clean';
import { openListMenu, openPreviewMenu, refresh, selectAll, VIEW_MODES } from './menus';
import { startClean } from './state/clean';
import { core } from './state/core';
import { closePreview, isPreviewing, openPreview, stepPreview, useViewer } from './state/preview';
import { focusList, shownList } from './state/shown';
import * as tabs from './state/tabs';
import { applyTidy, redoWish, undoWish } from './state/tidy';
import { expandTo } from './state/tree';
import { openDialog, useUi, type At } from './state/ui';
import { editRow, leaveRows, openRowMenu } from './tidy';

type Run = (event: KeyboardEvent) => void;

const pane = () => tabs.activePane();
const dir = () => tabs.folderOf(pane());
const paths = () => act.selectedEntries(pane()).map((entry) => entry.path);
const isTrash = () => tabs.listKind(pane()) === 'trash';
const isHome = () => tabs.listKind(pane()) === 'home';
/** 네트워크의 컴퓨터나 공유 폴더는 열기만 함 */
const isNetwork = () => tabs.listKind(pane()) === 'network';
/** 파일이 늘어서 있어, 고른 것을 옮기고 고칠 수 있는지 */
const hasFiles = () => tabs.listKind(pane()) === 'folder';
const isWorking = () => tabs.isWorking(pane());

/** 어디에서나 되는 것. 글자를 치는 중에도 됨 */
const ANYWHERE: Record<string, Run> = {
  'Ctrl+KeyT': () => void tabs.openTab(tabs.HOME, { index: tabs.useTabs.getState().tabs.length }),
  'Ctrl+KeyW': () => tabs.closeTab(tabs.activeTab().id),
  'Ctrl+F4': () => tabs.closeTab(tabs.activeTab().id),
  'Ctrl+KeyN': () => void act.openWindow(tabs.placeOf(pane())),
  'Ctrl+Shift+KeyT': tabs.reopenTab,
  'Ctrl+Tab': () => tabs.stepTab(1),
  'Ctrl+Shift+Tab': () => tabs.stepTab(-1),
  'Ctrl+KeyF': () => search(),
  'Ctrl+KeyE': () => search(),
  F3: () => search(),
  'Ctrl+KeyL': () => typePath(),
  'Alt+KeyD': () => typePath(),
  'Ctrl+KeyK': () => useUi.setState({ jumping: true }),
  F4: () => typePath(),
  F1: () => openDialog({ kind: 'shortcuts' }),
  'Alt+ArrowLeft': () => back(),
  'Alt+ArrowRight': () => tabs.step(pane().id, 1),
  'Alt+ArrowUp': () => (isPreviewing() ? closePreview() : tabs.goUp(pane().id)),
  'Alt+KeyV': () => isPreviewing() || dir() === null || isWorking() || useUi.setState((ui) => ({ viewing: ui.viewing === null ? pane().id : null })),
  'Alt+KeyP': () => isPreviewing() || act.togglePart('panelPreview'),
  'Alt+Shift+KeyP': () => isPreviewing() || act.togglePart('panelInfo'),
  'Ctrl+Shift+KeyE': () => {
    const path = tabs.pathOf(pane());
    if (path) expandTo(path);
  },
  'Ctrl+Shift+KeyH': () => isPreviewing() || isWorking() || tabs.showFlat(pane().id, !tabs.isFlat(pane())),
  F5: () => refresh(tabs.placeOf(pane())),
  'Ctrl+KeyR': () => refresh(tabs.placeOf(pane())),
  F6: (event) => nextArea(event.shiftKey ? -1 : 1),
  'Shift+F6': () => nextArea(-1),
  F11: () => void appWindow.isFullscreen().then((on) => appWindow.setFullscreen(!on)),
};

/** 크게 미리 보는 중이면 목록 대신 미리보기가 그 자리에 있음 */
const front = () => (isPreviewing() ? '.preview' : `[data-pane="${pane().id}"]`);

const search = () => {
  if (isPreviewing() && (!findLabel(pane().cursor!) || useViewer.getState().shut)) return;
  if (useUi.getState().searching === pane().id) {
    document.querySelector<HTMLInputElement>(`${front()} .search input`)?.select();
  } else useUi.setState({ searching: pane().id });
};

const typePath = () => {
  closePreview();
  useUi.setState({ typingPath: pane().id });
};

/** 미리 보던 중이면 목록으로, 아니면 앞서 보던 곳으로 */
const back = () => (isPreviewing() ? closePreview() : tabs.step(pane().id, -1));

/** 목록을 쓰는 중일 때만 되는 것 */
const IN_LIST: Record<string, Run> = {
  Enter: () => void open(),
  'Alt+Enter': () => {
    if (isNetwork()) return;
    const list = paths();
    if (list.length) act.showProperties(list);
    else if (dir()) act.showProperties([dir()!]);
  },
  'Ctrl+KeyC': () => isTrash() || isNetwork() || act.copyFiles(paths(), false),
  'Ctrl+Insert': () => isTrash() || isNetwork() || act.copyFiles(paths(), false),
  'Ctrl+Shift+KeyC': () => {
    const list = paths().length || !dir() ? paths() : [dir()!];
    // 휴지통에서 고른 것은 경로가 아니라 휴지통에서 부르는 이름
    if (list.length && !isTrash()) void act.copyPath(list);
  },
  'Ctrl+KeyX': () => hasFiles() && act.copyFiles(paths(), true),
  'Ctrl+KeyV': () => dir() && void act.pasteInto(act.pasteTo(pane())!),
  'Shift+Insert': () => dir() && void act.pasteInto(act.pasteTo(pane())!),
  'Ctrl+KeyZ': act.undo,
  'Ctrl+KeyY': act.redo,
  'Ctrl+Shift+KeyZ': act.redo,
  'Ctrl+KeyA': () => isHome() || selectAll(pane().id),
  F2: () => hasFiles() && void act.renameSelected(pane()),
  Delete: () => remove(false),
  'Ctrl+KeyD': () => remove(false),
  'Shift+Delete': () => remove(true),
  'Ctrl+Shift+KeyN': () => dir() && void act.newFolder(act.insideOf(pane())!),
  'Ctrl+KeyG': () => hasFiles() && void act.newFolderWith(paths()),
  'Ctrl+KeyB': () => isTrash() || isNetwork() || void act.toggleShelf(paths()),
  Backspace: () => back(),
  Escape: () => {
    if (useUi.getState().panelOver) useUi.setState({ panelOver: false });
    // 찾은 것을 골라 둔 채 누르면, 고른 것이 원래 있던 자리에 보임
    else if (pane().query || pane().found?.text) tabs.setQuery(pane().id, '');
    else if (pane().selected.size) tabs.setSelection(pane().id, [], pane().cursor);
    else if (core().clipboard.cut) act.copyFiles(core().clipboard.paths, false);
  },
  'Shift+F10': () => menu(),
  ContextMenu: () => menu(),
};

/** 폴더를 정리하는 중일 때 되는 것. 되돌리기는 고친 것을 되돌리고, Delete는 정리에서 뺌 */
const IN_TIDY: Record<string, Run> = {
  Enter: () => void open(),
  'Ctrl+Enter': () => void applyTidy(pane().id, tabs.tidyOf(pane())!),
  'Ctrl+KeyZ': () => undoWish(tabs.tidyOf(pane())!),
  'Ctrl+KeyY': () => redoWish(tabs.tidyOf(pane())!),
  'Ctrl+Shift+KeyZ': () => redoWish(tabs.tidyOf(pane())!),
  'Ctrl+KeyA': () => selectAll(pane().id),
  F2: () => editRow(pane()),
  Delete: () => leaveRows(pane()),
  Backspace: () => back(),
  Escape: () => letGo(),
  'Shift+F10': () => rowMenu(openRowMenu),
  ContextMenu: () => rowMenu(openRowMenu),
};

/** 디스크를 정리하는 동안. 여기서 Delete는 지우는 것이 아니라 지울 것에 넣고 빼는 것 */
const IN_CLEAN: Record<string, Run> = {
  Enter: () => openFinding(pane()),
  'Alt+Enter': () => void (ownPaths(pane()).length && act.showProperties(ownPaths(pane()))),
  'Ctrl+Enter': () => void startClean(tabs.cleanOf(pane())!),
  'Ctrl+KeyC': () => act.copyFiles(ownPaths(pane()), false),
  'Ctrl+KeyZ': act.undo,
  'Ctrl+KeyY': act.redo,
  'Ctrl+Shift+KeyZ': act.redo,
  'Ctrl+KeyA': () => selectKind(pane()),
  ArrowRight: () => stepKind(pane(), true),
  ArrowLeft: () => stepKind(pane(), false),
  Space: () => void ((pane().selected.size === 1 && previewFinding(pane())) || turnRows(pane(), pane().selected)),
  'Ctrl+Space': () => turnRows(pane(), [pane().cursor].filter((key) => key !== null)),
  Delete: () => turnRows(pane(), pane().selected),
  Backspace: () => back(),
  Escape: () => letGo(),
  'Shift+F10': () => rowMenu(openCleanMenu),
  ContextMenu: () => rowMenu(openCleanMenu),
};

/** 정리하는 동안 떠 있던 것부터 하나씩 거둠 */
function letGo() {
  if (useUi.getState().panelOver) useUi.setState({ panelOver: false });
  else if (pane().query) tabs.setQuery(pane().id, '');
  else if (pane().selected.size) tabs.setSelection(pane().id, [], pane().cursor);
}

function rowMenu(open: (now: tabs.Pane, at: At) => void) {
  const list = shownList(pane().id);
  const at = list?.entries.findIndex((entry) => entry.path === pane().cursor) ?? -1;
  if (at >= 0) open(pane(), list!.pointOf(at));
}

/** 크게 미리 보는 중일 때 되는 것. 목록에서 되던 것은 이때 되지 않음 */
const IN_PREVIEW: Record<string, Run> = {
  Space: closePreview,
  Escape: closePreview,
  Backspace: closePreview,
  ArrowLeft: () => stepPreview(-1),
  ArrowUp: () => stepPreview(-1),
  ArrowRight: () => stepPreview(1),
  ArrowDown: () => stepPreview(1),
  PageUp: () => scroll((at, page) => at - page),
  PageDown: () => scroll((at, page) => at + page),
  Home: () => scroll(() => 0),
  End: () => scroll(() => Number.MAX_SAFE_INTEGER),
  'Ctrl+Equal': () => zoom(1),
  'Ctrl+Shift+Equal': () => zoom(1),
  'Ctrl+NumpadAdd': () => zoom(1),
  Equal: () => zoom(1),
  'Shift+Equal': () => zoom(1),
  NumpadAdd: () => zoom(1),
  'Ctrl+Minus': () => zoom(-1),
  'Ctrl+NumpadSubtract': () => zoom(-1),
  Minus: () => zoom(-1),
  NumpadSubtract: () => zoom(-1),
  'Ctrl+Digit0': () => zoom(0),
  'Ctrl+Numpad0': () => zoom(0),
  Enter: () => void act.openEntries(pane().id, shownEntry()),
  'Alt+Enter': () => act.showProperties([pane().cursor!]),
  'Ctrl+KeyC': () => useViewer.getState().viewer?.copy?.()?.(),
  'Ctrl+Insert': () => useViewer.getState().viewer?.copy?.()?.(),
  'Ctrl+KeyA': () => useViewer.getState().viewer?.selectAll?.(),
  'Ctrl+KeyB': () => void act.toggleShelf([pane().cursor!]),
  'Shift+F10': () => previewMenu(),
  ContextMenu: () => previewMenu(),
};

const shownEntry = () => shownList(pane().id)?.entries.filter((entry) => entry.path === pane().cursor) ?? [];
const zoom = (by: 1 | -1 | 0) => useViewer.getState().viewer?.zoom?.(by);

/** 한 화면씩 넘길 때는 읽던 줄을 놓치지 않게 조금 겹침 */
function scroll(to: (at: number, page: number) => number) {
  const scroller = useViewer.getState().viewer?.scroller?.();
  if (!scroller) return;
  const { clientHeight } = scroller;
  glide(scroller, to(heading(scroller), clientHeight - Math.min(80, clientHeight / 4)));
}

function previewMenu() {
  const box = document.querySelector('.preview')!.getBoundingClientRect();
  openPreviewMenu({ x: box.left + 40, y: box.top + 80 }, document.querySelector('.preview')!);
}

async function open() {
  const entries = act.selectedEntries(pane());
  if (!entries.length) return;
  if (isTrash()) act.offerRestore(entries);
  else await act.openEntries(pane().id, entries);
}

function remove(forever: boolean) {
  // 홈의 목록은 파일이 아니라 기록이라 여기서는 지우지 않음
  if (isHome() || isNetwork()) return;
  const list = paths();
  if (isTrash()) void act.purgeTrash(list, list.length);
  else if (forever) void act.deleteFiles(list);
  else act.trashFiles(list);
}

function menu() {
  const list = shownList(pane().id);
  if (!list || isHome()) return;
  const at = list.entries.findIndex((entry) => entry.path === pane().cursor);
  const box = document.querySelector('.pane-body')!.getBoundingClientRect();
  void openListMenu(pane().id, at >= 0 && pane().selected.size ? list.pointOf(at) : { x: box.left + 40, y: box.top + 80 });
}

/** 사이드바 → 경로 → 목록 → 오른쪽 패널 */
function nextArea(by: number) {
  const areas: [string, () => void][] = [
    ['sidebar', () => (document.querySelector<HTMLElement>('.side-item[tabindex="0"]') ?? document.querySelector<HTMLElement>('.side-item'))?.focus()],
    ['toolbar', () => document.querySelector<HTMLElement>(`${front()} .toolbar .crumbs button:last-of-type, ${front()} .toolbar .search input`)?.focus()],
    ['list', focusList],
    ['panel', () => document.querySelector<HTMLElement>('.panel button')?.focus()],
  ];
  const now = document.activeElement;
  const at = now?.closest('.sidebar') ? 0 : now?.closest('.toolbar') ? 1 : now?.closest('.panel') ? 3 : 2;
  for (let i = 1; i <= areas.length; i++) {
    areas[(at + by * i + areas.length * 4) % areas.length]![1]();
    if (document.activeElement !== now && document.activeElement !== document.body) return;
  }
}

/** 누른 키. NumLock을 끈 숫자판은 화살표와 Home, Delete 같은 키고, 숫자판의 Enter는 늘 Enter */
const codeOf = ({ code, key }: KeyboardEvent) => (code.startsWith('Numpad') && /^[A-Z][a-z]/.test(key) ? key : code);

const OPENS = ['ArrowRight', 'NumpadAdd', 'NumpadMultiply'];
const CLOSES = ['ArrowLeft', 'NumpadSubtract'];

/**
 * 트리에서 →는 펼치거나 그 안으로 들어가고, ←는 접거나 들어 있는 폴더로 나옴. 처리했으면 참
 * Ctrl과 함께면 안쪽까지 모두 펼치고 접음. 숫자판의 +, −, *도 원래 탐색기처럼 씀
 */
function turnFold(event: KeyboardEvent): boolean {
  const now = pane();
  const list = shownList(now.id);
  if (!list?.nodes || now.cursor === null || event.altKey || event.shiftKey) return false;
  const code = codeOf(event);
  const opens = OPENS.includes(code);
  if (!opens && !CLOSES.includes(code)) return false;
  const { nodes, entries } = list;
  const at = entries.findIndex((entry) => entry.path === now.cursor);
  if (at < 0) return false;
  const byArrow = code.startsWith('Arrow');
  const deep = event.ctrlKey || code === 'NumpadMultiply';
  const folders = act.selectedEntries(now).filter((entry) => entry.isDir).map((entry) => entry.path);
  const move = (to: number) => {
    const { path } = entries[to]!;
    tabs.setSelection(now.id, [path], path);
    list.reveal(to);
  };
  if (opens) {
    const shut = folders.filter((path) => !nodes.get(path)?.open);
    if (deep) void act.unfoldAll(now.id, folders);
    else if (shut.length) void tabs.unfold(now.id, shut);
    else if (byArrow && entries[at + 1] && nodes.get(entries[at + 1]!.path)?.parent === now.cursor) move(at + 1);
    return true;
  }
  const wide = folders.filter((path) => nodes.get(path)?.open);
  const parent = nodes.get(now.cursor)?.parent ?? null;
  if (wide.length) act.shut(now.id, wide, deep);
  else if (byArrow && parent !== null) move(entries.findIndex((entry) => entry.path === parent));
  return true;
}

/** 단으로 볼 때 →는 고른 폴더의 단으로 들어가고, ←는 왼쪽 단으로 나옴. 처리했으면 참 */
function turnColumn(event: KeyboardEvent): boolean {
  const now = pane();
  const code = codeOf(event);
  if (event.altKey || !/^Arrow(Left|Right)$/.test(code) || !tabs.lineOf(now).length) return false;
  if (code === 'ArrowLeft') act.stepOut(now.id);
  else {
    const [only, more] = act.selectedEntries(now);
    // 고른 것이 없으면 첫 항목부터 고름
    if (!only) return false;
    if (only.isDir && !more) void act.stepInto(now.id, only.path);
  }
  return true;
}

const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** 화살표, Home, End, PageUp, PageDown. 처리했으면 참 */
function moveCursor(event: KeyboardEvent): boolean {
  const list = shownList(pane().id);
  if (!list?.entries.length || event.altKey) return false;
  const [now, code] = [pane(), codeOf(event)];
  const at = list.entries.findIndex((entry) => entry.path === now.cursor);
  const last = list.entries.length - 1;
  // 가리키던 것을 지웠으면 맨 위로 가지 않고, 그 자리에 와 있는 것이나 그 앞의 것을 고름
  const gap = list.gap ?? -1;
  let to: number;
  if (code in STEPS && at < 0) to = Math.min(Math.max(gap - Number(/Left|Up/.test(code)), 0), last);
  else if (code in STEPS) to = list.step(at, ...STEPS[code]!);
  else if (code === 'Home') to = 0;
  else if (code === 'End') to = last;
  else if (code === 'PageDown' || code === 'PageUp') {
    to = at < 0 && gap < 0 ? 0 : list.page(Math.min(Math.max(at, gap), last), code === 'PageDown' ? 1 : -1);
  }
  else return false;
  const path = list.entries[to]!.path;
  if (event.shiftKey) {
    const anchor = list.entries.findIndex((entry) => entry.path === now.anchor);
    const from = anchor < 0 ? to : anchor;
    const range = list.entries.slice(Math.min(from, to), Math.max(from, to) + 1).map((entry) => entry.path);
    tabs.setSelection(now.id, event.ctrlKey ? [...now.selected, ...range] : range, path, now.anchor ?? path);
  } else if (event.ctrlKey) tabs.setSelection(now.id, now.selected, path, path);
  else tabs.setSelection(now.id, [path], path);
  list.reveal(to);
  return true;
}

/** 찾기 칸에서 목록으로 넘어감. 찾은 것 가운데 고른 것이 없으면 첫 번째를 고름 */
function goToFound(event: KeyboardEvent): boolean {
  focusList();
  const { id, cursor } = pane();
  if (!shownList(id)?.entries.some(({ path }) => path === cursor)) moveCursor(event);
  return true;
}

/**
 * 스페이스바. 고른 파일이면 크게 미리 보고, Ctrl+화살표로 옮겨 온 것이면 고름
 * Ctrl과 함께면 고르거나 빼고, Alt와 함께면 Windows의 창 메뉴가 열림
 */
function pressSpace(event: KeyboardEvent): boolean {
  const now = pane();
  if (event.code !== 'Space' || event.altKey || now.cursor === null) return false;
  if (!event.ctrlKey && now.selected.has(now.cursor) && openPreview()) return true;
  if (isHome()) return true;
  const next = new Set(now.selected);
  if (!next.delete(now.cursor) || !event.ctrlKey) next.add(now.cursor);
  tabs.setSelection(now.id, next, now.cursor);
  return true;
}

function byNumber(event: KeyboardEvent): boolean {
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(codeOf(event))?.[1];
  if (!digit) return false;
  // 0은 9 다음
  const n = (Number(digit) + 9) % 10;
  if (event.altKey && !event.ctrlKey && !event.shiftKey) {
    const favorite = n < 9 ? core().favorites[n] : undefined;
    if (favorite) tabs.go(pane().id, tabs.folder(favorite.path));
    return n < 9;
  }
  if (event.ctrlKey && event.shiftKey) {
    if (!isPreviewing() && !isWorking() && VIEW_MODES[n]) tabs.changeMode(pane().id, VIEW_MODES[n][0]);
    return true;
  }
  if (event.ctrlKey && !event.altKey && n < 9) {
    const all = tabs.sideTabs();
    // 탐색기처럼 Ctrl+9는 마지막 탭
    const tab = n === 8 ? all.at(-1) : all[n];
    if (tab) tabs.activateTab(tab.id);
    return true;
  }
  return false;
}

const chord = (event: KeyboardEvent) =>
  `${event.ctrlKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${codeOf(event)}`;

/** 한글을 쓰던 중에 눌러 아직 떼지 않은 키. `act`는 그 키의 일을 한 번만 하고, 한 일이 있으면 참 */
let composed: { code: string; time: number; act: (again: KeyboardEvent) => boolean } | null = null;
/** 누르고 있으면 되풀이되는 키보다 짧음 */
const TWICE = 200;

function onKey(event: KeyboardEvent) {
  // 쓰던 글자를 지우는 것은 입력기가 함
  if (event.isComposing) return event.code === 'Backspace' ? undefined : afterComposing(event);
  // 한글을 쓰던 중에 누른 키는 떼기 전에 한 번 더 올 수 있음
  const again = composed?.code === event.code && event.timeStamp - composed.time < TWICE ? composed : null;
  composed = null;
  if (again ? again.act(event) : press(event)) event.preventDefault();
}

/** 쓰던 글자가 굳고 같은 키가 다시 오면 그때 함. 먼저 하면 그 글자가 새 입력칸이나 다른 목록에 들어감 */
function afterComposing(event: KeyboardEvent) {
  let used: boolean | null = null;
  const act = (last: KeyboardEvent) => (used ??= press(last));
  // 다시 오지 않는 키도 있음
  setTimeout(act, 30, event);
  composed = { code: event.code, time: event.timeStamp, act };
}

/** 누른 키가 시키는 일을 함. 한 일이 있으면 참 */
function press(event: KeyboardEvent): boolean {
  if (!handle(event)) return false;
  // 다른 일을 시켰으면 치던 이름은 거기서 끝남
  shownList(pane().id)?.stopTyping?.();
  return true;
}

function handle(event: KeyboardEvent): boolean {
  const { target } = event;
  if (!(target instanceof HTMLElement)) return false;
  // 메뉴와 입력 창은 스스로 키를 다룸. 보기 설정은 열어 둔 채로 다른 단축키를 쓸 수 있음
  const inSheet = target.closest('.view-sheet') !== null;
  if (!inSheet && target.closest('[role="menu"], [role="dialog"], .dialog')) return false;

  const key = chord(event);
  const previewing = isPreviewing();
  // 재생 막대는 글자를 치는 곳이 아님. 화살표로 장면을 찾는 것만 막대에 맡김
  const typing = target.matches('[type="range"]') ? /^(Arrow|Home|End|Page)/.test(codeOf(event)) : target.matches('input:not(.typed)');
  const onButton = !typing && target.matches('button, .side-item') && target.matches(':focus-visible') && (event.code === 'Enter' || event.code === 'Space');
  if (onButton || (target.matches('.typed') && shownList(pane().id)?.typesWith?.(key))) return false;
  const run = ANYWHERE[key];
  if (run) {
    // 이름을 고치던 중이면 고친 데까지 씀. 다른 곳을 눌렀을 때와 같음
    if (target.matches('.rename')) target.blur();
    run(event);
  } else if (byNumber(event)) { /* 번호로 여는 것 */ }
  else if (key === 'ArrowDown' && !previewing && target.matches('.toolbar .search input')) return goToFound(event);
  else if (typing || inSheet) return false;
  else if (previewing) {
    if (!useViewer.getState().viewer?.key?.(key, event)) {
      if (!IN_PREVIEW[key]) return false;
      IN_PREVIEW[key](event);
    }
  } else if (tabs.tidyOf(pane()) !== undefined) {
    if (IN_TIDY[key]) IN_TIDY[key](event);
    else return moveCursor(event) || pressSpace(event);
  } else if (tabs.cleanOf(pane()) !== undefined) {
    if (IN_CLEAN[key]) IN_CLEAN[key](event);
    else return moveCursor(event);
  } else if (IN_LIST[key]) IN_LIST[key](event);
  else return turnFold(event) || turnColumn(event) || moveCursor(event) || pressSpace(event);
  return true;
}

/** Ctrl+마우스 휠로 아이콘 크기와 보기 방식을 바꿈. 미리 보는 중이면 확대하고 축소함 */
const SIZES: ViewMode[] = VIEW_MODES.map(([mode]) => mode).filter((mode) => mode !== 'tree' && mode !== 'columns');
let wheel = 0;
function onWheel(event: WheelEvent) {
  if (!event.ctrlKey) return;
  event.preventDefault();
  if (isPreviewing()) return useViewer.getState().viewer?.wheel?.(event);
  wheel += event.deltaY;
  // 용량을 살펴볼 때는 보기가 하나뿐. 휠을 굴리다 끝나면 센 것이 갑자기 사라짐
  if (!dir() || tabs.surveyOf(pane()) || isWorking() || Math.abs(wheel) < 60) return;
  const at = SIZES.indexOf(tabs.paneView(core(), pane()).mode);
  const next = SIZES[Math.min(Math.max(at + Math.sign(wheel), 0), SIZES.length - 1)]!;
  wheel = 0;
  // 트리와 단은 크기가 아니라 모양이 다른 보기라, 휠을 굴리다 바뀌면 놀람
  if (at >= 0) tabs.changeMode(pane().id, next);
}

/** 누른 버튼에 포커스가 남으면, 다음 스페이스바와 Enter가 목록이 아니라 그 버튼을 또 누름 */
function onClick(event: MouseEvent) {
  const button = document.activeElement;
  if (event.detail === 0 || !(button instanceof HTMLButtonElement) || !button.contains(event.target as Node)) return;
  if (!button.closest('.sidebar, [role="menu"], [role="dialog"], .dialog')) focusList();
}

/** 마우스 옆의 뒤로, 앞으로 버튼 */
function onMouseButton(event: MouseEvent) {
  if (event.button !== 3 && event.button !== 4) return;
  event.preventDefault();
  if (event.button === 3) back();
  else tabs.step(pane().id, 1);
}

export function listenToKeys() {
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', ({ code }) => void (code === composed?.code && (composed = null)));
  window.addEventListener('click', onClick);
  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('mouseup', onMouseButton);
}
