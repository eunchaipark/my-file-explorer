import { describe, expect, it } from 'vitest';
import type { Entry, ViewMode } from '../bindings/core';
import { driftOf, firstSeen, holdOf, scrollFor, type Sight } from './anchor';
import { EDGE, makeLayout, stripOf, stripSize } from './layout';
import { oneGroup, type Group } from './sort';

const entry = (path: string) => ({ path: `C:\\가\\${path}` }) as Entry;
const many = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => entry(`${from + i}.txt`));
const TOP = 68;
const room = { width: 700, height: 600 };

function look(mode: ViewMode, groups: Group[]): Sight {
  const layout = makeLayout(mode, groups, { ...room, scale: 1, compact: false });
  const entries = groups.flatMap((group) => group.entries);
  const lead = layout.sideways ? EDGE : TOP;
  const end = (layout.sideways ? room.width : room.height) - 8;
  return {
    layout, entries, indexOf: new Map(entries.map(({ path }, i) => [path, i])), cursor: null, order: '', query: '', open: '',
    lead, end, most: Math.max(lead + layout.starts.at(-1)! - end, 0), roofOf: () => lead, isPinned: () => false,
  };
}
const at = (sight: Sight, path: string, scrolled: number) => {
  const strip = stripOf(sight.layout, sight.indexOf.get(path)!);
  const start = sight.lead + sight.layout.starts[strip]! - scrolled;
  return { start, end: start + stripSize(sight.layout, strip) };
};

describe('보던 자리', () => {
  it('어떤 보기로 바꿔도 붙잡은 것이 다 보이고, 되돌아오면 처음 그 자리다', () => {
    const files = [oneGroup(many(0, 500), '')];
    const before = look('details', files);
    const { path } = before.entries[210]!;
    for (const scrolled of [210 * 32, 210 * 32 - 200, 210 * 32 - 460]) {
      const hold = holdOf(before, path, scrolled)!;
      for (const mode of ['extraLarge', 'large', 'medium', 'small', 'list', 'tiles', 'content'] as const) {
        const now = look(mode, files);
        const { start, end } = at(now, path, scrollFor(now, hold)!);
        expect(start).toBeGreaterThanOrEqual(now.lead);
        expect(end).toBeLessThanOrEqual(now.end);
      }
      expect(scrollFor(before, hold)).toBe(scrolled);
    }
  });

  it('반도 보이지 않는 것은 붙잡지 않고, 맨 위에 보이는 것을 찾는다', () => {
    const now = look('details', [oneGroup(many(0, 100), '')]);
    expect(holdOf(now, now.entries[10]!.path, 10 * 32 + 20)).toBeNull();
    expect(firstSeen(now, 10 * 32 + 20)).toBe(11);
    expect(firstSeen(now, 10 * 32 + 10)).toBe(10);
    expect(holdOf(now, 'C:\\가\\없는 것.txt', 0)).toBeNull();
  });

  it('묶음의 첫 줄이 맨 위에 오면 제목도 보인다', () => {
    const now = look('details', [oneGroup(many(0, 40), '오늘'), oneGroup(many(40, 100), '어제')]);
    const scrolled = scrollFor(now, { path: now.entries[40]!.path, at: 0 })!;
    expect(at(now, now.entries[40]!.path, scrolled).start).toBe(now.lead + now.layout.head);
    expect(firstSeen(now, scrolled)).toBe(40);
  });

  it('펼친 폴더의 안을 보다가 바깥만 나오는 보기로 가면 그 폴더가 보인다', () => {
    const now = look('large', [oneGroup([...many(0, 80), entry('사진')], '')]);
    const scrolled = scrollFor(now, { path: 'C:\\가\\사진\\여름\\바다.png', at: 0.3 })!;
    const { start, end } = at(now, 'C:\\가\\사진', scrolled);
    expect(start >= now.lead && end <= now.end).toBe(true);
    expect(scrollFor(now, { path: 'D:\\나\\없는 것.png', at: 0.3 })).toBeNull();
  });

  it('위에서 늘거나 준 만큼 따라가고, 보던 것이 없어지면 그 위의 것으로 잰다', () => {
    const before = look('details', [oneGroup(many(0, 100), '')]);
    const now = (entries: Entry[]) => look('details', [oneGroup(entries, '')]);
    const scrolled = 50 * 32;
    expect(driftOf(before, now([entry('새것.txt'), ...before.entries]), scrolled)).toBe(32);
    expect(driftOf(before, now(before.entries.slice(5)), scrolled)).toBe(-5 * 32);
    expect(driftOf(before, now(before.entries.toSpliced(70, 5)), scrolled)).toBe(0);
    expect(driftOf(before, now(before.entries.toSpliced(48, 10)), scrolled)).toBe(0);
    expect(driftOf(before, now(before.entries.slice(60)), scrolled)).toBe(-60 * 32);
    expect(driftOf(before, now([]), scrolled)).toBe(0);
  });
});
