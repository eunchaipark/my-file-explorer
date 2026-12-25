/**
 * 디스크 정리. 찾고 지우는 일은 핵심이 하고, 여기서는 찾은 것을 이어서 가져오고 무엇을 골랐는지 적어 둔다.
 * 모두 이 창의 메모리에만 있고, 정리하던 화면으로 돌아갈 길이 없어지면 함께 사라진다.
 */

import { create } from 'zustand';
import type { AppError, CleanItem, CleanKind, CleanView } from '../bindings/core';
import {
  absorb, EMPTY, forgetItems, ORDER, pickItems, pickKind, picksOf, question, rechoose, rowKey, tally, UNTOUCHED, type Choice, type Groups,
} from '../lib/clean';
import { host, nextId, toAppError } from '../lib/host';
import { pathKey, samePath } from '../lib/paths';
import { core, useCore, type CoreState } from './core';
import { cleanOf, selectFor, useTabs, type Pane } from './tabs';
import { confirm, report } from './ui';

/** 이 컴퓨터에 달린 디스크만 정리한다. 네트워크의 것은 다른 사람도 쓴다. */
export const canClean = (path: string) => core().disks.some((disk) => (disk.kind === 'fixed' || disk.kind === 'removable') && samePath(disk.path, path));

export interface Cleaning {
  root: string;
  groups: Groups;
  choice: Choice;
  /** 아직 찾는 중인 갈래 */
  searching: readonly CleanKind[];
  /** 지금까지 살펴본 내 파일의 수 */
  seen: number;
  /** 펼친 갈래 */
  open: readonly CleanKind[];
  error: AppError | null;
}

export const useClean = create<Record<string, Cleaning>>()(() => ({}));

export const cleaningAt = (all: Record<string, Cleaning>, root: string | undefined): Cleaning | undefined => (root === undefined ? undefined : all[pathKey(root)]);

const UNSEEN = { groups: EMPTY, searching: ORDER, seen: 0, error: null };

function change(key: string, next: Partial<Cleaning>) {
  const now = useClean.getState()[key];
  if (now) useClean.setState({ [key]: { ...now, ...next } });
}

// ── 고르기 ────────────────────────────────────────────────────

/** 고르거나 뺀다. 갈래를 통째로 하려면 `kinds`에 넣는다. */
export function pick(root: string, { kinds = [], items = [] }: { kinds?: readonly CleanKind[]; items?: readonly CleanItem[] }, on: boolean) {
  const key = pathKey(root);
  const now = useClean.getState()[key];
  if (!now) return;
  let choice = pickItems(now.choice, items, on);
  for (const kind of kinds) choice = pickKind(choice, now.groups[kind], on);
  change(key, { choice, groups: rechoose(now.groups, new Set([...kinds, ...items.map(({ kind }) => kind)]), choice) });
}

/** 갈래를 펼치거나 접는다. */
export function unfoldKind(root: string, kind: CleanKind, on: boolean) {
  const key = pathKey(root);
  const now = useClean.getState()[key];
  if (now && now.open.includes(kind) !== on) change(key, { open: on ? [...now.open, kind] : now.open.filter((one) => one !== kind) });
}

/** 이 창에서 비우는 중인지 */
export const isCleaning = ({ jobs }: Pick<CoreState, 'jobs'> = core()) => jobs.some(({ kind, phase }) => kind === 'clean' && phase !== 'done' && phase !== 'cancelled');

/** 고른 것을 비운다. 묻는 동안 더 찾은 것은 넣지 않고, 물을 때 보고 있던 것만 지운다. */
export async function startClean(root: string) {
  const key = pathKey(root);
  const [now, session] = [useClean.getState()[key], sessions.get(key)];
  if (!now || !session?.id || isCleaning()) return;
  const [id, picks, asked] = [session.id, picksOf(now.groups), question(tally(now.groups))];
  if (!picks.length || (asked && !(await confirm(asked)))) return;
  await host.clean(id, picks).catch(report);
}

// ── 찾은 것 가져오기 ──────────────────────────────────────────

interface Session {
  root: string;
  /** 핵심에 맡긴 번호. 아직 맡기지 않았으면 0 */
  id: number;
  /** 어디까지 가져왔는지 */
  turn: number;
  /** 가져오는 중인지와, 그사이에 또 가져올 일이 생겼는지 */
  busy: boolean;
  again: boolean;
  /** 보고 있는 칸의 수 */
  watched: number;
  waking: number;
  /** 마지막으로 다시 살펴보게 한 때 */
  checked: number;
  leaving: number;
}

const sessions = new Map<string, Session>();

/** 바뀌었다는 알림이 잇달아 올 때 이만큼 모으고, 다시 살펴보는 일은 이만큼씩 띄운다. */
const GATHER = 400;
const REST = 3000;
/** 떠난 뒤에도 이만큼은 찾아 둔 것을 둔다. */
const KEEP = 5 * 60_000;

/** 찾은 것을 이어서 가져온다. 다 찾을 때까지, 보고 있는 동안만 한다. */
async function follow(key: string, session: Session) {
  session.again = true;
  if (session.busy) return;
  session.busy = true;
  try {
    while (session.again && session.watched > 0) {
      session.again = false;
      if (!session.id) await host.cleanStart((session.id = nextId()), session.root);
      const { id } = session;
      const view = await host.cleanLook(id, session.turn);
      // 기다리는 동안 처음부터 다시 찾기로 했으면 버린다. 핵심이 찾은 것을 버렸어도 다시 찾는다.
      if (session.id !== id) session.again = true;
      else if (!view) restart(key, session);
      else {
        session.turn = view.turn;
        show(key, view);
        session.again ||= view.searching.length > 0;
      }
    }
  } catch (error) {
    change(key, { error: toAppError(error) });
  } finally {
    session.busy = false;
  }
}

function show(key: string, view: CleanView) {
  const now = useClean.getState()[key];
  if (!now) return;
  const { groups, gone } = absorb(now.groups, view, now.choice);
  const searching = view.searching.length === now.searching.length ? now.searching : view.searching;
  if (!view.items.length && !gone.length && searching === now.searching && view.seen === now.seen && !now.error) return;
  change(key, { groups, searching, seen: view.seen, choice: forgetItems(now.choice, gone), error: null });
  if (gone.length) unselect(now.root, new Set(gone.map(rowKey)));
}

/** 없어진 것을 골라 두고 있으면, 이제 없는 파일을 미리 보고 있게 된다. */
function unselect(root: string, gone: Set<string>) {
  for (const pane of Object.values(useTabs.getState().panes) as Pane[]) {
    const now = cleanOf(pane);
    if (now === undefined || !samePath(now, root)) continue;
    const left = [...pane.selected].filter((path) => !gone.has(path));
    const cursor = pane.cursor !== null && gone.has(pane.cursor) ? null : pane.cursor;
    if (left.length < pane.selected.size || cursor !== pane.cursor) selectFor(pane.id, left, cursor);
  }
}

/** 핵심에 맡긴 것을 거두고, 다음에 가져올 때 처음부터 다시 찾게 한다. 고른 것과 펼친 것은 그대로다. */
function restart(key: string, session: Session) {
  if (session.id) void host.cleanForget(session.id).catch(() => {});
  Object.assign(session, { id: 0, turn: 0, again: true });
  change(key, UNSEEN);
}

/** 찾아 둔 것이 아직 그대로인지 다시 살펴보게 하고, 달라진 것을 가져온다. */
function recheck(key: string, session: Session) {
  if (!session.id || session.waking) return;
  session.waking = window.setTimeout(async () => {
    session.waking = 0;
    if (!session.id || !session.watched || sessions.get(key) !== session) return;
    session.checked = performance.now();
    await host.cleanRecheck(session.id).catch(() => {});
    void follow(key, session);
  }, Math.max(GATHER, session.checked + REST - performance.now()));
}

// ── 보고 있는 칸 ──────────────────────────────────────────────

/** 이 칸이 디스크를 정리하는 동안. 돌려주는 것을 부르면 그만 본다. */
export function followCleaning(root: string): () => void {
  const key = pathKey(root);
  let session = sessions.get(key);
  if (!session) {
    session = { root, id: 0, turn: 0, busy: false, again: false, watched: 0, waking: 0, checked: -REST, leaving: 0 };
    sessions.set(key, session);
    useClean.setState({ [key]: { root, ...UNSEEN, choice: UNTOUCHED, open: [] } });
  }
  session.watched += 1;
  // 떠나 있는 동안 파일을 옮겼거나 켜져 있던 앱을 껐을 수도 있다.
  recheck(key, session);
  void follow(key, session);
  return () => void (session.watched -= 1);
}

/** 파일이 바뀌었거나 창으로 돌아왔다. 켜져 있던 앱을 닫고 온 것일 수도 있다. */
export function wakeCleaning() {
  for (const [key, session] of sessions) if (session.watched) recheck(key, session);
}

window.addEventListener('focus', wakeCleaning);

// 다 비웠으면 핵심이 그 자리의 크기를 이미 다시 재 두었다. 다시 살펴보기를 기다리지 않고 바로 가져온다.
useCore.subscribe((now, before) => {
  if (!sessions.size || now.jobs === before.jobs || !isCleaning(before) || isCleaning(now)) return;
  for (const [key, session] of sessions) void follow(key, session);
});

/** 새로 고침을 눌렀다. */
export function searchAgain(root: string | undefined) {
  const key = root === undefined ? '' : pathKey(root);
  const session = sessions.get(key);
  if (!session) return;
  restart(key, session);
  void follow(key, session);
}

function forget(key: string, session: Session) {
  restart(key, session);
  clearTimeout(session.waking);
  clearTimeout(session.leaving);
  sessions.delete(key);
  const { [key]: _, ...rest } = useClean.getState();
  useClean.setState(rest, true);
}

useTabs.subscribe(({ panes }, before) => {
  if (panes === before.panes || !sessions.size) return;
  const all: Pane[] = Object.values(panes);
  const rootsOf = (visits: { clean?: string }[]) => new Set(visits.flatMap(({ clean }) => (clean === undefined ? [] : [pathKey(clean)])));
  const used = rootsOf(all.map((pane) => pane.visits[pane.at]!));
  const passed = rootsOf(all.flatMap((pane) => pane.visits));
  for (const [key, session] of [...sessions]) {
    if (used.has(key)) {
      clearTimeout(session.leaving);
      session.leaving = 0;
    } else if (!passed.has(key)) forget(key, session);
    else {
      session.leaving ||= window.setTimeout(() => {
        session.leaving = 0;
        restart(key, session);
      }, KEEP);
    }
  }
});
