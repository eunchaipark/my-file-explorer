/** 이름으로 가기에 나오는 것. 갈 수 있는 곳과 할 수 있는 일을 모아 같은 모양으로 만듦 */

import { Check, FolderOpen, House, Network, Search, SquareChevronRight, Trash2 } from 'lucide-react';
import { openTyped } from './actions';
import type { VisitedFolder } from './bindings/core';
import { host } from './lib/host';
import type { Icon } from './lib/icons';
import type { Findable } from './lib/jump';
import { diskIcon, folderKind, knownIcon, locationIcon } from './lib/kinds';
import type { MenuEntry, MenuItem } from './lib/menu';
import { crumbs, nameOf, parentOf, pathKey } from './lib/paths';
import { commands } from './menus';
import { core } from './state/core';
import { closePreview } from './state/preview';
import { activePane, activeTab, activateTab, folder, go, HOME, lately, openSearch, openTab, placeOf, searchDeep, setQuery, TRASH, useTabs, type Place } from './state/tabs';
import { notify, report } from './state/ui';

export interface Goal extends Findable {
  key: string;
  icon: Icon;
  /** 흐리게 적는 말. 폴더면 들어 있는 곳이고, 명령이면 단축키나 그 일을 할 파일 */
  note: string;
  /** 오른쪽 끝에 적는, 어디에서 온 것인지 */
  source: string;
  /** 마지막으로 다녀온 때 */
  last: number;
  path?: string;
  /** `aside`면 새 탭에 열기 */
  run: (aside: boolean) => void;
}

const HERE = '보고 있는 곳';

let visited: VisitedFolder[] = [];
/** 이 창에서 보던 폴더 가운데 그사이에 없어진 것 */
let gone = new Set<string>();

/** 연 폴더의 기록을 다시 읽음. 잠든 디스크 때문에 늦기도 해서 그동안 앞서 읽은 것을 씀 */
export async function askVisited() {
  const shown = [...lately()];
  const found = await host.visitedFolders(shown).catch(() => null);
  if (!found) return;
  visited = found;
  const there = new Set(found.map(({ path }) => pathKey(path)));
  gone = new Set(shown.map(pathKey).filter((key) => !there.has(key)));
}

type Look = Pick<Goal, 'name' | 'icon'>;

/** 이름이나 아이콘이 따로 있는 폴더. 폴더마다 찾아보면 많을 때 느려서 한 번에 모음 */
function landmarks(): Map<string, Look> {
  const { known, locations, disks, connections, favorites } = core();
  const found = new Map<string, Look>();
  const line = (path: string) => folderKind(path).line;
  for (const { path, name } of known) found.set(pathKey(path), { name, icon: knownIcon(name) });
  for (const item of locations) found.set(pathKey(item.path), { name: item.name, icon: locationIcon(item) });
  for (const item of disks) found.set(pathKey(item.path), { name: item.name, icon: diskIcon(item) });
  for (const { path, name } of connections) found.set(pathKey(path), { name, icon: Network });
  // 즐겨찾기에서 부르는 이름이 먼저
  for (const { path, name } of favorites) found.set(pathKey(path), { name, icon: found.get(pathKey(path))?.icon ?? line(path) });
  return found;
}

const lookOf = (marks: Map<string, Look>, path: string): Look =>
  marks.get(pathKey(path)) ?? { name: nameOf(path).normalize('NFC'), icon: folderKind(path).line };

const keyOf = (place: Place) => ('path' in place ? pathKey(place.path) : place.kind);

/** 갈 수 있는 곳. 여러 군데에 나오는 폴더는 먼저 나온 것 하나만 남김 */
export function placesToGo(): Goal[] {
  const { favorites, connections, disks, known, locations } = core();
  const marks = landmarks();
  const here = activePane();
  const goals = new Map<string, Goal>();
  const add = (place: Place, source: string, show = () => go(here.id, place)): Goal => {
    const key = keyOf(place);
    const before = goals.get(key);
    if (before) return before;
    const goal: Goal = {
      ...(place.kind === 'home' ? { name: '홈', icon: House } : { name: '휴지통', icon: Trash2 }),
      key, source, note: '', also: [], over: [], count: 0, last: 0, run: (aside) => void (aside ? openTab(place) : show()),
    };
    if ('path' in place) {
      const { path } = place;
      const real = nameOf(path).normalize('NFC');
      Object.assign(goal, lookOf(marks, path), { path, note: parentOf(path) ?? path });
      if (goal.name !== real) goal.also.push(real);
      // 낱말을 띄어 적었을 때만 쓰므로 그때 알아봄
      let over: string[] | undefined;
      const above = () => crumbs(path).slice(0, -1).flatMap((crumb) => [lookOf(marks, crumb.path).name, crumb.name]);
      Object.defineProperty(goal, 'over', { get: () => (over ??= above()) });
    }
    goals.set(key, goal);
    return goal;
  };
  const now = add(placeOf(here), HERE);
  const { tabs, panes } = useTabs.getState();
  for (const tab of [activeTab(), ...tabs]) {
    add(placeOf(panes[tab.focus]!), '열린 탭', () => {
      activateTab(tab.id);
      closePreview();
    });
  }
  for (const { path } of favorites.filter((favorite) => favorite.isDir)) add(folder(path), '즐겨찾기');
  for (const { path } of connections) add(folder(path), '연결');
  for (const { path } of [...disks.filter((disk) => disk.ready), ...known, ...locations]) add(folder(path), '위치');
  add(HOME, '위치');
  add(TRASH, '위치');
  for (const { path, count, last } of visited) Object.assign(add(folder(path), '최근 폴더'), { count, last });
  // 이 창에서 방금 보던 것이 다른 창에서 연 것보다 먼저
  lately().filter((path) => !gone.has(pathKey(path))).forEach((path, i) => {
    add(folder(path), '최근 폴더').last = Number.MAX_SAFE_INTEGER - i;
  });
  // 지금 있는 곳으로 가려는 일은 드물어, 비슷하게 맞으면 맨 뒤에 둠
  goals.delete(now.key);
  return [...goals.values(), now];
}

/** 아무것도 적지 않았을 때. 방금 다녀온 곳부터 나오고, 그 뒤에 즐겨찾기와 위치가 이어짐 */
export const recentFirst = (goals: Goal[]): Goal[] => goals.filter(({ source }) => source !== HERE).sort((a, b) => b.last - a.last);

/** 메뉴 안의 메뉴까지 펼침 */
function* everyItem(entries: MenuEntry[], over: MenuItem[] = []): Generator<{ item: MenuItem; over: MenuItem[] }> {
  for (const entry of entries) {
    if (entry === '-' || 'title' in entry) continue;
    if ('row' in entry) yield* everyItem(entry.row, over);
    else if (entry.disabled) continue;
    else if (entry.items) yield* everyItem(entry.items, [...over, entry]);
    else if (entry.run) yield { item: entry, over };
  }
}

/** 지금 할 수 있는 일. ‘정렬’ 안의 ‘이름’은 ‘정렬: 이름’으로, ‘탭’ 안의 ‘새 탭’은 그대로 적음 */
export async function thingsToDo(): Promise<Goal[]> {
  const goals = new Map<string, Goal>();
  const byKeys = new Map<string, Goal>();
  for (const { on, entries } of await commands()) {
    for (const { item: { label, icon, keys, checked, run, also = [] }, over } of everyItem(entries)) {
      const parent = over.at(-1);
      const name = parent && !parent.drawer && !label.includes(parent.label) ? `${parent.label}: ${label}` : label;
      const key = `command ${on} ${name}`;
      // 메뉴 두 곳에 함께 있는 것은 한 번만 나옴. 단축키가 같으면 이름이 달라도 같은 일
      const same = goals.get(key) ?? byKeys.get(`${on} ${keys}`);
      if (same) {
        if (same.name !== name) same.also = [...same.also, name];
        continue;
      }
      const goal: Goal = {
        key, name, verb: parent?.folders ? parent.label : undefined, also, over: over.map((item) => item.label),
        icon: checked ? Check : (icon ?? parent?.icon ?? over[0]?.icon ?? SquareChevronRight),
        note: on || (keys ?? ''), source: '명령', count: 0, last: 0, run: () => run!(),
      };
      goals.set(key, goal);
      if (keys) byKeys.set(`${on} ${keys}`, goal);
    }
  }
  return [...goals.values()];
}

const PLAIN = { note: '', source: '', also: [], over: [], count: 0, last: 0 };

/** 적는 중인 경로에 이어질 폴더와, 적은 그대로 여는 줄 */
export async function typedPaths(text: string): Promise<Goal[]> {
  const found = await host.complete(text).catch(() => []);
  const marks = landmarks();
  const goals = found.map((path): Goal => ({
    ...PLAIN, ...lookOf(marks, path), key: pathKey(path), path, note: parentOf(path) ?? '', source: '폴더',
    run: (aside) => void (aside ? openTab(folder(path)) : go(activePane().id, folder(path))),
  }));
  const typed: Goal = {
    ...PLAIN, key: 'typed', name: text, icon: FolderOpen, source: '적은 경로',
    run: () => void openTyped(activePane().id, text, () => true).then((problem) => {
      const { url } = problem ?? {};
      if (problem) notify(problem.text, url === undefined ? undefined : { label: '브라우저에서 열기', run: () => void host.openWebsite(url).catch(report) });
    }).catch(report),
  };
  // 폴더 이름까지 다 적었으면 그 폴더가 먼저
  return /[\\/]$/.test(text) ? [typed, ...goals] : [...goals, typed];
}

/** 파일을 찾는 것이면 보고 있는 곳이나 컴퓨터 전체에서 찾음 */
export function searchesFor(text: string): Goal[] {
  const pane = activePane();
  const { kind } = placeOf(pane);
  const where = { folder: '이 폴더에서', home: '컴퓨터 전체에서', trash: '휴지통에서', network: '이 목록에서' }[kind];
  const search = (key: string, where: string, everywhere: boolean): Goal => ({
    ...PLAIN, key, name: `${where} ‘${text}’ 찾기`, icon: Search,
    run: () => {
      setQuery(pane.id, text);
      searchDeep(pane.id, everywhere);
    },
  });
  return [search('search', where, false), ...(kind === 'home' ? [] : [search('everywhere', '컴퓨터 전체에서', true)])];
}

/** 저장해 둔 검색 */
export const savedSearches = (): Goal[] => core().searches.saved.map((saved) => ({
  ...PLAIN, key: `search ${saved.id}`, name: saved.name, icon: Search, source: '저장한 검색',
  note: saved.root === null ? '컴퓨터 전체' : lookOf(landmarks(), saved.root).name,
  also: saved.name === saved.text ? [] : [saved.text],
  run: (aside) => {
    if (aside) openTab(saved.root === null ? HOME : folder(saved.root));
    openSearch(activePane().id, saved);
  },
}));
