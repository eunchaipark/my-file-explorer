/** 이 창 위에 잠깐 뜨는 것들. 메뉴, 알림, 입력 창 */

import { create } from 'zustand';
import type { Address, AppError, Connection } from '../bindings/core';
import type { MenuEntry } from '../lib/menu';
import { explain } from '../lib/messages';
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
  | { kind: 'pickFolder'; title: string; action: string; start: string | null; done: (path: string) => void }
  | { kind: 'renameMany'; paths: string[]; name: string }
  | { kind: 'failures'; job: number }
  | { kind: 'settings' }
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
}

export const useUi = create<Ui>()(() => ({
  toast: null, menu: null, dialog: null, question: null, panelOver: false, jobsOpen: false, renaming: null, typingPath: null, searching: null, viewing: null,
}));

const set = useUi.setState;
let last = 0;

/** 아래쪽에 잠깐 나오는 말. 돌려주는 것을 부르면, 아직 떠 있을 때 거둔다. */
export function notify(text: string, action?: Toast['action']): () => void {
  const toast: Toast = { id: ++last, text, action };
  set({ toast });
  return () => set((state) => (state.toast === toast ? { toast: null } : state));
}

export const openMenu = (at: At, items: MenuEntry[]) => set({ menu: { id: ++last, at, items } });
export const closeMenu = () => set({ menu: null });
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
