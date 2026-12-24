/** 보기 방식마다 항목이 놓이는 자리. 화면과 상관없는 계산만 한다. */

import type { ViewMode } from '../bindings/core';
import type { Group } from './sort';

/** 함께 그리는 한 묶음. 세로로 쌓이는 보기에서는 한 줄, ‘목록’ 보기에서는 한 칸(세로줄)이다. */
export interface Strip {
  /** 묶어 볼 때의 제목. ‘목록’ 보기에서는 칸 맨 위에, 나머지는 따로 한 줄로 놓인다. */
  label: string | null;
  /** 제목이 있으면, 이 묶음에 든 수와 접혀 있는지 */
  size?: number;
  shut?: boolean;
  from: number;
  count: number;
}

/** 칸의 크기와 보기만으로 정해지는 것. 너비가 조금 바뀌어도 대개 그대로라서, 그러면 줄을 다시 놓지 않는다. */
export interface Frame {
  mode: ViewMode;
  /** ‘목록’ 보기는 아래로 채운 다음 옆으로 넘어간다. */
  sideways: boolean;
  cols: number;
  /** 한 묶음에 들어가는 만큼 */
  per: number;
  row: number;
  /** 옆으로 넘어가는 보기에서 한 칸의 너비 */
  width: number;
  /** 묶음 제목의 높이 */
  head: number;
  /** 목록 양쪽 여백 */
  edge: number;
}

export interface Layout extends Frame {
  strips: Strip[];
  /** 묶음마다 시작하는 자리. 마지막은 전체 길이다. */
  starts: number[];
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Room {
  width: number;
  height: number;
  scale: number;
  compact: boolean;
}

/** 목록 양쪽 여백. 좁은 단에서는 반만 둔다. styles/list.css와 같다. */
export const EDGE = 16;

const isGrouped = (groups: Group[]) => groups.some((group) => group.label);

export function frameOf(mode: ViewMode, groups: Group[], room: Room): Frame {
  const size = (fixed: number, text: number) => Math.round(fixed + text * room.scale);
  const row = room.compact ? size(4, 20) : size(12, 20);
  const head = size(12, 20);
  const edge = mode === 'columns' ? EDGE / 2 : EDGE;
  const inner = Math.max(0, room.width - edge * 2);
  const fit = (width: number) => Math.max(1, Math.floor(inner / Math.min(width, Math.max(1, inner))));
  const [cols, height] = ((): [number, number] => {
    switch (mode) {
      case 'details':
      case 'tree':
      case 'columns':
        return [1, row];
      case 'content':
        return [1, size(20, 36)];
      case 'tiles':
        return [fit(size(80, 180)), size(20, 36)];
      case 'small':
        return [fit(size(40, 170)), row];
      case 'medium':
        return [fit(size(40, 72)), size(76, 37)];
      case 'large':
        return [fit(size(64, 80)), size(124, 37)];
      case 'extraLarge':
        return [fit(size(132, 100)), size(220, 37)];
      case 'list':
        return [1, row];
    }
  })();

  const sideways = mode === 'list';
  // 가로로 넘어가는 보기에서는 창 높이에 들어가는 만큼이 한 칸이다.
  const per = sideways ? Math.max(1, Math.floor((room.height - (isGrouped(groups) ? head : 0)) / row)) : cols;
  return { mode, sideways, cols, per, row: height, width: Math.min(size(60, 200), Math.max(1, inner)), head, edge };
}

export function layOut(frame: Frame, groups: Group[]): Layout {
  const { sideways, per } = frame;
  const grouped = isGrouped(groups);
  const strips: Strip[] = [];
  let from = 0;
  for (const group of groups) {
    const { label, size: many } = group;
    const shut = group.entries.length === 0;
    if (grouped && (!sideways || shut)) strips.push({ label, size: many, shut, from, count: 0 });
    for (let at = 0; at < group.entries.length; at += per) {
      const count = Math.min(per, group.entries.length - at);
      const title = sideways && grouped ? (at === 0 ? { label, size: many } : { label: '' }) : { label: null };
      strips.push({ ...title, from: from + at, count });
    }
    from += group.entries.length;
  }
  const layout: Layout = { ...frame, strips, starts: [0] };
  strips.forEach((_, at) => layout.starts.push(layout.starts[at]! + stripSize(layout, at)));
  return layout;
}

export const makeLayout = (mode: ViewMode, groups: Group[], room: Room): Layout => layOut(frameOf(mode, groups, room), groups);

/** 든 것이 같으면 모두 같은 자리에 놓이는지 */
export const sameShape = (a: Layout, b: Layout) =>
  a.mode === b.mode && a.per === b.per && a.row === b.row && a.head === b.head && (!a.sideways || a.width === b.width);

/** 움직이는 방향으로 차지하는 길이 */
export const stripSize = (layout: Layout, index: number) =>
  layout.sideways ? layout.width : layout.strips[index]?.count ? layout.row : layout.head;

/** 이 항목이 든 묶음 */
export function stripOf(layout: Layout, index: number): number {
  let [low, high] = [0, layout.strips.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (layout.strips[middle]!.from <= index) low = middle;
    else high = middle - 1;
  }
  // 제목만 있는 묶음과 시작 번호가 같으면 뒤의 것이 진짜다.
  return low;
}

export function boxOf(layout: Layout, index: number, startOf: (strip: number) => number, width: number): Box {
  const at = stripOf(layout, index);
  const strip = layout.strips[at]!;
  const inside = index - strip.from;
  if (layout.sideways) {
    const top = strip.label === null ? 0 : layout.head;
    return { x: startOf(at), y: top + inside * layout.row, width: layout.width, height: layout.row };
  }
  const cell = (width - layout.edge * 2) / layout.cols;
  return { x: layout.edge + (inside % layout.cols) * cell, y: startOf(at), width: cell, height: layout.row };
}

/** 화살표로 옮겨 갈 항목. 더 갈 곳이 없으면 그대로다. */
export function stepFrom(layout: Layout, index: number, dx: number, dy: number, total: number): number {
  const [along, across] = layout.sideways ? [dy, dx] : [dx, dy];
  if (along) return Math.min(Math.max(index + along, 0), total - 1);
  if (!across) return index;
  const at = stripOf(layout, index);
  const column = index - layout.strips[at]!.from;
  for (let next = at + across; next >= 0 && next < layout.strips.length; next += across) {
    const strip = layout.strips[next]!;
    if (strip.count) return strip.from + Math.min(column, strip.count - 1);
  }
  return index;
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** 끌어서 그린 네모에 닿는 항목들 */
export function inArea(layout: Layout, area: Box, startOf: (strip: number) => number, width: number): number[] {
  const [near, far] = layout.sideways ? [area.x, area.x + area.width] : [area.y, area.y + area.height];
  const found: number[] = [];
  layout.strips.forEach((strip, at) => {
    const start = startOf(at);
    if (start > far || start + stripSize(layout, at) < near) return;
    for (let i = strip.from; i < strip.from + strip.count; i++) {
      if (overlaps(area, boxOf(layout, i, startOf, width))) found.push(i);
    }
  });
  return found;
}
