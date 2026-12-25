/**
 * 폴더 그림의 자리를 셈한다. 폴더마다 상자 하나이고, 안에 든 파일은 종류 아이콘 하나씩이다.
 *
 * ‘지금’과 ‘정리한 뒤’에서 같은 폴더는 같은 이름표를 달고, 파일은 번호가 같다. 그래서 한쪽에서 다른 쪽으로 자리만 옮기면
 * 무엇이 어디로 가는지 이어서 보인다.
 */

import type { KeptFolder } from '../../bindings/core';
import { count } from '../format';
import { compareNames } from '../sort';
import type { Facts, Place, Plan } from './plan';
import { treeOf } from './rows';

export interface Card {
  id: string;
  /** 정리한 뒤의 열쇠. 휴지통과 ‘그대로 두는 폴더’에는 없다. */
  key: string | null;
  kind: 'folder' | 'bin' | 'rest';
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  /** 새로 만드는 폴더인지 */
  fresh: boolean;
  /** 든 파일의 수. 적을 것이 없으면 null */
  count: number | null;
  /** 왜 이 폴더인지 */
  note: string;
  kept: KeptFolder | null;
  /** 자리가 모자라 그리지 못한 아이콘의 수와, 그것을 적을 자리 */
  more: number;
  moreX: number;
  moreY: number;
  /** 이 상자가 없어지면 들어갈 상자 */
  into: string;
  /** 가지가 뻗어 나온 상자 */
  parent: string | null;
}

export interface Scene {
  width: number;
  height: number;
  /** 위에서부터 */
  cards: Card[];
  /** 파일의 번호마다 아이콘의 왼쪽 위. 보이지 않는 것도 들어 있는 상자의 자리에 있다. */
  x: Float32Array;
  y: Float32Array;
  shown: Uint8Array;
}

/** 글자 크기에 맞춘 길이 */
export interface Sizes {
  width: number;
  /** 상자의 이름 줄 */
  head: number;
  /** 아이콘 하나와 그 사이까지 */
  icon: number;
  pitch: number;
  /** 상자의 안쪽 여백, 상자 사이, 한 단계마다 들어가는 만큼 */
  pad: number;
  gap: number;
  indent: number;
  /** ‘+24’의 글자 하나 */
  digit: number;
}

export const ROOT = '';
export const BIN = '#bin';
export const REST = '#rest';

/** 이보다 많은 폴더는 그리지 않고 수만 적는다. */
const MOST_CARDS = 80;
/** 아이콘을 몇 줄까지 놓을지. 맨 위 폴더는 어질러진 모습이 보이도록 더 놓는다. */
const ROWS = 3;
const ROOT_ROWS = 8;

interface Draft {
  id: string;
  key: string | null;
  kind: Card['kind'];
  depth: number;
  name: string;
  fresh?: boolean;
  count?: number | null;
  note?: string;
  kept?: KeptFolder | null;
  into?: string;
  parent: string | null;
  /** 든 파일의 번호 */
  files: number[];
}

/** 상자를 위에서부터 놓고, 그 안에 아이콘을 줄지어 놓는다. */
function lay(drafts: Draft[], total: number, { width, head, icon, pitch, pad, gap, indent, digit }: Sizes): Scene {
  const [x, y, shown] = [new Float32Array(total), new Float32Array(total), new Uint8Array(total)];
  const cards: Card[] = [];
  let top = 0;
  for (const { files, ...draft } of drafts) {
    const left = draft.depth * indent;
    const w = Math.max(width - left, pitch * 4);
    const across = Math.max(Math.floor((w - pad * 2 + pitch - icon) / pitch), 1);
    const rows = files.length ? Math.min(Math.ceil(files.length / across), draft.id === ROOT ? ROOT_ROWS : ROWS) : 0;
    // ‘+24’를 적을 자리를 남긴다. 글자가 크거나 수가 길면 더 남긴다.
    const over = files.length - rows * across;
    const note = Math.min(Math.ceil((count(over + pitch).length + 1) * digit / pitch), across);
    const room = over > 0 ? rows * across - note : files.length;
    files.forEach((at, i) => {
      const place = Math.min(i, room);
      x[at] = left + pad + (place % across) * pitch;
      y[at] = top + head + Math.floor(place / across) * pitch;
      shown[at] = i < room ? 1 : 0;
    });
    const h = head + (rows ? rows * pitch - (pitch - icon) + pad : 0);
    cards.push({
      fresh: false, count: null, note: '', kept: null, into: ROOT, ...draft, x: left, y: top, w, h,
      more: files.length - room, moreX: pad + (room % across) * pitch, moreY: head + Math.floor(room / across) * pitch,
    });
    top += h + gap;
  }
  return { width, height: Math.max(top - gap, 0), cards, x, y, shown };
}

/** 폴더의 번호마다, ‘지금’의 그림에서 쓰는 이름표. 정리한 뒤에도 있는 폴더는 그 열쇠고, 안쪽으로 겹쳐 있던 것은 따로 단다. */
function idsOf(facts: Facts, plan: Plan): string[] {
  const used = new Set<string>();
  return plan.homes.map((key, index) => {
    const id = used.has(key) ? `#inner ${facts.look.folders[index]!.path}` : key;
    used.add(key);
    return id;
  });
}

const touches = new WeakMap<Plan, Set<string>>();

/** 무언가 달라지는 폴더와, 거기까지 이어지는 바깥 폴더의 열쇠. 나머지는 한 줄로 모은다. */
function touchedIn(plan: Plan): Set<string> {
  const before = touches.get(plan);
  if (before) return before;
  const places = new Map(plan.places.map((place) => [place.key, place]));
  const keys = new Set<string>([ROOT]);
  const add = (key: string) => {
    for (let at: string | null = key; at !== null && !keys.has(at); at = places.get(at)?.parent ?? null) keys.add(at);
  };
  for (const { key, was, name, gone } of plan.places) if (was === null || gone || was !== name) add(key);
  for (const { item, to } of plan.changes.values()) {
    add(to);
    add(plan.homes[item.file.folder]!);
  }
  touches.set(plan, keys);
  return keys;
}

const parentPath = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** 정리하기 전 */
export function sceneNow(facts: Facts, plan: Plan, sizes: Sizes): Scene {
  const { folders, files } = facts.look;
  const [ids, touched] = [idsOf(facts, plan), touchedIn(plan)];
  const inside: number[][] = folders.map(() => []);
  files.forEach(({ folder }, at) => inside[folder]!.push(at));
  const at = new Map(folders.map(({ path }, index) => [path, index]));
  const children: number[][] = folders.map(() => []);
  folders.forEach(({ path }, index) => index && children[at.get(parentPath(path))!]!.push(index));

  const drafts: Draft[] = [];
  /** 그리지 않는 폴더에 든 파일. ‘그대로 두는 폴더’의 자리에 있다가, 다시 그릴 때 거기에서 나온다. */
  const hidden: number[] = [];
  let rest = 0;
  const hide = (index: number) => {
    hidden.push(...inside[index]!);
    children[index]!.forEach(hide);
  };
  const add = (index: number, depth: number, parent: string | null) => {
    const { path, kept } = folders[index]!;
    if (!touched.has(plan.homes[index]!) || drafts.length >= MOST_CARDS) {
      rest += 1;
      return hide(index);
    }
    const own = inside[index]!;
    const visible = own.filter((file) => !files[file]!.hidden);
    drafts.push({
      id: ids[index]!, key: plan.homes[index]!, kind: 'folder', depth, name: index ? path.slice(path.lastIndexOf('/') + 1).normalize('NFC') : facts.name,
      count: kept ? null : visible.length, kept, into: ids[index]!.startsWith('#') ? plan.homes[index]! : parent ?? ROOT, parent, files: [...visible, ...own.filter((file) => files[file]!.hidden)],
    });
    for (const child of children[index]!.sort((a, b) => compareNames(folders[a]!.path, folders[b]!.path))) add(child, depth + 1, ids[index]!);
  };
  add(0, 0, null);
  return finish(drafts, rest, hidden, [], files.length, sizes);
}

/** 정리한 뒤 */
export function sceneAfter(facts: Facts, plan: Plan, sizes: Sizes): Scene {
  const { files } = facts.look;
  const touched = touchedIn(plan);
  const drafts: Draft[] = [];
  const hidden: number[] = [];
  const placed = new Uint8Array(files.length);
  let rest = 0;
  const depths = new Map<string | null, number>([[null, -1]]);
  const skipped = new Set<string>();
  const take = (place: Place) => place.items.map(({ at }) => at);
  for (const place of treeOf(plan)) {
    if (place.gone) continue;
    const { key, parent, name, was, reason, kept } = place;
    const depth = depths.get(parent)! + 1;
    depths.set(key, depth);
    if (!touched.has(key) || drafts.length >= MOST_CARDS || skipped.has(parent ?? '#')) {
      // 안에 든 폴더까지 따로 세지 않는다.
      if (!skipped.has(parent ?? '#')) rest += 1;
      skipped.add(key);
      hidden.push(...take(place));
      continue;
    }
    drafts.push({ id: key, key, kind: 'folder', depth, name: name.normalize('NFC'), fresh: was === null, count: kept ? null : place.items.length, note: reason, kept, into: parent ?? ROOT, parent, files: take(place) });
  }
  const bin = [...plan.changes.values()].filter(({ same }) => same).map(({ item }) => item.at);
  for (const { files: own } of drafts) for (const at of own) placed[at] = 1;
  for (const at of [...hidden, ...bin]) placed[at] = 1;
  // 숨긴 파일은 그림에 나오지 않지만 폴더를 따라다닌다.
  const homes = new Map(drafts.map((draft) => [draft.key, draft]));
  files.forEach(({ folder }, at) => placed[at] || (homes.get(plan.homes[folder]!)?.files ?? hidden).push(at));
  return finish(drafts, rest, hidden, bin, files.length, sizes);
}

function finish(drafts: Draft[], rest: number, hidden: number[], bin: number[], total: number, sizes: Sizes): Scene {
  const all = [...drafts];
  if (rest) all.push({ id: REST, key: null, kind: 'rest', depth: 1, name: `그대로 두는 폴더 ${count(rest)}개`, parent: ROOT, files: [] });
  if (bin.length) all.push({ id: BIN, key: null, kind: 'bin', depth: 0, name: '휴지통으로', count: bin.length, note: '똑같은 파일', parent: null, files: bin });
  const scene = lay(all, total, sizes);
  // 그리지 않는 파일은 그 줄에 모여 있다. 거기로 들어가고 거기에서 나온다.
  const under = scene.cards.find(({ id }) => id === REST) ?? scene.cards[0]!;
  for (const at of hidden) {
    scene.x[at] = under.x + sizes.pad;
    scene.y[at] = under.y + (sizes.head - sizes.icon) / 2;
  }
  return scene;
}

/** 그 자리에 있는 아이콘의 번호. 없으면 null */
export function iconAt({ x, y, shown }: Scene, { icon, pitch }: Sizes, left: number, top: number): number | null {
  const spare = (pitch - icon) / 2;
  for (let at = 0; at < x.length; at += 1) {
    if (shown[at] && left >= x[at]! - spare && left < x[at]! + icon + spare && top >= y[at]! - spare && top < y[at]! + icon + spare) return at;
  }
  return null;
}
