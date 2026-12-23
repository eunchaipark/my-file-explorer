/** 모든 창이 함께 보는 상태. 핵심이 알려 주는 대로 바뀐다. */

import { create } from 'zustand';
import type { Boot, Connection, Entry, FolderView, Settings } from '../bindings/core';
import { host } from '../lib/host';
import { computerOf, crumbs, isInside, isLinux, nameOf, pathKey, setWindowsPaths, volumeOf, type Crumb } from '../lib/paths';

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

/** 이 폴더에 쓸 보기. 따로 정하지 않았으면 기본 보기 */
export function viewOf(state: CoreState, path: string | null): FolderView {
  return (path !== null && state.folderViews[pathKey(path)]) || state.settings.defaultView;
}

export function changeView(path: string, change: Partial<FolderView>) {
  const view = { ...viewOf(core(), path), ...change };
  useCore.setState({ folderViews: { ...core().folderViews, [pathKey(path)]: view } });
  void save(() => host.setView(path, view));
}

type Named = Pick<CoreState, 'connections' | 'disks' | 'known' | 'locations'>;

/** 화면에 적는 폴더 이름. 디스크와 바탕화면은 Windows가 부르는 이름으로, 연결한 주소는 정한 이름으로 적는다. */
export function placeName(state: Named, path: string): string {
  const key = pathKey(path);
  const named = [state.connections, state.disks, state.known, state.locations].flat().find((item) => pathKey(item.path) === key);
  return named?.name ?? nameOf(path).normalize('NFC');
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
export function shownName(entry: Pick<Entry, 'name' | 'isDir'>, showExtensions: boolean): string {
  const name = entry.name.normalize('NFC');
  const dot = name.lastIndexOf('.');
  const hide = !showExtensions || /\.(lnk|url)$/i.test(name);
  return hide && !entry.isDir && dot > 0 ? name.slice(0, dot) : name;
}
