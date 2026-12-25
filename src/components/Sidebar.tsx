import { ChevronDown, ChevronRight, Compass, House, Network, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { useMemo, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { connectTo } from '../actions';
import type { Connection, Disk, Favorite, Location, SidebarSectionId } from '../bindings/core';
import { useDrag, watchDrag } from '../drag';
import { count, diskSize } from '../lib/format';
import type { Icon } from '../lib/icons';
import { diskIcon, folderKind, kindOf, locationIcon } from '../lib/kinds';
import { useSlide } from '../lib/motion';
import { pathKey, samePath, serverOf } from '../lib/paths';
import { compareNames } from '../lib/sort';
import { openConnectionMenu, openDiskMenu, openFavoriteMenu, openPlaceMenu, openSectionMenu, openTreeMenu } from '../menus';
import { changeSettings, connectionOf, core, useCore } from '../state/core';
import { useDirs } from '../state/dirs';
import { activePane, folder, folderOf, go, HOME, openTab, placeOf, samePlace, TRASH, useTabs, type Place } from '../state/tabs';
import { connectionKey, diskKey, isInTree, nodeKey, setExpanded, useTree } from '../state/tree';
import { openDialog, useUi, type At } from '../state/ui';
import { Fold } from './Fold';
import { Button, IconButton, levelOf, LEVELS, useLate } from './parts';
import { UpdateCard } from './Update';

/**
 * 지금 폴더를 나타내는 항목은 하나만 짙게 한다. 즐겨찾기가 먼저고, 펼친 폴더 안의 것이 마지막이다.
 * 연결한 곳의 안쪽을 보고 있는데 펼친 폴더 가운데 없으면, 어디에 있는지 알 수 있게 그 연결을 짙게 한다.
 */
function useCurrent() {
  const place = useTabs((state) => (state.tabs.length ? placeOf(activePane(state)) : HOME));
  const path = 'path' in place ? place.path : null;
  const favorites = useCore((state) => state.favorites);
  const locations = useCore((state) => state.locations);
  const connection = useCore((state) => (path === null ? undefined : connectionOf(state, path)));
  const visible = useTree((state) => path !== null && isInTree(state.open, path));
  const isOne = (items: { path: string }[]) => path !== null && items.some((item) => samePath(item.path, path));
  const inFavorites = isOne(favorites);
  const inConnection = !inFavorites && connection && (!visible || samePath(connection.path, path!)) ? connection.id : null;
  return { place, inFavorites, inConnection, inTree: !inFavorites && inConnection === null && !isOne(locations) };
}

interface ItemProps {
  icon: Icon;
  name: string;
  place: Place;
  current: boolean;
  depth?: number;
  side?: ReactNode;
  dim?: boolean;
  /** 펼칠 수 있는 폴더라면 트리에서의 열쇠 */
  tree?: string;
  favorite?: Favorite;
  connection?: Connection;
  onMenu: (at: At) => void;
  drop?: Record<string, string | undefined>;
}

/** 사이드바의 줄을 `by`만큼 오간다. 끝을 넘으면 끝에 선다. */
function walk(from: HTMLElement, by: number) {
  const items = [...document.querySelectorAll<HTMLElement>('.sidebar .side-item')];
  items[Math.min(Math.max(items.indexOf(from) + by, 0), items.length - 1)]?.focus();
}
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity };

function Item({ icon: Icon, name, place, current, depth = 0, side, dim, tree, favorite, connection, onMenu, drop }: ItemProps) {
  const expanded = useTree((state) => tree !== undefined && tree in state.open);
  const path = place.kind === 'folder' ? place.path : null;
  const toggle = (open: boolean) => tree !== undefined && 'path' in place && setExpanded(tree, place.path, open);

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowRight' && tree && !expanded) toggle(true);
    else if (event.key === 'ArrowLeft' && expanded) toggle(false);
    else if (event.key in STEPS) walk(event.currentTarget, STEPS[event.key]!);
    else if (event.key === 'Enter') go(activePane().id, place);
    else if (event.key === 'ContextMenu') {
      const box = event.currentTarget.getBoundingClientRect();
      onMenu({ x: box.left + 40, y: box.bottom - 8 });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      className="side-item"
      role="treeitem"
      tabIndex={current ? 0 : -1}
      style={depth ? { paddingLeft: 8 + depth * 16 } : undefined}
      aria-current={current ? 'page' : undefined}
      aria-expanded={tree === undefined ? undefined : expanded}
      data-dim={dim || undefined}
      data-drop-dir={path ?? undefined}
      data-drop-name={path === null ? undefined : name}
      {...drop}
      onClick={() => go(activePane().id, place)}
      onAuxClick={(event) => event.button === 1 && openTab(place, { activate: false })}
      onMouseDown={(event) => event.button === 1 && event.preventDefault()}
      onPointerDown={(event) => event.button === 0 && watchDrag(event, () => ({ kind: 'place', place, name, icon: Icon, favorite, connection }))}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={keys}
    >
      <span className="side-icon" data-tree={tree === undefined ? undefined : ''}>
        <Icon size={16} strokeWidth={1.5} />
        {tree !== undefined && (
          <button
            type="button" tabIndex={-1} aria-label={expanded ? '접기' : '펼치기'}
            onClick={(event) => {
              event.stopPropagation();
              toggle(!expanded);
            }}
          >
            <ChevronRight size={16} strokeWidth={1.5} />
          </button>
        )}
      </span>
      <span className="cut" data-tip={name}>{name}</span>
      {side}
    </div>
  );
}

const MOST = 200;

/** 펼친 폴더 안의 폴더들 */
function Branch({ parent, path, depth }: { parent: string; path: string; depth: number }) {
  const open = useTree((state) => parent in state.open);
  const dir = useDirs((state) => (open ? state[pathKey(path)] : undefined));
  const showHidden = useCore((state) => state.settings.showHidden);
  const showProtected = useCore((state) => state.settings.showProtected);
  const { place, inTree } = useCurrent();
  const late = useLate(open && dir?.ready === false);
  const folders = useMemo(
    () => (dir?.entries ?? [])
      .filter((entry) => entry.isDir && (showHidden || !entry.hidden) && (showProtected || !(entry.system && entry.hidden)))
      .sort((a, b) => compareNames(a.name, b.name)),
    [dir?.entries, showHidden, showProtected],
  );
  const pad = { paddingLeft: 32 + depth * 16 };
  const all = serverOf(path) === '';
  const note = !dir ? null
    : dir.error && !dir.listed ? (dir.error.code === 'notConnected' ? '연결되지 않음' : '열 수 없습니다')
    : folders.length ? null
    : dir.ready ? (all ? '찾은 컴퓨터가 없습니다' : '폴더가 없습니다')
    // 네트워크와 Linux는 여는 데 몇 초가 걸리기도 한다.
    : late ? (all ? '찾는 중' : '여는 중') : null;
  return (
    <Fold open={open && (note !== null || folders.length > 0)}>
      {note !== null && <p className="side-more" style={pad}>{note}</p>}
      {folders.slice(0, MOST).map((entry) => {
        const key = nodeKey(parent, entry.path);
        const name = entry.name.normalize('NFC');
        const here = inTree && 'path' in place && samePath(place.path, entry.path);
        return (
          <div key={entry.path} role="group">
            <Item
              icon={folderKind(entry.path, entry.isLink).line} name={name} place={folder(entry.path)} depth={depth} tree={key} current={here}
              onMenu={(at) => openTreeMenu(entry.path, at)}
            />
            <Branch parent={key} path={entry.path} depth={depth + 1} />
          </div>
        );
      })}
      {folders.length > MOST && <p className="side-more" style={pad}>폴더 {count(folders.length - MOST)}개 더 있음</p>}
    </Fold>
  );
}

function Section({ id, title, add, children, drop }: {
  id: SidebarSectionId;
  title: string;
  add?: ReactNode;
  children: ReactNode;
  drop?: Record<string, string>;
}) {
  const section = useCore((state) => state.settings.sidebar.find((other) => other.id === id));
  if (!section) return null;
  const toggle = () => changeSettings({
    sidebar: core().settings.sidebar.map((other) => (other.id === id ? { ...other, collapsed: !other.collapsed } : other)),
  });
  return (
    <Fold open={!section.hidden}>
      <div
        className="side-section" data-collapsed={section.collapsed || undefined} {...drop}
        onContextMenu={(event) => {
          event.preventDefault();
          openSectionMenu(id, { x: event.clientX, y: event.clientY });
        }}
      >
        <button type="button" aria-expanded={!section.collapsed} onClick={toggle}>
          <ChevronDown size={12} strokeWidth={1.5} />
          <span className="cut">{title}</span>
        </button>
        {add}
      </div>
      <Fold open={!section.collapsed}>{children}</Fold>
    </Fold>
  );
}

function Favorites() {
  const favorites = useCore((state) => state.favorites);
  const place = useCurrent().place;
  const at = useDrag((state) => state.favoriteAt);
  const add = () => openDialog({ kind: 'addFavorite', path: null });
  return (
    <Section id="favorites" title="즐겨찾기" drop={{ 'data-drop-favorites': '' }} add={<IconButton icon={Plus} label="폴더 등록" small onClick={add} />}>
      {favorites.map((favorite, index) => (
        <div key={favorite.id}>
          {at === index && <div className="side-line" />}
          <Item
            icon={favorite.isDir ? folderKind(favorite.path).line : kindOf({ name: favorite.path, isDir: false }).icon}
            name={favorite.name} place={folder(favorite.path)} favorite={favorite}
            current={samePlace(place, folder(favorite.path))} tree={`favorite:${favorite.id}`}
            drop={{ 'data-drop-favorite': String(index) }}
            onMenu={(where) => openFavoriteMenu(favorite, where)}
          />
          <Branch parent={`favorite:${favorite.id}`} path={favorite.path} depth={1} />
        </div>
      ))}
      {at !== null && at >= favorites.length && <div className="side-line" />}
      {/* 홈에는 같은 안내와 버튼이 가운데에 있다. */}
      {favorites.length === 0 && place.kind !== 'home' && (
        <div className="side-hint" data-drop-favorites="">
          자주 가는 폴더를 등록하면 여기서 바로 열 수 있습니다
          <div><Button onClick={add}>폴더 등록</Button></div>
        </div>
      )}
    </Section>
  );
}

/** 등록한 주소. 이어져 있을 때는 아무 표시도 하지 않는다. */
function Connections() {
  const connections = useCore((state) => state.connections);
  const { inConnection } = useCurrent();
  const at = useDrag((state) => state.connectionAt);
  return (
    <Section id="connections" title="연결" add={<IconButton icon={Plus} label="주소 연결" small onClick={() => void connectTo(null)} />}>
      {connections.map((connection, index) => (
        <div key={connection.id}>
          {at === index && <div className="side-line" />}
          <Item
            icon={Network} name={connection.name} place={folder(connection.path)} connection={connection}
            current={connection.id === inConnection} tree={connectionKey(connection.id)}
            dim={connection.broken} side={connection.broken && <small>끊김</small>}
            drop={{ 'data-drop-connection': String(index) }}
            onMenu={(where) => openConnectionMenu(connection, where)}
          />
          <Branch parent={connectionKey(connection.id)} path={connection.path} depth={1} />
        </div>
      ))}
      {at !== null && at >= connections.length && <div className="side-line" />}
    </Section>
  );
}

/** 남은 용량. 모자라면 색이 바뀌고, 가리키면 얼마나 썼는지 나온다. */
function Free({ disk }: { disk: Disk }) {
  const level = levelOf(disk);
  const used = `사용 ${diskSize(disk.total - disk.free)} · 전체 ${diskSize(disk.total)}`;
  return <small data-level={level} data-tip={level ? `${LEVELS[level]} · ${used}` : used} data-tip-short="">{diskSize(disk.free)}</small>;
}

/** 디스크, 휴대폰과 클라우드, 네트워크, Linux, 휴지통 */
function Places() {
  const disks = useCore((state) => state.disks);
  const locations = useCore((state) => state.locations);
  const { place, inFavorites, inConnection } = useCurrent();
  const item = (path: string, name: string, icon: LucideIcon, onMenu: (at: At) => void, more: Partial<ItemProps> = {}) => {
    const key = diskKey(path);
    return (
      <div key={path}>
        <Item
          icon={icon} name={name} place={folder(path)} tree={key} current={!inFavorites && inConnection === null && samePlace(place, folder(path))}
          onMenu={onMenu} {...more}
        />
        <Branch parent={key} path={path} depth={1} />
      </div>
    );
  };
  const disk = (disk: Disk) => item(disk.path, disk.name, diskIcon(disk), (at) => openDiskMenu(disk, at), {
    dim: !disk.ready,
    side: disk.ready ? <Free disk={disk} /> : disk.kind === 'network' && <small>끊김</small>,
  });
  const location = (location: Location) =>
    item(location.path, location.name, locationIcon(location), (at) => openTreeMenu(location.path, at));
  return (
    <Section id="places" title="위치">
      {disks.map(disk)}
      {locations.map(location)}
      <Item
        icon={Trash2} name="휴지통" place={TRASH} current={place.kind === 'trash'} drop={{ 'data-drop-trash': '' }}
        onMenu={(at) => openPlaceMenu(TRASH, at)}
      />
    </Section>
  );
}

/** 이름으로 가기를 여는 줄 */
const JumpItem = () => (
  <button
    type="button" className="side-item" tabIndex={-1} data-jump aria-keyshortcuts="Control+K"
    onClick={() => useUi.setState((ui) => ({ jumping: !ui.jumping }))}
    onKeyDown={(event) => {
      if (!(event.key in STEPS)) return;
      walk(event.currentTarget, STEPS[event.key]!);
      event.preventDefault();
      event.stopPropagation();
    }}
  >
    <span className="side-icon"><Compass size={16} strokeWidth={1.5} /></span>
    <span className="cut" data-tip="이름으로 가기">이름으로 가기</span>
    <small>Ctrl+K</small>
  </button>
);

const SECTIONS: Record<SidebarSectionId, () => ReactNode> = { favorites: Favorites, connections: Connections, places: Places };

export function Sidebar() {
  const order = useCore((state) => state.settings.sidebar);
  const { place } = useCurrent();
  const list = useRef<HTMLDivElement>(null);
  // 차례를 바꾸거나, 등록하거나, 빼면 나머지가 그 자리로 미끄러져 간다.
  useSlide(list, '.side-item, .side-section', useCore((state) => [
    ...state.settings.sidebar.map((section) => section.id), ...state.favorites.map((item) => `favorite ${item.id}`),
    ...state.connections.map((item) => `connection ${item.id}`), ...[...state.disks, ...state.locations].map((item) => item.path),
  ].join('|')));
  return (
    <nav className="sidebar" role="tree" aria-label="사이드바" data-area="sidebar">
      <div className="side-top" data-tauri-drag-region>
        <Item icon={House} name="홈" place={HOME} current={place.kind === 'home'} onMenu={(at) => openPlaceMenu(HOME, at)} />
        <JumpItem />
      </div>
      <div ref={list} className="side-list" data-scroll>
        {order.map(({ id }) => {
          const View = SECTIONS[id];
          return <View key={id} />;
        })}
      </div>
      <UpdateCard />
    </nav>
  );
}

/** 지금 쓰는 쪽이 보는 폴더 */
export const useCurrentFolder = () => useTabs((state) => (state.tabs.length ? folderOf(activePane(state)) : null));
