import { describe, expect, it } from 'vitest';
import type { Entry } from '../bindings/core';
import { oneGroup } from './sort';
import { above, unfoldGroups, type Inside } from './unfold';

const make = (path: string, isDir: boolean) => ({ path, name: path.split('/').at(-1)!, isDir }) as Entry;
const dir = (path: string) => make(path, true);
const file = (path: string) => make(path, false);

const TREE: Record<string, Entry[]> = {
  '': [dir('가'), dir('나'), file('다.txt')],
  가: [dir('가/속'), file('가/일.txt')],
  '가/속': [file('가/속/이.txt')],
  나: [],
};
const spread = (open: string[], more: { states?: Record<string, Inside['state']>; fits?: (entry: Entry) => boolean } = {}) =>
  unfoldGroups([oneGroup(TREE['']!)], {
    arrange: (entries) => entries,
    inside: (path) => (open.includes(path) ? { entries: TREE[path] ?? [], state: more.states?.[path] ?? 'ready' } : undefined),
    fits: more.fits,
  });
const paths = ({ groups }: ReturnType<typeof spread>) => groups.flatMap((group) => group.entries.map((entry) => entry.path));

describe('폴더를 그 자리에 펼친 목록', () => {
  it('접혀 있으면 바깥의 것만 있다', () => {
    const found = spread([]);
    expect(paths(found)).toEqual(['가', '나', '다.txt']);
    expect(found.nodes.get('가')).toEqual({ depth: 0, parent: null, open: false });
    expect(found.nodes.has('다.txt')).toBe(false);
    expect(found.deepest).toBe(0);
  });

  it('펼친 폴더의 안이 바로 아래에 이어진다', () => {
    const found = spread(['가', '가/속']);
    expect(paths(found)).toEqual(['가', '가/속', '가/속/이.txt', '가/일.txt', '나', '다.txt']);
    expect(found.nodes.get('가/속/이.txt')).toEqual({ depth: 2, parent: '가/속', open: false });
    expect(above(found.nodes, '가/속/이.txt')).toEqual(['가', '가/속']);
    expect([...found.blocks].sort()).toEqual([['가', 3], ['가/속', 1]]);
    expect(found.deepest).toBe(2);
  });

  it('바깥을 접으면 안에서 펼친 것도 나오지 않는다', () => {
    expect(paths(spread(['가/속']))).toEqual(['가', '나', '다.txt']);
  });

  it('아래에 나올 것이 없으면 까닭을 적는다', () => {
    expect(spread(['나']).nodes.get('나')).toEqual({ depth: 0, parent: null, open: true, note: 'empty' });
    expect(spread(['나'], { states: { 나: 'reading' } }).nodes.get('나')!.note).toBe('reading');
    expect(spread(['나'], { states: { 나: 'failed' } }).nodes.get('나')!.note).toBe('failed');
  });

  it('찾는 말과 맞는 것과, 그것이 들어 있는 폴더만 남는다', () => {
    const found = spread(['가', '가/속', '나'], { fits: (entry) => entry.name === '이.txt' });
    expect(paths(found)).toEqual(['가', '가/속', '가/속/이.txt']);
    expect(found.nodes.get('가')!.through).toBe(true);
    expect(found.nodes.has('나')).toBe(false);
  });

  it('묶음은 바깥에만 있고, 남은 것이 없는 묶음은 빠진다', () => {
    const groups = [oneGroup([dir('가'), dir('나')], '폴더'), oneGroup([file('다.txt')], '글')];
    const found = unfoldGroups(groups, {
      arrange: (entries) => entries,
      inside: (path) => (path === '가' ? { entries: TREE['가']!, state: 'ready' } : undefined),
      fits: (entry) => entry.name === '일.txt',
    });
    expect(found.groups).toHaveLength(1);
    expect(found.groups[0]!.entries.map((entry) => entry.path)).toEqual(['가', '가/일.txt']);
    // 제목에 적는 수는 바깥의 것만 센다.
    expect(found.groups[0]!.size).toBe(1);
  });
});
