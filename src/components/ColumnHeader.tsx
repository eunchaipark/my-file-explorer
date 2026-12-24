import { ChevronsDownUp, ChevronsUpDown, ChevronUp } from 'lucide-react';
import type { PointerEvent } from 'react';
import type { FolderView, SortKey } from '../bindings/core';
import { textScale } from '../state/scale';
import type { ListColumn } from './FileRow';
import { IconButton } from './parts';

interface Props {
  view: FolderView;
  columns: ListColumn[];
  /** 트리로 볼 때, 하나라도 펼쳐 두었는지와 한꺼번에 펼치고 접는 일 */
  folds?: { any: boolean; toggle: () => void };
  onSort: (key: SortKey) => void;
  onResize?: (key: SortKey, width: number) => void;
}

const MIN = 64;
const MAX = 480;

/** 열 제목. 누르면 정렬하고, 왼쪽 경계를 끌면 너비가 바뀐다. */
export function ColumnHeader({ view, columns, folds, onSort, onResize }: Props) {
  const title = (key: ListColumn['key'] | 'name', label: string) => (
    <button type="button" disabled={key === 'where'} onClick={() => key !== 'where' && onSort(key)}>
      <span className="cut">{label}</span>
      {view.sort === key && <ChevronUp size={14} strokeWidth={1.5} data-down={view.descending || undefined} />}
    </button>
  );

  const resize = (event: PointerEvent, column: ListColumn) => {
    event.preventDefault();
    event.stopPropagation();
    const grip = event.currentTarget;
    const from = event.clientX;
    const width = (e: { clientX: number }) => {
      const wanted = column.width + (from - e.clientX) / textScale();
      return Math.round(Math.min(MAX, Math.max(MIN, wanted)));
    };
    // 끄는 동안에는 화면만 바꾸고, 놓으면 기억한다.
    const list = grip.closest<HTMLElement>('.list')!;
    const at = columns.indexOf(column) + 1;
    const move = (e: Event) => {
      const parts = columns.map((other, i) => `${(i + 1 === at ? width(e as MouseEvent) : other.width) / 10}rem`);
      list.style.setProperty('--cols', `minmax(0, 1fr) ${parts.join(' ')}`);
    };
    const up = (e: Event) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      onResize!(column.key as SortKey, width(e as MouseEvent));
    };
    grip.setPointerCapture(event.pointerId);
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
  };

  const sorted = (key: string) => (view.sort === key ? (view.descending ? 'descending' : 'ascending') : undefined);
  return (
    <div className="columns" role="row">
      <div className="column" role="columnheader" aria-sort={sorted('name')}>
        {folds && <IconButton icon={folds.any ? ChevronsDownUp : ChevronsUpDown} label={folds.any ? '모두 접기' : '모두 펼치기'} small onClick={folds.toggle} />}
        {title('name', '이름')}
      </div>
      {columns.map((column) => (
        <div key={column.key} className="column" role="columnheader" data-end={column.end || undefined} aria-sort={sorted(column.key)}>
          {title(column.key, column.label)}
          {onResize && column.key !== 'where' && <i className="column-grip" onPointerDown={(event) => resize(event, column)} />}
        </div>
      ))}
    </div>
  );
}
