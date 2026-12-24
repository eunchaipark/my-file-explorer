import { useLayoutEffect, useState, type RefObject } from 'react';
import { useSlotWidth } from '../state/panel';
import { activeTab, previewed, useTabs } from '../state/tabs';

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

/**
 * 목록의 안쪽 크기. 오른쪽 패널이 나오고 들어가는 동안에는 다 움직인 다음의 너비다.
 * 움직이는 장면마다 새 너비에 맞추면 아이콘이 여러 번 줄을 바꾸며 끊긴다. 처음에 한 번만 놓고, 나머지는 패널이 덮고 드러낸다.
 * `follows`가 거짓이면 패널과 상관없이 제 너비를 가진 목록이다.
 */
export function useRoom(ref: RefObject<HTMLElement | null>, follows: boolean) {
  const [size, setSize] = useState({ width: 0, height: 0, slot: 0 });
  const slot = useSlotWidth();
  const [many, covered] = [
    useTabs((state) => (state.tabs.length ? activeTab(state).panes.length : 1)),
    useTabs((state) => state.tabs.length > 0 && previewed(state) !== null),
  ];
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const place = document.querySelector('.panel-slot');
    const measure = () => {
      // 움직이는 동안 둘의 합이 한결같도록 소수점까지 잰다.
      const width = element.getBoundingClientRect().width - (element.offsetWidth - element.clientWidth);
      const beside = follows && element.offsetWidth ? (place?.getBoundingClientRect().width ?? 0) : 0;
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
  // 크게 미리 보는 동안 덮인 목록은 너비가 그대로다.
  const coming = follows && size.width > 0 && !covered ? (size.slot - slot) / many : 0;
  return { width: Math.round(size.width + coming), height: size.height };
}
