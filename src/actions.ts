/** 사용자가 시키는 일. 메뉴, 단축키, 버튼, 끌어 놓기가 모두 여기를 거침 */

import type { Clipboard, Connection, Decision, Entry, SavedSearch, TransferMode } from './bindings/core';
import { turnInside } from './lib/asked';
import { brief, object, quoted } from './lib/format';
import { host, nextId, toAppError } from './lib/host';
import { isShortcut, isArchive } from './lib/kinds';
import { explain, explainConnect } from './lib/messages';
import { computerOf, isBin, isInside, isLinux, nameOf, onServer, outermost, parentOf, pathKey, samePath } from './lib/paths';
import { arrange, groupEntries, isVisible } from './lib/sort';
import { archiveAt, archiveOf, isPackedIn } from './state/archives';
import { askLogin, mayChange, needsLogin } from './state/connections';
import { changeSettings, connectionOf, core, diskOf, isFavorite, isRemote, useCore, viewOf } from './state/core';
import { onRenamed, readDir, useDirs } from './state/dirs';
import { chosenOne, isBeside, usePanel } from './state/panel';
import { isOwnArchive, programsOf, startMeasuring, usePlaces } from './state/places';
import { closePreview, isPreviewing } from './state/preview';
import { shownList } from './state/shown';
import {
  activateTab, activePane, activeTab, fold, folder, folderOf, go, goUp, isBesides, isListed, lineOf, openTab, parentPlace, pathOf,
  pickCount, placeOf, samePlace, searchDeep, selectFor, setQuery, setSelection, showFlat, showLargest, step, tabFor, unfold, unfolded, useTabs,
  type Opening, type Pane, type Place,
} from './state/tabs';
import { confirm, notify, openDialog, report, useUi } from './state/ui';
import { isNarrow } from './state/widths';

const paneById = (id: string) => useTabs.getState().panes[id];

/** 고른 항목. 화면에 보이는 차례대로 */
export function selectedEntries(pane: Pane): Entry[] {
  return shownList(pane.id)?.entries.filter((entry) => pane.selected.has(entry.path)) ?? [];
}

/** 일마다 같은 이름이라 건너뛴 수. 마친 뒤의 알림에 적음 */
export const skipped = new Map<number, number>();
export function decide(job: number, decisions: Decision[]) {
  const skips = decisions.filter(({ choice }) => choice === 'skip').length;
  if (skips) skipped.set(job, (skipped.get(job) ?? 0) + skips);
  void host.decide(job, decisions).catch(report);
}

/** 휴지통에 든 것을 열려고 할 때 */
export const offerRestore = (items: Entry[]) => void notify('복원한 다음에 열 수 있습니다', {
  label: '복원', run: () => void host.restore(items.map(({ path }) => path)).catch(report),
});

export const undo = () => void host.undo().catch(report);
export const redo = () => void host.redo().catch(report);
/**
 * 방금 한 일을 되돌리는 버튼. `before`는 그 일을 하기 전의 마지막 일
 * 일이 적혔다는 소식은 끝났다는 답보다 늦게 오기도 함
 */
export function undoAction(before: number) {
  const { last } = core().history;
  return { label: '실행 취소', run: undo, undoes: last === before ? null : last };
}

// ── 열기 ──────────────────────────────────────────────────────

type Named = Pick<Entry, 'path' | 'name' | 'isDir'>;

/** 여는 프로그램이 따로 없어 이 앱이 폴더처럼 열 압축 파일인지. 서버의 것은 통째로 받아야 해서 제외 */
const opensHere = async ({ name, path, isDir }: Named) => !isDir && isArchive(name) && !onServer(path) && isOwnArchive(name, (await programsOf(path)).default);

/** 폴더와 압축 파일은 이 자리에서, 파일은 기본 프로그램으로, 바로 가기는 가리키는 곳을 열기 */
export async function openEntry(paneId: string, entry: Named) {
  const still = stayer(paneId);
  if (!(await opensHere(entry))) return openOutside(paneId, entry);
  if (still()) go(paneId, folder(entry.path), [], true);
}

/** 무엇인지 알아보는 사이에 다른 곳으로 갔으면, 늦게 데려가지 않음 */
function stayer(paneId: string): () => boolean {
  const turn = paneById(paneId)?.turn;
  return () => paneById(paneId)?.turn === turn;
}

/** 압축 파일도 기본 프로그램으로 열기 */
export async function openOutside(paneId: string, entry: Named) {
  if (entry.isDir) return go(paneId, folder(entry.path), [], true);
  if (isShortcut(entry.name) && !onServer(entry.path)) {
    const still = stayer(paneId);
    const target = await targetOf(entry.path);
    if (target === 'cancelled' || (target?.isDir && !still())) return;
    if (target?.isDir && target.exists) return go(paneId, folder(target.path));
    if (target && !target.exists) return missingTarget(entry.path, target.path);
  }
  await fetching(entry.path, (id) => host.open(id, entry.path)).catch(report);
}

export const openWith = (path: string, program: string | null) => void fetching(path, (id) => host.openWith(id, path, program)).catch(report);

/** 서버의 파일은 받아야 열 수 있음. 오래 걸리면 그렇다고 알리고, 그만둘 수 있게 함 */
async function fetching(path: string, work: (id: number) => Promise<void>) {
  const id = nextId();
  let hide = () => {};
  const tell = () => void (hide = notify(`${quoted(brief(nameOf(path)), object)} 받는 중`, { label: '취소', run: () => void host.cancel(id) }, true));
  const timer = onServer(path) ? setTimeout(tell, 500) : undefined;
  await work(id).finally(() => {
    clearTimeout(timer);
    hide();
  });
}

/** 바로 가기가 가리키는 곳. 연결한 주소의 로그인을 그만두었으면 `cancelled` */
const targetOf = (link: string) =>
  host.shortcutTarget(link).catch((error) => (toAppError(error).code === 'cancelled' ? 'cancelled' : null));

async function missingTarget(link: string, target: string) {
  const remove = await confirm({
    title: '바로 가기가 가리키는 항목이 없습니다',
    body: target,
    action: '바로 가기 버리기',
  });
  if (remove) await host.trash([link]).catch(report);
}

const MANY = 15;

export async function openEntries(paneId: string, entries: Entry[]) {
  if (entries.length === 1) return openEntry(paneId, entries[0]!);
  if (entries.length > MANY && !(await confirm({ title: `${entries.length}개를 모두 열까요?`, action: '모두 열기' }))) return;
  for (const entry of entries) {
    if (entry.isDir || (await opensHere(entry))) openTab(folder(entry.path), { activate: false });
    else await openOutside(paneId, entry);
  }
}

export async function openShortcutFolder(paneId: string, link: string) {
  const target = await targetOf(link);
  if (target === 'cancelled') return;
  const parent = target && parentOf(target.path);
  if (!target?.exists || !parent) return target ? missingTarget(link, target.path) : undefined;
  go(paneId, folder(parent), [target.path]);
}

/** 이 폴더를 보여 줌. 이미 연 탭이 있으면 그 탭으로 가고, 없으면 새 탭에 열기 */
export function showFolder(path: string) {
  const place = folder(path);
  const { tabs, panes } = useTabs.getState();
  const isThere = (id: string) => samePlace(placeOf(panes[id]!), place);
  const tab = [activeTab(), ...tabs].find((tab) => isThere(tab.focus));
  if (!tab) return void openTab(place);
  activateTab(tab.id);
  closePreview();
}

export const openWindow = (place: Place) => host.openWindow({ tab: tabFor(place) }).catch(report);

/** 들어 있는 폴더를 열고 그 파일을 고름 */
export function revealIn(paneId: string, path: string) {
  const parent = parentOf(path);
  if (parent) go(paneId, folder(parent), [path]);
}

/** 적은 것이 웹 주소이면 `url`도 있음. WebDAV인지는 접속해 보아야 알 수 있음 */
export interface TypedProblem {
  text: string;
  url?: string;
}

/**
 * 경로 입력칸에 적은 것을 열고, 못 열면 까닭을 돌려줌. 등록하지 않은 주소면 연결하는 창을 띄움
 * 다른 컴퓨터를 기다리는 동안 그만두었으면(`wanted`가 거짓) 아무 일도 하지 않음
 */
export async function openTyped(paneId: string, text: string, wanted: () => boolean): Promise<TypedProblem | null> {
  if (!text.trim()) return null;
  const found = await host.resolve(text, pathOf(paneById(paneId)));
  if (!wanted()) return null;
  switch (found.kind) {
    case 'folder':
      go(paneId, folder(found.path));
      return null;
    case 'file':
      go(paneId, folder(found.folder), [found.path]);
      return null;
    case 'address':
      openDialog({ kind: 'connect', address: await host.readAddress(found.address), pane: paneId });
      return null;
    case 'website':
      return { text: '인터넷 주소입니다', url: found.url };
    case 'missing':
      return { text: '폴더를 찾을 수 없습니다' };
  }
}

// ── 트리 ──────────────────────────────────────────────────────

/** 목록에 나올 폴더인지. 다른 곳을 가리키는 폴더는 끝없이 이어질 수 있어 한꺼번에 펼칠 때는 뺌 */
const opensUp = (entry: Entry) => entry.isDir && !entry.isLink && isVisible(entry, core().settings);

/** 한꺼번에 펼치는 폴더의 수 */
const MOST = 300;
/** 한 번에 읽는 폴더의 수. 느린 디스크나 다른 컴퓨터를 몰아붙이지 않음 */
const AT_ONCE = 16;

/** 이 폴더들을 맨 안쪽까지 펼침. 바깥에서부터 한 층씩 펼치고, 너무 많으면 거기서 그만둠 */
export async function unfoldAll(paneId: string, paths: string[]) {
  const { turn } = paneById(paneId)!;
  let level = paths;
  let count = 0;
  let opening: Opening | undefined;
  while (level.length) {
    const next: string[] = [];
    for (let at = 0; at < level.length; at += AT_ONCE) {
      if (count >= MOST) return notify(`폴더가 많아 ${MOST}개까지만 펼쳤습니다`);
      const some = level.slice(at, at + Math.min(AT_ONCE, MOST - count));
      count += some.length;
      opening = await unfold(paneId, some, opening);
      const pane = paneById(paneId);
      // 그사이에 다른 곳으로 갔거나 다시 접었으면 그만둠
      if (!pane || pane.turn !== turn || !some.every((path) => unfolded(pane).includes(path))) return;
      const dirs = useDirs.getState();
      next.push(...some.flatMap((path) => (dirs[pathKey(path)]?.entries ?? []).filter(opensUp).map((entry) => entry.path)));
    }
    level = next;
  }
}

/** 트리의 화살표. `deep`이면 안쪽까지 모두 펼치거나 접음 */
export function toggleFold(paneId: string, path: string, deep = false) {
  const open = unfolded(paneById(paneId)!).includes(path);
  if (open) shut(paneId, [path], deep);
  else void (deep ? unfoldAll(paneId, [path]) : unfold(paneId, [path]));
}

/** 펼친 폴더를 접음. 그 안을 보고 있었으면 접은 폴더와 그다음 것이 보임 */
export function shut(paneId: string, paths: string[], deep = false) {
  shownList(paneId)?.comeBack?.(paths);
  fold(paneId, paths, deep);
}

/** 하나라도 펼쳤으면 모두 접고, 아니면 모두 펼침 */
export function toggleAll(paneId: string) {
  const pane = paneById(paneId)!;
  const root = folderOf(pane)!;
  if (unfolded(pane).length) return shut(paneId, pane.open.filter((path) => isInside(path, root)), true);
  void unfoldAll(paneId, (useDirs.getState()[pathKey(root)]?.entries ?? []).filter(opensUp).map((entry) => entry.path));
}

/**
 * 붙여넣거나 새로 만든 것이 들어갈 폴더
 * 고른 폴더의 안이 나와 있으면 그 안, 아니면 고른 것이 있는 폴더. 고른 것이 없으면 보고 있는 폴더
 */
export function insideOf(pane: Pane): string | null {
  const root = folderOf(pane);
  if (root === null || pane.cursor === null || !pane.selected.has(pane.cursor)) return root;
  if (isBesides(pane, pane.cursor)) return selectedEntries(pane)[0]?.isDir ? pane.cursor : root;
  const open = unfolded(pane);
  if (open.includes(pane.cursor)) return pane.cursor;
  const parent = parentOf(pane.cursor);
  return open.find((path) => parent !== null && samePath(path, parent)) ?? root;
}

/** 붙여넣을 폴더. 고른 폴더를 복사해 그대로 붙여넣으면 그 옆에 넣음 */
export function pasteTo(pane: Pane): string | null {
  const dir = insideOf(pane);
  const itself = dir !== null && dir !== folderOf(pane) && core().clipboard.paths.some((path) => samePath(path, dir));
  return itself ? parentOf(dir) : dir;
}

// ── 단 ────────────────────────────────────────────────────────

/** 이 폴더를 열면 맨 앞에 나올 것. 아직 다 읽지 않았으면 모름 */
function firstIn(path: string): Entry | undefined {
  const dir = useDirs.getState()[pathKey(path)];
  const view = viewOf(core(), path);
  return dir?.ready ? groupEntries(arrange(dir.entries, view, core().settings), view)[0]?.entries[0] : undefined;
}

/** 앞이나 뒤로 가면 단으로 보던 이 폴더인지. 그러면 거기서 고르고 스크롤한 것까지 돌아옴 */
const isNext = (pane: Pane, by: 1 | -1, path: string) => {
  const at = pane.at + by;
  return pane.visits[at] !== undefined && samePlace(pane.visits[at].place, folder(path)) && lineOf({ ...pane, at }).length > 0;
};

/** 고른 폴더의 단으로 들어가 첫 항목을 고름. 방금 나온 폴더면 그때 고른 것을 다시 고름 */
export async function stepInto(paneId: string, path: string) {
  const since = pickCount();
  const back = isNext(paneById(paneId)!, 1, path);
  if (back) step(paneId, 1);
  else go(paneId, folder(path), [], true);
  const pick = () => {
    const pane = paneById(paneId);
    const first = firstIn(path);
    if (!first || !pane || pathOf(pane) !== path || pane.selected.size || pickCount() !== since) return;
    selectFor(paneId, [first.path], first.path);
  };
  pick();
  await readDir(path, false, false);
  pick();
}

/** 왼쪽 단으로 나옴. 맨 왼쪽이었으면 그 위의 폴더가 왼쪽에 더 나옴 */
export function stepOut(paneId: string) {
  const pane = paneById(paneId)!;
  const [child, parent] = [pathOf(pane), parentPlace(pane)];
  if (child === null || parent === null) return;
  if (!isNext(pane, -1, parent)) return goUp(paneId);
  step(paneId, -1);
  selectFor(paneId, [child], child);
}

// ── 연결한 주소 ───────────────────────────────────────────────

/** 네트워크에서 찾은 컴퓨터나 공유 폴더를 등록하는 창 */
export async function connectTo(path: string | null, pane: string | null = null) {
  const address = path === null ? null : await host.readAddress(path).catch(() => null);
  openDialog({ kind: 'connect', address, pane });
}

/** 다시 연결함. 로그인이 필요하면 물음. 이어지면 보고 있던 목록은 저절로 새로 읽힘 */
export async function reconnect(connection: Connection) {
  try {
    await host.reconnect(connection.id);
  } catch (error) {
    const problem = toAppError(error);
    if (needsLogin(problem)) await askLogin(connection, problem);
    else if (problem.code !== 'cancelled') notify(explainConnect(problem, connection.path));
  }
}

export async function disconnect(connection: Connection) {
  try {
    await host.disconnect(connection.id);
  } catch (error) {
    const problem = toAppError(error);
    // 쓰고 있는 파일이 있으면 무엇 때문인지 핵심이 적어 줌
    notify(problem.code === 'inUse' ? problem.message : explain(problem));
  }
}

export async function removeConnection({ id, name, saved }: Connection) {
  const yes = await confirm({
    title: `‘${brief(name)}’ 연결을 목록에서 뺍니다`,
    body: saved ? '파일은 그대로 두고, 저장한 비밀번호는 지웁니다' : '그곳에 있는 파일은 그대로입니다',
    action: '빼기',
  });
  if (yes) await host.removeConnection(id).catch(report);
}

/** 연결한 곳의 파일을 내 컴퓨터의 다운로드 폴더로 복사함 */
export function download(paths: string[]) {
  const downloads = core().known.find((item) => item.name === '다운로드');
  if (downloads) transfer('copy', paths, downloads.path);
  else chooseFolder('copy', paths);
}

/** 바꿀 수 없는 것인지. 보기 전용으로 연결한 곳이나 압축 파일 안에 있는 것이 그러함 */
export const isLocked = (path: string, state = core()) => (connectionOf(state, path)?.readOnly ?? false) || archiveOf(path) !== null;

/** 아무것도 넣을 수 없는 폴더인지. 압축 파일은 옮길 수 있어도 그 안에 넣을 수는 없음 */
export const isSealed = (dir: string, state = core()) => isLocked(dir, state) || archiveAt(dir) !== null;

/** 압축 파일 안에 있는 채로는 할 수 없는 일. 그런 것이 섞여 있으면 알리고 참을 돌려줌 */
function needsUnpacking(paths: string[]): boolean {
  const packed = isPackedIn(paths);
  if (packed) notify('압축을 푼 다음에 할 수 있습니다');
  return packed;
}

/** 다른 컴퓨터에 있는 것은 경로가 아니라 주소라고 부름 */
export const isAddress = (path: string) => {
  const computer = computerOf(path);
  return computer !== null ? !isLinux(computer) : connectionOf(core(), path) !== undefined;
};

// ── 복사, 이동 ────────────────────────────────────────────────

let copied: Promise<void> = Promise.resolve();
/** 복사를 맡기는 동안, 핵심이 마지막으로 알려 준 클립보드. 맡긴 것이 없으면 null */
let before: Clipboard | null = null;

/**
 * 클립보드가 바뀌었다는 소식
 * 복사를 맡기는 동안 온 것은 그 앞의 것일 수 있어, 복사하지 못했을 때만 씀
 */
export function onClipboard(clipboard: Clipboard) {
  if (before) before = clipboard;
  else useCore.setState({ clipboard });
}

/** 폴더와 그 안의 것을 함께 골랐으면 폴더만 다룸. 아래의 일들도 모두 그러함 */
export const copyFiles = (paths: string[], cut: boolean) => {
  if (!paths.length) return;
  before ??= core().clipboard;
  const clipboard = { paths: outermost(paths), cut, text: false, picture: false };
  // 대답을 기다리지 않고 적어 둠. 잘라낸 것이 바로 흐려지고 연달아 붙여넣을 수 있음
  useCore.setState({ clipboard });
  // 앞의 것이 끝난 다음에 해야, 연달아 복사했을 때 늘 나중 것이 남음
  const sent = copied.then(() => host.copy(clipboard.paths, cut)).catch((error) => {
    if (before && core().clipboard === clipboard) useCore.setState({ clipboard: before });
    report(error);
  }).finally(() => {
    if (copied === sent) before = null;
  });
  copied = sent;
};

/**
 * 복사한 것을 붙여넣음. 글자나 그림이면 파일로 만들어 고름
 * `picture`면 글자와 함께 복사된 그림을 붙여넣음
 */
export async function pasteInto(dir: string, picture = false) {
  const since = pickCount();
  try {
    await copied;
    const { last } = core().history;
    const path = await host.paste(dir, picture);
    if (path === null) return;
    notify(`복사한 ${object(path.endsWith('.png') ? '그림' : '글자')} 파일로 붙여넣었습니다`, undoAction(last));
    const pane = activePane();
    if (samePath(dir, folderOf(pane) ?? '')) backToList(pane);
    selectWhenListed(dir, [path], since);
  } catch (error) {
    report(error);
  }
}

export function canPaste(): boolean {
  const { paths, text, picture } = core().clipboard;
  return paths.length > 0 || text || picture;
}

export async function pasteLinks(dir: string) {
  await makeLinks(core().clipboard.paths, dir);
}

export async function makeLinks(paths: string[], dir: string) {
  if (!paths.length) return;
  const since = pickCount();
  try {
    selectWhenListed(dir, await host.link(outermost(paths), dir), since);
  } catch (error) {
    report(error);
  }
}

/** 같은 디스크 안에서는 이동, 다른 디스크로는 복사가 기본. 압축 파일 안의 것은 늘 복사 */
export function defaultMode(paths: string[], dir: string): TransferMode {
  return !isPackedIn(paths) && paths.every((path) => diskOf(path) === diskOf(dir)) ? 'move' : 'copy';
}

/** 옮겨도 달라질 것이 없는 자리인지. 이미 있는 폴더, 자기 자신, 자기 안 */
export function canDrop(paths: string[], dir: string, mode: TransferMode): boolean {
  if (archiveAt(dir) !== null || paths.some((path) => isInside(dir, path)) || (mode === 'move' && isPackedIn(paths))) return false;
  return mode === 'copy' || paths.some((path) => !samePath(parentOf(path) ?? '', dir));
}

export function transfer(mode: TransferMode, paths: string[], dir: string) {
  if (paths.length) void host.transfer(mode, outermost(paths), dir).catch(report);
}

/** 압축 파일 안이면 그 압축 파일이 있는 폴더 */
const outside = (dir: string | null) => (dir === null ? null : archiveAt(dir) === null ? dir : parentOf(archiveAt(dir)!));

export const chooseFolder = (mode: TransferMode, paths: string[], done = (dir: string) => transfer(mode, paths, dir)) => openDialog({
  kind: 'pickFolder',
  title: mode === 'move' ? '어디로 이동할까요?' : isPackedIn(paths) ? '어디에 꺼낼까요?' : '어디에 복사할까요?',
  action: mode === 'move' ? '이동' : isPackedIn(paths) ? '꺼내기' : '복사',
  start: outside(folderOf(activePane())),
  done,
});

// ── 모아 두기 ─────────────────────────────────────────────────

/** 모두 이미 담은 것인지 */
export function isShelved(chosen: string[], { shelf } = core()): boolean {
  const all = new Set(shelf.map((entry) => pathKey(entry.path)));
  return all.size > 0 && chosen.length > 0 && outermost(chosen).every((path) => all.has(pathKey(path)));
}

export const unshelve = (paths: string[]) => void host.unshelve(paths).catch(report);

/** 담음. 파일은 제자리에 있음. 담았으면 참 */
export async function shelve(paths: string[]): Promise<boolean> {
  if (!paths.length || needsUnpacking(paths)) return false;
  try {
    if (await host.shelve(outermost(paths))) return true;
    notify('모아 둔 폴더에 이미 들어 있습니다');
  } catch (error) {
    report(error);
  }
  return false;
}

/** 고른 것을 담음. 모두 이미 담은 것이면 뺌 */
export async function toggleShelf(chosen: string[]) {
  const added = !isShelved(chosen);
  if (!added) unshelve(outermost(chosen));
  // 크게 미리 보는 동안에는 아래의 막대가 없으므로 말로 알림
  if ((!added || (await shelve(chosen))) && isPreviewing()) notify(added ? '모아 두었습니다' : '모아 둔 것에서 뺐습니다');
}

/** 모아 둔 것을 모두 보냄. 간 것은 목록에서 빠지고, 가지 못한 것은 남음 */
export const sendShelf = (mode: TransferMode, dir: string) => void host.sendShelf(mode, dir).catch(report);
export const chooseForShelf = (mode: TransferMode) => chooseFolder(mode, [], (dir) => sendShelf(mode, dir));

export async function clearShelf() {
  const paths = core().shelf.map((entry) => entry.path);
  try {
    await host.unshelve(paths);
    notify('모아 둔 것을 비웠습니다', { label: '실행 취소', run: () => void shelve(paths) });
  } catch (error) {
    report(error);
  }
}

export const checkShelf = () => void (core().shelf.length > 0 && host.checkShelf().catch(() => {}));

/** 클립보드에 글자를 넣음 */
export async function putText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 창에 포커스가 없으면 위 방법이 막힘
    const area = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
}

export async function copyText(text: string, done: string) {
  await putText(text);
  notify(done);
}

export const copyPath = (paths: string[]) =>
  copyText(paths.join('\r\n'), `${paths.every(isAddress) ? '주소' : '경로'}를 복사했습니다`);

// ── 지우기 ────────────────────────────────────────────────────

/** 디스크의 휴지통 폴더를 버리거나 지우라고 하면 휴지통을 비움. 다른 것과 함께 골랐으면 뺌 */
function withoutBin(chosen: string[]): string[] {
  const paths = chosen.filter((path) => !isBin(path));
  if (chosen.length && !paths.length) emptyTrash();
  return paths;
}

/** 휴지통으로 보냄. 휴지통이 없을 수 있는 다른 컴퓨터에서는 되돌릴 수 없다고 알리고 지움 */
export function trashFiles(chosen: string[]) {
  const paths = withoutBin(chosen);
  if (paths.some(isRemote)) return void deleteFiles(paths);
  if (paths.length) void host.trash(outermost(paths)).catch(report);
}

export async function deleteFiles(chosen: string[]) {
  const paths = outermost(withoutBin(chosen));
  if (!paths.length || !(await mayChange(paths))) return;
  const what = paths.length === 1 ? quoted(brief(nameOf(paths[0]!)), object) : `${paths.length}개를`;
  const yes = await confirm({ title: `${what} 완전히 삭제합니다`, body: '되돌릴 수 없습니다', action: '삭제', danger: true });
  if (yes) void host.delete(paths).catch(report);
}

export const emptyTrash = () => void host.trashEntries().then((entries) => purgeTrash(null, entries.length)).catch(report);

export async function purgeTrash(ids: string[] | null, count: number) {
  if (count === 0) return;
  const only = ids?.length === 1 ? usePlaces.getState().trash?.find((entry) => entry.id === ids[0]) : undefined;
  const title = !ids ? `휴지통에 있는 ${count}개를 모두 삭제합니다` : `${only ? quoted(brief(only.name), object) : `${count}개를`} 완전히 삭제합니다`;
  const yes = await confirm({ title, body: '되돌릴 수 없습니다', action: ids ? '삭제' : '휴지통 비우기', danger: true });
  if (!yes) return;
  // 방금 휴지통으로 옮겼다는 알림이 남아 있으면, 그 실행 취소는 이제 되살릴 것이 없음
  if (useUi.getState().toast?.action?.undoes !== undefined) useUi.setState({ toast: null });
  await host.purge(ids).catch(report);
}

// ── 만들기와 이름 ─────────────────────────────────────────────

/** 새로 생긴 항목이 목록에 나타나면 고름. `since` 뒤에 사용자가 다른 것을 골랐으면 그대로 둠 */
export const selectWhenListed = (dir: string, paths: string[], since: number, then?: () => void) =>
  void readDir(dir).then(() => selectListed(dir, paths, since) && then?.());

/** 목록에 있으면 고르고 참을 돌려줌 */
function selectListed(dir: string, paths: string[], since: number): boolean {
  const pane = activePane();
  const besides = isBesides(pane, dir);
  if (!paths.length || pickCount() !== since || !(besides || isListed(pane, dir))) return false;
  const wanted = new Set(paths.map(pathKey));
  const found = (useDirs.getState()[pathKey(dir)]?.entries ?? []).filter((entry) => wanted.has(pathKey(entry.path))).map((entry) => entry.path);
  if (!found.length) return false;
  // 옆 단에 생긴 것을 고르려면 그 단으로 옮겨 가야 함
  if (besides) go(pane.id, folder(dir), found, true);
  else selectFor(pane.id, found, found[0]!);
  return true;
}

/** 새로 만든 것은 찾은 결과나 모은 목록에 나오지 않아 폴더의 목록으로 돌아감 */
function backToList(pane: Pane) {
  if (pane.found?.text) setQuery(pane.id, '');
  showFlat(pane.id, false);
  showLargest(pane.id, false);
}

/** `dir`에 새로 만든 것을 고름 */
async function showMade(dir: string, path: string, since: number, then?: () => void) {
  const pane = activePane();
  backToList(pane);
  // 트리에서 접혀 있는 폴더 안에 만들었으면 펼쳐서 보여 줌
  if (shownList(pane.id)?.nodes?.get(dir)?.open === false) await unfold(pane.id, [dir]);
  selectWhenListed(dir, [path], since, then);
}

async function make(dir: string, create: () => Promise<string>) {
  const since = pickCount();
  try {
    const path = await create();
    await showMade(dir, path, since, () => void startRename(activePane().id, path));
  } catch (error) {
    report(error);
  }
}

export const newFolder = (dir: string) => make(dir, () => asAdmin(dir, (admin) => host.newFolder(dir, admin)));
export const newFile = (dir: string, ext: string) => make(dir, () => host.newFile(dir, ext));

/** 고른 것을 새 폴더 하나에 넣음. 여러 폴더에 흩어져 있던 것이면 보고 있는 폴더에 만듦 */
export async function newFolderWith(chosen: string[]) {
  const paths = outermost(chosen);
  const [first, ...others] = paths.map((path) => parentOf(path) ?? '');
  const dir = first && others.every((other) => samePath(other, first)) ? first : folderOf(activePane());
  if (paths.length && dir) await make(dir, () => host.newFolderWith(paths, dir));
  else if (paths.length) notify('한 폴더에 든 것만 골라 주세요');
}

export const newShortcut = (dir: string) => void host.newShortcut(dir).catch(report);

/** 새 프로젝트를 시작할 때 쓰는 폴더들을 만드는 창. 지난번에 만든 구성에서 시작함 */
export const askProjectFolders = (dir: string) =>
  openDialog({ kind: 'newFolders', dir, inside: core().settings.projectFolders, like: null, isCut: false });

/** `path`에 든 폴더들과 같은 구성으로 `dir`에 새로 만드는 창 */
export async function askLike(path: string, name: string, dir: string) {
  try {
    const { folders, isCut } = await host.folderTree(path);
    if (folders.length) openDialog({ kind: 'newFolders', dir, inside: folders, like: name, isCut });
    else notify('안에 든 폴더가 없습니다');
  } catch (error) {
    report(error);
  }
}

/** 폴더들을 한 번에 만들고, 맨 바깥 폴더를 골라 둠. 못 만들면 까닭을 던짐 */
export async function newFolders(dir: string, name: string, inside: string[]) {
  const since = pickCount();
  const path = await host.newFolders(dir, name, inside);
  const pane = activePane();
  const isNear = samePath(folderOf(pane) ?? '', dir) || isBesides(pane, dir) || shownList(pane.id)?.nodes?.has(dir);
  if (isNear) await showMade(dir, path, since);
  // 찾은 결과에서 고른 폴더의 옆처럼, 보고 있지 않던 곳에 만들었음
  else go(pane.id, folder(dir), [path]);
}

/** 권한이 없으면 관리자 권한으로 할지 묻고, Windows의 확인 창을 거쳐 이어서 함 */
async function asAdmin<T>(path: string, work: (admin: boolean) => Promise<T>): Promise<T> {
  try {
    return await work(false);
  } catch (error) {
    // 다른 컴퓨터에서는 이 컴퓨터의 관리자 권한이 소용없음
    if (toAppError(error).code !== 'accessDenied' || !core().onWindows || isRemote(path)) throw error;
    const yes = await confirm({
      title: '관리자 권한이 필요합니다',
      body: 'Windows의 확인 창이 나오면 허용해 주세요',
      action: '계속',
    });
    if (!yes) throw { ...toAppError(error), code: 'cancelled' };
    return work(true);
  }
}

export async function startRename(pane: string, path: string) {
  if (!(await mayChange([path]))) return;
  const index = shownList(pane)?.entries.findIndex((entry) => entry.path === path) ?? -1;
  if (index >= 0) shownList(pane)!.reveal(index);
  useUi.setState({ renaming: { pane, path } });
}

/** 하나면 그 자리에서, 여러 개면 창을 띄워 이름을 바꿈 */
export async function renameSelected(pane: Pane) {
  const entries = selectedEntries(pane);
  const paths = entries.map((entry) => entry.path);
  if (paths.length === 1) return startRename(pane.id, paths[0]!);
  if (paths.length > 1 && paths.some(onServer)) return notify('서버에 있는 것은 하나씩 바꿀 수 있습니다');
  if (paths.length > 1 && (await mayChange(paths))) openDialog({ kind: 'renameMany', entries });
}

/** 이름을 바꿈. 못 바꾸면 까닭을 던짐 */
export async function renameEntry(entry: Pick<Entry, 'path' | 'name'>, name: string): Promise<string> {
  if (name === entry.name) return entry.path;
  const since = pickCount();
  const path = await asAdmin(entry.path, (admin) => host.rename(entry.path, name, admin));
  const dir = parentOf(entry.path);
  if (dir) {
    onRenamed(entry.path, path);
    selectListed(dir, [path], since);
    selectWhenListed(dir, [path], since);
  }
  return path;
}

// ── 즐겨찾기 ──────────────────────────────────────────────────

export async function addFavorite(path: string, at: number | null = null) {
  if (needsUnpacking([path])) return;
  try {
    const added = await host.addFavorite(path, null, at);
    notify(added ? '즐겨찾기에 등록했습니다' : '이미 등록한 폴더입니다');
  } catch (error) {
    report(error);
  }
}

export async function removeFavorite(id: number) {
  const { last } = core().history;
  try {
    await host.removeFavorite(id);
    notify('즐겨찾기에서 뺐습니다', undoAction(last));
  } catch (error) {
    report(error);
  }
}

export function toggleFavorite(path: string) {
  if (!isFavorite(core(), path)) return void addFavorite(path);
  const favorite = core().favorites.find((item) => samePath(item.path, path));
  if (favorite) void removeFavorite(favorite.id);
}

// ── 저장한 검색 ───────────────────────────────────────────────

/** 지금 적은 검색을 즐겨찾기에 둠 */
export async function saveSearch(paneId: string) {
  const pane = useTabs.getState().panes[paneId];
  const text = pane?.query.trim();
  if (!pane || !text) return;
  try {
    const added = await host.saveSearch(text, pane.found?.everywhere ? null : folderOf(pane));
    notify(added ? '검색을 즐겨찾기에 저장했습니다' : '이미 저장한 검색입니다');
  } catch (error) {
    report(error);
  }
}

export async function removeSearch({ id, text, root, name }: SavedSearch) {
  try {
    await host.removeSearch(id);
    notify('저장한 검색을 뺐습니다', { label: '실행 취소', run: () => void host.saveSearch(text, root, name).catch(report) });
  } catch (error) {
    report(error);
  }
}

/** 이름으로 찾던 말을 문서 안에서 찾거나 다시 이름으로 찾음. 적은 것이 없으면 적을 자리를 마련함 */
export function searchInside(paneId: string) {
  const pane = useTabs.getState().panes[paneId];
  if (!pane) return;
  const everywhere = pane.found?.everywhere === true;
  setQuery(paneId, turnInside(pane.query));
  if (pane.query.trim()) searchDeep(paneId, everywhere);
  else useUi.setState({ searching: paneId });
}

// ── Windows ───────────────────────────────────────────────────

/** 원래 탐색기의 메뉴. 고른 것이 없으면 폴더의 빈 곳을 누른 메뉴 */
export function windowsMenu(pane: Pane, x: number, y: number) {
  const paths = [...pane.selected];
  const dir = folderOf(pane);
  if (paths.length) void host.windowsMenu(paths, false, x, y).catch(report);
  else if (dir) void host.windowsMenu([dir], true, x, y).catch(report);
}

export const showProperties = (paths: string[]) => void (needsUnpacking(paths) || host.showProperties(paths).catch(report));
export const openTerminal = (dir: string) => void host.openTerminal(dir).catch(report);

// ── 폴더 크기 ─────────────────────────────────────────────────

/** 크기 세기. 결과가 나오는 오른쪽 패널이 접혀 있으면 열기 */
export function measureFolder(path: string) {
  startMeasuring(path);
  openPanel();
}

// ── 오른쪽 패널 ───────────────────────────────────────────────

export const isPanelOpen = () => (isNarrow() ? useUi.getState().panelOver : isBeside());

/** 이번만 열기. 창이 좁을 때는 목록 위에 띄움 */
function openPanel() {
  if (isNarrow()) useUi.setState({ panelOver: true });
  else if (core().settings.rightPanel && chosenOne() !== null) usePanel.setState({ out: true });
  else usePanel.setState({ held: true });
}

/** 고른 것이 있을 때 접거나 펴면 앞으로도 그대로 함. 없을 때는 이번만 열어 저장 공간을 보여 줌 */
function showPanel(on: boolean) {
  if (isNarrow()) return useUi.setState({ panelOver: on });
  if (chosenOne() === null) return usePanel.setState({ held: on });
  usePanel.setState({ held: false, out: on });
  if (core().settings.rightPanel !== on) void changeSettings({ rightPanel: on });
}

export const togglePanel = () => showPanel(!isPanelOpen());

/** 고른 것 대신 저장 공간을 보여 줌 */
export function showDisks() {
  const pane = activePane();
  setSelection(pane.id, [], pane.cursor);
  openPanel();
}

/** 패널에 보이는 것 하나를 켜고 끔. 접혀 있으면 그것을 켜서 열고, 둘 다 끄면 접음 */
export function togglePart(part: 'panelPreview' | 'panelInfo') {
  const { panelPreview, panelInfo } = core().settings;
  const next = { panelPreview, panelInfo, [part]: !isPanelOpen() || !core().settings[part] };
  if (!next.panelPreview && !next.panelInfo) return showPanel(false);
  void changeSettings(next);
  showPanel(true);
}
