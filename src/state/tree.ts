/** 사이드바에서 펼쳐 놓은 폴더 */

import { create } from 'zustand';
import { crumbs, pathKey } from '../lib/paths';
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
    void readDir(path);
  } else {
    // 접으면 그 아래에서 펼친 것도 함께 접는다.
    change(Object.fromEntries(Object.entries(open).filter(([other]) => other !== key && !other.startsWith(`${key}>`))));
  }
}

export const nodeKey = (parent: string, path: string) => `${parent}>${pathKey(path)}`;

/** 디스크부터 이 폴더까지 차례로 펼친다. */
export function expandTo(path: string) {
  const open = { ...useTree.getState().open };
  const list = crumbs(path);
  let key = `disk:${pathKey(list[0]!.path)}`;
  list.forEach((crumb, i) => {
    if (i > 0) key = nodeKey(key, crumb.path);
    open[key] = crumb.path;
    void readDir(crumb.path);
  });
  change(open);
}
