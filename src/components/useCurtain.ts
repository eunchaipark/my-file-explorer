/**
 * 목록에서 폴더나 묶음을 펼치고 접을 때, 아래에 있던 것이 통째로 밀려 내려가고 올라온다.
 *
 * 줄은 이미 다 바뀐 자리에 있다. 펼칠 때는 그 위를 앞의 모습으로 덮어 두었다가 밀어 내리고,
 * 접을 때는 앞의 모습을 깔아 두고 바뀐 모습을 그 위로 밀어 올린다.
 * 안에 든 것이 화면보다 길어도 보이는 데까지만 움직여서, 얼마가 들었든 빠르기가 고르다.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Entry } from '../bindings/core';
import { glide } from '../lib/glide';
import { PANEL, play, shade, still } from '../lib/motion';
import { openingOf, type Opening } from '../state/tabs';
import { lineAt } from './useInView';

/** 줄이 놓인 자리. `count`가 0이면 묶음의 제목처럼 이름만 있는 줄이다. */
interface Rows {
  mode: string;
  sideways: boolean;
  /** 줄 하나의 높이 */
  row: number;
  strips: readonly { label: string | null; from: number; count: number }[];
  /** 줄마다 시작하는 자리. 마지막은 전체 길이다. */
  starts: readonly number[];
}

interface Lines {
  layout: Rows;
  entries: Entry[];
  /** 무엇을 펼쳐 두었는지. 이것이 바뀌었을 때만 움직인다. */
  open: string;
  /** 정렬처럼 줄이 통째로 바뀌는 것. 함께 바뀌었으면 움직이지 않는다. */
  shape: string;
}

/** 바뀌기 전의 모습 */
interface Before {
  lines: Lines;
  /** `from`번째부터 아래에 있던 줄을 베낀 것 */
  from: number;
  copies: Node[];
  scrolled: number;
  /** 펼친 것이면, 함께 펼친 폴더들 */
  opening: Opening | null;
}

interface Running extends Before {
  cover: HTMLElement;
  stop: () => void;
}

/** 번호는 밀리므로 무엇이 놓인 줄인지로 알아본다. */
function sameLine(a: Lines, b: Lines, i: number): boolean {
  const [one, other] = [a.layout.strips[i]!, b.layout.strips[i]!];
  return one.label === other.label && one.count === other.count && (!one.count || a.entries[one.from] === b.entries[other.from]);
}

/** 처음으로 달라지는 줄 */
function firstChange(a: Lines, b: Lines): number {
  const most = Math.min(a.layout.strips.length, b.layout.strips.length);
  let at = 0;
  while (at < most && sameLine(a, b, at)) at++;
  return at;
}

const heightOf = ({ starts }: Rows, to = starts.length - 1) => starts[to]!;

/** 화면에 있는 줄 가운데 `from`번째부터 `to`번째 앞까지를 베낀 것 */
const copy = (rows: HTMLElement, from: number, to: number) =>
  [...rows.children]
    .filter((line) => line instanceof HTMLElement && Number(line.dataset.strip) >= from && Number(line.dataset.strip) < to)
    .map((line) => line.cloneNode(true));

/** 맨 위에 보이던 것부터 보아, 남아 있는 첫 줄이 얼마나 움직였는지 */
function driftOf(before: Lines, after: Lines, top: number): number {
  const nameOf = ({ layout, entries }: Lines, at: number) => {
    const strip = layout.strips[at]!;
    return strip.count ? entries[strip.from]!.path : `= ${strip.label}`;
  };
  const places = new Map(after.layout.strips.map((_, at) => [nameOf(after, at), after.layout.starts[at]!]));
  const { starts, strips } = before.layout;
  for (let at = 0; at < strips.length; at++) {
    const now = starts[at + 1]! > top ? places.get(nameOf(before, at)) : undefined;
    if (now !== undefined) return now - starts[at]!;
  }
  return heightOf(after.layout) - heightOf(before.layout);
}

/** 펼친 폴더 안의 것이 적어도 이만큼은 보이게 한다. */
const PEEK = 8;

/**
 * `roof`는 위쪽 막대와 열 제목에 가린 높이. `jumped`에는 펼치거나 접기 직전에 스크롤을 옮긴 만큼을 적어 둔다.
 * 덮어서 움직이면 참을 돌려준다. 그때는 줄마다 따로 미끄러지지 않아야 한다.
 */
export function useCurtain(
  rows: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>, roof: number, now: Lines, jumped: RefObject<number>,
): boolean {
  const last = useRef(now);
  const next = useRef<Before | null>(null);
  const running = useRef<Running | null>(null);
  const before = last.current;

  if (before.open !== now.open && before.shape === now.shape && !now.layout.sideways && rows.current && !still()) {
    const from = firstChange(before, now);
    const adds = now.layout.strips.length > before.layout.strips.length;
    const over = now.layout.strips[from - 1];
    const opening = adds && over?.count ? openingOf(now.entries[over.from]!.path) : null;
    // 사용자가 펼친 것만 움직인다. 앱을 켜거나 돌아와서 펼쳐 둔 것이 하나씩 읽히는 것은 그냥 나온다.
    if (over && (!adds || !over.count || opening)) {
      const first = running.current;
      // 움직이는 동안 보일 줄만 베낀다. 스크롤을 옮겼으면 옮기기 전에 보이던 데까지다.
      const [view, { starts, row }] = [scroller.current!, before.layout];
      const to = lineAt(starts, view.scrollTop - jumped.current + view.clientHeight - rows.current.offsetTop + row * PEEK) + 1;
      // 여러 폴더를 한꺼번에 펼치면 읽는 대로 하나씩 나온다. 앞의 것이 덜 끝났으면 한 번의 움직임으로 합친다.
      next.current = first && opening && first.opening === opening
        ? { ...first, from: Math.min(from, first.from), copies: [...copy(rows.current, from, first.from), ...first.copies] }
        : { lines: before, from, copies: copy(rows.current, from, to), scrolled: view.scrollTop, opening };
    }
  }
  last.current = now;
  const covers = next.current !== null;

  useLayoutEffect(() => {
    const made = next.current;
    next.current = null;
    const jump = jumped.current;
    jumped.current = 0;
    if (!made) return;
    const [view, list] = [scroller.current!, rows.current!];
    const { from, copies, opening } = made;
    const { layout } = last.current;
    const start = heightOf(layout, from);
    const grown = heightOf(layout) - heightOf(made.lines.layout);
    const [adds, height] = [grown > 0, Math.abs(grown)];
    const seen = { top: view.scrollTop + roof - list.offsetTop, bottom: view.scrollTop + view.clientHeight - list.offsetTop };
    // 줄이 줄어 스크롤이 당겨졌으면 목록 전체도 그만큼 미끄러져 내려온다.
    const pulled = Math.max(made.scrolled - view.scrollTop, 0);
    // 화면 맨 아래의 폴더나 묶음을 펼쳤으면 안에 든 것이 보이게 올린다. 그것이 위로 사라질 만큼 올리지는 않는다.
    const peek = layout.row * PEEK;
    const hidden = Math.min(start + Math.min(height, peek) - seen.bottom, layout.starts[from - 1]! - seen.top);
    if (adds && (!opening || opening.paths.size === 1) && hidden > 0) glide(view, view.scrollTop + hidden);

    // 올리는 중에 새로 보일 자리까지 덮는다.
    const room = adds ? Math.min(seen.bottom + peek, heightOf(layout)) - start : seen.bottom - start + pulled;
    // 보고 있는 자리보다 아래에서 바뀌었으면 보이는 것은 그대로다. 위에서 바뀌었으면 보던 줄이 밀리지 않게 스크롤을 옮긴다.
    if (room <= 0 || start > seen.bottom + peek) return;
    const was = made.scrolled + roof - list.offsetTop;
    if (start <= was) return void (view.scrollTop = made.scrolled + driftOf(made.lines, last.current, was));

    // 앞의 것이 덜 끝났으면 거기서 이어 간다.
    const first = running.current;
    const already = first && first.lines === made.lines ? new DOMMatrix(getComputedStyle(first.cover).transform).f : 0;
    first?.stop();
    const { host, root } = shade('curtain');
    Object.assign(host.style, { top: `${start}px`, height: `${room}px` });
    const layer = (lines: Node[], shift = 0) => {
      const box = Object.assign(document.createElement('div'), { className: 'list' });
      box.dataset.mode = layout.mode;
      const inside = Object.assign(document.createElement('div'), { className: 'rows' });
      inside.style.top = `${shift - start}px`;
      inside.append(...lines);
      box.append(inside);
      root.append(box);
      return box;
    };
    if (!adds) layer(copies, jump);
    const cover = layer(adds ? copies : copy(list, from, lineAt(layout.starts, start + room) + 1));
    list.append(host);

    const far = Math.min(height, room);
    const at = (offset: number): Keyframe => ({ transform: `translateY(${offset}px)` });
    const time = 200 + Math.min(far * 0.4, PANEL - 200);
    const slide = play(cover, adds ? [at(already), at(far)] : [at(far), at(0)], time)!;
    const follow = pulled > 1 ? play(list, [at(-pulled), at(0)], time) : null;
    const stop = () => {
      running.current = null;
      host.remove();
      slide.cancel();
      follow?.cancel();
    };
    slide.onfinish = stop;
    running.current = { ...made, cover, stop };
  });
  return covers;
}
