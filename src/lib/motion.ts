/**
 * 움직임. CSS만으로는 되지 않는 것을 모아 둔다.
 *
 * 화면은 늘 끝난 상태로 바로 바뀌고, 눈에 보이는 모습만 그 자리까지 따라온다.
 * 그래서 움직이는 중에 다른 곳을 눌러도 기다리지 않고, 키보드와 포커스도 움직임을 모른다.
 */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** styles/tokens.css의 값과 같다. */
const EASE = 'cubic-bezier(0.3, 0.2, 0.2, 1)';
export const MOVE = 260;
export const PANEL = 340;
const LEAVE = 180;
/** 메뉴가 닫히는 시간 */
const CLOSE = 130;
/** 앞뒤의 목록이 겹쳐 보이는 시간 */
export const PASS = 120;

/** `EASE`가 지나는 자리. 시간을 고르게 나눠 미리 셈해 둔다. */
const CURVE = (() => {
  const bend = (t: number, a: number, b: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  let t = 0;
  return Float32Array.from({ length: 257 }, (_, i) => {
    while (t < 1 && bend(t, 0.3, 0.2) < i / 256) t += 1 / 2048;
    return bend(t, 0.2, 1);
  });
})();

/** `EASE`와 같은 빠르기로, 시간이 `part`만큼 지났을 때 얼마나 갔는지. 캔버스에 그리는 것처럼 직접 움직일 때 쓴다. */
export function easeAt(part: number): number {
  if (!(part > 0)) return 0;
  if (part >= 1) return 1;
  const at = Math.floor(part * 256);
  return CURVE[at]! + (CURVE[at + 1]! - CURVE[at]!) * (part * 256 - at);
}

/** 설정에서 ‘부드럽게 움직이기’를 껐는지 */
export const still = () => document.documentElement.hasAttribute('data-still');

/** `part`를 적으면 `::after`처럼 그 요소에 딸린 것이 움직인다. */
export function play(element: Element | null | undefined, frames: Keyframe[], duration = MOVE, part?: string): Animation | null {
  return !element || still() ? null : element.animate(frames, { duration, easing: EASE, ...(part && { pseudoElement: part }) });
}

// ── 사라지기 ──────────────────────────────────────────────────

let sheet: CSSStyleSheet | null = null;

/** 그림자만 두는 자리. 닫힌 섀도 루트라서 화면의 다른 코드는 여기 있는 것을 보지 못한다. */
export function shade(className: string): { host: HTMLElement; root: ShadowRoot } {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    const rules = [...document.styleSheets].flatMap((from) => [...from.cssRules]).filter((rule) => !(rule instanceof CSSFontFaceRule));
    // 그림자 안의 것은 멈춰 있고, 그림자가 통째로만 움직인다.
    sheet.replaceSync(`${rules.map((rule) => rule.cssText).join('\n')}\n* { animation: none !important; transition: none !important; }`);
  }
  const host = Object.assign(document.createElement('div'), { className, inert: true });
  host.setAttribute('aria-hidden', 'true');
  const root = host.attachShadow({ mode: 'closed' });
  root.adoptedStyleSheets = [sheet];
  return { host, root };
}

let stage: ShadowRoot | null = null;

/** 사라지는 모습이 잠깐 머무는 곳 */
function theStage(): ShadowRoot {
  if (stage) return stage;
  const { host, root } = shade('stage');
  document.body.append(host);
  stage = root;
  return stage;
}

/** 닫을 때 처음 만들면 그 순간이 늦어지므로 한가할 때 미리 만들어 둔다. */
export const setStage = () => void (still() || theStage());

/**
 * 지금 보이는 그대로의 그림자. 적던 글자와 스크롤한 자리도 옮긴다. 커지는 중이었으면 `scale`만큼 줄여야 같은 크기다.
 * 둘레의 너비에 따라 숨기는 것은 옮겨 간 자리에서 다시 나오므로, 그런 것이 들 수 있으면(`mixed`) 하나씩 살펴 뺀다.
 */
function copyOf(element: HTMLElement, mixed: boolean): { copy: HTMLElement; scale: number; settle: () => void } {
  const copy = element.cloneNode(true) as HTMLElement;
  const seen = element.getBoundingClientRect();
  const scale = Math.abs(seen.width - element.offsetWidth) < 1 ? 1 : seen.width / element.offsetWidth;
  const [width, height] = [seen.width / scale, seen.height / scale];
  Object.assign(copy.style, {
    position: 'fixed', inset: 'auto', width: `${width}px`, height: `${height}px`,
    left: `${seen.left + (seen.width - width) / 2}px`, top: `${seen.top + (seen.height - height) / 2}px`,
    minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none', margin: '0', transform: 'none',
  });
  if (!mixed) return { copy, scale, settle: () => void (copy.scrollTop = element.scrollTop) };
  const from = [element, ...element.querySelectorAll<HTMLElement>('*')];
  const to = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
  const hidden: HTMLElement[] = [];
  from.forEach((one, i) => {
    if (getComputedStyle(one).display === 'none') hidden.push(to[i]!);
    // 비밀번호는 그림자에도 옮기지 않는다. 점의 개수만 같으면 된다.
    if (one instanceof HTMLInputElement) (to[i] as HTMLInputElement).value = one.type === 'password' ? '0'.repeat(one.value.length) : one.value;
  });
  const settle = () => from.forEach((one, i) => one.scrollTop && (to[i]!.scrollTop = one.scrollTop));
  hidden.forEach((one) => one.remove());
  return { copy, scale, settle };
}

/** 사라지는 모양. 내려앉기, 제자리에서 흐려지기, 나온 쪽으로 돌아가기, 오른쪽부터 좁아지기. `lift`는 안에 적던 글자와 목록이 있는 `roll`이다. */
type Way = 'sink' | 'fade' | 'roll' | 'lift' | 'squeeze';

/** `from`은 메뉴가 나온 쪽(`--from`) */
const away = (way: Way, from: string): Keyframe => {
  switch (way) {
    case 'sink': return { transform: 'translateY(12px) scale(0.97)' };
    case 'fade': return {};
    case 'roll':
    case 'lift': return { translate: from || '0 -8px' };
    case 'squeeze': return { clipPath: 'inset(0 100% 0 0)' };
  }
};

/** 돌려주는 것을 부르면 사라지는 모습을 바로 치운다. */
function leave(element: HTMLElement, way: Way): () => void {
  const nothing = () => {};
  if (still() || !element.isConnected || document.visibilityState !== 'visible') return nothing;
  const style = getComputedStyle(element);
  const { opacity, visibility } = style;
  if (visibility === 'hidden' || opacity === '0') return nothing;
  const from = style.getPropertyValue('--from');
  const rolls = way === 'roll' || way === 'lift';
  const { copy, scale, settle } = copyOf(element, way !== 'roll');
  theStage().append(copy);
  settle();
  // 깎는 모양을 바꾸면 장면마다 다시 칠해야 한다. 좁아지는 것만 깎고, 나머지는 자리와 투명도만 바꾼다.
  const now: Keyframe = {
    opacity, ...(scale !== 1 && { transform: `scale(${scale})` }), ...(way === 'sink' && { transform: `translateY(0) scale(${scale})` }),
    ...(rolls && { translate: '0 0' }), ...(way === 'squeeze' && { clipPath: 'inset(0)' }),
  };
  const gone = copy.animate([now, { ...now, opacity: 0, ...away(way, from) }], {
    // 좁아지는 자리에는 옆의 것이 밀려 들어오므로 빠르기를 맞춘다.
    ...(way === 'squeeze' ? { duration: MOVE, easing: EASE } : { duration: rolls ? CLOSE : LEAVE, easing: 'ease-out' }), fill: 'forwards',
  });
  gone.onfinish = gone.oncancel = () => copy.remove();
  return () => copy.remove();
}

/** `ref`에 넣어 두면, 화면에서 빠질 때 그 모양으로 사라진다. */
const leaving = (way: Way) => (element: HTMLElement | null) => (element ? () => void leave(element, way) : undefined);
export const sinkAway = leaving('sink');
export const fadeAway = leaving('fade');
export const rollAway = leaving('roll');
export const squeezeAway = leaving('squeeze');

/** 위의 것과 같다. `ref`를 여러 곳에서 함께 쓰는 부품에는 이것을 쓴다. 이 부품이 빠질 때 사라진다. `shows`가 거짓이면 바로 없어진다. */
export function useLeave<T extends HTMLElement>(way: Way = 'sink', shows = () => true): RefObject<T | null> {
  const element = useRef<T>(null);
  useLayoutEffect(() => () => {
    if (element.current && shows()) leave(element.current, way);
  }, [way]);
  return element;
}

/**
 * 보던 목록이 흐려지며 물러난다. 새 목록을 읽는 사이에 빈 화면이 번쩍이지 않는다.
 * 어차피 지울 것이라 베끼지 않고 그대로 옮겨 쓴다. React는 맨 바깥 것만 떼어 내므로 안의 것이 없어도 된다.
 */
export function passAway(view: HTMLElement, content: HTMLElement) {
  if (still() || !view.isConnected || !content.hasChildNodes() || document.visibilityState !== 'visible') return;
  // 스크롤하는 동안 위에 붙어 있던 줄은 지금 자리에 박아 둔다. 옮겨 갈 곳에는 스크롤이 없다.
  const pinned = [...content.querySelectorAll<HTMLElement>('[data-pin]')].map((line) => [line, line.offsetTop] as const);
  for (const [line, top] of pinned) Object.assign(line.style, { position: 'relative', top: `${top}px` });
  const [seen, box] = [view.getBoundingClientRect(), content.getBoundingClientRect()];
  // 옆으로 넘겨 가려진 데까지 사이드바나 패널 위로 나오지 않게 한다.
  const room = view.closest('.steps')?.getBoundingClientRect() ?? seen;
  const frame = { left: Math.max(seen.left, room.left), top: seen.top };
  const width = Math.min(seen.left + view.clientWidth, room.right) - frame.left;
  if (width <= 0) return;
  const inside = content.cloneNode(false) as HTMLElement;
  inside.append(...content.childNodes);
  Object.assign(inside.style, {
    position: 'absolute', left: `${box.left - frame.left}px`, top: `${box.top - frame.top}px`, width: `${box.width}px`, margin: '0',
  });
  const list = view.parentElement!;
  const passing = Object.assign(document.createElement('div'), { className: 'list passing' });
  if (list.dataset.mode) passing.dataset.mode = list.dataset.mode;
  // 줄의 높이와 열의 너비
  for (const name of list.style) if (name.startsWith('--')) passing.style.setProperty(name, list.style.getPropertyValue(name));
  // 위쪽 막대와 열 제목에 가려 있던 줄은 물러나는 동안에도 보이지 않는다.
  const bar = seen.top + Number.parseFloat(getComputedStyle(view).paddingTop);
  const roof = Math.max(bar, view.querySelector('.columns')?.getBoundingClientRect().bottom ?? 0) - seen.top;
  Object.assign(passing.style, {
    left: `${frame.left}px`, top: `${frame.top}px`, width: `${width}px`, height: `${view.clientHeight}px`, clipPath: `inset(${roof}px 0 0)`,
  });
  passing.append(inside);
  theStage().append(passing);
  passing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: PASS, easing: 'ease-out', fill: 'forwards' }).onfinish = () => passing.remove();
}

/** `view` 안에 스크롤되어 있던 `content`가 빠질 때 물러나게 한다. 탭을 바꾼 것처럼 `stays`가 거짓이면 바로 없어진다. */
export function usePassing(view: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, stays: () => boolean) {
  useLayoutEffect(() => () => {
    if (view.current && content.current && stays()) passAway(view.current, content.current);
  }, []);
}

/** 화면에서 빠진 것. `bed`는 들어 있던 곳으로, 거기에 있을 때의 모양을 그대로 쓴다. */
export interface Gone {
  element: Element;
  bed: Element;
  box: DOMRect;
  /** 흐려지면서 움직일 거리 */
  x: number;
  y: number;
  time: number;
}

/** 이미 빠진 것들이 `pane` 안의 있던 자리에서 흐려진다. `clip`은 이것들이 보이는 곳이다. */
export function fadeOut(pane: Element, all: Gone[], clip: string) {
  if (still() || !all.length) return;
  const { host, root } = shade('leftovers');
  const { left, top } = pane.getBoundingClientRect();
  const fades = all.map(({ element, bed, box, x, y, time }) => {
    const place = bed.cloneNode(false) as HTMLElement;
    Object.assign(place.style, {
      position: 'absolute', inset: 'auto', left: `${box.left - left}px`, top: `${box.top - top}px`, width: `${box.width}px`, height: `${box.height}px`,
      display: 'grid', gridTemplate: 'minmax(0, 1fr) / minmax(0, 1fr)', minHeight: '0', margin: '0', padding: '0', background: 'none',
    });
    place.append(element);
    root.append(place);
    if (x || y) play(place, [{ transform: 'none' }, { transform: `translate(${x}px, ${y}px)` }], PANEL);
    return place.animate([{ opacity: 1 }, { opacity: 0 }], { duration: time, easing: time > PASS ? EASE : 'ease-out', fill: 'forwards' }).finished;
  });
  host.style.clipPath = clip;
  pane.append(host);
  void Promise.allSettled(fades).then(() => host.remove());
}

/** 방금 자리를 비운 것들. 이름이 같은 것이 바로 이어서 오면 거둔다. */
const passing = new Map<string, () => void>();

/** `useLeave`와 같지만, 같은 이름의 것이 곧바로 그 자리에 오면 움직이지 않고 바로 바뀐다. */
export function useRelay<T extends HTMLElement>(name: string): RefObject<T | null> {
  const element = useRef<T>(null);
  useLayoutEffect(() => {
    const now = element.current!;
    const before = passing.get(name);
    if (before) {
      before();
      now.style.animation = 'none';
    }
    return () => {
      const clear = leave(now, 'sink');
      passing.set(name, clear);
      queueMicrotask(() => passing.get(name) === clear && passing.delete(name));
    };
  }, [name]);
  return element;
}

// ── 펼치고 접기 ───────────────────────────────────────────────

/** 높이를 `now`에서 끝까지 바꾼다. 화면 밖까지 이어지는 긴 것은 보이는 데까지만 움직여야 빠르기가 고르다. */
export function roll(element: HTMLElement, open: boolean, now: number): Animation | null {
  const { top, height } = element.getBoundingClientRect();
  const room = Math.max(window.innerHeight - top, 0);
  const from = Math.min(now, room);
  const to = open ? Math.min(height, Math.max(room, from)) : 0;
  const [seen, faded] = [{ opacity: 1 }, { opacity: 0 }];
  return play(element, [
    { height: `${from}px`, ...(open ? { opacity: height ? from / height : 0 } : seen) },
    { height: `${to}px`, ...(open ? seen : faded) },
  ], 200 + Math.min(Math.abs(to - from) * 0.4, PANEL - 200));
}

// ── 자리 옮기기 ───────────────────────────────────────────────

/**
 * 차례가 바뀌거나 사이에 무엇이 들어오면, 남은 것들이 새 자리까지 미끄러져 간다.
 * `order`가 달라질 때만 잰다. 새로 들어온 것은 그 자리에서 나타난다.
 * 스크롤처럼 다 바뀐 너비로 맞춰야 하는 것은 `settle`에서 한다. 움직이기 시작하면 너비가 아직 옛것이다.
 */
export function useSlide(container: RefObject<HTMLElement | null>, items: string, order: string, settle?: () => void) {
  const last = useRef(order);
  const running = useRef<(Animation | null)[]>([]);
  const before = useRef<{ at: Map<Element, DOMRect>; width: number } | null>(null);
  const all = () => [...(container.current?.querySelectorAll<HTMLElement>(items) ?? [])];
  const widthOf = () => container.current?.getBoundingClientRect().width ?? 0;
  if (last.current !== order) {
    last.current = order;
    before.current = { at: new Map(all().map((element) => [element, element.getBoundingClientRect()])), width: widthOf() };
  }
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (!old) return;
    // 앞의 움직임이 아직 끝나지 않았으면 거두어야 다 놓인 자리를 잴 수 있다.
    for (const animation of running.current) animation?.cancel();
    running.current = [];
    const slide = (element: Element | null, frames: Keyframe[]) => void running.current.push(play(element, frames));
    settle?.();
    // 재는 것을 모두 마친 다음에 움직여야 화면을 여러 번 다시 계산하지 않는다.
    const width = widthOf();
    const moves = all().map((element) => ({ element, from: old.at.get(element), to: element.getBoundingClientRect() }));
    for (const { element, from, to } of moves) {
      const [x, y] = from ? [from.left - to.left, from.top - to.top] : [0, 0];
      if (!from) slide(element, [{ opacity: 0 }, { opacity: 1 }]);
      else if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) slide(element, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }]);
    }
    if (!old.width || Math.abs(width - old.width) < 1) return;
    // 줄이 길어지거나 짧아지면 끝도 함께 움직여, 옆에 붙은 것이 따라온다. 그동안 안의 것은 다 바뀐 다음의 너비로 둔다.
    slide(container.current, [{ width: `${old.width}px` }, { width: `${width}px` }]);
    for (const { element, to } of moves) {
      const kept = { width: `${to.width}px`, flexShrink: 0 };
      slide(element, [kept, kept]);
    }
  }, [order]);
}

/** 고른 것의 바탕이 놓일 자리. 처음에는 바로 제자리에 나오고, 그다음부터 미끄러진다. */
export function useMark(container: RefObject<HTMLElement | null>, chosen: string, watch: unknown[]) {
  const [mark, setMark] = useState<{ left: number; width: number; moves: boolean } | null>(null);
  useLayoutEffect(() => {
    const element = container.current!;
    const place = () => {
      const item = element.querySelector<HTMLElement>(chosen);
      if (!item) return setMark(null);
      const { offsetLeft: left, offsetWidth: width } = item;
      setMark((old) => (old?.left === left && old.width === width ? old : { left, width, moves: old !== null }));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, watch);
  return mark && { 'data-move': mark.moves || undefined, style: { transform: `translateX(${mark.left}px)`, width: mark.width } };
}

/** 같은 자리의 내용이 통째로 바뀌면 흐릿하게 시작해 또렷해진다. 처음 그릴 때는 움직이지 않는다. */
export function useSoftChange(element: RefObject<Element | null>, key: string) {
  const last = useRef(key);
  useLayoutEffect(() => {
    if (last.current === key) return;
    last.current = key;
    play(element.current, [{ opacity: 0.25 }, { opacity: 1 }]);
  }, [key]);
}
