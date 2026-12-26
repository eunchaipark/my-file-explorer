/** 홈과 휴지통에 보이는 것, 그리고 파일을 여는 프로그램 */

import { create } from 'zustand';
import type { AppError, FolderSize, FrequentFolder, Program, Programs, RecentItem, TrashEntry } from '../bindings/core';
import { host, nextId, toAppError } from '../lib/host';
import { isZip } from '../lib/kinds';
import { extOf, nameOf } from '../lib/paths';
import { placeOf, useTabs, type Place } from './tabs';

interface Places {
  frequent: FrequentFolder[] | null;
  recent: RecentItem[] | null;
  trash: TrashEntry[] | null;
  trashError: AppError | null;
}

export const usePlaces = create<Places>()(() => ({ frequent: null, recent: null, trash: null, trashError: null }));

const set = usePlaces.setState;

/** 화면에 있는 동안에만 읽고, 잇달아 바뀌면 모아서 한 번 읽는다. */
function refresher(kind: Place['kind'], read: () => Promise<void>) {
  let timer = 0;
  let running = false;
  let again = false;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    await read().catch(() => {});
    running = false;
    if (again) {
      again = false;
      void run();
    }
  };
  return (soon = false) => {
    const { tabs, active, panes } = useTabs.getState();
    const visible = tabs.find((tab) => tab.id === active)?.panes.some((id) => placeOf(panes[id]!).kind === kind);
    if (!visible) return;
    clearTimeout(timer);
    timer = window.setTimeout(run, soon ? 0 : 200);
  };
}

export const refreshHome = refresher('home', async () => {
  await Promise.all([
    host.frequentFolders().then((frequent) => set({ frequent })),
    host.recentFiles().then((recent) => set({ recent })),
  ]);
});

export const refreshTrash = refresher('trash', () =>
  host.trashEntries().then(
    (trash) => set({ trash, trashError: null }),
    (error) => set({ trash: [], trashError: toAppError(error) }),
  ),
);

/** 같은 확장자는 같은 프로그램으로 연다. 한 번 안 것은 바로 쓰고, 오래됐으면 그사이에 다시 물어 다음에 쓴다. */
const programs = new Map<string, { at: number; result: Promise<Programs> }>();
export const useProgramNames = create<Record<string, Programs>>()(() => ({}));

export function programsOf(path: string): Promise<Programs> {
  const key = extOf(path);
  const known = programs.get(key);
  if (known && Date.now() - known.at < 60_000) return known.result;
  const asked = host.programs(path).catch((): Programs => ({ default: null, others: [] }));
  const now = { at: Date.now(), result: known?.result ?? asked };
  programs.set(key, now);
  void asked.then((found) => {
    now.result = asked;
    if (JSON.stringify(found) !== JSON.stringify(useProgramNames.getState()[key])) useProgramNames.setState({ [key]: found });
  });
  return now.result;
}

/**
 * zip을 여는 프로그램이 따로 없거나 원래 탐색기인지. 탐색기가 하는 일은 안에 든 것을 보여 주는 것이라 이 앱의 미리보기로 대신한다.
 * 반디집처럼 정해 둔 프로그램이 있으면 그것으로 연다.
 */
export const isOwnZip = (name: string, program: Program | null | undefined) =>
  isZip(name) && (!program || nameOf(program.id).toLowerCase() === 'explorer.exe');

/** 기본 프로그램을 바꾸고 나면 다시 묻는다. */
export function askProgramsAgain(path: string) {
  programs.delete(extOf(path));
  void programsOf(path);
}

// ── 폴더 크기 ─────────────────────────────────────────────────

/** ‘크기 계산’을 누른 폴더. 한 번에 하나만 센다. */
export const useMeasured = create<{ path: string | null; size: FolderSize | null }>()(() => ({ path: null, size: null }));

export function startMeasuring(path: string) {
  stopMeasuring();
  const id = nextId();
  useMeasured.setState({ path, size: { id, bytes: 0, files: 0, folders: 0, done: false } });
  void host.folderSize(id, path).catch(stopMeasuring);
}

export function stopMeasuring() {
  const { size } = useMeasured.getState();
  if (size && !size.done) void host.cancel(size.id);
  useMeasured.setState({ path: null, size: null });
}

export function onMeasured(size: FolderSize) {
  if (useMeasured.getState().size?.id === size.id) useMeasured.setState({ size });
}
