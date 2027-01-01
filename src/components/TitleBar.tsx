import { Copy, Minus, Pin, Plus, Square, SquarePlus, AppWindow, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDrag, watchDrag } from '../drag';
import { appWindow, host } from '../lib/host';
import { fadeAway, squeezeAway, useMark, useSlide } from '../lib/motion';
import { openTabMenu } from '../menus';
import { useCore } from '../state/core';
import { activateTab, closeTab, closeWindow, HOME, openTab, placeOf, tabPane, titleOf, useTabs, type Side, type Tab } from '../state/tabs';
import { useUi } from '../state/ui';
import { IconButton } from './parts';

function TabView({ tab, active }: { tab: Tab; active: boolean }) {
  const place = useTabs((state) => placeOf(tabPane(tab, state)));
  const state = useCore();
  const { name, icon: Icon } = titleOf(state, place);
  const dragging = useDrag(({ payload, stripAt }) => payload?.kind === 'tab' && payload.id === tab.id && stripAt === null);
  const Mark = tab.pinned ? Pin : Icon;
  return (
    <div
      ref={squeezeAway} className="tab" role="tab" aria-label={name} aria-selected={active} data-pinned={tab.pinned || undefined} data-dragging={dragging || undefined}
      data-drop-tab={tab.id} data-tip={name} data-tip-short={tab.pinned ? '' : undefined}
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as Element).closest('button')) return;
        activateTab(tab.id);
        watchDrag(event, () => ({ kind: 'tab', id: tab.id, name, icon: Icon }));
      }}
      onMouseDown={(event) => event.button === 1 && event.preventDefault()}
      onAuxClick={(event) => event.button === 1 && closeTab(tab.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        // macOS에서 Ctrl을 누르고 끌기 시작할 때 뜨는 메뉴는 복제를 가리지 않게 함
        if (event.ctrlKey && event.button === 0) return;
        openTabMenu(tab, { x: event.clientX, y: event.clientY });
      }}
    >
      <div className="tab-body">
        <Mark size={16} strokeWidth={1.5} />
        {!tab.pinned && <span className="cut">{name}</span>}
        {!tab.pinned && <IconButton icon={X} label="탭 닫기" keys="Ctrl+W" small tabIndex={-1} onClick={() => closeTab(tab.id)} />}
      </div>
    </div>
  );
}

export function TitleBar() {
  const split = useTabs((state) => state.shown.length > 1);
  return (
    <header className="title" data-tauri-drag-region data-drop-strip="" data-split={split || undefined}>
      <TabStrip side={0} split={split} />
      {split && <TabStrip side={1} split />}
      <WindowButtons />
    </header>
  );
}

function TabStrip({ side, split }: { side: Side; split: boolean }) {
  const all = useTabs((state) => state.tabs);
  const tabs = useMemo(() => all.filter((tab) => tab.side === side), [all, side]);
  const selected = useTabs((state) => state.shown[side]);
  const active = tabs.find((tab) => tab.focus === selected)?.id;
  const payload = useDrag((state) => state.payload);
  const stripAt = useDrag((state) => state.stripSide === side ? state.stripAt : null);
  const strip = useRef<HTMLDivElement>(null);
  const reveal = () => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  useLayoutEffect(reveal, [active]);
  // 고른 탭의 흰 바탕은 탭 사이를 미끄러져 다니고, 탭도 새 자리까지 미끄러짐
  const mark = useMark(strip, '[aria-selected="true"]', [tabs, active, stripAt]);
  useSlide(strip, '.tab', 'x', tabs.map((tab) => tab.id).join('|'), { hugs: true, settle: reveal });

  const folders = payload?.kind === 'files' && payload.allFolders && (!split || stripAt !== null);
  const gap = (index: number) => stripAt === index && <i key={`gap${index}`} className="tab-gap" />;
  return (
    <div className="tab-strip" data-side={side} data-tauri-drag-region>
      <div
        ref={strip} className="tabs" role="tablist" aria-label={split ? (side ? '오른쪽 탭' : '왼쪽 탭') : '탭'}
        onWheel={(event) => void (event.currentTarget.scrollLeft += event.deltaY || event.deltaX)}
      >
        {mark && <i className="tab-mark" {...mark} />}
        {tabs.flatMap((tab, index) => [gap(index), <TabView key={tab.id} tab={tab} active={tab.id === active} />])}
        {gap(tabs.length)}
      </div>
      {folders ? (
        <div ref={fadeAway} className="tab-zones">
          <span data-over={stripAt === tabs.length ? '' : undefined}><SquarePlus size={16} strokeWidth={1.5} />새 탭</span>
          <span data-drop-window=""><AppWindow size={16} strokeWidth={1.5} />새 창</span>
        </div>
      ) : (
        <IconButton icon={Plus} label="새 탭" keys="Ctrl+T" className="tab-new" onClick={() => void openTab(HOME, { side, index: tabs.length })} />
      )}
      {side === 0 && <div className="title-space" data-tauri-drag-region />}
    </div>
  );
}

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  const over = useUi((ui) => ui.maxButton !== 'away');
  const maximize = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const check = () => void appWindow.isMaximized().then(setMaximized, () => {});
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  useEffect(() => {
    const button = maximize.current!;
    // 창의 크기가 바뀌어도 오른쪽 끝에서 떨어진 만큼은 같아, 버튼이 커질 때만 다시 알림
    const watcher = new ResizeObserver(() => {
      const { right, top, width, height } = button.getBoundingClientRect();
      void host.coverMaximize({ right: document.documentElement.getBoundingClientRect().right - right, top, width, height }).catch(() => {});
    });
    watcher.observe(button);
    return () => watcher.disconnect();
  }, []);
  return (
    // 창을 내리거나 키워도 적고 있던 칸은 그대로 두게 포커스를 옮기지 않음
    <div className="window-buttons" onMouseDown={(event) => event.preventDefault()}>
      <button type="button" tabIndex={-1} aria-label="최소화" onClick={() => void appWindow.minimize()}><Minus size={16} strokeWidth={1.25} /></button>
      <button
        ref={maximize} type="button" tabIndex={-1} aria-label={maximized ? '이전 크기로' : '최대화'} data-maximize="" data-hover={over || undefined}
        onClick={() => void appWindow.toggleMaximize()}
      >
        {maximized ? <Copy size={14} strokeWidth={1.25} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} strokeWidth={1.25} />}
      </button>
      <button type="button" tabIndex={-1} aria-label="닫기" data-close="" onClick={() => void closeWindow()}><X size={18} strokeWidth={1.25} /></button>
    </div>
  );
}
