import type { LucideIcon } from 'lucide-react';

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  /** 오른쪽에 적는 단축키 */
  keys?: string;
  /** 있으면 고를 수 있는 항목이고, 참이면 지금 골라진 것 */
  checked?: boolean;
  disabled?: boolean;
  run?: () => void;
  items?: MenuEntry[];
}

/** `-`는 가는 선 */
export type MenuEntry = MenuItem | '-';

/** 조건에 맞지 않아 빠진 항목과, 그래서 겹치거나 끝에 남은 선을 정리한다. */
export function menu(...entries: (MenuEntry | false | null | undefined)[]): MenuEntry[] {
  const list = entries.filter((entry): entry is MenuEntry => !!entry);
  return list.filter((entry, i) => entry !== '-' || (i > 0 && i < list.length - 1 && list[i - 1] !== '-'));
}
