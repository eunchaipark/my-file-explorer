/** 폴더를 그 자리에 펼친 목록. 화면과 상관없는 계산만 한다. */

import type { Entry } from '../bindings/core';
import type { Group } from './sort';

/** 펼친 폴더의 안. 아직 읽는 중이거나 열지 못했을 수도 있다. */
export interface Inside {
  entries: Entry[];
  state: 'ready' | 'reading' | 'failed';
}

/** 펼쳤는데 아래에 아무것도 나오지 않은 까닭 */
export type Note = 'empty' | 'reading' | 'failed';

/** 목록의 한 줄이 트리에서 어디에 있는지 */
export interface Node {
  /** 맨 바깥이 0 */
  depth: number;
  /** 들어 있는 폴더가 목록에 나와 있으면 그 경로 */
  parent: string | null;
  open: boolean;
  note?: Note;
  /** 찾는 말과는 맞지 않지만, 안에 맞는 것이 있어서 나온 폴더 */
  through?: boolean;
}

export interface Unfolded {
  groups: Group[];
  /** 바깥에 있는 파일은 적지 않는다. */
  nodes: ReadonlyMap<string, Node>;
  /** 안의 것이 나와 있는 폴더와, 그 아래에 딸린 줄의 수 */
  blocks: ReadonlyMap<string, number>;
  /** 가장 깊은 것의 깊이 */
  deepest: number;
}

interface Rules {
  /** 보일 것만 남겨 차례대로 놓는다. */
  arrange: (entries: Entry[]) => Entry[];
  /** 접혀 있으면 undefined */
  inside: (path: string) => Inside | undefined;
  /** 찾는 말이 있을 때, 맞는지 */
  fits?: (entry: Entry) => boolean;
}

/** `groups`에는 바깥의 것이 이미 차례대로 놓여 있다. 묶음은 바깥에만 있고, 안의 것은 폴더를 따라간다. */
export function unfoldGroups(groups: Group[], { arrange, inside, fits }: Rules): Unfolded {
  const nodes = new Map<string, Node>();
  const blocks = new Map<string, number>();
  let deepest = 0;

  const walk = (entries: Entry[], depth: number, parent: string | null, out: Entry[]) => {
    for (const entry of entries) {
      const at = out.push(entry);
      const found = entry.isDir ? inside(entry.path) : undefined;
      // 안쪽 폴더가 먼저 적히지 않게 자리를 잡아 둔다. 맞는 것이 없으면 지운다.
      const node: Node = { depth, parent, open: found !== undefined };
      const own = depth > 0 || entry.isDir;
      if (own) nodes.set(entry.path, node);
      if (found) walk(arrange(found.entries), depth + 1, entry.path, out);
      const under = out.length - at;
      if (fits && !fits(entry)) {
        if (under === 0) {
          out.pop();
          if (own) nodes.delete(entry.path);
          continue;
        }
        node.through = true;
      }
      if (under > 0) blocks.set(entry.path, under);
      else if (found) node.note = found.state === 'ready' ? 'empty' : found.state;
      deepest = Math.max(deepest, depth);
    }
  };

  const spread = groups.map((group) => {
    const out: Entry[] = [];
    walk(group.entries, 0, null, out);
    return { ...group, entries: out, size: out.reduce((sum, { path }) => sum + (nodes.get(path)?.depth ? 0 : 1), 0) };
  });
  return { groups: spread.length > 1 ? spread.filter((group) => group.entries.length) : spread, nodes, blocks, deepest };
}

/** 이 줄이 들어 있는 폴더들. 바깥의 것부터 */
export function above(nodes: ReadonlyMap<string, Node>, path: string): string[] {
  const list: string[] = [];
  for (let at = nodes.get(path)?.parent ?? null; at !== null; at = nodes.get(at)?.parent ?? null) list.unshift(at);
  return list;
}
