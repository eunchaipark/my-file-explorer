/**
 * 나누는 방법을 바꾸거나 묶음을 접고 펼치면, 줄과 상자가 있던 자리에서 새 자리로 흘러간다. 어느 파일이 어디로 옮겨 갔는지 눈으로 따라간다.
 *
 * 줄은 곧바로 새 자리에 놓이고 눈에 보이는 모습만 따라온다. 화면 밖에 있던 것도 자리는 알고 있으므로 그쪽 끝에서 들어온다.
 */

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { PANEL, play, shade, still } from '../../lib/motion';

interface Spot { top: number; height: number }

/** 목록에 놓인 것과 그 자리. 이름은 `data-flow`에 적은 것과 같다. 상자는 `#`으로 시작하고, 위와 아래 끝이 따로 움직인다. */
export interface Flow {
  spots: ReadonlyMap<string, Spot>;
  /** 줄의 높이나 찾는 말처럼 목록이 통째로 바뀌는 것. 함께 바뀌었으면 움직이지 않는다. */
  shape: string;
}

/** 바뀌기 전의 모습. 자리는 보이는 곳의 맨 위에서부터 잰다. */
interface Before {
  flow: Flow;
  scrolled: number;
  seen: Map<string, Spot & { copy: HTMLElement }>;
}

const PARTS = '[data-flow]';
/** 비켜난 다음에 나오고, 비켜나기 전에 사라진다. */
const [COMING, GOING] = [[{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], [{ opacity: 1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }]];

export function useFlow(list: RefObject<HTMLElement | null>, view: RefObject<HTMLElement | null>, flow: Flow) {
  const last = useRef(flow);
  const next = useRef<Before | null>(null);
  const stop = useRef<(() => void) | null>(null);

  if (last.current !== flow) {
    if (last.current.shape === flow.shape && list.current && view.current && !still()) {
      const edge = view.current.getBoundingClientRect().top;
      const seen: Before['seen'] = new Map();
      for (const element of list.current.querySelectorAll<HTMLElement>(PARTS)) {
        const { top, height } = element.getBoundingClientRect();
        seen.set(element.dataset.flow!, { top: top - edge, height, copy: element.cloneNode(true) as HTMLElement });
      }
      next.current = { flow: last.current, scrolled: view.current.scrollTop, seen };
    }
    last.current = flow;
  }

  useLayoutEffect(() => {
    const before = next.current;
    next.current = null;
    if (!before) return;
    // 앞의 움직임이 덜 끝났으면 거두어야 새 자리를 잴 수 있다. 어디까지 왔는지는 이미 재어 두었다.
    stop.current?.();
    const box = view.current!;
    const [room, scrolled, edge] = [box.clientHeight, box.scrollTop, box.getBoundingClientRect().top];
    /** 보이는 데를 벗어난 자리는 그쪽 바로 바깥으로 친다. 얼마나 멀리서 오든 빠르기가 고르다. */
    const near = (at: number, height: number) => Math.min(Math.max(at, -height), room);
    const wasAt = (key: string): Spot | undefined => {
      const spot = before.flow.spots.get(key);
      return before.seen.get(key) ?? (spot && { top: spot.top - before.scrolled, height: spot.height });
    };
    /** `top`에 놓인 것을 `from`에서 `to`까지 옮기는 모습 */
    const travel = (key: string, top: number, from: Spot, to: Spot): Keyframe[] => {
      if (!key.startsWith('#')) return [from, to].map((spot) => ({ translate: `0 ${near(spot.top, spot.height) - top}px` }));
      return [from, to].map((spot) => {
        const [start, end] = [near(spot.top, 40), near(spot.top + spot.height, 40)];
        return { translate: `0 ${start - top}px`, height: `${end - start}px` };
      });
    };

    const running: (Animation | null)[] = [];
    // 재는 것을 모두 마친 다음에 움직여야 화면을 여러 번 다시 계산하지 않는다.
    const now = [...list.current!.querySelectorAll<HTMLElement>(PARTS)].map((element) => {
      const { top, height } = element.getBoundingClientRect();
      return { element, key: element.dataset.flow!, at: { top: top - edge, height } };
    });
    for (const { element, key, at } of now) {
      const from = wasAt(key);
      if (!from) running.push(play(element, COMING, PANEL));
      else if (Math.abs(from.top - at.top) > 0.5 || Math.abs(from.height - at.height) > 0.5) running.push(play(element, travel(key, at.top, from, at), PANEL));
    }

    // 없어졌거나 화면 밖으로 나간 것은 베껴 둔 모습이 대신 움직인다.
    const { host, root } = shade('tidy-ghosts');
    const under = Object.assign(document.createElement('div'), { className: 'tidy-list' });
    Object.assign(under.dataset, box.dataset);
    Object.assign(under.style, { position: 'absolute', inset: '0' });
    root.append(under);
    const kept = new Set(now.map(({ key }) => key));
    for (const [key, { top, height, copy }] of before.seen) {
      if (kept.has(key) || top >= room || top + height <= 0) continue;
      Object.assign(copy.style, { position: 'absolute', top: `${top + scrolled}px`, bottom: 'auto', height: `${height}px`, transform: 'none', ...(key.startsWith('=') && { left: '0', right: '0' }) });
      under.append(copy);
      const spot = flow.spots.get(key);
      running.push(play(copy, spot ? travel(key, top, { top, height }, { top: spot.top - scrolled, height: spot.height }) : GOING, PANEL));
    }
    list.current!.append(host);

    const clear = () => {
      if (stop.current === clear) stop.current = null;
      for (const animation of running) animation?.cancel();
      host.remove();
    };
    stop.current = clear;
    void Promise.allSettled(running.map((animation) => animation?.finished)).then(clear);
  }, [flow]);

  useLayoutEffect(() => () => stop.current?.(), []);
}
