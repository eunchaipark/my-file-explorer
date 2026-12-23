/** 목록이 지금 어떤 순서와 모양으로 보이는지. 키보드와 메뉴가 화면을 거치지 않고 찾아본다. */

import type { Entry } from '../bindings/core';
import { activePane } from './tabs';

export interface ShownList {
  /** 보이는 차례대로 */
  entries: Entry[];
  /** 한 칸 옆이나 아래의 항목. 끝이면 그대로 */
  step(index: number, dx: number, dy: number): number;
  /** 한 화면에 들어가는 만큼 */
  page(index: number, direction: 1 | -1): number;
  reveal(index: number): void;
  focus(): void;
  /** 메뉴를 키보드로 열 때 쓰는 자리 */
  pointOf(index: number): { x: number; y: number };
}

const lists = new Map<string, ShownList>();

/** 메뉴나 입력 창이 닫히면 쓰던 목록으로 포커스를 돌려준다. */
export const focusList = () => lists.get(activePane().id)?.focus();

export const shownList = (pane: string) => lists.get(pane);

export function registerList(pane: string, list: ShownList): () => void {
  lists.set(pane, list);
  return () => {
    if (lists.get(pane) === list) lists.delete(pane);
  };
}
