/** 읽은 폴더를 기억해 두었다가 다시 열 때 바로 보여 주고, 뒤에서 새로 읽어 바뀐 것만 고친다. */

import { create } from 'zustand';
import type { AppError, Entry, ListingPart } from '../bindings/core';
import { host, nextId, toAppError } from '../lib/host';
import { follower, nameOf, parentOf, pathKey, serverOf } from '../lib/paths';

export interface Dir {
  path: string;
  entries: Entry[];
  /** 읽기가 한 번은 끝났는지. 열지 못한 것도 끝난 것이다. */
  ready: boolean;
  /** 목록을 끝까지 읽은 적이 있는지 */
  listed: boolean;
  error: AppError | null;
}

const MAX = 80;

export const useDirs = create<Record<string, Dir>>()(() => ({}));

interface Reading {
  id: number;
  quiet: boolean;
  /** 읽는 동안 또 바뀌어서 다시 읽어야 하는지 */
  again: boolean;
  done: Promise<void>;
}

const reading = new Map<string, Reading>();
/** 오래 안 쓴 것부터 */
const recency = new Set<string>();
/** 지금 화면에 있는 폴더. 이것들은 기억에서 지우지 않는다. */
let shown = new Set<string>();
/** 그 가운데 안의 폴더를 펼쳐 보거나 하위 폴더까지 한꺼번에 보고 있는 것 */
let deep = '';

const empty = (path: string): Dir => ({ path, entries: [], ready: false, listed: false, error: null });

function touch(key: string) {
  recency.delete(key);
  recency.add(key);
}

function put(key: string, dir: Dir) {
  useDirs.setState({ [key]: dir });
}

function forget(keys: string[]) {
  if (keys.length === 0) return;
  const dirs = { ...useDirs.getState() };
  for (const key of keys) {
    delete dirs[key];
    recency.delete(key);
  }
  useDirs.setState(dirs, true);
}

const SAME: (keyof Entry)[] = ['path', 'size', 'modified', 'created', 'isDir', 'hidden', 'system', 'readOnly', 'isLink'];

/** 바뀌지 않은 항목은 예전 것을 그대로 쓴다. 그 줄은 다시 그리지 않는다. */
export function reconcile(before: Entry[], after: Entry[]): Entry[] {
  const known = new Map(before.map((entry) => [entry.path, entry]));
  const merged = after.map((entry) => {
    const old = known.get(entry.path);
    return old && SAME.every((field) => old[field] === entry[field]) ? old : entry;
  });
  return merged.length === before.length && merged.every((entry, i) => entry === before[i]) ? before : merged;
}

/** `visit`은 사용자가 이 폴더로 들어올 때 참이다. `quiet`이면 새로 접속하거나 로그인을 묻지 않는다. */
export function readDir(path: string, visit = false, quiet = !visit): Promise<void> {
  const key = pathKey(path);
  touch(key);
  const running = reading.get(key);
  if (running?.quiet && !quiet) {
    // 뒤에서 읽다가 접속하지 않은 곳이라 그만두었으면, 이번에는 접속해서 읽는다.
    return running.done.then(() => (useDirs.getState()[key]?.error ? readDir(path, visit, quiet) : undefined));
  }
  if (running) {
    running.again ||= !visit;
    return running.done;
  }
  if (!useDirs.getState()[key]) put(key, empty(path));
  const id = nextId();
  const done = host.listDir(id, path, visit, quiet).then(
    (entries) => finish(key, id, (dir) => ({ path, entries: reconcile(dir.entries, entries), ready: true, listed: true, error: null })),
    (error) => {
      const problem = toAppError(error);
      // 오래 쓰지 않아 끊어 둔 곳이면 보던 목록을 그대로 둔다. 다음에 누를 때 저절로 이어진다.
      const kept = (dir: Dir) => problem.code === 'cancelled' || (problem.code === 'notConnected' && dir.listed);
      finish(key, id, (dir) => (kept(dir) ? dir : { ...dir, ready: true, error: problem }));
    },
  );
  reading.set(key, { id, quiet, again: false, done });
  return done;
}

/** 다시 이어진 곳처럼, 보고 있는 폴더 가운데 `wanted`인 것을 새로 읽는다. */
export function readAgain(wanted: (path: string) => boolean) {
  for (const key of shown) {
    const dir = useDirs.getState()[key];
    if (dir && !reading.has(key) && wanted(dir.path)) void readDir(dir.path);
  }
}

/** 열지 못했던 곳을 처음부터 다시 연다. */
export function retryDir(path: string) {
  const key = pathKey(path);
  if (!reading.has(key)) forget([key]);
  void readDir(path, true);
}

function finish(key: string, id: number, change: (dir: Dir) => Dir) {
  const run = reading.get(key);
  if (run?.id !== id) return;
  reading.delete(key);
  const dir = useDirs.getState()[key];
  if (!dir) return;
  const next = change(dir);
  if (next.entries !== dir.entries || next.ready !== dir.ready || next.listed !== dir.listed || next.error !== dir.error) put(key, next);
  if (run.again) void readDir(dir.path);
  const extra = [...recency].filter((other) => !shown.has(other)).slice(0, Math.max(0, recency.size - MAX));
  forget(extra);
}

/** 읽는 데 오래 걸리는 폴더는 앞부분이 먼저 온다. */
export function onListingPart({ id, entries }: ListingPart) {
  for (const [key, run] of reading) {
    const dir = useDirs.getState()[key];
    if (run.id === id && dir && !dir.ready) put(key, { ...dir, entries: dir.entries.concat(entries) });
  }
}

/**
 * 이 창에서 보는 폴더가 달라졌다. 안 보게 된 폴더를 아직 읽는 중이면 그만둔다. 그 가운데 `trees`는 안의 폴더를 펼쳐 보고 있는 것이고,
 * `whole`은 하위 폴더까지 한꺼번에 보고 있는 것이다. 이제 막 보기 시작한 폴더를 돌려준다.
 */
export function setShown(paths: string[], trees: string[], whole: string[]): string[] {
  const next = new Map(paths.map((path) => [pathKey(path), path]));
  const roots = [trees, whole].map((list) => list.map(pathKey).sort().join('|')).join('||');
  if (roots === deep && next.size === shown.size && [...next.keys()].every((key) => shown.has(key))) return [];
  const fresh = [...next].filter(([key]) => !shown.has(key)).map(([, path]) => path);
  for (const [key, run] of reading) {
    if (shown.has(key) && !next.has(key)) {
      void host.cancel(run.id);
      reading.delete(key);
      if (!useDirs.getState()[key]?.ready) forget([key]);
    }
  }
  shown = new Set(next.keys());
  deep = roots;
  const local = (path: string) => serverOf(path) === null;
  void host.watch([...next.values()].filter(local), trees.filter(local), whole.filter(local));
  return fresh;
}

/** 폴더 안이 바뀌었다. 보고 있으면 새로 읽고, 아니면 잊는다. */
export function onDirsChanged(paths: string[]) {
  for (const path of paths) {
    const key = pathKey(path);
    if (!useDirs.getState()[key]) continue;
    if (shown.has(key)) void readDir(path);
    else forget([key]);
  }
}

/** 이름을 바꾼 것을 목록에 바로 적는다. 큰 폴더를 다시 읽는 동안 옛 이름이 도로 보이지 않게 한다. */
export function onRenamed(from: string, to: string) {
  const key = pathKey(parentOf(from) ?? '');
  const dir = useDirs.getState()[key];
  if (dir) put(key, { ...dir, entries: dir.entries.map((entry) => (entry.path === from ? { ...entry, path: to, name: nameOf(to) } : entry)) });
}

/** 폴더가 통째로 옮겨졌다. 예전 자리에서 읽은 것은 모두 잊는다. */
export function onMoved(moved: [string, string][]) {
  const follow = follower(moved);
  forget(Object.keys(useDirs.getState()).filter((key) => follow(key) !== key));
}
