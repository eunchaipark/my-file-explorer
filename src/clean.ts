/** 디스크 정리 화면에서 할 수 있는 일. 단축키와 메뉴, 화면이 같은 것을 부른다. */

import { CircleMinus, CirclePlus, Copy, ExternalLink, Eye, FolderOpen, Trash2 } from 'lucide-react';
import * as act from './actions';
import type { CleanItem, CleanKind, Entry } from './bindings/core';
import { headKey, isMark, isOwn, KINDS, ORDER, rowKey, sift, type Group, type Groups } from './lib/clean';
import { menu } from './lib/menu';
import { parentOf } from './lib/paths';
import { hasPreview } from './lib/preview';
import { copyPath, elsewhere, properties } from './menus';
import { cleaningAt, pick, unfoldKind, useClean, type Cleaning } from './state/clean';
import { core, shortPlace } from './state/core';
import { openPreview } from './state/preview';
import { shownList } from './state/shown';
import * as tabs from './state/tabs';
import { openMenu, type At } from './state/ui';

// ── 줄 ────────────────────────────────────────────────────────

const blank = { isDir: false, size: 0, modified: 0, created: 0, hidden: false, system: false, readOnly: false, isLink: false };
const made = new WeakMap<CleanItem, Entry>();

/** 줄을 미리보기와 단축키가 쓰는 모양으로. 같은 것이면 늘 같은 것을 준다. */
export function entryOf(item: CleanItem): Entry {
  let entry = made.get(item);
  if (!entry) {
    const { name, isDir, bytes, modified } = item;
    entry = { ...blank, name, path: rowKey(item), isDir, size: bytes, modified: modified ?? 0, created: modified ?? 0 };
    made.set(item, entry);
  }
  return entry;
}

/** 갈래의 제목도 화살표로 오가는 줄이다. */
export const HEADS = Object.fromEntries(
  ORDER.map((kind) => [kind, { ...blank, name: KINDS[kind].title, path: headKey(kind), isDir: true }]),
) as Record<CleanKind, Entry>;

const folders = new Map<string, string>();
// 정리하던 화면을 닫으면 찾은 것과 함께 잊는다.
useClean.subscribe((all) => void (Object.keys(all).length || folders.clear()));

/** 들어 있는 폴더. 한 폴더에서 많이 나오므로 폴더마다 한 번씩만 알아본다. */
export function folderText({ path }: CleanItem): string {
  if (path === null) return '';
  const folder = path.slice(0, Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')));
  let text = folders.get(folder);
  if (text === undefined) {
    const parent = parentOf(path);
    text = parent === null ? '' : shortPlace(core(), parent);
    folders.set(folder, text);
  }
  return text;
}

const byKey = new WeakMap<Groups, Map<string, CleanItem>>();

function itemAt(groups: Groups, key: string): CleanItem | undefined {
  let all = byKey.get(groups);
  if (!all) byKey.set(groups, (all = new Map(ORDER.flatMap((kind) => groups[kind].items.map((item) => [rowKey(item), item] as const)))));
  return all.get(key);
}

const kindAt = (key: string | null) => ORDER.find((kind) => headKey(kind) === key);
export const cleaningIn = (pane: tabs.Pane): Cleaning | undefined => cleaningAt(useClean.getState(), tabs.cleanOf(pane));
/** 찾는 말로 거르는 중이면, 갈래에서 보이는 것만 */
const seenIn = ({ groups, choice }: Cleaning, kind: CleanKind, query: string): Group => sift(groups[kind], { query, choice, where: folderText });

// ── 고르기 ────────────────────────────────────────────────────

/** 갈래를 통째로 고르거나 뺀다. 거르는 중이면 보이는 것만 */
export function turnKind(pane: tabs.Pane, kind: CleanKind) {
  const cleaning = cleaningIn(pane);
  if (!cleaning) return;
  const seen = seenIn(cleaning, kind, pane.query);
  pick(cleaning.root, seen === cleaning.groups[kind] ? { kinds: [kind] } : { items: seen.items }, seen.state !== true);
}

/** `keys`에 있는 줄을 지울 것에 넣는다. 모두 들어 있으면 뺀다. */
export function turnRows(pane: tabs.Pane, keys: Iterable<string>) {
  const cleaning = cleaningIn(pane);
  if (!cleaning) return;
  const { root, groups } = cleaning;
  const [kinds, items] = [new Set<CleanKind>(), [] as CleanItem[]];
  for (const key of keys) {
    const kind = kindAt(key);
    if (!kind) items.push(...[itemAt(groups, key)].filter((item) => item !== undefined));
    else if (pane.query.trim()) items.push(...seenIn(cleaning, kind, pane.query).items);
    else kinds.add(kind);
  }
  // 제목과 안에 든 줄을 함께 골랐으면 통째로 바꾼다.
  const single = items.filter(({ kind }) => !kinds.has(kind));
  const isAll = [...kinds].every((kind) => groups[kind].state === true) && single.every(({ id, kind }) => groups[kind].picked.has(id));
  pick(root, { kinds: [...kinds], items: single }, !isAll);
}

/** 키보드가 있는 갈래에 보이는 것을 모두 고른다. 접혀 있거나 갈래 밖이면 보이는 줄 모두 */
export function selectKind(pane: tabs.Pane) {
  const entries = shownList(pane.id)?.entries ?? [];
  const rows = entries.filter(({ path }) => kindAt(path) === undefined);
  const near = kindOfRow(pane, pane.cursor);
  const inside = rows.filter(({ path }) => kindOfRow(pane, path) === near);
  const chosen = (inside.length ? inside : rows).map(({ path }) => path);
  tabs.setSelection(pane.id, chosen, chosen.includes(pane.cursor ?? '') ? pane.cursor : (chosen[0] ?? null));
}

/** 이 줄이 든 갈래 */
export function kindOfRow(pane: tabs.Pane, key: string | null): CleanKind | undefined {
  const cleaning = cleaningIn(pane);
  return key === null || !cleaning ? undefined : (kindAt(key) ?? itemAt(cleaning.groups, key)?.kind);
}

// ── 펼치기 ────────────────────────────────────────────────────

/** 갈래를 펼치거나 접는다. 접으면 안에서 골랐던 줄은 갈래가 대신 받는다. */
export function openKind(pane: tabs.Pane, kind: CleanKind, on?: boolean) {
  const cleaning = cleaningIn(pane);
  // 찾는 말로 거르는 동안에는 맞는 것이 든 갈래가 늘 펼쳐져 있다.
  if (!cleaning || pane.query.trim() || !cleaning.groups[kind].items.length) return;
  const next = on ?? !cleaning.open.includes(kind);
  if (!next) {
    const [head, isInside] = [headKey(kind), (key: string) => itemAt(cleaning.groups, key)?.kind === kind];
    const left = [...pane.selected].filter((key) => !isInside(key));
    const goesIn = pane.cursor !== null && isInside(pane.cursor);
    shownList(pane.id)?.comeBack?.([head]);
    if (left.length < pane.selected.size || goesIn) tabs.setSelection(pane.id, left.length ? left : [head], goesIn ? head : pane.cursor);
  }
  unfoldKind(cleaning.root, kind, next);
}

/** 오른쪽 화살표로 펼쳐서 들어가고, 왼쪽 화살표로 올라와서 접는다. */
export function stepKind(pane: tabs.Pane, inward: boolean) {
  const [kind, list] = [kindOfRow(pane, pane.cursor), shownList(pane.id)];
  if (!kind || !list) return;
  const [head, isHead] = [headKey(kind), kindAt(pane.cursor) !== undefined];
  const at = list.entries.findIndex(({ path }) => path === head);
  const first = list.entries[at + 1];
  const isOpen = first !== undefined && kindAt(first.path) === undefined;
  const move = (to: number) => {
    const { path } = list.entries[to]!;
    tabs.setSelection(pane.id, [path], path);
    list.reveal(to);
  };
  if (!isHead) return void (inward || move(at));
  if (inward && isOpen) move(at + 1);
  else openKind(pane, kind, inward);
}

// ── 열기 ──────────────────────────────────────────────────────

const goTo = (path: string) => tabs.openTab(tabs.folder(parentOf(path)!), { select: [path] });

/** 두 번 누르거나 Enter를 쳤다. 내 파일은 열고, 나머지는 들어 있는 폴더로 간다. 설치 파일은 열면 설치가 시작되므로 자리만 보여 준다. */
export function openFinding(pane: tabs.Pane) {
  const [key, cleaning] = [pane.cursor, cleaningIn(pane)];
  const kind = kindAt(key);
  if (kind) return openKind(pane, kind);
  const item = key === null || !cleaning ? undefined : itemAt(cleaning.groups, key);
  if (!item) return;
  if (item.path === null) tabs.go(pane.id, { kind: 'trash' });
  else if (isOwn(item.kind) && !item.isDir && item.kind !== 'installer') void act.openEntry(pane.id, entryOf(item));
  else act.revealIn(pane.id, item.path);
}

/** 고른 내 파일을 크게 미리 본다. */
export const previewFinding = (pane: tabs.Pane) => pane.cursor !== null && !isMark(pane.cursor) && pane.selected.has(pane.cursor) && openPreview();

/** 고른 줄 가운데 내 파일의 경로 */
export const ownPaths = (pane: tabs.Pane) => act.selectedEntries(pane).map(({ path }) => path).filter((path) => !isMark(path));

/** 고른 줄의 메뉴 */
export async function openCleanMenu(pane: tabs.Pane, at: At) {
  const cleaning = cleaningIn(pane);
  if (!cleaning) return;
  const { groups } = cleaning;
  const keys = act.selectedEntries(pane).map(({ path }) => path);
  const items = keys.map((key) => itemAt(groups, key)).filter((item) => item !== undefined);
  const heads = keys.map(kindAt).filter((kind) => kind !== undefined);
  const isPicked = heads.every((kind) => seenIn(cleaning, kind, pane.query).state === true) && items.every(({ id, kind }) => groups[kind].picked.has(id));
  const turn = { label: isPicked ? '지울 것에서 빼기' : '지울 것에 넣기', icon: isPicked ? CircleMinus : CirclePlus, keys: 'Delete', run: () => turnRows(pane, keys) };
  const [one] = items;
  if (heads.length || !one) {
    const [kind] = heads;
    const open = kind !== undefined && cleaning.open.includes(kind);
    return openMenu(at, menu(
      keys.length > 0 && turn,
      heads.length === 1 && !items.length && !pane.query.trim() && groups[kind!].items.length > 0 && {
        label: open ? '접기' : '펼치기', keys: 'Enter', run: () => openKind(pane, kind!, !open),
      },
    ));
  }
  const [alone, own] = [items.length === 1, items.every(({ kind }) => isOwn(kind))];
  const paths = own ? items.map(({ path }) => path!) : [];
  const { path, keep } = one;
  const moves = own && (await elsewhere(paths));
  openMenu(at, menu(
    turn,
    '-',
    alone && own && !one.isDir && one.kind !== 'installer' && { label: '열기', icon: ExternalLink, keys: 'Enter', run: () => openFinding(pane) },
    alone && own && !one.isDir && hasPreview(one) && { label: '크게 미리보기', icon: Eye, keys: 'Space', run: openPreview },
    alone && path !== null && { label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => goTo(path) },
    alone && keep !== null && { label: '남겨 둘 파일 보기', icon: Copy, run: () => goTo(keep) },
    alone && path === null && { label: '휴지통 열기', icon: Trash2, run: () => tabs.openTab({ kind: 'trash' }) },
    '-',
    moves, own && copyPath(paths), own && properties(paths),
  ));
}
