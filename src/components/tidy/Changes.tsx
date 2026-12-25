/** 바뀌는 것의 목록. 갈 폴더마다 모으고, 새 이름 아래에 원래 이름과 까닭을 적는다. */

import { ChevronRight, CircleMinus, CirclePlus, Ellipsis, Pencil } from 'lucide-react';
import { memo, useImperativeHandle, useMemo, useRef, type MouseEvent, type PointerEvent, type Ref } from 'react';
import type { Entry } from '../../bindings/core';
import { wasDrag, watchDrag } from '../../drag';
import { count } from '../../lib/format';
import { kindOf } from '../../lib/kinds';
import { clashIn } from '../../lib/tidy/hand';
import type { Place } from '../../lib/tidy/plan';
import type { Row, Section } from '../../lib/tidy/rows';
import { grow, useScale } from '../../state/scale';
import { focusPane, setSelection, useTabs, type Pane } from '../../state/tabs';
import { lookTidy, type Tidying } from '../../state/tidy';
import { closeMenu } from '../../state/ui';
import { clashAt, editRow, isShut, leaveRows, namePlace, nameRow, openPlaceMenu, openRowMenu, type Sheet } from '../../tidy';
import { useDockRoom } from '../Dock';
import { FileIcon, IconButton, Name } from '../parts';
import { scrollToSee, useInView, type Long } from '../useInView';
import { useSize } from '../useSize';
import { NameField } from './NameField';

/** 단축키가 줄을 찾아갈 때 쓴다. */
export interface ChangeList {
  page(): number;
  reveal(index: number): void;
  /** 묶음의 맨 위로 간다. */
  goTo(key: string): void;
  focus(): void;
  pointOf(index: number): { x: number; y: number };
}

interface Props {
  ref: Ref<ChangeList>;
  pane: Pane;
  tidying: Tidying;
  sheet: Sheet;
}

const BOTTOM = 16;

export function Changes({ ref, pane, tidying, sheet }: Props) {
  const { root, open, editing } = tidying;
  const { sections, rows, entries } = sheet;
  const scroller = useRef<HTMLDivElement>(null);
  const { height } = useSize(scroller);
  const scale = useScale((state) => state.value);
  const [title, line, gap] = [grow(16, 20, scale), grow(10, 36, scale), 12];
  const below = Math.max(useDockRoom(), BOTTOM);

  /** 줄마다 시작하는 자리. 묶음 제목도 한 줄이다. */
  const { starts, blocks, lineOf } = useMemo(() => {
    const [starts, blocks, lineOf] = [[0], [] as { section: Section; from: number; to: number; first: number }[], [] as number[]];
    for (const section of sections) {
      const from = starts.length - 1;
      const first = lineOf.length;
      starts.push(starts.at(-1)! + title);
      if (!isShut(section, open, pane.query)) {
        for (let i = 0; i < section.rows.length; i += 1) {
          lineOf.push(starts.length - 1);
          starts.push(starts.at(-1)! + line);
        }
      }
      starts[starts.length - 1]! += gap;
      blocks.push({ section, from, to: starts.length - 1, first });
    }
    return { starts, blocks, lineOf };
  }, [sections, open, pane.query, title, line]);
  const long: Long = { starts, lead: 0, room: height, most: Math.max(starts.at(-1)! + below - height, 0) };
  const [[from, to], look] = useInView(long);

  useImperativeHandle(ref, () => ({
    page: () => Math.max(Math.floor((scroller.current!.clientHeight - title) / line) - 1, 1),
    reveal: (index) => {
      const [view, at] = [scroller.current!, lineOf[index]];
      if (at === undefined) return;
      // 위에 붙어 있는 제목에 가리지 않게 그 아래까지 내린다.
      const block = blocks.find((one) => at < one.to)!;
      const top = at === block.from + 1 ? block.from : at;
      const to = scrollToSee({ ...long, room: view.clientHeight }, at, view.scrollTop, BOTTOM);
      view.scrollTop = starts[top]! - (top === at ? title : 0) < view.scrollTop ? starts[top]! - (top === at ? title : 0) : to;
    },
    goTo: (key) => {
      const block = blocks.find(({ section }) => section.key === key);
      if (block) scroller.current!.scrollTop = starts[block.from]!;
    },
    focus: () => scroller.current?.focus({ preventScroll: true }),
    pointOf: (index) => {
      const [view, box] = [scroller.current!, scroller.current!.getBoundingClientRect()];
      return { x: box.left + 40, y: box.top + (starts[lineOf[index]!] ?? 0) - view.scrollTop + line - 8 };
    },
  }));

  // ── 고르기와 끌기 ────────────────────────────────────────────

  const now = () => useTabs.getState().panes[pane.id]!;
  const again = useRef(false);
  const indexAt = (event: { target: EventTarget }) => Number((event.target as Element).closest('[data-i]')?.getAttribute('data-i') ?? -1);

  const pick = (index: number, { ctrlKey, shiftKey }: { ctrlKey: boolean; shiftKey: boolean }) => {
    const { path } = entries[index]!;
    const { selected, anchor } = now();
    if (shiftKey) {
      const from = Math.max(entries.findIndex((entry) => entry.path === anchor), 0);
      const range = entries.slice(Math.min(from, index), Math.max(from, index) + 1).map((entry) => entry.path);
      setSelection(pane.id, ctrlKey ? [...selected, ...range] : range, path, anchor ?? entries[0]!.path);
    } else if (ctrlKey) {
      const next = new Set(selected);
      if (!next.delete(path)) next.add(path);
      setSelection(pane.id, next, path);
    } else setSelection(pane.id, [path], path);
  };
  const down = (event: PointerEvent) => {
    if ((event.target as Element).closest('button, input')) return;
    closeMenu();
    focusPane(pane.id);
    scroller.current!.focus({ preventScroll: true });
    const index = indexAt(event);
    const entry = entries[index];
    again.current = false;
    if (!entry) return void (event.ctrlKey || event.shiftKey || setSelection(pane.id, []));
    const isSelected = now().selected.has(entry.path);
    if (event.button === 2) return void (isSelected || pick(index, { ctrlKey: false, shiftKey: false }));
    if (event.button !== 0) return;
    if (!isSelected || event.shiftKey || event.ctrlKey) pick(index, event);
    else again.current = true;
    watchDrag(event, () => {
      const paths = rows.flatMap((row, i) => (row.at !== null && now().selected.has(entries[i]!.path) ? [row.path] : []));
      const first = entries.find((item) => !item.isDir && now().selected.has(item.path));
      return first ? { kind: 'tidy', root, paths, name: first.name.normalize('NFC'), icon: kindOf(first).icon } : null;
    });
  };
  /** 골라 둔 것을 누른 것이면 손을 뗄 때 하나만 고른다. 그 사이에 끌 수도 있기 때문이다. */
  const click = (event: MouseEvent) => {
    const index = indexAt(event);
    if (again.current && !wasDrag() && entries[index]) pick(index, event);
  };
  const menu = (event: MouseEvent) => {
    event.preventDefault();
    if (wasDrag()) return;
    const at = { x: event.clientX, y: event.clientY };
    const key = (event.target as Element).closest<HTMLElement>('.tidy-title')?.dataset.key;
    if (key !== undefined) openPlaceMenu(pane, key, at, 'names');
    else if (indexAt(event) >= 0) openRowMenu(pane, at);
  };

  const closeEdit = (index: number, toward: -1 | 0 | 1) => {
    lookTidy(root, { editing: null });
    const next = toward && entries[index + toward];
    if (next) {
      setSelection(pane.id, [next.path], next.path);
      editRow(now(), next.path);
    } else scroller.current?.focus({ preventScroll: true });
  };
  const editingPath = editing && 'path' in editing ? editing.path : null;
  const editingKey = editing && 'key' in editing && editing.at === 'names' ? editing.key : null;
  return (
    <div
      ref={scroller} className="scroller tidy-list" data-scroll tabIndex={0} role="listbox" aria-multiselectable aria-label="바뀌는 이름"
      aria-activedescendant={pane.cursor && entries.some(({ path }) => path === pane.cursor) ? `${pane.id} ${pane.cursor}`.replace(/\s/g, '-') : undefined}
      onScroll={({ currentTarget }) => look(currentTarget.scrollTop)} onPointerDown={down} onClick={click} onContextMenu={menu}
      onDoubleClick={(event) => {
        const entry = entries[indexAt(event)];
        if (entry && !(event.target as Element).closest('button, input')) editRow(now(), entry.path);
      }}
    >
      <div className="tidy-rows" style={{ height: starts.at(-1)! + below - gap }}>
        {blocks.filter((block) => block.from < to && block.to > from).map(({ section, from: start, to: end, first }) => {
          const lines = [];
          for (let i = Math.max(from, start + 1); i < Math.min(to, end); i += 1) {
            const index = first + i - start - 1;
            const [row, entry] = [rows[index]!, entries[index]!];
            lines.push(
              <RowView
                key={row.path} row={row} entry={entry} index={index} top={starts[i]! - starts[start]!} height={line} pane={pane.id} root={root} sheet={sheet}
                selected={pane.selected.has(entry.path)} cursor={pane.cursor === entry.path} editing={editingPath === row.path} onClose={closeEdit}
              />,
            );
          }
          return (
            <section
              key={section.key} style={{ top: starts[start], height: starts[end]! - starts[start]! - gap }} aria-label={section.title}
              {...(section.place && !section.place.kept && { 'data-drop-tidy': section.key, 'data-drop-name': section.place.name })}
            >
              <Title
                pane={pane} section={section} places={sheet.plan.places} height={title} open={open} root={root}
                editing={editingKey !== null && editingKey === section.key}
              />
              {lines}
            </section>
          );
        })}
      </div>
    </div>
  );
}

interface TitleProps {
  pane: Pane;
  section: Section;
  places: readonly Place[];
  height: number;
  open: boolean;
  root: string;
  editing: boolean;
}

function Title({ pane, section, places, height, open, root, editing }: TitleProps) {
  const { key, place, title, note, rows } = section;
  const folds = key === '#left' && !pane.query.trim();
  const more = (event: MouseEvent<HTMLElement>) => {
    const { x, y, width, height: tall } = event.currentTarget.getBoundingClientRect();
    openPlaceMenu(pane, key, { x, y, width, height: tall }, 'names');
  };
  const isPlace = place !== null && place.parent !== null && !place.kept;
  return (
    <header className="tidy-title" style={{ height }} data-key={place ? key : undefined}>
      {editing ? (
        <NameField
          name={place!.name} isDir label="폴더 이름" check={(name) => clashIn(places, key, name)}
          onName={(name) => namePlace(root, key, name)} onClose={() => lookTidy(root, { editing: null })}
        />
      ) : folds ? (
        <button type="button" aria-expanded={open} onClick={() => lookTidy(root, { open: !open })}>
          <ChevronRight size={14} strokeWidth={1.5} /><h4 className="cut">{title}</h4>
        </button>
      ) : <h4 className="cut" data-tip={title}>{title}</h4>}
      {place?.was === null && !editing && <small className="tidy-new">새 폴더</small>}
      <small>{count(rows.length)}</small>
      {note && !editing && <small className="cut tidy-why" data-tip={note}>{note}</small>}
      {isPlace && <IconButton icon={Ellipsis} label="폴더 바꾸기" small aria-haspopup="menu" onClick={more} />}
    </header>
  );
}

interface RowProps {
  row: Row;
  entry: Entry;
  index: number;
  top: number;
  height: number;
  pane: string;
  root: string;
  sheet: Sheet;
  selected: boolean;
  cursor: boolean;
  editing: boolean;
  onClose: (index: number, toward: -1 | 0 | 1) => void;
}

const RowView = memo(function RowView({ row, entry, index, top, height, pane, root, sheet, selected, cursor, editing, onClose }: RowProps) {
  const { name, was, note, isDir, out } = row;
  /** 이 줄의 버튼은 골라 둔 것과 상관없이 이 줄에만 쓴다. */
  const alone = (run: () => void) => () => {
    setSelection(pane, [entry.path], entry.path);
    run();
  };
  const now = () => useTabs.getState().panes[pane]!;
  return (
    <div
      className="tidy-row" role="option" id={`${pane} ${entry.path}`.replace(/\s/g, '-')} aria-selected={selected} data-i={index} data-cursor={cursor || undefined}
      style={{ transform: `translateY(${top}px)`, height }}
    >
      <FileIcon entry={entry} />
      {editing ? (
        <NameField
          name={name} isDir={isDir} label="바뀔 이름" check={(next) => clashAt(sheet, row, next)}
          onName={(next) => nameRow(root, sheet, row, next)} onClose={(toward) => onClose(index, toward)}
        />
      ) : (
        <div className="tidy-names" data-new={was !== null || undefined}>
          <Name text={name.normalize('NFC')} isDir={isDir} />
          <small>{was !== null && <Name text={was.normalize('NFC')} isDir={isDir} />}<span className="cut" data-tip={note}>{note}</span></small>
        </div>
      )}
      {!editing && (
        <div className="tidy-acts">
          <IconButton icon={Pencil} label="이름 고치기" keys="F2" small tabIndex={-1} onClick={alone(() => editRow(now(), entry.path))} />
          <IconButton icon={out ? CirclePlus : CircleMinus} label={out ? '다시 정리에 넣기' : '정리에서 빼기'} keys="Delete" small tabIndex={-1} onClick={alone(() => leaveRows(now()))} />
        </div>
      )}
    </div>
  );
});
