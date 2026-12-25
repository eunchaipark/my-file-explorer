/** 본 것과 바라는 것으로 정리할 계획을 짠다. 아무것도 바꾸지 않고, 같은 것을 넣으면 같은 계획이 나온다. */

import type { KeptFolder, TidyDetail, TidyLook, TidyPlan } from '../../bindings/core';
import { compareNames } from '../sort';
import type { Ask } from './ask';
import { dayOf as dayAt, type Day } from './dates';
import { gather, isGiven, isSpoken, itemsOf, matcherOf, readSpot, respelled, spotsOf, titled, type Item, type Left, type Spot } from './items';
import { FORBIDDEN, mend, styleOf, type Style } from './names';
import { describe, isByDate, place, type Fresh, type Split } from './place';
import { rename, shotAt, spelled, swapped, type Rule, type Why } from './rename';
import { keyOf, spellOf, type Spell } from './topics';

/** 폴더를 둘러보고 안 것 */
export interface Facts {
  /** 정리하는 폴더의 이름 */
  name: string;
  look: TidyLook;
  /** 파일의 번호마다 안에서 읽은 것 */
  details: ReadonlyMap<number, TidyDetail>;
  /** 내용이 똑같은 파일끼리의 번호 */
  same: readonly number[][];
}

/** 흩어진 파일만 / 하위 폴더에 든 파일의 이름까지 / 하위 폴더에 든 것도 모두 꺼내서 */
export type Scope = 'here' | 'names' | 'all';

/** 파일을 손으로 옮겨 놓은 폴더. 규칙이 바뀌어 그 폴더가 없어져도 다시 만들 수 있게 이름까지 적어 둔다. */
export type Target = Pick<Fresh, 'key' | 'name' | 'parent'>;

/** 손으로 고친 것. 파일은 정리하는 폴더에서부터의 경로로, 폴더는 열쇠로 적는다. */
export interface Hand {
  names: Readonly<Record<string, string>>;
  places: Readonly<Record<string, Target>>;
  /** 빼 둔 파일과 폴더 */
  out: readonly string[];
  /** `into`는 합칠 폴더. 빈 글자면 새 폴더를 만들지 않고 든 것을 제자리에 둔다. */
  folders: Readonly<Record<string, FolderEdit>>;
}

interface FolderEdit {
  name?: string;
  into?: string;
}

export interface Wish {
  split: Split;
  scope: Scope;
  /** 고른 것만 있다. 나머지는 폴더에서 가장 많이 쓴 모양을 따른다. */
  style: Partial<Style>;
  off: readonly Rule[];
  stamp: boolean;
  asks: readonly Ask[];
  hand: Hand;
}

export const NO_HAND: Hand = { names: {}, places: {}, out: [], folders: {} };
export const FIRST_WISH: Wish = { split: 'auto', scope: 'here', style: {}, off: [], stamp: false, asks: [], hand: NO_HAND };

/** 정리한 뒤의 폴더 하나 */
export interface Place {
  /** 맨 위는 빈 글자, 있던 폴더는 경로, 새 폴더는 `+`로 시작한다. */
  key: string;
  parent: string | null;
  name: string;
  /** 지금 이름. 새 폴더면 null */
  was: string | null;
  /** 새로 만들거나 이름을 바꾸는 까닭. 그대로인 폴더면 빈 글자 */
  reason: string;
  kept: KeptFolder | null;
  /** 정리한 뒤에 든 파일 */
  items: Item[];
  /** 비어서 없앤다 */
  gone: boolean;
}

export interface Change {
  item: Item;
  /** 정리하는 폴더에서부터의 지금 경로 */
  path: string;
  /** 갈 폴더의 열쇠 */
  to: string;
  moved: boolean;
  name: string;
  why: Why[];
  /** 휴지통으로 보내는 것이면, 똑같아서 남기는 파일 */
  same: Item | null;
}

export interface Plan {
  style: Style;
  scope: Scope;
  /** 파일의 번호 차례대로 */
  items: Item[];
  /** 빼 두었거나 그대로 두라고 부탁한 파일의 번호 */
  outside: ReadonlySet<number>;
  /** 이름을 맞추거나 옮길 수 있는 파일의 수 */
  total: number;
  /** 바깥 폴더가 먼저 온다. */
  places: Place[];
  /** 있던 폴더의 번호마다 정리한 뒤의 열쇠. 겹친 폴더의 안쪽은 바깥쪽과 같다. */
  homes: string[];
  /** 바뀌는 파일. 파일의 번호로 찾는다. */
  changes: Map<number, Change>;
  /** 규칙마다 바뀌는 수 */
  counts: Partial<Record<Rule, number>>;
  /** 그대로 두는 파일과 폴더의 수 */
  left: Partial<Record<Left | KeptFolder | 'out', number>>;
  steps: TidyPlan;
}

const lower = (name: string) => name.normalize('NFC').toLowerCase();
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const depthOf = (path: string) => path.split('/').length;
/** 폴더 이름으로 쓸 수 있게 */
const clean = (name: string) => name.replace(FORBIDDEN, ' ').replace(/\s+/g, ' ').replace(/^\s+|[\s.]+$/g, '');
const wordsOf = (name: string) => readSpot('', name).words;

/** 폴더를 만들 때 Windows나 맥이 남겨 둔 것. 이것만 남은 폴더는 빈 폴더다. */
const LEFTOVERS = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);

/** 겹친 폴더의 이름이 사실은 같은 이름인지. 어느 한쪽이 뜻 없는 이름이어도 하나로 줄인다. */
function alike(a: Spot, b: Spot): boolean {
  const [short, long] = [keyOf(a.name), keyOf(b.name)].sort((x, y) => x.length - y.length) as [string, string];
  return a.vague || b.vague || (short.length > 1 && long.startsWith(short));
}

/** 있던 폴더의 이름. `reason`이 비었으면 그대로다. */
interface Title {
  name: string;
  was: string;
  by: Rule | 'hand' | null;
  reason: string;
}

/** 계획을 짜기 전에 이름만 보고 안 것 */
interface Read {
  style: Style;
  items: Item[];
  spell: Spell;
}

/** 앞서 짠 계획을 보고 안 것. 그 계획대로 했을 때의 모습을 보고 다시 짜야 두 번 정리할 일이 없다. 모두 번호로 적는다. */
interface Hint {
  /** 하나로 줄일 겹친 폴더의 안쪽 */
  nested: ReadonlySet<number>;
  /** 제 폴더를 떠나서 이번에도 떠나야 하는 파일 */
  loose: ReadonlySet<number>;
  /** 비어서 없어질 것이라, 다른 폴더가 이름을 가져가도 되는 폴더 */
  vacated: ReadonlySet<number>;
}

/** 계획 하나를 처음부터 끝까지 짠다. 차례대로 부르는 것은 `plan`이다. */
class Draft {
  readonly style: Style;
  readonly items: Item[];
  /** 있던 폴더의 번호마다 정리한 뒤의 열쇠. 겹친 폴더의 안쪽은 바깥쪽과 같다. */
  readonly keys: string[] = [];
  /** 열쇠마다 지금 경로. 겹친 폴더면 맨 안쪽이고, 새 폴더면 만들 경로다. */
  readonly paths = new Map<string, string>();
  readonly target = new Map<Item, string>();
  readonly emptied = new Set<number>();
  private readonly nested: Set<number>;
  private readonly look: TidyLook;
  private readonly spots: Spot[];
  private readonly scope: Scope;
  private readonly off: Set<Rule>;
  private readonly out: Set<string>;
  private readonly outside: Set<Item>;
  private readonly parents: number[];
  private readonly children: number[][];
  /** 폴더의 번호마다, 맨 위에서부터 첫 폴더 */
  private readonly tops: number[];
  private readonly titles = new Map<string, Title>();
  /** 폴더마다 안에서 쓰는 이름. 넣을 수 없는 폴더와 곧 바뀔 이름은 null */
  private readonly used = new Map<string, Map<string, string | null>>();
  /** 여기에 넣지 않으면 비어서 없어질 폴더의 열쇠. 없앤 다음에 이름을 바꾸므로 이 이름은 다른 폴더가 써도 된다. */
  private readonly hollow = new Set<string>();
  /** 이름을 쓰려고 했으나 이미 있어서 쓰지 못한 폴더의 열쇠 */
  private readonly wanted = new Set<string>();
  private readonly fresh = new Map<string, Fresh>();
  private made: Fresh[] = [];
  /** 합친 폴더가 가리키는 폴더 */
  private readonly alias = new Map<string, string>();
  /** 파일의 번호마다, 내용이 똑같은 무리의 번호 */
  private groups: Map<number, number> | null = null;
  private readonly twins = new Map<Item, Item>();
  private readonly gathered = new Map<string, Item[]>();
  private readonly finals = new Map<Item, Pick<Change, 'name' | 'why'>>();

  constructor(private readonly facts: Facts, private readonly wish: Wish, private readonly read: Read, private readonly hint: Hint) {
    const { look } = facts;
    this.look = look;
    this.nested = new Set(hint.nested);
    this.spots = spotsOf(look);
    this.scope = wish.split === 'keep' && wish.scope === 'all' ? 'names' : wish.scope;
    this.off = new Set(wish.off);
    this.out = new Set(wish.hand.out);
    this.style = read.style;
    this.items = read.items;
    // 두라고 부탁한 것이라도 직접 고친 것은 고친 대로 한다.
    const leaves = this.asked('leave').map(({ what }) => matcherOf(what));
    this.outside = new Set(this.items.filter((item) => this.out.has(this.pathOf(item)) || (!item.left && !this.byHand(item) && leaves.some((test) => test(item)))));

    const at = new Map(look.folders.map(({ path }, index) => [path, index]));
    this.parents = look.folders.map(({ path }, index) => (index ? at.get(dirOf(path))! : -1));
    this.children = look.folders.map(() => []);
    this.tops = [];
    this.parents.forEach((parent, index) => {
      if (index) this.children[parent]!.push(index);
      this.tops.push(parent > 0 ? this.tops[parent]! : index);
    });
    const hollow = this.findHollow();
    look.folders.forEach((_, index) => {
      this.settle(index);
      if (hollow.has(index) || hint.vacated.has(index)) this.hollow.add(this.keys[index]!);
    });
  }

  on = (rule: Rule) => !this.off.has(rule);
  pathOf = ({ file }: Item) => join(this.look.folders[file.folder]!.path, file.name);
  /** 들어 있는 폴더가 정리한 뒤에 무엇이 되는지 */
  private homeOf = ({ file }: Item) => this.keys[file.folder]!;
  private detailOf = (item: Item) => this.facts.details.get(item.at);
  private dayOf = (item: Item): Day => item.name.day ?? shotAt(this.detailOf(item)) ?? dayAt(item.name.epoch ?? item.file.modified);
  private asked = <K extends Ask['kind']>(kind: K) => this.wish.asks.filter((ask): ask is Extract<Ask, { kind: K }> => ask.kind === kind);
  private byHand = (item: Item) => this.wish.hand.places[this.pathOf(item)] !== undefined || this.wish.hand.names[this.pathOf(item)] !== undefined;
  /** 이름을 맞출 파일인지 */
  private touched = (item: Item) =>
    !this.outside.has(item) && ((!item.left && (item.file.folder === 0 || this.scope !== 'here')) || this.byHand(item));

  private usable = (index: number) => this.look.folders[index]!.kept === null;
  private usedIn(key: string) {
    let names = this.used.get(key);
    if (!names) this.used.set(key, (names = new Map()));
    return names;
  }
  /** `key`의 이름을 `name`으로 바꿀 수 있는지. 곁에 그 이름이 있어도, 없어질 빈 폴더면 된다. */
  private isFree(key: string, name: string): boolean {
    const there = this.usedIn(dirOf(key)).get(lower(name));
    if (there === undefined || there === key) return true;
    if (there !== null && !this.hollow.has(there)) this.wanted.add(there);
    return there !== null && this.hollow.has(there);
  }
  /** `key`의 이름을 지금 쓰고 있는 폴더 */
  private ownerOf = (key: string) => this.usedIn(dirOf(key)).get(lower(this.titles.get(key)!.name));
  /** 이름을 다른 폴더에 내준 빈 폴더가 아닌지 */
  private keepsName = (key: string) => !this.hollow.has(key) || this.ownerOf(key) === key;
  /** 넣을 것이 생겼으니 이제 이름을 내주지 않는다. */
  private fill(key: string) {
    for (let at = key; at; at = dirOf(at)) this.hollow.delete(at);
  }

  // ── 있던 폴더 ───────────────────────────────────────────────

  private findHollow(): Set<number> {
    const { places, folders } = this.wish.hand;
    const aims = [...Object.values(places).map(({ key }) => key), ...Object.values(folders).flatMap(({ into }) => into ?? [])];
    const hollow = new Set<number>();
    const left = this.look.folders.map(({ items }) => items);
    for (const { folder, name } of this.look.files) if (LEFTOVERS.has(lower(name))) left[folder]! -= 1;
    for (let index = left.length - 1; index > 0 && this.on('empty'); index -= 1) {
      const { path } = this.look.folders[index]!;
      if (left[index]! > 0 || !this.usable(index) || this.out.has(path) || aims.some((key) => `${key}/`.startsWith(`${path}/`))) continue;
      hollow.add(index);
      left[this.parents[index]!]! -= 1;
    }
    return hollow;
  }

  /** 폴더 하나의 열쇠와 이름을 정한다. 바깥 폴더부터 차례로 부른다. */
  private settle(index: number) {
    const { path, kept } = this.look.folders[index]!;
    const { name } = this.spots[index]!;
    if (this.nested.has(index) && !this.clashes(this.parents[index]!, index)) {
      const key = this.keys[this.parents[index]!]!;
      const { was, name: outer } = this.titles.get(key)!;
      const better = this.prefersInner(this.parents[index]!, index);
      this.keys.push(key);
      this.paths.set(key, path);
      this.titles.set(key, { name: better ? name : outer, was: `${was} › ${name}`, by: 'nested', reason: '겹친 폴더를 하나로' });
      if (better) this.usedIn(dirOf(key)).set(lower(name), key);
      return;
    }
    this.nested.delete(index);
    let key = index ? join(this.keys[this.parents[index]!]!, name) : '';
    // 겹친 폴더를 줄이면 안쪽에 있던 것이, 비어서 없어질 폴더와 이름이 같은 채로 그 곁에 온다. 별표는 이름에 쓸 수 없는 글자다.
    while (this.titles.has(key)) key += '*';
    this.keys.push(key);
    this.paths.set(key, path);
    this.titles.set(key, { name: index ? name : this.facts.name, was: index ? name : this.facts.name, by: null, reason: '' });
    if (index) this.usedIn(dirOf(key)).set(lower(name), kept ? null : key);
  }

  /** 겹친 폴더를 하나로 줄일 때 안쪽 이름을 쓸지. 바깥이 뜻 없는 이름이거나, 풀 때 겹쳐서 `(1)`이 붙은 이름이면 안쪽 이름이 낫다. */
  private prefersInner(outer: number, inner: number): boolean {
    const { name } = this.titles.get(this.keys[outer]!)!;
    return !this.spots[inner]!.vague && (readSpot('', name).vague || lower(name.replace(/\s*\(\d+\)$/, '')) === lower(this.spots[inner]!.name));
  }
  /** 안쪽 이름을 써야 하는데 곁에 같은 이름의 폴더가 있는지. 그러면 이름을 잃게 되므로 줄이지 않는다. */
  private clashes(outer: number, inner: number): boolean {
    const [key, name] = [this.keys[outer]!, this.spots[inner]!.name];
    // 새로 만들 폴더는 그 이름의 폴더가 있으면 거기에 합친다.
    return this.prefersInner(outer, inner) && !this.isFree(key, name) && !this.usedIn(dirOf(key)).get(lower(name))?.startsWith('+');
  }

  /** 있던 폴더의 이름을 바꾼다. 정리하는 동안에는 옛 이름의 폴더가 그대로 있으므로, 옛 이름은 다른 폴더가 쓸 수 없다. */
  private retitle(key: string, name: string, by: Title['by'], reason: string): boolean {
    const siblings = this.usedIn(dirOf(key));
    const current = this.titles.get(key)!;
    if (!name || name === current.name || !this.isFree(key, name)) return false;
    siblings.set(lower(current.name), lower(current.name) === lower(name) ? key : null);
    siblings.set(lower(name), key);
    this.titles.set(key, { ...current, name, by, reason });
    return true;
  }

  private mendFolders() {
    if (!this.on('mend')) return;
    this.look.folders.forEach(({ path }, index) => {
      if (index && this.usable(index) && !this.nested.has(index) && !this.out.has(path)) this.retitle(this.keys[index]!, clean(mend(this.titles.get(this.keys[index]!)!.name)), 'mend', '깨진 글자를 바로잡음');
    });
  }

  /** 앱이 지은 폴더 이름. ‘회의’를 ‘미팅’으로 바꿔 달라고 했으면 폴더 이름도 그렇게 짓는다. */
  private called = (name: string) => clean(swapped(name, this.asked('swap')));

  /** 뜻 없는 이름의 폴더에, 정리한 뒤에 들어 있을 것을 보고 이름을 지어 준다. */
  private nameFolder(index: number, contents: () => Item[]) {
    const { path } = this.look.folders[index]!;
    const key = this.keys[index]!;
    if (!this.on('vague') || !this.usable(index) || this.nested.has(index) || this.out.has(path)) return;
    if (!readSpot('', this.titles.get(key)!.name).unnamed) return;
    // 하위 폴더에 든 것도 꺼낼 때는 뜻 없는 이름의 폴더가 없어진다.
    if (this.scope === 'all' && this.spots[this.tops[index]!]!.vague) return;
    const own = new Set([this.facts.name, ...key.split('/').slice(0, -1)].flatMap(wordsOf));
    const found = describe(this.distinct(contents()), { style: this.style, dayOf: this.dayOf, own });
    if (found) this.retitle(key, this.called(found.name), 'vague', found.reason);
  }

  /** 똑같은 파일은 하나만 남는다. 버릴 것까지 세어 이름을 지으면 정리한 뒤에 맞지 않는 이름이 된다. */
  private distinct(items: Item[]): Item[] {
    if (!this.on('same')) return items;
    this.groups ??= new Map(this.facts.same.flatMap((list, index) => list.map((at) => [at, index] as const)));
    const seen = new Set<number>();
    return items.filter(({ at }) => {
      const index = this.groups!.get(at);
      if (index === undefined) return true;
      return !seen.has(index) && seen.add(index);
    });
  }

  // ── 파일이 갈 폴더 ──────────────────────────────────────────

  private spotAt = (index: number) => readSpot(this.keys[index]!, this.titles.get(this.keys[index]!)!.name);

  placeFiles() {
    this.mendFolders();
    const inTop = new Map<number, Item[]>();
    for (const item of this.items) {
      const top = this.tops[item.file.folder]!;
      if (!item.left) gather(inTop, top, item);
    }
    const tops = this.children[0]!;
    for (const index of tops) this.nameFolder(index, () => inTop.get(index) ?? []);
    const size = (index: number) => inTop.get(index)?.length ?? 0;
    // 같은 뜻의 폴더가 여럿이면 많이 든 것을 먼저 쓴다.
    const known = tops.filter((index) => this.usable(index) && this.keepsName(this.keys[index]!)).sort((a, b) => size(b) - size(a)).map(this.spotAt);
    // 이름만 직접 고친 것은 추천한 폴더로 그대로 간다.
    const movable = (item: Item) => !item.left && !this.outside.has(item) && this.wish.hand.places[this.pathOf(item)] === undefined;
    const loose = this.items.filter((item) => movable(item) && (item.file.folder === 0 || (this.scope === 'all' && !this.isSettled(item, known))));
    const placed = place(loose, known, {
      split: this.wish.split, collects: this.asked('collect'), style: this.style, dayOf: this.dayOf, own: new Set(wordsOf(this.facts.name)),
      inside: (key) => (this.children[this.keys.lastIndexOf(key)] ?? []).filter(this.usable).map(this.spotAt),
    });
    for (const one of placed.fresh) this.fresh.set(one.key, one.key.startsWith('+ask') ? one : { ...one, name: this.called(one.name) });
    for (const item of this.items) this.target.set(item, placed.to.get(item) ?? this.homeOf(item));
    for (const to of placed.to.values()) this.fill(to);
  }

  /** 하위 폴더에 든 것도 꺼낼 때, 이미 맞는 자리에 있어서 두는 것 */
  private isSettled(item: Item, known: Spot[]): boolean {
    const home = this.homeOf(item);
    const spot = known.find(({ path }) => path === this.keys[this.tops[item.file.folder]!]);
    if (!spot || spot.vague || this.hint.loose.has(item.at)) return false;
    const { split } = this.wish;
    // 뜻이 같은 폴더는 많이 든 쪽으로 합친다. 그 안에 폴더를 또 나눠 두었으면 나눈 대로 둔다.
    const isBest = (test: (spot: Spot) => boolean) => home !== spot.path || known.find((one) => !one.vague && test(one)) === spot;
    if (spot.day) {
      const day = this.dayOf(item);
      return split !== 'kind' && spot.day.year === day.year && (!spot.day.month || spot.day.month === day.month);
    }
    if (spot.group) return !isByDate(split) && spot.group === item.group && isBest(({ group }) => group === spot.group);
    if (split !== 'auto') return false;
    return !spot.use || (spot.use === item.use?.name && isBest(({ use }) => use === spot.use));
  }

  // ── 손으로 고친 폴더와 새 폴더 ──────────────────────────────

  private real = (key: string): string => (this.alias.has(key) ? this.real(this.alias.get(key)!) : key);

  applyHand() {
    const { places, folders } = this.wish.hand;
    for (const item of this.items) {
      const to = places[this.pathOf(item)];
      if (!to || this.outside.has(item)) continue;
      if (!this.paths.has(to.key) && !this.fresh.has(to.key)) this.fresh.set(to.key, { ...to, parent: this.paths.has(to.parent) ? to.parent : '', reason: '직접 옮김' });
      this.target.set(item, to.key);
    }
    for (const [key, edit] of [...this.askedFolders(), ...Object.entries(folders)]) {
      const made = this.fresh.get(key);
      const { into } = edit;
      const name = edit.name && clean(edit.name);
      if (name && made) this.fresh.set(key, { ...made, name });
      else if (name && key && this.titles.has(key)) this.retitle(key, name, 'hand', '직접 고침');
      if (!made || into === undefined) continue;
      if (into === '') for (const [item, to] of this.target) if (to === key) this.target.set(item, this.homeOf(item));
      // 합칠 폴더가 그 사이에 이름을 내주었으면 그 이름을 받은 폴더로 간다. 서로에게 합치라고 하면 먼저 고친 대로 둔다.
      const aim = into && this.titles.has(into) && !this.keepsName(into) ? this.ownerOf(into) ?? into : into;
      if (!aim || this.real(aim) === key || !(this.fresh.has(aim) || this.paths.has(aim))) continue;
      this.alias.set(key, aim);
      this.fill(aim);
    }
  }

  /** ‘사진’ 폴더를 ‘여행’으로 바꿔 달라는 부탁. 그런 이름의 폴더가 이미 있으면 거기에 합친다. */
  private askedFolders(): [string, FolderEdit][] {
    const all = [...this.fresh.values(), ...[...this.titles].slice(1).filter(([key]) => this.keepsName(key)).map(([key, { name }]) => ({ key, name }))];
    return this.asked('folder').flatMap(({ from, to }): [string, FolderEdit][] => {
      const found = all.find(({ name }) => keyOf(name) === keyOf(from));
      if (!found) return [];
      const isFresh = this.fresh.has(found.key);
      if (!to) return isFresh ? [[found.key, { into: '' }]] : [];
      const into = all.find(({ key, name }) => keyOf(name) === keyOf(to) && key !== found.key);
      return [[found.key, into && isFresh ? { into: into.key } : { name: to }]];
    });
  }

  /** 든 것이 있는 새 폴더만 만든다. 같은 이름의 폴더가 이미 있으면 그것을 쓴다. */
  makeFolders() {
    const wanted = new Set<string>();
    for (const to of this.target.values()) for (let key = this.real(to); this.fresh.has(key); key = this.real(this.fresh.get(key)!.parent)) wanted.add(key);
    // 확장자가 없는 파일은 폴더와 이름이 겹칠 수 있다.
    for (const item of this.items) if (!item.name.ext && !this.usedIn(this.homeOf(item)).has(lower(item.file.name))) this.usedIn(this.homeOf(item)).set(lower(item.file.name), null);
    const make = (key: string) => {
      const one = this.fresh.get(key)!;
      if (this.alias.has(key) || this.paths.has(key)) return;
      if (this.fresh.has(this.real(one.parent))) make(this.real(one.parent));
      const parent = this.real(one.parent);
      const siblings = this.usedIn(parent);
      const name = clean(one.name) || '새 폴더';
      const there = siblings.get(lower(name));
      if (there) return void this.alias.set(key, there);
      let unique = name;
      for (let turn = 2; siblings.has(lower(unique)); turn += 1) unique = `${name}${this.style.gap}${turn}`;
      siblings.set(lower(unique), key);
      this.paths.set(key, join(this.paths.get(parent)!, unique));
      this.made.push({ ...one, name: unique, parent });
    };
    for (const key of wanted) make(key);
    for (const [item, to] of this.target) this.target.set(item, this.real(to));

    // 더 안쪽에 있는 폴더의 이름은 파일이 갈 자리를 정하는 데 쓰지 않는다. 옮긴 다음에 들어 있을 것을 보고 짓는다.
    const inside = new Map<string, Item[]>();
    for (const item of this.items) {
      for (let key = item.left ? '' : this.target.get(item)!; key; key = dirOf(key)) gather(inside, key, item);
    }
    this.look.folders.forEach((_, index) => {
      if (index && this.parents[index]) this.nameFolder(index, () => inside.get(this.keys[index]!) ?? []);
    });
  }

  // ── 파일의 이름 ─────────────────────────────────────────────

  /** 한 폴더에 모인 똑같은 파일은 이름이 가장 나은 것 하나만 남긴다. */
  dropTwins() {
    if (!this.on('same')) return;
    const worth = (item: Item) => {
      const { tail, blank, made, marks } = item.name;
      return [Number(this.touched(item)), Number(tail !== null), Number(blank || item.titled), Number(made !== null), marks.length, item.file.modified];
    };
    for (const group of this.facts.same) {
      const together = new Map<string, Item[]>();
      for (const at of group) {
        const item = this.items[at];
        if (item) gather(together, this.target.get(item)!, item);
      }
      for (const list of together.values()) {
        const [keep, ...rest] = [...list].sort((a, b) => {
          const [x, y] = [worth(a), worth(b)];
          return x.map((value, index) => value - y[index]!).find((difference) => difference) ?? compareNames(this.pathOf(a), this.pathOf(b));
        });
        for (const item of rest) if (!item.left && this.touched(item) && !this.byHand(item)) this.twins.set(item, keep!);
      }
    }
  }

  nameFiles() {
    for (const [item, to] of this.target) if (!this.twins.has(item)) gather(this.gathered, to, item);
    const folderOf = (key: string) => key && this.nameOf(key);
    // 새로 만든 폴더의 이름도 따른다. 비어서 없어질 폴더의 이름은 따르지 않는다.
    const again = this.on('gap') ? spellOf(
      [...this.gathered.values()].flatMap((list) => list.filter(isSpoken).map(({ words }) => words.join(' '))),
      [...this.spots.flatMap(({ vague }, index) => (index && !vague && !this.nested.has(index) && !this.emptied.has(index) ? this.spotAt(index).words.join(' ') : [])), ...this.made.map(({ name }) => wordsOf(name).join(' '))],
    ) : this.read.spell;
    for (const [to, list] of this.gathered) {
      const folder = folderOf(to);
      const spell = (text: string) => spelled(again(this.read.spell(text)), folder);
      const taken = [...list.filter((item) => !this.touched(item)).map(({ file }) => file.name), ...this.usedIn(to).keys()];
      const named = rename(list.filter(this.touched), taken, {
        style: this.style, on: this.on, stamp: this.wish.stamp, swaps: this.asked('swap'), detailOf: this.detailOf, spell,
        handOf: (item) => this.wish.hand.names[this.pathOf(item)] ?? (item.left ? item.file.name : undefined),
      });
      for (const [item, final] of named) this.finals.set(item, final);
    }
  }

  private nameOf = (key: string) => this.titles.get(key)?.name ?? this.made.find((one) => one.key === key)!.name;

  // ── 비는 폴더 ───────────────────────────────────────────────

  /** 옮겨야 하는지. 겹친 폴더는 안쪽으로 모은 다음 하나로 줄이므로, 열쇠가 같아도 옮길 수 있다. */
  private shifts = (item: Item) => this.paths.get(this.target.get(item)!) !== this.look.folders[item.file.folder]!.path;
  /** 옮기거나 휴지통으로 보내서 제 폴더를 떠나는 파일의 번호 */
  leaving = () => this.items.filter((item) => this.twins.has(item) || this.shifts(item)).map(({ at }) => at);

  /** 폴더의 번호마다 정리한 뒤에 남는 것의 수. `strict`가 아니면 Windows가 만든 것은 세지 않는다. */
  private remains(strict: boolean): number[] {
    const remains = this.look.folders.map(({ items }) => items);
    const at = new Map(this.look.folders.map(({ path }, index) => [path, index]));
    const come = (key: string) => {
      const index = at.get(this.paths.get(key)!);
      if (index !== undefined) remains[index]! += 1;
    };
    for (const item of this.items) {
      const leaves = this.twins.has(item) || this.shifts(item);
      if (leaves || (!strict && LEFTOVERS.has(lower(item.file.name)))) remains[item.file.folder]! -= 1;
      if (leaves && !this.twins.has(item)) come(this.target.get(item)!);
    }
    for (const { parent } of this.made) come(parent);
    return remains;
  }

  findEmpty() {
    if (!this.on('empty')) return;
    const remains = this.remains(false);
    for (let index = remains.length - 1; index > 0; index -= 1) {
      if (!this.usable(index) || remains[index]! > 0 || this.out.has(this.look.folders[index]!.path)) continue;
      this.emptied.add(index);
      remains[this.parents[index]!]! -= 1;
    }
  }

  /** 정리하고 나면 폴더 하나만 든 폴더. 압축을 풀면 이렇게 겹치기 쉽다. */
  findNested(): number[] {
    if (!this.on('nested')) return [];
    const remains = this.remains(true);
    for (const index of this.emptied) remains[this.parents[index]!]! -= 1;
    return this.look.folders.flatMap(({ path }, index) => {
      if (!index || !this.usable(index) || this.emptied.has(index) || remains[index] !== 1 || this.out.has(path)) return [];
      const [only, more] = this.children[index]!.filter((child) => !this.emptied.has(child));
      const nests = only !== undefined && more === undefined && this.usable(only) && alike(this.spotAt(index), this.spotAt(only));
      return nests && !this.clashes(index, only) ? [only] : [];
    });
  }

  /** 이름을 내줄 수 있었는데 몰랐던 폴더. 비어서 없어지므로 다음에는 그 이름을 쓸 수 있다. */
  findVacated = () => [...this.emptied].filter((index) => this.wanted.has(this.keys[index]!));

  /** 하나로 줄이려면 바깥 폴더에 안쪽 폴더만 남아야 하고, 이름을 내준 폴더는 정말로 비어야 한다. */
  isSound(): boolean {
    const remains = this.remains(true);
    for (const index of this.emptied) remains[this.parents[index]!]! -= 1;
    return [...this.nested].every((index) => this.emptied.has(index) || remains[this.parents[index]!] === 1)
      && [...this.hint.vacated].every((index) => this.emptied.has(index) || this.keepsName(this.keys[index]!));
  }

  // ── 그림과 할 일 ────────────────────────────────────────────

  finish(): Plan {
    const { look, paths, target, twins } = this;
    const changes = new Map<number, Change>();
    for (const item of this.items) {
      const same = twins.get(item) ?? null;
      const { name, why } = (!same && this.finals.get(item)) || { name: item.file.name, why: [] };
      const to = same ? this.homeOf(item) : target.get(item)!;
      const moved = to !== this.homeOf(item);
      if (same || moved || name !== item.file.name) changes.set(item.at, { item, path: this.pathOf(item), to, moved, name, why: same ? ['same'] : name === item.file.name ? [] : why, same });
    }
    const order = (a: Item, b: Item) => compareNames(changes.get(a.at)?.name ?? a.file.name, changes.get(b.at)?.name ?? b.file.name);
    const contents = (key: string) => (this.gathered.get(key) ?? []).filter(({ left }) => left !== 'hidden').sort(order);
    const places: Place[] = look.folders.flatMap(({ kept }, index) => {
      if (index && this.nested.has(index)) return [];
      const key = this.keys[index]!;
      const { name, was, reason } = this.titles.get(key)!;
      const gone = this.emptied.has(index);
      return [{ key, parent: index ? this.keys[this.parents[index]!]! : null, name: gone ? was : name, was, reason: gone ? '비어 있음' : reason, kept, items: contents(key), gone }];
    });
    for (const { key, parent, name, reason } of this.made) places.push({ key, parent, name, was: null, reason, kept: null, items: contents(key), gone: false });

    const deepest = <T>(list: T[], path: (one: T) => string) => [...list].sort((a, b) => depthOf(path(b)) - depthOf(path(a)));
    const folderAt = (index: number) => look.folders[index]!.path;
    const steps: TidyPlan = {
      copies: [...twins].map(([item, keep]) => ({ path: this.pathOf(item), same: this.pathOf(keep) })),
      folders: this.made.map(({ key }) => paths.get(key)!),
      moves: this.items.filter((item) => !twins.has(item) && (changes.has(item.at) || this.shifts(item)))
        .map((item) => ({ from: this.pathOf(item), to: join(paths.get(target.get(item)!)!, changes.get(item.at)?.name ?? item.file.name) })),
      emptied: deepest([...this.emptied].map(folderAt), (path) => path),
      lifted: deepest([...this.nested].filter((index) => !this.emptied.has(index)).map((index) => ({ from: folderAt(index), to: folderAt(this.parents[index]!) })), ({ from }) => from),
      renames: deepest(look.folders.flatMap(({ path }, index) => {
        if (!index || this.nested.has(index) || this.emptied.has(index)) return [];
        const { name } = this.titles.get(this.keys[index]!)!;
        return name === this.spots[index]!.name ? [] : [{ from: path, to: join(dirOf(path), name) }];
      }), ({ from }) => from),
    };

    const counts: Plan['counts'] = {};
    const add = (rule: Rule, n = 1) => n && (counts[rule] = (counts[rule] ?? 0) + n);
    for (const { why } of changes.values()) for (const one of why) if (one !== 'twin' && one !== 'swap' && one !== 'hand') add(one);
    this.keys.forEach((key, index) => {
      const { by, name, was } = this.titles.get(key)!;
      if (this.emptied.has(index)) add('empty');
      else if (this.nested.has(index)) add('nested');
      else if (by && by !== 'hand' && by !== 'nested' && name !== was) add(by);
    });
    const left: Plan['left'] = {};
    const leave = (why: Left | KeptFolder | 'out') => (left[why] = (left[why] ?? 0) + 1);
    for (const item of this.items) {
      if (this.outside.has(item)) leave('out');
      else if (item.left && !changes.has(item.at)) leave(item.left);
    }
    for (const { kept } of look.folders) if (kept) leave(kept);
    const total = this.items.filter((item) => !item.left && (item.file.folder === 0 || this.scope !== 'here')).length;
    return {
      style: this.style, scope: this.scope, items: this.items, outside: new Set([...this.outside].map(({ at }) => at)),
      total, places, homes: this.keys, changes, counts, left, steps,
    };
  }
}

function readNames({ look, details }: Facts, { off, style }: Wish): Read {
  const items = itemsOf(look);
  const known = off.includes('title') ? items : items.map((item) => titled(item, details.get(item.at)?.title));
  return {
    style: { ...styleOf(items.filter((item) => !item.left && !isGiven(item)).map(({ name }) => name)), ...style },
    ...(off.includes('gap') ? { items: known, spell: (text: string) => text } : respelled(known, spotsOf(look))),
  };
}

function draft(facts: Facts, wish: Wish, read: Read, hint: Hint): Draft {
  const made = new Draft(facts, wish, read, hint);
  made.placeFiles();
  made.applyHand();
  made.makeFolders();
  made.dropTwins();
  made.findEmpty();
  made.nameFiles();
  return made;
}

/** 처음부터 겹쳐 있던 폴더의 안쪽 */
function nestedNow({ look }: Facts, { off, hand }: Wish): Set<number> {
  const spots = spotsOf(look);
  const at = new Map(look.folders.map(({ path }, index) => [path, index]));
  return new Set(look.folders.flatMap(({ path, kept }, index) => {
    const outer = index ? at.get(dirOf(path))! : 0;
    const { path: outerPath, items } = look.folders[outer]!;
    return outer && !kept && items === 1 && !off.includes('nested') && !hand.out.includes(outerPath) && alike(spots[outer]!, spots[index]!) ? [index] : [];
  }));
}

export function plan(facts: Facts, wish: Wish): Plan {
  const read = readNames(facts, wish);
  let hint: Hint = { nested: nestedNow(facts, wish), loose: new Set(), vacated: new Set() };
  let best = draft(facts, wish, read, hint);
  // 파일을 옮기고 나서야 겹치거나 비는 폴더도 있다. 그 이름을 보고 처음부터 다시 짜야 두 번 정리할 일이 없다.
  for (let turn = 0; turn < 5; turn += 1) {
    const nested = best.findNested().filter((index) => !hint.nested.has(index));
    const vacated = best.findVacated().filter((index) => !hint.vacated.has(index));
    if (!nested.length && !vacated.length) break;
    hint = { nested: new Set([...hint.nested, ...nested]), loose: new Set([...hint.loose, ...best.leaving()]), vacated: new Set([...hint.vacated, ...vacated]) };
    const next = draft(facts, wish, read, hint);
    if (!next.isSound()) break;
    best = next;
  }
  return best.finish();
}
