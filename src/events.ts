/** 핵심이 보내는 알림을 화면의 상태에 옮긴다. */

import { selectWhenListed, showFolder, undo } from './actions';
import type { CoreEvent, Job } from './bindings/core';
import { onBuilt, showResults, sinceNow, type Since } from './build';
import { stripIndex, useDrag } from './drag';
import { host, onCore, toAppError } from './lib/host';
import { finished } from './lib/messages';
import { nameOf, parentOf } from './lib/paths';
import { wakeCleaning } from './state/clean';
import { onConnections } from './state/connections';
import { core, useCore } from './state/core';
import { onDirsChanged, onListingPart, onMoved } from './state/dirs';
import { onMeasured, refreshHome, refreshTrash } from './state/places';
import { isPreviewing } from './state/preview';
import { applyTextScale } from './state/scale';
import { wakeSurveys } from './state/survey';
import { wakeTidying } from './state/tidy';
import {
  activePane, dropFound, followMoved, forgetOrders, gatherAgain, isBesides, isListed, onInsideChanged, receiveTab, type SavedTab,
} from './state/tabs';
import { notify, openDialog, report, useUi } from './state/ui';

const handled = new Set<number>();
const failed = new Set<number>();
/** 일마다, 시작할 때 보고 있던 것과 그때 골라 둔 것 */
const begun = new Map<number, { since: Since; chosen: string[] }>();

/** 이 창에서 시작한 일이 끝났다. 새로 생긴 항목을 골라 주고 알린 다음 목록에서 치운다. */
function finishJobs(jobs: Job[]) {
  for (const seen of [handled, begun]) for (const id of seen.keys()) if (!jobs.some((job) => job.id === id)) seen.delete(id);
  for (const job of jobs) {
    if (job.window !== core().window) continue;
    const over = job.phase === 'done' || job.phase === 'cancelled';
    // 닫은 창에서 끝나 있던 빌드를 넘겨받은 것이면 아래 막대에 보이는 것으로 충분하다.
    if (over && job.build && !begun.has(job.id)) handled.add(job.id);
    if (!begun.has(job.id)) begun.set(job.id, { since: sinceNow(), chosen: activePane().found ? [...activePane().selected] : [] });
    if (!over) {
      failed.delete(job.id);
      continue;
    }
    if (job.build) {
      if (!handled.has(job.id)) onBuilt(job, begun.get(job.id)!.since);
      handled.add(job.id);
      continue;
    }
    if (job.failures.length) {
      if (!failed.has(job.id) && !useUi.getState().dialog) openDialog({ kind: 'failures', job: job.id });
      failed.add(job.id);
      continue;
    }
    if (handled.has(job.id)) continue;
    handled.add(job.id);
    // 디스크 정리에서 되돌릴 수 있는 것은 휴지통으로 옮긴 내 파일뿐이다.
    const canUndo = job.kind !== 'delete' && job.kind !== 'undo' && job.kind !== 'redo' && (job.cleaned === null || job.cleaned.moved > 0) && core().history.undo !== null;
    if (job.phase === 'done' || job.filesDone > 0 || job.kind !== 'copy') {
      const undoes = canUndo && job.phase === 'done' ? { label: '실행 취소', run: undo } : undefined;
      // 묶은 파일은 보통 프로젝트 폴더의 바깥에 생기고, 압축은 다른 폴더에 풀기도 한다. 보이지 않으면 거기로 데려다준다.
      const goes = ['bundle', 'unpack', 'pack'].includes(job.kind) && job.results.length > 0 && !isInView(job);
      notify(finished(job), goes ? { label: '폴더에서 보기', run: () => showResults(job) } : undoes);
    }
    selectResults(job);
    if (job.kind === 'trash' || job.kind === 'delete' || job.kind === 'move') void dropGone(begun.get(job.id)!.chosen);
    void host.dismissJob(job.id);
  }
}

/** 푼 zip을 아직 크게 들여다보고 있는지. 그러면 목록으로 돌아가 푼 것을 보여 준다. */
const isLookingIn = ({ kind, count, firstName }: Job) =>
  kind === 'unpack' && count === 1 && nameOf(activePane().cursor ?? '') === firstName;

/** 새로 생긴 것이 보고 있는 폴더나 트리에서 펼친 폴더, 옆 단에 나와 있는 폴더에 있는지. 크게 미리 보는 동안에는 목록이 보이지 않는다. */
function isInView(job: Job): boolean {
  const dir = parentOf(job.results[0] ?? '');
  return dir !== null && (isListed(activePane(), dir) || isBesides(activePane(), dir)) && (!isPreviewing() || isLookingIn(job));
}

function selectResults(job: Job) {
  // 정리한 것은 여러 폴더에 흩어져 있어 하나만 골라 줄 까닭이 없다.
  if (['trash', 'tidy', 'clean'].includes(job.kind) || !isInView(job)) return;
  if (isPreviewing()) return showResults(job);
  const dir = parentOf(job.results[0]!)!;
  selectWhenListed(dir, job.results.filter((path) => parentOf(path) === dir), begun.get(job.id)!.since.picks);
}

/** 찾은 결과는 폴더를 다시 읽어도 바뀌지 않으므로 없어진 것을 직접 뺀다. 많이 지웠으면 새로 찾는 편이 빠르다. */
async function dropGone(chosen: string[]) {
  if (chosen.length > 200) return gatherAgain(activePane().id);
  const gone = await Promise.all(chosen.map((path) => host.entry(path).then(() => null, (error) => (toAppError(error).code === 'notFound' ? path : null))));
  dropFound(gone.filter((path) => path !== null));
}

function handle(event: CoreEvent) {
  switch (event.type) {
    case 'jobs':
      useCore.setState({ jobs: event.data });
      return finishJobs(event.data);
    case 'history':
      return useCore.setState({ history: event.data });
    case 'dirs':
      onDirsChanged(event.data);
      wakeSurveys();
      wakeTidying(event.data);
      wakeCleaning();
      return onInsideChanged(event.data);
    case 'moved':
      wakeCleaning();
      onMoved(event.data);
      return followMoved(event.data);
    case 'favorites':
      useCore.setState({ favorites: event.data });
      return refreshHome();
    case 'connections':
      return onConnections(event.data);
    case 'disks':
      return useCore.setState({ disks: event.data });
    case 'locations':
      return useCore.setState({ locations: event.data });
    case 'settings':
      return useCore.setState({ settings: event.data });
    case 'folderViews':
      if (!Object.keys(event.data).length) forgetOrders();
      return useCore.setState({ folderViews: event.data });
    case 'clipboard':
      return useCore.setState({ clipboard: event.data });
    case 'recent':
      return refreshHome();
    case 'trash':
      wakeSurveys();
      wakeCleaning();
      return refreshTrash();
    case 'textScale':
      useCore.setState({ textScale: event.data });
      return void applyTextScale(event.data);
    case 'update':
      return useCore.setState({ update: event.data });
    case 'listing':
      return onListingPart(event.data);
    case 'folderSize':
      return onMeasured(event.data);
    case 'closing':
      return openDialog({ kind: 'closing' });
    case 'asked':
      return openAsked();
    case 'shelf':
      return useCore.setState({ shelf: event.data });
    case 'tabOver':
      return useDrag.setState({ stripAt: event.data === null ? null : stripIndex(event.data / devicePixelRatio) });
    case 'tabDrop':
      useDrag.setState({ stripAt: null });
      return receiveTab(event.data.tab as SavedTab, stripIndex(event.data.x / devicePixelRatio));
    case 'ghost':
      return;
  }
}

/** 바탕화면이나 다른 프로그램에서 연 폴더를 새 탭으로 연다. 이미 열려 있으면 그 탭을 보여 준다. */
const openAsked = () => void host.askedFolders().then((folders) => folders.forEach(showFolder)).catch(report);

/** 첫 상태를 받기 전에 온 알림. 먼저 읽은 상태가 새 것을 덮지 않게 두었다가 나중에 옮긴다. */
let early: CoreEvent[] | null = [];

export const listenToCore = () => onCore((event) => void (early ? early.push(event) : handle(event)));

/** 첫 상태를 화면에 옮긴 다음 한 번 부른다. */
export function catchUp() {
  const events = early ?? [];
  early = null;
  events.forEach(handle);
  openAsked();
}
