import { memo, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Paged } from '../../lib/paged';

/** 캔버스 하나가 가질 수 있는 픽셀 수. 이보다 크게 확대하면 조금 흐리게 그린다. */
const PIXELS = 2 ** 24;

interface Props {
  doc: Paged;
  page: number;
  /** 문서를 마저 놓아 쪽이 달라졌을 수 있으면 늘어난다. */
  edition: number;
  label: string;
  scale: number;
  /** 그려 둘 배율. 확대하는 동안에는 `scale`과 다르다. */
  sharp: number;
  width: number;
  height: number;
  /** 100%일 때의 픽셀 수 */
  dots: number;
  left: number;
  top: number;
  onDrawn: (page: number) => void;
  /** 고를 수 있는 글을 덮었다. 글이 없으면 빈 목록이고, 쪽을 치울 때는 null이다. */
  onCovered: (page: number, spans: HTMLElement[] | null) => void;
}

/** 종이 한 장. 그림 위에 투명한 글이 덮여 있다. */
export const Paper = memo(function Paper({ doc, page, edition, label, scale, sharp, width, height, dots, left, top, onDrawn, onCovered }: Props) {
  const picture = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  /** 그려 둔 것이 몇 번째 판인지 */
  const [drawn, setDrawn] = useState<number | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    const canvas = document.createElement('canvas');
    const fine = Math.min(window.devicePixelRatio, Math.sqrt(PIXELS / dots) / sharp);
    doc.draw(page, canvas, sharp * fine, stop.signal).then(() => {
      // 쪽을 치우면 자리가 먼저 없어지고, 그만두라는 말은 조금 뒤에 온다.
      const place = picture.current;
      if (stop.signal.aborted || !place) return;
      if (place.firstChild) place.dataset.again = '';
      place.replaceChildren(canvas);
      setDrawn(edition);
      onDrawn(page);
    }, () => {
      if (stop.signal.aborted) return;
      setBroken(true);
      onDrawn(page);
      onCovered(page, []);
    });
    return () => stop.abort();
  }, [sharp, edition]);

  // 글은 그림이 나온 다음에 덮는다.
  useEffect(() => {
    if (drawn === null) return;
    const stop = new AbortController();
    const old = layer.current!;
    const element = old.firstChild ? old.cloneNode() as HTMLElement : old;
    doc.cover(page, element, stop.signal).then((spans) => {
      if (stop.signal.aborted) return;
      element.append(Object.assign(document.createElement('div'), { className: 'endOfContent' }));
      if (element !== old) {
        // 달라진 것이 없으면, 골라 둔 글이 풀리지 않게 있던 것을 둔다.
        if (element.innerHTML === old.innerHTML) return;
        old.replaceChildren(...element.childNodes);
      }
      onCovered(page, spans);
    }, () => {
      if (!stop.signal.aborted) onCovered(page, []);
    });
    return () => stop.abort();
  }, [drawn]);
  useEffect(() => () => onCovered(page, null), []);

  return (
    <div className="paper" style={{ width, height, transform: `translate(${left}px, ${top}px)`, '--scale': scale } as CSSProperties} aria-label={label}>
      <div ref={picture} className="paper-picture" />
      {broken && drawn === null && <p className="paper-broken">이 쪽은 보여 줄 수 없습니다</p>}
      <div ref={layer} className="textLayer" />
    </div>
  );
});

/** 글자 사이의 빈 곳을 지나며 끌어도 고른 것이 튀지 않게 한다. `onPress`는 새로 고르기 시작할 때 부른다. */
export function useSelecting(box: RefObject<HTMLElement | null>, onPress: () => void) {
  useEffect(() => {
    const layers = () => box.current?.querySelectorAll('.textLayer') ?? [];
    let pressed = false;
    const press = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element) || !box.current?.contains(event.target)) return;
      pressed = true;
      onPress();
      event.target.closest('.textLayer')?.classList.add('selecting');
    };
    const release = () => {
      pressed = false;
      for (const layer of layers()) layer.classList.remove('selecting');
    };
    const change = () => {
      const selection = getSelection();
      if (!pressed || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      for (const layer of layers()) layer.classList.toggle('selecting', range.intersectsNode(layer));
    };
    document.addEventListener('pointerdown', press);
    document.addEventListener('selectionchange', change);
    for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, release);
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('selectionchange', change);
      for (const type of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(type, release);
    };
  }, []);
}
