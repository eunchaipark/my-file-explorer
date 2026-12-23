/** 모든 창이 함께 보는 상태. 핵심이 알려 주는 대로 바뀐다. */

import { create } from 'zustand';
import type { Boot, Entry, FolderView, Settings } from '../bindings/core';
import { host } from '../lib/host';
import { isInside, nameOf, pathKey, setWindowsPaths, volumeOf } from '../lib/paths';

export type CoreState = Omit<Boot, 'tabs'>;

export const useCore = create<CoreState>()(() => ({}) as CoreState);

export const core = () => useCore.getState();

export function applyBoot({ tabs: _, ...state }: Boot) {
  setWindowsPaths(state.onWindows);
  useCore.setState(state);
}

export function changeSettings(change: Partial<Settings>) {
  const settings = { ...core().settings, ...change };
  useCore.setState({ settings });
  void host.setSettings(settings);
}

/** 이 폴더에 쓸 보기. 따로 정하지 않았으면 기본 보기 */
export function viewOf(state: CoreState, path: string | null): FolderView {
  return (path !== null && state.folderViews[pathKey(path)]) || state.settings.defaultView;
}

export function changeView(path: string, change: Partial<FolderView>) {
  const view = { ...viewOf(core(), path), ...change };
  useCore.setState({ folderViews: { ...core().folderViews, [pathKey(path)]: view } });
  void host.setView(path, view);
}

/** 화면에 적는 폴더 이름. 디스크와 바탕화면은 Windows가 부르는 이름으로 적는다. */
export function placeName(state: Pick<CoreState, 'disks' | 'known' | 'locations'>, path: string): string {
  const key = pathKey(path);
  const named = [state.disks, state.known, state.locations].flat().find((item) => pathKey(item.path) === key);
  return named?.name ?? nameOf(path).normalize('NFC');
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
