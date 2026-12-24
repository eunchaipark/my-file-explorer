/** 보기의 네 갈래와, 갈래마다 고를 수 있는 모양 */

import { Columns3, LayoutGrid, List, ListTree } from 'lucide-react';
import type { SortKey, ViewMode } from '../bindings/core';

export type Family = 'list' | 'tree' | 'columns' | 'icons';

export const FAMILIES = [
  { value: 'list', label: '목록으로 보기', text: '목록', icon: List },
  { value: 'tree', label: '트리로 보기', text: '트리', icon: ListTree },
  { value: 'columns', label: '단으로 보기', text: '단', icon: Columns3 },
  { value: 'icons', label: '아이콘으로 보기', text: '아이콘', icon: LayoutGrid },
] as const satisfies { value: Family; label: string; text: string; icon: typeof List }[];

export const SHAPES: Record<'list' | 'icons', { value: ViewMode; label: string }[]> = {
  list: [{ value: 'details', label: '자세히' }, { value: 'list', label: '이름만' }, { value: 'content', label: '내용' }],
  icons: [
    { value: 'small', label: '작게' }, { value: 'medium', label: '보통' }, { value: 'large', label: '크게' },
    { value: 'extraLarge', label: '아주 크게' }, { value: 'tiles', label: '타일' },
  ],
};

export const familyOf = (mode: ViewMode): Family =>
  mode === 'tree' || mode === 'columns' ? mode : SHAPES.list.some((shape) => shape.value === mode) ? 'list' : 'icons';

export const SORT_KEYS: [SortKey, string][] = [
  ['name', '이름'], ['modified', '수정한 날짜'], ['created', '만든 날짜'], ['kind', '종류'], ['size', '크기'],
];

/** 이것으로 정렬할 때 흔히 바라는 방향. 날짜는 최근 것이, 크기는 큰 것이 먼저다. 탐색기도 그렇다. */
export const startsDescending = (sort: SortKey) => sort === 'modified' || sort === 'created' || sort === 'size';

/** 무엇이 먼저 나오는지. ‘오름차순’은 날짜에서 어느 쪽인지 헷갈린다. */
export function directionOf(sort: SortKey, descending: boolean): string {
  switch (sort) {
    case 'modified':
    case 'created':
      return descending ? '최근 것부터' : '오래된 것부터';
    case 'size':
      return descending ? '큰 것부터' : '작은 것부터';
    default:
      return descending ? '가나다 거꾸로' : '가나다순';
  }
}
