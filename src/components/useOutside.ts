import { useEffect, useRef, type RefObject } from 'react';

/**
 * 떠 있는 것의 바깥을 누르면 그 순간에 `leave`를 부른다. 누름을 제 일에만 쓰고 더 알리지 않는 곳도, 눌러도 아무 일이 없는 막힌
 * 버튼도 있어서 누구보다 먼저 듣는다. `except`는 바깥에 있지만 여닫는 일을 스스로 하는 것의 선택자다.
 */
export function useOutside(box: RefObject<Element | null>, leave: (event: PointerEvent) => void, except?: string) {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    const press = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!box.current?.contains(target) && !(except && target.closest?.(except))) latest.current(event);
    };
    window.addEventListener('pointerdown', press, true);
    return () => window.removeEventListener('pointerdown', press, true);
  }, [except]);
}

/** 다른 프로그램을 눌렀거나 창의 크기를 바꾸기 시작하면 부른다. 메뉴는 그동안 엉뚱한 자리에 남아 있지 않는다. */
export function useWindowLeft(leave: () => void) {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    const gone = (event: Event) => event.target === window && latest.current();
    for (const type of ['blur', 'resize']) window.addEventListener(type, gone);
    return () => {
      for (const type of ['blur', 'resize']) window.removeEventListener(type, gone);
    };
  }, []);
}
