/**
 * 목록이 어떻게 바뀌든 보던 것은 화면의 그 자리에 있다.
 *
 * - 보기, 크기, 너비를 바꾸면 고른 것이 그대로 있다. 고른 것이 보이지 않으면 맨 위에 보이던 것이고, Ctrl+휠이면 가리키던 것이다.
 * - 보고 있는 자리보다 위에 파일이 생기거나 지워져도 보던 줄은 밀리지 않는다.
 * - 정렬하거나 거르면 처음부터 보여 준다. 거르기를 지우면 그 안에서 고른 것이 그 자리에 있고, 고르지 않았으면 거르기 전의 자리로 돌아간다.
 *
 * 펼치고 접을 때는 `useCurtain`이 맡는다.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { ViewMode } from '../bindings/core';
import { driftOf, firstSeen, holdOf, scrollFor, type Hold, type Sight } from '../lib/anchor';
import { stopGlide } from '../lib/glide';
import { sameShape } from '../lib/layout';
import { restOf, scrollOf } from '../state/tabs';

/** Ctrl+휠을 굴리며 가리킨 것. 마우스를 움직이지 않고 이어서 굴리면 처음에 가리킨 것 그대로다. */
export interface Pointed {
  path: string | null;
  x: number;
  y: number;
  fresh: boolean;
}

/** 보기를 바꾸면 목록을 통째로 새로 그릴 때도 있다. 그때 넘겨줄 것 */
const left = new Map<string, { dir: string | null; mode: ViewMode; hold: Hold | null }>();

/** 이 폴더를 다른 모양으로 보다가 왔으면, 보던 것이 있던 자리. 한 번만 꺼낸다. */
export function takeLeft(pane: string, dir: string | null, now: Sight): number | null {
  const from = left.get(pane);
  left.delete(pane);
  return from?.hold && from.dir === dir && from.mode !== now.layout.mode ? scrollFor(now, from.hold) : null;
}

/**
 * 스크롤을 옮겨야 하면 옮겨 갈 자리를 돌려준다. 그 자리의 줄을 이번에 함께 그려야 빈 곳이 보이지 않는다.
 * `owner`는 보고 있는 목록일 때만 있고, `follows`는 옆 단처럼 고른 것을 늘 보여 주어야 하는 목록인지
 */
export function useAnchor(
  scroller: RefObject<HTMLElement | null>, now: Sight, placed: RefObject<boolean>, pointed: RefObject<Pointed | null>,
  { owner, dir, follows }: { owner: string | null; dir: string | null; follows: boolean },
): number | null {
  const last = useRef(now);
  const next = useRef<number | null>(null);
  const kept = useRef<{ hold: Hold | null; cursor: string | null; scrolled: number } | null>(null);
  const before = last.current;

  /** 지금 붙잡아야 할 것. 스스로 스크롤하지 않았으면 앞서 붙잡은 것 그대로라, 이리저리 바꾸어 보아도 조금씩 밀리지 않는다. */
  const grab = (sight: Sight, scrolled: number): Hold | null => {
    const { current } = kept;
    if (!pointed.current?.fresh && current && current.cursor === sight.cursor && Math.abs(current.scrolled - scrolled) < 1) return current.hold;
    const byWheel = pointed.current?.fresh ? holdOf(sight, pointed.current.path, scrolled) : null;
    if (pointed.current) pointed.current.fresh = false;
    const chosen = byWheel ?? holdOf(sight, sight.cursor, scrolled);
    const first = chosen || scrolled < 1 ? null : firstSeen(sight, scrolled);
    return chosen ?? (first === null ? null : { path: sight.entries[first]!.path, at: 0 });
  };

  const decide = (): number | null => {
    if (before.layout === now.layout || !scroller.current || !placed.current) return null;
    const scrolled = scroller.current[before.layout.sideways ? 'scrollLeft' : 'scrollTop'];
    if (before.query !== now.query) {
      const hold = now.query ? null : holdOf(before, now.cursor, scrolled);
      return hold ? scrollFor(now, hold) : now.query || owner === null ? 0 : Math.min(restOf(owner), now.most);
    }
    if (before.order !== now.order) return follows && now.cursor !== null ? scrollFor(now, { path: now.cursor, at: 0.5 }) : 0;
    if (!before.layout.strips.length || !now.layout.strips.length) return null;
    if (!sameShape(before.layout, now.layout)) {
      const hold = grab(before, scrolled);
      const to = hold ? scrollFor(now, hold) : 0;
      kept.current = { hold, cursor: now.cursor, scrolled: to ?? 0 };
      return to;
    }
    // 맨 위를 보고 있으면 새로 생긴 것이 위에서 나온다.
    const drift = before.entries === now.entries || before.open !== now.open || scrolled < 1 ? 0 : driftOf(before, now, scrolled);
    return drift ? Math.min(Math.max(scrolled + drift, 0), now.most) : null;
  };
  if (before !== now) next.current = decide() ?? next.current;
  last.current = now;

  const { sideways } = now.layout;
  useLayoutEffect(() => {
    const to = next.current;
    next.current = null;
    if (to === null) return;
    const view = scroller.current!;
    stopGlide(view);
    view.scrollTo({ [sideways ? 'left' : 'top']: to, behavior: 'instant' });
    if (kept.current) kept.current.scrolled = view[sideways ? 'scrollLeft' : 'scrollTop'];
  });

  const leave = useRef(() => {});
  leave.current = () => {
    if (owner !== null && last.current.layout.strips.length) {
      left.set(owner, { dir, mode: last.current.layout.mode, hold: grab(last.current, scrollOf(owner)) });
    }
  };
  useLayoutEffect(() => () => leave.current(), []);

  return next.current;
}
