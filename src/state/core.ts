/** 모든 창이 함께 보는 상태. 핵심이 알려 주는 대로 바뀐다. */

import { create } from 'zustand';
import type { Boot, Connection, Entry, FolderView, Order, Settings, ViewChange } from '../bindings/core';
import { host } from '../lib/host';
import { computerOf, crumbs, isBin, isInside, isLinux, nameOf, pathKey, setWindowsPaths, volumeOf, type Crumb } from '../lib/paths';

export type CoreState = Omit<Boot, 'tabs'>;

export const useCore = create<CoreState>()(() => ({}) as CoreState);

export const core = () => useCore.getState();

export function applyBoot({ tabs: _, ...state }: Boot) {
  setWindowsPaths(state.onWindows);
  useCore.setState(state);
}

let saving: Promise<void> = Promise.resolve();
/** 잇달아 바꾼 것이 뒤바뀌어 저장되지 않게 차례로 보낸다. */
function save(send: () => Promise<void>): Promise<void> {
  const sent = saving.then(send);
  saving = sent.catch(() => {});
  return sent;
}

export function changeSettings(change: Partial<Settings>): Promise<void> {
  const settings = { ...core().settings, ...change };
  useCore.setState({ settings });
  return save(() => host.setSettings(settings));
}

export const orderOf = ({ sort, descending, group }: FolderView): Order => ({ sort, descending, group });

/** 정해 둔 것이 그대로인 동안 다시 셈하지 않는다. 물을 때마다 같은 것을 돌려주어야 화면을 헛되이 다시 그리지 않는다. */
let made = { from: [] as unknown[], starts: new Set<string>(), views: new Map<string, FolderView>(), newest: '', albums: new Set<string>() };

/** 정해 둔 것이 바뀌었으면 셈해 둔 것을 버린다. */
function settle({ folderViews, known, disks, locations, connections, home, defaults, settings: { defaultView } }: CoreState) {
  const from = [folderViews, defaultView, known, disks, locations, connections, home];
  if (from.every((part, i) => part === made.from[i])) return;
  const starts = [...known, ...disks, ...locations, ...connections].map((item) => item.path);
  // 다운로드는 방금 받은 것이 맨 위에 있어야 한다. 기본 정렬을 손수 바꿨으면 그것을 따른다.
  const downloads = sameOrder(defaultView, defaults.defaultView) ? known.find((item) => item.name === DOWNLOADS)?.path : undefined;
  // 사진과 동영상은 이름보다 그림을 보고 찾는다. 이것도 기본 보기를 손수 바꿨으면 그것을 따른다.
  const albums = defaultView.mode === defaults.defaultView.mode ? known.filter((item) => ALBUMS.includes(item.name)) : [];
  made = {
    from, starts: new Set([home, ...starts].map(pathKey)), views: new Map(),
    newest: downloads ? pathKey(downloads) : '', albums: new Set(albums.map((item) => pathKey(item.path))),
  };
}

/** 핵심이 다운로드와 사진, 동영상 폴더에 붙이는 이름 */
const DOWNLOADS = '다운로드';
const ALBUMS = ['사진', '동영상'];
const NEWEST: Order = { sort: 'modified', descending: true, group: null };
const sameOrder = (a: FolderView, b: FolderView) => a.sort === b.sort && a.descending === b.descending && a.group === b.group;

/** 이 폴더가 든 곳의 맨 위. 디스크, 사용자 폴더, 문서나 다운로드 같은 곳이다. 거기 들지 않았으면 이 경로의 맨 위 */
export function startOf(state: CoreState, path: string): string {
  settle(state);
  const up = crumbs(path).reverse();
  return (up.find((crumb) => made.starts.has(pathKey(crumb.path))) ?? up.at(-1)!).path;
}

/**
 * 이 폴더에 쓸 보기. 이 폴더에서 바꾼 것이 먼저고, 바꾸지 않은 것은 가장 가까운 위 폴더에서 바꾼 대로다.
 * 디스크, 사용자 폴더, 문서나 다운로드 같은 곳에서는 더 올라가지 않는다. `C:\`에서 바꾼 것이 문서까지 바꾸면 놀란다.
 */
export function viewOf(state: CoreState, path: string | null): FolderView {
  const { folderViews } = state;
  const { defaultView: base } = state.settings;
  if (path === null) return base;
  settle(state);
  const key = pathKey(path);
  const before = made.views.get(key);
  if (before) return before;
  const up = climb(path);
  const found = up.reduce<ViewChange>((all, at) => ({ ...folderViews[at], ...all }), {});
  const usual = made.albums.has(up.at(-1)!) ? 'large' : base.mode;
  const { mode = usual, order = key === made.newest ? NEWEST : orderOf(base), columns = base.columns } = found;
  const view = { mode, ...order, columns };
  made.views.set(key, view);
  return view;
}

/** 이 폴더부터 보기를 물려주는 맨 위 폴더까지 */
function climb(path: string): string[] {
  const up = crumbs(path).map((crumb) => pathKey(crumb.path)).reverse();
  const top = up.findIndex((at) => made.starts.has(at));
  return top < 0 ? up : up.slice(0, top + 1);
}

/** 이 폴더의 보기가 어느 폴더에서 정한 것인지. 어디서도 바꾸지 않았으면 null */
export function viewFrom(state: CoreState, path: string): string | null {
  settle(state);
  const at = climb(path).find((key) => state.folderViews[key]);
  return crumbs(path).find((crumb) => pathKey(crumb.path) === at)?.path ?? null;
}

/** 아무것도 바꾸지 않았을 때 다른 폴더와 다르게 보여 주는 곳인지 */
export function habitOf(state: CoreState, path: string): 'album' | 'newest' | null {
  settle(state);
  return made.albums.has(climb(path).at(-1)!) ? 'album' : pathKey(path) === made.newest ? 'newest' : null;
}

/** 이 폴더의 보기를 바꾼다. 따로 바꾸지 않은 하위 폴더도 함께 바뀐다. */
export function changeView(path: string, change: ViewChange) {
  const key = pathKey(path);
  const view = { ...core().folderViews[key], ...change };
  useCore.setState({ folderViews: { ...core().folderViews, [key]: view } });
  void save(() => host.setView(path, view));
}

/** 이 폴더에서 바꾼 것을 지워 다시 위 폴더를 따르게 한다. */
export function clearView(path: string) {
  const { [pathKey(path)]: _, ...folderViews } = core().folderViews;
  useCore.setState({ folderViews });
  void save(() => host.setView(path, {}));
}

type Named = Pick<CoreState, 'connections' | 'disks' | 'known' | 'locations'>;

/** 화면에 적는 폴더 이름. 디스크와 바탕화면은 Windows가 부르는 이름으로, 연결한 주소는 정한 이름으로 적는다. */
export function placeName(state: Named, path: string): string {
  const key = pathKey(path);
  const named = [state.connections, state.disks, state.known, state.locations].flat().find((item) => pathKey(item.path) === key);
  return named?.name ?? nameOf(path).normalize('NFC');
}

/** 어디인지 짧게. 문서나 다운로드처럼 이름이 있는 곳에서부터 적는다. ‘다운로드 › 여행’ */
export function shortPlace(state: CoreState, path: string): string {
  const from = startOf(state, path);
  return trail(state, path).filter((crumb) => isInside(crumb.path, from)).map(({ name }) => name).join(' › ');
}

/** 이 경로가 있는 연결. 안쪽 폴더를 따로 등록했으면 더 안쪽 것이다. */
export const connectionOf = (state: Pick<CoreState, 'connections'>, path: string): Connection | undefined =>
  state.connections.filter((item) => isInside(path, item.path)).sort((a, b) => b.path.length - a.path.length)[0];

/** 맨 위부터 이 폴더까지. 연결한 주소의 안쪽은 등록한 곳에서 시작한다. */
export function trail(state: Named, path: string): Crumb[] {
  const connection = connectionOf(state, path);
  return crumbs(path)
    .filter((crumb) => !connection || isInside(crumb.path, connection.path))
    .map((crumb) => ({ name: placeName(state, crumb.path), path: crumb.path }));
}

/** 다른 컴퓨터에 있는 곳. 휴지통이 없을 수 있어 지우기 전에 늘 묻는다. */
export function isRemote(path: string): boolean {
  const { connections, disks } = core();
  const computer = computerOf(path);
  return (computer !== null && !isLinux(computer))
    || [...connections, ...disks.filter((disk) => disk.kind === 'network')].some((item) => isInside(path, item.path));
}

/**
 * 이 경로가 있는 디스크. 같은 디스크 안에서는 이동, 다른 디스크로는 복사가 기본이다.
 * 휴대폰은 내 컴퓨터의 폴더로 보이지만 다른 기기이므로 디스크처럼 다룬다.
 */
export function diskOf(path: string): string {
  const { disks, locations } = core();
  const roots = [...disks, ...locations.filter((location) => location.kind === 'phone')].map((item) => item.path);
  const inside = roots.filter((root) => isInside(path, root)).map(pathKey);
  return inside.sort((a, b) => b.length - a.length)[0] ?? pathKey(volumeOf(path));
}

export const isFavorite = (state: CoreState, path: string) => {
  const key = pathKey(path);
  return state.favorites.some((favorite) => pathKey(favorite.path) === key);
};

/** 확장자를 숨기는 설정이면 뺀 이름. macOS에서 풀린 자모는 합쳐서 보여 준다. */
export function shownName(entry: Pick<Entry, 'name' | 'isDir'> & { path?: string }, showExtensions: boolean): string {
  if (entry.path && isBin(entry.path)) return '휴지통';
  const name = entry.name.normalize('NFC');
  const dot = name.lastIndexOf('.');
  const hide = !showExtensions || /\.(lnk|url)$/i.test(name);
  return hide && !entry.isDir && dot > 0 ? name.slice(0, dot) : name;
}
