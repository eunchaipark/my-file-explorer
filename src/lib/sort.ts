/** 정렬과 묶기 */

import type { Entry, FolderView, SortKey } from '../bindings/core';
import { daysAgo } from './format';
import { kindOf } from './kinds';

/** 숫자, 영어, 한글 순. `2`가 `10`보다 앞에 온다. */
const byName = new Intl.Collator(['en', 'ko'], { numeric: true, sensitivity: 'base' });

export const compareNames = (a: string, b: string) => byName.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** 이름 차례에서 몇 번째였는지 */
const places = new WeakMap<Entry, number>();

/**
 * 이름 차례로 놓는다. 이름을 견주는 일이 정렬에서 가장 오래 걸리므로, 지난번에 알아낸 차례에서 시작한다.
 * 그러면 새로 생긴 것과 이름이 바뀐 것만 자리를 찾으면 된다. 이름이 같은 것끼리는 자리의 수도 같다.
 */
function placed(entries: readonly Entry[]) {
  const list = entries.map((entry) => ({ entry, name: entry.name.normalize('NFC'), place: places.get(entry) ?? Infinity }));
  list.sort((a, b) => (a.place === b.place ? 0 : a.place - b.place));
  list.sort((a, b) => compareNames(a.name, b.name));
  list.forEach((item, i) => {
    const before = list[i - 1];
    item.place = before?.name === item.name ? before.place : i;
    places.set(item.entry, item.place);
  });
  return list;
}

/** 종류의 이름마다 차례를 매긴다. 항목마다 이름을 견주지 않고 수로 견준다. */
function kindPlaces(entries: readonly Entry[]): (entry: Entry) => number {
  const labels = [...new Set(entries.map((entry) => kindOf(entry).label))].sort(compareNames);
  const at = new Map(labels.map((label, i) => [label, i]));
  return (entry) => at.get(kindOf(entry).label)!;
}

/** 폴더가 늘 먼저 온다. `mixed`면 크기 순일 때 파일과 섞는다. 값이 같으면 이름 차례다. */
export function sortEntries(entries: readonly Entry[], key: SortKey, descending: boolean, mixed = false): Entry[] {
  const sign = descending ? -1 : 1;
  const kindAt = key === 'kind' ? kindPlaces(entries) : null;
  const valueOf = (entry: Entry, place: number) => (key === 'name' ? place : kindAt ? kindAt(entry) : entry[key as 'modified' | 'created' | 'size']);
  return placed(entries)
    .map(({ entry, place }) => ({ entry, file: entry.isDir || (mixed && key === 'size') ? 0 : 1, value: valueOf(entry, place) * sign }))
    .sort((a, b) => a.file - b.file || a.value - b.value)
    .map(({ entry }) => entry);
}

interface Shown {
  showHidden: boolean;
  showProtected: boolean;
  mixed?: boolean;
}

/** 목록에 보일 것인지 */
export const isVisible = (entry: Entry, { showHidden, showProtected }: Shown) =>
  (showHidden || !entry.hidden) && (showProtected || !(entry.system && entry.hidden));

const arranged = new WeakMap<Entry[], { by: string; entries: Entry[] }>();

/** 보일 것만 남겨 차례대로 놓는다. 폴더를 많이 펼쳐 두었어도 달라진 폴더만 다시 놓는다. */
export function arrange(source: Entry[], { sort, descending }: Pick<FolderView, 'sort' | 'descending'>, shown: Shown): Entry[] {
  const by = `${sort} ${descending} ${shown.showHidden} ${shown.showProtected} ${shown.mixed}`;
  const before = arranged.get(source);
  if (before?.by === by) return before.entries;
  const entries = sortEntries(source.filter((entry) => isVisible(entry, shown)), sort, descending, shown.mixed);
  arranged.set(source, { by, entries });
  return entries;
}

export interface Group {
  label: string;
  /** 목록에 나올 것. 접어 둔 묶음이면 비어 있다. */
  entries: Entry[];
  /** 이 묶음에 든 수. 트리에서 펼친 폴더의 안은 세지 않는다. */
  size: number;
}

export const oneGroup = (entries: Entry[], label = ''): Group => ({ label, entries, size: entries.length });

/** 접어 둔 묶음은 제목만 남긴다. */
export const shutGroups = (groups: Group[], shut: ReadonlySet<string>): Group[] =>
  shut.size ? groups.map((group) => (shut.has(group.label) ? { ...group, entries: [] } : group)) : groups;

function groupOf(entry: Entry, key: SortKey, now: number): [number, string] {
  switch (key) {
    case 'modified':
    case 'created': {
      const days = daysAgo(entry[key], now);
      if (days <= 0) return [0, '오늘'];
      if (days === 1) return [1, '어제'];
      if (days < 7) return [2, '지난 7일'];
      if (days < 31) return [3, '지난 한 달'];
      const year = new Date(entry[key]).getFullYear();
      return year === new Date(now).getFullYear() ? [4, '올해'] : [5 + 10_000 - year, `${year}년`];
    }
    case 'size': {
      if (entry.isDir) return [0, '폴더'];
      const steps: [number, string][] = [
        [0, '빈 파일'],
        [100 * 1024, '100KB까지'],
        [1024 ** 2, '1MB까지'],
        [100 * 1024 ** 2, '100MB까지'],
        [1024 ** 3, '1GB까지'],
      ];
      const at = steps.findIndex(([max]) => entry.size <= max);
      return at < 0 ? [6, '1GB보다 큼'] : [at + 1, steps[at]![1]];
    }
    case 'kind':
      return [entry.isDir ? 0 : 1, kindOf(entry).label];
    case 'name': {
      const first = entry.name.normalize('NFC')[0] ?? '';
      const code = first.charCodeAt(0) - 0xac00;
      if (code >= 0 && code < 11172) {
        // 된소리는 예사소리와 함께 묶는다. ㄲ → ㄱ
        const lead = 'ㄱㄱㄴㄷㄷㄹㅁㅂㅂㅅㅅㅇㅈㅈㅊㅋㅌㅍㅎ'[Math.floor(code / 588)]!;
        return [100 + lead.charCodeAt(0), lead];
      }
      if (/[a-z]/i.test(first)) return [first.toUpperCase().charCodeAt(0), first.toUpperCase()];
      return /[0-9]/.test(first) ? [1, '0–9'] : [0, '기호'];
    }
  }
}

export function groupEntries(entries: Entry[], view: FolderView, now = Date.now()): Group[] {
  if (!view.group) return [oneGroup(entries)];
  const groups = new Map<string, { rank: number; entries: Entry[] }>();
  for (const entry of entries) {
    const [rank, label] = groupOf(entry, view.group, now);
    const group = groups.get(label);
    if (group) group.entries.push(entry);
    else groups.set(label, { rank, entries: [entry] });
  }
  return [...groups]
    .sort(([a, x], [b, y]) => x.rank - y.rank || compareNames(a, b))
    .map(([label, { entries }]) => oneGroup(entries, label));
}
