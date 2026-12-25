/** 한 폴더에 모일 파일들의 이름을 짓는다. 고를 것이 없는 이름은 그대로 둔다. */

import { splitName } from '../paths';
import { compareNames } from '../sort';
import type { TidyDetail } from '../../bindings/core';
import { dayIn, dayOf, writeDay, type Day } from './dates';
import { gather, isGiven, type Item } from './items';
import { spaced, without, writeName, type Making, type Style } from './names';
import { keyOf, type Spell } from './topics';

/** 하나씩 끌 수 있는 규칙 */
export type Rule = 'date' | 'gap' | 'version' | 'copy' | 'camera' | 'title' | 'mend' | 'same' | 'empty' | 'nested' | 'vague';

/** 이름을 바꾸는 까닭. 뒤의 셋은 규칙이 아니라 끌 것이 없다. */
export type Why = Rule | 'twin' | 'swap' | 'hand';

/** ‘회의’를 ‘미팅’으로. `to`가 비었으면 그 말을 뺀다. */
export interface Swap {
  from: string;
  to: string;
}

export interface Naming {
  style: Style;
  on: (rule: Rule) => boolean;
  /** 날짜가 없는 이름에도 고친 날짜를 붙일지 */
  stamp: boolean;
  swaps: Swap[];
  detailOf: (item: Item) => TidyDetail | undefined;
  /** 손으로 고친 이름. 확장자까지 적혀 있다. */
  handOf: (item: Item) => string | undefined;
  /** 띄어 쓰기도 하고 붙여 쓰기도 한 말을 한 가지로 적는다. */
  spell: Spell;
}

export interface Named {
  name: string;
  why: Why[];
}

/** 이보다 길면 다른 프로그램이 열지 못하기도 한다. */
const LONGEST = 200;

type When = Day & { time?: string; turn?: number };

/** 찍은 때. 사진과 영상에만 있다. */
export function shotAt(detail: TidyDetail | undefined): (Required<Day> & { time: string }) | null {
  if (detail?.taken) return dayIn(detail.taken);
  return detail?.filmed ? dayOf(detail.filmed) : null;
}

const sameDay = (a: Day, b: Day) => a.year === b.year && a.month === b.month && a.day === b.day;

/** 카메라나 앱이 지은 이름, 뜻 없는 이름의 사진이 가리키는 때 */
function whenOf({ name, file }: Item, detail: TidyDetail | undefined, orModified: boolean): When | null {
  const { day, epoch } = name;
  const shot = shotAt(detail);
  if (day?.time) return { year: day.year, month: day.month, day: day.day!, time: day.time, ...(day.turn ? { turn: day.turn } : {}) };
  if (epoch) return dayOf(epoch);
  const modified = dayOf(file.modified);
  if (day) {
    const exact = [shot, modified].find((one) => one && sameDay(one, day));
    return exact ?? { year: day.year, month: day.month, ...(day.day ? { day: day.day } : {}) };
  }
  return shot ?? (orModified ? modified : null);
}

/** 확장자만 다른 것들. 이름을 함께 바꾼다. */
interface Unit {
  items: Item[];
  head: Item;
  making: Making;
  why: Set<Why>;
  stem: string;
  modified: number;
  /** 복사본 표시를 떼었는지 */
  cut: boolean;
}

const HANGUL = /[가-힣]/;
/** 이름의 앞에 붙인 차례. 날짜를 그 앞에 끼워 넣으면 차례가 흐트러진다. */
const ORDER = /^\d{1,3}[._)\-\s]+(?=\D)/;
const MEDIA: Partial<Record<string, string>> = { image: '그림', video: '동영상', music: '녹음' };
const PHOTO = /^\.(jpe?g|hei[cf])$/i;

export function swapped(text: string, swaps: Swap[]): string {
  let out = text;
  for (const { from, to } of swaps) {
    const re = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_]*'), 'gi');
    if (to) out = out.replace(re, () => to);
    else out = without(out, [...out.matchAll(re)].map((found) => ({ from: found.index, to: found.index + found[0].length })), ' ');
  }
  return out || text;
}

/** 폴더 이름과 띄어쓰기만 다르게 적힌 말을 폴더 이름대로 적는다. ‘카페하루’를 ‘카페 하루’ 폴더에 넣으면 이름도 그렇게 적는다. */
export function spelled(title: string, folder: string): string {
  const parts = folder.split(/[\s_]+/).filter(Boolean);
  if (parts.length < 2 || !parts.every((part) => /^[\p{L}\p{N}]+$/u.test(part)) || !HANGUL.test(folder)) return title;
  return title.replace(new RegExp(parts.join('[\\s_-]*'), 'giu'), parts.join(' '));
}

/** 이름 하나를 규칙대로 짓는다. 판의 번호와 겹치는 이름은 모아 놓고 본 다음에 정한다. */
function makingOf(head: Item, series: boolean, inFamily: boolean, naming: Naming): Pick<Unit, 'making' | 'why' | 'cut'> {
  const { style, on, stamp, swaps, detailOf, spell } = naming;
  const { name, group } = head;
  const { text, day, version, marks, tail, made, blank } = name;
  const detail = detailOf(head);
  const why = new Set<Why>();
  const spaces = (title: string) => (on('gap') || made || blank ? spaced(title, style.gap) : title);

  const media = blank && !head.titled ? (PHOTO.test(name.ext) ? '사진' : MEDIA[group ?? '']) : undefined;
  if (made ? on('camera') : media && on('title')) {
    const when = whenOf(head, detail, made ? ['capture', 'record', 'scan'].includes(made.by) : true);
    if (when) return { making: { title: spaces(made?.label ?? media!), day: when }, why: why.add(made || when.time ? 'camera' : 'title'), cut: tail !== null };
  }
  if (made || (blank && !head.titled)) return { making: { title: text }, why, cut: false };

  const cuts = [];
  const cut = tail !== null && on('copy') && !series;
  if (cut) why.add('copy') && cuts.push(tail);
  if (isGiven(head)) return { making: { title: without(text, cuts, ' ') }, why, cut };

  if (head.titled) why.add('title');
  let days: When | undefined;
  let written = '';
  if (day) {
    const { from, to, shape: _, ...found } = day;
    written = `${writeDay(day, on('date') ? style.shape : (day.shape ?? style.shape))}${day.time ? `${style.gap}${day.time}${day.turn ? `-${day.turn}` : ''}` : ''}`;
    if (!on('date')) written = text.slice(from, to);
    // 차례를 매긴 이름이면 날짜의 자리는 두고 모양만 맞춘다.
    if (on('date') && !ORDER.test(text)) {
      days = found;
      cuts.push(day);
      written = '';
    }
  } else if (stamp) {
    const { time: _, ...modified } = shotAt(detail) ?? dayOf(head.file.modified);
    days = modified;
    why.add('date');
  }
  const last = version && !version.fine && !text.slice(version.to, tail?.from).replace(/[\s_\-.,()[\]]/g, '') ? version : null;
  let number: string | undefined;
  if (on('version')) {
    if (inFamily) cuts.push(...marks, ...(version ? [version] : []));
    else if (last && !marks.length) {
      cuts.push(last);
      number = `v${last.number}`;
    }
  }
  // 옮기지 않는 날짜는 띄어쓰기를 맞추는 동안 자리만 지킨다.
  const held = written ? `${text.slice(0, day!.from)}\u0001${text.slice(day!.to)}` : text;
  // ‘10월14일최종’처럼 붙여 썼으면 띄운다.
  if (written && on('gap') && /[\p{L}\p{N}]/u.test(text[day!.to] ?? '')) written += style.gap;
  const moved = (span: { from: number; to: number }) => {
    const shift = written && span.from >= day!.to ? held.length - text.length : 0;
    return { from: span.from + shift, to: span.to + shift };
  };
  const bare = without(held, cuts.map(moved), style.gap);
  const asked = swapped(bare, swaps);
  if (asked !== bare) why.add('swap');
  const title = spaces(on('gap') ? spell(asked) : asked);
  if (title !== asked) why.add('gap');
  return { making: { title: title.replace('\u0001', written), ...(days ? { day: days } : {}), ...(number ? { version: number } : {}) }, why, cut };
}

/** 확장자만 바꿔 쓴 것도 같은 이름으로 본다. */
const lower = (name: string) => name.normalize('NFC').toLowerCase();

const earliest = (items: Item[]) => Math.min(...items.map(({ file }) => file.modified));

/** 같은 문서를 고쳐 가며 저장한 것끼리. 셋 가운데 하나라도 판을 뜻하는 말이 있어야 한다. */
function familiesOf(units: Item[][]): Map<Item[], string> {
  const families = new Map<string, Item[][]>();
  for (const unit of units) {
    const { name } = unit[0]!;
    if (name.made || name.blank || !name.words.length || isGiven(unit[0]!)) continue;
    const day = name.day ? `${name.day.year}-${name.day.month}-${name.day.day ?? ''}` : '';
    const key = `${keyOf(name.words.join(''))}|${day}`;
    gather(families, key, unit);
  }
  const found = new Map<Item[], string>();
  for (const [key, members] of families) {
    const names = members.map((unit) => unit[0]!.name);
    if (members.length > 1 && names.some(({ version, marks }) => version || marks.length) && !names.some(({ version }) => version?.fine)) {
      for (const unit of members) found.set(unit, key);
    }
  }
  return found;
}

/** 고친 때의 차례대로 번호를 매긴다. 이미 번호가 있으면 그 번호를 지킨다. */
function numberVersions(members: Unit[]) {
  const rank = ({ head: { name } }: Unit) => Math.max(name.version ? 1 : 0, ...name.marks.map((mark) => mark.rank), name.marks.length ? 0 : 1);
  const own = ({ head: { name } }: Unit) => (name.version && !name.marks.length && !name.tail ? name.version.number : null);
  const used = new Set(members.map(own).filter((number) => number !== null));
  const given = new Set<number>();
  let last = 0;
  for (const unit of [...members].sort((a, b) => a.modified - b.modified || rank(a) - rank(b) || compareNames(a.head.name.text, b.head.name.text))) {
    let number = own(unit);
    if (number === null || given.has(number)) {
      number = last + 1;
      while (used.has(number) || given.has(number)) number += 1;
    }
    given.add(number);
    last = Math.max(last, number);
    unit.making.version = `v${number}`;
  }
  // 띄어쓰기만 다르면 가장 많이 쓴 대로 맞춘다. 수가 같으면 띄어 쓴 쪽이다.
  const votes = new Map<string, number>();
  for (const { making } of members) votes.set(making.title, (votes.get(making.title) ?? 0) + 1);
  const [title] = [...votes].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0].length > a[0].length) ? b : a));
  for (const { making, why } of members) {
    if (making.title !== title) why.add('gap');
    making.title = title;
  }
}

/** 확장자를 뺀 원래 이름과, 확장자 */
const partsOf = ({ file, name }: Item) => ({ stem: file.name.slice(0, file.name.length - name.ext.length), ext: name.ext });

/**
 * `items`가 한 폴더에 모일 때의 이름. `taken`은 그 폴더에 그대로 남는 것들의 이름이라 피해야 한다.
 * 그대로 두는 이름도 담아 돌려준다. 바뀐 것인지는 원래 이름과 견주어 안다.
 */
export function rename(items: Item[], taken: Iterable<string>, naming: Naming): Map<Item, Named> {
  const { style, on, handOf } = naming;
  const out = new Map<Item, Named>();
  const names = new Set([...taken].map(lower));
  const stemOf = (name: string) => splitName(name, false)[0];
  // 확장자만 다르면 같은 때에 찍은 한 장으로 보인다. 때로 지은 이름은 확장자가 달라도 겹치지 않게 한다.
  const stems = new Set([...names].map(stemOf));
  const free = [];
  for (const item of items) {
    const hand = handOf(item);
    if (hand === undefined) {
      free.push(item);
      continue;
    }
    // 같은 이름을 두 번 적었거나 갈 폴더에 이미 있으면 번호를 붙인다. 덮어쓰는 일은 없다.
    const [stem, ext] = splitName(hand, false);
    let name = hand;
    for (let turn = 2; names.has(lower(name)); turn += 1) name = `${stem}${style.gap}${turn}${ext}`;
    out.set(item, { name, why: ['hand'] });
    names.add(lower(name));
  }

  const groups = new Map<string, Item[]>();
  for (const item of free) gather(groups, item.unit, item);
  // 앞장서는 파일이 맨 앞에 온다. 때와 제목은 그 파일에서 읽는다.
  const lists = [...groups.values()].map((list) => [...list].sort((a, b) => Number(a.lead !== null) - Number(b.lead !== null)));

  // ‘여행 (1)’부터 ‘여행 (30)’까지처럼 번호로만 나눈 것이면 복사본 표시가 아니다. 번호가 겹치면 나눈 것이 아니다.
  const bodies = new Map<string, { plain: boolean; numbers: Set<number>; count: number }>();
  const bodyOf = ({ name }: Item) => lower(`${name.tail?.from ? name.text.slice(0, name.tail.from) : name.text}${name.ext}`);
  for (const [head] of lists) {
    const { plain, numbers, count } = bodies.get(bodyOf(head!)) ?? { plain: false, numbers: new Set(), count: 0 };
    const { tail, text } = head!.name;
    bodies.set(bodyOf(head!), { plain: plain || !tail || !/\d\)?$/.test(text), numbers: numbers.add(tail?.number ?? 0), count: count + 1 });
  }
  const isSeries = (head: Item) => {
    const { plain, numbers, count } = bodies.get(bodyOf(head))!;
    return !plain && count > 1 && numbers.size === count;
  };

  const families = on('version') ? familiesOf(lists) : new Map<Item[], string>();
  const byFamily = new Map<string, Unit[]>();
  const units = lists.map((list): Unit => {
    const head = list[0]!;
    const family = families.get(list);
    const unit: Unit = { items: list, head, stem: '', modified: earliest(list), ...makingOf(head, isSeries(head), family !== undefined, naming) };
    if (family) gather(byFamily, family, unit);
    return unit;
  });
  for (const members of byFamily.values()) numberVersions(members);
  const write = (unit: Unit) => {
    unit.stem = writeName(unit.making, style);
    const { name } = unit.head;
    if (unit.making.version && !name.text.includes(unit.making.version)) unit.why.add('version');
    if (unit.making.day && name.day && !unit.why.has('camera') && !unit.stem.includes(name.text.slice(name.day.from, name.day.to))) unit.why.add('date');
  };
  units.forEach(write);

  // 표시를 떼고 보니 이름이 같은 것들. 고친 날이 다르면 번호보다 날짜가 알아보기 쉽다.
  const twins = new Map<string, Unit[]>();
  for (const unit of units) gather(twins, lower(unit.stem), unit);
  const clash = (a: Unit, b: Unit) => a !== b && a.items.some((one) => b.items.some((other) => lower(one.name.ext) === lower(other.name.ext)));
  for (const all of twins.values()) {
    const list = all.length < 2 ? all : all.filter((unit) => all.some((other) => clash(unit, other)));
    const days = new Set(list.map(({ modified }) => writeDay(dayOf(modified), 'plain')));
    if (list.length < 2 || days.size < 2 || !on('date') || list.some(({ making, why }) => making.day || why.has('camera'))) continue;
    if (!list.some(({ cut, head }) => cut || head.titled) && new Set(list.map(({ head }) => head.file.folder)).size < 2) continue;
    for (const unit of list) {
      const { time, ...day } = dayOf(unit.modified);
      const { made } = unit.head.name;
      // 카메라가 지은 이름에는 때가 적힌다. 날짜만 붙이면 다음에 정리할 때 또 바뀐다.
      if (made && on('camera')) unit.making = { title: spaced(made.label, style.gap), day: { ...day, time } };
      else unit.making.day = day;
      unit.why.add('twin');
      write(unit);
    }
  }

  const nameIn = (stem: string, item: Item) => {
    const { stem: was, ext } = partsOf(item);
    if (stem === was) return item.file.name;
    // 확장자는 다른 것을 고칠 때만 함께 소문자로 바꾼다.
    return `${stem}${ext.toLowerCase()}`;
  };
  const isFree = (unit: Unit, stem: string) =>
    !(unit.making.day?.time && stems.has(lower(stem))) && unit.items.every((item) => !names.has(lower(nameIn(stem, item))));
  const keeps = (unit: Unit) => unit.items.every((item) => partsOf(item).stem === unit.stem);
  const order = (a: Unit, b: Unit) =>
    Number(keeps(b)) - Number(keeps(a)) || a.modified - b.modified || compareNames(a.head.file.name, b.head.file.name);
  for (const unit of [...units].sort(order)) {
    if (unit.stem.length > LONGEST || !unit.stem.trim()) unit.stem = partsOf(unit.head).stem;
    const { title, day, version } = unit.making;
    for (let turn = 2; !isFree(unit, unit.stem); turn += 1) {
      unit.stem = day?.time ? writeName({ title, version, day: { ...day, turn } }, style) : writeName({ title: `${title}${title ? style.gap : ''}${turn}`, day, version }, style);
      unit.why.add('twin');
    }
    for (const item of unit.items) {
      const name = nameIn(unit.stem, item);
      names.add(lower(name));
      const why = [...unit.why];
      if (item.name.mended && on('mend') && name !== item.file.name) why.unshift('mend');
      // 날짜의 모양은 그대로인데 자리나 사이의 칸만 달라졌다.
      if (!why.length && name !== item.file.name) why.push(on('gap') && keyOf(name) === keyOf(item.file.name) ? 'gap' : 'date');
      out.set(item, { name, why });
    }
    stems.add(lower(unit.stem));
  }
  return out;
}
