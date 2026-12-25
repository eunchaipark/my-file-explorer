/** 파일마다 들어갈 폴더를 정한다. 있던 폴더를 먼저 쓰고, 모자란 것만 새로 만든다. */

import { writeDay, type Day } from './dates';
import { gather, matcherOf, type Item, type Spot } from './items';
import type { Style } from './names';
import { commonOf, groupName, isCommon, keyOf, speaksOf, spelledIn, topicsOf, useName, type Group, type Use } from './topics';

/** `date`는 파일이 몇 달에 걸쳐 있는지 보고 달이나 해를 고른다. */
export type Split = 'auto' | 'kind' | 'date' | 'month' | 'year' | 'keep';

export const isByDate = (split: Split): split is 'date' | 'month' | 'year' => split === 'date' || split === 'month' || split === 'year';

/** 새로 만들 폴더. 열쇠는 `+`로 시작하고, 규칙을 바꿔도 같은 폴더면 같다. */
export interface Fresh {
  key: string;
  name: string;
  parent: string;
  reason: string;
}

/** `what`에 맞는 것을 `folder`로 모아 달라는 부탁 */
export interface Collect {
  what: string;
  folder: string;
  /** 그 폴더 안에서 달이나 해로 나눈다. */
  by?: 'month' | 'year';
}

interface Asked {
  split: Split;
  collects: Collect[];
  style: Style;
  /** 이 폴더의 이름에 든 말. 나누는 데 쓰지 않는다. */
  own: Set<string>;
  /** 이 파일의 날짜로 볼 것 */
  dayOf: (item: Item) => Day;
  /** 폴더 안에 있던 폴더들 */
  inside: (path: string) => Spot[];
}

const REASONS: Record<Group, string> = {
  image: '사진과 그림', capture: '화면을 캡처한 것', video: '동영상', music: '음악과 녹음', document: '문서와 표', archive: '압축 파일', setup: '설치 파일과 프로그램', font: '글꼴', design: '디자인과 도면',
};

/** 새로 만드는 폴더가 이보다 많으면 폴더 목록이 또 하나의 어질러진 곳이 된다. */
const MOST = 12;
/** 거의 다 같은 종류면 이 폴더가 곧 그 종류의 폴더다. */
const NEARLY_ALL = 0.8;
/** 사진이 이보다 많고 여러 달에 걸쳐 있으면 달마다 나눈다. */
const MANY = 60;

/** 달마다 두 개는 들어야 달로 나눈다. 두 해가 넘으면 해로 나눈다. */
export function unitOf(items: Item[], dayOf: Asked['dayOf']): 'month' | 'year' {
  const months = new Set(items.map((item) => monthOf(dayOf(item)))).size;
  return months <= 24 && items.length >= months * 2 ? 'month' : 'year';
}

const monthOf = ({ year, month }: Day) => `${year}-${String(month).padStart(2, '0')}`;

/** 카메라와 메신저가 지은 이름, 만든 회사가 지은 이름에는 무엇에 관한 것인지가 적혀 있지 않다. */
const telling = ({ name, group }: Item) => !name.made && !name.blank && group !== 'setup' && group !== 'font';

/** 달이나 연도로 나눠 온 곳이면 그 모양. 반이 넘고 둘은 되어야 한다. */
function habitOf(spots: Spot[]): Spot['day'] {
  const dated = spots.filter(({ day }) => day);
  return dated.length > 1 && dated.length * 2 >= spots.length ? dated[0]!.day : null;
}

export function place(items: Item[], spots: Spot[], { split, collects, style, own, dayOf, inside }: Asked): { to: Map<Item, string>; fresh: Fresh[] } {
  const to = new Map<Item, string>();
  const fresh = new Map<string, Fresh>();
  const rest = new Set(items.filter((item) => !item.lead));
  const total = rest.size;
  const put = (members: Iterable<Item>, key: string) => {
    for (const item of members) {
      to.set(item, key);
      rest.delete(item);
    }
  };
  const make = (key: string, name: string, reason: string, parent = '') => {
    if (!fresh.has(key)) fresh.set(key, { key, name, parent, reason });
    return key;
  };
  /** 같은 뜻의 폴더가 여럿이면 앞에 있는 것. 부르는 쪽에서 많이 든 것부터 넘겨준다. */
  const spotOf = (test: (spot: Spot) => boolean, among = spots) => among.find((spot) => !spot.vague && test(spot))?.path;

  const byDate = (members: Item[], unit: 'month' | 'year', shape = style.shape, parent = '') => {
    const among = parent ? inside(parent) : spots;
    for (const item of members) {
      const day = dayOf(item);
      const month = unit === 'month' ? day.month : 0;
      const known = spotOf((spot) => spot.day?.year === day.year && spot.day.month === month, among);
      const name = month ? writeDay({ year: day.year, month }, shape) : `${day.year}${shape === 'korean' ? '년' : ''}`;
      const key = month ? monthOf(day) : String(day.year);
      // 이름이 곧 날짜라서 까닭을 덧붙이지 않는다.
      put([item], known ?? make(`${parent}+${key}`, name, '', parent));
    }
  };
  const byHabit = (members: Item[], habit: NonNullable<Spot['day']>, parent = '') =>
    byDate(members, habit.month ? 'month' : 'year', habit.shape === 'year' || !habit.shape ? style.shape : habit.shape, parent);
  const byKind = (least: number) => {
    const groups = new Map<Group, Item[]>();
    for (const item of rest) if (item.group) gather(groups, item.group, item);
    // 캡처가 하나뿐이면 따로 모을 것 없이 그림이다.
    const captures = groups.get('capture');
    if (captures && captures.length < 2 && !spotOf((spot) => spot.group === 'capture')) {
      groups.delete('capture');
      groups.set('image', [...(groups.get('image') ?? []), ...captures]);
    }
    for (const [group, members] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      const known = spotOf((spot) => spot.group === group);
      const stays = !known && least > 1 && members.length > total * NEARLY_ALL;
      const names = members.map(({ file }) => file.name);
      const visual = group === 'image' || group === 'video' || group === 'capture';
      const months = visual && members.length > MANY && new Set(members.map((item) => monthOf(dayOf(item)))).size > 2;
      if (!known && !stays && members.length < least) continue;
      const others = group === 'document' && [...to.keys()].some((item) => item.group === group);
      const parent = known ?? (stays ? '' : make(`+${group}`, groupName(group, names), others ? '나머지 문서' : REASONS[group]));
      const habit = known ? habitOf(inside(known)) : null;
      if (habit) byHabit(members, habit, known);
      else if (months) byDate(members, 'month', style.shape, parent);
      else if (!stays) put(members, parent);
    }
  };

  for (const { what, folder, by } of collects) {
    const members = [...rest].filter(matcherOf(what));
    if (!members.length) continue;
    const key = spotOf((spot) => spot.key === keyOf(folder)) ?? make(`+ask:${keyOf(folder)}`, folder, '부탁한 대로');
    if (by) byDate(members, by, style.shape, key);
    else put(members, key);
  }

  // 달이나 연도로 나눠 온 곳이면 그대로 이어서 나눈다.
  const habit = split === 'auto' ? habitOf(spots) : null;
  if (habit) byHabit([...rest], habit);
  else if (isByDate(split)) byDate([...rest], split === 'date' ? unitOf([...rest], dayOf) : split);
  else if (split === 'kind') byKind(1);
  else if (split === 'auto') {
    const about = spots.filter((spot) => !spot.vague && !spot.day && !spot.group && !spot.use)
      .map((spot) => ({ spot, parts: spot.words.filter((word) => !isCommon(word) || spot.words.length === 1) }))
      .filter(({ parts }) => parts.length > 0 && parts.join('').length > 1).sort((a, b) => b.parts.join('').length - a.parts.join('').length);
    for (const item of [...rest].filter(telling)) {
      const known = about.find(({ parts }) => speaksOf(item, parts))?.spot.path ?? (item.use && spotOf((spot) => spot.use === item.use!.name));
      if (known) put([item], known);
    }
    const speaking = [...rest].filter(telling);
    for (const { key, name: words, members, use } of topicsOf(speaking, total - speaking.length, own, MOST)) {
      const name = use ? words : spelledIn(words, members.map((item) => item.name.text));
      // 띄어쓰기만 다른 같은 문서라도 쓰임은 한쪽에서만 읽힐 수 있다.
      const found = [...new Set(use ? members.map((item) => item.use?.word).filter(Boolean) : [name])].slice(0, 3);
      put(members, make(`+${key}`, name, found.length ? `이름에 ${found.map((word) => `‘${word}’`).join(', ')}` : '쓰임이 같은 문서'));
    }
    byKind(2);
  }
  for (const item of items) if (item.lead && to.has(item.lead)) to.set(item, to.get(item.lead)!);
  return { to, fresh: numbered([...fresh.values()], spots) };
}

/** 폴더마다 번호를 붙여 왔으면 새 폴더도 다음 번호로 짓는다. */
function numbered(fresh: Fresh[], spots: Spot[]): Fresh[] {
  const used = spots.flatMap(({ number }) => number ?? []);
  if (used.length < 2 || used.length * 2 < spots.length) return fresh;
  let next = Math.max(...used.map(({ value }) => value));
  const { width, gap } = used[0]!;
  const top = fresh.filter(({ parent, key }) => !parent && !key.startsWith('+ask')).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const names = new Map(top.map((one) => [one.key, `${String((next += 1)).padStart(width, '0')}${gap}${one.name}`]));
  return fresh.map((one) => ({ ...one, name: names.get(one.key) ?? one.name }));
}

/** 뜻 없는 이름의 폴더에 든 것을 보고 이름을 지어 준다. 섞여 있어서 한마디로 부를 수 없으면 null */
export function describe(items: Item[], { style, own, dayOf }: Pick<Asked, 'style' | 'own' | 'dayOf'>): { name: string; reason: string } | null {
  if (items.length < 2) return null;
  const common = commonOf(items.filter(telling), own);
  if (common && items.filter((item) => speaksOf(item, common.split(' '))).length >= items.length * 0.7) {
    const name = spelledIn(common, items.map((item) => item.name.text));
    return { name, reason: `든 것의 이름에 ‘${name}’` };
  }
  const uses = new Map<string, Use[]>();
  const groups = new Map<Group, Item[]>();
  for (const item of items) {
    if (item.use) gather(uses, item.use.name, item.use);
    if (item.group) gather(groups, item.group, item);
  }
  for (const list of uses.values()) if (list.length >= items.length * 0.7) return { name: useName(list), reason: `든 것이 ${useName(list)}` };
  for (const [group, members] of groups) {
    if (members.length < items.length * NEARLY_ALL) continue;
    const name = groupName(group, members.map(({ file }) => file.name));
    const months = new Set(members.map((item) => monthOf(dayOf(item))));
    const { year, month } = dayOf(members[0]!);
    // 사진은 언제 찍은 것인지가 곧 이름이다.
    return { name: months.size === 1 && (group === 'image' || group === 'video') ? `${writeDay({ year, month }, style.shape)}${style.gap}${name}` : name, reason: `든 것이 ${REASONS[group]}` };
  }
  return null;
}
