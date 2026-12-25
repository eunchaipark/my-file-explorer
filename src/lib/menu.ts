import type { Icon } from './icons';

export interface MenuItem {
  label: string;
  icon?: Icon;
  /** 오른쪽에 적는 단축키 */
  keys?: string;
  /** 있으면 고를 수 있는 항목이고, 참이면 지금 골라진 것 */
  checked?: boolean;
  disabled?: boolean;
  run?: () => void;
  items?: MenuEntry[];
  /** 이름으로 찾을 때 함께 맞춰 볼 다른 말 */
  also?: string[];
  /** 안에 든 것이 할 일이 아니라 고를 폴더의 이름인지. ‘이동’ 안의 ‘사진’이 그렇다. */
  folders?: boolean;
}

/** 아래 항목이 무엇에 대한 것인지 알리는 말. 고를 수는 없다. */
export interface MenuTitle {
  title: string;
}

/** `-`는 가는 선 */
export type MenuEntry = MenuItem | MenuTitle | '-';

/** 조건에 맞지 않아 빠진 항목과, 그래서 겹치거나 끝에 남은 선을 정리한다. */
export function menu(...entries: (MenuEntry | false | null | undefined)[]): MenuEntry[] {
  const list = entries.filter((entry): entry is MenuEntry => !!entry);
  return list.filter((entry, i) => entry !== '-' || (i > 0 && i < list.length - 1 && list[i - 1] !== '-'));
}
