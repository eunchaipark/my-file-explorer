import 'pretendard/dist/web/variable/pretendardvariable.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/sidebar.css';
import './styles/pane.css';
import './styles/list.css';
import './styles/home.css';
import './styles/overlay.css';
import './styles/jump.css';
import './styles/tidy.css';
import './styles/clean.css';
import './styles/preview.css';

import { createRoot } from 'react-dom/client';
import { checkShelf } from './actions';
import { App } from './App';
import { Ghost } from './components/Ghost';
import { forgetDrag, listenOutsideDrops, wasDrag } from './drag';
import { catchUp, listenToCore } from './events';
import { listenToKeys } from './keys';
import { appWindow, host } from './lib/host';
import { setStage } from './lib/motion';
import { askAhead } from './menus';
import { applyBoot, core, useCore } from './state/core';
import { watchPanel } from './state/panel';
import { applyTextScale } from './state/scale';
import { restoreTabs } from './state/tabs';
import { notify } from './state/ui';
import { watchWidths } from './state/widths';

const root = createRoot(document.getElementById('root')!);

async function start() {
  if (appWindow.label === 'ghost') return root.render(<Ghost />);
  window.addEventListener('pointerdown', forgetDrag, true);
  // 글자나 그림을 끄는 웹뷰의 기능이 끼어들면 우리 끌기가 끊긴다.
  window.addEventListener('dragstart', (event) => event.preventDefault(), true);
  // 골라 둔 글을 누르면 웹뷰는 그 글을 끌어 옮기려고 기다린다. 옮길 곳이 없으니 놓아 주어, 끄는 대로 새로 고르게 한다.
  window.addEventListener('pointerdown', ({ button, shiftKey, target }) => {
    const selection = getSelection();
    if (button || shiftKey || selection?.type !== 'Range' || !(target instanceof HTMLElement) || target.isContentEditable) return;
    if (selection.containsNode(target, true)) selection.removeAllRanges();
  }, true);
  window.addEventListener('contextmenu', (event) => {
    // 웹뷰의 기본 메뉴는 쓰지 않는다. 입력칸에서는 붙여넣기 메뉴가 필요해 남겨 둔다.
    if (!(event.target instanceof HTMLElement && event.target.closest('input:not(.typed)'))) event.preventDefault();
    // 오른쪽 버튼으로 끌다가 놓은 것은 메뉴를 연 것이 아니다.
    if (wasDrag()) event.stopPropagation();
  }, true);
  await listenToCore();
  const boot = await host.boot();
  applyBoot(boot);
  const followMotion = () => document.documentElement.toggleAttribute('data-still', !core().settings.motion);
  followMotion();
  useCore.subscribe(followMotion);
  await applyTextScale(boot.textScale);
  watchWidths();
  restoreTabs(boot.tabs);
  catchUp();
  listenToKeys();
  watchPanel();
  root.render(<App onReady={() => void host.ready()} />);
  void listenOutsideDrops();
  requestIdleCallback(() => {
    setStage();
    askAhead();
    checkShelf();
  }, { timeout: 2000 });
  if (boot.updated) notify(`${boot.update.version} 버전으로 업데이트했습니다`);
}

void start();
