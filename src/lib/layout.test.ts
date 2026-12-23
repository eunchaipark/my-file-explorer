import { describe, expect, it } from 'vitest';
import type { Entry } from '../bindings/core';
import { boxOf, inArea, makeLayout, stepFrom, stripOf, stripSize, type Layout } from './layout';
import type { Group } from './sort';

const group = (label: string, count: number): Group => ({ label, entries: Array.from({ length: count }, () => ({}) as Entry) });
const room = { width: 700, height: 320, scale: 1, compact: false };
const starts = (layout: Layout) => (at: number) => {
  let sum = 0;
  for (let i = 0; i < at; i++) sum += stripSize(layout, i);
  return sum;
};

describe('목록의 자리', () => {
  it('자세히 보기는 한 줄에 하나다', () => {
    const layout = makeLayout('details', [group('', 5)], room);
    expect(layout.strips).toHaveLength(5);
    expect(layout.row).toBe(32);
    expect(stepFrom(layout, 2, 0, 1, 5)).toBe(3);
    expect(stepFrom(layout, 4, 0, 1, 5)).toBe(4);
    expect(boxOf(layout, 2, starts(layout), 700)).toEqual({ x: 16, y: 64, width: 668, height: 32 });
  });

  it('묶으면 제목이 한 줄을 차지하고, 화살표는 제목을 건너뛴다', () => {
    const layout = makeLayout('details', [group('오늘', 2), group('어제', 3)], room);
    expect(layout.strips.map((strip) => strip.label)).toEqual(['오늘', null, null, '어제', null, null, null]);
    expect(stripOf(layout, 0)).toBe(1);
    expect(stripOf(layout, 2)).toBe(4);
    expect(stepFrom(layout, 1, 0, 1, 5)).toBe(2);
    expect(stepFrom(layout, 2, 0, -1, 5)).toBe(1);
  });

  it('아이콘 보기는 너비에 맞춰 여러 개를 놓는다', () => {
    const layout = makeLayout('large', [group('', 10)], room);
    expect(layout.cols).toBe(4);
    expect(layout.strips.map((strip) => strip.count)).toEqual([4, 4, 2]);
    expect(stepFrom(layout, 1, 0, 1, 10)).toBe(5);
    expect(stepFrom(layout, 7, 0, 1, 10)).toBe(9);
    expect(stepFrom(layout, 3, 1, 0, 10)).toBe(4);
  });

  it('아주 좁아도 한 줄에 하나는 놓는다', () => {
    expect(makeLayout('extraLarge', [group('', 3)], { ...room, width: 100 }).cols).toBe(1);
  });

  it('목록 보기는 아래로 채우고 옆으로 넘어간다', () => {
    const layout = makeLayout('list', [group('', 25)], room);
    expect(layout.strips.map((strip) => strip.count)).toEqual([10, 10, 5]);
    expect(stepFrom(layout, 0, 0, 1, 25)).toBe(1);
    expect(stepFrom(layout, 17, 1, 0, 25)).toBe(24);
    expect(boxOf(layout, 11, starts(layout), 700)).toEqual({ x: 260, y: 32, width: 260, height: 32 });
  });

  it('네모에 닿은 항목만 고른다', () => {
    const layout = makeLayout('large', [group('', 10)], room);
    const cell = 668 / 4;
    const area = { x: 16 + cell + 5, y: 10, width: cell, height: layout.row };
    expect(inArea(layout, area, starts(layout), 700)).toEqual([1, 2, 5, 6]);
  });
});
