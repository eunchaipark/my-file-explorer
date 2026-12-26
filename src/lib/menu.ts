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
  /** 그림 밑에 적을 짧은 말. 맨 위 한 줄에 나란히 놓을 때만 쓴다. */
  short?: string;
  /** 비슷한 일을 모아 두기만 한 것인지. 이름으로 찾을 때 안에 든 일의 이름 앞에 적지 않는다. */
  drawer?: boolean;
  /** 이름으로 찾을 때 함께 맞춰 볼 다른 말 */
  also?: string[];
  /** 안에 든 것이 할 일이 아니라 고를 폴더의 이름인지. ‘이동’ 안의 ‘사진’이 그렇다. */
  folders?: boolean;
}

/** 아래 항목이 무엇에 대한 것인지 알리는 말. 고를 수는 없다. */
export interface MenuTitle {
  title: string;
}

/** 자주 쓰는 일을 그림과 짧은 이름으로 나란히 놓은 한 줄 */
export interface MenuRow {
  row: MenuItem[];
}

/** `-`는 가는 선 */
export type MenuEntry = MenuItem | MenuTitle | MenuRow | '-';

/** 조건에 맞지 않으면 빠지는 것 */
export type Maybe<T> = T | false | null | undefined;

/** 조건에 맞지 않아 빠진 항목과, 그래서 겹치거나 끝에 남은 선을 정리한다. */
export function menu(...entries: Maybe<MenuEntry>[]): MenuEntry[] {
  const list: MenuEntry[] = [];
  for (const entry of entries) {
    if (entry && (entry !== '-' || (list.length > 0 && list.at(-1) !== '-'))) list.push(entry);
  }
  if (list.at(-1) === '-') list.pop();
  return list;
}

/**
 * 가장 자주 쓰는 일은 맨 위 한 줄(`top`)에 나란히 놓아, 어느 메뉴에서나 같은 자리에서 고르게 한다.
 * 할 수 있는 것이 두 가지뿐이면 줄이 휑해서, 다른 항목 사이에 둘 것(`rest`)으로 돌려준다.
 */
export function handy(...items: Maybe<MenuItem>[]): { top: MenuEntry[]; rest: MenuItem[] } {
  const list = items.filter((item): item is MenuItem => !!item);
  return list.length > 2 ? { top: [{ row: list }, '-'], rest: [] } : { top: [], rest: list };
}

/** 비슷한 일을 모아 둔 서랍. 한 가지뿐이면 서랍 없이 그대로 놓는다. */
export function drawer(label: string, icon: Icon, ...entries: Maybe<MenuEntry>[]): MenuItem | false {
  const items = menu(...entries);
  const [first] = items;
  if (items.length === 1 && first !== '-' && 'label' in first!) return first;
  return items.length > 0 && { label, icon, drawer: true, items };
}
