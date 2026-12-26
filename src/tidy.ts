/** 폴더 정리 화면에서 할 수 있는 일. 단축키, 메뉴, 끌어 놓기, 화면이 같은 것을 부른다. */

import {
  CircleMinus, CirclePlus, Eye, FolderInput, FolderOpen, FolderPlus, FolderX, ListChecks, Pencil, RotateCcw, Undo2,
} from 'lucide-react';
import type { Entry, TidyLook } from './bindings/core';
import { count } from './lib/format';
import { FolderIcon } from './lib/icons';
import { menu, type MenuEntry } from './lib/menu';
import { join, parentOf } from './lib/paths';
import { clashIn, isTouched, leaveOut, mergeFolder, nameFile, nameFolder, sendTo, suggestAgain } from './lib/tidy/hand';
import type { Facts, Place, Plan, Target } from './lib/tidy/plan';
import { pathsOf } from './lib/tidy/read';
import { rowsOf, sift, titleOf, treeOf, type Row, type Section } from './lib/tidy/rows';
import { openPreview } from './state/preview';
import { focusList, shownList } from './state/shown';
import * as tabs from './state/tabs';
import { lookTidy, planOf, tidyingAt, useTidy, wishFor, type Tidying } from './state/tidy';
import { openMenu, type At } from './state/ui';

/** 정리하는 폴더에서부터 `/`로 적은 자리를 온전한 경로로 */
const wholePath = (root: string, path: string) => (path ? path.split('/').reduce(join, root) : root);

const made = new WeakMap<TidyLook, { root: string; files: Entry[]; folders: Map<string, Entry> }>();

/** 줄마다의 파일. 미리보기와 단축키가 쓰는 모양이다. */
function entriesIn(root: string, look: TidyLook) {
  let all = made.get(look);
  if (all?.root === root) return all;
  const entry = (path: string, more: Partial<Entry>): Entry => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    return { name, path: wholePath(root, path), isDir: true, size: 0, modified: 0, created: 0, hidden: false, system: false, readOnly: false, isLink: false, ...more };
  };
  const paths = pathsOf(look);
  all = {
    root,
    files: look.files.map(({ size, modified, hidden }, at) => entry(paths[at]!, { isDir: false, size, modified, created: modified, hidden })),
    folders: new Map(look.folders.map(({ path, kept }) => [path, entry(path, { isLink: kept === 'link' })])),
  };
  made.set(look, all);
  return all;
}

/** 지금 보이는 줄. `rows`와 `entries`는 차례가 같다. */
export interface Sheet {
  facts: Facts;
  plan: Plan;
  sections: Section[];
  rows: Row[];
  entries: Entry[];
}

const sheets = new WeakMap<Plan, Sheet & { query: string; turned: readonly string[] }>();

/** 접혀 있어서 줄이 없는지. ‘그대로 두는 것’은 처음부터 접혀 있고, 찾는 동안에는 모두 펼친다. */
export const isShut = ({ key }: Section, turned: readonly string[], query: string) => !query.trim() && (key === '#left') !== turned.includes(key);

export function sheetOf({ root, facts, wish, turned }: Tidying, query: string): Sheet | null {
  if (!facts) return null;
  const plan = planOf(facts, wish);
  const before = sheets.get(plan);
  if (before && before.query === query && before.turned === turned) return before;
  const sections = sift(rowsOf(facts, plan, wish.hand.out), query);
  const rows = sections.flatMap((section) => (isShut(section, turned, query) ? [] : section.rows));
  const { files, folders } = entriesIn(root, facts.look);
  const sheet = { facts, plan, sections, rows, entries: rows.map(({ at, path }) => (at === null ? folders.get(path)! : files[at]!)), query, turned };
  sheets.set(plan, sheet);
  return sheet;
}

const deskOf = (pane: tabs.Pane): { tidying: Tidying; sheet: Sheet } | null => {
  const tidying = tidyingAt(useTidy.getState(), tabs.tidyOf(pane));
  const sheet = tidying && sheetOf(tidying, pane.query);
  return sheet ? { tidying, sheet } : null;
};

/** 묶음을 접거나 편다. */
export const turnSection = (root: string, turned: readonly string[], key: string) =>
  lookTidy(root, { turned: turned.includes(key) ? turned.filter((one) => one !== key) : [...turned, key] });

/** 모두 접어 폴더만 보거나, 다시 펼친다. ‘그대로 두는 것’은 바꾸지 않는다. */
export const turnAll = (root: string, { sections }: Sheet, turned: readonly string[], shut: boolean) =>
  lookTidy(root, { turned: [...(shut ? sections.map(({ key }) => key).filter((key) => key !== '#left') : []), ...turned.filter((key) => key === '#left')] });

/** 고른 줄 */
const chosenRows = (pane: tabs.Pane, { rows, entries }: Sheet): Row[] => rows.filter((_, i) => pane.selected.has(entries[i]!.path));

// ── 손으로 고치기 ─────────────────────────────────────────────

/** 손댈 수 없는 것. 바로 가기와 코드도 직접 옮기거나 이름을 정할 수는 있다. */
const isFixed = ({ facts }: Sheet, { at, path }: Row) => at === null && facts.look.folders.find((folder) => folder.path === path)!.kept !== null;

const keyAt = ({ facts, plan }: Sheet, path: string) => plan.homes[facts.look.folders.findIndex((folder) => folder.path === path)]!;
const placeAt = ({ plan }: Sheet, key: string) => plan.places.find((place) => place.key === key);
const pathAt = ({ facts, plan }: Sheet, key: string) => facts.look.folders[plan.homes.indexOf(key)]?.path;

/** 줄의 이름을 정한다. 빈 글자면 처음 제안으로 돌아간다. */
export function nameRow(root: string, sheet: Sheet, row: Row, name: string) {
  const key = row.at === null ? keyAt(sheet, row.path) : row.path;
  wishFor(root, (wish) => (!name ? suggestAgain(wish, [key]) : row.at === null ? nameFolder(wish, key, name) : nameFile(wish, key, name)));
}

/** 줄에 그 이름을 쓸 수 없으면 그 까닭. 파일은 이름이 겹치면 번호가 붙는다. */
export const clashAt = (sheet: Sheet, row: Row, name: string) => (row.at === null ? clashIn(sheet.plan.places, keyAt(sheet, row.path), name) : null);

export const namePlace = (root: string, key: string, name: string) => wishFor(root, (wish) => (name ? nameFolder(wish, key, name) : suggestAgain(wish, [key])));

/** 고른 것 가운데 키보드가 있는 줄의 이름을 고치기 시작한다. */
export function editRow(pane: tabs.Pane, path = pane.cursor) {
  const desk = deskOf(pane);
  const at = desk?.sheet.entries.findIndex((entry) => entry.path === path) ?? -1;
  const row = desk?.sheet.rows[at];
  if (!desk || !row || isFixed(desk.sheet, row)) return;
  lookTidy(desk.tidying.root, { editing: { path: row.path } });
  shownList(pane.id)?.reveal(at);
}

/** 고른 것을 정리에서 뺀다. 모두 빼 둔 것이면 다시 넣는다. */
export function leaveRows(pane: tabs.Pane) {
  const desk = deskOf(pane);
  if (!desk) return;
  const rows = chosenRows(pane, desk.sheet).filter((row) => !isFixed(desk.sheet, row));
  if (!rows.length) return;
  const paths = rows.map(({ path }) => path);
  wishFor(desk.tidying.root, (wish) => (rows.every(({ out }) => out) ? suggestAgain(wish, paths) : leaveOut(wish, paths)));
}

const targetOf = ({ key, name, parent }: Place): Target => ({ key, name, parent: parent ?? '' });

/** 파일을 정리한 뒤의 그 폴더로 보낸다. */
export function sendRows(root: string, paths: string[], key: string) {
  const tidying = tidyingAt(useTidy.getState(), root);
  const place = tidying?.facts && planOf(tidying.facts, tidying.wish).places.find((one) => one.key === key);
  if (place) wishFor(root, (wish) => sendTo(wish, paths, targetOf(place)));
}

/** 새 폴더를 만들어 보내고, 바로 이름을 적게 한다. */
function sendToNew(root: string, { plan }: Sheet, paths: string[]) {
  const names = new Set(plan.places.map(({ name }) => name));
  const key = `+hand:${Date.now().toString(36)}`;
  let name = '새 폴더';
  for (let turn = 2; names.has(name); turn += 1) name = `새 폴더 ${turn}`;
  wishFor(root, (wish) => sendTo(wish, paths, { key, name, parent: '' }));
  lookTidy(root, { editing: { key } });
}

// ── 메뉴 ──────────────────────────────────────────────────────

function placesFor({ facts, plan }: Sheet, run: (place: Place) => void, fits: (place: Place) => boolean = () => true): MenuEntry[] {
  const at = new Map(plan.places.map((place) => [place.key, place]));
  return treeOf(plan).filter((place) => !place.kept && !place.gone && fits(place)).map((place) => ({
    label: place.parent === null ? `${facts.name} 바로 아래` : titleOf(place, at), icon: FolderIcon, run: () => run(place),
  }));
}

/** 고른 줄의 메뉴 */
export function openRowMenu(pane: tabs.Pane, at: At) {
  const desk = deskOf(pane);
  if (!desk) return;
  const { tidying: { root, wish }, sheet } = desk;
  const rows = chosenRows(pane, sheet).filter((row) => !isFixed(sheet, row));
  const [first] = rows;
  if (!first) return;
  const files = rows.filter((row) => row.at !== null);
  const paths = files.map(({ path }) => path);
  const renamed = files.filter(({ name, was }) => name !== null && name !== was);
  const keys = rows.map((row) => (row.at === null ? keyAt(sheet, row.path) : row.path));
  const whole = wholePath(root, first.path);
  openMenu(at, menu(
    rows.length === 1 && { label: '이름 고치기', icon: Pencil, keys: 'F2', run: () => editRow(pane, whole) },
    renamed.length > 0 && {
      label: '원래 이름 그대로', icon: Undo2, run: () => wishFor(root, (now) => renamed.reduce((next, { path, was }) => nameFile(next, path, was), now)),
    },
    files.length > 0 && {
      label: '다른 폴더로', icon: FolderInput, folders: true,
      items: [
        ...placesFor(sheet, (place) => wishFor(root, (now) => sendTo(now, paths, targetOf(place)))), '-',
        { label: '새 폴더', icon: FolderPlus, run: () => sendToNew(root, sheet, paths) },
      ],
    },
    rows.every(({ out }) => out) ? { label: '다시 정리에 넣기', icon: CirclePlus, keys: 'Delete', run: () => leaveRows(pane) }
      : { label: '정리에서 빼기', icon: CircleMinus, keys: 'Delete', run: () => leaveRows(pane) },
    keys.some((key) => isTouched(wish, key)) && { label: '처음 제안으로', icon: RotateCcw, run: () => wishFor(root, (now) => suggestAgain(now, keys)) },
    '-',
    rows.length === 1 && first.at !== null && { label: '크게 미리보기', icon: Eye, keys: 'Space', run: openPreview },
    { label: '들어 있는 폴더 열기', icon: FolderOpen, run: () => tabs.openTab(tabs.folder(parentOf(whole)!), { select: [whole] }) },
  ));
}

/** 정리한 뒤의 폴더에 든 줄을 모두 고른다. */
function pickPlace(pane: tabs.Pane, sheet: Sheet, key: string) {
  const { sections, rows, entries } = sheet;
  const wanted = new Set(sections.find((section) => section.key === key)?.rows.map(({ path }) => path));
  const paths = entries.filter((_, i) => wanted.has(rows[i]!.path)).map(({ path }) => path);
  tabs.setSelection(pane.id, paths, paths[0]);
  focusList();
}

/** 폴더 상자의 메뉴 */
export function openPlaceMenu(pane: tabs.Pane, key: string, at: At) {
  const desk = deskOf(pane);
  const place = desk && placeAt(desk.sheet, key);
  if (!place) return;
  const { tidying: { root, wish }, sheet } = desk;
  const [path, isRoot, fresh] = [pathAt(sheet, key), place.parent === null, place.was === null];
  const inside = sheet.sections.find((section) => section.key === key)?.rows.length ?? 0;
  const isUnder = (one: Place | undefined): boolean => one !== undefined && (one.key === key || isUnder(placeAt(sheet, one.parent ?? '#')));
  const changes = place.gone || (place.was !== null && place.was !== place.name);
  openMenu(at, menu(
    !isRoot && !place.kept && !place.gone && { label: '이름 바꾸기', icon: Pencil, run: () => lookTidy(root, { editing: { key } }) },
    fresh && {
      label: '다른 폴더에 합치기', icon: FolderInput, folders: true,
      items: placesFor(sheet, (into) => wishFor(root, (now) => mergeFolder(now, key, into.key)), (one) => one.parent !== null && !isUnder(one)),
    },
    fresh && { label: '이 폴더 만들지 않기', icon: FolderX, run: () => wishFor(root, (now) => mergeFolder(now, key, '')) },
    path !== undefined && changes && { label: '이 폴더는 그대로 두기', icon: CircleMinus, run: () => wishFor(root, (now) => leaveOut(suggestAgain(now, [key]), [path])) },
    [key, path ?? key].some((one) => isTouched(wish, one)) && {
      label: '처음 제안으로', icon: RotateCcw, run: () => wishFor(root, (now) => suggestAgain(now, [key, path ?? key])),
    },
    '-',
    inside > 0 && { label: `바뀌는 ${count(inside)}개 모두 고르기`, icon: ListChecks, run: () => pickPlace(pane, sheet, key) },
    path !== undefined && !isRoot && { label: '새 탭으로 열기', icon: FolderOpen, run: () => tabs.openTab(tabs.folder(wholePath(root, path))) },
  ));
}
