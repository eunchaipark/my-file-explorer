/** 압축 파일에 적힌 경로들을 폴더 모양의 목록으로 바꾼다. */

import type { ArchiveEntry } from '../bindings/core';

export interface Leaf {
  name: string;
  isDir: boolean;
  size: number;
  modified: string | null;
  /** 비밀번호를 알아야 풀 수 있는지 */
  locked: boolean;
  depth: number;
}

interface Node extends Leaf {
  inside: Map<string, Node>;
}

const ORDER = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

/** 폴더가 먼저 오고, 그 안의 것이 바로 아래에 한 칸 들여서 이어진다. 폴더가 따로 적혀 있지 않은 파일도 많다. */
export function flatten(entries: ArchiveEntry[]): Leaf[] {
  const root = new Map<string, Node>();
  for (const { path, isDir, size, modified, locked } of entries) {
    const names = path.split('/').filter(Boolean);
    let inside = root;
    names.forEach((name, depth) => {
      const last = depth === names.length - 1;
      const folder = !last || isDir;
      // 이름이 같은 파일과 폴더가 함께 들어 있을 수도 있다.
      const key = `${folder ? '/' : ''}${name}`;
      let node = inside.get(key);
      if (!node) inside.set(key, (node = { name, isDir: folder, size: 0, modified: null, locked: false, depth, inside: new Map() }));
      if (last) Object.assign(node, { size, modified, locked });
      inside = node.inside;
    });
  }
  const list: Leaf[] = [];
  const add = (nodes: Map<string, Node>) => {
    for (const { inside, ...leaf } of [...nodes.values()].sort((a, b) => Number(b.isDir) - Number(a.isDir) || ORDER.compare(a.name, b.name))) {
      list.push(leaf);
      add(inside);
    }
  };
  add(root);
  return list;
}
