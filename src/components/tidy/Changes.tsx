/** 바뀌는 것의 목록. 한 줄이 파일 하나다. 왼쪽에 지금 이름을, 오른쪽에 정리한 뒤에 들어갈 폴더와 그 안에서의 이름을 놓는다. */

import { ArrowRight, ChevronRight, CircleMinus, CirclePlus, Ellipsis, Pencil, Trash2 } from 'lucide-react';
import { memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, type MouseEvent, type PointerEvent, type Ref } from 'react';
import type { Entry } from '../../bindings/core';
import { wasDrag, watchDrag } from '../../drag';
import { count } from '../../lib/format';
import { FolderIcon } from '../../lib/icons';
import { kindOf } from '../../lib/kinds';
import { PANEL, play } from '../../lib/motion';
import { clashIn } from '../../lib/tidy/hand';
import type { Place } from '../../lib/tidy/plan';
import type { Row, Section } from '../../lib/tidy/rows';
import { grow, useScale } from '../../state/scale';
import { focusPane, setSelection, useTabs, type Pane } from '../../state/tabs';
import { lookTidy, type Tidying } from '../../state/tidy';
import { clashAt, editRow, isShut, leaveRows, namePlace, nameRow, openPlaceMenu, openRowMenu, turnSection, type Sheet } from '../../tidy';
import { useDockRoom } from '../Dock';
import { FileIcon, IconButton, Name } from '../parts';
import { scrollToSee, useInView, type Long } from '../useInView';
import { useSize } from '../useSize';
import { NameField } from './NameField';
import { useFlow } from './useFlow';

/** 단축키가 줄을 찾아갈 때 쓴다. */
export interface ChangeList {
  page(): number;
  reveal(index: number): void;
  focus(): void;
  pointOf(index: number): { x: number; y: number };
}

interface Props {
  ref: Ref<ChangeList>;
  pane: Pane;
  tidying: Tidying;
  sheet: Sheet;
  /** 좁아서 새 이름을 지금 이름의 아랫줄에 적는지 */
  stacked: boolean;
  /** 새 이름의 옆에 까닭도 적는지 */
  noted: boolean;
}

interface Block {
  section: Section;
  /** 제목과 마지막 다음 줄의 번호 */
  from: number;
  to: number;
  /** 첫 줄이 몇 번째 파일인지 */
  first: number;
  shut: boolean;
}

const BOTTOM = 16;
/** 상자의 아래쪽 여백과, 상자 사이 */
const [FOOT, GAP] = [6, 12];

export function Changes({ ref, pane, tidying, sheet, stacked, noted }: Props) {
  const { root, turned, editing } = tidying;
  const { sections, rows, entries } = sheet;
  const { query } = pane;
  const [scroller, list] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const { height } = useSize(scroller);
  const scale = useScale((state) => state.value);
  const [title, line] = [grow(16, 20, scale), stacked ? grow(12, 36, scale) : grow(10, 20, scale)];
  const below = Math.max(useDockRoom(), BOTTOM);

  /** 줄마다 시작하는 자리. 상자의 제목도 한 줄이다. */
  const { starts, blocks, lineOf, flow } = useMemo(() => {
    const [starts, blocks, lineOf, spots] = [[0], [] as Block[], [] as number[], new Map<string, { top: number; height: number }>()];
    for (const section of sections) {
      const [from, first, top] = [starts.length - 1, lineOf.length, starts.at(-1)!];
      const shut = isShut(section, turned, query);
      spots.set(`=${section.key}`, { top, height: title });
      let at = top + title;
      starts.push(at);
      if (!shut) {
        for (const { path } of section.rows) {
          spots.set(path, { top: at, height: line });
          lineOf.push(starts.length - 1);
          starts.push((at += line));
        }
        at += FOOT;
      }
      spots.set(`#${section.key}`, { top, height: at - top });
      starts[starts.length - 1] = at + GAP;
      blocks.push({ section, from, to: starts.length - 1, first, shut });
    }
    return { starts, blocks, lineOf, flow: { spots, shape: `${query}|${title}|${line}` } };
  }, [sections, turned, query, title, line]);
  const long: Long = { starts, lead: 0, room: height, most: Math.max(starts.at(-1)! + below - height, 0) };
  const [[from, to], look] = useInView(long);
  useFlow(list, scroller, flow);
  // 처음 나올 때는 정리한 뒤의 모습이 지금 이름 쪽에서 미끄러져 나온다.
  const came = useRef(false);
  useLayoutEffect(() => {
    if (came.current || !height) return;
    came.current = true;
    for (const element of list.current!.querySelectorAll(stacked ? '.tidy-to' : '.tidy-card, .tidy-cap, .tidy-place, .tidy-to')) {
      play(element, [{ translate: '-32px 0', opacity: 0 }, { translate: '0 0', opacity: 1 }], PANEL);
    }
  }, [height]);

  /** 위에 붙어 있는 제목에 가리지 않게 보여 준다. */
  const reveal = (at: number) => {
    const view = scroller.current!;
    const block = blocks.find((one) => at < one.to);
    if (!block) return;
    const top = at <= block.from + 1 ? starts[block.from]! : starts[at]! - title;
    view.scrollTop = top < view.scrollTop ? top : scrollToSee({ ...long, room: view.clientHeight }, at, view.scrollTop, BOTTOM);
  };
  useImperativeHandle(ref, () => ({
    page: () => Math.max(Math.floor((scroller.current!.clientHeight - title) / line) - 1, 1),
    reveal: (index) => lineOf[index] !== undefined && reveal(lineOf[index]),
    focus: () => scroller.current?.focus({ preventScroll: true }),
    pointOf: (index) => {
      const [view, box] = [scroller.current!, scroller.current!.getBoundingClientRect()];
      return { x: box.left + 40, y: box.top + (starts[lineOf[index]!] ?? 0) - view.scrollTop + line - 8 };
    },
  }));

  const editingPath = editing && 'path' in editing ? editing.path : null;
  const editingKey = editing && 'key' in editing ? editing.key : null;
  // 파일을 새 폴더로 보내면 그 폴더가 화면 밖에 생길 수도 있다. 이름을 짓는 칸이 보이는 데로 간다.
  useLayoutEffect(() => {
    const block = editingKey !== null && blocks.find(({ section }) => section.key === editingKey);
    if (block) reveal(block.from);
  }, [editingKey]);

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
    if (key !== undefined) openPlaceMenu(pane, key, at);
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
  return (
    <div
      ref={scroller} className="scroller tidy-list" data-scroll data-stacked={stacked || undefined} data-noted={noted || undefined} tabIndex={0} role="listbox" aria-multiselectable aria-label="바뀌는 이름"
      aria-activedescendant={pane.cursor && entries.some(({ path }) => path === pane.cursor) ? `${pane.id} ${pane.cursor}`.replace(/\s/g, '-') : undefined}
      onScroll={({ currentTarget }) => look(currentTarget.scrollTop)} onPointerDown={down} onClick={click} onContextMenu={menu}
      onDoubleClick={(event) => {
        const entry = entries[indexAt(event)];
        if (entry && !(event.target as Element).closest('button, input')) editRow(now(), entry.path);
      }}
    >
      <div ref={list} className="tidy-rows" style={{ height: starts.at(-1)! + below - GAP }}>
        {blocks.filter((block) => block.from < to && block.to > from).map(({ section, from: start, to: end, first, shut }) => {
          const lines = [];
          for (let i = Math.max(from, start + 1); i < Math.min(to, end); i += 1) {
            const index = first + i - start - 1;
            const [row, entry] = [rows[index]!, entries[index]!];
            lines.push(
              <RowView
                key={row.path} row={row} entry={entry} index={index} top={starts[i]! - starts[start]!} height={line} pane={pane.id} root={root} sheet={sheet}
                stays={section.key === '#left'} selected={pane.selected.has(entry.path)} cursor={pane.cursor === entry.path} editing={editingPath === row.path} onClose={closeEdit}
              />,
            );
          }
          return (
            <section
              key={section.key} role="group" style={{ top: starts[start], height: starts[end]! - starts[start]! - GAP }} aria-label={section.title}
              {...(section.place && !section.place.kept && { 'data-drop-tidy': section.key, 'data-drop-name': section.place.name })}
            >
              <div className="tidy-card" data-flow={`#${section.key}`} />
              <Title
                pane={pane} section={section} places={sheet.plan.places} height={title} root={root} shut={shut}
                onTurn={query.trim() ? null : () => turnSection(root, turned, section.key)} editing={editingKey !== null && editingKey === section.key}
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
  root: string;
  shut: boolean;
  /** 접거나 편다. 찾는 동안에는 접을 수 없다. */
  onTurn: (() => void) | null;
  editing: boolean;
}

/** 상자의 제목. 왼쪽에는 왜 모았는지나 폴더의 지금 이름이, 오른쪽에는 정리한 뒤의 폴더가 놓인다. */
function Title({ pane, section, places, height, root, shut, onTurn, editing }: TitleProps) {
  const { key, place, title, was, note, rows } = section;
  const Icon = key === '#bin' ? Trash2 : key === '#left' ? null : FolderIcon;
  const more = (event: MouseEvent<HTMLElement>) => {
    const { x, y, width, height: tall } = event.currentTarget.getBoundingClientRect();
    openPlaceMenu(pane, key, { x, y, width, height: tall });
  };
  const name = <>{Icon && <Icon size={16} strokeWidth={1.5} />}<h4 className="cut" data-tip={title}>{title}</h4></>;
  return (
    <header
      className="tidy-title" style={{ height }} data-key={place ? key : undefined} data-flow={`=${key}`} data-shut={shut || undefined} data-was={was !== null || undefined}
    >
      <div className="tidy-cap" />
      <div className="tidy-from">
        {was !== null ? <><FolderIcon size={16} /><span className="cut" data-tip={was}>{was}</span></> : <small className="cut" data-tip={note || undefined}>{note}</small>}
      </div>
      {(was !== null || note) && <ArrowRight className="tidy-arrow" size={14} strokeWidth={1.5} />}
      <div className="tidy-place">
        {editing ? (
          <NameField
            name={place!.name} isDir label="폴더 이름" check={(next) => clashIn(places, key, next)}
            onName={(next) => namePlace(root, key, next)} onClose={() => lookTidy(root, { editing: null })}
          />
        ) : onTurn ? (
          <button type="button" aria-expanded={!shut} onClick={onTurn}><ChevronRight size={14} strokeWidth={1.5} />{name}</button>
        ) : name}
        {place?.was === null && !editing && <small className="tidy-new">새 폴더</small>}
        <small>{count(rows.length)}개</small>
        {place !== null && place.parent !== null && !place.kept && <IconButton icon={Ellipsis} label="폴더 바꾸기" small aria-haspopup="menu" onClick={more} />}
      </div>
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
  /** 바뀌지 않는 것인지 */
  stays: boolean;
  selected: boolean;
  cursor: boolean;
  editing: boolean;
  onClose: (index: number, toward: -1 | 0 | 1) => void;
}

const RowView = memo(function RowView({ row, entry, index, top, height, pane, root, sheet, stays, selected, cursor, editing, onClose }: RowProps) {
  const { name, was, from, note, isDir, out } = row;
  /** 이 줄의 버튼은 골라 둔 것과 상관없이 이 줄에만 쓴다. */
  const alone = (run: () => void) => () => {
    setSelection(pane, [entry.path], entry.path);
    run();
  };
  const now = () => useTabs.getState().panes[pane]!;
  return (
    <div
      className="tidy-row" role="option" id={`${pane} ${entry.path}`.replace(/\s/g, '-')} aria-selected={selected} data-i={index} data-cursor={cursor || undefined}
      data-flow={row.path} style={{ transform: `translateY(${top}px)`, height }}
    >
      <div className="tidy-from">
        <FileIcon entry={entry} />
        {from && <small className="cut" data-tip={from}>{from} ›</small>}
        <Name text={was.normalize('NFC')} isDir={isDir} />
      </div>
      {!stays && <ArrowRight className="tidy-arrow" size={14} strokeWidth={1.5} />}
      <div className="tidy-to" data-same={name === was || undefined}>
        {editing ? (
          <NameField
            name={name ?? was} isDir={isDir} label="바뀔 이름" check={(next) => clashAt(sheet, row, next)}
            onName={(next) => nameRow(root, sheet, row, next)} onClose={(toward) => onClose(index, toward)}
          />
        ) : name === null ? <span className="cut" data-tip={note}>{note}</span> : <><FileIcon entry={entry} /><Name text={name.normalize('NFC')} isDir={isDir} /></>}
        {!editing && name !== null && note && <small className="cut tidy-note" data-tip={note}>{note}</small>}
      </div>
      {!editing && (
        <div className="tidy-acts">
          <IconButton icon={Pencil} label="이름 고치기" keys="F2" small tabIndex={-1} onClick={alone(() => editRow(now(), entry.path))} />
          <IconButton icon={out ? CirclePlus : CircleMinus} label={out ? '다시 정리에 넣기' : '정리에서 빼기'} keys="Delete" small tabIndex={-1} onClick={alone(() => leaveRows(now()))} />
        </div>
      )}
    </div>
  );
});
