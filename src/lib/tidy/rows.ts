/** 바뀌는 것을 줄로 놓는다. 한 줄이 파일 하나이고, 정리한 뒤에 들어갈 폴더마다 모은다. */

import type { KeptFolder } from '../../bindings/core';
import { count, quoted, withAnd } from '../format';
import { matches } from '../hangul';
import { compareNames } from '../sort';
import type { Item, Left } from './items';
import type { Change, Facts, Place, Plan } from './plan';
import { pathsOf } from './read';
import type { Why } from './rename';

export interface Row {
  /** 정리하는 폴더에서부터의 지금 자리 */
  path: string;
  isDir: boolean;
  /** 파일의 번호. 폴더면 null */
  at: number | null;
  /** 지금 이름 */
  was: string;
  /** 다른 폴더로 가는 것이면 지금 든 하위 폴더. ‘여행 › 2025’ */
  from: string;
  /** 정리한 뒤의 이름. 없어지거나 그대로 두는 것이면 null */
  name: string | null;
  /** 까닭 */
  note: string;
  /** 바뀌지 않는 것이면, 다시 정리에 넣을 수 있는 것인지 */
  out: boolean;
}

export interface Section {
  /** 갈 폴더의 열쇠이거나, 폴더(`#folders`), 휴지통(`#bin`), 그대로 두는 것(`#left`) */
  key: string;
  place: Place | null;
  title: string;
  /** 이름이 바뀌는 폴더면 지금 이름 */
  was: string | null;
  /** 왜 여기에 모았는지 */
  note: string;
  rows: Row[];
}

const inOrder = new WeakMap<Plan, Place[]>();

/** 정리한 뒤의 폴더를 이름순으로. 폴더 바로 다음에 그 안의 폴더가 온다. */
export function treeOf(plan: Plan): Place[] {
  const before = inOrder.get(plan);
  if (before) return before;
  const inside = new Map<string | null, Place[]>();
  for (const place of plan.places) {
    const list = inside.get(place.parent);
    if (list) list.push(place);
    else inside.set(place.parent, [place]);
  }
  const list: Place[] = [];
  const add = (place: Place) => {
    list.push(place);
    for (const one of (inside.get(place.key) ?? []).sort((a, b) => compareNames(a.name, b.name))) add(one);
  };
  for (const root of inside.get(null) ?? []) add(root);
  inOrder.set(plan, list);
  return list;
}

const WHY: Record<Exclude<Why, 'camera' | 'title' | 'date'>, string> = {
  gap: '띄어쓰기', version: '판 번호로', copy: '복사본 표시를 뗌', mend: '깨진 글자', same: '똑같은 파일', empty: '비어 있음', nested: '겹친 폴더', vague: '뜻 없는 이름',
  twin: '같은 이름이 여럿', swap: '부탁한 말로', hand: '직접 고침',
};
const MADE = { photo: '찍은 때로', chat: '받은 때로', capture: '캡처한 때로', record: '녹화한 때로', scan: '스캔한 때로' };

function sayWhy(why: Why, { name, titled }: Item): string {
  switch (why) {
    case 'camera': return MADE[name.made?.by ?? 'photo'];
    case 'title': return titled ? '문서의 첫 줄에서' : '뜻 없는 이름';
    case 'date': return name.day ? '날짜 모양' : '날짜를 붙임';
    default: return WHY[why];
  }
}

const LEFT: Record<Left | KeptFolder | 'out' | 'asked' | 'fine', string> = {
  out: '빼 둠', asked: '부탁한 대로 둠', shortcut: '바로 가기', code: '프로그램이나 코드가 쓰는 파일', partial: '받는 중이거나 열려 있음', hidden: '숨긴 파일',
  project: '프로젝트', program: '프로그램이 쓰는 폴더', web: '웹 페이지의 그림이 든 폴더', link: '다른 곳으로 이어진 폴더', place: 'Windows가 정해 둔 폴더', unread: '열 수 없는 폴더',
  fine: '이미 가지런함',
};

/** 폴더에서 정리한 뒤의 이름을 이어 적은 것. ‘여행 › 2025’ */
export function titleOf(place: Place, at: ReadonlyMap<string, Place>): string {
  const names = [place.name];
  for (let up = at.get(place.parent ?? ''); up && up.parent !== null; up = at.get(up.parent)) names.unshift(up.name);
  return names.join(' › ');
}

function fileRow(change: Change, plan: Plan, facts: Facts): Row {
  const { item, path, same, name, moved, why } = change;
  const { file, at } = item;
  const row = { path, isDir: false, at, was: file.name, from: '', out: false };
  if (same) return { ...row, name: null, note: `${quoted(plan.changes.get(same.at)?.name ?? same.file.name, withAnd)} 똑같음` };
  const from = moved ? facts.look.folders[file.folder]!.path.replaceAll('/', ' › ') : '';
  return { ...row, from, name, note: name === file.name ? '' : why.map((one) => sayWhy(one, item)).join(' · ') };
}

const inRows = new WeakMap<Plan, Section[]>();

/** `outs`는 손으로 빼 둔 파일과 폴더 */
export function rowsOf(facts: Facts, plan: Plan, outs: readonly string[]): Section[] {
  let sections = inRows.get(plan);
  if (!sections) inRows.set(plan, (sections = listOf(facts, plan, outs)));
  return sections;
}

function listOf(facts: Facts, plan: Plan, outs: readonly string[]): Section[] {
  const { look } = facts;
  const paths = pathsOf(look);
  const places = treeOf(plan);
  const at = new Map(places.map((place) => [place.key, place]));
  const sections: Section[] = [];
  const add = (section: Omit<Section, 'was' | 'note'> & Partial<Section>) => section.rows.length > 0 && sections.push({ was: null, note: '', ...section });

  // 어디로 가는지가 먼저 궁금하므로, 자리는 그대로이고 이름만 바뀌는 것은 탐색기에서처럼 폴더 다음에 놓는다.
  for (const place of [...places.filter(({ parent }) => parent !== null), ...places.filter(({ parent }) => parent === null)]) {
    const changes = place.items.flatMap((item) => plan.changes.get(item.at) ?? []);
    const isRoot = place.parent === null;
    const moves = changes.some(({ moved }) => moved);
    add({
      key: place.key, place, title: isRoot ? facts.name : titleOf(place, at), was: isRoot || place.was === place.name ? null : place.was,
      note: place.was === null ? place.reason : !moves ? '이름만 맞춤' : isRoot ? '하위 폴더에서 꺼냄' : '있던 폴더로', rows: changes.map((change) => fileRow(change, plan, facts)),
    });
  }

  const first = new Map<string, number>();
  plan.homes.forEach((key, index) => first.has(key) || first.set(key, index));
  add({
    key: '#folders', place: null, title: '바뀌는 폴더',
    rows: places.flatMap(({ key, name, was, gone, reason }) => (was === null || (!gone && name === was) ? [] : [{
      path: look.folders[first.get(key)!]!.path, isDir: true, at: null, was, from: '', name: gone ? null : name, note: gone ? '비어 있어서 없앰' : reason, out: false,
    }])),
  });
  add({
    key: '#bin', place: null, title: '휴지통으로', note: '내용이 똑같은 파일',
    rows: [...plan.changes.values()].filter(({ same }) => same).map((change) => fileRow(change, plan, facts)),
  });

  const out = new Set(outs);
  const stays = (path: string, why: keyof typeof LEFT, index: number | null): Row => ({
    path, isDir: index === null, at: index, was: path.slice(path.lastIndexOf('/') + 1), from: '', name: null, note: LEFT[why], out: out.has(path),
  });
  const inScope = ({ file }: Item) => file.folder === 0 || plan.scope !== 'here';
  add({
    key: '#left', place: null, title: '그대로 두는 것',
    rows: [
      ...look.folders.flatMap(({ path, kept }) => (out.has(path) ? [stays(path, 'out', null)] : kept ? [stays(path, kept, null)] : [])),
      ...plan.items.filter((item) => !plan.changes.has(item.at) && (inScope(item) || out.has(paths[item.at]!))).map((item) => {
        const path = paths[item.at]!;
        return stays(path, out.has(path) ? 'out' : item.left ?? (plan.outside.has(item.at) ? 'asked' : 'fine'), item.at);
      }).sort((a, b) => Number(b.out) - Number(a.out) || Number(a.note === LEFT.fine) - Number(b.note === LEFT.fine)),
    ],
  });
  return sections;
}

/** 옛 이름이나 새 이름에 그 말이 든 줄만 */
export function sift(sections: Section[], query: string): Section[] {
  const wanted = query.trim();
  if (!wanted) return sections;
  return sections.map((section) => ({ ...section, rows: section.rows.filter(({ name, was }) => matches(was, wanted) || (name !== null && matches(name, wanted))) }))
    .filter(({ rows }) => rows.length > 0);
}

/** 무엇이 얼마나 바뀌는지 가장 큰 것만 짧게. 나머지는 목록에 있다. 바뀔 것이 없으면 비어 있다. */
export function sayPlan({ changes, places, steps }: Plan): string[] {
  const all = [...changes.values()];
  const moved = all.filter((change) => change.moved && !change.same).length;
  const renamed = all.filter(({ item, name, same }) => !same && name !== item.file.name).length;
  if (moved || renamed) return [moved ? `파일 ${count(moved)}개 이동` : '', renamed ? `이름 ${count(renamed)}개 변경` : ''].filter(Boolean);
  const same = all.filter((change) => change.same).length;
  if (same) return [`똑같은 파일 ${count(same)}개를 휴지통으로`];
  const titled = places.filter(({ was, name, gone }) => was !== null && !gone && name !== was && !was.includes(' › ')).length;
  if (titled) return [`폴더 이름 ${count(titled)}개 변경`];
  const [lifted, emptied] = [steps.lifted.length, steps.emptied.length];
  return lifted ? [`겹친 폴더 ${count(lifted)}개 합침`] : emptied ? [`빈 폴더 ${count(emptied)}개 삭제`] : [];
}

/** 하나도 바꾸지 않는 계획인지 */
export const isIdle = ({ steps }: Plan) => Object.values(steps).every((list: unknown[]) => !list.length);
