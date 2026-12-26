/** 목록이 지금 어떤 순서와 모양으로 보이는지. 키보드와 메뉴가 화면을 거치지 않고 찾아본다. */

import type { Entry } from '../bindings/core';
import type { Node } from '../lib/unfold';
import { activePane } from './tabs';

export interface ShownList {
  /** 보이는 차례대로 */
  entries: Entry[];
  /** 트리로 볼 때, 펼치고 접을 수 있는 줄의 자리 */
  nodes?: ReadonlyMap<string, Node>;
  /** 가리키던 것이 없어졌으면, 그 자리에 지금 와 있는 것의 차례. 맨 끝에 있던 것이면 항목의 수와 같다. 그 밖에는 -1이나 없음 */
  readonly gap?: number;
  /** 한 칸 옆이나 아래의 항목. 끝이면 그대로 */
  step(index: number, dx: number, dy: number): number;
  /** 한 화면에 들어가는 만큼 */
  page(index: number, direction: 1 | -1): number;
  reveal(index: number): void;
  /** 펼친 폴더를 접기 직전에 부른다. 그 줄이 위에 붙어 있으면 그 폴더가 시작하는 곳으로 먼저 돌아간다. */
  comeBack?(paths: string[]): void;
  focus(): void;
  /** 메뉴를 키보드로 열 때 쓰는 자리 */
  pointOf(index: number): { x: number; y: number };
}

const lists = new Map<string, ShownList>();

/** 목록을 덮고 있는 큰 미리보기. 그동안은 목록 대신 포커스를 받는다. */
let cover: (() => void) | null = null;

export function coverList(focus: () => void): () => void {
  cover = focus;
  return () => {
    if (cover === focus) cover = null;
  };
}

/** 메뉴나 입력 창이 닫히면 쓰던 목록으로 포커스를 돌려준다. */
export const focusList = () => (cover ? cover() : lists.get(activePane().id)?.focus());

/** 떠 있던 것이 사라진 뒤에 부른다. 그 사이에 이름 입력칸처럼 다른 것이 포커스를 받았으면 그대로 둔다. */
export function returnFocus() {
  const now = document.activeElement;
  if (!now || now === document.body) focusList();
}

export const shownList = (pane: string) => lists.get(pane);

export function registerList(pane: string, list: ShownList): () => void {
  lists.set(pane, list);
  return () => {
    if (lists.get(pane) === list) lists.delete(pane);
  };
}
