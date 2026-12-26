/** 이 창 위에 잠깐 뜨는 것들. 메뉴, 알림, 입력 창 */

import { create } from 'zustand';
import type { Address, AppError, BuildGoal, BuildPlan, BundleExtras, BundlePlan, Connection, PackPlan, Project } from '../bindings/core';
import type { MenuEntry } from '../lib/menu';
import { explain } from '../lib/messages';
import type { Obstacle } from '../lib/projects';
import { toAppError } from '../lib/host';

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

/** 메뉴가 붙을 자리. 누른 점이면 너비와 높이가 없고, 버튼이면 버튼의 네모다. */
export interface At {
  x: number;
  y: number;
  width?: number;
  height?: number;
  /** 버튼의 오른쪽 끝이 아니라 왼쪽 끝에 맞춘다. 고른 것이 적힌 버튼은 적힌 말과 메뉴의 말이 나란해야 읽기 쉽다. */
  start?: boolean;
}

export interface OpenMenu {
  id: number;
  at: At;
  items: MenuEntry[];
}

export type Dialog =
  | { kind: 'confirm'; title: string; body?: string; action: string; danger?: boolean; answer: (yes: boolean) => void }
  | { kind: 'addFavorite'; path: string | null }
  | { kind: 'label'; name: string; body: string; hint: string; done: (label: string) => Promise<void> }
  | { kind: 'connect'; address: Address | null; pane: string | null }
  | { kind: 'editConnection'; connection: Connection }
  | { kind: 'relocate'; path: string }
  /** `back`이 있으면 고르지 않고 닫았을 때 보던 창으로 돌아간다. */
  | { kind: 'pickFolder'; title: string; body?: string; action: string; start: string | null; done: (path: string) => void; back?: () => void }
  | { kind: 'renameMany'; paths: string[]; name: string }
  | { kind: 'failures'; job: number }
  | { kind: 'askBuild'; plan: BuildPlan }
  /** `tries`는 다시 확인했는데도 그대로인 횟수 */
  | { kind: 'obstacle'; project: Project; goal: BuildGoal | null; obstacle: Obstacle; tries: number }
  | { kind: 'record'; job: number }
  /** 아직 살펴보는 중이면 `plan`이 없다. `task`는 그 일을 그만둘 때 쓰는 번호다. */
  | { kind: 'bundle'; task: number; name: string; plan: BundlePlan | null; extras: BundleExtras }
  /** `zip`의 비밀번호를 묻는다. `passwords`는 앞의 zip에서 맞은 것이다. */
  | { kind: 'unlock'; zip: string; paths: string[]; dest: string | null; passwords: string[] }
  /** 만들 곳을 고르고 돌아왔을 때 적던 것이 그대로 있게, 고친 이름과 건 비밀번호를 함께 둔다. */
  | { kind: 'pack'; paths: string[]; plan: PackPlan; name: string | null; password: string | null }
  | { kind: 'settings' }
  | { kind: 'notices' }
  | { kind: 'closing' };

/** 하던 일을 이어 가려면 사용자가 답해야 하는 것 */
export type Asking = { kind: 'login'; connection: Connection; error: AppError } | { kind: 'allow'; connection: Connection };

interface Ui {
  toast: Toast | null;
  menu: OpenMenu | null;
  dialog: Dialog | null;
  /** 다른 입력 창이 떠 있어도 그 위에 나온다. */
  question: (Asking & { answer: (yes: boolean) => void }) | null;
  /** 창이 좁아 접혀 있던 오른쪽 패널을 잠깐 연 것 */
  panelOver: boolean;
  /** 여러 작업을 펼쳐 보는지 */
  jobsOpen: boolean;
  /** 이름을 고치는 중인 항목 */
  renaming: { pane: string; path: string } | null;
  /** 경로를 직접 적는 중인 쪽 */
  typingPath: string | null;
  /** 좁아서 아이콘만 남은 찾기 칸을 펼친 쪽 */
  searching: string | null;
  /** 보기 설정을 열어 둔 쪽 */
  viewing: string | null;
  /** 이름으로 가기를 열어 둔 것 */
  jumping: boolean;
}

export const useUi = create<Ui>()(() => ({
  toast: null, menu: null, dialog: null, question: null, panelOver: false, jobsOpen: false, renaming: null, typingPath: null, searching: null, viewing: null,
  jumping: false,
}));

const set = useUi.setState;
let last = 0;

/** 아래쪽에 잠깐 나오는 말. 돌려주는 것을 부르면, 아직 떠 있을 때 거둔다. */
export function notify(text: string, action?: Toast['action']): () => void {
  const toast: Toast = { id: ++last, text, action };
  set({ toast });
  return () => set((state) => (state.toast === toast ? { toast: null } : state));
}

/** 메뉴를 연 버튼을 다시 눌러서 닫았으면 그 버튼의 자리 */
let shut: At | null = null;
/** 누르는 동안에는 버튼이 조금 작아져 자리가 꼭 같지 않다. */
const near = (a: At, b: At) => Math.abs(a.x - b.x) < 4 && Math.abs(a.y - b.y) < 4;

export function openMenu(at: At, items: MenuEntry[]) {
  const again = shut !== null && near(shut, at);
  shut = null;
  if (!again) set({ menu: { id: ++last, at, items } });
}

export const closeMenu = () => set({ menu: null });

/** 떠 있는 메뉴의 바깥에 있는 버튼을 눌렀다. 그 메뉴를 연 버튼이면, 누를 때 닫힌 메뉴가 손을 떼면서 다시 열리지 않게 한다. */
export function pressOutside(at: At, button: Element | null) {
  if (!at.height || !button || !near(at, button.getBoundingClientRect())) return;
  shut = at;
  const forget = () => void (shut = null);
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, forget, { capture: true, once: true });
}

export const openDialog = (dialog: Dialog) => set({ dialog, menu: null });
export const closeDialog = () => set({ dialog: null });

export function confirm(question: { title: string; body?: string; action: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    openDialog({
      kind: 'confirm', ...question,
      answer: (yes) => {
        closeDialog();
        resolve(yes);
      },
    });
  });
}

/** 안 된 이유를 한 줄로 알린다. 사용자가 스스로 취소한 것은 알리지 않는다. */
export function report(error: unknown) {
  const problem: AppError = toAppError(error);
  if (problem.code !== 'cancelled') notify(explain(problem));
}
