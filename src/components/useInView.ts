/**
 * 긴 목록에서 지금 보이는 줄.
 *
 * 모든 줄의 자리를 이미 알고 있어서 재어 볼 것이 없다. 보이는 줄과 그 앞뒤를 넉넉히 그려 두고, 더 그려 둔 것이
 * 얼마 남지 않았을 때만 이어서 그린다. 그 사이에는 아무 일도 하지 않으므로 느린 컴퓨터에서도 스크롤이 끊기지 않는다.
 */

import { useReducer, useRef } from 'react';
import { flushSync } from 'react-dom';

export interface Long {
  /** 줄마다 시작하는 자리. 마지막은 전체 길이다. */
  starts: readonly number[];
  /** 스크롤하는 곳에서 첫 줄이 놓이는 자리 */
  lead: number;
  /** 보이는 길이 */
  room: number;
  /** 스크롤이 갈 수 있는 끝. 목록이 짧아지면 여기까지 당겨진다. */
  most: number;
}

/** 그릴 줄. `to`번째는 들어가지 않는다. */
type Span = readonly [from: number, to: number];
/** 스크롤한 자리를 알린다. `changes`는 곧이어 줄도 바뀐다는 뜻이다. 그때 새 자리에서 한 번만 그리고, 그때까지 보이던 줄은 그대로 둔다. */
export type Look = (at: number, changes?: boolean) => void;

/** 가는 쪽과 지나온 쪽에 더 그려 두는 만큼. 보이는 길이에 견준 것이다. */
const AHEAD = 0.6;
const BEHIND = 0.3;
/** 더 그려 둔 것이 이만큼 남으면 이어서 그린다. */
const SPARE = 0.2;

/** 그 자리에 걸쳐 있는 줄 */
export function lineAt(starts: readonly number[], at: number): number {
  let [low, high] = [0, Math.max(starts.length - 2, 0)];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= at) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** `at`까지 스크롤했을 때 보이는 줄. 위로 `before`, 아래로 `after`만큼 더 본다. */
export const spanOf = ({ starts, lead, room }: Long, at: number, before = 0, after = before): Span =>
  starts.length < 2 || room <= 0 ? [0, 0] : [lineAt(starts, at - lead - room * before), lineAt(starts, at - lead + room * (1 + after)) + 1];

const holds = (outer: Span, inner: Span) => outer[0] <= inner[0] && outer[1] >= inner[1];

let movedAt = -Infinity;
/** 어느 목록이든 스크롤하는 중인지. 그동안은 급하지 않은 움직임을 쉰다. */
export const isRolling = () => performance.now() - movedAt < 150;

/**
 * 그릴 줄과, 스크롤할 때마다 불러 줄 것을 돌려준다. `from`은 처음에 스크롤해 둘 자리다.
 * `to`는 이번에 스크롤을 옮길 자리다. 옮긴 다음에 그리면 잠깐 비어 보이므로 미리 알려 준다.
 */
export function useInView(long: Long, { from = 0, to = null }: { from?: number; to?: number | null } = {}): [Span, Look] {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const now = useRef({ long, at: from, back: false, span: [0, 0] as Span }).current;
  // 옮길 자리는 목록에서 새로 받았을 때 한 번만 쓴다. 스크롤해서 다시 그릴 때도 쓰면 떠나온 자리를 그려서, 보는 데가 빈다.
  const moved = now.long === long ? null : to;
  // 크기를 재기 전에는 어디까지 갈 수 있는지 모른다.
  if (long.room > 0) now.at = Math.min(moved ?? now.at, long.most);
  // 폴더를 열거나 보기를 바꿔 모두 새로 그릴 때는 보이는 것만 얼른 내놓는다. 나머지는 스크롤을 시작하면 이어서 그린다.
  if (now.long.starts !== long.starts || now.span[1] === 0) now.span = spanOf(long, now.at, SPARE);
  else if (!holds(now.span, spanOf(long, now.at, SPARE))) now.span = now.back ? spanOf(long, now.at, AHEAD, BEHIND) : spanOf(long, now.at, BEHIND, AHEAD);
  now.long = long;
  const look: Look = (at, changes = false) => {
    movedAt = performance.now();
    if (at !== now.at) [now.at, now.back] = [at, at < now.at];
    if (changes) return;
    // 벌써 빈 데가 보일 만큼 멀리 왔으면 이번 장면에 그리고, 아직 남았으면 틈이 날 때 그린다.
    if (!holds(now.span, spanOf(now.long, at))) flushSync(redraw);
    else if (!holds(now.span, spanOf(now.long, at, SPARE))) redraw();
  };
  return [now.span, look];
}

/** 높이가 모두 같은 줄의 자리 */
export const evenly = (count: number, size: number) => Array.from({ length: count + 1 }, (_, i) => i * size);

/** 그 줄이 다 보이게 하는 스크롤. 이미 보이면 지금 자리다. `tail`은 아래쪽에서 가려지는 길이다. */
export function scrollToSee({ starts, lead, room, most }: Long, line: number, at: number, tail = 0): number {
  const [start, end] = [lead + starts[line]!, lead + starts[line + 1]!];
  const to = end > at + room - tail ? end + tail - room : start < at + lead ? start - lead : at;
  return Math.min(Math.max(to, 0), most);
}
