/** 목록이 바뀐 다음에도 보던 것이 화면의 그 자리에 오게 하는 스크롤. 화면과 상관없는 계산만 한다. */

import type { Entry } from '../bindings/core';
import { stripOf, stripSize, type Layout } from './layout';
import { parentOf } from './paths';

/** 목록의 지금 모습. 자리는 모두 스크롤하는 방향으로 잰다. */
export interface Sight {
  layout: Layout;
  entries: Entry[];
  indexOf: ReadonlyMap<string, number>;
  cursor: string | null;
  /** 정렬과 묶기 */
  order: string;
  /** 이름으로 거르는 글 */
  query: string;
  /** 무엇을 펼치고 접어 두었는지 */
  open: string;
  /** 첫 줄이 놓이는 자리와, 보이는 곳이 끝나는 자리 */
  lead: number;
  end: number;
  /** 스크롤이 갈 수 있는 끝 */
  most: number;
  /** 이 항목이 가려지지 않는 맨 위. 트리에서는 위에 붙어 있는 줄들의 바로 아래다. */
  roofOf: (index: number) => number;
  /** 제자리는 지나갔지만 위에 붙어 있어서 보이는지 */
  isPinned: (index: number, scrolled: number) => boolean;
}

/** 붙잡아 둔 것. `at`은 보이는 곳의 처음을 0, 끝을 1로 볼 때 그 줄의 가운데가 있던 자리다. */
export interface Hold {
  path: string;
  at: number;
}

/** 반 넘게 보이는 것이면 그 자리를 붙잡는다. */
export function holdOf(sight: Sight, path: string | null | undefined, scrolled: number): Hold | null {
  const index = path == null ? undefined : sight.indexOf.get(path);
  if (index === undefined) return null;
  const { layout, lead, end } = sight;
  const strip = stripOf(layout, index);
  const roof = sight.roofOf(index);
  const start = sight.isPinned(index, scrolled) ? roof : lead + layout.starts[strip]! - scrolled;
  const middle = start + stripSize(layout, strip) / 2;
  return middle < roof || middle > end ? null : { path: path!, at: (middle - lead) / (end - lead) };
}

/** 맨 위에 반 넘게 보이는 줄의 첫 항목 */
export function firstSeen({ layout, lead, roofOf }: Sight, scrolled: number): number | null {
  const { starts, strips } = layout;
  let [low, high] = [0, strips.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lead + starts[middle + 1]! > scrolled) high = middle;
    else low = middle + 1;
  }
  for (let at = low; at < strips.length; at++) {
    const { from, count } = strips[at]!;
    if (count && lead + starts[at]! - scrolled + stripSize(layout, at) / 2 >= roofOf(from)) return from;
  }
  return null;
}

/** 붙잡아 둔 것이 그 자리에 오는 스크롤. 다른 보기에서는 나오지 않는 것이면 그것이 든 폴더를 찾는다. */
export function scrollFor(sight: Sight, { path, at }: Hold): number | null {
  const { layout, indexOf, lead, end } = sight;
  let shown: string | null = path;
  while (shown !== null && !indexOf.has(shown)) shown = parentOf(shown);
  if (shown === null) return null;
  const index = indexOf.get(shown)!;
  const strip = stripOf(layout, index);
  const size = stripSize(layout, strip);
  const wanted = lead + at * (end - lead) - size / 2;
  const start = Math.max(Math.min(wanted, end - size), sight.roofOf(index));
  // 묶음의 첫 줄이 맨 위에 오면 제목까지 보이게 한다.
  const title = start === lead && strip > 0 && !layout.strips[strip - 1]!.count ? stripSize(layout, strip - 1) : 0;
  return Math.min(Math.max(lead + layout.starts[strip]! - title - start, 0), sight.most);
}

/** 파일이 늘고 줄었을 때, 맨 위에 보이던 것이 밀린 만큼. 그것이 없어졌으면 그 위에 있던 것으로 잰다. */
export function driftOf(before: Sight, now: Sight, scrolled: number): number {
  const first = firstSeen(before, scrolled);
  if (first === null) return 0;
  const stays = (index: number) => now.indexOf.has(before.entries[index]!.path);
  let at = first;
  while (at >= 0 && !stays(at)) at--;
  if (at < 0) for (at = first; at < before.entries.length && !stays(at);) at++;
  if (at >= before.entries.length) return 0;
  const startIn = ({ layout }: Sight, index: number) => layout.starts[stripOf(layout, index)]!;
  return startIn(now, now.indexOf.get(before.entries[at]!.path)!) - startIn(before, at);
}
