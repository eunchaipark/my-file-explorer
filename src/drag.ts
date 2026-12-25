/**
 * 끌어 옮기기. 파일, 폴더, 즐겨찾기, 탭이 모두 같은 길을 지난다.
 *
 * 창 안에서는 포인터를 직접 따라가고, 파일이 창을 벗어나면 Windows의 끌어 놓기로 넘긴다.
 * 다른 프로그램에서 끌어 온 것은 Tauri가 알려 주며, 놓을 자리는 똑같이 정한다.
 */

import type { PointerEvent as ReactPointerEvent } from 'react';
import { create } from 'zustand';
import * as act from './actions';
import type { Connection, Favorite, Modifiers } from './bindings/core';
import { appWindow, host } from './lib/host';
import type { Icon } from './lib/icons';
import { FOLDER, kindOf } from './lib/kinds';
import { still } from './lib/motion';
import { isInside, nameOf, parentOf } from './lib/paths';
import { openDropMenu } from './menus';
import { core, isRemote, placeName } from './state/core';
import * as tabs from './state/tabs';
import { report } from './state/ui';
import { sendRows } from './tidy';

export type Payload =
  /** `shelf`이면 모아 둔 것을 통째로 끄는 것이다. */
  | { kind: 'files'; paths: string[]; allFolders: boolean; name: string; icon: Icon; byRight: boolean; shelf?: boolean }
  | { kind: 'place'; place: tabs.Place; name: string; icon: Icon; favorite?: Favorite; connection?: Connection }
  | { kind: 'tab'; id: string; name: string; icon: Icon }
  /** 폴더 정리에서 다른 폴더로 보내려는 것. `paths`는 `root`에서부터의 자리다. */
  | { kind: 'tidy'; root: string; paths: string[]; name: string; icon: Icon };

interface Drag {
  payload: Payload | null;
  /** 놓으면 어떻게 되는지. ‘3개 이동 · 사진 원본’ */
  label: string;
  /** 놓으면 탭 줄의 여기에 새 탭이 생긴다. */
  stripAt: number | null;
  /** 즐겨찾기에서 끼워 넣을 자리 */
  favoriteAt: number | null;
  /** 연결한 주소 사이에서 끼워 넣을 자리 */
  connectionAt: number | null;
  /** 나란히 보기로 놓을 자리 위에 있는지 */
  split: boolean;
  /** 창 밖에 있는지. 그때는 작은 창이 포인터를 따라다닌다. */
  outside: boolean;
}

const IDLE: Drag = { payload: null, label: '', stripAt: null, favoriteAt: null, connectionAt: null, split: false, outside: false };

export const useDrag = create<Drag>()(() => IDLE);

type Target =
  /** `lit`은 짙게 할 것. 트리에서는 폴더와 그 안의 것이 함께 짙어진다. */
  | { kind: 'folder'; path: string; name: string | null; element: Element; lit?: Element[]; open: (() => void) | null }
  | { kind: 'trash'; element: Element }
  /** 아래에 나오는, 모아 둘 자리 */
  | { kind: 'shelf'; element: Element }
  /** 탭 줄의 `at`번째 자리. 머무르면 그 자리에 있는 탭(`over`)이 열린다. */
  | { kind: 'strip'; at: number; over?: { element: Element; open: () => void } }
  | { kind: 'window'; element: Element }
  | { kind: 'favorite'; at: number }
  | { kind: 'connection'; at: number }
  | { kind: 'split' }
  /** 정리한 뒤의 폴더 */
  | { kind: 'tidy'; key: string; name: string; element: Element };

type Action = 'move' | 'copy' | 'link' | 'menu';

/** 끄는 동안의 자리. 화면을 다시 그리지 않고 표시만 움직인다. */
let point = { x: 0, y: 0 };
let keys: Pick<Modifiers, 'ctrl' | 'shift' | 'alt'> = { ctrl: false, shift: false, alt: false };
let target: Target | null = null;
let label: HTMLElement | null = null;

export function setLabelElement(element: HTMLElement | null) {
  label = element;
  placeLabel();
}

/** 글자가 바뀌면 너비도 달라지므로 그때에도 부른다. */
export function placeLabel() {
  if (!label) return;
  // 창의 오른쪽 끝에서는 더 나가지 않고 멈춘다. 아래 끝에서는 포인터를 가리지 않게 위에 둔다.
  const { offsetWidth: width, offsetHeight: height } = label;
  const x = Math.min(point.x + 14, window.innerWidth - width - 4);
  const y = point.y + 18 + height > window.innerHeight ? point.y - 8 - height : point.y + 18;
  label.style.transform = `translate(${Math.max(0, x)}px, ${Math.max(0, y)}px)`;
}

// ── 놓을 자리 ─────────────────────────────────────────────────

/** 탭 줄의 이 자리에 끼워 넣으면 몇 번째가 되는지. 끌고 있는 탭의 자리를 바꾸는 것이면(`moves`) 그 탭은 빼고 센다. */
export function stripIndex(x: number, moves = false): number {
  const strip = document.querySelector('.tabs')!;
  const all = [...strip.querySelectorAll<HTMLElement>(moves ? '.tab:not([data-dragging])' : '.tab')];
  // 자리를 옮기며 미끄러지는 중이어도 다 옮긴 자리로 셈한다.
  const inside = x - strip.getBoundingClientRect().left + strip.scrollLeft;
  const at = all.findIndex((element) => inside < element.offsetLeft + element.offsetWidth / 2);
  return at < 0 ? all.length : at;
}

/** 새 탭이 들어갈 자리. 고정한 탭 사이에는 넣지 않는다. */
const newTabAt = (x: number) => Math.max(stripIndex(x), tabs.useTabs.getState().tabs.filter((tab) => tab.pinned).length);

function targetAt(payload: Payload, x: number, y: number): Target | null {
  const element = document.elementFromPoint(x, y);
  const closest = (name: string) => element?.closest(`[data-drop-${name}]`) ?? null;
  const value = (found: Element, name: string) => found.getAttribute(`data-drop-${name}`)!;

  if (payload.kind === 'tab') {
    // 탭 줄은 창의 맨 위 한 줄 전체다. 다른 창에서 끌어 온 탭도 그렇게 받는다.
    const strip = document.querySelector('[data-drop-strip]')!.getBoundingClientRect();
    if (y < strip.bottom) return { kind: 'strip', at: keys.ctrl ? newTabAt(x) : stripIndex(x, true) };
    const main = closest('main')?.getBoundingClientRect();
    return main && x > main.right - main.width * 0.3 ? { kind: 'split' } : null;
  }

  if (payload.kind === 'tidy') {
    const place = closest('tidy');
    const same = place?.closest<HTMLElement>('[data-tidy]')?.dataset.tidy === payload.root;
    return place && same ? { kind: 'tidy', key: value(place, 'tidy'), name: value(place, 'name'), element: place } : null;
  }

  const over = closest('connection');
  if (over && payload.kind === 'place' && payload.connection) {
    const box = over.getBoundingClientRect();
    const index = Number(value(over, 'connection'));
    return { kind: 'connection', at: y < box.top + box.height / 2 ? index : index + 1 };
  }

  const favorite = closest('favorite');
  const list = closest('favorites');
  const canRegister = payload.kind === 'files' ? payload.allFolders : payload.place.kind === 'folder';
  if (canRegister && (favorite || list)) {
    const count = core().favorites.length;
    if (!favorite) return { kind: 'favorite', at: count };
    const box = favorite.getBoundingClientRect();
    const [index, part] = [Number(value(favorite, 'favorite')), (y - box.top) / box.height];
    // 가운데에 놓으면 그 폴더 안으로, 가장자리에 놓으면 그 사이에 등록한다.
    if (payload.kind === 'place') return { kind: 'favorite', at: part < 0.5 ? index : index + 1 };
    if (part < 0.25) return { kind: 'favorite', at: index };
    if (part > 0.75) return { kind: 'favorite', at: index + 1 };
  }

  if (payload.kind === 'place') return closest('strip') ? { kind: 'strip', at: newTabAt(x) } : null;

  const away = closest('window');
  if (away) return { kind: 'window', element: away };
  const trash = closest('trash');
  if (trash) return { kind: 'trash', element: trash };
  const shelf = closest('shelf');
  if (shelf) return { kind: 'shelf', element: shelf };
  const tab = closest('tab');
  if (tab) {
    const id = value(tab, 'tab');
    const pane = tabs.useTabs.getState().tabs.find((other) => other.id === id);
    const path = pane && tabs.folderOf(tabs.tabPane(pane));
    const over = { element: tab, open: () => tabs.activateTab(id) };
    if (payload.allFolders) {
      // 가운데에 놓으면 그 탭이 보던 폴더로 들어가고, 가장자리에 놓으면 그 사이에 새 탭으로 열린다.
      const box = tab.getBoundingClientRect();
      const part = (x - box.left) / box.width;
      if (part < 0.25 || part > 0.75) return { kind: 'strip', at: newTabAt(x) };
      // 넣을 수 없는 탭이면 가운데에 놓아도 새 탭이다. 폴더를 보고 있던 탭으로 끌어 올리는 때가 그렇다.
      if (!path || !actionFor(payload, path)) return { kind: 'strip', at: newTabAt(x), over };
    }
    return { kind: 'folder', path: path ?? '', name: null, ...over };
  }
  if (closest('strip')) return payload.shelf ? null : { kind: 'strip', at: newTabAt(x) };
  const dir = closest('dir');
  if (dir) {
    const path = value(dir, 'dir');
    const list = dir.closest<HTMLElement>('.list');
    const pane = dir.closest('[data-pane]')?.getAttribute('data-pane') ?? tabs.activePane().id;
    const found = { kind: 'folder' as const, path, name: dir.getAttribute('data-drop-name'), element: dir };
    if (dir.hasAttribute('data-pane-body')) return { ...found, open: null };
    if (list?.dataset.mode !== 'tree') return { ...found, open: () => tabs.go(pane, tabs.folder(path), [], true) };
    const inside = dir.hasAttribute('data-drop-beside');
    const lit = [...list.querySelectorAll('.row[data-drop-dir]')].filter((row) => isInside(value(row, 'dir'), path));
    return { ...found, lit, open: inside ? null : () => spring(pane, path) };
  }
  return null;
}

/** 끌고 있는 동안 저절로 펼쳐진 폴더 */
let sprung: { pane: string; path: string }[] = [];

function spring(pane: string, path: string) {
  if (tabs.unfolded(tabs.useTabs.getState().panes[pane]!).includes(path)) return;
  sprung.push({ pane, path });
  void tabs.unfold(pane, [path]);
}

/** 지나가다 펼쳐진 폴더는 다시 접는다. 파일을 넣은 곳(`into`)은 그대로 펼쳐 둔다. */
function springBack(into: string | null) {
  for (const { pane, path } of sprung) if (into === null || !isInside(into, path)) tabs.fold(pane, [path]);
  sprung = [];
}

function actionFor(payload: Payload & { kind: 'files' }, dir: string): Action | null {
  if (payload.byRight) return 'menu';
  if (keys.alt || (keys.ctrl && keys.shift)) return 'link';
  const mode = keys.ctrl ? 'copy' : keys.shift ? 'move' : act.defaultMode(payload.paths, dir);
  return act.canDrop(payload.paths, dir, mode) ? mode : null;
}

const VERB: Record<Action, string> = { move: '이동', copy: '복사', link: '바로 가기', menu: '놓기' };

// ── 끄는 동안 ─────────────────────────────────────────────────

const HOVER_MS = 700;
let hover = 0;
let hovered: Element | null = null;

function update(x: number, y: number) {
  const { payload } = useDrag.getState();
  if (!payload) return;
  point = { x, y };
  let next = targetAt(payload, x, y);
  const opens = next?.kind === 'folder' ? next : next?.kind === 'strip' ? next.over : null;

  // 놓을 수 없는 탭이나 폴더라도 머무르면 열린다.
  if ((opens?.element ?? null) !== hovered) {
    clearTimeout(hover);
    hovered = opens?.element ?? null;
    if (opens?.open) hover = window.setTimeout(opens.open, HOVER_MS);
  }

  let text = payload.name;
  if (payload.kind === 'files') {
    const count = `${payload.paths.length}개`;
    if (payload.paths.length > 1 && !payload.shelf) text = `${count} 선택`;
    if (next?.kind === 'folder') {
      const action = next.path ? actionFor(payload, next.path) : null;
      if (action) text = `${count} ${VERB[action]} · ${next.name ?? placeName(core(), next.path)}`;
      else next = null;
    } else if (next?.kind === 'trash') text = `${count} ${payload.paths.some(isRemote) ? '삭제' : '휴지통으로 이동'}`;
    else if (next?.kind === 'shelf') text = `${count} 모아 두기`;
  }
  if (payload.kind === 'tidy') {
    if (payload.paths.length > 1) text = `${payload.paths.length}개 선택`;
    if (next?.kind === 'tidy') text = `${payload.paths.length}개 넣기 · ${next.name}`;
  }
  if (next?.kind === 'favorite' && !(payload.kind === 'place' && payload.favorite)) text = '즐겨찾기에 등록';
  if (next?.kind === 'window') text = '새 창으로 열기';
  const stripAt = next?.kind === 'strip' && (payload.kind !== 'tab' || keys.ctrl) ? next.at : null;
  if (stripAt !== null) {
    text = payload.kind === 'tab' ? `복제 · ${payload.name}`
      : payload.kind === 'files' && !payload.allFolders ? '새 탭에서 위치 열기' : '새 탭으로 열기';
  }

  highlight(next);
  useDrag.setState({
    label: text,
    stripAt,
    favoriteAt: next?.kind === 'favorite' ? next.at : null,
    connectionAt: next?.kind === 'connection' ? next.at : null,
    split: next?.kind === 'split',
    outside: false,
  });
  placeLabel();
}

let lit: Element[] = [];

function highlight(next: Target | null) {
  const after = !next || !('element' in next) ? [] : next.kind === 'folder' && next.lit ? next.lit : [next.element];
  for (const element of lit) if (!after.includes(element)) element.removeAttribute('data-over');
  for (const element of after) element.setAttribute('data-over', '');
  lit = after;
  target = next;
}

/** 창 밖에 놓으면 새 창이 되는 것 */
const goesOut = (payload: Payload): payload is Payload & { kind: 'place' | 'tab' } => payload.kind === 'place' || payload.kind === 'tab';

const NEAR = 48;
/** 어느 끝에 가까운 만큼. 양쪽에서 모두 멀면 0 */
const past = (at: number, from: number, to: number) => (at < from + NEAR ? at - from - NEAR : at > to - NEAR ? at - to + NEAR : 0);

/** 목록의 위아래 끝에 가까이 가면 저절로 움직인다. 단과 탭 줄은 옆으로 움직인다. */
function scrollNearEdge() {
  if (!useDrag.getState().payload) return;
  const under = document.elementFromPoint(point.x, point.y);
  const [list, line] = [under?.closest('[data-scroll]'), under?.closest('.steps, .tabs')];
  const [tall, wide] = [list?.getBoundingClientRect(), line?.getBoundingClientRect()];
  const [down, along] = [tall ? past(point.y, tall.top, tall.bottom) : 0, wide ? past(point.x, wide.left, wide.right) : 0];
  if (down) list!.scrollTop += down / 4;
  if (along) line!.scrollLeft += along / 4;
  if (down || along) update(point.x, point.y);
  requestAnimationFrame(scrollNearEdge);
}

function begin(payload: Payload, x: number, y: number) {
  useDrag.setState({ ...IDLE, payload, label: payload.name });
  if (goesOut(payload)) ghost.ask(payload.name, false);
  update(x, y);
  requestAnimationFrame(scrollNearEdge);
}

function end(into: string | null = null) {
  clearTimeout(hover);
  hovered = null;
  highlight(null);
  useDrag.setState(IDLE);
  springBack(into);
}

function drop() {
  const { payload } = useDrag.getState();
  const [to, at] = [target, point];
  end(to?.kind === 'folder' ? to.path : null);
  if (!payload || !to) return;
  switch (payload.kind) {
    case 'files':
      return dropFiles(payload, to, at);
    case 'place':
      if (to.kind === 'strip') tabs.openTab(payload.place, { index: to.at });
      if (to.kind === 'favorite') dropFavorite(payload, to.at);
      if (to.kind === 'connection') reorder(core().connections, payload.connection!, to.at, host.moveConnection);
      return;
    case 'tab':
      if (to.kind === 'split') tabs.splitWithTab(payload.id);
      if (to.kind === 'strip' && keys.ctrl) tabs.duplicateTab(payload.id, to.at);
      return;
    case 'tidy':
      if (to.kind === 'tidy') sendRows(payload.root, payload.paths, to.key);
  }
}

function dropFiles(payload: Payload & { kind: 'files' }, to: Target, at: { x: number; y: number }) {
  const { paths } = payload;
  switch (to.kind) {
    case 'folder': {
      const action = actionFor(payload, to.path);
      if (action === 'menu') openDropMenu(paths, to.path, at);
      else if (action === 'link') void act.makeLinks(paths, to.path);
      else if (action && payload.shelf) act.sendShelf(action, to.path);
      else if (action) act.transfer(action, paths, to.path);
      return;
    }
    case 'trash':
      return act.trashFiles(paths);
    case 'shelf':
      return void act.shelve(paths);
    case 'favorite':
      paths.forEach((path, i) => void act.addFavorite(path, to.at + i));
      return;
    case 'window':
      for (const path of paths) void act.openWindow(tabs.folder(path));
      return;
    case 'strip': {
      if (payload.allFolders) return paths.forEach((path, i) => void tabs.openTab(tabs.folder(path), { index: to.at + i }));
      // 파일은 들어 있는 폴더를 열고 그 파일을 고른다.
      const dir = parentOf(paths[0]!);
      if (dir) tabs.openTab(tabs.folder(dir), { index: to.at, select: paths.filter((path) => parentOf(path) === dir) });
    }
  }
}

function dropFavorite(payload: Payload & { kind: 'place' }, at: number) {
  if (!payload.favorite) {
    if (payload.place.kind === 'folder') void act.addFavorite(payload.place.path, at);
    return;
  }
  reorder(core().favorites, payload.favorite, at, host.moveFavorite);
}

/** 사이드바의 `at`번째 앞으로 옮긴다. */
function reorder<T extends { id: number }>(all: T[], { id }: T, at: number, move: (id: number, to: number) => Promise<void>) {
  const from = all.findIndex((item) => item.id === id);
  const to = from < at ? at - 1 : at;
  if (from !== to) void move(id, to).catch(report);
}

// ── 창 안에서 끌기 ────────────────────────────────────────────

const START_AFTER = 5;
let dragged = false;

/** 방금 끝난 것이 끌기였는지. 그랬다면 뒤따라오는 클릭과 우클릭 메뉴는 없던 일로 한다. */
export const wasDrag = () => dragged;
/** 새로 누른 것은 앞의 끌기와 상관없다. */
export const forgetDrag = () => void (dragged = false);

/** 누른 채 조금 움직이면 끌기를 시작한다. `payload`는 그때 가서 만든다. */
export function watchDrag(event: ReactPointerEvent, payload: () => Payload | null) {
  if (event.pointerType === 'touch') return;
  const { pointerId, clientX, clientY } = event;
  const root = document.documentElement;
  let started = false;
  let outside = false;
  let frontTab = '';
  /** 끌기 시작한 탭의 원래 자리 */
  let home = 0;

  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (e.buttons === 0) return quit();
    keys = { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey };
    if (!started) {
      if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < START_AFTER) return;
      const made = payload();
      if (!made) return stop();
      started = dragged = true;
      const { tabs: all, active } = tabs.useTabs.getState();
      frontTab = active;
      if (made.kind === 'tab') home = all.findIndex((tab) => tab.id === made.id);
      root.setPointerCapture(pointerId);
      begin(made, e.clientX, e.clientY);
    }
    const now = useDrag.getState().payload;
    if (!now) return quit();
    const inside = e.clientX >= 0 && e.clientY >= 0 && e.clientX < window.innerWidth && e.clientY < window.innerHeight;
    if (!inside && now.kind === 'files') {
      if (!core().onWindows) return;
      stop();
      end();
      void host.dragOut(now.paths).catch(report);
      return;
    }
    if (inside) {
      if (outside) void ghost.hide();
      update(e.clientX, e.clientY);
      if (now.kind === 'tab') followTab(now.id);
    } else {
      point = { x: e.clientX, y: e.clientY };
      highlight(null);
      useDrag.setState({ stripAt: null, favoriteAt: null, connectionAt: null, split: false, outside: true });
      if (goesOut(now)) ghost.ask(now.name, true);
    }
    outside = !inside;
  };

  /** 탭 줄 안에서는 바로 자리를 바꾸고, 벗어나면 뒤에 있던 탭을 보여 준다. Ctrl을 누르면 하나 더 여는 것이라 제자리에 둔다. */
  const followTab = (id: string) => {
    if (target?.kind === 'strip') {
      tabs.moveTab(id, keys.ctrl ? home : target.at);
      tabs.activateTab(id);
    } else {
      const { tabs: all, active } = tabs.useTabs.getState();
      if (active === id && all.length > 1) {
        const index = all.findIndex((tab) => tab.id === id);
        const before = frontTab !== id && all.some((tab) => tab.id === frontTab) ? frontTab : null;
        tabs.activateTab(before ?? (all[index + 1] ?? all[index - 1])!.id);
      }
    }
  };

  const up = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    stop();
    if (!started) return;
    const now = useDrag.getState().payload;
    if (outside && now && goesOut(now)) {
      end();
      void dropOutside(now);
    } else drop();
  };
  const key = (e: KeyboardEvent) => {
    if (!started) return;
    e.preventDefault();
    e.stopPropagation();
    const now = useDrag.getState().payload;
    if (e.type === 'keydown' && e.key === 'Escape') {
      quit();
      if (now?.kind === 'tab') {
        tabs.moveTab(now.id, home);
        tabs.activateTab(now.id);
      }
      return;
    }
    keys = { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey };
    if (outside) return;
    update(point.x, point.y);
    if (now?.kind === 'tab') followTab(now.id);
  };
  const cancelled = (e: PointerEvent) => {
    if (e.pointerId === pointerId) quit();
  };
  const quit = () => {
    stop();
    if (started) end();
    void ghost.hide();
  };
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancelled);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('keyup', key, true);
    if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
    // 뒤따라오는 클릭과 우클릭 메뉴가 지나간 다음에 지운다.
    if (started) setTimeout(() => (dragged = false), 50);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancelled);
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
}

async function dropOutside(payload: Payload & { kind: 'tab' | 'place' }) {
  // Ctrl을 누르고 놓았으면 원래 탭은 그대로 둔다.
  const copies = keys.ctrl;
  try {
    await ghost.leave();
    if (payload.kind === 'place') {
      await host.dropTab(tabs.tabFor(payload.place), false, still());
      return;
    }
    const all = tabs.useTabs.getState().tabs;
    const tab = all.find((other) => other.id === payload.id);
    if (tab && (await host.dropTab(tabs.saveTab(tab), all.length === 1 && !copies, still())) === 'left' && !copies) tabs.removeTab(tab.id, false);
  } catch (error) {
    report(error);
    void host.dragTabEnd().catch(() => {});
  }
}

/** 창 밖에서 포인터를 따라다니는 작은 창. 앞의 부탁이 끝나기 전에는 모아 두었다가 한 번만 더 부탁한다. */
const ghost = {
  shown: false,
  again: false,
  busy: null as Promise<void> | null,
  ask(name: string, outside: boolean) {
    ghost.shown ||= outside;
    ghost.again = ghost.busy !== null;
    ghost.busy ??= host.dragTab(name, outside).catch(() => {}).finally(() => {
      ghost.busy = null;
      if (ghost.again && ghost.shown) ghost.ask(name, true);
    });
  },
  async hide() {
    if (!ghost.shown) return;
    await ghost.leave();
    if (!ghost.shown) await host.dragTabEnd().catch(() => {});
  },
  /** 놓을 때 부른다. 작은 창은 그 자리에서 새 창으로 커진 다음에 사라진다. */
  async leave() {
    ghost.shown = false;
    await ghost.busy;
  },
};

// ── 다른 프로그램에서 끌어 온 파일 ────────────────────────────

/** 바깥에서 끄는 동안에는 이 창에 키보드가 오지 않아 눌린 키를 물어본다. */
export async function listenOutsideDrops() {
  let asking = false;
  let byRight = false;
  const askKeys = async () => {
    if (asking) return;
    asking = true;
    const now = await host.modifiers().catch(() => null);
    asking = false;
    const { payload } = useDrag.getState();
    if (!now || payload?.kind !== 'files') return;
    keys = now;
    byRight ||= now.rightButton;
    if (byRight !== payload.byRight) useDrag.setState({ payload: { ...payload, byRight } });
    update(point.x, point.y);
  };
  await appWindow.onDragDropEvent(async ({ payload: event }) => {
    const at = (position: { x: number; y: number }) =>
      [position.x / window.devicePixelRatio, position.y / window.devicePixelRatio] as const;
    switch (event.type) {
      case 'enter': {
        byRight = false;
        const { paths } = event;
        if (!paths.length) return;
        const name = nameOf(paths[0]!);
        begin({ kind: 'files', paths, allFolders: false, name, icon: kindOf({ name, isDir: false }).icon, byRight }, ...at(event.position));
        void askKeys();
        const entries = await Promise.all(paths.slice(0, 20).map((path) => host.entry(path).catch(() => null)));
        const { payload } = useDrag.getState();
        if (payload?.kind !== 'files' || payload.paths !== paths) return;
        const allFolders = entries.every((entry) => entry?.isDir);
        useDrag.setState({ payload: { ...payload, allFolders, icon: entries[0]?.isDir ? FOLDER.icon : payload.icon } });
        return;
      }
      case 'over':
        update(...at(event.position));
        return void askKeys();
      case 'drop':
        update(...at(event.position));
        return drop();
      case 'leave':
        return end();
    }
  });
}
