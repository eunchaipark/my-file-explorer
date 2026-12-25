/** 디스크 정리에서 찾은 것을 갈래로 나누고, 고른 것을 셈하고, 적을 말을 짓는다. 화면과 상관없는 계산만 한다. */

import type { Cleaned, CleanItem, CleanKind, CleanView } from '../bindings/core';
import { count, fileSize, object, subject } from './format';
import { matches } from './hangul';

/** 갈래의 이름과, 무엇이고 지우면 어떻게 되는지 */
export const KINDS: Record<CleanKind, { title: string; note: string }> = {
  trash: { title: '휴지통', note: '비우면 다시 꺼낼 수 없습니다' },
  temp: { title: '임시 파일', note: '프로그램이 잠깐 쓰고 남긴 것. 하루가 지난 것만 지웁니다' },
  browser: { title: '브라우저 캐시', note: '사이트를 빨리 열려고 담아 둔 것. 로그인과 방문 기록은 그대로입니다' },
  app: { title: '앱 캐시', note: '앱이 빨리 열리려고 담아 둔 것. 필요하면 다시 만듭니다' },
  report: { title: '오류 보고', note: '프로그램이 멈출 때 남긴 기록' },
  tool: { title: '개발 도구가 받아 둔 것', note: '지우면 다음에 빌드할 때 다시 내려받습니다' },
  copy: { title: '똑같은 파일', note: '내용이 똑같은 파일이 다른 곳에 하나 더 있습니다' },
  installer: { title: '다 쓴 설치 파일', note: '받은 지 한 달이 지난 것. 설치한 프로그램은 그대로입니다' },
  archive: { title: '풀어 둔 압축 파일', note: '안에 든 것이 모두 옆에 풀려 있습니다' },
  large: { title: '크고 오래 안 쓴 파일', note: '100MB가 넘고 반년 넘게 열지 않은 것' },
  received: { title: '메신저로 받은 오래된 파일', note: '받은 지 반년이 지난 것' },
  project: { title: '다시 받을 수 있는 프로젝트 폴더', note: '석 달 넘게 열지 않은 프로젝트의 라이브러리와 만든 결과. 코드는 그대로입니다' },
};

export type SectionKey = 'junk' | 'own';

/** 성격이 다른 둘을 섞지 않는다. 갈래의 차례는 늘 같아서, 찾는 동안에도 줄이 오르내리지 않는다. */
export const SECTIONS: Record<SectionKey, { title: string; note: string; nothing: string; kinds: readonly CleanKind[] }> = {
  junk: {
    title: '지워도 되는 것', note: '프로그램이 다시 만들거나 오래전에 버린 것입니다. 바로 지웁니다', nothing: '지울 것이 없습니다',
    kinds: ['trash', 'temp', 'browser', 'app', 'report', 'tool'],
  },
  own: {
    title: '살펴볼 내 파일', note: '고른 것만 휴지통으로 옮깁니다. 되돌릴 수 있습니다', nothing: '살펴볼 것이 없습니다',
    kinds: ['copy', 'installer', 'archive', 'large', 'received', 'project'],
  },
};
export const ORDER: readonly CleanKind[] = [...SECTIONS.junk.kinds, ...SECTIONS.own.kinds];
export const isOwn = (kind: CleanKind) => SECTIONS.own.kinds.includes(kind);

/**
 * 목록에서 고른 줄을 적는 말. 진짜 경로로 적는 것은 내 파일뿐이다. 다시 생기는 것은 갈래처럼 딴 이름으로 적어서,
 * 골라도 미리보기나 파일 작업에 닿지 않는다.
 */
export const rowKey = ({ id, kind, path }: Pick<CleanItem, 'id' | 'kind' | 'path'>) => (isOwn(kind) && path !== null ? path : `clean:#${id}`);
export const headKey = (kind: CleanKind) => `clean:${kind}`;
/** 진짜 경로가 아닌지 */
export const isMark = (key: string) => key.startsWith('clean:');

// ── 고른 것 ───────────────────────────────────────────────────

/** 사용자가 고르거나 뺀 것. 다시 찾아 번호가 바뀌어도 이어진다. */
export interface Choice {
  /** 갈래를 통째로. 지워도 되는 것만 이렇게 적어서, 나중에 찾은 것도 따라간다. */
  kinds: ReadonlyMap<CleanKind, boolean>;
  /** 하나씩 */
  items: ReadonlyMap<string, boolean>;
}
export const UNTOUCHED: Choice = { kinds: new Map(), items: new Map() };

const keyOf = ({ kind, path, name }: CleanItem) => `${kind}|${path ?? ''}|${name}`;

/** 아무 말도 하지 않은 것은 핵심이 권한 대로다. 내 파일은 권하지 않으므로, 나중에 찾은 내 파일이 저절로 골라지는 일은 없다. */
const isPicked = ({ kinds, items }: Choice, item: CleanItem) => items.get(keyOf(item)) ?? kinds.get(item.kind) ?? item.suggested;

export function pickItems({ kinds, items }: Choice, picked: readonly CleanItem[], on: boolean): Choice {
  const next = new Map(items);
  for (const item of picked) next.set(keyOf(item), on);
  return { kinds, items: next };
}

export function pickKind({ kinds, items }: Choice, { kind, items: all }: Group, on: boolean): Choice {
  if (isOwn(kind)) return pickItems({ kinds, items }, all, on);
  return { kinds: new Map(kinds).set(kind, on), items: new Map([...items].filter(([key]) => !key.startsWith(`${kind}|`))) };
}

/** 이제 없는 것에 한 말을 지운다. 지웠던 파일을 되돌렸을 때 다시 골라져 있으면 놀란다. */
export function forgetItems({ kinds, items }: Choice, gone: readonly CleanItem[]): Choice {
  const next = new Map(items);
  for (const item of gone) next.delete(keyOf(item));
  return next.size === items.size ? { kinds, items } : { kinds, items: next };
}

// ── 갈래 ──────────────────────────────────────────────────────

export interface Sum {
  count: number;
  bytes: number;
}
const NONE: Sum = { count: 0, bytes: 0 };
const plus = (a: Sum, b: Sum): Sum => ({ count: a.count + b.count, bytes: a.bytes + b.bytes });

export interface Group {
  kind: CleanKind;
  /** 큰 것부터 */
  items: readonly CleanItem[];
  /** 고른 것의 번호. 켜져 있는 프로그램의 것도 들어 있을 수 있다. 그 프로그램을 끄면 함께 지울 수 있게 된다. */
  picked: ReadonlySet<number>;
  all: Sum;
  /** 고른 것 가운데 지금 지울 수 있는 것 */
  chosen: Sum;
  /** 모두 골랐는지, 일부만 골랐는지. 지금 지울 수 있는 것이 있으면 그것만 보고 정한다. */
  state: boolean | 'indeterminate';
  /** 모두 켜져 있는 프로그램의 것이라, 지금은 하나도 지울 수 없는지 */
  off: boolean;
}
export type Groups = Readonly<Record<CleanKind, Group>>;

/** 휴지통은 두 줄로만 나누어 보여 주므로, 줄이 아니라 버린 것의 수를 센다. */
const sizeOf = ({ kind, files, bytes }: CleanItem): Sum => ({ count: kind === 'trash' ? files : 1, bytes });

function groupOf(kind: CleanKind, items: readonly CleanItem[], choice: Choice): Group {
  const picked = new Set(items.filter((item) => isPicked(choice, item)).map(({ id }) => id));
  const able = items.filter(({ inUse }) => !inUse);
  const chosen = able.filter(({ id }) => picked.has(id));
  const sum = (list: readonly CleanItem[]) => list.reduce((all, item) => plus(all, sizeOf(item)), NONE);
  const off = items.length > 0 && !able.length;
  const [some, whole] = off ? [picked.size, items.length] : [chosen.length, able.length];
  return { kind, items, picked, all: sum(items), chosen: sum(chosen), state: some > 0 && (some === whole || 'indeterminate'), off };
}

const each = (make: (kind: CleanKind) => Group) => Object.fromEntries(ORDER.map((kind) => [kind, make(kind)])) as Record<CleanKind, Group>;
export const EMPTY: Groups = each((kind) => groupOf(kind, [], UNTOUCHED));

const byName = new Intl.Collator('ko', { numeric: true }).compare;
const biggestFirst = (a: CleanItem, b: CleanItem) => b.bytes - a.bytes || byName(a.name, b.name) || a.id - b.id;

/** 새로 알게 된 것을 더한다. 달라지지 않은 갈래는 앞의 것을 그대로 준다. `gone`은 이제 없는 것이다. */
export function absorb(groups: Groups, view: Pick<CleanView, 'items' | 'gone'>, choice: Choice): { groups: Groups; gone: CleanItem[] } {
  const [left, fresh] = [new Set(view.gone), Map.groupBy(view.items, ({ kind }) => kind)];
  const news = new Set(view.items.map(({ id }) => id));
  const gone: CleanItem[] = [];
  const next = each((kind) => {
    const group = groups[kind];
    const kept = group.items.filter((item) => {
      if (left.has(item.id)) gone.push(item);
      return !left.has(item.id) && !news.has(item.id);
    });
    const more = fresh.get(kind) ?? [];
    return kept.length === group.items.length && !more.length ? group : groupOf(kind, [...kept, ...more].sort(biggestFirst), choice);
  });
  return { groups: next, gone };
}

/** 고른 것이 바뀐 갈래만 다시 센다. */
export const rechoose = (groups: Groups, kinds: ReadonlySet<CleanKind>, choice: Choice): Groups =>
  each((kind) => (kinds.has(kind) ? groupOf(kind, groups[kind].items, choice) : groups[kind]));

/** 지금 지울 수 있는 것 가운데 고른 것의 번호 */
export const picksOf = (groups: Groups): number[] =>
  ORDER.flatMap((kind) => groups[kind].items.filter(({ id, inUse }) => !inUse && groups[kind].picked.has(id)).map(({ id }) => id));

export interface Tally {
  /** 바로 비우는 것. 휴지통에 있던 것도 들어 있다. */
  junk: Sum;
  bin: Sum;
  /** 휴지통으로 옮기는 내 파일 */
  own: Sum;
}

export function tally(groups: Groups): Tally {
  const sum = (kinds: readonly CleanKind[]) => kinds.reduce((all, kind) => plus(all, groups[kind].chosen), NONE);
  return { junk: sum(SECTIONS.junk.kinds), bin: groups.trash.chosen, own: sum(SECTIONS.own.kinds) };
}

// ── 보일 줄 ───────────────────────────────────────────────────

export interface Look {
  choice: Choice;
  /** 펼친 갈래와, 아직 찾는 중인 갈래 */
  open: readonly CleanKind[];
  searching: readonly CleanKind[];
  query: string;
  /** 줄에 적힌, 들어 있는 자리. 찾을 때 이름과 함께 맞춰 본다. */
  where: (item: CleanItem) => string;
}

/** 찾는 말에 맞는 것만 남긴 갈래. 갈래의 이름이 맞으면 모두 남는다. */
export function sift(group: Group, { query, choice, where }: Pick<Look, 'query' | 'choice' | 'where'>): Group {
  const wanted = query.trim();
  if (!wanted || matches(KINDS[group.kind].title, wanted)) return group;
  const items = group.items.filter((item) => matches(titleOf(item), wanted) || matches(where(item), wanted));
  return items.length === group.items.length ? group : groupOf(group.kind, items, choice);
}

export interface Block {
  group: Group;
  open: boolean;
}

/** 이 자리에 보일 갈래. 찾는 말이 있으면 맞는 것이 든 갈래만 펼쳐서 보여 주고, `tidied`면 찾아봐도 없던 갈래를 치운다. */
export function blocksOf(groups: Groups, section: SectionKey, look: Look, tidied: boolean): Block[] {
  const filters = look.query.trim() !== '';
  return SECTIONS[section].kinds.flatMap((kind): Block[] => {
    const group = sift(groups[kind], look);
    const isEmpty = !group.items.length;
    if (isEmpty && (filters || (tidied && !look.searching.includes(kind)))) return [];
    return [{ group, open: !isEmpty && (filters || look.open.includes(kind)) }];
  });
}

/** 찾아봤지만 없던 갈래를 한 줄로 */
export function lacking(section: SectionKey, blocks: readonly Block[]): string {
  const { nothing, kinds } = SECTIONS[section];
  const missing = kinds.filter((kind) => !blocks.some(({ group }) => group.kind === kind));
  return missing.length === kinds.length ? nothing : missing.length ? `지금은 없는 것: ${missing.map((kind) => KINDS[kind].title).join(', ')}` : '';
}

// ── 적을 말 ───────────────────────────────────────────────────

/** 프로젝트의 것은 폴더 이름이 다 같아서, 어느 프로젝트의 것인지 함께 적는다. */
export function titleOf({ kind, name, path }: CleanItem): string {
  const parent = kind === 'project' ? path?.split(/[\\/]/).at(-2) : undefined;
  return (parent ? `${parent} › ${name}` : name).normalize('NFC');
}

/** 켜져 있어서 지금은 지우지 못하는 것. 브라우저와 앱은 닫으면 되고, 개발 도구는 하던 일이 끝나면 된다. */
export function busyNote(kind: CleanKind, items: readonly CleanItem[]): string {
  const names = items.filter(({ inUse }) => inUse).map(({ name }) => name);
  if (!names.length) return '';
  const all = names.length > 2 ? `${names.slice(0, 2).join(', ')} 외 ${names.length - 2}개` : names.join(', ');
  return kind === 'tool' ? `${subject(all)} 일하는 중입니다. 끝나면 지울 수 있습니다` : `${object(all)} 닫으면 지울 수 있습니다`;
}

/** 갈래의 오른쪽에 적는 개수와 크기. 일부만 골랐으면 그것도 적는다. */
export function sumText({ all, chosen, state }: Group, searching: boolean): { many: string; size: string } {
  if (!all.count) return { many: '', size: searching ? '찾는 중' : '없음' };
  return {
    many: state === 'indeterminate' ? `${count(all.count)}개 중 ${count(chosen.count)}개` : `${count(all.count)}개`,
    size: `${fileSize(all.bytes)}${searching ? '…' : ''}`,
  };
}

/** 비우기 전에 물을 말. 내 파일만 골랐으면 되돌릴 수 있으므로 묻지 않는다. */
export function question({ junk, bin, own }: Tally): { title: string; body: string; action: string; danger: boolean } | null {
  if (!junk.count) return null;
  const says = [
    bin.count > 0 && `휴지통에 있던 ${count(bin.count)}개는 완전히 지워져 되돌릴 수 없습니다.`,
    own.count > 0 && `내 파일 ${count(own.count)}개는 휴지통으로 옮깁니다. 휴지통을 비워야 그만큼 자리가 납니다.`,
  ].filter(Boolean).join('\n');
  return {
    title: `${fileSize(junk.bytes)}를 바로 비웁니다`, body: says || '프로그램이 필요할 때 다시 만드는 것입니다. 내 파일은 그대로입니다.',
    action: '비우기', danger: bin.count > 0,
  };
}

/** 끝난 뒤의 알림 */
export function doneText({ freed, moved, left }: Cleaned): string {
  const says = [
    freed > 0 && `${fileSize(freed)}를 비${moved ? '우고' : '웠습니다'}`,
    moved > 0 && `내 파일 ${count(moved)}개를 휴지통으로 옮겼습니다`,
  ].filter(Boolean).join(' ');
  if (!says) return left ? '쓰고 있는 파일이라 그대로 두었습니다' : '이미 없어진 것이라 지울 것이 없었습니다';
  return left ? `${says}. 쓰고 있는 ${count(left)}개는 두었습니다` : says;
}
