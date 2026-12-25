/** 프로젝트에서 시키는 일. 앱으로 만들고, 보내기 좋게 묶는다. */

import { UserAttentionType } from '@tauri-apps/api/window';
import type { BuildGoal, BuildPlan, BundleExtras, BundlePlan, Job } from './bindings/core';
import { appWindow, host, nextId } from './lib/host';
import { parentOf } from './lib/paths';
import type { Obstacle } from './lib/projects';
import { activePane, folder, go, pickCount, placeOf, samePlace, type Place } from './state/tabs';
import { closeDialog, notify, openDialog, report, useUi } from './state/ui';

// ── 앱으로 만들기 ─────────────────────────────────────────────

/** 다시 확인하기 전에 막고 있던 것과, 그대로인 채로 다시 확인한 횟수 */
export interface Before {
  kind: Obstacle['kind'];
  tries: number;
}

/**
 * 앱으로 만든다. 먼저 갖춰야 하는 것이 있으면 알려 주고, 이 프로젝트에서 처음 실행하는 명령이면 보여 주고 묻는다.
 * 만들 수 없던 프로젝트면 `goal`이 없다. 이제 되는지부터 다시 본다.
 */
export async function build(path: string, goal: BuildGoal | null, before?: Before) {
  const blocked = (project: BuildPlan['project'], obstacle: Obstacle) => openDialog({
    kind: 'obstacle', project, goal, obstacle, tries: before?.kind === obstacle.kind ? before.tries + 1 : 0,
  });
  try {
    if (goal === null) {
      const project = await host.projectAt(path);
      if (project?.unbuildable) return blocked(project, { kind: project.unbuildable });
      goal = project?.goals[0] ?? null;
      if (goal === null) return closeDialog();
    }
    const plan = await host.planBuild(path, goal);
    if (plan.needs) blocked(plan.project, plan.needs);
    else if (plan.allowed) await start(plan, null);
    else openDialog({ kind: 'askBuild', plan });
  } catch (error) {
    closeDialog();
    report(error);
  }
}

async function start({ project, goal }: BuildPlan, agreed: string | null) {
  closeDialog();
  await host.build(project.path, goal, agreed);
}

/** 보여 준 명령을 실행해도 된다고 했다. */
export const agree = (plan: BuildPlan) => void start(plan, plan.command).catch(report);

/** 만든 파일이 있는 폴더를 열고 그 파일을 고른다. */
export function showResults({ results }: Pick<Job, 'results'>) {
  const dir = parentOf(results[0] ?? '');
  if (dir) go(activePane().id, folder(dir), results.filter((path) => parentOf(path) === dir));
}

/** 빌드를 시킬 때 보고 있던 것. 그동안 다른 일을 했는지 알아보는 데 쓴다. */
export interface Since {
  pane: string;
  place: Place;
  picks: number;
}

export const sinceNow = (): Since => ({ pane: activePane().id, place: placeOf(activePane()), picks: pickCount() });

const isUntouched = ({ pane, place, picks }: Since) =>
  !useUi.getState().dialog && activePane().id === pane && samePlace(placeOf(activePane()), place) && pickCount() === picks;

/** 빌드가 끝났다. 실패했으면 까닭을 보여 주고, 그동안 다른 일을 하지 않았으면 만든 파일을 바로 골라 준다. */
export function onBuilt(job: Job, since: Since) {
  if (job.phase === 'cancelled') {
    notify('빌드를 그만두었습니다');
    return void host.dismissJob(job.id);
  }
  // 몇 분씩 걸려서 다른 창에서 일하고 있기 쉽다. 작업 표시줄에서 알린다.
  if (!document.hasFocus()) void appWindow.requestUserAttention(UserAttentionType.Informational).catch(() => {});
  if (job.failures.length) {
    if (!useUi.getState().dialog) openDialog({ kind: 'record', job: job.id });
  } else if (isUntouched(since)) showResults(job);
}

// ── 묶기 ──────────────────────────────────────────────────────

const PLAIN: BundleExtras = { git: false, secrets: false };

/** 무엇이 들어가고 빠지는지 살펴본 다음 묻는다. 큰 프로젝트라 오래 걸리면 창부터 띄우고 기다린다. */
export async function planBundle(path: string, name: string) {
  const task = nextId();
  let waited = false;
  const show = (plan: BundlePlan | null) => openDialog({ kind: 'bundle', task, name, plan, extras: PLAIN });
  const isShown = () => {
    const { dialog } = useUi.getState();
    return dialog?.kind === 'bundle' && dialog.task === task;
  };
  const late = setTimeout(() => {
    waited = true;
    show(null);
  }, 200);
  try {
    const plan = await host.planBundle(task, path);
    // 기다리다가 닫았으면 다시 띄우지 않는다.
    if (!waited || isShown()) show(plan);
  } catch (error) {
    if (isShown()) closeDialog();
    report(error);
  } finally {
    clearTimeout(late);
  }
}

export function bundle({ project, dest }: BundlePlan, extras: BundleExtras) {
  closeDialog();
  void host.bundle(project.path, dest, extras).catch(report);
}
