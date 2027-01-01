/**
 * 오른쪽 패널이 목록 옆에 나와 있을지. 고른 것을 보여 줄 때만 나오고, 풀면 접혀 목록이 넓어짐
 * 두 번 누르거나 끌거나 여러 개를 고르는 동안에는, 누르려던 것이 달아나지 않게 그대로 둠
 * 고른 것이 없어졌을 때도 이어서 다른 것을 고르려는 참일 수 있어 그대로 둠
 */

import { create } from 'zustand';
import { isMark } from '../lib/clean';
import { core, useCore } from './core';
import { activePane, LEFT, lineOf, listKind, tidyOf, useTabs } from './tabs';
import { useUi } from './ui';
import { isNarrow, useWidths } from './widths';

interface Panel {
  /** 고른 것을 보여 주러 나와 있는지 */
  out: boolean;
  /** 고른 것이 없을 때 버튼을 눌러 열었는지. 무엇을 고르면 그것을 보여 주고 함께 접힘 */
  held: boolean;
}

export const usePanel = create<Panel>(() => ({ out: false, held: false }));

/** 고른 다음 두 번 누르기를 기다리는 시간 */
const RESTS = 350;
/** 고른 것을 푼 다음 다른 것을 고르기를 기다리는 시간 */
const LINGERS = 150;
/** 고른 것이 없어진 다음 손을 멈추기를 기다리는 시간 */
const STILL = 1500;

/** 패널에 보일 것. 여러 개를 골랐으면 마지막에 누른 것 */
export function chosenOne(tabs = useTabs.getState()): string | null {
  if (!tabs.tabs.length) return null;
  const pane = activePane(tabs);
  // 폴더를 정리하는 동안에는 그림과 이름을 나란히 놓을 자리가 있어야 함
  if (!pane.selected.size || ['trash', 'network'].includes(listKind(pane)) || tidyOf(pane) !== undefined) return null;
  const path = pane.cursor !== null && pane.selected.has(pane.cursor) ? pane.cursor : [...pane.selected].at(-1)!;
  // 디스크 정리에서 고른 것 가운데 미리 볼 만한 것은 내 파일뿐
  return isMark(path) ? null : path;
}

export const useBeside = () => {
  const { out, held } = usePanel();
  const wanted = useCore((state) => state.settings.rightPanel);
  return held || (wanted && out);
};
export const isBeside = () => usePanel.getState().held || (core().settings.rightPanel && usePanel.getState().out);

/**
 * 다 움직인 다음 목록 옆에 비워 둔 너비(styles/shell.css). 나란히 보는 동안에는 접음
 * 크게 미리 보는 동안에는 덮인 목록이 그 자리에 있어 비워 둔 그대로(styles/preview.css)
 */
const slotOf = (beside: boolean, panes: number, width: number) => (beside && panes < 2 && !isNarrow() ? width : 8);
const panesIn = (tabs: ReturnType<typeof useTabs.getState>) => tabs.shown.length || 1;
export const slotWidth = () => slotOf(isBeside(), panesIn(useTabs.getState()), useWidths.getState().right);
export const useSlotWidth = () => slotOf(useBeside(), useTabs(panesIn), useWidths((state) => state.right));

export function watchPanel() {
  let place = '';
  let timer = 0;
  let pressed = false;
  /** 마지막으로 마우스나 키보드를 쓴 때 */
  let used = 0;
  /** 하나를 고르면 나오고, 다 풀면 접힘. 여러 개를 고르는 중이면 있던 대로 둠 */
  const wanted = () => (chosenOne() === null ? false : activePane().selected.size === 1 || usePanel.getState().out);

  const move = (out: boolean) => usePanel.setState((now) => ({ out, held: now.held && (out || !now.out) }));

  const foldWhenStill = () => {
    const rest = used + STILL - performance.now();
    if (rest > 0) timer = window.setTimeout(foldWhenStill, rest);
    else move(false);
  };

  const settle = () => {
    clearTimeout(timer);
    const out = wanted();
    // 메뉴를 고르는 동안 그 뒤에서 목록이 움직이면 어수선하고, 메뉴까지 끊김
    if (out === usePanel.getState().out || pressed || useUi.getState().renaming || useUi.getState().menu) return;
    // 이미 열려 있으면 목록이 움직이지 않으므로 기다릴 것이 없음
    if (out && usePanel.getState().held) move(true);
    else if (!out && activePane().selected === LEFT) {
      used = performance.now();
      foldWhenStill();
    } else timer = window.setTimeout(() => move(out), out ? RESTS : LINGERS);
  };
  const look = () => {
    if (!useTabs.getState().tabs.length) return;
    const pane = activePane();
    // 단 사이를 옮겨 다니는 것은 같은 목록에서 다른 것을 고르는 것과 같음
    const now = `${pane.id} ${lineOf(pane).length ? '단' : pane.turn}`;
    if (now === place) return settle();
    // 다른 곳으로 갔으면 목록도 새로 나오므로 기다리지 않고 함께 움직임
    place = now;
    clearTimeout(timer);
    move(wanted());
  };
  look();
  useTabs.subscribe(look);
  useUi.subscribe((now, before) => (now.renaming !== before.renaming || now.menu !== before.menu) && settle());
  const press = (on: boolean) => () => {
    pressed = on;
    settle();
  };
  for (const type of ['pointermove', 'wheel', 'keydown']) window.addEventListener(type, () => (used = performance.now()), { capture: true, passive: true });
  window.addEventListener('pointerdown', press(true), true);
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, press(false), true);
}
