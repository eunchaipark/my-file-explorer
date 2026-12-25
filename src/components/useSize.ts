import { useLayoutEffect, useState, type RefObject } from 'react';
import { slotWidth, useSlotWidth } from '../state/panel';
import { activeTab, useTabs } from '../state/tabs';

/** 안쪽 크기. 창이나 옆 칸이 바뀌면 다시 잰다. */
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

/** 안에 든 것이 놓이는 너비. 패널이 나오는 동안 덮일 자리는 안쪽 여백으로 비워 둔다. */
export const roomOf = (element: HTMLElement) => element.clientWidth - Number.parseFloat(getComputedStyle(element).paddingRight);

/**
 * 목록의 안쪽 크기. 오른쪽 패널이 나오거나 들어가면, 다시 재기 전에 바뀔 너비를 먼저 안다.
 * 재고 나서 맞추면 옛 너비로 한 번 놓았다가 다시 놓게 되고, 움직이기 시작할 자리도 틀린다. lib/passage.ts
 * `follows`가 거짓이면 패널과 상관없이 제 너비를 가진 목록이다.
 */
export function useRoom(ref: RefObject<HTMLElement | null>, follows: boolean) {
  const [size, setSize] = useState({ width: 0, height: 0, slot: 0 });
  const slot = useSlotWidth();
  const many = useTabs((state) => (state.tabs.length ? activeTab(state).panes.length : 1));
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
