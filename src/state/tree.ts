/** 사이드바에서 펼쳐 놓은 폴더 */

import { create } from 'zustand';
import { pathKey } from '../lib/paths';
import { connectionOf, core, trail } from './core';
import { readDir } from './dirs';
import { watchExpanded } from './tabs';

/** 열쇠는 사이드바의 어느 항목 아래인지까지 담는다. 같은 폴더가 즐겨찾기와 디스크 양쪽에 있을 수 있다. */
export const useTree = create<{ open: Record<string, string> }>()(() => ({ open: {} }));

const change = (open: Record<string, string>) => {
  useTree.setState({ open });
  watchExpanded(Object.values(open));
};

export function setExpanded(key: string, path: string, expanded: boolean) {
  const { open } = useTree.getState();
  if (expanded) {
    change({ ...open, [key]: path });
    // 사용자가 펼친 것이므로 등록한 주소면 접속한다.
    void readDir(path, false, false);
  } else {
    // 접으면 그 아래에서 펼친 것도 함께 접는다.
    change(Object.fromEntries(Object.entries(open).filter(([other]) => other !== key && !other.startsWith(`${key}>`))));
  }
}

export const nodeKey = (parent: string, path: string) => `${parent}>${pathKey(path)}`;

export const diskKey = (path: string) => `disk:${pathKey(path)}`;
export const connectionKey = (id: number) => `connection:${id}`;

/** 맨 위부터 이 폴더까지 트리에서의 열쇠 */
function keysTo(path: string): { key: string; path: string }[] {
  const connection = connectionOf(core(), path);
  let key = '';
  return trail(core(), path).map((crumb, i) => {
    key = i > 0 ? nodeKey(key, crumb.path) : connection ? connectionKey(connection.id) : diskKey(crumb.path);
    return { key, path: crumb.path };
  });
}

/** 디스크나 연결한 주소부터 이 폴더까지 차례로 펼친다. */
export function expandTo(path: string) {
  const list = keysTo(path);
  change({ ...useTree.getState().open, ...Object.fromEntries(list.map((item) => [item.key, item.path])) });
  for (const item of list) void readDir(item.path, false, false);
}

/** 이 폴더가 펼친 트리 안에 나와 있는지 */
export const isInTree = (open: Record<string, string>, path: string) => {
  const above = keysTo(path).slice(0, -1);
  return above.length > 0 && above.every(({ key }) => key in open);
};
