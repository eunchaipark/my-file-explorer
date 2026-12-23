import { useEffect, useLayoutEffect, useRef, useState } from 'react';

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
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer = 0;
    let target: Element | null = null;
    let x = 0;
    const hide = () => {
      clearTimeout(timer);
      setTip(null);
    };
    const over = (event: PointerEvent) => {
      x = event.clientX;
      const next = event.target instanceof Element ? event.target.closest('[data-tip]') : null;
      if (next === target) return;
      target = next;
      hide();
      if (!next || event.buttons) return;
      timer = window.setTimeout(() => {
        const text = next.getAttribute('data-tip');
        if (text && next.isConnected && worth(next)) setTip({ text, box: next.getBoundingClientRect(), x });
      }, DELAY);
    };
    const move = (event: PointerEvent) => void (x = event.clientX);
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

  useLayoutEffect(() => {
    const element = ref.current;
    if (!tip || !element) return;
    const { offsetWidth: width, offsetHeight: height } = element;
    const middle = tip.box.width > 200 ? tip.x : tip.box.left + tip.box.width / 2;
    const left = Math.min(Math.max(8, middle - width / 2), window.innerWidth - width - 8);
    const below = tip.box.bottom + 6;
    const top = below + height > window.innerHeight - 4 ? tip.box.top - height - 6 : below;
    element.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }, [tip]);

  return tip && <div ref={ref} role="tooltip" className="tip">{tip.text}</div>;
}
