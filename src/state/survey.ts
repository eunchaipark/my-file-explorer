/** 용량 살펴보기. 세는 일은 핵심이 하고, 여기서는 보고 있는 폴더의 것만 가져온다. */

import { create } from 'zustand';
import type { SurveyView } from '../bindings/core';
import { host, nextId } from '../lib/host';
import { isInside, pathKey } from '../lib/paths';
import { core } from './core';
import { reconcile } from './dirs';
import { folderOf, leaveSurvey, surveyOf, useTabs, type Pane, type Visit } from './tabs';
import { report } from './ui';

/** 휴대폰은 이 컴퓨터의 자리를 차지하지 않는다. */
export const canSurvey = (path: string) => !core().locations.some((item) => item.kind === 'phone' && isInside(path, item.path));

/** 세는 동안 이만큼마다 새로 가져온다. 다 세면 바로 온다. */
const PACE = 400;
/** 금방 다 셀 수 있는 폴더면 처음부터 다 센 것을 보여 준다. */
const FIRST = 100;
/** 떠난 뒤에도 이만큼은 세어 둔다. 뒤로 돌아오면 바로 나온다. 디스크 하나를 세어 두면 메모리를 수십 MB 쓴다. */
const KEEP = 5 * 60_000;

// ── 센 것 ─────────────────────────────────────────────────────

type Looks = Record<string, SurveyView>;

/** 폴더마다 마지막으로 가져온 것. 되돌아가면 바로 나온다. */
export const useSurvey = create<Looks>()(() => ({}));
/** 이만큼만 기억한다. */
const MANY = 60;

const lookKey = (root: string, dir: string, largest = false) => `${pathKey(root)}|${pathKey(dir)}|${largest}`;

/** 이 칸이 보고 있는 폴더를 센 것. 처음 들어온 폴더면 잠깐 없다. */
export function seenBy(looks: Looks, pane: Pane): SurveyView | undefined {
  const [survey, dir] = [surveyOf(pane), folderOf(pane)];
  return survey && dir !== null ? looks[lookKey(survey.root, dir, survey.largest)] : undefined;
}

/** 달라진 것이 없으면 화면을 다시 그리지 않는다. */
function show(key: string, view: SurveyView) {
  const looks = useSurvey.getState();
  const before = looks[key];
  if (before && JSON.stringify(before) === JSON.stringify(view)) return;
  view.largest = reconcile(before?.largest ?? [], view.largest);
  useSurvey.setState({ [key]: view });
  const old = Object.keys(looks).filter((other) => !watched(other));
  if (old.length > MANY) keepLooks((other) => other !== old[0]);
}

function keepLooks(wanted: (key: string) => boolean) {
  const all = Object.entries(useSurvey.getState());
  const kept = all.filter(([key]) => wanted(key));
  if (kept.length < all.length) useSurvey.setState(Object.fromEntries(kept), true);
}

// ── 세는 곳 ───────────────────────────────────────────────────

interface Count {
  id: number;
  /** 핵심이 세기 시작하면 끝난다. */
  begun: Promise<void>;
  /** 끝까지 센 것을 받았는지 */
  done: boolean;
  /** 떠난 뒤에 버릴 때를 재는 것 */
  leaving: number;
}

/** 이 창에서 세는 곳. 같은 곳을 두 칸에서 보면 한 번만 센다. */
const counts = new Map<string, Count>();

function forget(root: string) {
  const count = counts.get(root);
  if (!count) return;
  clearTimeout(count.leaving);
  counts.delete(root);
  keepLooks((key) => watched(key) || !key.startsWith(`${root}|`));
  // 시작하기도 전에 버리라고 하면 핵심이 모르고 지나친다.
  void count.begun.then(() => host.surveyForget(count.id)).catch(() => {});
}

async function lookAt(root: string, dir: string, largest: boolean, patience: number): Promise<SurveyView> {
  const key = pathKey(root);
  for (;;) {
    if (!counts.has(key)) {
      const id = nextId();
      counts.set(key, { id, begun: host.survey(id, root), done: false, leaving: 0 });
    }
    const count = counts.get(key)!;
    await count.begun;
    const view = await host.surveyLook(count.id, dir, largest, patience);
    if (view) {
      count.done = view.done;
      return view;
    }
    // 다른 곳을 여럿 세느라 핵심이 버렸다. 처음부터 다시 센다.
    if (counts.get(key) === count) counts.delete(key);
  }
}

async function reread(root: string, dir: string) {
  const count = counts.get(pathKey(root));
  if (count) await host.surveyReread(count.id, dir);
}

// ── 보고 있는 칸 ──────────────────────────────────────────────

/** 센 것을 다시 가져온다. `stale`이면 그 폴더를 다시 읽고 가져온다. */
type Wake = (stale: boolean) => void;
const watchers = new Map<Wake, string>();
const watched = (key: string) => [...watchers.values()].includes(key);

/** 무엇이 바뀌었다. 보고 있지 않은 폴더의 것은 이제 맞지 않을 수 있으므로 버린다. */
export function wakeSurveys(stale = false) {
  keepLooks(watched);
  for (const wake of watchers.keys()) wake(stale);
}

/**
 * 이 칸이 보고 있는 동안 센 것을 이어서 가져온다. 다 세었거나 멈춰 두었으면, 무엇이 바뀔 때까지 쉰다. 돌려주는 것을 부르면 그만둔다.
 * 전에 세어 둔 곳이면 먼저 그것을 보여 주고, 이 폴더만 다시 읽어 그사이에 다른 프로그램이 바꾼 것을 맞춘다.
 */
export function followSurvey(pane: string, root: string, dir: string, largest: boolean): () => void {
  let live = true;
  let busy = false;
  let again = false;
  let stale = false;
  const key = lookKey(root, dir, largest);
  const follow = async (patience: number) => {
    again = true;
    if (busy) return;
    busy = true;
    try {
      for (let wait = patience; live && again; wait = PACE) {
        again = false;
        if (stale) await reread(root, dir);
        stale = false;
        const view = await lookAt(root, dir, largest, wait);
        if (!live) return;
        if (view.outside) return leaveSurvey(pane);
        show(key, view);
        again ||= !view.done && !view.paused;
      }
    } catch (error) {
      counts.delete(pathKey(root));
      if (live) leaveSurvey(pane);
      report(error);
    } finally {
      busy = false;
    }
  };
  const wake = (changed: boolean) => {
    stale ||= changed;
    void follow(FIRST);
  };
  watchers.set(wake, key);
  if (counts.has(pathKey(root))) void follow(0).then(() => wake(true));
  else void follow(FIRST);
  return () => {
    live = false;
    watchers.delete(wake);
  };
}

export function pauseSurvey(root: string, paused: boolean) {
  const count = counts.get(pathKey(root));
  if (count) void host.surveyPause(count.id, paused).then(() => wakeSurveys());
}

export function countAgain(root: string) {
  forget(pathKey(root));
  wakeSurveys();
}

useTabs.subscribe(({ panes }, before) => {
  if (panes === before.panes) return;
  const all = Object.values(panes);
  const rootsOf = (visits: Visit[]) => new Set(visits.flatMap(({ survey }) => (survey ? [pathKey(survey.root)] : [])));
  const used = rootsOf(all.map((pane) => pane.visits[pane.at]!));
  const passed = rootsOf(all.flatMap((pane) => pane.visits));
  for (const [root, count] of counts) {
    if (used.has(root)) {
      clearTimeout(count.leaving);
      count.leaving = 0;
    } else if (!count.done && !passed.has(root)) {
      // 다 세기 전에 그만두었다. 뒤로 가도 나오지 않으므로 더 셀 까닭이 없다.
      forget(root);
    } else {
      count.leaving ||= window.setTimeout(forget, KEEP, root);
    }
  }
});
