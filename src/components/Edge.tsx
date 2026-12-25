import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { SIDES, wantedFrom, type Side } from '../lib/widths';
import { useScale } from '../state/scale';
import { grabWidth, keepWidth, resetWidth, stretch, useWidths } from '../state/widths';

/** 화살표를 한 번 누를 때마다 바뀌는 너비 */
const STEP = 16;

/** 목록과 양옆 패널 사이의 선. 끌어서 너비를 바꾼다. */
export function Edge({ side }: { side: Side }) {
  const width = useWidths((state) => state[side]);
  const scale = useScale((state) => state.value);
  const line = useRef<HTMLDivElement>(null);
  const way = side === 'left' ? 1 : -1;

  const drag = (event: PointerEvent<HTMLElement>) => {
    if (event.button) return;
    const [grip, from, start] = [line.current!, event.clientX, grabWidth(side)];
    const move = (e: globalThis.PointerEvent) => stretch(side, start + (e.clientX - from) * way);
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeAttribute('data-held');
      keepWidth(side);
    };
    grip.setPointerCapture(event.pointerId);
    grip.setAttribute('data-held', '');
    grip.addEventListener('pointermove', move);
    grip.addEventListener('lostpointercapture', up, { once: true });
  };
  const press = (event: KeyboardEvent) => {
    const turn = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.ctrlKey || event.altKey || (!turn && event.key !== 'Enter')) return;
    // 같은 키를 목록도 쓴다.
    event.stopPropagation();
    event.preventDefault();
    if (turn) stretch(side, grabWidth(side) + turn * way * STEP);
    else resetWidth(side);
  };

  return (
    <div
      ref={line} className="edge" data-side={side} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={side === 'left' ? '왼쪽 패널의 너비' : '오른쪽 패널의 너비'}
      aria-valuenow={wantedFrom(side, width, scale)} aria-valuemin={SIDES[side].min} aria-valuemax={SIDES[side].max}
      data-tip="끌어서 너비 바꾸기, 두 번 눌러 처음 너비로"
      onPointerDown={drag} onDoubleClick={() => resetWidth(side)} onKeyDown={press} onKeyUp={() => keepWidth(side)}
      // 목록을 보다가 끌어도 키보드는 계속 목록에 있다.
      onMouseDown={(event) => event.preventDefault()}
    />
  );
}
