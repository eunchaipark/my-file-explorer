/** 탭, 나란히 보기, 뒤로 가기 기록, 선택. 창마다 따로 있고, 창 사이로 옮길 때는 통째로 넘긴다. */

import { create } from 'zustand';
import type { Entry, FolderView, Order, SearchProgress, SortKey, ViewMode } from '../bindings/core';
import { host, nextId } from '../lib/host';
import { crumbs, follower, isBin, isInside, nameOf, parentOf, pathKey, samePath, serverOf } from '../lib/paths';
import { familyOf, startsDescending, type Family } from '../lib/views';
import { changeSettings, changeView, clearView, core, orderOf, startOf, trail, useCore, viewOf, type CoreState } from './core';
import { readDir, reconcile, setShown, useDirs } from './dirs';

/** `network`는 컴퓨터나 공유 폴더가 모여 있는 곳이다. 열어 볼 수만 있어 폴더와 따로 둔다. */
export type Place = { kind: 'home' } | { kind: 'trash' } | { kind: 'folder' | 'network'; path: string };

export const HOME: Place = { kind: 'home' };
export const TRASH: Place = { kind: 'trash' };
/** 디스크의 휴지통 폴더를 열면, 이름을 알아볼 수 있는 앱의 휴지통이 열린다. */
export const folder = (path: string): Place => (isBin(path) ? TRASH : { kind: serverOf(path) === null ? 'folder' : 'network', path });

/** 용량을 살펴보는 중일 때, 어디를 어떻게 보고 있는지 */
export interface Survey {
  /** 세기 시작한 곳. 그 안에서는 어느 폴더로 들어가도 이어진다. */
  root: string;
  /** 폴더별로 보지 않고, 안쪽까지 뒤져 찾은 큰 파일만 보는지 */
  largest?: boolean;
  /** 이때만 쓰는 정렬. 폴더에 정해 둔 것은 그대로 둔다. */
  order: Order;
}

const BIGGEST: Order = { sort: 'size', descending: true, group: null };

/** 들렀던 곳. 돌아오면 정렬, 스크롤, 선택이 그대로다. */
export interface Visit {
  place: Place;
  /** 정렬과 묶기. 같은 폴더라도 탭마다 다르게 볼 수 있다. 비어 있으면 폴더에 정해 둔 대로 */
  order: Order | null;
  /** 단으로 보며 옆 단으로 옮겨 온 곳이면, 맨 왼쪽 단의 폴더. 그러면 폴더에 정해 둔 보기와 상관없이 단으로 본다. */
  columns?: string;
  /** 하위 폴더에 든 파일까지 한꺼번에 보는지. 다른 폴더로 가면 풀리고, 뒤로 돌아오면 그대로다. */
  flat?: boolean;
  survey?: Survey;
  /** 폴더를 정리하는 중이면 그 폴더. 다른 폴더로 가면 그 자리에 남아 있어, 뒤로 돌아오면 고치던 그대로다. */
  tidy?: string;
  /** 디스크를 정리하는 중이면 그 디스크. 폴더 정리처럼 뒤로 돌아오면 고르던 그대로다. */
  clean?: string;
  scroll: number;
  selected: string[];
  cursor: string | null;
}

/** 하위 폴더까지 찾은 결과이거나, 한꺼번에 보려고 모은 파일 */
export interface Found {
  id: number;
  /** 찾은 말. 한꺼번에 볼 때는 비어 있다. */
  text: string;
  entries: Entry[];
  scanned: number;
  done: boolean;
  /** 너무 많아서 일부만 모았는지 */
  full: boolean;
  /** 다시 모으는 동안 대신 보여 줄, 앞서 모은 것 */
  before?: Entry[];
  /** 모은 뒤에 안이 바뀌어서 다시 모아야 하는지 */
  stale?: boolean;
  /** 모으기 시작한 때와, 다 모으는 데 걸린 시간 */
  since: number;
  took?: number;
}

export interface Pane {
  id: string;
  visits: Visit[];
  at: number;
  /** 이동할 때마다 늘어난다. 새 목록이 어느 쪽에서 들어올지는 `motion`이 정한다. `fade`는 제자리에서 나타난다. */
  turn: number;
  motion: 'forward' | 'back' | 'fade' | null;
  selected: ReadonlySet<string>;
  /** 키보드가 가리키는 항목과, Shift로 고를 때의 시작점 */
  cursor: string | null;
  anchor: string | null;
  query: string;
  found: Found | null;
  /** `cursor`가 가리키는 파일을 크게 미리 보는 중인지 */
  preview: boolean;
  /** 트리로 볼 때 펼친 폴더. 위 폴더를 접어도 남아 있어, 다시 펼치면 안쪽까지 그대로다. */
  open: string[];
  /** 접어 둔 묶음. 폴더마다 따로다. */
  shut: string[];
}

export interface Tab {
  id: string;
  /** 왼쪽부터 하나 또는 둘 */
  panes: string[];
  /** 지금 쓰는 쪽 */
  focus: string;
  pinned: boolean;
}

interface Tabs {
  tabs: Tab[];
  active: string;
  panes: Record<string, Pane>;
  closed: { tab: SavedTab; index: number }[];
}

/** 저장하거나 다른 창으로 넘길 때의 모습 */
export interface SavedTab {
  panes: { visits: Visit[]; at: number; open?: string[]; shut?: string[] }[];
  focus: number;
  pinned: boolean;
}

export const useTabs = create<Tabs>()(() => ({ tabs: [], active: '', panes: {}, closed: [] }));

const state = () => useTabs.getState();
const NOTHING: ReadonlySet<string> = new Set();
/** 고른 것을 지우거나 다른 곳으로 옮겨 하나도 남지 않은 것. 사람이 푼 것과 구별한다. 오른쪽 패널을 바로 접지 않으려는 것이다. */
export const LEFT: ReadonlySet<string> = new Set();
const id = () => `${Date.now().toString(36)}-${nextId()}`;

/** 스크롤은 자주 바뀌어서 상태에 넣지 않고 따로 적어 둔다. */
const scrolls = new Map<string, number>();
export const rememberScroll = (pane: string, top: number) => void scrolls.set(pane, top);
export const scrollOf = (pane: string) => scrolls.get(pane) ?? 0;
/** 이름으로 거르기 시작할 때 보고 있던 자리. 거르기를 지우면 여기로 돌아온다. */
const rests = new Map<string, number>();
export const restOf = (pane: string) => rests.get(pane) ?? 0;

export const placeOf = (pane: Pane): Place => pane.visits[pane.at]!.place;
/** 보고 있는 폴더. 파일을 넣거나 바꾸는 일은 모두 여기에 한다. */
export const folderOf = (pane: Pane | undefined): string | null => {
  const place = pane && placeOf(pane);
  return place?.kind === 'folder' ? place.path : null;
};
/** 보고 있는 경로. 폴더가 아닌 네트워크도 들어간다. */
export const pathOf = (pane: Pane | undefined): string | null => {
  const place = pane && placeOf(pane);
  return place && 'path' in place ? place.path : null;
};
export const samePlace = (a: Place, b: Place) =>
  'path' in a && 'path' in b ? samePath(a.path, b.path) : a.kind === b.kind;

export const activeTab = (tabs = state()): Tab => tabs.tabs.find((tab) => tab.id === tabs.active)!;
export const activePane = (tabs = state()): Pane => tabs.panes[activeTab(tabs).focus]!;
export const tabPane = (tab: Tab, tabs = state()): Pane => tabs.panes[tab.focus]!;
/** 지금 보는 탭에 있는 칸인지 */
export const isShown = (paneId: string, tabs = state()) => tabs.tabs.length > 0 && activeTab(tabs).panes.includes(paneId);

/** 작업 영역을 덮고 있는 큰 미리보기의 파일. 미리 보는 중이 아니면 null */
export function previewed(tabs = state()): string | null {
  const pane = tabs.tabs.length ? activePane(tabs) : null;
  return pane?.preview ? pane.cursor : null;
}

// ── 만들기와 저장 ─────────────────────────────────────────────

/** `select`는 열면서 골라 둘 것 */
const visit = (place: Place, select: string[] = []): Visit => ({
  place, order: place.kind === 'folder' ? orderOf(viewOf(core(), place.path)) : null, scroll: 0, selected: select, cursor: select[0] ?? null,
});

function makePane({ visits, at, open = [], shut = [] }: SavedTab['panes'][number]): Pane {
  const now = visits[at]!;
  const pane: Pane = {
    id: id(), visits, at, turn: 0, motion: null,
    selected: new Set(now.selected), cursor: now.cursor, anchor: now.cursor, query: '', found: null, preview: false, open, shut,
  };
  scrolls.set(pane.id, now.scroll);
  return pane;
}

/** 이곳을 처음 여는 탭 */
export const tabFor = (place: Place, select?: string[]): SavedTab => ({ panes: [{ visits: [visit(place, select)], at: 0 }], focus: 0, pinned: false });

const MAX_VISITS = 30;
/** 이보다 많이 골랐으면 적어 두지 않는다. 앞의 것만 남기면, 모두 고른 줄 알고 지우거나 옮기게 된다. */
const MAX_CHOSEN = 200;
/** 한 탭에서 뒤로 갈 수 있는 만큼. 며칠씩 켜 두어도 기록이 끝없이 쌓이지 않는다. */
const MAX_BACK = 100;

export function saveTab(tab: Tab): SavedTab {
  const panes = tab.panes.map((paneId) => {
    const pane = leave(state().panes[paneId]!);
    const from = Math.max(0, pane.at - MAX_VISITS + 1);
    const visits = pane.visits.slice(from, from + MAX_VISITS).map((item) => (item.selected.length > MAX_CHOSEN ? { ...item, selected: [] } : item));
    return { visits, at: pane.at - from, open: pane.open, shut: pane.shut };
  });
  return { panes, focus: tab.panes.indexOf(tab.focus), pinned: tab.pinned };
}

/** 고정한 탭은 늘 앞에 모여 있고, 나머지는 그 뒤에 온다. `quiet`이면 등록한 주소라도 아직 접속하지 않는다. */
function insertTab(from: SavedTab, wanted: number, activate: boolean, quiet = false): Tab {
  const edge = state().tabs.filter((tab) => tab.pinned).length;
  const index = from.pinned ? Math.min(wanted, edge) : Math.max(wanted, edge);
  const panes = from.panes.map(makePane);
  const tab: Tab = {
    id: id(), panes: panes.map((pane) => pane.id), focus: (panes[from.focus] ?? panes[0]!).id, pinned: from.pinned,
  };
  const { tabs, active } = state();
  useTabs.setState({
    tabs: [...tabs.slice(0, index), tab, ...tabs.slice(index)],
    active: activate || !active ? tab.id : active,
    panes: { ...state().panes, ...Object.fromEntries(panes.map((pane) => [pane.id, pane])) },
  });
  for (const pane of panes) load(pane, quiet);
  return tab;
}

const saveAll = () => {
  const { tabs, active } = state();
  return { tabs: tabs.map(saveTab), active: tabs.findIndex((tab) => tab.id === active) };
};

/** 핵심이 건네준 탭으로 창을 채운다. */
export function restoreTabs(from: unknown) {
  const given = (from ?? {}) as { tabs?: SavedTab[]; active?: number; tab?: SavedTab; folder?: string };
  const start = core().settings.startFolder;
  const list = given.tabs?.length ? given.tabs
    : given.tab ? [given.tab]
    : [tabFor(given.folder ? folder(given.folder) : start ? folder(start) : HOME)];
  // 지난번 탭을 되살릴 때는 접속하지 않는다. 처음 누를 때 이어진다. 살펴보던 용량을 켤 때마다 다시 세거나, 정리하던 곳을 다시 뒤지지도 않는다.
  const quiet = !given.tab && !given.folder;
  const rested = (tab: SavedTab): SavedTab => ({
    ...tab, panes: tab.panes.map((pane) => ({ ...pane, visits: pane.visits.map((item) => ({ ...item, survey: undefined, tidy: undefined, clean: undefined })) })),
  });
  list.forEach((tab, index) => insertTab(quiet ? rested(tab) : tab, index, index === (given.active ?? 0), quiet));

  useTabs.subscribe((now, before) => {
    if (now.tabs !== before.tabs || now.panes !== before.panes) watchShown();
    clearTimeout(saving);
    saving = window.setTimeout(save, 150);
  });
  // 보기를 바꾸면 트리로 펼친 폴더나 옆 단에 나올 폴더도 달라진다.
  useCore.subscribe((now, before) => (now.folderViews !== before.folderViews || now.settings !== before.settings) && watchShown());
  window.addEventListener('blur', save);
  watchShown();
  save();
}

/** 지금 열린 탭을 핵심에 알린다. 창을 닫거나 앱을 끄면 마지막으로 알린 것이 남는다. */
let saving = 0;
function save() {
  clearTimeout(saving);
  void host.saveTabs(saveAll());
}

export async function closeWindow(all = false) {
  save();
  await host.closeWindow(all);
}

/** 사이드바에서 펼친 폴더도 함께 지켜본다. */
let expanded: string[] = [];
export function watchExpanded(paths: string[]) {
  expanded = paths;
  watchShown();
}

/** 단으로 볼 때 고른 폴더의 안을 보여 주는 마지막 단. 칸마다 하나다. */
const peeks = new Map<string, string>();
export function watchPeek(paneId: string, path: string | null) {
  if (path === null) peeks.delete(paneId);
  else peeks.set(paneId, path);
  watchShown();
}

/** 보고 있는 폴더 말고도 함께 나와 있는 폴더. 트리에서 펼친 것과 단으로 볼 때 옆 단에 있는 것 */
export const alongside = (pane: Pane): string[] => {
  const peek = peeks.get(pane.id);
  return [...unfolded(pane), ...lineOf(pane).slice(0, -1), ...(peek === undefined ? [] : [peek])];
};

function watchShown() {
  const panes = Object.values(state().panes);
  const whole = panes.filter((pane) => isFlat(pane) || tidyOf(pane) !== undefined).map(folderOf).filter((path) => path !== null);
  const open = panes.map(pathOf).filter((path) => path !== null);
  const others = panes.flatMap(alongside);
  // 홈이나 찾은 결과에서 미리 보는 파일은 들어 있는 폴더를 열어 두지 않았어도 바뀌면 알아야 한다.
  const beside = panes.filter((pane) => pane.preview).map((pane) => parentOf(pane.cursor ?? '')).filter((path) => path !== null);
  const trees = panes.filter((pane) => unfolded(pane).length).map((pane) => pathOf(pane)!);
  const fresh = new Set(setShown([...open, ...others, ...expanded, ...beside], trees, whole));
  // 안 보는 동안에는 바뀐 것을 듣지 못했으므로 다시 읽는다. 이름을 바꾼 폴더처럼 읽은 것이 없어진 때도 있다.
  for (const path of others) if (fresh.has(path) || !useDirs.getState()[pathKey(path)]) void readDir(path);
}

// ── 탭 ────────────────────────────────────────────────────────

export function openTab(place: Place, options: { activate?: boolean; index?: number; select?: string[] } = {}) {
  const { tabs, active } = state();
  const after = tabs.findIndex((tab) => tab.id === active) + 1;
  return insertTab(tabFor(place, options.select), options.index ?? after, options.activate ?? true);
}

export function receiveTab(tab: SavedTab, index: number) {
  insertTab({ ...tab, pinned: false }, index, true);
}

export function activateTab(tabId: string) {
  const tab = state().tabs.find((other) => other.id === tabId);
  if (!tab || state().active === tabId) return;
  const panes = { ...state().panes };
  // 탭을 바꿀 때 내용은 움직임 없이 바로 바뀐다.
  for (const id of tab.panes) panes[id] = { ...panes[id]!, motion: null };
  useTabs.setState({ active: tabId, panes });
  for (const id of tab.panes) {
    const path = pathOf(panes[id]);
    if (path !== null && useDirs.getState()[pathKey(path)]?.error?.code === 'notConnected') load(panes[id]!);
  }
}

export function stepTab(step: number) {
  const { tabs, active } = state();
  const at = tabs.findIndex((tab) => tab.id === active);
  activateTab(tabs[(at + step + tabs.length) % tabs.length]!.id);
}

/** 탭을 뺀다. 다른 창으로 옮긴 탭은 ‘방금 닫은 탭’에 넣지 않는다. */
export function removeTab(tabId: string, remember: boolean) {
  const { tabs, active, panes, closed } = state();
  const index = tabs.findIndex((tab) => tab.id === tabId);
  const tab = tabs[index];
  if (!tab) return;
  if (tabs.length === 1) {
    void closeWindow();
    return;
  }
  const rest = tabs.filter((other) => other !== tab);
  const kept = { ...panes };
  for (const pane of tab.panes) {
    stopSearch(kept[pane]);
    delete kept[pane];
  }
  useTabs.setState({
    tabs: rest,
    active: active === tabId ? (rest[index] ?? rest[index - 1])!.id : active,
    panes: kept,
    closed: remember ? [...closed.slice(-19), { tab: saveTab(tab), index }] : closed,
  });
}

export const closeTab = (tabId: string) => removeTab(tabId, true);

export function closeOthers(tabId: string) {
  for (const tab of state().tabs) if (tab.id !== tabId && !tab.pinned) closeTab(tab.id);
  activateTab(tabId);
}

export function reopenTab() {
  const { closed, tabs } = state();
  const last = closed.at(-1);
  if (!last) return;
  useTabs.setState({ closed: closed.slice(0, -1) });
  insertTab(last.tab, Math.min(last.index, tabs.length), true);
}

/** 같은 탭을 하나 더 연다. 자리를 정하지 않으면 바로 옆이다. */
export function duplicateTab(tabId: string, at?: number) {
  const index = state().tabs.findIndex((tab) => tab.id === tabId);
  const tab = state().tabs[index];
  if (tab) insertTab({ ...saveTab(tab), pinned: false }, at ?? index + 1, true);
}

export function pinTab(tabId: string, pinned: boolean) {
  const { tabs } = state();
  const tab = tabs.find((other) => other.id === tabId);
  if (!tab) return;
  const rest = tabs.filter((other) => other !== tab);
  const edge = rest.filter((other) => other.pinned).length;
  useTabs.setState({ tabs: [...rest.slice(0, edge), { ...tab, pinned }, ...rest.slice(edge)] });
}

/** 고정한 탭은 고정한 것끼리만 자리를 바꾼다. */
export function moveTab(tabId: string, to: number) {
  const { tabs } = state();
  const tab = tabs.find((other) => other.id === tabId);
  if (!tab) return;
  const rest = tabs.filter((other) => other !== tab);
  const edge = rest.filter((other) => other.pinned).length;
  const index = tab.pinned ? Math.min(to, edge) : Math.max(to, edge);
  if (tabs.indexOf(tab) !== index) useTabs.setState({ tabs: [...rest.slice(0, index), tab, ...rest.slice(index)] });
}

const changeTab = (tabId: string, change: Partial<Tab>) =>
  useTabs.setState({ tabs: state().tabs.map((tab) => (tab.id === tabId ? { ...tab, ...change } : tab)) });

// ── 나란히 보기 ───────────────────────────────────────────────

/** 지금 탭의 오른쪽에 하나를 더 연다. 이미 나란히 보고 있으면 오른쪽을 바꾼다. */
export function splitWith(place: Place) {
  const tab = activeTab();
  if (tab.panes.length > 1) return go(tab.panes[1]!, place);
  const pane: Pane = { ...makePane({ visits: [visit(place)], at: 0 }), motion: 'forward' };
  useTabs.setState({ panes: { ...state().panes, [pane.id]: pane } });
  changeTab(tab.id, { panes: [...tab.panes, pane.id], focus: pane.id });
  load(pane);
}

/** 끌어 온 탭을 지금 탭의 오른쪽에 붙인다. */
export function splitWithTab(tabId: string) {
  const { tabs, active } = state();
  const dragged = tabs.find((tab) => tab.id === tabId);
  const target = tabs.find((tab) => tab.id === active && tab.id !== tabId);
  if (!dragged) return;
  if (!target) return splitWith(placeOf(tabPane(dragged)));
  if (target.panes.length > 1 || dragged.panes.length > 1) return;
  useTabs.setState({
    tabs: tabs.filter((tab) => tab !== dragged).map((tab) =>
      tab === target ? { ...tab, panes: [...tab.panes, dragged.focus], focus: dragged.focus } : tab),
    panes: { ...state().panes, [dragged.focus]: { ...tabPane(dragged), motion: 'forward' } },
  });
}

export function closePane(paneId: string) {
  const tab = state().tabs.find((other) => other.panes.includes(paneId));
  if (!tab) return;
  if (tab.panes.length === 1) return closeTab(tab.id);
  const rest = tab.panes.filter((other) => other !== paneId);
  stopSearch(state().panes[paneId]);
  changeTab(tab.id, { panes: rest, focus: rest[0]! });
  const { [paneId]: _, ...panes } = state().panes;
  useTabs.setState({ panes });
}

export function focusPane(paneId: string) {
  const tab = activeTab();
  if (tab.focus !== paneId && tab.panes.includes(paneId)) changeTab(tab.id, { focus: paneId });
}

/** 이 창에서 보던 폴더. 탭을 바꿔 본 것도 들어가고, 방금 보던 것이 앞에 온다. */
let trodden: string[] = [];
export const lately = (): readonly string[] => trodden;

useTabs.subscribe((now) => {
  const path = now.tabs.length ? folderOf(activePane(now)) : null;
  if (path === null || path === trodden[0]) return;
  trodden = [path, ...trodden.filter((other) => !samePath(other, path))].slice(0, 30);
});

// ── 이동 ──────────────────────────────────────────────────────

function change(paneId: string, next: Partial<Pane>) {
  const pane = state().panes[paneId];
  if (pane) useTabs.setState({ panes: { ...state().panes, [paneId]: { ...pane, ...next } } });
}

/** 지금 자리의 스크롤과 선택을 기록에 적는다. */
function leave(pane: Pane): Pane {
  const now: Visit = {
    ...pane.visits[pane.at]!, scroll: scrollOf(pane.id), selected: [...pane.selected], cursor: pane.cursor,
  };
  return { ...pane, visits: pane.visits.with(pane.at, now) };
}

function load(pane: Pane, quiet = false) {
  const path = pathOf(pane);
  if (path !== null) void readDir(path, true, quiet);
}

function arrive(pane: Pane, at: number, visits: Visit[], motion: Pane['motion']) {
  const now = visits[at]!;
  stopSearch(pane);
  scrolls.set(pane.id, now.scroll);
  const next = {
    visits, at, motion, turn: pane.turn + 1,
    selected: new Set(now.selected), cursor: now.cursor, anchor: now.cursor, query: '', found: null, preview: false,
  };
  change(pane.id, next);
  load({ ...pane, ...next });
}

/** `along`은 목록에 나와 있는 것을 연 것인지. 단으로 보던 중이면 왼쪽 단을 그대로 두고 그 단으로 옮겨 간다. */
export function go(paneId: string, place: Place, select: string[] = [], along = false) {
  const before = state().panes[paneId];
  if (!before) return;
  // 정리하던 곳을 사이드바에서 누르면 그곳의 목록으로 간다.
  if (samePlace(placeOf(before), place) && !isWorking(before)) {
    // 같은 폴더를 다시 누르면 새로 읽기만 한다.
    if (before.preview) setPreview(paneId, false);
    if (before.found?.text || before.query) setQuery(paneId, '');
    if (isFlat(before)) gatherAgain(paneId);
    // 큰 파일을 보다가 그 파일이 든 폴더를 열었는데, 보고 있던 폴더가 바로 그 폴더다.
    if (select.length) showLargest(paneId, false);
    if (select.length) setSelection(paneId, select, select[0]!);
    return load(before);
  }
  const pane = leave(before);
  const from = pathOf(before);
  const outward = 'path' in place ? from !== null && isInside(from, place.path) : place.kind === 'home';
  const next = visit(place, select);
  const { survey } = before.visits[before.at]!;
  if (survey && place.kind === 'folder' && isInside(place.path, survey.root)) next.survey = { root: survey.root, order: survey.order };
  const [left] = lineOf(before);
  if (left !== undefined && place.kind === 'folder' && (outward || along)) {
    next.columns = isInside(place.path, left) ? left : startOf(core(), place.path);
  }
  const visits = [...pane.visits.slice(0, pane.at + 1), next].slice(-MAX_BACK);
  arrive(pane, visits.length - 1, visits, outward ? 'back' : 'forward');
}

export function step(paneId: string, by: -1 | 1) {
  const pane = state().panes[paneId];
  if (!pane?.visits[pane.at + by]) return;
  const left = leave(pane);
  arrive(left, pane.at + by, left.visits, by < 0 ? 'back' : 'forward');
}

/** 한 단계 위. 연결한 주소에서는 등록한 곳이 맨 위다. */
export const parentPlace = (pane: Pane | undefined): string | null => {
  const path = pathOf(pane);
  return path === null ? null : (trail(core(), path).at(-2)?.path ?? null);
};

/** 상위 폴더. 방금 나온 폴더를 골라 둔다. */
export function goUp(paneId: string) {
  const pane = state().panes[paneId];
  const parent = parentPlace(pane);
  if (parent !== null) go(paneId, folder(parent), [pathOf(pane)!]);
}

/** 목록에서 뺀 주소의 안을 보던 탭은 홈으로 간다. 뒤로 가도 다시 접속하지 않게 기록에서도 지운다. */
export function leavePlace(root: string) {
  const inside = ({ place }: Visit) => 'path' in place && isInside(place.path, root);
  trodden = trodden.filter((path) => !isInside(path, root));
  for (const pane of Object.values(state().panes)) {
    if (!pane.visits.some(inside)) continue;
    const here = pane.visits[pane.at]!;
    const before = pane.visits.slice(0, pane.at).filter((item) => !inside(item));
    const after = pane.visits.slice(pane.at + 1).filter((item) => !inside(item));
    change(pane.id, { open: pane.open.filter((path) => !isInside(path, root)) });
    if (inside(here)) arrive(pane, before.length, [...before, visit(HOME), ...after], 'back');
    else change(pane.id, { visits: [...before, here, ...after], at: before.length });
  }
}

/** 폴더를 옮기거나 이름을 바꾸면 그 안을 보던 탭도 따라간다. */
export function followMoved(moved: [string, string][]) {
  const relocate = follower(moved);
  /** 찾은 결과도 새 이름과 자리로 바뀐다. 찾던 폴더 밖으로 나간 것은 뺀다. */
  const follow = (entries: Entry[], root: string) => {
    const next = entries.flatMap((entry) => {
      const path = relocate(entry.path);
      return path === entry.path ? [entry] : isInside(path, root) ? [{ ...entry, path, name: nameOf(path) }] : [];
    });
    return next.length === entries.length && next.every((entry, i) => entry === entries[i]) ? entries : next;
  };
  trodden = trodden.map(relocate);
  const panes = { ...state().panes };
  let changed = false;
  for (const pane of Object.values(panes)) {
    const visits = pane.visits.map((item) => {
      if (!('path' in item.place)) return item;
      const path = relocate(item.place.path);
      const columns = item.columns && relocate(item.columns);
      const survey = item.survey && { ...item.survey, root: relocate(item.survey.root) };
      const [tidy, clean] = [item.tidy && relocate(item.tidy), item.clean && relocate(item.clean)];
      const same = path === item.place.path && columns === item.columns && survey?.root === item.survey?.root && tidy === item.tidy && clean === item.clean;
      return same ? item : { ...item, place: folder(path), columns, survey, tidy, clean };
    });
    const open = pane.open.map(relocate);
    const root = relocate(folderOf(pane) ?? core().home);
    const entries = pane.found && follow(pane.found.entries, root);
    const before = pane.found?.before && follow(pane.found.before, root);
    const found = entries === (pane.found?.entries ?? null) && before === pane.found?.before ? pane.found : { ...pane.found!, entries: entries!, before };
    const same = found === pane.found && visits.every((item, i) => item === pane.visits[i]) && open.every((path, i) => path === pane.open[i]);
    if (same && [...pane.selected].every((path) => relocate(path) === path)) continue;
    changed = true;
    const next = { ...pane, visits, open, found };
    const listed = found && new Set(found.entries.map((entry) => entry.path));
    /** 고른 것의 새 자리. 다른 폴더로 나가서 이 목록에 없으면 null */
    const follows = (path: string) => {
      const to = relocate(path);
      const dir = parentOf(to) ?? '';
      const stays = to === path || samePath(dir, relocate(parentOf(path) ?? '')) || (listed ? listed.has(to) : isListed(next, dir));
      return stays ? to : null;
    };
    const selected = [...pane.selected].map(follows).filter((path) => path !== null);
    // 나간 것을 가리키고 있었으면 그대로 둔다. 화살표를 누르면 그 자리에 와 있는 것부터 고른다.
    const keep = (path: string | null) => path && (follows(path) ?? path);
    panes[pane.id] = { ...next, selected: selected.length ? new Set(selected) : pane.selected.size ? LEFT : pane.selected, cursor: keep(pane.cursor), anchor: keep(pane.anchor) };
  }
  if (!changed) return;
  const before = state().panes;
  useTabs.setState({ panes });
  for (const pane of Object.values(panes)) {
    const path = pathOf(pane);
    if (path !== null && path !== pathOf(before[pane.id]!)) void readDir(path);
  }
}

/** 지웠거나 옮겨 가서 목록에서 없어진 것을 고른 것에서도 뺀다. 남겨 두면 없는 파일을 두고 ‘휴지통으로 이동’ 같은 버튼이 나온다. */
export function unselect(paneId: string, isGone: (path: string) => boolean) {
  const pane = state().panes[paneId];
  if (!pane?.selected.size) return;
  const left = [...pane.selected].filter((path) => !isGone(path));
  if (left.length < pane.selected.size) change(paneId, { selected: left.length ? new Set(left) : LEFT });
}

// ── 보기, 정렬, 묶기 ──────────────────────────────────────────

const made = new WeakMap<Visit, { base: FolderView; view: FolderView }>();

/** 이 칸에서 쓰는 보기. 달라지지 않았으면 같은 것을 돌려준다. */
export function paneView(shared: CoreState, pane: Pane): FolderView {
  const base = viewOf(shared, folderOf(pane) ?? shared.home);
  const now = pane.visits[pane.at]!;
  if (!now.order && !now.columns) return base;
  const before = made.get(now);
  if (before?.base === base) return before.view;
  const view: FolderView = { ...base, ...now.order, ...(now.columns && { mode: 'columns' }) };
  made.set(now, { base, view });
  return view;
}

const plainer = new WeakMap<FolderView, FolderView>();

/** 하위 폴더의 파일까지 한꺼번에 보는 중인지 */
export const isFlat = (pane: Pane) => pane.visits[pane.at]!.flat === true;
/** 용량을 살펴보는 중이면 그 방식. 그 안에서 이름으로 찾은 것을 보는 동안에는 없다. */
export const surveyOf = (pane: Pane): Survey | undefined => (pane.found ? undefined : pane.visits[pane.at]!.survey);
/** 폴더를 정리하는 중이면 그 폴더. 이때는 목록 대신 정리한 뒤의 모습이 나와 있다. */
export const tidyOf = (pane: Pane): string | undefined => pane.visits[pane.at]!.tidy;
/** 디스크를 정리하는 중이면 그 디스크. 이때는 목록 대신 지울 수 있는 것이 나와 있다. */
export const cleanOf = (pane: Pane): string | undefined => pane.visits[pane.at]!.clean;
/** 폴더나 디스크를 정리하느라 그곳의 목록이 나와 있지 않은지 */
export const isWorking = (pane: Pane) => tidyOf(pane) !== undefined || cleanOf(pane) !== undefined;
/** 한 폴더가 아니라 여러 폴더에 흩어진 것을 보는 중인지 */
export const isScattered = (pane: Pane) => pane.found !== null || isFlat(pane) || surveyOf(pane)?.largest === true;
const hasShape = (mode: ViewMode) => mode === 'tree' || mode === 'columns';
/** 폴더에 정해 둔 모양이 트리나 단이라도 그렇게 놓지 않는지 */
const isPlain = (pane: Pane) => isScattered(pane) || surveyOf(pane) !== undefined || isWorking(pane);

const ranked = new WeakMap<Order, { own: FolderView; view: FolderView }>();

/** 화면에 나와 있는 보기. 여러 폴더에 흩어진 것은 트리나 단으로 놓지 못하고 자세히 보여 준다. 용량을 살펴볼 때도 그렇다. */
export function viewShown(shared: CoreState, pane: Pane): FolderView {
  const own = paneView(shared, pane);
  const survey = surveyOf(pane);
  if (survey) {
    const before = ranked.get(survey.order);
    if (before?.own === own) return before.view;
    const view: FolderView = { ...own, ...survey.order, mode: 'details' };
    ranked.set(survey.order, { own, view });
    return view;
  }
  if (!isScattered(pane) || !hasShape(own.mode)) return own;
  if (!plainer.has(own)) plainer.set(own, { ...own, mode: 'details' });
  return plainer.get(own)!;
}

/** 이 폴더를 보는 방식을 바꾼다. */
export function changeMode(paneId: string, mode: ViewMode) {
  const pane = state().panes[paneId];
  const here = pane && placeOf(pane);
  if (here?.kind !== 'folder') return;
  // 트리와 단은 폴더를 보여 주는 보기라, 고르면 한꺼번에 보던 것이 풀린다. 용량은 한 가지 보기로만 살펴본다.
  if (hasShape(mode)) showFlat(paneId, false);
  endSurvey(paneId);
  const { visits } = state().panes[paneId]!;
  if (visits.some((item) => item.columns)) {
    change(paneId, { visits: visits.map((item) => (item.columns && samePlace(item.place, here) ? { ...item, columns: undefined } : item)) });
  }
  changeView(here.path, { mode });
  const key = ({ list: 'listMode', icons: 'iconMode' } as const)[familyOf(mode) as 'list' | 'icons'];
  if (key && core().settings[key] !== mode) void changeSettings({ [key]: mode });
}

/** 다른 갈래로 바꾼다. 목록과 아이콘은 그 갈래에서 마지막에 고른 모양으로 돌아간다. */
export function changeFamily(paneId: string, family: Family) {
  const pane = state().panes[paneId];
  if (!pane || familyOf(viewShown(core(), pane).mode) === family) return;
  const { listMode, iconMode } = core().settings;
  changeMode(paneId, family === 'list' ? listMode : family === 'icons' ? iconMode : family);
}

/** 이 폴더에서 바꾼 보기를 지워 다시 위 폴더를 따르게 한다. */
export function resetView(paneId: string) {
  const pane = state().panes[paneId];
  const here = pane && placeOf(pane);
  if (here?.kind !== 'folder') return;
  clearView(here.path);
  const order = orderOf(viewOf(core(), here.path));
  change(paneId, { visits: pane!.visits.map((item) => (samePlace(item.place, here) ? { ...item, order, columns: undefined } : item)) });
}

/** 이것으로 정렬한다. 이미 이것으로 정렬해 두었으면 방향을 뒤집는다. */
export function sortBy(paneId: string, sort: SortKey) {
  const pane = state().panes[paneId];
  if (!pane) return;
  const view = viewShown(core(), pane);
  changeOrder(paneId, { sort, descending: view.sort === sort ? !view.descending : startsDescending(sort) });
}

/** 이 탭에 적어 두고, 다음에 이 폴더를 새로 열 때도 쓴다. 이미 이 폴더를 보던 다른 탭은 그대로다. */
export function changeOrder(paneId: string, wanted: Partial<Order>) {
  const pane = state().panes[paneId];
  if (!pane) return;
  const here = placeOf(pane);
  const order = { ...orderOf(viewShown(core(), pane)), ...wanted };
  const survey = surveyOf(pane);
  if (survey) return change(paneId, { visits: pane.visits.with(pane.at, { ...pane.visits[pane.at]!, survey: { ...survey, order } }) });
  change(paneId, { visits: pane.visits.map((item) => (samePlace(item.place, here) ? { ...item, order } : item)) });
  if (here.kind === 'folder') changeView(here.path, { order });
}

/** 모든 폴더에 같은 보기를 쓰기로 하면 탭에 적어 둔 것도 지운다. */
export function forgetOrders() {
  const plain = (pane: Pane): Pane => ({ ...pane, visits: pane.visits.map((item) => ({ ...item, order: null, columns: undefined })) });
  useTabs.setState({ panes: Object.fromEntries(Object.entries(state().panes).map(([key, pane]) => [key, plain(pane)])) });
}

// ── 묶음 접기 ─────────────────────────────────────────────────

const MAX_SHUT = 300;
/** 폴더가 아닌 곳에서는 묶음의 이름만으로 적는다. */
const shutKey = (dir: string | null, label: string) => `${dir === null ? '' : pathKey(dir)}\n${label}`;

/** 이 폴더에서 접어 둔 묶음의 이름들 */
export function shutIn({ shut }: Pane, dir: string | null): ReadonlySet<string> {
  const start = shutKey(dir, '');
  return new Set(shut.filter((key) => key.startsWith(start)).map((key) => key.slice(start.length)));
}

/** 묶음을 접거나 펼친다. 접은 묶음에서 골라 둔 것은 풀린다. 보이지 않는 것까지 옮기거나 지우면 놀란다. */
export function setShut(paneId: string, dir: string | null, labels: string[], shut: boolean, inside: readonly Entry[] = []) {
  const pane = state().panes[paneId];
  if (!pane) return;
  const keys = new Set(labels.map((label) => shutKey(dir, label)));
  const others = pane.shut.filter((key) => !keys.has(key));
  const hidden = new Set(shut ? inside.map((entry) => entry.path) : []);
  const left = (path: string | null) => (path !== null && hidden.has(path) ? null : path);
  change(paneId, {
    shut: shut ? [...others, ...keys].slice(-MAX_SHUT) : others,
    selected: [...pane.selected].some((path) => hidden.has(path)) ? new Set([...pane.selected].filter((path) => !hidden.has(path))) : pane.selected,
    cursor: left(pane.cursor), anchor: left(pane.anchor),
  });
}

// ── 트리와 단 ─────────────────────────────────────────────────

const NO_PATHS: string[] = [];
const seen = new WeakMap<string[], Map<string, string[]>>();

/** 트리에 펼쳐져 나와 있는 폴더. 위 폴더가 접혀 있으면 그 안에서 펼친 것은 나오지 않는다. */
export function unfolded(pane: Pane): string[] {
  const root = folderOf(pane);
  if (root === null || isPlain(pane) || !pane.open.length || paneView(core(), pane).mode !== 'tree') return NO_PATHS;
  const roots = seen.get(pane.open) ?? new Map<string, string[]>();
  seen.set(pane.open, roots);
  const before = roots.get(root);
  if (before) return before;
  const open = new Set(pane.open.map(pathKey));
  const above = crumbs(root).length;
  const paths = pane.open.filter((path) => {
    const inside = isInside(path, root) ? crumbs(path).slice(above) : [];
    return inside.length > 0 && inside.every((crumb) => open.has(pathKey(crumb.path)));
  });
  roots.set(root, paths);
  return paths;
}

/** 이 폴더 안에 있는 것이 목록에 나와 있는지 */
export const isListed = (pane: Pane, dir: string) =>
  !isScattered(pane) && [folderOf(pane), ...unfolded(pane)].some((path) => path !== null && samePath(path, dir));

const MAX_OPEN = 300;

/** 사용자가 방금 펼친 것. 한 번에 여러 폴더를 펼치면 읽는 대로 하나씩 나오므로 묶어 둔다. */
export interface Opening {
  paths: Set<string>;
  time: number;
}
let opening: Opening = { paths: new Set(), time: 0 };
/** 이 폴더가 방금 펼친 것이면, 함께 펼친 것까지 */
export const openingOf = (path: string): Opening | null =>
  opening.paths.has(path) && performance.now() - opening.time < 3000 ? opening : null;

/** 트리에서 폴더를 그 자리에 펼친다. 다 읽으면 끝난다. 앞서 펼친 것에 이어서 펼치는 것이면 `after`를 준다. */
export async function unfold(paneId: string, paths: string[], after: Opening | null = null): Promise<Opening | undefined> {
  const pane = state().panes[paneId];
  if (!pane || !paths.length) return;
  const before = new Set(unfolded(pane));
  const keys = new Set(paths.map(pathKey));
  let open = [...pane.open.filter((path) => !keys.has(pathKey(path))), ...paths];
  let extra = open.length - MAX_OPEN;
  if (extra > 0) {
    // 오래전에 펼친 것부터 잊되, 나와 있는 것은 그대로 둔다.
    const shown = new Set(unfolded({ ...pane, open }));
    open = open.filter((path) => shown.has(path) || extra-- <= 0);
  }
  const now = after ?? { paths: new Set(), time: 0 };
  for (const path of paths) now.paths.add(path);
  now.time = performance.now();
  opening = now;
  change(paneId, { open });
  // 사용자가 펼친 것이므로 등록한 주소면 접속한다. 안쪽에 먼저 펼쳐 두었던 것도 함께 나온다.
  await Promise.all(unfolded(state().panes[paneId]!).filter((path) => !before.has(path)).map((path) => readDir(path, false, false)));
  return now;
}

/** 트리에서 접는다. `deep`이면 안쪽에서 펼친 것도 모두 접는다. 고른 것이 안에 있었으면 접은 폴더를 고른다. */
export function fold(paneId: string, paths: string[], deep = false) {
  const pane = state().panes[paneId];
  if (!pane) return;
  const tops = [...paths].sort((a, b) => a.length - b.length);
  const over = (path: string) => tops.find((top) => path !== top && isInside(path, top));
  const open = pane.open.filter((path) => !paths.some((top) => samePath(path, top) || (deep && isInside(path, top))));
  const up = (path: string) => over(path) ?? path;
  const hides = [...pane.selected].some(over);
  change(paneId, {
    open, selected: hides ? new Set([...pane.selected].map(up)) : pane.selected,
    cursor: pane.cursor && up(pane.cursor), anchor: pane.anchor && up(pane.anchor),
  });
}

/** 단으로 볼 때 왼쪽부터 나오는 폴더들. 마지막이 보고 있는 폴더다. 단으로 보지 않으면 비어 있다. */
export function lineOf(pane: Pane): string[] {
  const path = folderOf(pane);
  if (path === null || isPlain(pane) || paneView(core(), pane).mode !== 'columns') return NO_PATHS;
  const { columns } = pane.visits[pane.at]!;
  const left = columns && isInside(path, columns) ? columns : startOf(core(), path);
  return crumbs(path).map((crumb) => crumb.path).filter((at) => serverOf(at) === null && isInside(at, left));
}

/** 단으로 볼 때, 하나만 고른 폴더라서 옆 단에 안이 나와 있는지 */
export const isBesides = (pane: Pane, dir: string) =>
  pane.selected.size === 1 && lineOf(pane).length > 0 && [...pane.selected].some((path) => samePath(path, dir));

// ── 선택 ──────────────────────────────────────────────────────

let picks = 0;
/** 지금까지 사용자가 고른 횟수. 일을 시작할 때 적어 두면, 끝났을 때 그 사이에 다른 것을 골랐는지 알 수 있다. */
export const pickCount = () => picks;

export function setSelection(paneId: string, paths: Iterable<string>, cursor?: string | null, anchor?: string | null) {
  picks++;
  selectFor(paneId, paths, cursor, anchor);
}

/** 앱이 대신 고른다. 사용자가 고른 것으로 치지 않는다. */
export function selectFor(paneId: string, paths: Iterable<string>, cursor?: string | null, anchor?: string | null) {
  const pane = state().panes[paneId];
  if (!pane) return;
  const selected = new Set(paths);
  const at = cursor === undefined ? pane.cursor : cursor;
  change(paneId, { selected: selected.size ? selected : NOTHING, cursor: at, anchor: anchor === undefined ? at : anchor });
}

/** 고른 파일을 크게 미리 보거나, 보던 목록으로 돌아간다. */
export const setPreview = (paneId: string, preview: boolean) => change(paneId, { preview });

// ── 찾기 ──────────────────────────────────────────────────────

const UNPICKED = { selected: NOTHING, cursor: null, anchor: null };

export function setQuery(paneId: string, query: string) {
  const pane = state().panes[paneId];
  if (!pane) return;
  // 하위 폴더까지 한꺼번에 보던 중이면 모아 둔 것에서 거른다.
  const searched = Boolean(pane.found?.text);
  if (searched) stopSearch(pane);
  const filters = query.trim() !== '';
  if (filters && !pane.query.trim()) rests.set(paneId, scrollOf(paneId));
  // 거르기를 지우면 그 안에서 고른 것은 그대로 남아, 어디에 있던 것인지 보인다. 하위 폴더에서 찾은 것은 이 목록에 없다.
  const here = folderOf(pane);
  const kept = filters ? [] : [...pane.selected].filter((path) => !searched || (here !== null && samePath(parentOf(path) ?? '', here)));
  const cursor = kept.find((path) => path === pane.cursor) ?? kept[0] ?? null;
  if (searched) scrolls.set(paneId, cursor === null ? restOf(paneId) : 0);
  change(paneId, {
    query, preview: false, ...(cursor === null ? UNPICKED : { selected: new Set(kept), cursor, anchor: cursor }),
    ...(searched && { found: null, motion: 'fade' }),
  });
}

/** 하위 폴더까지 찾는다. 찾는 대로 목록에 더해진다. */
export function searchDeep(paneId: string) {
  const pane = state().panes[paneId];
  const text = pane?.query.trim();
  if (!pane || !text || isFlat(pane) || isWorking(pane) || ['trash', 'network'].includes(placeOf(pane).kind)) return;
  scrolls.set(paneId, 0);
  change(paneId, { ...UNPICKED, motion: 'fade' });
  void gather(paneId, text);
}

/** 보고 있는 폴더를 제자리에서 다른 방식으로 본다. */
function lookAs(pane: Pane, how: Pick<Visit, 'flat' | 'survey'>, more: Partial<Pane> = {}) {
  stopSearch(pane);
  scrolls.set(pane.id, 0);
  const now: Visit = { ...pane.visits[pane.at]!, flat: undefined, survey: undefined, tidy: undefined, clean: undefined, ...how };
  change(pane.id, { visits: pane.visits.with(pane.at, now), query: '', found: null, ...UNPICKED, preview: false, motion: 'fade', ...more });
}

/** 하위 폴더에 든 파일까지 한꺼번에 보거나, 이 폴더만 보는 것으로 돌아간다. */
export function showFlat(paneId: string, flat: boolean) {
  const pane = state().panes[paneId];
  if (pane && folderOf(pane) !== null && isFlat(pane) !== flat) lookAs(pane, { flat: flat || undefined });
}

// ── 용량 살펴보기 ─────────────────────────────────────────────

/** `path`로 가서, 든 것의 크기를 모두 세어 큰 것부터 보여 준다. 세고 있는 곳의 안이면 들어가기만 한다. */
export function openSurvey(paneId: string, path: string) {
  const before = state().panes[paneId];
  if (!before) return;
  go(paneId, folder(path));
  const pane = state().panes[paneId]!;
  if (surveyOf(pane)) return;
  lookAs(pane, { survey: { root: path, order: BIGGEST } }, pane.turn === before.turn ? {} : { motion: pane.motion });
}

/** 폴더별로 보거나, 안쪽까지 뒤져 찾은 큰 파일만 본다. */
export function showLargest(paneId: string, largest: boolean) {
  const pane = state().panes[paneId];
  const survey = pane && surveyOf(pane);
  if (survey && (survey.largest === true) !== largest) lookAs(pane, { survey: { root: survey.root, largest: largest || undefined, order: BIGGEST } });
}

/** 살펴보기를 끝내고 원래 보기로 돌아간다. 고른 것은 그대로다. 뒤로 가도 다시 나오지 않게 지나온 자리에서도 지운다. */
export function endSurvey(paneId: string) {
  const pane = state().panes[paneId];
  const survey = pane?.visits[pane.at]!.survey;
  if (!pane || !survey) return;
  const { selected, cursor, anchor } = pane;
  const visits = pane.visits.map((item) => (item.survey && samePath(item.survey.root, survey.root) ? { ...item, survey: undefined } : item));
  lookAs({ ...pane, visits }, {}, survey.largest ? {} : { selected, cursor, anchor });
}

/** 세지 않는 곳에 들어왔다. 링크를 따라 다른 곳으로 온 때가 그렇다. */
export function leaveSurvey(paneId: string) {
  const pane = state().panes[paneId];
  if (pane) change(paneId, { visits: pane.visits.with(pane.at, { ...pane.visits[pane.at]!, survey: undefined }), motion: 'fade' });
}

// ── 정리하기 ──────────────────────────────────────────────────

/** `path`를 정리하는 화면을 연다. 보던 목록은 지나온 자리에 남아, 뒤로 가면 그대로다. */
function openWork(paneId: string, path: string, work: 'tidy' | 'clean') {
  const before = state().panes[paneId];
  if (!before) return;
  const now = before.visits[before.at]![work];
  if (now !== undefined && samePath(now, path)) return;
  const pane = leave(before);
  const visits = [...pane.visits.slice(0, pane.at + 1), { ...visit(folder(path)), [work]: path }].slice(-MAX_BACK);
  arrive(pane, visits.length - 1, visits, 'forward');
}

/** 폴더를 정리한 모습 */
export const openTidy = (paneId: string, path: string) => openWork(paneId, path, 'tidy');
/** 디스크에서 지울 수 있는 것 */
export const openClean = (paneId: string, disk: string) => openWork(paneId, disk, 'clean');

/**
 * 폴더 정리를 끝낸다. 이미 바꾼 모습으로 되돌아가지 않도록 지나온 자리에서도 모두 지운다.
 * 보던 곳으로 돌아가되, `stays`면 정리한 폴더의 목록을 보여 준다.
 */
export function endTidy(paneId: string, stays = false) {
  const pane = state().panes[paneId];
  const root = pane && tidyOf(pane);
  if (!pane || root === undefined) return;
  const ours = ({ tidy }: Visit) => tidy !== undefined && samePath(tidy, root);
  const before = pane.visits.slice(0, pane.at).filter((item) => !ours(item));
  const after = pane.visits.slice(pane.at + 1).filter((item) => !ours(item));
  const last = before.at(-1);
  const here = last && samePlace(last.place, folder(root)) && !last.survey;
  // 정리한 폴더의 목록에서 왔으면 거기로, 다른 곳에서 왔으면 그 폴더로 들어간 것처럼 이어 간다.
  if (last && (here || !stays)) return arrive(pane, before.length - 1, [...before, ...after], stays ? 'fade' : 'back');
  arrive(pane, before.length, [...before, visit(folder(root)), ...after], 'fade');
}

/** 한꺼번에 보려고 모은 것. 다른 폴더에 다녀오면 새로 모으는 동안 이것을 보여 준다. 수만 개가 들기도 해서 두 곳만 기억한다. */
const gathered = new Map<string, Entry[]>();
const MAX_GATHERED = 2;

/** `text`가 이름에 든 것을 찾는다. 비어 있으면 파일을 모두 모은다. 같은 것을 다시 모을 때는 다 모을 때까지 보던 것을 그대로 둔다. */
async function gather(paneId: string, text: string) {
  const pane = state().panes[paneId]!;
  stopSearch(pane);
  const root = folderOf(pane) ?? core().home;
  const { showHidden } = core().settings;
  const old = pane.found?.text === text ? pane.found : null;
  const id = nextId();
  const before = old ? old.before ?? old.entries : text ? undefined : gathered.get(pathKey(root));
  change(paneId, { found: { id, text, entries: [], scanned: 0, done: false, full: false, before, since: performance.now() } });
  const lost = { entries: [], scanned: 0, done: true, full: false };
  let part = await host.search(id, root, text, showHidden).catch(() => lost);
  // 앞의 것을 늘어놓은 다음에 그다음 것을 받는다. 느린 컴퓨터에서도 일이 밀리지 않는다.
  while (onFound(id, part) && !part.done) part = await host.searchMore(id).catch(() => lost);
  if (!part.done) return void host.cancel(id);
  const found = state().panes[paneId]?.found;
  if (text || part === lost || found?.id !== id) return;
  gathered.delete(pathKey(root));
  gathered.set(pathKey(root), found.entries);
  if (gathered.size > MAX_GATHERED) gathered.delete(gathered.keys().next().value!);
}

/** 찾은 것이나 한꺼번에 보는 것을 새로 모은다. */
export function gatherAgain(paneId: string) {
  const pane = state().panes[paneId];
  if (pane && (pane.found || isFlat(pane))) void gather(paneId, pane.found?.text ?? '');
}

const waiting = new Set<string>();

/** 한꺼번에 보고 있는 폴더의 안이 바뀌었다. 오래 걸리는 곳일수록 뜸하게, 화면에 나와 있을 때 다시 모은다. */
export function onInsideChanged(dirs: string[]) {
  for (const root of gathered.keys()) if (dirs.some((dir) => isInside(pathKey(dir), root))) gathered.delete(root);
  for (const pane of Object.values(state().panes)) {
    const { id, found } = pane;
    const root = folderOf(pane);
    if (!found || found.text || root === null || waiting.has(id) || !dirs.some((dir) => samePath(dir, root))) continue;
    waiting.add(id);
    setTimeout(() => {
      waiting.delete(id);
      const now = state().panes[id]?.found;
      if (now && !now.text) change(id, { found: { ...now, stale: true } });
    }, 200 + 5 * (found.took ?? 0));
  }
}

/** 새로 찾은 것을 더한다. 그사이 그만두었거나 다른 것을 찾고 있으면 거짓을 돌려준다. */
function onFound(from: number, { entries: more, ...progress }: SearchProgress): boolean {
  const pane = Object.values(state().panes).find((other) => other.found?.id === from);
  if (!pane?.found || pane.found.done) return false;
  const { before, since } = pane.found;
  const entries = pane.found.entries.concat(more);
  change(pane.id, {
    found: progress.done
      ? { ...pane.found, ...progress, entries: before ? reconcile(before, entries) : entries, before: undefined, took: performance.now() - since }
      : { ...pane.found, ...progress, entries },
  });
  return true;
}

export function cancelSearch(paneId: string) {
  const pane = state().panes[paneId];
  stopSearch(pane);
  if (pane?.found) change(paneId, { found: { ...pane.found, done: true } });
}

function stopSearch(pane: Pane | undefined) {
  if (pane?.found && !pane.found.done) void host.cancel(pane.found.id);
}

/** 찾은 결과에서 지운 것을 뺀다. */
export function dropFound(gone: string[]) {
  if (!gone.length) return;
  const keys = new Set(gone.map(pathKey));
  const left = (entries: Entry[]) => entries.filter((entry) => !keys.has(pathKey(entry.path)));
  for (const [root, entries] of gathered) gathered.set(root, left(entries));
  for (const { id, found } of Object.values(state().panes)) {
    if (found) change(id, { found: { ...found, entries: left(found.entries), before: found.before && left(found.before) } });
  }
}
