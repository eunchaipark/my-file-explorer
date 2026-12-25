/** 시험에서 쓰는, 핵심이 둘러본 것처럼 만든 폴더 */

import type { KeptFolder, TidyDetail, TidyLook } from '../../bindings/core';
import type { Facts } from './plan';

export const DAY = 86_400_000;
export const START = new Date(2026, 10, 2, 9, 30).getTime();

export interface Made {
  size?: number;
  modified?: number;
  detail?: Partial<TidyDetail>;
  hidden?: boolean;
}
/** 경로마다 파일 하나. `/`로 끝나면 폴더이고, 값이 글자면 그대로 두는 까닭이다. */
export type Tree = Map<string, Made | KeptFolder | null>;

export const tree = (list: (string | [string, Made | KeptFolder])[]): Tree =>
  new Map(list.map((one, index) => {
    const [path, value] = typeof one === 'string' ? [one, null] : one;
    return [path, path.endsWith('/') ? value : { size: 1000 + index, modified: START + index * DAY * 0.7, ...(value as Made | null) }];
  }));

/** 바깥 폴더부터 늘어놓는다. */
export function lookOf(all: Tree): { look: TidyLook; details: Map<number, TidyDetail>; paths: string[] } {
  const dirs = new Map<string, KeptFolder | null>([['', null]]);
  const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
  const add = (path: string) => {
    if (dirs.has(path)) return;
    add(parentOf(path));
    dirs.set(path, null);
  };
  for (const [path, value] of all) {
    if (path.endsWith('/')) {
      add(path.slice(0, -1));
      dirs.set(path.slice(0, -1), value as KeptFolder | null);
    } else add(parentOf(path));
  }
  const depth = (path: string) => (path ? path.split('/').length : 0);
  const folders = [...dirs].sort(([a], [b]) => depth(a) - depth(b) || (a < b ? -1 : 1));
  const files = [...all].filter(([path]) => !path.endsWith('/'));
  const items = (dir: string) => files.filter(([path]) => parentOf(path) === dir).length + folders.filter(([path]) => path && parentOf(path) === dir).length;
  const index = new Map(folders.map(([path], at) => [path, at]));
  const sorted = files.sort(([a], [b]) => index.get(parentOf(a))! - index.get(parentOf(b))! || (a < b ? -1 : 1));
  const details = new Map(sorted.flatMap(([, value], at) => ((value as Made).detail ? [[at, { taken: null, filmed: null, title: null, ...(value as Made).detail }] as const] : [])));
  return {
    paths: sorted.map(([path]) => path), details,
    look: {
      folders: folders.map(([path, kept]) => ({ path, kept, items: kept ? 0 : items(path) })),
      files: sorted.map(([path, value]) => ({
        folder: index.get(parentOf(path))!, name: path.slice(path.lastIndexOf('/') + 1), size: (value as Made).size!, modified: (value as Made).modified!,
        hidden: (value as Made).hidden ?? false,
      })),
      refused: null, cut: false,
    },
  };
}

/** 크기가 같으면 똑같은 파일로 친다. */
export function factsOf(all: Tree, name = '정리할 곳'): Facts & { paths: string[] } {
  const { look, details, paths } = lookOf(all);
  const bySize = new Map<number, number[]>();
  look.files.forEach(({ size }, at) => bySize.set(size, [...(bySize.get(size) ?? []), at]));
  return { name, look, details, paths, same: [...bySize.values()].filter((group) => group.length > 1) };
}
