/**
 * 폴더 정리. 무엇이 있는지는 핵심이 읽어 주고, 어떻게 바꿀지는 여기서 짠다.
 * 읽은 것과 고친 것은 이 창의 메모리에만 있고, 정리하던 화면으로 돌아갈 길이 없어지면 함께 사라진다.
 */

import { create } from 'zustand';
import type { AppError, TidyDetail, TidyLook, Untidy } from '../bindings/core';
import { host, nextId, toAppError } from '../lib/host';
import { pathKey, samePath, serverOf } from '../lib/paths';
import { FIRST_WISH, plan, type Facts, type Plan, type Scope, type Wish } from '../lib/tidy/plan';
import { alikeIn, dimIn, pathsOf } from '../lib/tidy/read';
import { isIdle } from '../lib/tidy/rows';
import { connectionOf, core, placeName } from './core';
import { canSurvey } from './survey';
import { endTidy, useTabs, type Pane } from './tabs';
import { report } from './ui';

/** 휴대폰과 보기 전용으로 연결한 곳은 정리하지 않는다. 나머지 까닭은 둘러본 다음에 핵심이 알려 준다. */
export const canTidy = (path: string) => canSurvey(path) && serverOf(path) === null && !connectionOf(core(), path)?.readOnly;

export interface Tidying {
  root: string;
  /** 둘러보기 전이면 null */
  facts: Facts | null;
  /** 여기서는 정리하지 않는 까닭 */
  refused: Untidy | null;
  error: AppError | null;
  /** 파일 안에서 읽을 것을 얼마나 읽었는지. 1이면 다 읽어서 정리할 수 있다. */
  read: number;
  wish: Wish;
  /** 앞서 바랐던 것과, 되돌리기 전에 바랐던 것 */
  past: Wish[];
  future: Wish[];
  /** 그림에서 보는 쪽. 처음에는 잠깐 ‘지금’을 보여 주고 ‘정리한 뒤’로 넘어간다. */
  shown: 'first' | 'now' | 'after';
  /** 자리가 좁아 하나만 보일 때 보는 쪽 */
  side: 'map' | 'names';
  /** ‘그대로 두는 것’을 펼쳤는지 */
  open: boolean;
  /** 이름을 고치고 있는 줄이나 폴더. 폴더는 그림과 목록 가운데 고치기 시작한 곳에서 고친다. */
  editing: { path: string } | { key: string; at: Tidying['side'] } | null;
}

/** 보는 모습. 고른 것과 달리 되돌리기에 들어가지 않는다. */
type Sight = Pick<Tidying, 'shown' | 'side' | 'open' | 'editing'>;

export const useTidy = create<Record<string, Tidying>>()(() => ({}));

export const tidyingAt = (all: Record<string, Tidying>, root: string | undefined): Tidying | undefined => (root === undefined ? undefined : all[pathKey(root)]);

const plans = new WeakMap<Facts, { wish: Wish; plan: Plan }>();

/** 본 것과 바라는 것이 그대로면 앞서 짠 것을 준다. */
export function planOf(facts: Facts, wish: Wish): Plan {
  const before = plans.get(facts);
  if (before?.wish === wish) return before.plan;
  const next = plan(facts, wish);
  plans.set(facts, { wish, plan: next });
  return next;
}

// ── 바라는 것 ─────────────────────────────────────────────────

const change = (key: string, next: Partial<Tidying>) => {
  const now = useTidy.getState()[key];
  if (now) useTidy.setState({ [key]: { ...now, ...next } });
};

export const lookTidy = (root: string, sight: Partial<Sight>) => change(pathKey(root), sight);

const MOST_PAST = 200;

/** 바라는 것을 고친다. 고친 것은 하나씩 되돌릴 수 있다. */
export function wishFor(root: string, next: (wish: Wish) => Wish) {
  const key = pathKey(root);
  const now = useTidy.getState()[key];
  if (!now) return;
  const wish = next(now.wish);
  if (wish === now.wish) return;
  change(key, { wish, past: [...now.past.slice(1 - MOST_PAST), now.wish], future: [] });
  if (wish.scope !== now.wish.scope) readMore(key);
}

export function undoWish(root: string) {
  const key = pathKey(root);
  const { wish, past = [], future = [] } = useTidy.getState()[key] ?? {};
  const last = past.at(-1);
  if (!wish || !last) return;
  change(key, { wish: last, past: past.slice(0, -1), future: [wish, ...future] });
  if (last.scope !== wish.scope) readMore(key);
}

export function redoWish(root: string) {
  const key = pathKey(root);
  const { wish, past = [], future = [] } = useTidy.getState()[key] ?? {};
  const [next, ...rest] = future;
  if (!wish || !next) return;
  change(key, { wish: next, past: [...past, wish], future: rest });
  if (next.scope !== wish.scope) readMore(key);
}

/** 보이는 대로 바꾼다. 시작하면 바뀌는 모습이 보이게 목록으로 돌아간다. */
export async function applyTidy(paneId: string, root: string) {
  const { facts, wish, read } = useTidy.getState()[pathKey(root)] ?? {};
  if (!facts || !wish || read !== 1) return;
  const made = planOf(facts, wish);
  if (isIdle(made)) return;
  try {
    await host.tidy(root, made.steps);
    endTidy(paneId, true);
  } catch (error) {
    report(error);
  }
}

// ── 읽기 ──────────────────────────────────────────────────────

interface Session {
  root: string;
  /** 파일마다 안에서 읽은 것과, 비교해 본 것끼리의 결과. 크기나 고친 때가 바뀐 파일만 다시 읽는다. */
  details: Map<string, TidyDetail>;
  pairs: Map<string, string[][]>;
  /** 핵심에 시켜 둔 일 */
  tasks: Set<number>;
  /** 새로 읽기 시작할 때마다 늘어난다. */
  turn: number;
  /** 보고 있는 칸의 수 */
  seen: number;
  /** 안 보는 동안 바뀌어서 다시 둘러봐야 하는지 */
  stale: boolean;
  /** 어느 범위까지 읽어서 보여 주고 있는지 */
  scope: Scope | null;
  waking: number;
  leaving: number;
}

const sessions = new Map<string, Session>();

/** 다 읽을 때까지 이만큼은 기다렸다가 보여 준다. 잠깐 뒤에 바뀔 이름을 먼저 보여 주면 어수선하다. */
const PATIENCE = 700;
/** 그 뒤로는 이만큼마다 읽은 데까지 보여 준다. */
const PACE = 400;
/** 한 번에 읽어 달라고 하는 파일의 수와, 함께 시키는 일의 수 */
const CHUNK = 48;
const AT_ONCE = 3;
/** 파일 하나를 들여다보는 품. 비교하느라 읽는 바이트와 견준다. */
const PEEK = 256 << 10;
/** 떠난 뒤에도 이만큼은 읽어 둔 것을 둔다. */
const KEEP = 5 * 60_000;

const stamps = new WeakMap<TidyLook, string[]>();
function stampsOf(look: TidyLook): string[] {
  let list = stamps.get(look);
  if (!list) stamps.set(look, (list = pathsOf(look).map((path, at) => `${path}|${look.files[at]!.size}|${look.files[at]!.modified}`)));
  return list;
}

/** 읽어 둔 것을 모아 본 것으로 만든다. */
function gather(session: Session, look: TidyLook, scope: Scope): Facts {
  const marks = stampsOf(look);
  const details = new Map(marks.flatMap((mark, at) => {
    const detail = session.details.get(mark);
    return detail ? [[at, detail] as const] : [];
  }));
  const at = new Map(pathsOf(look).map((path, index) => [path, index]));
  const same = alikeIn(look, scope).flatMap((group) => session.pairs.get(group.map((one) => marks[one]).join('\n')) ?? []);
  return { name: placeName(core(), session.root), look, details, same: same.map((group) => group.map((path) => at.get(path)!)) };
}

const isSameLook = (a: TidyLook, b: TidyLook) => JSON.stringify(a) === JSON.stringify(b);

/** 새로 읽기 시작한다. 앞서 읽던 것은 그만둔다. 돌려주는 것은 그사이에 또 새로 시작했는지 알려 준다. */
function begin(session: Session): () => boolean {
  const turn = (session.turn += 1);
  for (const id of session.tasks) void host.cancel(id);
  session.tasks.clear();
  return () => session.turn === turn;
}

async function ask<T>(session: Session, task: (id: number) => Promise<T>): Promise<T> {
  const id = nextId();
  session.tasks.add(id);
  try {
    return await task(id);
  } finally {
    session.tasks.delete(id);
  }
}

/** 폴더를 둘러보고, 이름을 짓는 데 필요한 것을 읽는다. */
async function look(key: string) {
  const session = sessions.get(key);
  if (!session) return;
  session.stale = false;
  const live = begin(session);
  try {
    const seen = await ask(session, (id) => host.tidyLook(id, session.root));
    if (!live()) return;
    if (seen.refused) return change(key, { facts: null, refused: seen.refused, error: null, read: 1 });
    const before = useTidy.getState()[key]?.facts?.look;
    // 달라진 것이 없으면 읽어 둔 것을 그대로 쓴다.
    await fill(key, session, before && isSameLook(before, seen) ? before : seen, live);
  } catch (error) {
    if (live()) change(key, { facts: null, refused: null, error: toAppError(error), read: 0 });
  }
}

/** 바라는 범위가 넓어졌으면 더 읽는다. */
function readMore(key: string) {
  const [session, now] = [sessions.get(key), useTidy.getState()[key]];
  if (!session || !now?.facts) return;
  const live = begin(session);
  void fill(key, session, now.facts.look, live).catch((error) => live() && change(key, { error: toAppError(error), facts: null }));
}

async function fill(key: string, session: Session, seen: TidyLook, live: () => boolean) {
  const { scope } = useTidy.getState()[key]!.wish;
  const [paths, marks] = [pathsOf(seen), stampsOf(seen)];
  const dim = dimIn(seen, scope).filter((at) => !session.details.has(marks[at]!));
  const alike = alikeIn(seen, scope).filter((group) => !session.pairs.has(group.map((at) => marks[at]).join('\n')));
  const work: { weight: number; run: (id: number) => Promise<void> }[] = [];
  for (let from = 0; from < dim.length; from += CHUNK) {
    const part = dim.slice(from, from + CHUNK);
    work.push({
      weight: part.length * PEEK,
      run: async (id) => {
        const details = await host.tidyDetails(id, session.root, part.map((at) => paths[at]!));
        part.forEach((at, i) => session.details.set(marks[at]!, details[i]!));
      },
    });
  }
  for (const group of alike) {
    work.push({
      weight: group.length * (seen.files[group[0]!]!.size + (PEEK >> 2)),
      run: async (id) => void session.pairs.set(group.map((at) => marks[at]).join('\n'), await host.tidySame(id, session.root, group.map((at) => paths[at]!))),
    });
  }

  const total = work.reduce((sum, { weight }) => sum + weight, 0);
  let done = 0;
  const show = (read: number) => {
    session.scope = read === 1 ? scope : null;
    change(key, { facts: gather(session, seen, scope), refused: null, error: null, read });
  };
  // 다시 둘러봐도 그대로면 화면을 다시 그리지 않는다.
  if (!work.length && session.scope === scope && useTidy.getState()[key]!.facts?.look === seen) return change(key, { read: 1 });
  if (!work.length) return show(1);
  // 이미 보여 주던 것이 있으면 그것을 둔 채로 얼마나 읽었는지만 알린다.
  if (useTidy.getState()[key]!.facts) change(key, { read: 0 });
  let shown = performance.now() - PACE + PATIENCE;
  const worker = async () => {
    for (let next = work.shift(); next; next = work.shift()) {
      await ask(session, next.run);
      if (!live()) return;
      done += next.weight;
      if (performance.now() - shown < PACE || !work.length) continue;
      shown = performance.now();
      show(Math.min(done / total, 0.99));
    }
  };
  // 느린 파일 하나를 읽는 동안에도 정해진 때에는 보여 준다.
  const late = window.setTimeout(() => live() && !useTidy.getState()[key]?.facts && show(Math.min(done / total, 0.99)), PATIENCE);
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  } finally {
    clearTimeout(late);
  }
  if (live()) show(1);
}

// ── 보고 있는 칸 ──────────────────────────────────────────────

/** 이 칸이 정리한 모습을 보고 있는 동안. 돌려주는 것을 부르면 그만 본다. */
export function followTidying(root: string): () => void {
  const key = pathKey(root);
  let session = sessions.get(key);
  if (!session) {
    session = { root, details: new Map(), pairs: new Map(), tasks: new Set(), turn: 0, seen: 0, stale: true, scope: null, waking: 0, leaving: 0 };
    sessions.set(key, session);
    const wish = useTidy.getState()[key]?.wish ?? FIRST_WISH;
    useTidy.setState({
      [key]: { root, facts: null, refused: null, error: null, read: 0, wish, past: [], future: [], shown: 'first', side: 'map', open: false, editing: null },
    });
  }
  session.seen += 1;
  if (session.stale) void look(key);
  return () => void (session.seen -= 1);
}

/** 정리하던 폴더의 안이 바뀌었다. 잇달아 바뀔 때는 잠잠해진 다음에 한 번만 둘러본다. */
export function wakeTidying(dirs: string[]) {
  for (const [key, session] of sessions) {
    if (!dirs.some((dir) => samePath(dir, session.root))) continue;
    session.stale = true;
    clearTimeout(session.waking);
    session.waking = window.setTimeout(() => sessions.get(key) === session && session.seen > 0 && session.stale && void look(key), 500);
  }
}

/** 새로 고침을 눌렀다. */
export function lookAgain(root: string | undefined) {
  if (root !== undefined) void look(pathKey(root));
}

function forget(key: string) {
  const session = sessions.get(key);
  if (!session) return;
  begin(session);
  clearTimeout(session.waking);
  clearTimeout(session.leaving);
  sessions.delete(key);
  const { [key]: _, ...rest } = useTidy.getState();
  useTidy.setState(rest, true);
}

/** 오래 떠나 있으면 읽은 것만 버린다. 바랐던 것은 돌아왔을 때 그대로다. */
function rest(key: string) {
  const session = sessions.get(key);
  if (!session) return;
  begin(session);
  session.leaving = 0;
  session.stale = true;
  session.details.clear();
  session.pairs.clear();
  change(key, { facts: null, read: 0 });
}

useTabs.subscribe(({ panes }, before) => {
  if (panes === before.panes || !sessions.size) return;
  const all: Pane[] = Object.values(panes);
  const rootsOf = (visits: { tidy?: string }[]) => new Set(visits.flatMap(({ tidy }) => (tidy === undefined ? [] : [pathKey(tidy)])));
  const used = rootsOf(all.map((pane) => pane.visits[pane.at]!));
  const passed = rootsOf(all.flatMap((pane) => pane.visits));
  for (const [key, session] of [...sessions]) {
    if (used.has(key)) {
      clearTimeout(session.leaving);
      session.leaving = 0;
    } else if (!passed.has(key)) forget(key);
    else session.leaving ||= window.setTimeout(rest, KEEP, key);
  }
});
