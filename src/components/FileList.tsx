import { ChevronRight, ChevronsDownUp, ChevronsUpDown, ListChecks } from 'lucide-react';
import {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type RefObject,
} from 'react';
import * as act from '../actions';
import type { Entry, FolderView, SortKey, ViewMode } from '../bindings/core';
import { wasDrag, watchDrag } from '../drag';
import type { Sight } from '../lib/anchor';
import { glide } from '../lib/glide';
import { jamo, startsWith } from '../lib/hangul';
import { kindOf } from '../lib/kinds';
import { boxOf, EDGE, frameOf, inArea, layOut, stepFrom, stripOf, stripSize, type Box, type Layout, type Strip } from '../lib/layout';
import { fontOf } from '../lib/measure';
import { MOVE, usePassing, useSoftChange } from '../lib/motion';
import { outermost, pathKey } from '../lib/paths';
import { count } from '../lib/format';
import { shutGroups, type Group } from '../lib/sort';
import { above, type Unfolded } from '../lib/unfold';
import { askAbout } from '../menus';
import { useCore } from '../state/core';
import { grow, useScale } from '../state/scale';
import { registerList, type ShownList } from '../state/shown';
import {
  focusPane, folder, go, isShown, openTab, placeOf, rememberScroll, scrollOf, setSelection, setShut, shutIn, unfolded, unselect, useTabs,
  type Pane,
} from '../state/tabs';
import { closeMenu, openMenu, useUi, type At } from '../state/ui';
import { ColumnHeader } from './ColumnHeader';
import { useDockRoom } from './Dock';
import { FileRow, type LabelFit, type ListColumn } from './FileRow';
import { takeLeft, useAnchor, type Pointed } from './useAnchor';
import { useCurtain } from './useCurtain';
import { scrollToSee, useInView, type Long, type Look } from './useInView';
import { useRoom } from './useSize';

export interface FileListProps {
  pane: Pane;
  groups: Group[];
  view: FolderView;
  /** 트리로 볼 때, 줄마다 어디에 있는지 */
  tree?: Unfolded;
  /** 무엇을 펼쳐 두었는지. 달라지면 아래에 있던 것이 밀려 내려가거나 올라온다. */
  open?: string;
  columns: ListColumn[];
  /** 단으로 볼 때, 이 목록이 맡은 단. `current`는 보고 있는 폴더, `through`는 오른쪽 단으로 이어진 폴더다. */
  step?: { current: boolean; through: string | null; name: string };
  /** 파일을 빈 곳에 놓으면 들어갈 폴더 */
  dir: string | null;
  /** 목록을 다 읽어서, 이제부터 바뀌는 것은 파일이 옮겨진 것이라는 뜻 */
  ready: boolean;
  /** 위쪽 막대 아래에 한 줄이 더 있는지 */
  banner?: boolean;
  /** 열 제목. 나란히 본 좁은 칸에서는 없다. */
  onSort?: (key: SortKey) => void;
  onResize?: (key: SortKey, width: number) => void;
  onOpen: (entries: Entry[]) => void;
  onMenu: (at: At) => void;
  onHeaderMenu?: (at: At) => void;
}

/** 자리가 모자라면 종류부터 숨기고 이름, 날짜, 크기를 남긴다. 그래도 모자라면 날짜를 좁힌다. */
function fitColumns(columns: ListColumn[], room: number, scale: number): ListColumn[] {
  const nameWidth = (list: ListColumn[]) => room - 48 - list.reduce((sum, column) => sum + column.width * scale, 0);
  let list = columns;
  for (const [key, wanted] of [['kind', 240], ['where', 240], ['created', 240]] as const) {
    if (nameWidth(list) < wanted * scale) list = list.filter((column) => column.key !== key);
  }
  if (nameWidth(list) < 220 * scale) {
    list = list.map((column) => (column.width > 100 ? { ...column, width: 100 } : column));
  }
  for (const key of ['size', 'modified', 'created', 'where'] as const) {
    if (nameWidth(list) < 120 * scale) list = list.filter((column) => column.key !== key || column.share);
  }
  // 용량을 볼 때는 크기를 끝까지 남긴다. 막대부터 뺀다.
  if (nameWidth(list) < 120 * scale) list = list.map((column) => (column.share ? { ...column, width: 72, share: undefined } : column));
  return list;
}

/** 너비가 바뀌는 동안에도 열이 그대로면 앞의 것을 준다. 새것을 주면 줄마다 다시 그린다. */
function useFitted(columns: ListColumn[], room: number, scale: number): ListColumn[] {
  const last = useRef(columns);
  const now = useMemo(() => fitColumns(columns, room, scale), [columns, room, scale]);
  const same = last.current.length === now.length
    && now.every((one, i) => (['key', 'label', 'width', 'text', 'share'] as const).every((part) => one[part] === last.current[i]![part]));
  if (!same) last.current = now;
  return last.current;
}

/**
 * 아이콘 아래에 이름을 적을 자리. 칸마다 재지 않고 목록의 너비로 안다.
 * 패널이 나오는 동안처럼 너비가 이어서 바뀔 때는, 멈춘 다음에 한 번만 이름을 다시 맞춘다.
 */
function useLabelFit(cell: number, shape: string, scale: number): LabelFit {
  const [settled, setSettled] = useState({ cell, shape });
  const now = settled.shape === shape && settled.cell > 0 ? settled.cell : cell;
  useEffect(() => {
    if (settled.cell === cell && settled.shape === shape) return;
    const timer = setTimeout(() => setSettled({ cell, shape }), 120);
    return () => clearTimeout(timer);
  }, [cell, shape, settled]);
  const font = useMemo(() => fontOf(document.body), [scale]);
  return useMemo(() => ({ room: now - 16, font }), [now, font]);
}

/**
 * 파일이 옮겨져 빠진 자리를 아래 줄이 메우는 동안만 참이다. 폴더를 옮기거나 정렬을 바꿀 때는 움직이지 않는다.
 * `covered`는 펼치고 접는 움직임이 그 위를 덮고 있는지다.
 */
function useSettling(entries: Entry[], shape: string, ready: boolean, covered: boolean): boolean {
  const last = useRef({ entries, shape, ready, until: 0 });
  const [, redraw] = useState(0);
  if (last.current.entries !== entries) {
    const { shape: before, ready: settled, until } = last.current;
    const moves = settled && before === shape;
    last.current = { entries, shape, ready, until: covered ? 0 : moves ? performance.now() + MOVE + 40 : until };
  } else {
    last.current.shape = shape;
    last.current.ready = ready;
  }
  const on = last.current.until > performance.now();
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => redraw((n) => n + 1), MOVE + 60);
    return () => clearTimeout(timer);
  });
  return on;
}

/** 지웠거나 옮겨 간 것을 고른 것에서 빼고, 가리키던 것이 없어졌으면 그 자리에 와 있는 것의 차례를 알아 둔다. */
function useGap(paneId: string | null, entries: Entry[], indexOf: ReadonlyMap<string, number>): RefObject<number> {
  const gap = useRef(-1);
  const last = useRef({ entries, indexOf });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { entries, indexOf };
    const cursor = paneId === null ? null : (useTabs.getState().panes[paneId]?.cursor ?? null);
    if (before.indexOf === indexOf || paneId === null) return;
    unselect(paneId, (path) => before.indexOf.has(path) && !indexOf.has(path));
    let at = cursor === null || indexOf.has(cursor) ? -1 : (before.indexOf.get(cursor) ?? gap.current);
    while (at >= 0 && at < before.entries.length && !indexOf.has(before.entries[at]!.path)) at++;
    gap.current = at < 0 ? -1 : (indexOf.get(before.entries[at]?.path ?? '') ?? entries.length);
  }, [paneId, entries, indexOf]);
  return gap;
}

export function FileList(props: FileListProps) {
  const { pane, view, tree, columns, dir, ready, step, onOpen, onMenu } = props;
  // 고른 것, 키보드, 기억하는 스크롤은 보고 있는 폴더의 것이다. 옆 단은 누르면 그 단으로 옮겨 온 다음에 고른다.
  const current = step?.current ?? true;
  const cursorHere = current ? pane.cursor : step!.through;
  const scroller = useRef<HTMLDivElement>(null);
  const typed = useRef<HTMLInputElement>(null);
  const { width, height } = useRoom(scroller, step === undefined);
  const scale = useScale((state) => state.value);
  const compact = useCore((state) => state.settings.compact);
  const checkboxes = useCore((state) => state.settings.showCheckboxes);
  const singleClick = useCore((state) => state.settings.singleClick);
  const clipboard = useCore((state) => state.clipboard);
  const renaming = useUi((state) => (state.renaming?.pane === pane.id ? state.renaming.path : null));
  const below = Math.max(useDockRoom(), 8);
  const [marquee, setMarquee] = useState<Box | null>(null);

  // 이름을 쳐서 거르는 동안에는 접어 둔 묶음에 있는 것도 보여 준다.
  const filtering = current && !pane.found?.text && pane.query.trim() !== '';
  const shut = useMemo(() => shutIn(pane, dir), [pane.shut, dir]);
  const groups = useMemo(() => (filtering ? props.groups : shutGroups(props.groups, shut)), [props.groups, shut, filtering]);
  const entries = useMemo(() => (groups.length === 1 ? groups[0]!.entries : groups.flatMap((group) => group.entries)), [groups]);
  const indexOf = useMemo(() => new Map(entries.map((entry, i) => [entry.path, i])), [entries]);
  const gap = useGap(current ? pane.id : null, entries, indexOf);
  const cut = useMemo(() => new Set(clipboard.cut ? clipboard.paths.map(pathKey) : []), [clipboard]);
  const shelf = useCore((state) => state.shelf);
  const shelved = useMemo(() => new Set(shelf.map((entry) => pathKey(entry.path))), [shelf]);

  const header = (view.mode === 'details' || view.mode === 'tree') && props.onSort !== undefined;
  const bar = grow(28, 20, scale) + (props.banner ? grow(20, 20, scale) : 0);
  const top = bar + (header ? grow(20, 20, scale) : 8);
  /** 스크롤해도 가려지지 않는 곳이 시작하는 높이 */
  const roof = header ? top : bar;
  const frame = frameOf(view.mode, groups, { width, height: height - bar - 20, scale, compact });
  const layout = useMemo(() => layOut(frame, groups), [groups, ...Object.values(frame)]);
  // 트리에서는 몇 단계 밀려도 이름이 들어갈 자리를 남긴다. 펼칠 때마다 열이 나왔다 들어갔다 하지 않게 늘 같은 만큼 뺀다.
  const shownColumns = useFitted(columns, width - (tree ? 84 * scale : 0), scale);
  const cell = ['medium', 'large', 'extraLarge'].includes(view.mode) ? Math.floor((width - layout.edge * 2) / layout.cols) : 0;
  const labelFit = useLabelFit(cell, `${view.mode} ${layout.cols} ${scale}`, scale);
  const rows = useRef<HTMLDivElement>(null);
  usePassing(scroller, rows, () => isShown(pane.id));
  // 나란히 보면 열이 줄어들므로 그때도 부드럽게 바꾼다.
  useSoftChange(rows, `${view.mode}|${view.sort}|${view.descending}|${view.group}|${header}`);
  const shape = `${view.mode}|${view.sort}|${view.descending}|${view.group}|${pane.query}|${width}`;
  const jumped = useRef(0);
  const open = [props.open, ...shut].join('|');
  const covered = useCurtain(rows, scroller, roof, { layout, entries, shape, open }, jumped);

  const keyOf = (index: number) => {
    const strip = layout.strips[index]!;
    if (!strip.count) return `= ${strip.label}`;
    return layout.cols === 1 && !layout.sideways ? entries[strip.from]!.path : strip.from;
  };
  // 트리에서 펼친 폴더의 안을 보는 동안, 그 폴더의 줄은 위에 붙어 있다. 목록을 다 가리지 않게 바깥의 몇 단계만 붙인다.
  const most = tree ? Math.max(Math.min(4, Math.floor((height - top) / layout.row / 4)), 0) : 0;
  const depthOf = (index: number) => tree?.nodes.get(entries[index]?.path ?? '')?.depth ?? 0;
  /** 펼친 폴더면, 위에 붙어 있는 동안 지나갈 줄의 수 */
  const underOf = (strip: Strip) => (strip.count && depthOf(strip.from) < most ? (tree?.blocks.get(entries[strip.from]!.path) ?? 0) : 0);
  const startOf = (strip: number) => (layout.sideways ? EDGE : top) + (layout.starts[strip] ?? 0);
  /** 그 줄이 위에 붙어 있는 줄들의 바로 아래에 오는 스크롤 */
  const roofOf = (index: number) => (layout.sideways ? EDGE : top) + Math.min(depthOf(index), most) * layout.row;
  const homeOf = (index: number) => startOf(stripOf(layout, index)) - roofOf(index);
  /** 제자리는 위로 지나갔고 줄만 위에 붙어 있는지. 안에 든 것까지 다 지나갔으면 줄도 함께 나갔다. */
  const isPinned = (index: number, scrolled = scroller.current!.scrollTop) => {
    const under = underOf(layout.strips[stripOf(layout, index)]!);
    const past = scrolled - homeOf(index);
    return under > 0 && past > 1 && past < (under + 1) * layout.row;
  };

  const total = layout.starts.at(-1)!;
  const farthest = Math.max(layout.sideways ? total + EDGE * 2 - width : top + total + below - height, 0);
  const placed = useRef(false);
  const pointed = useRef<Pointed | null>(null);
  const sight: Sight = {
    layout, entries, indexOf, cursor: cursorHere, order: `${view.sort}|${view.descending}|${view.group}`, query: pane.query.trim(), open,
    lead: layout.sideways ? EDGE : top, end: layout.sideways ? width - EDGE : height - below, most: farthest, roofOf, isPinned,
  };
  const target = useAnchor(scroller, sight, placed, pointed, { owner: current ? pane.id : null, dir, follows: !current });
  const settling = useSettling(entries, shape, ready, covered || target !== null);

  const [start] = useState(() => (current ? scrollOf(pane.id) : 0));
  const side = layout.sideways ? 'scrollLeft' : 'scrollTop';
  const long: Long = { starts: layout.starts, lead: sight.lead, room: width && (layout.sideways ? width : height), most: farthest };
  const tail = layout.sideways ? EDGE : below;
  const look = useRef<Look>(() => {});
  /** 펼친 폴더의 안을 보고 있으면, 위에 붙어 있을 폴더들의 줄 */
  const pinnedOver = (first: number) => {
    const strip = tree && layout.strips[first];
    return strip?.count ? above(tree!.nodes, entries[strip.from]!.path).map((path) => stripOf(layout, indexOf.get(path)!)) : [];
  };

  // ── 처음 자리 ────────────────────────────────────────────────

  useLayoutEffect(() => {
    if (placed.current || !width || !entries.length) return;
    const element = scroller.current!;
    const cursor = cursorHere === null ? undefined : indexOf.get(cursorHere);
    // 다른 모양으로 보다가 왔으면 스크롤이 아니라 보던 것을 찾아간다.
    const seen = current ? takeLeft(pane.id, dir, sight) : null;
    if (seen !== null) element[side] = seen;
    else if (start) element[side] = start;
    else if (cursor !== undefined) {
      const strip = stripOf(layout, cursor);
      element[side] = startOf(strip) - (long.room - stripSize(layout, strip)) / 2;
    }
    // 다 읽기 전이면 돌아갈 자리가 아직 없을 수 있다.
    placed.current = ready || element[side] >= start;
  }, [width, entries.length, ready]);

  // ── 선택 ─────────────────────────────────────────────────────

  const now = () => useTabs.getState().panes[pane.id]!;

  const pick = (index: number, event: { ctrlKey: boolean; shiftKey: boolean }) => {
    const entry = entries[index];
    if (!entry) return;
    const { selected, anchor } = now();
    if (event.shiftKey) {
      const from = (anchor !== null && indexOf.get(anchor)) || 0;
      const range = entries.slice(Math.min(from, index), Math.max(from, index) + 1).map((item) => item.path);
      setSelection(pane.id, event.ctrlKey ? [...selected, ...range] : range, entry.path, anchor ?? entries[0]!.path);
    } else if (event.ctrlKey) {
      const next = new Set(selected);
      if (!next.delete(entry.path)) next.add(entry.path);
      setSelection(pane.id, next, entry.path);
    } else {
      setSelection(pane.id, [entry.path], entry.path);
    }
  };

  // ── 키보드와 메뉴가 쓰는 창구 ────────────────────────────────

  const list: ShownList = {
    entries,
    step: (index, dx, dy) => stepFrom(layout, index, dx, dy, entries.length),
    page: (index, direction) => {
      const room = layout.sideways ? width : height - top;
      const strips = Math.max(1, Math.floor(room / stripSize(layout, stripOf(layout, index))) - 1);
      let at = index;
      for (let i = 0; i < strips; i++) at = stepFrom(layout, at, layout.sideways ? direction : 0, layout.sideways ? 0 : direction, entries.length);
      return at;
    },
    reveal: (index) => {
      const strip = stripOf(layout, index);
      // 묶음의 첫 줄이면 제목까지 보이게 한다.
      const first = strip === 1 && !layout.strips[0]!.count;
      // 위에 붙어 있는 폴더의 줄은 이미 보이므로 서두르지 않는다.
      if (isPinned(index)) glide(scroller.current!, homeOf(index));
      else if (depthOf(index) && scroller.current!.scrollTop > homeOf(index)) scroller.current!.scrollTop = homeOf(index);
      else {
        const view = scroller.current!;
        const [at, to] = [view[side], scrollToSee(long, first ? 0 : strip, view[side], tail)];
        if (Math.abs(to - at) >= 1) view[side] = to;
      }
    },
    comeBack: (paths) => {
      const pinned = paths.map((path) => indexOf.get(path)).filter((index) => index !== undefined && isPinned(index)) as number[];
      if (!pinned.length) return;
      // 안쪽 폴더와 함께 접으면 가장 바깥 폴더의 자리로 간다.
      const home = homeOf(Math.min(...pinned));
      jumped.current = home - scroller.current!.scrollTop;
      scroller.current!.scrollTop = home;
      // 스크롤했다는 알림은 접은 다음에 온다. 기다리면 접히는 동안 아래에서 올라올 줄이 그려지지 않는다.
      look.current(home, true);
    },
    focus: () => typed.current?.focus({ preventScroll: true }),
    nodes: tree?.nodes,
    pointOf: (index) => {
      const element = scroller.current!;
      const box = boxOf(layout, index, startOf, width);
      const at = element.getBoundingClientRect();
      const y = isPinned(index) ? roof + depthOf(index) * layout.row : box.y + (layout.sideways ? top : 0) - element.scrollTop;
      return { x: at.left + box.x - element.scrollLeft + 40, y: at.top + y + layout.row - 8 };
    },
  };
  const latest = useRef(list);
  latest.current = list;
  useEffect(() => {
    if (!current) return;
    // 옆 단이었을 때 스크롤해 둔 자리에서 이어 간다.
    const { scrollLeft, scrollTop } = scroller.current!;
    if (step) rememberScroll(pane.id, layout.sideways ? scrollLeft : scrollTop);
    return registerList(pane.id, {
      get entries() {
        return latest.current.entries;
      },
      get nodes() {
        return latest.current.nodes;
      },
      get gap() {
        return gap.current;
      },
      step: (...args) => latest.current.step(...args),
      page: (...args) => latest.current.page(...args),
      reveal: (index) => latest.current.reveal(index),
      comeBack: (paths) => latest.current.comeBack!(paths),
      focus: () => latest.current.focus(),
      pointOf: (index) => latest.current.pointOf(index),
    });
  }, [pane.id, current]);

  const active = useTabs((state) => state.tabs.find((tab) => tab.id === state.active)?.focus === pane.id) && current;
  useEffect(() => {
    // 폴더를 옮기거나 탭을 바꾸면 바로 키보드를 쓸 수 있다. 글자를 치던 중이면 그대로 둔다.
    if (active && !document.activeElement?.matches('input:not(.typed), [role="menu"], [role="dialog"] *')) latest.current.focus();
  }, [active]);

  // ── 글자로 찾아가기 ──────────────────────────────────────────

  const clearing = useRef(0);
  const goTyped = (text: string) => {
    clearTimeout(clearing.current);
    clearing.current = window.setTimeout(() => {
      const input = typed.current;
      if (!input) return;
      // 쓰던 한글을 먼저 끝내야 다음 글자에 섞이지 않는다.
      const focused = document.activeElement === input;
      if (focused) input.blur();
      input.value = '';
      if (focused) input.focus({ preventScroll: true });
    }, 1000);
    if (!text || !entries.length) return;
    const letters = [...jamo(text)];
    const { cursor } = now();
    const at = cursor === null ? -1 : (indexOf.get(cursor) ?? -1);
    // 같은 글자를 거듭 치면 그 글자로 시작하는 다음 항목으로 간다.
    const again = letters.length > 1 && letters.every((letter) => letter === letters[0]);
    const wanted = again && !entries.some((entry) => startsWith(entry.name, text)) ? letters[0]! : text;
    const from = letters.length === 1 || wanted !== text ? at + 1 : Math.max(at, 0);
    for (let i = 0; i < entries.length; i++) {
      const index = (from + i) % entries.length;
      if (startsWith(entries[index]!.name, wanted)) {
        setSelection(pane.id, [entries[index]!.path], entries[index]!.path);
        latest.current.reveal(index);
        return;
      }
    }
  };

  // ── 묶음 ─────────────────────────────────────────────────────

  const titleAt = (event: { target: EventTarget }) => (event.target as Element).closest<HTMLElement>('[data-group]')?.dataset.group;
  const groupOf = (label: string) => props.groups.find((group) => group.label === label)?.entries ?? [];
  const labels = () => props.groups.map((group) => group.label);
  const turnGroups = (names: string[], away: boolean) => setShut(pane.id, dir, names, away, names.flatMap(groupOf));
  const pickGroup = (label: string, more: boolean) => {
    const paths = groupOf(label).map((entry) => entry.path);
    setSelection(pane.id, more ? [...now().selected, ...paths] : paths, paths[0]);
  };
  const groupMenu = (label: string, at: At) => {
    const away = shut.has(label);
    openMenu(at, [
      { label: away ? '펼치기' : '접기', icon: ChevronRight, run: () => turnGroups([label], !away) },
      ...(away ? [] : [{ label: '모두 선택', icon: ListChecks, run: () => pickGroup(label, false) }]),
      '-',
      { label: '묶음 모두 접기', icon: ChevronsDownUp, keys: 'Alt+누르기', run: () => turnGroups(labels(), true) },
      { label: '묶음 모두 펼치기', icon: ChevronsUpDown, run: () => turnGroups(labels(), false) },
    ]);
  };

  // ── 마우스 ───────────────────────────────────────────────────

  const [byKeys, setByKeys] = useState(false);
  const slowClick = useRef(0);
  const again = useRef(false);
  /** 방금 누른 것과, 두 번 누르기의 첫 번째에 누른 것 */
  const pressed = useRef<string | null>(null);
  const firstPressed = useRef<string | null>(null);

  const rowAt = (event: { target: EventTarget }) => {
    const row = (event.target as Element).closest('[data-i]');
    return row ? Number(row.getAttribute('data-i')) : -1;
  };

  const down = (event: PointerEvent) => {
    if (event.target !== event.currentTarget && (event.target as Element).closest('.columns')) return;
    // 스크롤 막대를 누른 것은 목록을 누른 것이 아니다.
    const element = scroller.current!;
    const box = element.getBoundingClientRect();
    if (event.clientX - box.left >= element.clientWidth || event.clientY - box.top >= element.clientHeight) return;
    clearTimeout(slowClick.current);
    closeMenu();
    focusPane(pane.id);
    latest.current.focus();
    setByKeys(false);

    const index = rowAt(event);
    const entry = entries[index];
    pressed.current = entry?.path ?? null;
    const title = titleAt(event);
    const wholeGroup = (event.target as Element).closest('[data-group-all]') !== null;
    if (title !== undefined && !wholeGroup) {
      if (event.button === 0) turnGroups(event.altKey ? labels() : [title], !shut.has(title));
      return;
    }
    // 오른쪽 단으로 이어진 폴더가 고른 것이 되어, Ctrl이나 Shift와 함께 누르면 거기서부터 고른다.
    if (!current && event.button !== 1) go(pane.id, folder(dir!), step!.through === null ? [] : [step!.through], true);
    const { selected } = now();
    const held = event.ctrlKey || event.shiftKey;
    if (title !== undefined) return pickGroup(title, held);
    const isSelected = entry !== undefined && selected.has(entry.path);
    again.current = false;
    if (entry && event.button === 0 && (event.target as Element).closest('[data-twist]')) {
      // 화살표는 펼치고 접기만 한다. 골라 둔 것은 그대로다.
      pressed.current = null;
      return act.toggleFold(pane.id, entry.path, event.altKey || event.ctrlKey);
    }
    if (event.button === 1) {
      event.preventDefault();
      if (entry?.isDir) openTab(folder(entry.path), { activate: false });
      return;
    }
    if (!entry) {
      if (!held || event.button === 2) setSelection(pane.id, []);
      if (event.button === 0) drawMarquee(event);
      return;
    }
    if (event.button === 2) {
      askAbout(entry);
      if (!isSelected) setSelection(pane.id, [entry.path], entry.path);
    } else if ((event.target as Element).closest('[data-check]')) {
      return pick(index, { ctrlKey: true, shiftKey: event.shiftKey });
    } else if (!isSelected || event.shiftKey) {
      pick(index, event);
    } else {
      again.current = true;
    }
    const grip = isSelected || (event.target as Element).closest('[data-grip]') !== null || event.button === 2;
    if (!grip) return drawMarquee(event);
    const place = placeOf(pane).kind;
    // 휴지통에 있는 것은 복원해야 꺼낼 수 있다.
    if (place === 'trash' || (place === 'network' && event.button === 2)) return;
    watchDrag(event, () => {
      const chosen = entries.filter((item) => now().selected.has(item.path));
      const [first] = chosen;
      if (!first) return null;
      const shown = { name: first.name.normalize('NFC'), icon: kindOf(first).icon };
      if (place === 'network') return { kind: 'place', place: folder(first.path), ...shown };
      return {
        kind: 'files', paths: outermost(chosen.map((item) => item.path)), allFolders: chosen.every((item) => item.isDir),
        ...shown, byRight: event.button === 2,
      };
    });
  };

  /** 이미 고른 항목을 누른 것이면 손을 뗄 때 정한다. 그 사이에 끌 수도 있기 때문이다. */
  const click = (event: MouseEvent) => {
    const index = rowAt(event);
    const entry = entries[index];
    if (event.detail === 1) firstPressed.current = pressed.current;
    if (wasDrag() || (event.target as Element).closest('[data-check], [data-twist], input')) return;
    const held = event.ctrlKey || event.shiftKey;
    // 위에 붙어 있는 줄을 누르면 그 폴더가 시작하는 곳으로 돌아간다. 누른 줄은 움직이지 않는다.
    const on = pressed.current === null ? undefined : indexOf.get(pressed.current);
    if (on !== undefined && !held && isPinned(on)) glide(scroller.current!, homeOf(on));
    if (!entry) return;
    if (again.current) {
      const alone = now().selected.size === 1;
      pick(index, event);
      // 고른 항목의 이름을 다시 천천히 누르면 이름을 바꾼다.
      if (alone && !held && !singleClick && event.detail === 1 && dir && (event.target as Element).closest('.name, .cut, .label')) {
        slowClick.current = window.setTimeout(() => void act.startRename(pane.id, entry.path), 500);
      }
    }
    if (singleClick && !held && (event.target as Element).closest('[data-grip]')) onOpen([entry]);
  };

  /** 두 번 누르는 사이에 목록이 바뀌어 다른 것이 그 자리에 왔어도 처음 누른 것을 연다. */
  const openPressed = () => {
    clearTimeout(slowClick.current);
    const entry = entries.find((item) => item.path === firstPressed.current);
    if (entry && !singleClick) onOpen([entry]);
  };
  const doubleClick = (event: MouseEvent) => {
    if (event.button === 0 && !(event.target as Element).closest('[data-check], input')) openPressed();
  };
  // 그 사이에 오른쪽 패널이 나오면 두 번째는 패널 위에 떨어진다. 그래도 목록을 두 번 누른 것이다.
  const openLate = useRef(openPressed);
  openLate.current = openPressed;
  useEffect(() => {
    const outside = (event: Event) => !scroller.current!.contains(event.target as Node);
    const once = (event: globalThis.MouseEvent) => {
      if (event.detail === 1 && outside(event)) firstPressed.current = null;
    };
    const twice = (event: globalThis.MouseEvent) => {
      if (firstPressed.current !== null && outside(event)) openLate.current();
    };
    window.addEventListener('click', once, true);
    window.addEventListener('dblclick', twice, true);
    return () => {
      window.removeEventListener('click', once, true);
      window.removeEventListener('dblclick', twice, true);
    };
  }, []);

  const menu = (event: MouseEvent) => {
    event.preventDefault();
    const title = titleAt(event);
    if (title !== undefined) return groupMenu(title, { x: event.clientX, y: event.clientY });
    if ((event.target as Element).closest('.columns')) return props.onHeaderMenu?.({ x: event.clientX, y: event.clientY });
    if (event.shiftKey && !['trash', 'network'].includes(placeOf(pane).kind)) act.windowsMenu(now(), event.clientX, event.clientY);
    else onMenu({ x: event.clientX, y: event.clientY });
  };

  const drawMarquee = (event: PointerEvent) => {
    const element = scroller.current!;
    const box = element.getBoundingClientRect();
    const inside = (x: number, y: number) => ({
      x: Math.min(Math.max(x - box.left, 0), element.clientWidth) + element.scrollLeft,
      y: Math.min(Math.max(y - box.top, bar), element.clientHeight) + element.scrollTop,
    });
    const from = inside(event.clientX, event.clientY);
    const kept = event.ctrlKey || event.shiftKey ? now().selected : new Set<string>();
    let pointer = { x: event.clientX, y: event.clientY };
    let started = false;
    let frame = 0;

    const draw = () => {
      const { x, y } = pointer;
      const to = inside(x, y);
      if (!started && Math.hypot(to.x - from.x, to.y - from.y) < 4) return;
      started = true;
      pressed.current = null;
      const area = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
      setMarquee(area);
      const current = latest.current.entries;
      const shifted = layout.sideways ? { ...area, y: area.y - top } : area;
      const hit = inArea(layout, shifted, startOf, width).map((i) => current[i]!.path);
      const last = hit.at(-1) ?? now().cursor;
      setSelection(pane.id, [...kept, ...hit], last);
    };
    const roll = () => {
      const { x, y } = pointer;
      if (layout.sideways) element.scrollLeft += x < box.left ? (x - box.left) / 4 : x > box.right ? (x - box.right) / 4 : 0;
      else element.scrollTop += y < box.top + bar ? (y - box.top - bar) / 4 : y > box.bottom ? (y - box.bottom) / 4 : 0;
      draw();
      frame = requestAnimationFrame(roll);
    };
    const move = (e: globalThis.PointerEvent) => void (pointer = { x: e.clientX, y: e.clientY });
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      setMarquee(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    element.setPointerCapture(event.pointerId);
    frame = requestAnimationFrame(roll);
  };

  // ── 그리기 ───────────────────────────────────────────────────

  const widths = shownColumns.map((column) => `${column.width / 10}rem`).join(' ');
  const style = { '--row': `${layout.row}px`, '--values': widths || undefined, '--deepest': tree?.deepest || undefined } as CSSProperties;

  return (
    <div
      className="list"
      style={style}
      data-mode={view.mode}
      data-settle={settling || undefined}
      data-keys={byKeys || undefined}
      data-pane={pane.id}
      onKeyDown={() => byKeys || setByKeys(true)}
    >
      <input
        ref={typed}
        className="typed"
        aria-label="파일 목록"
        autoComplete="off"
        spellCheck={false}
        onInput={(event) => goTyped(event.currentTarget.value)}
      />
      <div
        ref={scroller}
        className="scroller"
        role={tree ? 'tree' : 'listbox'}
        aria-multiselectable
        aria-label={step?.name}
        data-scroll
        data-pane-body
        data-drop-dir={dir ?? undefined}
        onScroll={({ currentTarget }) => {
          look.current(currentTarget[side]);
          if (current) rememberScroll(pane.id, currentTarget[side]);
        }}
        onMouseDown={(event) => (event.target as Element).closest('input') || event.preventDefault()}
        onWheel={(event) => {
          const { ctrlKey, clientX: x, clientY: y } = event;
          if (!ctrlKey) pointed.current = null;
          else if (pointed.current?.x !== x || pointed.current.y !== y) {
            pointed.current = { path: entries[rowAt(event)]?.path ?? null, x, y, fresh: true };
          }
        }}
        onPointerDown={down}
        onClick={click}
        onDoubleClick={doubleClick}
        onContextMenu={menu}
      >
        {header && (
          <ColumnHeader
            view={view} columns={shownColumns} onSort={props.onSort!} onResize={props.onResize}
            folds={tree && { any: unfolded(pane).length > 0, toggle: () => act.toggleAll(pane.id) }}
          />
        )}
        <div ref={rows} className="rows" style={layout.sideways ? { width: total + EDGE * 2, height: height - bar - 20, marginTop: 8 } : { height: total, marginTop: header ? 0 : 8, marginBottom: below }}>
          <Rows
            long={long} from={start} to={target} look={look} over={pinnedOver}
            draw={(index) => (
              <StripView
                key={keyOf(index)} {...{ layout, entries, pane, cut, shelved, renaming, step, index }} nodes={tree?.nodes} columns={shownColumns} label={labelFit}
                checkbox={checkboxes} start={layout.starts[index]! + (layout.sideways ? EDGE : 0)} under={underOf(layout.strips[index]!)} roof={roof - bar}
                across={ACROSS.has(view.mode) ? width - layout.edge * 2 : 0}
              />
            )}
          />
        </div>
        {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />}
      </div>
    </div>
  );
}

interface RowsProps {
  long: Long;
  from: number;
  to: number | null;
  look: RefObject<Look>;
  /** 보이는 첫 줄보다 위에 있지만 함께 그려야 하는 줄 */
  over: (first: number) => number[];
  draw: (strip: number) => ReactNode;
}

/** 보이는 줄만 그린다. 스크롤하는 동안에는 목록 전체가 아니라 이것만 다시 그린다. */
function Rows({ long, from, to, look, over, draw }: RowsProps) {
  const [[first, last], moved] = useInView(long, { from, to });
  look.current = moved;
  if (first === last) return null;
  return [...over(first), ...Array.from({ length: last - first }, (_, i) => first + i)].map(draw);
}

/** 묶음의 제목. 누르면 접히고 펼쳐진다. ‘목록’ 보기에서 옆으로 이어진 칸에는 자리만 비워 둔다. */
function GroupTitle({ label, size, shut }: Strip) {
  if (!label) return <div className="group" />;
  return (
    <div className="group" role="button" aria-expanded={!shut} data-group={label}>
      <ChevronRight size={14} strokeWidth={1.5} />
      <span className="cut">{label}</span>
      <small>{count(size ?? 0)}</small>
      {!shut && <button type="button" tabIndex={-1} data-group-all>모두 선택</button>}
    </div>
  );
}

/** 한 줄에 여럿을 놓는 보기 */
const ACROSS: ReadonlySet<ViewMode> = new Set(['extraLarge', 'large', 'medium', 'small', 'tiles']);

interface StripProps {
  layout: Layout;
  index: number;
  start: number;
  /** 한 줄의 너비 */
  across: number;
  /** 위에 붙어 있을 폴더의 줄이면, 붙어 있는 동안 지나갈 줄의 수 */
  under: number;
  /** 열 제목의 높이. 스크롤하는 곳의 안쪽 여백에 위쪽 막대가 들어 있어 그 아래부터 잰다. */
  roof: number;
  entries: Entry[];
  nodes: Unfolded['nodes'] | undefined;
  step: FileListProps['step'];
  pane: Pane;
  columns: ListColumn[];
  label: LabelFit;
  cut: Set<string>;
  shelved: Set<string>;
  renaming: string | null;
  checkbox: boolean;
}

const StripView = memo(function StripView(props: StripProps) {
  const { layout, index, start, across, under, roof, entries, nodes, step, pane, columns, label, cut, shelved, renaming, checkbox } = props;
  const strip = layout.strips[index]!;
  const inside = (
    <>
      {strip.label !== null && <GroupTitle {...strip} />}
      {entries.slice(strip.from, strip.from + strip.count).map((entry, i) => (
        <FileRow
          key={entry.path}
          entry={entry}
          index={strip.from + i}
          pane={pane.id}
          mode={layout.mode}
          columns={columns}
          label={label}
          selected={(step?.current ?? true) && pane.selected.has(entry.path)}
          cursor={(step?.current ?? true) && pane.cursor === entry.path}
          cut={cut.size > 0 && cut.has(pathKey(entry.path))}
          shelved={shelved.size > 0 && shelved.has(pathKey(entry.path))}
          renaming={renaming === entry.path}
          checkbox={checkbox}
          node={nodes?.get(entry.path)}
          passed={step?.through === entry.path}
        />
      ))}
    </>
  );
  if (layout.mode === 'tree') {
    const size = stripSize(layout, index);
    const depth = nodes?.get(entries[strip.from]?.path ?? '')?.depth ?? 0;
    return (
      <div className="hold" style={{ top: start, height: size + under * layout.row }} data-strip={index}>
        {under
          // 안쪽 폴더의 줄은 제 차례가 끝나면 바깥 폴더의 줄 밑으로 들어간다.
          ? <div className="strip" style={{ top: roof + depth * layout.row, zIndex: 4 - depth }} data-pin="">{inside}</div>
          : <div className="strip">{inside}</div>}
      </div>
    );
  }
  const style: CSSProperties = layout.sideways
    ? { left: start, width: layout.width }
    // 한 줄에 여럿을 놓는 보기는 너비를 정해 둔다. 패널이 나오는 동안 칸이 줄었다 늘었다 하지 않는다.
    : { top: start, ...(ACROSS.has(layout.mode) && { right: 'auto', width: across }), gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))` };
  return <div className="strip" style={style} data-strip={index}>{inside}</div>;
});
