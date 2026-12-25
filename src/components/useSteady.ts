import { useEffect, useRef, useState } from 'react';
import { inOrderOf } from '../lib/sizes';

/** 세는 동안 이만큼마다 줄의 차례를 다시 정한다. */
const PACE = 1000;
/** 마우스가 멈춘 지 이만큼 지나야 줄을 옮긴다. */
const CALM = 700;

/**
 * 크기가 계속 바뀌는 동안에도 누르려는 줄이 달아나지 않게 한다. 적힌 것은 바로 고치고, 줄의 차례는 뜸하게, 마우스가 멈춰 있을 때만 바꾼다.
 * `shape`는 정렬처럼 사용자가 정한 것이라, 달라지면 바로 새 차례로 놓는다. `keyOf`는 내용이 바뀌어도 같은 것인지 알아보는 데 쓴다.
 * `moved`는 목록 위에서 마우스가 움직일 때마다 부른다.
 */
export function useSteady<T>(
  sorted: T[], on: boolean, counting: boolean, shape: string, keyOf: (one: T) => unknown,
): { entries: T[]; moved: () => void } {
  const [, redraw] = useState(0);
  const last = useRef({ shape, sorted, entries: sorted, calm: false, moved: 0 });
  const now = last.current;
  if (now.sorted !== sorted || now.shape !== shape || now.calm) {
    const kept = on && now.shape === shape && !now.calm ? inOrderOf(now.entries, sorted, keyOf) : sorted;
    const entries = kept.every((entry, i) => entry === sorted[i]) ? sorted : kept;
    Object.assign(now, { shape, sorted, entries, calm: false });
  }
  const settled = now.entries === sorted;
  useEffect(() => {
    if (settled) return;
    const timer = setInterval(() => {
      if (performance.now() - now.moved < CALM) return;
      now.calm = true;
      redraw((n) => n + 1);
    }, counting ? PACE : CALM / 2);
    return () => clearInterval(timer);
  }, [settled, counting]);
  return { entries: now.entries, moved: () => void (now.moved = performance.now()) };
}
