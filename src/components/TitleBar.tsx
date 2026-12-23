import { Columns2, Copy, House, Minus, Pin, Plus, Square, SquarePlus, AppWindow, Trash2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useDrag, watchDrag } from '../drag';
import { appWindow } from '../lib/host';
import { diskIcon, kindOf, locationIcon } from '../lib/kinds';
import { samePath } from '../lib/paths';
import { openTabMenu } from '../menus';
import { placeName, useCore, type CoreState } from '../state/core';
import { activateTab, closeTab, closeWindow, HOME, openTab, placeOf, tabPane, useTabs, type Place, type Tab } from '../state/tabs';
import { IconButton } from './parts';

/** 탭에 적을 이름과 아이콘 */
export function titleOf(state: CoreState, place: Place): { name: string; icon: LucideIcon } {
  if (place.kind === 'home') return { name: '홈', icon: House };
  if (place.kind === 'trash') return { name: '휴지통', icon: Trash2 };
  const disk = state.disks.find((other) => samePath(other.path, place.path));
  const location = state.locations.find((other) => samePath(other.path, place.path));
  const favorite = state.favorites.find((other) => samePath(other.path, place.path));
  const icon = disk ? diskIcon(disk) : location ? locationIcon(location) : kindOf({ name: '', path: place.path, isDir: true }).icon;
  return { name: favorite?.name ?? placeName(state, place.path), icon };
}

function TabView({ tab, active }: { tab: Tab; active: boolean }) {
  const place = useTabs((state) => placeOf(tabPane(tab, state)));
  const state = useCore();
  const { name, icon: Icon } = titleOf(state, place);
  const dragging = useDrag(({ payload }) => payload?.kind === 'tab' && payload.id === tab.id);
  const Mark = tab.pinned ? Pin : tab.panes.length > 1 ? Columns2 : Icon;
  return (
    <div
      className="tab" role="tab" aria-selected={active} data-pinned={tab.pinned || undefined} data-dragging={dragging || undefined}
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
  const tabs = useTabs((state) => state.tabs);
  const active = useTabs((state) => state.active);
  const payload = useDrag((state) => state.payload);
  const stripAt = useDrag((state) => state.stripAt);
  const strip = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState<{ left: number; width: number } | null>(null);

  // 고른 탭의 흰 바탕은 탭 사이를 미끄러져 다닌다.
  useLayoutEffect(() => {
    const element = strip.current!;
    const place = () => {
      const tab = element.querySelector<HTMLElement>('[aria-selected="true"]');
      if (tab) setMark((before) => (before?.left === tab.offsetLeft && before.width === tab.offsetWidth ? before : { left: tab.offsetLeft, width: tab.offsetWidth }));
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [tabs, active, stripAt]);
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs.length]);
  const settled = useRef(false);
  useEffect(() => void (settled.current ||= mark !== null), [mark]);

  const folders = payload?.kind === 'files' && payload.allFolders;
  const gap = (index: number) => stripAt === index && <i key={`gap${index}`} className="tab-gap" />;
  return (
    <header className="title" data-tauri-drag-region data-drop-strip="">
      <div
        ref={strip} className="tabs" role="tablist" aria-label="탭"
        onWheel={(event) => void (event.currentTarget.scrollLeft += event.deltaY || event.deltaX)}
      >
        {mark && <i className="tab-mark" data-move={settled.current || undefined} style={{ transform: `translateX(${mark.left}px)`, width: mark.width }} />}
        {tabs.flatMap((tab, index) => [gap(index), <TabView key={tab.id} tab={tab} active={tab.id === active} />])}
        {gap(tabs.length)}
      </div>
      {folders ? (
        <div className="tab-zones">
          <span data-drop-zone="tab"><SquarePlus size={16} strokeWidth={1.5} />새 탭</span>
          <span data-drop-zone="window"><AppWindow size={16} strokeWidth={1.5} />새 창</span>
        </div>
      ) : (
        <IconButton icon={Plus} label="새 탭" keys="Ctrl+T" className="tab-new" onClick={() => void openTab(HOME, { index: tabs.length })} />
      )}
      <div className="title-space" data-tauri-drag-region />
      <WindowButtons />
    </header>
  );
}

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const check = () => void appWindow.isMaximized().then(setMaximized, () => {});
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return (
    <div className="window-buttons">
      <button type="button" tabIndex={-1} aria-label="최소화" onClick={() => void appWindow.minimize()}><Minus size={16} strokeWidth={1.25} /></button>
      <button type="button" tabIndex={-1} aria-label={maximized ? '이전 크기로' : '최대화'} onClick={() => void appWindow.toggleMaximize()}>
        {maximized ? <Copy size={14} strokeWidth={1.25} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} strokeWidth={1.25} />}
      </button>
      <button type="button" tabIndex={-1} aria-label="닫기" data-close="" onClick={() => void closeWindow()}><X size={18} strokeWidth={1.25} /></button>
    </div>
  );
}
