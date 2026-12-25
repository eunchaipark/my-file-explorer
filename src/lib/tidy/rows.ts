/** 바뀌는 것을 줄로 놓는다. 정리한 뒤의 폴더마다 모으고, 차례는 그림과 같다. */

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
  /** 정리한 뒤의 이름 */
  name: string;
  /** 지금 이름. 그대로면 null */
  was: string | null;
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
  if (same) {
    const kept = plan.changes.get(same.at)?.name ?? same.file.name;
    return { path, isDir: false, at, name: file.name, was: null, note: `${quoted(kept, withAnd)} 똑같음`, out: false };
  }
  const from = moved && file.folder ? [`${quoted(facts.look.folders[file.folder]!.path.replaceAll('/', ' › '), (word) => `${word}에서`)}`] : [];
  const renamed = name !== file.name;
  return { path, isDir: false, at, name, was: renamed ? file.name : null, note: [...(renamed ? why.map((one) => sayWhy(one, item)) : ['이름 그대로']), ...from].join(' · '), out: false };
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
  const add = (section: Section) => section.rows.length > 0 && sections.push(section);

  for (const place of places) {
    const changed = place.items.flatMap((item) => plan.changes.get(item.at) ?? []);
    add({
      key: place.key, place, title: place.parent === null ? facts.name : titleOf(place, at),
      note: place.parent === null ? '이름만 맞춤' : place.was === null ? place.reason : place.name !== place.was ? `${quoted(place.was, (word) => `${word}에서`)} 바꿈` : '',
      rows: changed.map((change) => fileRow(change, plan, facts)),
    });
  }

  const first = new Map<string, number>();
  plan.homes.forEach((key, index) => first.has(key) || first.set(key, index));
  add({
    key: '#folders', place: null, title: '폴더', note: '',
    rows: places.filter(({ was, name, gone }) => was !== null && (gone || name !== was)).map(({ key, name, was, gone, reason }) => ({
      path: look.folders[first.get(key)!]!.path, isDir: true, at: null, name, was: gone ? null : was, note: gone ? '비어 있어서 없앰' : reason, out: false,
    })),
  });
  add({
    key: '#bin', place: null, title: '휴지통으로', note: '내용이 똑같은 것은 하나만 남김',
    rows: [...plan.changes.values()].filter(({ same }) => same).map((change) => fileRow(change, plan, facts)),
  });

  const out = new Set(outs);
  const stays = (path: string, why: keyof typeof LEFT, index: number | null): Row => ({
    path, isDir: index === null, at: index, name: path.slice(path.lastIndexOf('/') + 1), was: null, note: LEFT[why], out: out.has(path),
  });
  const inScope = ({ file }: Item) => file.folder === 0 || plan.scope !== 'here';
  add({
    key: '#left', place: null, title: '그대로 두는 것', note: '',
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
  return sections.map((section) => ({ ...section, rows: section.rows.filter(({ name, was }) => matches(name, wanted) || (was !== null && matches(was, wanted))) }))
    .filter(({ rows }) => rows.length > 0);
}

/** 무엇이 얼마나 바뀌는지. 앞은 큰 줄기이고 뒤는 곁들이는 말이다. 바뀔 것이 없으면 빈 글자 */
export function sayPlan({ changes, places, total, steps }: Plan): [string, string] {
  const all = [...changes.values()];
  const moved = all.filter((change) => change.moved && !change.same);
  const renamed = all.filter(({ item, name, same }) => !same && name !== item.file.name).length;
  const [folders, same] = [new Set(moved.map(({ to }) => to)).size, all.filter((change) => change.same).length];
  const main = moved.length && renamed ? `파일 ${count(total)}개 가운데 ${count(moved.length)}개를 폴더 ${count(folders)}개로 나누고, 이름 ${count(renamed)}개를 맞춥니다`
    : moved.length ? `파일 ${count(total)}개 가운데 ${count(moved.length)}개를 폴더 ${count(folders)}개로 나눕니다`
    : renamed ? `파일 ${count(total)}개 가운데 ${count(renamed)}개의 이름을 맞춥니다` : '';
  const titled = places.filter(({ was, name, gone }) => was !== null && !gone && name !== was && !was.includes(' › ')).length;
  const [lifted, emptied] = [steps.lifted.length, steps.emptied.length];
  const more = [
    same ? [`똑같은 파일 ${count(same)}개는 휴지통으로 `, '보내고', '보냅니다'] : [], titled ? [`폴더 이름 ${count(titled)}개도 `, '고치고', '고칩니다'] : [],
    lifted ? [`겹친 폴더 ${count(lifted)}개는 하나로 `, '줄이고', '줄입니다'] : [], emptied ? [`빈 폴더 ${count(emptied)}개는 `, '없애고', '없앱니다'] : [],
  ].filter((part) => part.length).map(([what, and, end], i, { length }) => `${what}${i < length - 1 ? and : end}`).join(', ');
  return main ? [main, more] : [more, ''];
}

/** 하나도 바꾸지 않는 계획인지 */
export const isIdle = ({ steps }: Plan) => Object.values(steps).every((list: unknown[]) => !list.length);
