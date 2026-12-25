/** 용량을 센 결과를 목록의 항목에 맞춘다. */

import type { Entry, SizedItem } from '../bindings/core';

const sized = new WeakMap<Entry, Entry>();

/** 차지하는 크기로 고친 항목. 크기가 그대로면 앞서 만든 것을 준다. 그 줄은 다시 그리지 않는다. */
function sizedAs(entry: Entry, bytes: number): Entry {
  if (entry.size === bytes) return entry;
  const before = sized.get(entry);
  if (before?.size === bytes) return before;
  const now = { ...entry, size: bytes };
  sized.set(entry, now);
  return now;
}

export interface Counted {
  entries: Entry[];
  /** 아직 안을 다 세지 못한 폴더 */
  counting: ReadonlySet<string>;
  /** 세지 않는 폴더. 다른 곳을 가리키는 링크가 그렇다. */
  uncounted: ReadonlySet<string>;
  /** 차지하는 크기와 다른, 파일의 진짜 크기 */
  real: ReadonlyMap<string, number>;
}

/** `done`은 다 세었는지. 그전에는 센 것에 없는 폴더도 곧 세게 된다. */
export function countedIn(entries: Entry[], items: SizedItem[], done: boolean): Counted {
  const found = new Map(items.map((item) => [item.name, item]));
  const [counting, uncounted, real] = [new Set<string>(), new Set<string>(), new Map<string, number>()];
  const next = entries.map((entry) => {
    const item = found.get(entry.name);
    if (!item) {
      if (entry.isDir) (done || entry.isLink ? uncounted : counting).add(entry.path);
      return entry;
    }
    if (!item.done) counting.add(entry.path);
    if (!entry.isDir) real.set(entry.path, entry.size);
    return sizedAs(entry, item.bytes);
  });
  return { entries: next, counting, uncounted, real };
}

/** 차례는 `before`대로 두고 내용만 `now`의 것으로 바꾼다. 없어진 것은 빼고, 새로 생긴 것은 끝에 놓는다. */
export function inOrderOf<T>(before: readonly T[], now: readonly T[], keyOf: (one: T) => unknown): T[] {
  const left = new Map(now.map((one) => [keyOf(one), one]));
  const kept = before.flatMap((old) => {
    const [key, one] = [keyOf(old), left.get(keyOf(old))];
    left.delete(key);
    return one === undefined ? [] : [one];
  });
  return [...kept, ...left.values()];
}

/** 전체에서 차지하는 비율을 읽기 쉽게. 있는데도 0%라고 적지 않는다. */
export function shareText(part: number, whole: number): string {
  const percent = whole ? (part / whole) * 100 : 0;
  if (part === 0) return '0%';
  return percent < 1 ? '1% 미만' : `${Math.min(Math.round(percent), 100)}%`;
}
