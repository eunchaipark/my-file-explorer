/**
 * 움직임. CSS만으로는 되지 않는 것을 모아 둔다.
 *
 * 화면은 늘 끝난 상태로 바로 바뀌고, 눈에 보이는 모습만 그 자리까지 따라온다.
 * 그래서 움직이는 중에 다른 곳을 눌러도 기다리지 않고, 키보드와 포커스도 움직임을 모른다.
 */

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** styles/tokens.css의 값과 같다. */
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
export const MOVE = 200;
export const PANEL = 280;
const LEAVE = 120;

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Windows에서 애니메이션을 꺼 두었으면 움직이지 않는다. */
export function play(element: Element | null | undefined, frames: Keyframe[], duration = MOVE): Animation | null {
  return !element || still() ? null : element.animate(frames, { duration, easing: EASE });
}

// ── 사라지기 ──────────────────────────────────────────────────

let stage: ShadowRoot | null = null;

/** 사라지는 모습만 두는 곳. 닫힌 섀도 루트라서 화면의 다른 코드는 여기 있는 것을 보지 못한다. */
function theStage(): ShadowRoot {
  if (stage) return stage;
  const host = Object.assign(document.createElement('div'), { className: 'stage', inert: true });
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  stage = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  const rules = [...document.styleSheets].flatMap((from) => [...from.cssRules]).filter((rule) => !(rule instanceof CSSFontFaceRule));
  // 그림자 안의 것은 멈춰 있고, 그림자가 통째로만 움직인다.
  sheet.replaceSync(`${rules.map((rule) => rule.cssText).join('\n')}\n* { animation: none !important; transition: none !important; }`);
  stage.adoptedStyleSheets = [sheet];
  return stage;
}

/** 지금 보이는 그대로의 그림자. 적던 글자와 스크롤한 자리도 옮긴다. */
function copyOf(element: HTMLElement): { copy: HTMLElement; settle: () => void } {
  const copy = element.cloneNode(true) as HTMLElement;
  const { left, top, width, height } = element.getBoundingClientRect();
  Object.assign(copy.style, {
    position: 'fixed', inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
    minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none', margin: '0', transform: 'none',
  });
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
  return { copy, settle };
}

/** 돌려주는 것을 부르면 사라지는 모습을 바로 치운다. */
function leave(element: HTMLElement, sinks: boolean): () => void {
  const nothing = () => {};
  if (still() || !element.isConnected || document.visibilityState !== 'visible') return nothing;
  const { opacity, visibility } = getComputedStyle(element);
  if (visibility === 'hidden' || opacity === '0') return nothing;
  const { copy, settle } = copyOf(element);
  theStage().append(copy);
  settle();
  const away = sinks ? { opacity: 0, transform: 'translateY(4px) scale(0.98)' } : { opacity: 0 };
  const gone = copy.animate([{ opacity, transform: 'none' }, away], { duration: LEAVE, easing: 'ease-out', fill: 'forwards' });
  gone.onfinish = gone.oncancel = () => copy.remove();
  return () => copy.remove();
}

/** `ref`에 넣어 두면, 화면에서 빠질 때 살짝 내려앉으며 사라진다. */
export const sinkAway = (element: HTMLElement | null) => (element ? () => void leave(element, true) : undefined);
/** 자리는 그대로 두고 흐려지기만 한다. */
export const fadeAway = (element: HTMLElement | null) => (element ? () => void leave(element, false) : undefined);

/** 위의 둘과 같다. `ref`를 여러 곳에서 함께 쓰는 부품에는 이것을 쓴다. 이 부품이 빠질 때 사라진다. */
export function useLeave<T extends HTMLElement>(sinks = true): RefObject<T | null> {
  const element = useRef<T>(null);
  useLayoutEffect(() => () => {
    if (element.current) leave(element.current, sinks);
  }, [sinks]);
  return element;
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
      const clear = leave(now, true);
      passing.set(name, clear);
      queueMicrotask(() => passing.get(name) === clear && passing.delete(name));
    };
  }, [name]);
  return element;
}

// ── 자리 옮기기 ───────────────────────────────────────────────

/**
 * 차례가 바뀌거나 사이에 무엇이 들어오면, 남은 것들이 새 자리까지 미끄러져 간다.
 * `order`가 달라질 때만 잰다. 새로 들어온 것은 그 자리에서 나타난다.
 */
export function useSlide(container: RefObject<HTMLElement | null>, items: string, order: string) {
  const last = useRef(order);
  const before = useRef<Map<Element, DOMRect> | null>(null);
  const all = () => [...(container.current?.querySelectorAll(items) ?? [])];
  if (last.current !== order) {
    last.current = order;
    before.current = new Map(all().map((element) => [element, element.getBoundingClientRect()]));
  }
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (!old) return;
    // 재는 것을 모두 마친 다음에 움직여야 화면을 여러 번 다시 계산하지 않는다.
    const moves = all().map((element) => ({ element, from: old.get(element), to: element.getBoundingClientRect() }));
    for (const { element, from, to } of moves) {
      const [x, y] = from ? [from.left - to.left, from.top - to.top] : [0, 0];
      if (!from) play(element, [{ opacity: 0 }, { opacity: 1 }]);
      else if (Math.abs(x) > 0.5 || Math.abs(y) > 0.5) play(element, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }]);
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
