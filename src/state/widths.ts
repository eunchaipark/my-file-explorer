/** 양옆 패널이 지금 차지하는 너비. 설정에 적힌 값을 창의 크기에 맞춰 화면에 쓴다. */

import { create } from 'zustand';
import { MOVE, still } from '../lib/motion';
import { SIDES, wantedFrom, widthsIn, type Side } from '../lib/widths';
import { changeSettings, core, useCore } from './core';
import { textScale, useScale } from './scale';
import { report } from './ui';

export const useWidths = create<Record<Side, number>>(() => ({ left: SIDES.left.usual, right: SIDES.right.usual }));

const KEYS = { left: 'sideWidth', right: 'panelWidth' } as const;
/** 선을 끄는 동안의 값. 놓으면 설정에 적는다. */
const held: Partial<Record<Side, number>> = {};

/** 창이 좁으면 오른쪽 패널을 목록 옆이 아니라 위에 띄운다. styles/shell.css와 같다. */
export const isNarrow = () => window.innerWidth < 1080 * textScale();

/** 너비를 화면에 쓴다. 끄는 동안에는 그 너비로 놓이는 것에만 적는다. 맨 위에 적으면 화면의 모든 것이 장면마다 제 모양을 다시 셈한다. */
function write(side: Side, width: number) {
  const name = side === 'left' ? '--w-side' : '--w-panel';
  const live = held[side] !== undefined;
  for (const element of document.querySelectorAll<HTMLElement>(side === 'left' ? '.sidebar' : '.panel-slot, .slab')) {
    if (live) element.style.setProperty(name, `${width}px`);
    else element.style.removeProperty(name);
  }
  if (!live) document.documentElement.style.setProperty(name, `${width}px`);
}

function fit() {
  const { sideWidth, panelWidth } = core().settings;
  const now = widthsIn(window.innerWidth, textScale(), { left: sideWidth, right: panelWidth, ...held }, isNarrow());
  const before = useWidths.getState();
  if (now.left === before.left && now.right === before.right) return;
  for (const side of ['left', 'right'] as const) if (now[side] !== before[side]) write(side, now[side]);
  useWidths.setState(now);
}

export function watchWidths() {
  fit();
  useCore.subscribe(fit);
  useScale.subscribe(fit);
  window.addEventListener('resize', fit);
}

/** 화면에서만 바꾼다. 창이 좁아 다 넓어지지 못하면 넓어진 데까지를 고른 것으로 본다. */
export function stretch(side: Side, width: number) {
  held[side] = wantedFrom(side, width, textScale());
  fit();
}

/** 끌거나 키를 누르는 것이 끝났다. */
export function keepWidth(side: Side) {
  if (held[side] === undefined) return;
  const width = useWidths.getState()[side];
  const wanted = wantedFrom(side, width, textScale());
  delete held[side];
  write(side, width);
  if (core().settings[KEYS[side]] !== wanted) void changeSettings({ [KEYS[side]]: wanted }).catch(report);
}

let frame = 0;

/** 잡은 순간의 너비. 처음 너비로 돌아가던 중이었으면 거기서 멈춘다. */
export function grabWidth(side: Side): number {
  cancelAnimationFrame(frame);
  return useWidths.getState()[side];
}

/** 처음 너비로 돌아간다. */
export function resetWidth(side: Side) {
  const from = grabWidth(side);
  const to = widthsIn(window.innerWidth, textScale(), { left: SIDES.left.usual, right: SIDES.right.usual }, isNarrow())[side];
  const start = performance.now();
  const step = (now: number) => {
    const left = still() ? 0 : 1 - Math.min(Math.max((now - start) / MOVE, 0), 1);
    stretch(side, to + (from - to) * left ** 3);
    if (left) frame = requestAnimationFrame(step);
    else keepWidth(side);
  };
  step(start);
}
