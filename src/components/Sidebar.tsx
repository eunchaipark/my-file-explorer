import { ChevronDown, ChevronRight, House, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { useMemo, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { Disk, Favorite, Location, SidebarSectionId } from '../bindings/core';
import { useDrag, watchDrag } from '../drag';
import { count, diskSize } from '../lib/format';
import { diskIcon, kindOf, locationIcon } from '../lib/kinds';
import { pathKey, samePath, serverOf } from '../lib/paths';
import { compareNames } from '../lib/sort';
import { openDiskMenu, openFavoriteMenu, openPlaceMenu, openSectionMenu, openTreeMenu } from '../menus';
import { changeSettings, core, useCore } from '../state/core';
import { useDirs } from '../state/dirs';
import { activePane, folder, folderOf, go, HOME, openTab, placeOf, samePlace, TRASH, useTabs, type Place } from '../state/tabs';
import { nodeKey, setExpanded, useTree } from '../state/tree';
import { openDialog, type At } from '../state/ui';
import { Button, IconButton } from './parts';

/** 지금 폴더를 나타내는 항목은 하나만 짙게 한다. 즐겨찾기가 먼저고, 펼친 폴더 안의 것이 마지막이다. */
function useCurrent() {
  const place = useTabs((state) => (state.tabs.length ? placeOf(activePane(state)) : HOME));
  const favorites = useCore((state) => state.favorites);
  const locations = useCore((state) => state.locations);
  const isOne = (items: { path: string }[]) => 'path' in place && items.some((item) => samePath(item.path, place.path));
  const inFavorites = isOne(favorites);
  return { place, inFavorites, inTree: !inFavorites && !isOne(locations) };
}

interface ItemProps {
  icon: LucideIcon;
  name: string;
  place: Place;
  current: boolean;
  depth?: number;
  side?: ReactNode;
  dim?: boolean;
  /** 펼칠 수 있는 폴더라면 트리에서의 열쇠 */
  tree?: string;
  favorite?: Favorite;
  onMenu: (at: At) => void;
  drop?: Record<string, string | undefined>;
}

function Item({ icon: Icon, name, place, current, depth = 0, side, dim, tree, favorite, onMenu, drop }: ItemProps) {
  const expanded = useTree((state) => tree !== undefined && tree in state.open);
  const path = place.kind === 'folder' ? place.path : null;
  const toggle = (open: boolean) => tree !== undefined && 'path' in place && setExpanded(tree, place.path, open);

  const keys = (event: KeyboardEvent<HTMLElement>) => {
    const items = [...document.querySelectorAll<HTMLElement>('.sidebar .side-item')];
    const at = items.indexOf(event.currentTarget);
    const move = (to: number) => items[Math.min(Math.max(to, 0), items.length - 1)]?.focus();
    switch (event.key) {
      case 'ArrowDown': move(at + 1); break;
      case 'ArrowUp': move(at - 1); break;
      case 'Home': move(0); break;
      case 'End': move(items.length - 1); break;
      case 'ArrowRight': if (tree && !expanded) toggle(true); else move(at + 1); break;
      case 'ArrowLeft': if (expanded) toggle(false); else move(at - 1); break;
      case 'Enter': go(activePane().id, place); break;
      case 'ContextMenu': {
        const box = event.currentTarget.getBoundingClientRect();
        onMenu({ x: box.left + 40, y: box.bottom - 8 });
        break;
      }
      default: return;
    }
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
      onPointerDown={(event) => event.button === 0 && watchDrag(event, () => ({ kind: 'place', place, name, icon: Icon, favorite }))}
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
  const folders = useMemo(
    () => (dir?.entries ?? [])
      .filter((entry) => entry.isDir && (showHidden || !entry.hidden) && (showProtected || !(entry.system && entry.hidden)))
      .sort((a, b) => compareNames(a.name, b.name)),
    [dir?.entries, showHidden, showProtected],
  );
  if (!open || !dir) return null;
  const pad = { paddingLeft: 32 + depth * 16 };
  if (dir.error) return <p className="side-more" style={pad}>열 수 없습니다</p>;
  if (!folders.length) {
    // 네트워크와 Linux는 여는 데 몇 초가 걸리기도 한다.
    return dir.ready ? <p className="side-more" style={pad}>{serverOf(path) === '' ? '찾은 컴퓨터가 없습니다' : '폴더가 없습니다'}</p>
      : <p className="side-more slow" style={pad}>{serverOf(path) === '' ? '찾는 중' : '여는 중'}</p>;
  }
  return (
    <>
      {folders.slice(0, MOST).map((entry) => {
        const key = nodeKey(parent, entry.path);
        const name = entry.name.normalize('NFC');
        const here = inTree && 'path' in place && samePath(place.path, entry.path);
        return (
          <div key={entry.path} role="group">
            <Item
              icon={kindOf(entry).icon} name={name} place={folder(entry.path)} depth={depth} tree={key} current={here}
              onMenu={(at) => openTreeMenu(entry.path, at)}
            />
            <Branch parent={key} path={entry.path} depth={depth + 1} />
          </div>
        );
      })}
      {folders.length > MOST && <p className="side-more" style={pad}>폴더 {count(folders.length - MOST)}개 더 있음</p>}
    </>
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
  if (!section || section.hidden) return null;
  const toggle = () => changeSettings({
    sidebar: core().settings.sidebar.map((other) => (other.id === id ? { ...other, collapsed: !other.collapsed } : other)),
  });
  return (
    <>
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
      {!section.collapsed && children}
    </>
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
            icon={kindOf({ name: favorite.path, path: favorite.path, isDir: favorite.isDir }).icon}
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

/** 디스크, 휴대폰과 클라우드, 네트워크, Linux, 휴지통 */
function Places() {
  const disks = useCore((state) => state.disks);
  const locations = useCore((state) => state.locations);
  const { place, inFavorites } = useCurrent();
  const item = (path: string, name: string, icon: LucideIcon, onMenu: (at: At) => void, more: Partial<ItemProps> = {}) => {
    const key = `disk:${pathKey(path)}`;
    return (
      <div key={path}>
        <Item
          icon={icon} name={name} place={folder(path)} tree={key} current={!inFavorites && samePlace(place, folder(path))}
          onMenu={onMenu} {...more}
        />
        <Branch parent={key} path={path} depth={1} />
      </div>
    );
  };
  const disk = (disk: Disk) => item(disk.path, disk.name, diskIcon(disk), (at) => openDiskMenu(disk, at), {
    dim: !disk.ready,
    side: disk.ready ? <small>{diskSize(disk.free)}</small> : disk.kind === 'network' && <small>끊김</small>,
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

const SECTIONS: Record<SidebarSectionId, () => ReactNode> = { favorites: Favorites, places: Places };

export function Sidebar() {
  const order = useCore((state) => state.settings.sidebar);
  const { place } = useCurrent();
  return (
    <nav className="sidebar" role="tree" aria-label="사이드바" data-area="sidebar">
      <div className="side-top" data-tauri-drag-region>
        <Item icon={House} name="홈" place={HOME} current={place.kind === 'home'} onMenu={(at) => openPlaceMenu(HOME, at)} />
      </div>
      <div className="side-list" data-scroll>
        {order.map(({ id }) => {
          const View = SECTIONS[id];
          return <View key={id} />;
        })}
      </div>
    </nav>
  );
}

/** 지금 쓰는 쪽이 보는 폴더 */
export const useCurrentFolder = () => useTabs((state) => (state.tabs.length ? folderOf(activePane(state)) : null));
