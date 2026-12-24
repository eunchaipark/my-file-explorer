/**
 * 오른쪽 패널이 목록 옆에 나와 있을지. 고른 것을 보여 줄 때만 나오고, 고른 것을 풀면 접혀 목록이 그 자리까지 넓어진다.
 *
 * 나오고 들어갈 때마다 목록의 너비가 바뀐다. 그래서 두 번 눌러 열거나, 끌어 옮기거나, 여러 개를 고르는 동안에는
 * 누르려던 것이 다른 자리로 가지 않게 그대로 둔다.
 */

import { create } from 'zustand';
import { core, useCore } from './core';
import { grow, textScale, useScale } from './scale';
import { activePane, activeTab, lineOf, placeOf, previewed, useTabs } from './tabs';
import { useUi } from './ui';

interface Panel {
  /** 고른 것을 보여 주러 나와 있는지 */
  out: boolean;
  /** 고른 것이 없을 때 버튼을 눌러 열었는지. 저장 공간을 보여 주다가, 무엇을 고르면 그것을 보여 주고 함께 접힌다. */
  held: boolean;
}

export const usePanel = create<Panel>(() => ({ out: false, held: false }));

/** 고른 다음 두 번 누르기를 기다리는 시간 */
const RESTS = 350;
/** 고른 것을 푼 다음 다른 것을 고르기를 기다리는 시간 */
const LINGERS = 150;

/** 패널에 보일 것. 여러 개를 골랐으면 마지막에 누른 것 */
export function chosenOne(tabs = useTabs.getState()): string | null {
  if (!tabs.tabs.length) return null;
  const pane = activePane(tabs);
  if (!pane.selected.size || ['trash', 'network'].includes(placeOf(pane).kind)) return null;
  return pane.cursor !== null && pane.selected.has(pane.cursor) ? pane.cursor : [...pane.selected].at(-1)!;
}

export const useBeside = () => {
  const { out, held } = usePanel();
  const wanted = useCore((state) => state.settings.rightPanel);
  return held || (wanted && out);
};
export const isBeside = () => usePanel.getState().held || (core().settings.rightPanel && usePanel.getState().out);

/** 창이 좁으면 패널을 목록 옆이 아니라 위에 띄운다. styles/shell.css와 같다. */
export const isNarrow = () => window.innerWidth < 1080 * textScale();

/** 패널의 자리가 다 움직인 다음에 차지하는 너비. 나란히 보거나 크게 미리 보는 동안에는 접는다. styles/shell.css와 같다. */
export function useSlotWidth(): number {
  const beside = useBeside();
  const scale = useScale((state) => state.value);
  const alone = useTabs((state) => state.tabs.length > 0 && activeTab(state).panes.length < 2 && previewed(state) === null);
  return beside && alone && !isNarrow() ? grow(120, 200, scale) : 8;
}

export function watchPanel() {
  let place = '';
  let timer = 0;
  let pressed = false;
  /** 하나를 고르면 나오고, 다 풀면 접힌다. 여러 개를 고르는 중이면 있던 대로 둔다. */
  const wanted = () => (chosenOne() === null ? false : activePane().selected.size === 1 || usePanel.getState().out);

  const move = (out: boolean) => usePanel.setState((now) => ({ out, held: now.held && (out || !now.out) }));

  const settle = () => {
    clearTimeout(timer);
    const out = wanted();
    // 메뉴를 고르는 동안 그 뒤에서 목록이 움직이면 어수선하고, 메뉴까지 끊긴다.
    if (out === usePanel.getState().out || pressed || useUi.getState().renaming || useUi.getState().menu) return;
    // 이미 열려 있으면 목록이 움직이지 않으므로 기다릴 것이 없다.
    if (out && usePanel.getState().held) move(true);
    else timer = window.setTimeout(() => move(out), out ? RESTS : LINGERS);
  };
  const look = () => {
    if (!useTabs.getState().tabs.length) return;
    const pane = activePane();
    // 단 사이를 옮겨 다니는 것은 같은 목록에서 다른 것을 고르는 것과 같다.
    const now = `${pane.id} ${lineOf(pane).length ? '단' : pane.turn}`;
    if (now === place) return settle();
    // 다른 곳으로 갔으면 목록도 새로 나오므로 기다리지 않고 함께 움직인다.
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
  window.addEventListener('pointerdown', press(true), true);
  for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, press(false), true);
}
