import { useEffect, useLayoutEffect } from 'react';
import { Dialogs } from './components/dialogs/Dialogs';
import { Dock } from './components/Dock';
import { DragLayer } from './components/DragLayer';
import { Menu } from './components/Menu';
import { PaneView } from './components/Pane';
import { RightPanel } from './components/RightPanel';
import { Sidebar } from './components/Sidebar';
import { TitleBar, titleOf } from './components/TitleBar';
import { Tooltip } from './components/Tooltip';
import { useDrag } from './drag';
import { useCore } from './state/core';
import { activeTab, placeOf, tabPane, useTabs } from './state/tabs';
import { useUi } from './state/ui';

export function App({ onReady }: { onReady: () => void }) {
  const tab = useTabs((state) => (state.tabs.length ? activeTab(state) : undefined));
  const showPanel = useCore((state) => state.settings.rightPanel);
  const panelOver = useUi((state) => state.panelOver);
  const draggingTab = useDrag((state) => state.payload?.kind === 'tab' && !state.outside);
  const split = (tab?.panes.length ?? 0) > 1;

  const title = useTabs((state) => (state.tabs.length ? titleOf(useCore.getState(), placeOf(tabPane(activeTab(state), state))).name : ''));
  useEffect(() => void (document.title = title), [title]);

  // 숨은 창에서는 화면을 그리는 신호가 오지 않을 수 있어, 첫 화면이 만들어지면 곧바로 창을 보여 준다.
  useLayoutEffect(onReady, []);

  if (!tab) return null;
  return (
    <div className="app">
      <div className="shell" data-panel={(showPanel && !split) || undefined} data-over-panel={(panelOver && !split) || undefined}>
        <TitleBar />
        <Sidebar />
        <main className="main" data-drop-main="">
          {tab.panes.map((id) => <PaneView key={id} id={id} split={split} />)}
          {draggingTab && !split && <SplitZone />}
          <Dock />
        </main>
        <div
          className="panel-slot"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <RightPanel />
        </div>
      </div>
      <DragLayer />
      <Menu />
      <Dialogs />
      <Tooltip />
    </div>
  );
}

/** 탭을 끌어 오른쪽 끝에 놓으면 나란히 본다. */
function SplitZone() {
  const over = useDrag((state) => state.split);
  return <div className="split-zone" data-over={over || undefined}>나란히 보기</div>;
}
