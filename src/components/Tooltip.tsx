import { useEffect, useLayoutEffect, useState } from 'react';
import { useLeave } from '../lib/motion';

const DELAY = 500;

/** 버튼은 늘, 글자는 줄어들어 다 보이지 않을 때만 툴팁이 필요하다. */
function worth(element: Element) {
  const cut = [element, ...element.querySelectorAll('.cut, .name-head, .label')];
  return element.matches('button, [data-tip-always]') && !element.matches(':has(.cut, .name)')
    ? true
    : cut.some((part) => part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 2) || element.hasAttribute('data-tip-short');
}

interface Tip {
  text: string;
  box: DOMRect;
  x: number;
}

/** `data-tip`이 붙은 것에 마우스를 올리면 나온다. */
export function Tooltip() {
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    let timer = 0;
    let target: Element | null = null;
    let x = 0;
    const hide = () => {
      clearTimeout(timer);
      setTip(null);
    };
    const at = (event: PointerEvent) => (event.target instanceof Element ? event.target.closest('[data-tip]') : null);
    // 창이 닫혀서 마우스 아래의 것이 바뀐 것으로는 띄우지 않는다. 마우스를 움직여야 가리킨 것이다.
    const over = (event: PointerEvent) => {
      if (at(event) === target) return;
      target = null;
      hide();
    };
    const move = (event: PointerEvent) => {
      x = event.clientX;
      const next = at(event);
      if (next === target) return;
      target = next;
      hide();
      if (!next || event.buttons) return;
      timer = window.setTimeout(() => {
        const text = next.getAttribute('data-tip');
        if (text && next.isConnected && worth(next)) setTip({ text, box: next.getBoundingClientRect(), x });
      }, DELAY);
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointermove', move);
    for (const type of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(type, hide, { capture: true, passive: true });
    window.addEventListener('blur', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointermove', move);
      for (const type of ['pointerdown', 'keydown', 'wheel']) document.removeEventListener(type, hide, { capture: true });
      window.removeEventListener('blur', hide);
    };
  }, []);

  return tip && <Shown {...tip} />;
}

function Shown({ text, box, x }: Tip) {
  const ref = useLeave<HTMLDivElement>('fade');
  useLayoutEffect(() => {
    const element = ref.current!;
    const { offsetWidth: width, offsetHeight: height } = element;
    const middle = box.width > 200 ? x : box.left + box.width / 2;
    const left = Math.min(Math.max(8, middle - width / 2), window.innerWidth - width - 8);
    const below = box.bottom + 6;
    const top = below + height > window.innerHeight - 4 ? box.top - height - 6 : below;
    element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }, [box, x]);
  return <div ref={ref} role="tooltip" className="tip">{text}</div>;
}
