/** 핵심이 보내는 알림을 화면의 상태에 옮김 */

import { onClipboard, selectWhenListed, showFolder, skipped, undo } from './actions';
import type { CoreEvent, EditedFile, Job, MaxButton } from './bindings/core';
import { onBuilt, showResults, sinceNow, type Since } from './build';
import { stripIndex, stripSide, useDrag } from './drag';
import { host, onCore, toAppError } from './lib/host';
import { finished } from './lib/messages';
import { nameOf, parentOf } from './lib/paths';
import { wakeCleaning } from './state/clean';
import { onConnections } from './state/connections';
import { core, onSaved, useCore } from './state/core';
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

/**
 * 무엇이 안 되었는지 적은 창 띄우기. 다른 창을 보고 있으면 아래 막대에서만 알림
 * 이름을 적어 시킨 일은 그 창이 닫히기 전에 끝나기도 해서, 닫히기를 기다렸다가 띄움
 */
function showFailures({ id, kind }: Job) {
  const show = () => openDialog({ kind: 'failures', job: id });
  const { dialog } = useUi.getState();
  if (!dialog) return show();
  if (dialog.kind !== kind) return;
  const stop = useUi.subscribe((now) => {
    if (now.dialog) return;
    stop();
    if (core().jobs.some((job) => job.id === id && job.failures.length)) show();
  });
}

/** 이 창에서 시작한 일이 끝났음. 새로 생긴 항목을 골라 주고 알린 다음 목록에서 치움 */
function finishJobs(jobs: Job[]) {
  for (const seen of [handled, begun, skipped]) for (const id of seen.keys()) if (!jobs.some((job) => job.id === id)) seen.delete(id);
  for (const job of jobs) {
    if (job.window !== core().window) continue;
    const over = job.phase === 'done' || job.phase === 'cancelled';
    // 닫은 창에서 끝나 있던 빌드를 넘겨받은 것이면 아래 막대에 보이는 것으로 충분함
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
      if (!failed.has(job.id)) showFailures(job);
      failed.add(job.id);
      continue;
    }
    if (handled.has(job.id)) continue;
    handled.add(job.id);
    // 바뀐 것이 없거나 그 뒤에 다른 일을 했으면, 되돌리기가 다른 일을 되돌리게 됨
    const canUndo = job.kind !== 'undo' && job.kind !== 'redo' && core().history.last === job.id;
    if (job.phase === 'done' || job.filesDone > 0 || job.kind !== 'copy') {
      const undoes = canUndo && job.phase === 'done' ? { label: '실행 취소', run: undo, undoes: job.id } : undefined;
      // 묶은 파일은 프로젝트의 바깥에 생기고 압축은 다른 폴더에 풀기도 해서, 보이지 않으면 데려다줌
      const goes = ['bundle', 'unpack', 'takeOut', 'pack', 'convert', 'merge', 'extract'].includes(job.kind) && job.results.length > 0 && !isInView(job);
      notify(finished(job, skipped.get(job.id)), goes ? { label: '폴더에서 보기', run: () => showResults(job) } : undoes);
    }
    selectResults(job);
    if (job.kind === 'trash' || job.kind === 'delete' || job.kind === 'move') void dropGone(begun.get(job.id)!.chosen);
    void host.dismissJob(job.id);
  }
}

/**
 * 알림의 실행 취소는 알린 그 일을 되돌림. 그 뒤에 다른 일을 시켰으면 알림을 거둠
 * 번호를 아직 모르는 일은 이번에 적힌 것(`recorded`)이 그 일
 */
function checkUndo(recorded?: number) {
  const { toast } = useUi.getState();
  const { undoes } = toast?.action ?? {};
  if (undoes === undefined || (undoes === null && recorded === undefined)) return;
  if (undoes === null) return useUi.setState({ toast: { ...toast!, action: { ...toast!.action!, undoes: recorded } } });
  // 되돌리기는 나중에 시킨 일이 끝나기를 기다림. 아주 지우는 것과 빌드는 되돌릴 수 없어 기다리지 않음
  const comesFirst = ({ id, kind, phase }: Job) => id > undoes && phase !== 'done' && phase !== 'cancelled' && kind !== 'delete' && kind !== 'build';
  if (core().history.last !== undoes || core().jobs.some(comesFirst)) useUi.setState({ toast: null });
}

/** 푼 zip을 아직 크게 들여다보고 있는지. 그러면 목록으로 돌아가 푼 것을 보여 줌 */
const isLookingIn = ({ kind, count, firstName }: Job) =>
  kind === 'unpack' && count === 1 && nameOf(activePane().cursor ?? '') === firstName;

/** 새로 생긴 것이 나와 있는 폴더에 있는지. 크게 미리 보는 동안에는 목록이 보이지 않음 */
function isInView(job: Job): boolean {
  const dir = parentOf(job.results[0] ?? '');
  return dir !== null && (isListed(activePane(), dir) || isBesides(activePane(), dir)) && (!isPreviewing() || isLookingIn(job));
}

function selectResults(job: Job) {
  // 정리한 것은 여러 폴더에 흩어져 있어 하나만 골라 줄 까닭이 없음
  if (['trash', 'tidy', 'clean'].includes(job.kind) || !isInView(job)) return;
  if (isPreviewing()) return showResults(job);
  const dir = parentOf(job.results[0]!)!;
  selectWhenListed(dir, job.results.filter((path) => parentOf(path) === dir), begun.get(job.id)!.since.picks);
}

/** 찾은 결과는 다시 읽어도 바뀌지 않아 없어진 것을 직접 뺌. 많이 지웠으면 새로 찾는 편이 빠름 */
async function dropGone(chosen: string[]) {
  if (chosen.length > 200) return gatherAgain(activePane().id);
  const gone = await Promise.all(chosen.map((path) => host.entry(path).then(() => null, (error) => (toAppError(error).code === 'notFound' ? path : null))));
  dropFound(gone.filter((path) => path !== null));
}

function handle(event: CoreEvent) {
  switch (event.type) {
    case 'jobs': {
      // 다른 일의 소식에는 겹친 이름의 목록이 빠져 있음. 답을 기다리는 일은 가지고 있던 것을 씀
      const asked = (job: Job) => job.phase === 'needsDecision' && !job.conflicts.length && core().jobs.find((old) => old.id === job.id && old.conflicts.length);
      const jobs = event.data.map((job) => asked(job) || job);
      useCore.setState({ jobs });
      checkUndo();
      return finishJobs(jobs);
    }
    case 'history':
      useCore.setState({ history: event.data });
      return checkUndo(event.data.last);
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
    case 'searches':
      return useCore.setState({ searches: event.data });
    case 'connections':
      return onConnections(event.data);
    case 'serverAsks':
      return useUi.setState({ serverAsks: event.data });
    case 'edited':
      return onEdited(event.data);
    case 'disks':
      return useCore.setState({ disks: event.data });
    case 'locations':
      return useCore.setState({ locations: event.data });
    case 'settings':
      return onSaved({ settings: event.data });
    case 'folderViews':
      if (!Object.keys(event.data).length) forgetOrders();
      return onSaved({ folderViews: event.data });
    case 'clipboard':
      return onClipboard(event.data);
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
    case 'partial':
      return notify('이 압축 파일에는 풀 수 없는 것이 있습니다');
    case 'folderSize':
      return onMeasured(event.data);
    case 'closing':
      return openDialog({ kind: 'closing' });
    case 'asked':
      return openAsked();
    case 'shelf':
      return useCore.setState({ shelf: event.data });
    case 'tabOver':
      return useDrag.setState({ stripSide: event.data === null ? 0 : stripSide(event.data / devicePixelRatio), stripAt: event.data === null ? null : stripIndex(event.data / devicePixelRatio) });
    case 'tabDrop':
      useDrag.setState({ stripAt: null });
      return receiveTab(event.data.tab as SavedTab, stripIndex(event.data.x / devicePixelRatio), stripSide(event.data.x / devicePixelRatio));
    case 'maxButton':
      return onMaxButton(event.data);
    case 'ghost':
      return;
  }
}

/** 서버에서 받아 연 파일을 고쳤음. 묻는 동안 또 고쳤으면 묻던 자리에서 한 번만 물음 */
const onEdited = (file: EditedFile) =>
  useUi.setState(({ edited }) => ({ edited: edited.some(({ id }) => id === file.id) ? edited : [...edited, file], menu: null }));

/** 덮어 둔 최대화 버튼에서 일어난 일. 화면에는 마우스가 오지 않으므로 여기서 대신 누름 */
function onMaxButton(now: MaxButton) {
  const button = document.querySelector<HTMLElement>('[data-maximize]');
  if (now === 'click') return button?.click();
  useUi.setState({ maxButton: now });
  // 열려 있던 메뉴와 팝업이 다른 곳을 눌렀을 때처럼 닫힘
  if (now === 'down') button?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
}

/** 바탕화면이나 다른 프로그램에서 연 폴더를 새 탭으로 열기. 이미 열려 있으면 그 탭을 보여 줌 */
const openAsked = () => void host.askedFolders().then((folders) => folders.forEach(showFolder)).catch(report);

/** 첫 상태를 받기 전에 온 알림. 먼저 읽은 상태가 새 것을 덮지 않게 두었다가 나중에 옮김 */
let early: CoreEvent[] | null = [];

export const listenToCore = () => onCore((event) => void (early ? early.push(event) : handle(event)));

/** 첫 상태를 화면에 옮긴 다음 한 번 부름 */
export function catchUp() {
  const events = early ?? [];
  early = null;
  events.forEach(handle);
  openAsked();
}
