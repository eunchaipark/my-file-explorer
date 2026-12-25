/** 폴더에서 찾은 것을 정리하기 좋게 미리 읽어 둔다. 한 번 읽은 것은 규칙을 바꿀 때마다 다시 쓴다. */

import type { TidyFile, TidyLook } from '../../bindings/core';
import { kindOf } from '../kinds';
import { extOf, splitName } from '../paths';
import { dayOf, findDay, type Day, type Found } from './dates';
import { mend, readName, type Name } from './names';
import { groupOf, groupOfFolder, isUnnamed, isVague, keyOf, speaksOf, spellOf, useOf, useOfFolder, type Group, type Named, type Spell } from './topics';

/** 파일을 그대로 두는 까닭 */
export type Left = 'shortcut' | 'code' | 'partial' | 'hidden';

export interface Item extends Named {
  /** `look.files`에서의 번호 */
  at: number;
  file: TidyFile;
  name: Name & { epoch: number | null };
  group: Group | null;
  left: Left | null;
  /** 확장자만 다른 것끼리 같다. 이름을 함께 바꾼다. */
  unit: string;
  /** 자막처럼 따라다니는 파일이면 앞장서는 것 */
  lead: Item | null;
  /** 뜻 없는 이름이라 문서의 첫 줄에서 이름을 가져왔는지 */
  titled: boolean;
}

/** 열쇠가 같은 것끼리 모은다. */
export function gather<K, V>(groups: Map<K, V[]>, key: K, value: V) {
  const list = groups.get(key);
  if (list) list.push(value);
  else groups.set(key, [value]);
}

/** 받는 중이거나 열어 둔 동안에만 있는 것 */
const PARTIAL = new Set('crdownload part partial download opdownload aria2 !ut tmp'.split(' '));
/** 프로그램이 이름으로 찾는 것. 바꾸면 그 프로그램이 돌지 않는다. */
const PROGRAMS = new Set('dll sys drv ocx cpl cfg conf inf cat dat db sqlite sqlite3 bin so dylib jar class o obj lib pdb wasm map lock pak asar reg vbs wsf htaccess env plist pst ost vhd vhdx vmdk vdi vmx vbox nvram'.split(' '));

/** `withParts`는 프로그램의 부품이 바로 옆에 놓여 있다는 뜻이다. 그러면 exe는 설치 파일이 아니라 거기서 도는 프로그램이다. */
function leftOf({ name, hidden }: TidyFile, withParts: boolean): Left | null {
  const [ext, { label }] = [extOf(name), kindOf({ name, isDir: false })];
  if (hidden || name.startsWith('.')) return 'hidden';
  if (PARTIAL.has(ext) || name.startsWith('~$')) return 'partial';
  if (label === '바로 가기' || ext === 'webloc') return 'shortcut';
  return label === '코드' || label === '명령 파일' || PROGRAMS.has(ext) || !ext || (withParts && ext === 'exe') ? 'code' : null;
}

/** 만든 곳에서 지은 이름은 어느 판인지 알려 주므로, 깨진 글자와 복사본 표시만 고친다. */
export const isGiven = ({ group, name }: Pick<Item, 'group' | 'name'>) =>
  (group === 'setup' || group === 'font' || group === 'archive' || group === 'music') && !/[가-힣]/.test(name.text);

/** 같은 이름의 앞장서는 파일을 따라다니는 것 */
const FOLLOWS: [string, string][] = [
  ['srt smi ass ssa sub vtt', 'mp4 mkv avi mov wmv webm m4v ts'], ['lrc', 'mp3 flac m4a wav'], ['xmp aae cr2 cr3 nef arw dng raf orf rw2', 'jpg jpeg heic heif cr2 cr3 nef arw dng raf orf rw2'],
  // 아이폰의 라이브 포토
  ['mov', 'heic heif jpg jpeg'],
];

function leadOf(item: Item, unit: Item[]): Item | null {
  const [, leads] = FOLLOWS.find(([follows]) => follows.split(' ').includes(extOf(item.file.name))) ?? [];
  return leads ? unit.find((one) => one !== item && leads.split(' ').includes(extOf(one.file.name)) && !(leads === FOLLOWS[2]![1] && !/^(jpe?g|hei[cf])$/.test(extOf(one.file.name)))) ?? null : null;
}

/** 날짜가 다르면 다른 문서다. 사진은 번호로만 나누는 일이 흔해서 번호까지 본다. */
function paperOf({ words, day, tail }: Name, at: number, group: Group | null): string {
  const number = tail && (group === 'image' || group === 'video') ? tail.number : '';
  return words.length ? `${keyOf(words.join(''))}|${day ? `${day.year}-${day.month}-${day.day ?? ''}` : ''}|${number}` : String(at);
}

const readItems = new WeakMap<TidyLook, Item[]>();

export function itemsOf(look: TidyLook): Item[] {
  let items = readItems.get(look);
  if (items) return items;
  const units = new Map<string, Item[]>();
  const programs = new Set(look.files.filter(({ name }) => extOf(name) === 'dll').map(({ folder }) => folder));
  items = look.files.map((file, at) => {
    const name = readName(file.name, file.modified);
    const words = name.words.map((word) => word.toLowerCase());
    const captured = name.made?.by === 'capture' || name.made?.by === 'record';
    const kind = groupOf(file.name);
    // 뜻 없는 이름이 우연히 같은 것은 서로 다른 문서다.
    const unit = `${file.folder}/${splitName(file.name, false)[0].toLowerCase()}${name.blank ? extOf(file.name) : ''}`;
    const item: Item = {
      at, file, name, words, unit, use: name.made || name.blank ? null : useOf(words), left: leftOf(file, programs.has(file.folder)), lead: null, titled: false,
      group: captured && (kind === 'image' || kind === 'video') ? 'capture' : kind, paper: paperOf(name, at, kind),
    };
    gather(units, unit, item);
    return item;
  });
  for (const unit of units.values()) if (unit.length > 1) for (const item of unit) item.lead = leadOf(item, unit);
  readItems.set(look, items);
  return items;
}

/** 첫 줄이 길면 이만큼만 쓴다. */
const TITLE = 40;

/** 문서의 첫 줄을 이름으로 쓸 만하게 다듬는다. */
export function titleFrom(line: string): string {
  const plain = mend(line).replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}([「『《<]+|[\s\-–—•·*#=_.,:;~|]+$/gu, '');
  if (plain.length <= TITLE) return plain;
  const cut = plain.slice(0, TITLE + 1);
  return (cut.includes(' ', 10) ? cut.slice(0, cut.lastIndexOf(' ')) : cut.slice(0, TITLE)).replace(/[\s\-–—,.:;([]+$/, '');
}

/** 뜻 없는 이름의 문서를 첫 줄의 이름을 가진 것처럼 본다. 첫 줄에도 쓸 말이 없으면 그대로다. */
export function titled(item: Item, line: string | null | undefined): Item {
  if (!line || !item.name.blank) return item;
  const title = titleFrom(line);
  if (title.length < 2 || !/[a-z가-힣]{2}/i.test(title)) return item;
  const { name: old, file } = item;
  // 원래 이름에 날짜만 적혀 있었으면 그 날짜는 남긴다.
  const day = old.day && !findDay(title, file.modified) ? `${old.text.slice(old.day.from, old.day.to)} ` : '';
  const name = readName(`${day}${title}${old.ext}`, file.modified);
  if (name.blank || name.made) return item;
  const words = name.words.map((word) => word.toLowerCase());
  return { ...item, name: { ...name, mended: false }, words, use: useOf(words), titled: true, paper: paperOf(name, item.at, item.group) };
}

/** 사람이 말로 지은 이름인지 */
export const isSpoken = (item: Item) => !item.left && !item.name.made && !isGiven(item) && item.words.length > 0;

/**
 * 띄어쓰기를 맞춘 이름으로 다시 읽는다. ‘우리집로고’를 ‘우리집 로고’로 고칠 것이면 갈 폴더도 고친 이름을 보고 정해야 한다.
 * 그러지 않으면 두 번째로 정리할 때 자리를 또 옮긴다.
 */
export function respelled(items: Item[], folders: Spot[]): { items: Item[]; spell: Spell } {
  const spell = spellOf(items.filter(isSpoken).map(({ words }) => words.join(' ')), folders.filter(({ vague }) => !vague).map(({ words }) => words.join(' ')));
  const changed = items.map((item) => {
    const text = item.words.join(' ');
    const now = isSpoken(item) ? spell(text) : text;
    if (now === text) return item;
    const words = now.split(' ');
    return { ...item, words, use: useOf(words) };
  });
  return { items: changed.map((item) => (item.lead && changed[item.lead.at] !== item.lead ? { ...item, lead: changed[item.lead.at]! } : item)), spell };
}

/** 사람들이 부르는 말로 확장자를 찾는다. */
const CALLED: [string, string][] = [
  ['한글 한글파일 한글문서', 'hwp hwpx'], ['워드 워드파일 워드문서 word', 'doc docx docm rtf odt'], ['엑셀 엑셀파일 엑셀문서 excel 스프레드시트 시트', 'xls xlsx xlsm xlsb csv ods'],
  ['파워포인트 피피티 피티 powerpoint 프레젠테이션 프리젠테이션 슬라이드', 'ppt pptx pptm ppsx odp key'], ['피디에프', 'pdf'], ['움짤', 'gif'], ['메모장 텍스트', 'txt'], ['포토샵', 'psd'],
  ['일러스트 일러스트레이터', 'ai'], ['집파일', 'zip'],
];
const BY_CALL = new Map(CALLED.flatMap(([names, exts]) => names.split(' ').map((name) => [name, exts.split(' ')] as const)));

const extsOf = (key: string) => BY_CALL.get(key) ?? BY_CALL.get(key.replace(/파일$/, '')) ?? null;
const groupCalled = (what: string) => groupOfFolder(what) ?? groupOfFolder(what.replace(/\s*파일$/, ''));

/** 이름에 든 말이 아니라 파일의 종류나 쓰임을 부르는 말인지 */
export const isKnownKind = (what: string) =>
  extsOf(keyOf(what)) !== null || groupCalled(what) !== null || /^[a-z\d]{2,5}$/i.test(what) || useOf([what])?.word === what;

/** ‘영수증’, ‘엑셀’, ‘사진’, ‘pdf’, ‘2025년 10월’처럼 부른 말에 맞는 파일인지. 부탁을 들을 때 쓴다. */
export function matcherOf(what: string): (item: Item) => boolean {
  const key = keyOf(what);
  const parts = mend(what).toLowerCase().trim().split(/\s+/);
  const exts = extsOf(key) ?? [key.replace(/파일$/, '')];
  const group = groupCalled(what);
  const use = useOf(parts);
  // ‘2025년 영수증’은 그해의 영수증이다.
  const [, year, month, rest] = /^(?:(20\d\d)년)?\s*(?:(\d{1,2})월)?(?:에|의)?(?:\s+(.+))?$/.exec(what.trim()) ?? [];
  if (year || month) {
    const matches = rest ? matcherOf(rest) : () => true;
    return (item) => {
      const day = item.name.day ?? dayOf(item.name.epoch ?? item.file.modified);
      return (!year || day.year === +year) && (!month || day.month === +month) && matches(item);
    };
  }
  return (item) => exts.includes(extOf(item.file.name)) || (group !== null && (item.group === group || (group === 'image' && item.group === 'capture')))
    || speaksOf(item, parts) || (item.name.made !== null && speaksOf({ words: item.name.made.label.toLowerCase().split(' ') }, parts))
    // 영어로 적은 receipt도 영수증이다.
    || (use !== null && use.word === key && item.use?.name === use.name && !item.use.word);
}

/** 있던 폴더 */
export interface Spot {
  /** 정리할 폴더에서 이어지는 경로. `/`로 나눈다. */
  path: string;
  name: string;
  /** 앞에 붙인 번호를 뺀 이름 */
  label: string;
  number: { value: number; width: number; gap: string } | null;
  words: string[];
  key: string;
  group: Group | null;
  use: string | null;
  /** 이름이 통째로 날짜일 때만 있다. 연도만 있으면 달이 0이다. */
  day: (Day & { shape: Found['shape'] | 'year' }) | null;
  vague: boolean;
  unnamed: boolean;
}

/** `01_기획`의 번호. `03_2026-09`처럼 날짜 앞에 붙이기도 한다. */
const NUMBER = /^(\d{1,3})(?:([._)\-\s]+)(?=\D)|([._)\s]+)(?=20\d\d(?!\d)))/;

/** 이름이 `2026`, `2026년`, `2026-12`, `2026년 12월`인 폴더 */
function dayOfFolder(name: string): Spot['day'] {
  const year = /^(20\d\d|19\d\d)년?$/.exec(name)?.[1];
  if (year) return { year: +year, month: 0, shape: 'year' };
  const found = findDay(name, Date.now());
  return found && found !== 'many' && /^20\d\d/.test(name) && !name.slice(found.to).trim() && !found.day
    ? { year: found.year, month: found.month, shape: found.shape } : null;
}

export function readSpot(path: string, name: string): Spot {
  const text = mend(name).trim();
  const [all, digits, before, beforeDay] = NUMBER.exec(text) ?? [];
  const label = all ? text.slice(all.length) : text;
  const { words } = readName(label, Date.now());
  const small = words.map((word) => word.toLowerCase());
  return {
    path, name, label, words: small, key: keyOf(label), number: digits ? { value: +digits, width: digits.length, gap: (before ?? beforeDay)! } : null,
    group: groupOfFolder(label), use: useOfFolder(small), day: dayOfFolder(label), vague: isVague(text), unnamed: isUnnamed(text),
  };
}

const readSpots = new WeakMap<TidyLook, Spot[]>();

/** 폴더마다 읽어 둔 것. 번호는 `look.folders`와 같다. */
export function spotsOf(look: TidyLook): Spot[] {
  let spots = readSpots.get(look);
  if (!spots) readSpots.set(look, (spots = look.folders.map(({ path }) => readSpot(path, path.slice(path.lastIndexOf('/') + 1)))));
  return spots;
}
