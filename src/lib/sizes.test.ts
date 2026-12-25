import { describe, expect, it } from 'vitest';
import type { Entry } from '../bindings/core';
import { countedIn, inOrderOf, shareText } from './sizes';

const make = (name: string, more: Partial<Entry> = {}) => ({ name, path: `C:\\${name}`, isDir: false, size: 0, isLink: false, ...more }) as Entry;
const dir = (name: string, more: Partial<Entry> = {}) => make(name, { isDir: true, ...more });
const names = (list: Entry[]) => list.map((entry) => entry.name);

describe('센 크기를 목록에 맞추기', () => {
  const list = [dir('가'), dir('나'), dir('링크', { isLink: true }), make('다.txt', { size: 5 }), make('압축한 것.log', { size: 900 })];

  it('폴더에는 센 크기를, 파일에는 디스크에서 차지하는 크기를 적는다', () => {
    const items = [{ name: '가', bytes: 70, done: true }, { name: '나', bytes: 0, done: false }, { name: '압축한 것.log', bytes: 300, done: true }];
    const found = countedIn(list, items, false);
    expect(found.entries.map((entry) => entry.size)).toEqual([70, 0, 0, 5, 300]);
    expect([...found.counting]).toEqual(['C:\\나']);
    expect([...found.uncounted]).toEqual(['C:\\링크']);
    expect([...found.real]).toEqual([['C:\\압축한 것.log', 900]]);
  });

  it('센 것에 없는 폴더는 다 셀 때까지 세는 중이고, 다 세었으면 세지 않는 폴더다', () => {
    expect([...countedIn(list, [], false).counting]).toEqual(['C:\\가', 'C:\\나']);
    expect([...countedIn(list, [], true).uncounted]).toEqual(['C:\\가', 'C:\\나', 'C:\\링크']);
  });

  it('크기가 그대로인 항목은 앞서 준 것을 그대로 준다', () => {
    const at = (bytes: number) => countedIn(list, [{ name: '가', bytes, done: true }], true).entries;
    const [first, second, third] = [at(10), at(10), at(11)];
    expect(second.every((entry, i) => entry === first[i])).toBe(true);
    expect(third[0]).not.toBe(first[0]);
    expect(third.slice(1).every((entry, i) => entry === first[i + 1])).toBe(true);
    expect(at(0)[0]).toBe(list[0]);
  });
});

it('차례는 두고 내용만 바꾸며, 없어진 것은 빼고 새것은 끝에 놓는다', () => {
  const before = ['가', '나', '다'].map((name) => make(name));
  const now = [make('라', { size: 9 }), make('다', { size: 5 }), make('가', { size: 1 })];
  const next = inOrderOf(before, now, ({ path }) => path);
  expect(names(next)).toEqual(['가', '다', '라']);
  expect(next[1]!.size).toBe(5);
});

it('있는 것을 0%라고 하지 않는다', () => {
  expect([[0, 100], [1, 1000], [5, 1000], [10, 1000], [456, 1000], [1000, 1000], [0, 0]].map(([part, whole]) => shareText(part!, whole!)))
    .toEqual(['0%', '1% 미만', '1% 미만', '1%', '46%', '100%', '0%']);
});
