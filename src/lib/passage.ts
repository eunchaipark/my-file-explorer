/**
 * 오른쪽 패널이 오가면서 자리가 달라진 것들을, 있던 곳에서 새 자리까지 옮긴다.
 *
 * 너비를 장면마다 조금씩 바꾸면 그때마다 목록을 다시 놓고 다시 칠해야 해서, 미리보기를 읽느라 바쁜 순간에 함께 끊긴다.
 * 그래서 다 움직인 다음의 모습으로 한 번만 놓는다. 그려 둔 것을 옮기기만 하는 움직임은 화면의 다른 일을 기다리지 않는다.
 */

import { fadeOut, PANEL, PASS, play, type Gone } from './motion';

/**
 * 자리가 달라질 수 있는 것과, 너비까지 달라졌을 때 맞춰 볼 곳. 0은 왼쪽 끝, 1은 오른쪽 끝이다.
 * 안에 든 것은 담은 것보다 뒤에 적는다. 담은 것이 움직인 만큼은 빼고 움직인다.
 */
const PARTS: readonly (readonly [selector: string, at: number])[] = [
  ['.slab, .home > *', 0],
  ['.toolbar > :not(.path), .values, .aside, .home-head > *, .recent > small, .tidy-ask > button, .tidy-foot > button, .clean-over > button, .clean-end', 1],
  ['.crumbs > *, .star, .survey > *, .status > *, .columns > .column, .values > .cell, .step, .folder-card, .home-start > *, .tidy-ask > .segmented, .tidy-say, .tidy-asks > button, .tidy-side, .clean-bar, .clean-legend > li', 0],
  ['.tidy-tools > .segmented, .tidy-acts', 1],
  ['.dock > *, .empty > *, .list:is([data-mode="medium"], [data-mode="large"], [data-mode="extraLarge"]) .row', 0.5],
  ['.list:is([data-mode="small"], [data-mode="tiles"]) .row', 0],
];
/** 여기에 든 것이 새로 나오거나 없어지면 흐릿하게 바뀐다. */
const SOFT = '.crumbs, .columns, .values, .strip, .tidy-ask';
/** 테두리가 있어 너비가 바뀌는 것이 보이는 것. 앞뒤의 모습을 겹쳐 바꾼다. */
const FRAMED = '.folder-card, .tidy-say';
/** 안에 글자가 없어 옆으로 늘이고 줄여도 되는 것 */
const BARE = '.clean-bar';

interface Part {
  element: HTMLElement;
  /** 들어 있던 곳 */
  bed: Element;
  box: DOMRect;
  at: number;
  /** 화면에 보이는 높이에 있는지 */
  seen: boolean;
}
interface Shift { x: number; y: number }

export interface Scene {
  /** 여러 줄에 걸쳐 놓이는 칸은 줄이 바뀌면 새로 만들어지므로, 그것이 아니라 번호로 알아본다. */
  parts: Map<Element | string, Part>;
  rows: Element | null;
  /** 패널과 맞닿는 것. 폴더 정리에서는 오른쪽에 놓인 칸이다. */
  body: HTMLElement | null;
  /** 보고 있는 목록의 오른쪽 끝 */
  edge: number;
  whole: boolean;
}

/** 지금 놓인 자리. 움직이는 중이면 움직이고 있는 자리다. `whole`이 거짓이면 패널만 본다. */
export function look(shell: HTMLElement, whole: boolean): Scene {
  const parts: Scene['parts'] = new Map();
  const { top, bottom } = shell.querySelector('.main')!.getBoundingClientRect();
  for (const [selector, at] of whole ? PARTS : PARTS.slice(0, 1)) {
    // 큰 미리보기는 스스로 나오고 들어간다.
    for (const element of shell.querySelectorAll<HTMLElement>(`:is(${selector}):not(.preview *)`)) {
      const box = element.getBoundingClientRect();
      const seen = box.bottom > top && box.top < bottom;
      if (box.width) parts.set(element.dataset.i ?? element, { element, bed: element.parentElement!, box, at, seen });
    }
  }
  const pane = shell.querySelector('.pane')!;
  const body = pane.querySelector<HTMLElement>('.pane-body, .tidy-side[data-edge]');
  return { parts, rows: shell.querySelector('.rows'), body, edge: pane.getBoundingClientRect().right, whole };
}

/** 앞의 자리에서 지금 자리까지 옮긴다. */
export function follow(shell: HTMLElement, before: Scene): Animation[] {
  const now = look(shell, before.whole);
  const pane = shell.querySelector<HTMLElement>('.pane')!;
  const moves: (Animation | null)[] = [];
  const shifts = new Map<Element, Shift>();
  const fresh: Part[] = [];
  const gone: Gone[] = [];
  const from = ({ x, y }: Shift) => `translate(${x}px, ${y}px)`;
  const move = (element: Element, shift: Shift, part?: string) => {
    if (Math.abs(shift.x) > 0.5 || Math.abs(shift.y) > 0.5) moves.push(play(element, [{ transform: from(shift) }, { transform: 'none' }], PANEL, part));
  };
  /** 담은 것이 움직이는 만큼 */
  const carried = (element: Element | null): Shift => (!element || element === shell ? { x: 0, y: 0 } : shifts.get(element) ?? carried(element.parentElement));

  // 다른 폴더로 가면서 패널이 접히면 새 목록은 스스로 들어온다.
  const known = (key: Element | string) => typeof key !== 'string' || now.rows === before.rows;
  for (const [key, part] of now.parts) {
    if (!known(key)) continue;
    const { element, bed, box, at, seen } = part;
    const old = before.parts.get(key);
    if (!old) {
      if (seen) fresh.push(part);
      continue;
    }
    const outer = carried(bed);
    const shift = { x: old.box.left + old.box.width * at - box.left - box.width * at, y: old.box.top - box.top };
    const own = { x: shift.x - outer.x, y: shift.y - outer.y };
    shifts.set(element, shift);
    if (!seen && !old.seen) continue;
    if (Math.abs(old.box.width - box.width) > 1 && element.matches(FRAMED)) {
      moves.push(play(element, [{ transform: from(own), opacity: 0 }, { transform: 'none', opacity: 1 }], PANEL));
      gone.push({ element: element.cloneNode(true) as Element, bed, box: old.box, x: -shift.x, y: -shift.y, time: PANEL });
    } else if (element.matches(BARE)) {
      moves.push(play(element, [{ transform: `${from(own)} scaleX(${old.box.width / box.width})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], PANEL));
    } else move(element, own);
  }

  // 경로는 한 줄이 통째로 미끄러진다. 나오는 것과 없어지는 것도 폴더 이름과 함께 간다.
  const name = shifts.get(pane.querySelector('.crumbs > [aria-current]')!)?.x ?? 0;
  const beds = new Set([...before.parts.values()].map(({ bed }) => bed));
  for (const { element, bed } of fresh) {
    if (bed.matches('.crumbs')) moves.push(play(element, [{ transform: from({ x: name, y: 0 }), opacity: 0 }, { transform: 'none', opacity: 1 }], PANEL));
    // 칸은 다른 칸이 비켜난 다음에 나온다.
    else if (bed.matches('.strip')) moves.push(play(element, [{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], PANEL));
    else if (bed.matches(SOFT) && beds.has(bed)) moves.push(play(element, [{ opacity: 0 }, { opacity: 1 }], PANEL));
  }

  const { body } = now;
  if (!before.whole || !body) return moves.filter((one) => one !== null);
  const slab = shifts.get(shell.querySelector('.slab')!)?.x ?? 0;
  // 큰 미리보기가 덮은 목록은 패널이 오가도 제자리에 있다.
  const edge = Math.abs(before.edge - now.edge) > 0.5 ? slab : 0;
  const view = body.querySelector<HTMLElement>(':scope > .scroller, :scope > :is(.list, .tidy-pane) > .scroller');
  const lid = view && body.matches('.pane-body') ? Number.parseFloat(getComputedStyle(view).paddingTop) : 0;
  // 폴더 정리에서 옆 칸이 새로 나오거나 비켜나면 막대도 그 칸과 함께 간다.
  const stays = body.matches('.pane-body') || body === before.body;
  body.style.setProperty('--hem', stays ? '' : '0px');
  drawThumb(body, stays ? view : null, lid);
  if (stays) for (const part of ['::before', '::after']) move(body, { x: edge - carried(body).x, y: 0 }, part);

  const path: Gone[] = [];
  for (const [key, { element, bed, box, seen }] of before.parts) {
    if (!seen || now.parts.has(key) || !known(key) || element.isConnected || !bed.matches(SOFT)) continue;
    if (bed.matches('.crumbs')) path.push({ element, bed, box, x: -name, y: 0, time: PASS });
    else if (typeof key === 'string' || bed.isConnected) gone.push({ element, bed, box, x: typeof key === 'string' ? 0 : -edge, y: 0, time: PASS });
  }
  const { left, bottom } = pane.getBoundingClientRect();
  fadeOut(pane, gone, `inset(${lid}px -100vw ${bottom - body.getBoundingClientRect().bottom}px 0)`);
  fadeOut(pane, path, `inset(0 -100vw 0 ${(path[0]?.bed.getBoundingClientRect().left ?? 0) - left}px)`);
  return moves.filter((one) => one !== null);
}

/** 스크롤 막대는 제자리에 바로 놓이므로, 움직이는 동안에는 같은 모양을 그려 함께 옮긴다. shell.css의 `.pane-body::before` */
function drawThumb(body: HTMLElement, view: HTMLElement | null, lid: number) {
  const over = view && view.offsetWidth > view.clientWidth ? view.scrollHeight - view.clientHeight : 0;
  const track = view ? view.clientHeight - lid : 0;
  const length = over > 0 ? (track * view!.clientHeight) / view!.scrollHeight : 0;
  const start = view ? view.getBoundingClientRect().top - body.getBoundingClientRect().top + lid : 0;
  body.style.setProperty('--thumb', `${length}px`);
  body.style.setProperty('--thumb-top', `${start + (over > 0 ? ((track - length) * view!.scrollTop) / over : 0)}px`);
}
