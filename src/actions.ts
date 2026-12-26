/** 사용자가 시키는 일. 메뉴, 단축키, 버튼, 끌어 놓기가 모두 여기를 거친다. */

import type { Connection, Entry, TransferMode } from './bindings/core';
import { brief, object, quoted } from './lib/format';
import { host, toAppError } from './lib/host';
import { isShortcut, isZip } from './lib/kinds';
import { explain, explainConnect } from './lib/messages';
import { computerOf, isBin, isInside, isLinux, nameOf, outermost, parentOf, pathKey, samePath } from './lib/paths';
import { arrange, groupEntries, isVisible } from './lib/sort';
import { askLogin, mayChange, needsLogin } from './state/connections';
import { changeSettings, connectionOf, core, diskOf, isFavorite, isRemote, useCore, viewOf } from './state/core';
import { onRenamed, readDir, useDirs } from './state/dirs';
import { chosenOne, isBeside, usePanel } from './state/panel';
import { isOwnZip, programsOf, startMeasuring } from './state/places';
import { closePreview, isPreviewing, previewFile } from './state/preview';
import { shownList } from './state/shown';
import {
  activateTab, activePane, activeTab, focusPane, fold, folder, folderOf, go, goUp, isBesides, isListed, lineOf, openTab, parentPlace, pathOf,
  pickCount, placeOf, samePlace, selectFor, setQuery, setSelection, showFlat, showLargest, step, tabFor, unfold, unfolded, useTabs,
  type Opening, type Pane, type Place,
} from './state/tabs';
import { confirm, notify, openDialog, report, useUi } from './state/ui';
import { isNarrow } from './state/widths';

const paneById = (id: string) => useTabs.getState().panes[id];

/** 고른 항목. 화면에 보이는 차례대로 */
export function selectedEntries(pane: Pane): Entry[] {
  return shownList(pane.id)?.entries.filter((entry) => pane.selected.has(entry.path)) ?? [];
}

export const undo = () => void host.undo().catch(report);
export const redo = () => void host.redo().catch(report);
const undoAction = { label: '실행 취소', run: undo };

// ── 열기 ──────────────────────────────────────────────────────

type Named = Pick<Entry, 'path' | 'name' | 'isDir'>;

/** 폴더는 이 자리에서, 파일은 기본 프로그램으로, 바로 가기는 가리키는 곳을 연다. zip은 안에 든 것을 보여 준다. */
export async function openEntry(paneId: string, entry: Named) {
  if (isZip(entry.name) && !entry.isDir && !isPreviewing()) {
    const { default: program } = await programsOf(entry.path);
    if (isOwnZip(entry.name, program) && activePane().id === paneId && previewFile(entry.path)) return;
  }
  await openOutside(paneId, entry);
}

async function openOutside(paneId: string, entry: Named) {
  if (entry.isDir) return go(paneId, folder(entry.path), [], true);
  if (isShortcut(entry.name)) {
    const target = await targetOf(entry.path);
    if (target === 'cancelled') return;
    if (target?.isDir && target.exists) return go(paneId, folder(target.path));
    if (target && !target.exists) return missingTarget(entry.path, target.path);
  }
  await host.open(entry.path).catch(report);
}

/** 바로 가기가 가리키는 곳. 연결한 주소를 가리켜 로그인을 물었는데 그만두었으면 `cancelled` */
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
    if (entry.isDir) openTab(folder(entry.path), { activate: false });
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

/** 이 폴더를 보여 준다. 이미 열어 둔 탭이 있으면 그 탭으로 가고, 없으면 새 탭에 연다. */
export function showFolder(path: string) {
  const place = folder(path);
  const { tabs, panes } = useTabs.getState();
  const isThere = (id: string) => samePlace(placeOf(panes[id]!), place);
  const tab = [activeTab(), ...tabs].find((tab) => tab.panes.some(isThere));
  if (!tab) return void openTab(place);
  activateTab(tab.id);
  focusPane(tab.panes.find(isThere)!);
  closePreview();
}

export const openWindow = (place: Place) => host.openWindow({ tab: tabFor(place) }).catch(report);

/** 들어 있는 폴더를 열고 그 파일을 고른다. */
export function revealIn(paneId: string, path: string) {
  const parent = parentOf(path);
  if (parent) go(paneId, folder(parent), [path]);
}

/** 적은 것이 웹 주소이면 `url`도 있다. */
export interface TypedProblem {
  text: string;
  url?: string;
}

/**
 * 경로 입력칸에 적은 것을 연다. 못 열면 까닭을 돌려준다. 등록하지 않은 주소면 연결하는 창을 띄운다.
 * 다른 컴퓨터를 기다리는 동안 그만두었으면(`wanted`가 거짓이면) 아무 일도 하지 않는다.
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
      return { text: NOT_A_FOLDER, url: found.url };
    case 'missing':
      return { text: '폴더를 찾을 수 없습니다' };
  }
}

export const NOT_A_FOLDER = '이 주소는 파일 목록을 제공하지 않습니다';

// ── 트리 ──────────────────────────────────────────────────────

/** 목록에 나올 폴더인지. 다른 곳을 가리키는 폴더는 안이 끝없이 이어질 수 있어 한꺼번에 펼칠 때는 뺀다. */
const opensUp = (entry: Entry) => entry.isDir && !entry.isLink && isVisible(entry, core().settings);

/** 한꺼번에 펼치는 폴더의 수 */
const MOST = 300;
/** 한 번에 읽는 폴더의 수. 느린 디스크나 다른 컴퓨터를 몰아붙이지 않는다. */
const AT_ONCE = 16;

/** 이 폴더들을 맨 안쪽까지 펼친다. 바깥에서부터 한 층씩 펼치고, 너무 많으면 거기서 그만둔다. */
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
      // 그사이에 다른 곳으로 갔거나 다시 접었으면 그만둔다.
      if (!pane || pane.turn !== turn || !some.every((path) => unfolded(pane).includes(path))) return;
      const dirs = useDirs.getState();
      next.push(...some.flatMap((path) => (dirs[pathKey(path)]?.entries ?? []).filter(opensUp).map((entry) => entry.path)));
    }
    level = next;
  }
}

/** 트리의 화살표. `deep`이면 안쪽까지 모두 펼치거나 접는다. */
export function toggleFold(paneId: string, path: string, deep = false) {
  const open = unfolded(paneById(paneId)!).includes(path);
  if (open) shut(paneId, [path], deep);
  else void (deep ? unfoldAll(paneId, [path]) : unfold(paneId, [path]));
}

/** 펼친 폴더를 접는다. 그 안을 보고 있었으면 접은 폴더와 그다음 것이 보인다. */
export function shut(paneId: string, paths: string[], deep = false) {
  shownList(paneId)?.comeBack?.(paths);
  fold(paneId, paths, deep);
}

/** 하나라도 펼쳤으면 모두 접고, 아니면 모두 펼친다. */
export function toggleAll(paneId: string) {
  const pane = paneById(paneId)!;
  const root = folderOf(pane)!;
  if (unfolded(pane).length) return shut(paneId, pane.open.filter((path) => isInside(path, root)), true);
  void unfoldAll(paneId, (useDirs.getState()[pathKey(root)]?.entries ?? []).filter(opensUp).map((entry) => entry.path));
}

/**
 * 붙여넣거나 새로 만든 것이 들어갈 폴더. 트리에서 펼친 폴더나 단에서 하나만 고른 폴더처럼 안이 나와 있으면 그 안이고,
 * 다른 것을 골라 두었으면 그것이 있는 폴더다. 고른 것이 없으면 보고 있는 폴더다.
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

/** 붙여넣을 폴더. 고른 폴더를 복사해 그대로 붙여넣는 것이면 그 옆에 넣는다. 자기 안에는 넣을 수 없다. */
export function pasteTo(pane: Pane): string | null {
  const dir = insideOf(pane);
  const itself = dir !== null && dir !== folderOf(pane) && core().clipboard.paths.some((path) => samePath(path, dir));
  return itself ? parentOf(dir) : dir;
}

// ── 단 ────────────────────────────────────────────────────────

/** 이 폴더를 열면 맨 앞에 나올 것. 아직 다 읽지 않았으면 모른다. */
function firstIn(path: string): Entry | undefined {
  const dir = useDirs.getState()[pathKey(path)];
  const view = viewOf(core(), path);
  return dir?.ready ? groupEntries(arrange(dir.entries, view, core().settings), view)[0]?.entries[0] : undefined;
}

/** 앞이나 뒤로 가면 단으로 보던 이 폴더인지. 그러면 거기서 고르고 스크롤한 것까지 돌아온다. */
const isNext = (pane: Pane, by: 1 | -1, path: string) => {
  const at = pane.at + by;
  return pane.visits[at] !== undefined && samePlace(pane.visits[at].place, folder(path)) && lineOf({ ...pane, at }).length > 0;
};

/** 고른 폴더의 단으로 들어가 첫 항목을 고른다. 방금 나온 폴더면 그때 골라 둔 것을 다시 고른다. */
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

/** 왼쪽 단으로 나온다. 맨 왼쪽이었으면 그 위의 폴더가 왼쪽에 더 나온다. */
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

/** 다시 연결한다. 로그인이 필요하면 묻는다. 이어지면 보고 있던 목록은 저절로 새로 읽힌다. */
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
    // 쓰고 있는 파일이 있으면 무엇 때문인지 핵심이 적어 준다.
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

/** 연결한 곳의 파일을 내 컴퓨터의 다운로드 폴더로 복사한다. */
export function download(paths: string[]) {
  const downloads = core().known.find((item) => item.name === '다운로드');
  if (downloads) transfer('copy', paths, downloads.path);
  else chooseFolder('copy', paths);
}

/** 바꾸는 일을 할 수 없게 연결한 곳인지 */
export const isLocked = (path: string, state = core()) => connectionOf(state, path)?.readOnly ?? false;

/** 다른 컴퓨터에 있는 것은 경로가 아니라 주소라고 부른다. */
export const isAddress = (path: string) => {
  const computer = computerOf(path);
  return computer !== null ? !isLinux(computer) : connectionOf(core(), path) !== undefined;
};

// ── 복사, 이동 ────────────────────────────────────────────────

let copied: Promise<void> = Promise.resolve();

/** 폴더와 그 안의 것을 함께 골랐으면 폴더만 다룬다. 아래의 일들도 모두 그렇다. */
export const copyFiles = (paths: string[], cut: boolean) => {
  if (!paths.length) return;
  const { clipboard: before } = core();
  const clipboard = { paths: outermost(paths), cut, text: false, picture: false };
  // 대답을 기다리지 않고 적어 둔다. 잘라낸 것이 바로 흐려지고, 연달아 붙여넣을 때 어디에 넣을지도 이것을 보고 정한다.
  useCore.setState({ clipboard });
  // 앞의 것이 끝난 다음에 해야, 연달아 복사했을 때 늘 나중 것이 남는다.
  copied = copied.then(() => host.copy(clipboard.paths, cut)).catch((error) => {
    if (core().clipboard === clipboard) useCore.setState({ clipboard: before });
    report(error);
  });
};

/**
 * 연달아 눌러도 방금 복사한 것을 붙여넣는다. 파일이 아니라 글자나 그림을 복사해 두었으면 파일로 만들어 고른다.
 * `picture`이면 글자와 함께 복사된 그림을 붙여넣는다.
 */
export async function pasteInto(dir: string, picture = false) {
  const since = pickCount();
  try {
    await copied;
    const path = await host.paste(dir, picture);
    if (path === null) return;
    notify(`복사한 ${object(path.endsWith('.png') ? '그림' : '글자')} 파일로 붙여넣었습니다`, undoAction);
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

/** 같은 디스크 안에서는 이동, 다른 디스크로는 복사가 기본이다. */
export function defaultMode(paths: string[], dir: string): TransferMode {
  return paths.every((path) => diskOf(path) === diskOf(dir)) ? 'move' : 'copy';
}

/** 옮겨도 달라질 것이 없는 자리인지. 이미 있는 폴더, 자기 자신, 자기 안 */
export function canDrop(paths: string[], dir: string, mode: TransferMode): boolean {
  if (paths.some((path) => isInside(dir, path))) return false;
  return mode === 'copy' || paths.some((path) => !samePath(parentOf(path) ?? '', dir));
}

export function transfer(mode: TransferMode, paths: string[], dir: string) {
  if (paths.length) void host.transfer(mode, outermost(paths), dir).catch(report);
}

export const chooseFolder = (mode: TransferMode, paths: string[], done = (dir: string) => transfer(mode, paths, dir)) => openDialog({
  kind: 'pickFolder',
  title: mode === 'move' ? '어디로 이동할까요?' : '어디에 복사할까요?',
  action: mode === 'move' ? '이동' : '복사',
  start: folderOf(activePane()),
  done,
});

// ── 모아 두기 ─────────────────────────────────────────────────

/** 모두 이미 담은 것인지 */
export function isShelved(chosen: string[], { shelf } = core()): boolean {
  const all = new Set(shelf.map((entry) => pathKey(entry.path)));
  return all.size > 0 && chosen.length > 0 && outermost(chosen).every((path) => all.has(pathKey(path)));
}

export const unshelve = (paths: string[]) => void host.unshelve(paths).catch(report);

/** 담는다. 파일은 제자리에 있다. 담았으면 참 */
export async function shelve(paths: string[]): Promise<boolean> {
  if (!paths.length) return false;
  try {
    if (await host.shelve(outermost(paths))) return true;
    notify('모아 둔 폴더에 이미 들어 있습니다');
  } catch (error) {
    report(error);
  }
  return false;
}

/** 고른 것을 담는다. 모두 이미 담은 것이면 뺀다. */
export async function toggleShelf(chosen: string[]) {
  const added = !isShelved(chosen);
  if (!added) unshelve(outermost(chosen));
  // 크게 미리 보는 동안에는 아래의 막대가 없으므로 말로 알린다.
  if ((!added || (await shelve(chosen))) && isPreviewing()) notify(added ? '모아 두었습니다' : '모아 둔 것에서 뺐습니다');
}

/** 모아 둔 것을 모두 보낸다. 간 것은 목록에서 빠지고, 가지 못한 것은 남는다. */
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

/** 클립보드에 글자를 넣는다. */
export async function putText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 창에 포커스가 없으면 위 방법이 막힌다.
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

/** 휴지통으로 보낸다. 다른 컴퓨터에는 휴지통이 없을 수 있어, 거기서는 되돌릴 수 없다고 알리고 지운다. */
/** 디스크의 휴지통 폴더를 버리거나 지우라고 하면 휴지통을 비운다. 다른 것과 함께 골랐으면 그것만 뺀다. */
function withoutBin(chosen: string[]): string[] {
  const paths = chosen.filter((path) => !isBin(path));
  if (chosen.length && !paths.length) emptyTrash();
  return paths;
}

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
  const title = ids ? `${count}개를 완전히 삭제합니다` : `휴지통에 있는 ${count}개를 모두 삭제합니다`;
  const yes = await confirm({ title, body: '되돌릴 수 없습니다', action: ids ? '삭제' : '휴지통 비우기', danger: true });
  if (yes) await host.purge(ids).catch(report);
}

// ── 만들기와 이름 ─────────────────────────────────────────────

/** 새로 생긴 항목이 목록에 나타나면 고른다. 일을 시작한 뒤에(`since`) 사용자가 다른 것을 골랐으면 그대로 둔다. */
export const selectWhenListed = (dir: string, paths: string[], since: number, then?: () => void) =>
  void readDir(dir).then(() => selectListed(dir, paths, since) && then?.());

/** 목록에 있으면 고르고 참을 돌려준다. */
function selectListed(dir: string, paths: string[], since: number): boolean {
  const pane = activePane();
  const besides = isBesides(pane, dir);
  if (!paths.length || pickCount() !== since || !(besides || isListed(pane, dir))) return false;
  const wanted = new Set(paths.map(pathKey));
  const found = (useDirs.getState()[pathKey(dir)]?.entries ?? []).filter((entry) => wanted.has(pathKey(entry.path))).map((entry) => entry.path);
  if (!found.length) return false;
  // 옆 단에 생긴 것을 고르려면 그 단으로 옮겨 가야 한다.
  if (besides) go(pane.id, folder(dir), found, true);
  else selectFor(pane.id, found, found[0]!);
  return true;
}

/** 새로 만든 것은 찾은 결과나 여러 폴더에서 모은 목록에 나오지 않으므로, 폴더의 목록으로 돌아간다. */
function backToList(pane: Pane) {
  if (pane.found?.text) setQuery(pane.id, '');
  showFlat(pane.id, false);
  showLargest(pane.id, false);
}

async function make(dir: string, create: () => Promise<string>) {
  const since = pickCount();
  try {
    const path = await create();
    const pane = activePane();
    backToList(pane);
    // 트리에서 접혀 있는 폴더 안에 만들었으면 펼쳐서 보여 준다.
    if (shownList(pane.id)?.nodes?.get(dir)?.open === false) await unfold(pane.id, [dir]);
    selectWhenListed(dir, [path], since, () => void startRename(activePane().id, path));
  } catch (error) {
    report(error);
  }
}

export const newFolder = (dir: string) => make(dir, () => asAdmin(dir, (admin) => host.newFolder(dir, admin)));
export const newFile = (dir: string, ext: string) => make(dir, () => host.newFile(dir, ext));

/** 고른 것을 새 폴더 하나에 넣는다. 한 폴더에 있던 것이면 그 폴더에, 여러 폴더에 흩어져 있던 것이면 보고 있는 폴더에 만든다. */
export async function newFolderWith(chosen: string[]) {
  const paths = outermost(chosen);
  const [first, ...others] = paths.map((path) => parentOf(path) ?? '');
  const dir = first && others.every((other) => samePath(other, first)) ? first : folderOf(activePane());
  if (paths.length && dir) await make(dir, () => host.newFolderWith(paths, dir));
}

export const newShortcut = (dir: string) => void host.newShortcut(dir).catch(report);

/** 권한이 없으면 관리자 권한으로 할지 묻고, 그러자고 하면 Windows의 확인 창을 거쳐 이어서 한다. */
async function asAdmin<T>(path: string, work: (admin: boolean) => Promise<T>): Promise<T> {
  try {
    return await work(false);
  } catch (error) {
    // 다른 컴퓨터에서는 이 컴퓨터의 관리자 권한이 소용없다.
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

/** 하나면 그 자리에서, 여러 개면 창을 띄워 이름을 바꾼다. */
export async function renameSelected(pane: Pane) {
  const entries = selectedEntries(pane);
  const paths = entries.map((entry) => entry.path);
  if (paths.length === 1) return startRename(pane.id, paths[0]!);
  if (paths.length > 1 && (await mayChange(paths))) openDialog({ kind: 'renameMany', paths, name: entries[0]!.name });
}

/** 이름을 바꾼다. 못 바꾸면 까닭을 던진다. */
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
  try {
    const added = await host.addFavorite(path, null, at);
    notify(added ? '즐겨찾기에 등록했습니다' : '이미 등록한 폴더입니다');
  } catch (error) {
    report(error);
  }
}

export async function removeFavorite(id: number) {
  try {
    await host.removeFavorite(id);
    notify('즐겨찾기에서 뺐습니다', undoAction);
  } catch (error) {
    report(error);
  }
}

export function toggleFavorite(path: string) {
  if (!isFavorite(core(), path)) return void addFavorite(path);
  const favorite = core().favorites.find((item) => samePath(item.path, path));
  if (favorite) void removeFavorite(favorite.id);
}

// ── Windows ───────────────────────────────────────────────────

/** 원래 탐색기의 메뉴. 고른 것이 없으면 폴더의 빈 곳을 누른 메뉴다. */
export function windowsMenu(pane: Pane, x: number, y: number) {
  const paths = [...pane.selected];
  const dir = folderOf(pane);
  if (paths.length) void host.windowsMenu(paths, false, x, y).catch(report);
  else if (dir) void host.windowsMenu([dir], true, x, y).catch(report);
}

export const showProperties = (paths: string[]) => void host.showProperties(paths).catch(report);
export const openTerminal = (dir: string) => void host.openTerminal(dir).catch(report);

// ── 폴더 크기 ─────────────────────────────────────────────────

/** 크기를 센다. 결과는 오른쪽 패널에 나오므로 접혀 있으면 연다. */
export function measureFolder(path: string) {
  startMeasuring(path);
  openPanel();
}

// ── 오른쪽 패널 ───────────────────────────────────────────────

export const isPanelOpen = () => (isNarrow() ? useUi.getState().panelOver : isBeside());

/** 이번만 연다. 창이 좁을 때는 목록 위에 띄운다. */
function openPanel() {
  if (isNarrow()) useUi.setState({ panelOver: true });
  else if (core().settings.rightPanel && chosenOne() !== null) usePanel.setState({ out: true });
  else usePanel.setState({ held: true });
}

/** 고른 것이 있을 때 접거나 펴면 앞으로도 그대로 한다. 고른 것이 없을 때는 이번만 열어 저장 공간을 보여 준다. */
function showPanel(on: boolean) {
  if (isNarrow()) return useUi.setState({ panelOver: on });
  if (chosenOne() === null) return usePanel.setState({ held: on });
  usePanel.setState({ held: false, out: on });
  if (core().settings.rightPanel !== on) void changeSettings({ rightPanel: on });
}

export const togglePanel = () => showPanel(!isPanelOpen());

/** 고른 것 대신 저장 공간을 보여 준다. */
export function showDisks() {
  const pane = activePane();
  setSelection(pane.id, [], pane.cursor);
  openPanel();
}

/** 패널에 보이는 것 하나를 켜고 끈다. 접혀 있으면 그것을 켜서 열고, 둘 다 끄면 접는다. */
export function togglePart(part: 'panelPreview' | 'panelInfo') {
  const { panelPreview, panelInfo } = core().settings;
  const next = { panelPreview, panelInfo, [part]: !isPanelOpen() || !core().settings[part] };
  if (!next.panelPreview && !next.panelInfo) return showPanel(false);
  void changeSettings(next);
  showPanel(true);
}
