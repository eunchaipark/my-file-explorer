/** 크게 미리 보기. 어느 파일을 볼지는 탭의 상태(`Pane.preview`와 `cursor`)에 있고, 여기에는 보는 동안 시킬 수 있는 일이 있다. */

import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { MenuEntry } from '../lib/menu';
import { pathKey } from '../lib/paths';
import { shownList } from './shown';
import { activePane, placeOf, setPreview, setSelection, useTabs } from './tabs';
import { useUi } from './ui';

/** 찾은 개수와, 그 가운데 지금 보이는 것의 차례. 하나도 없으면 둘 다 0이다. */
export interface Hits {
  count: number;
  at: number;
}

export interface Finder {
  /** 찾는 대로 알린다. 처음 알릴 때는 보던 곳에서 가장 가까운 것으로 가 있다. */
  find(text: string, found: (hits: Hits) => void): void;
  /** `at`번째로 간다. */
  show(at: number): void;
  clear(): void;
}

/** 형식마다 다른 것. 없는 일은 비워 둔다. */
export interface Viewer {
  /** 먼저 쓸 단축키가 있으면 쓰고 참을 돌려준다. `key`는 `Ctrl+KeyC`처럼 적은 것이다. */
  key?: (key: string, event: KeyboardEvent) => boolean;
  /** 위아래로 움직일 것 */
  scroller?: () => HTMLElement | null;
  /** 한 단계 크게, 작게. 0이면 처음 크기로 */
  zoom?: (by: 1 | -1 | 0) => void;
  /** Ctrl을 누르고 휠을 굴렸을 때 */
  wheel?: (event: WheelEvent) => void;
  finder?: Finder;
  /** 고른 것을 복사하는 일. 고른 것이 없으면 null */
  copy?: () => (() => void) | null;
  selectAll?: () => void;
  /** 우클릭 메뉴의 맨 위에 더 넣을 것. `target`은 누른 것이다. */
  menu?: (target: Element) => (MenuEntry | false)[];
}

interface Viewing {
  /** 파일이 다 열리기 전에는 null */
  viewer: Viewer | null;
  /** 열지 못했거나, 크다고 묻는 중이라 내용이 없는지 */
  shut: boolean;
  /** 새로 고침을 누를 때마다 늘어난다. */
  reloads: number;
}

export const useViewer = create<Viewing>()(() => ({ viewer: null, shut: false, reloads: 0 }));

/** 보이는 동안(`on`) 이 형식의 일을 맡는다. 하는 일은 그때그때의 것을 부르므로 매번 새로 적어도 된다. */
export function useAsViewer(on: boolean, viewer: Viewer) {
  const latest = useRef(viewer);
  latest.current = viewer;
  useEffect(() => {
    if (!on) return;
    const { zoom, copy, selectAll, finder } = latest.current;
    const now = () => latest.current;
    const own: Viewer = {
      key: (...args) => now().key?.(...args) ?? false,
      scroller: () => now().scroller?.() ?? null,
      wheel: (event) => now().wheel?.(event),
      menu: (target) => now().menu?.(target) ?? [],
      zoom: zoom && ((by) => now().zoom!(by)),
      copy: copy && (() => now().copy!()),
      selectAll: selectAll && (() => now().selectAll!()),
      finder: finder && {
        find: (...args) => now().finder!.find(...args),
        show: (at) => now().finder!.show(at),
        clear: () => now().finder!.clear(),
      },
    };
    useViewer.setState({ viewer: own });
    return () => useViewer.setState((state) => (state.viewer === own ? { viewer: null } : state));
  }, [on]);
}

// ── 열고 넘기기 ───────────────────────────────────────────────

/** 보던 파일이 목록의 몇 번째였는지와, 마지막으로 어느 쪽으로 넘겼는지 */
let last = { index: 0, by: 1 as 1 | -1 };
export const lastStep = () => last.by;

const canPreview = () => !['trash', 'network'].includes(placeOf(activePane()).kind);

/** 목록에서 가리키는 파일을 크게 본다. 폴더이거나 볼 수 없는 곳이면 거짓 */
export function openPreview(): boolean {
  const pane = activePane();
  const index = shownList(pane.id)?.entries.findIndex((entry) => entry.path === pane.cursor) ?? -1;
  if (index < 0 || shownList(pane.id)!.entries[index]!.isDir || !canPreview()) return false;
  last = { index, by: 1 };
  useUi.setState({ panelOver: false });
  setPreview(pane.id, true);
  return true;
}

/** 이 파일을 골라 크게 본다. 보고 있는 목록에 없으면 거짓 */
export function previewFile(path: string): boolean {
  const { id } = activePane();
  if (!shownList(id)?.entries.some((entry) => entry.path === path)) return false;
  setSelection(id, [path], path);
  return openPreview();
}

export const closePreview = () => setPreview(activePane().id, false);

/** 같은 폴더의 앞이나 뒤 파일. 폴더는 건너뛴다. 끝이면 null */
function beside(by: 1 | -1): number | null {
  const pane = activePane();
  const entries = shownList(pane.id)?.entries ?? [];
  const at = entries.findIndex((entry) => entry.path === pane.cursor);
  // 보던 파일이 그 사이에 없어졌으면 그 자리에 온 것부터 센다.
  let index = at >= 0 ? at + by : last.index + (by > 0 ? 0 : -1);
  while (entries[index]?.isDir) index += by;
  return entries[index] ? index : null;
}

export const canStep = (by: 1 | -1) => beside(by) !== null;

/** 앞이나 뒤 파일로 넘어간다. 덮여 있는 목록도 함께 따라간다. */
export function stepPreview(by: 1 | -1) {
  const index = beside(by);
  if (index === null) return;
  const { id } = activePane();
  const list = shownList(id)!;
  const { path } = list.entries[index]!;
  last = { index, by };
  setSelection(id, [path], path);
  list.reveal(index);
}

// ── 보던 자리 ─────────────────────────────────────────────────

/** 스크롤, 배율, 쪽처럼 다시 돌아오면 그대로여야 하는 것. 탭과 파일마다 따로 적고, 오래된 것부터 잊는다. */
const places = new Map<string, Record<string, unknown>>();

export function placeIn<T extends object>(path: string): Partial<T> {
  const key = `${activePane().id} ${pathKey(path)}`;
  const place = places.get(key) ?? {};
  places.delete(key);
  places.set(key, place);
  if (places.size > 60) places.delete(places.keys().next().value!);
  return place as Partial<T>;
}

/** 지금 크게 보고 있는지 */
export const isPreviewing = () => {
  const { tabs } = useTabs.getState();
  return tabs.length > 0 && activePane().preview && activePane().cursor !== null;
};
