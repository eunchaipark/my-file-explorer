import { useLayoutEffect, useState, type RefObject } from 'react';
import { slotWidth, useSlotWidth } from '../state/panel';
import { useTabs } from '../state/tabs';

/** 안쪽 크기. 창이나 옆 칸이 바뀌면 다시 잼 */
export function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const [width, height] = [element.clientWidth, element.clientHeight];
      setSize((before) => (before.width === width && before.height === height ? before : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** 안에 든 것이 놓이는 너비. 스크롤 막대까지. 패널이 덮을 자리는 안쪽 여백으로 비워 둠 */
export const roomOf = (element: HTMLElement) => element.offsetWidth - Number.parseFloat(getComputedStyle(element).paddingRight);

/**
 * 목록의 안쪽 크기. 오른쪽 패널이 들고 날 때는 바뀔 너비를 먼저 받음(lib/passage.ts)
 * 재고 나서 맞추면 옛 너비로 한 번 놓게 되고, 움직이기 시작할 자리도 틀림
 * `follows`가 거짓이면 패널과 상관없이 제 너비를 가진 목록
 */
export function useRoom(ref: RefObject<HTMLElement | null>, follows: boolean) {
  const [size, setSize] = useState({ width: 0, height: 0, slot: 0 });
  const slot = useSlotWidth();
  const many = useTabs((state) => state.shown.length || 1);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const width = roomOf(element);
      const beside = follows && element.offsetWidth ? slotWidth() : 0;
      const height = element.clientHeight;
      setSize((before) => {
        const same = before.height === height && Math.abs(before.width + before.slot / many - width - beside / many) < 0.5;
        return same && before.width > 0 ? before : { width, height, slot: beside };
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, follows, many]);
  const coming = follows && size.width > 0 ? (size.slot - slot) / many : 0;
  return { width: Math.round(size.width + coming), height: size.height };
}
