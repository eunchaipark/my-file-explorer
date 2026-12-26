import { useEffect, useLayoutEffect, useRef } from 'react';
import { Dialogs } from './components/dialogs/Dialogs';
import { Dock } from './components/Dock';
import { DragLayer } from './components/DragLayer';
import { Edge } from './components/Edge';
import { Jump } from './components/Jump';
import { Menu } from './components/Menu';
import { PaneView } from './components/Pane';
import { Preview } from './components/preview/Preview';
import { RightPanel } from './components/RightPanel';
import { Shell } from './components/Shell';
import { Sidebar } from './components/Sidebar';
import { TitleBar, titleOf } from './components/TitleBar';
import { Tooltip } from './components/Tooltip';
import { useOutside } from './components/useOutside';
import { useDrag } from './drag';
import { fadeAway, PANEL, play } from './lib/motion';
import { useCore } from './state/core';
import { useBeside } from './state/panel';
import { activeTab, placeOf, previewed, tabPane, useTabs } from './state/tabs';
import { useUi } from './state/ui';

export function App({ onReady }: { onReady: () => void }) {
  const tab = useTabs((state) => (state.tabs.length ? activeTab(state) : undefined));
  const beside = useBeside();
  const panelOver = useUi((state) => state.panelOver);
  const draggingTab = useDrag((state) => state.payload?.kind === 'tab' && !state.outside);
  const split = (tab?.panes.length ?? 0) > 1;
  const previewing = useTabs((state) => previewed(state) !== null);
  // 나란히 보거나 크게 미리 보는 동안에는 고른 것이 있어도 오른쪽 패널을 접는다.
  const alone = !split && !previewing;

  const title = useTabs((state) => (state.tabs.length ? titleOf(useCore.getState(), placeOf(tabPane(activeTab(state), state))).name : ''));
  useEffect(() => void (document.title = title), [title]);

  const main = useRef<HTMLElement>(null);
  useWiden(main, tab?.id, tab?.panes);

  // 창이 좁아 목록 위에 뜬 패널은 다른 곳을 누르면 들어간다. 다른 파일을 누르면 그 파일을 보여 주고, 위에 뜬 메뉴와 입력 창은 다른 곳이 아니다.
  const slab = useRef<HTMLDivElement>(null);
  useOutside(slab, ({ target }) => {
    if (panelOver && (target as Element).closest('.shell')) useUi.setState({ panelOver: false });
  }, '.panel-open, [data-i]');

  // 숨은 창에서는 화면을 그리는 신호가 오지 않을 수 있어, 첫 화면이 만들어지면 곧바로 창을 보여 준다.
  useLayoutEffect(onReady, []);

  if (!tab) return null;
  return (
    <div className="app">
      <Shell open={beside && alone} over={panelOver && alone} keeps={beside && !split} panes={tab.panes.join()}>
        <TitleBar />
        <Sidebar />
        <Edge side="left" />
        <main ref={main} className="main" data-drop-main="">
          {tab.panes.map((id) => <PaneView key={id} id={id} split={split} covered={previewing} />)}
          <Preview />
          {draggingTab && !split && <SplitZone />}
          <Dock />
        </main>
        <div className="panel-slot" />
        <div ref={slab} className="slab">
          <Edge side="right" />
          <RightPanel />
        </div>
      </Shell>
      <DragLayer />
      <Jump />
      <Menu />
      <Dialogs />
      <Tooltip />
    </div>
  );
}

/** 나란히 보던 것을 하나로 합치면, 남은 쪽이 제자리에서 빈자리까지 넓어진다. */
function useWiden(main: React.RefObject<HTMLElement | null>, tab: string | undefined, panes: string[] = []) {
  const last = useRef({ tab, panes });
  const from = useRef<DOMRect | null>(null);
  const [kept] = panes;
  const paneOf = (id: string) => main.current?.querySelector(`[data-pane="${id}"]`);
  if (last.current.panes !== panes) {
    const before = last.current;
    last.current = { tab, panes };
    from.current = before.tab === tab && before.panes.length > panes.length ? (paneOf(kept!)?.getBoundingClientRect() ?? null) : null;
  }
  useLayoutEffect(() => {
    const old = from.current;
    from.current = null;
    const pane = old && paneOf(kept!);
    if (!pane) return;
    const now = pane.getBoundingClientRect();
    play(pane, [
      { transform: `translateX(${old.left - now.left}px)`, clipPath: `inset(0 ${now.width - old.width}px 0 0)` },
      { transform: 'none', clipPath: 'inset(0)' },
    ], PANEL);
  }, [panes]);
}

/** 탭을 끌어 오른쪽 끝에 놓으면 나란히 본다. */
function SplitZone() {
  const over = useDrag((state) => state.split);
  return <div ref={fadeAway} className="split-zone" data-over={over || undefined}>나란히 보기</div>;
}
