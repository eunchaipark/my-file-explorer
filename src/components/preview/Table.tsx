import { ArrowDown, ArrowDownUp, ArrowUp, Copy, MoveHorizontal, TableColumnsSplit } from 'lucide-react';
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import type { Delimiter, Encoding, TableBlock, TableCell, TableInfo, TableOptions, TableRow, TableSum } from '../../bindings/core';
import { copyText } from '../../actions';
import { count } from '../../lib/format';
import { host, nextId, toAppError } from '../../lib/host';
import { menu } from '../../lib/menu';
import { MOVE, play } from '../../lib/motion';
import { firstFrom, fold, forms } from '../../lib/search';
import { columnName, grouped, track } from '../../lib/table';
import { placeIn, useAsViewer, type Hits } from '../../state/preview';
import { grow, useScale } from '../../state/scale';
import { IconButton } from '../parts';
import { useSize } from '../useSize';
import { EncodingFact, Fact, Facts, TwoViews } from './Facts';
import { Pill } from './Pill';
import { Source } from './Source';
import type { ViewerProps } from './viewer';

interface Sort {
  column: number;
  descending: boolean;
}

/** 다시 돌아왔을 때 그대로여야 하는 것 */
interface Place {
  raw: boolean;
  encoding: Encoding;
  delimiter: Delimiter;
  header: boolean;
  sort: Sort | null;
  /** 직접 바꾼 열 너비. 글자 크기 100%일 때의 값이다. */
  widths: number[] | null;
  row: number;
  left: number;
}

/** CSV와 TSV. 적힌 값을 바꾸지 않고 표로 보여 준다. */
export default function Table({ entry, ...rest }: ViewerProps) {
  const [place] = useState(() => placeIn<Place>(entry.path));
  const [view, setView] = useState(place.raw ? 'raw' : 'table');
  return (
    <TwoViews
      {...rest} value={view}
      onChange={(next) => {
        place.raw = next === 'raw';
        setView(next);
      }}
      views={[
        { value: 'table', label: '표', show: (props) => <Grid entry={entry} {...props} /> },
        { value: 'raw', label: '원문', show: (props) => <Source entry={entry} {...props} /> },
      ]}
    />
  );
}

const DELIMITERS: Record<Delimiter, string> = { comma: '쉼표로 구분', tab: '탭으로 구분', semicolon: '세미콜론으로 구분' };

/** 펼친 표. 읽는 방법을 바꾸면 새로 펼친다. */
interface Opened {
  id: number;
  info: TableInfo;
  /** 처음 보일 줄들. 빈 표가 먼저 보이지 않게 미리 읽어 둔다. */
  rows: Map<number, TableRow[]>;
}

/** 한 번에 읽는 줄 수. 열이 많으면 줄인다. */
const blockSize = (info: TableInfo) => Math.min(Math.max(Math.floor(20_000 / Math.max(info.columns.length, 1)), 20), 200);

interface GridProps extends ViewerProps {
  /** 엑셀 파일에서 값만 보여 줄 때, 몇 번째 시트인지와 왜 값만 보이는지 */
  sheet?: { index: number; note: string; turn: (key: string) => boolean };
}

export function Grid({ entry, sheet, on, onReady, onTrouble }: GridProps) {
  const { path } = entry;
  const [place] = useState(() => placeIn<Place>(sheet ? `${path}|${sheet.index}` : path));
  const [options, setOptions] = useState<Omit<TableOptions, 'sheet'>>({ encoding: place.encoding ?? null, delimiter: place.delimiter ?? null, header: place.header ?? null });
  const [opened, setOpened] = useState<Opened | null>(null);

  useEffect(() => {
    const id = nextId();
    let live = true;
    const open = async (): Promise<Opened> => {
      const info = await host.openTable(id, path, { ...options, sheet: sheet?.index ?? null });
      if (place.sort && place.sort.column < info.columns.length) await host.sortTable(id, nextId(), place.sort.column, place.sort.descending);
      const size = blockSize(info);
      const first = Math.floor(Math.min(place.row ?? 0, Math.max(0, info.rows - 1)) / size);
      const rows = new Map<number, TableRow[]>();
      for (const block of [first, first + 1]) if (block * size < info.rows) rows.set(block, await host.tableRows(id, block * size, size));
      return { id, info, rows };
    };
    open().then(
      (table) => (live ? setOpened(table) : void host.closeTable(id)),
      (error) => live && onTrouble(error),
    );
    return () => {
      live = false;
      host.cancel(id);
    };
  }, [options]);
  useEffect(() => (opened ? () => void host.closeTable(opened.id) : undefined), [opened]);
  useLayoutEffect(() => {
    if (opened) onReady();
  }, [opened !== null]);

  /** 읽는 방법을 바꾼다. 한 번 정한 것은 스스로 알아낸 것으로 돌아가지 않는다. */
  const change = (next: Partial<typeof options>) => {
    const { encoding, delimiter, header } = opened!.info;
    const wanted = { encoding, delimiter, header, ...next };
    Object.assign(place, wanted, { sort: null, widths: null });
    setOptions(wanted);
  };
  if (!opened) return null;
  const { encoding, delimiter, header, rows, columns } = opened.info;
  return (
    <>
      <Facts>
        {sheet ? <span className="cut">{sheet.note}</span> : (
          <>
            <Fact
              label={DELIMITERS[delimiter]} tip="칸을 나누는 글자"
              items={(Object.keys(DELIMITERS) as Delimiter[]).map((one) => ({ label: DELIMITERS[one], checked: one === delimiter, run: () => change({ delimiter: one }) }))}
            />
            <EncodingFact value={encoding} onChange={(one) => change({ encoding: one })} />
          </>
        )}
        <Fact label={header ? '첫 줄을 제목으로' : '제목 줄 없음'} tip="첫 줄이 제목인지" run={() => change({ header: !header })} />
        <span className="facts-end">{`${count(rows)}행 × ${count(columns.length)}열`}</span>
      </Facts>
      {columns.length ? <Sheet key={opened.id} {...opened} name={entry.name} place={place} on={on} turn={sheet?.turn} onTrouble={onTrouble} />
        : <div className="empty"><p>{sheet ? '빈 시트입니다' : '빈 파일입니다'}</p></div>}
    </>
  );
}

// ── 고른 칸 ───────────────────────────────────────────────────

/** 누른 칸에서 끈 칸까지. 줄 번호나 제목으로 고르면 줄이나 열이 통째로 들어간다. */
interface Chosen {
  whole: 'rows' | 'columns' | 'all' | null;
  from: TableCell;
  to: TableCell;
}

function blockOf({ whole, from, to }: Chosen, rows: number, columns: number): TableBlock {
  const [allRows, allColumns] = [whole === 'columns' || whole === 'all', whole === 'rows' || whole === 'all'];
  return {
    top: allRows ? 0 : Math.min(from.row, to.row), bottom: allRows ? rows - 1 : Math.max(from.row, to.row),
    left: allColumns ? 0 : Math.min(from.column, to.column), right: allColumns ? columns - 1 : Math.max(from.column, to.column),
  };
}

// ── 크기 ──────────────────────────────────────────────────────

const NARROWEST = 40;
const WIDEST = 320;
/** 화면 밖으로 이만큼 더 그려 두어, 스크롤해도 빈 줄이 보이지 않는다. */
const SPARE = 8;
/** 아래에 뜬 도구막대에 마지막 줄이 가리지 않게 두는 자리 */
const UNDER = 72;

/** 글꼴마다, 글을 재는 붓과 숫자 하나의 너비 */
const pens = new Map<string, { pen: CanvasRenderingContext2D; digit: number }>();
/** 글자가 차지하는 너비. 화면의 숫자는 모두 같은 너비인데 캔버스는 그렇게 잴 수 없어서, 숫자의 너비는 화면에서 재어 둔다. */
function widthOf(text: string, weight = 400): number {
  const { fontSize, fontFamily } = getComputedStyle(document.body);
  const font = `${weight} ${fontSize} ${fontFamily}`;
  if (!pens.has(font)) {
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = font;
    const probe = document.body.appendChild(document.createElement('span'));
    probe.textContent = '0'.repeat(100);
    Object.assign(probe.style, { position: 'fixed', visibility: 'hidden', fontWeight: weight });
    pens.set(font, { pen, digit: probe.getBoundingClientRect().width / 100 });
    probe.remove();
  }
  const { pen, digit } = pens.get(font)!;
  const letters = text.slice(0, 80);
  const rest = letters.replace(/\d+/g, '');
  return pen.measureText(rest).width + (letters.length - rest.length) * digit;
}

const inside = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

interface SheetProps extends Opened {
  name: string;
  place: Partial<Place>;
  on: boolean;
  /** 엑셀 파일이면, 시트를 넘기는 단축키일 때 넘기고 참을 돌려준다. */
  turn?: (key: string) => boolean;
  onTrouble: (error: unknown) => void;
}

/** 줄과 열을 보이는 만큼만 그리는 표 */
function Sheet({ id, info, rows: ready, name, place, on, turn, onTrouble }: SheetProps) {
  const scale = useScale((state) => state.value);
  const { rows, columns } = info;
  const size = blockSize(info);
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const room = useSize(box);
  const height = grow(12, 20, scale);
  const numbers = Math.ceil(widthOf('0'.repeat(String(rows + 1).length)) * 0.9) + 32;

  // ── 줄 읽기
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const blocks = useRef(ready as Map<number, TableRow[] | null>);
  const failed = useRef(onTrouble);
  failed.current = onTrouble;
  const trouble = (error: unknown) => toAppError(error).code !== 'cancelled' && failed.current(error);
  const load = useCallback((first: number, last: number) => {
    const kept = blocks.current;
    for (let block = Math.floor(Math.max(0, first) / size); block * size <= Math.min(last, rows - 1); block++) {
      if (kept.has(block)) continue;
      kept.set(block, null);
      host.tableRows(id, block * size, size).then((got) => {
        if (blocks.current !== kept) return;
        kept.set(block, got);
        redraw();
      }, trouble);
    }
    // 멀리 지나온 것은 놓아 준다.
    if (kept.size > 80) {
      const middle = (first + last) / 2 / size;
      const far = [...kept.keys()].sort((a, b) => Math.abs(b - middle) - Math.abs(a - middle));
      for (const block of far.slice(0, 40)) kept.delete(block);
    }
  }, [id, size, rows]);
  const rowAt = (row: number) => blocks.current.get(Math.floor(row / size))?.[row % size];

  // ── 열 너비
  const titles = useMemo(() => columns.map(({ title }, i) => (info.header ? title : columnName(i))), [columns]);
  const natural = useMemo(() => {
    const sample = [...ready.values()].flat().slice(0, 100);
    return columns.map((_, i) => {
      const widest = sample.reduce((most, { cells }) => Math.max(most, widthOf(cells[i] ?? '')), widthOf(titles[i]!, 600) + 20);
      return inside(Math.ceil(widest) + 25, 64 * scale, WIDEST * scale);
    });
  }, [columns, scale]);
  const [own, setOwn] = useState(place.widths ?? null);
  const widths = useMemo(() => {
    if (own) return own.map((width) => Math.round(width * scale));
    // 자리가 남으면 고르게 늘려 채운다.
    const total = natural.reduce((sum, width) => sum + width, 0);
    const space = room.width - numbers;
    if (total >= space) return natural;
    const wider = natural.map((width) => Math.floor((width * space) / total));
    return wider.with(-1, wider.at(-1)! + space - wider.reduce((sum, width) => sum + width, 0));
  }, [own, natural, room.width, numbers, scale]);
  const lefts = useMemo(() => {
    const at = [0];
    for (const width of widths) at.push(at.at(-1)! + width);
    return at;
  }, [widths]);
  const wide = lefts.at(-1)!;
  const resize = (next: number[]) => setOwn((place.widths = next.map((width) => width / scale)));
  const fit = (column: number) => {
    const seenRows = Array.from({ length: seen.last - seen.first + 1 }, (_, i) => rowAt(seen.first + i)?.cells[column] ?? '');
    const widest = seenRows.reduce((most, text) => Math.max(most, widthOf(text)), widthOf(titles[column]!, 600) + 20);
    resize(widths.with(column, Math.max(Math.ceil(widest) + 25, NARROWEST)));
  };

  // ── 스크롤
  const high = Math.max(0, room.height - height);
  const { tall, topOf, scrollOf } = useMemo(() => track(rows * height + UNDER, high), [rows, height, high]);
  /** 실제 자리에서 스크롤한 자리를 뺀 것. 아주 긴 표가 아니면 늘 0이다. */
  const shift = useRef(0);
  const passed = useRef(0);
  const resting = useRef(0);
  const look = () => {
    const { scrollTop, scrollLeft } = box.current!;
    const top = scrollTop + shift.current;
    return {
      first: inside(Math.floor(top / height) - SPARE, 0, rows - 1), last: inside(Math.ceil((top + high) / height) + SPARE, 0, rows - 1),
      from: inside(firstFrom(lefts.length, scrollLeft - 200, (i) => lefts[i]!) - 1, 0, columns.length - 1),
      to: inside(firstFrom(lefts.length, scrollLeft + room.width + 200, (i) => lefts[i]!), 0, columns.length - 1),
      shift: shift.current,
    };
  };
  const [seen, setSeen] = useState({ first: 0, last: 0, from: 0, to: 0, shift: 0 });
  const refresh = () => {
    const next = look();
    setSeen((old) => (Object.entries(next).every(([key, value]) => old[key as keyof typeof old] === value) ? old : next));
  };
  /** 스크롤 막대를 실제 자리에 맞추어 놓는다. 보이는 것은 그대로다. */
  const settle = (top: number) => {
    const scroller = box.current!;
    scroller.scrollTop = scrollOf(top);
    passed.current = scroller.scrollTop;
    shift.current = tall < rows * height + UNDER ? top - scroller.scrollTop : 0;
  };

  useLayoutEffect(() => {
    if (!high) return;
    settle(inside(place.row ?? 0, 0, rows) * height);
    box.current!.scrollLeft = place.left ?? 0;
    refresh();
  }, [high > 0, height]);
  useLayoutEffect(() => {
    if (high) refresh();
  }, [high, room.width, lefts]);

  useEffect(() => {
    const scroller = box.current!;
    const scrolled = () => {
      const { scrollTop, scrollLeft } = scroller;
      if (tall < rows * height + UNDER) {
        const end = scrollTop <= 0 || scrollTop >= tall - high - 1;
        if (end || Math.abs(scrollTop - passed.current) > high) shift.current = topOf(scrollTop) - scrollTop;
        clearTimeout(resting.current);
        resting.current = window.setTimeout(() => flushSync(() => {
          settle(scroller.scrollTop + shift.current);
          refresh();
        }), 200);
      }
      passed.current = scrollTop;
      place.row = (scrollTop + shift.current) / height;
      place.left = scrollLeft;
      flushSync(refresh);
    };
    scroller.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      clearTimeout(resting.current);
      scroller.removeEventListener('scroll', scrolled);
    };
  });
  useEffect(() => load(seen.first - 40, seen.last + 40), [seen.first, seen.last]);

  /** 칸이 보이게 스크롤한다. 이미 보이면 그대로 둔다. */
  const reveal = ({ row, column }: TableCell, middle = false) => {
    const scroller = box.current!;
    const top = scroller.scrollTop + shift.current;
    const at = row * height;
    const hidden = at < top || at + height > top + high - (middle ? UNDER : 0);
    if (hidden) settle(inside(middle ? at - (high - height) / 2 : at < top ? at : at + height - high, 0, rows * height + UNDER - high));
    const [left, right] = [lefts[column]!, lefts[column + 1]!];
    if (left < scroller.scrollLeft) scroller.scrollLeft = left;
    else if (right > scroller.scrollLeft + room.width - numbers) scroller.scrollLeft = Math.min(left, right - room.width + numbers);
    refresh();
  };

  // ── 고르기
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const block = useMemo(() => chosen && blockOf(chosen, rows, columns.length), [chosen]);
  const cells = block ? (block.bottom - block.top + 1) * (block.right - block.left + 1) : 0;

  const cellAt = (x: number, y: number): TableCell => {
    const scroller = box.current!;
    const at = scroller.getBoundingClientRect();
    return {
      row: inside(Math.floor((y - at.top - height + scroller.scrollTop + shift.current) / height), 0, rows - 1),
      column: inside(firstFrom(lefts.length, x - at.left - numbers + scroller.scrollLeft + 1, (i) => lefts[i]!) - 1, 0, columns.length - 1),
    };
  };
  const press = (event: PointerEvent) => {
    const target = event.target as Element;
    const cell = target.closest('.sheet-cell, .sheet-number');
    if (!cell || !rows || event.button > 2 || event.button === 1) return;
    const at = cellAt(event.clientX, event.clientY);
    const whole = cell.matches('.sheet-number') ? 'rows' : null;
    if (event.button === 2) {
      // 고른 것 위에서 누른 오른쪽 버튼은 고른 것을 그대로 두고 메뉴만 연다.
      const within = block && at.row >= block.top && at.row <= block.bottom && (whole || (at.column >= block.left && at.column <= block.right));
      if (!within) setChosen({ whole, from: at, to: at });
      return;
    }
    const from = event.shiftKey && chosen ? chosen.from : at;
    setChosen({ whole, from, to: at });
    const scroller = box.current!;
    scroller.setPointerCapture(event.pointerId);
    const now = { x: event.clientX, y: event.clientY };
    let frame = 0;
    // 끝을 넘어 끌면 그쪽으로 스크롤하며 이어서 고른다.
    const follow = () => {
      const { left, right, top, bottom } = scroller.getBoundingClientRect();
      const over = (value: number, low: number, end: number) => (value < low ? value - low : value > end ? value - end : 0);
      const [dx, dy] = [over(now.x, left + numbers, right), over(now.y, top + height, bottom)];
      if (dx || dy) scroller.scrollBy(dx / 4, dy / 4);
      const to = cellAt(now.x, now.y);
      setChosen((old) => (old && old.to.row === to.row && old.to.column === to.column ? old : { whole, from, to }));
      frame = dx || dy ? requestAnimationFrame(follow) : 0;
    };
    const move = (e: globalThis.PointerEvent) => {
      [now.x, now.y] = [e.clientX, e.clientY];
      if (!frame) follow();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('pointermove', move);
      scroller.removeEventListener('lostpointercapture', stop);
    };
    scroller.addEventListener('pointermove', move);
    scroller.addEventListener('lostpointercapture', stop);
  };

  /** 칸을 고른 다음에는 화살표로 칸을 옮긴다. Shift를 누르면 이어서 고른다. */
  const key = (pressed: string, event: KeyboardEvent): boolean => {
    if (turn?.(pressed)) return true;
    if (!chosen) return false;
    if (pressed === 'Escape') {
      setChosen(null);
      return true;
    }
    const [, ctrl, shifted, code] = /^(Ctrl\+)?(Shift\+)?(Arrow\w+|PageUp|PageDown|Home|End)$/.exec(pressed) ?? [];
    if (!code) return false;
    event.preventDefault();
    const { row, column } = chosen.to;
    const page = Math.max(1, Math.floor(high / height) - 2);
    const far = ctrl ? Infinity : 1;
    const moved = {
      ArrowUp: [-far, 0], ArrowDown: [far, 0], ArrowLeft: [0, -far], ArrowRight: [0, far], PageUp: [-page, 0], PageDown: [page, 0],
      Home: [ctrl ? -Infinity : 0, -Infinity], End: [ctrl ? Infinity : 0, Infinity],
    }[code]!;
    const to = { row: inside(row + moved[0]!, 0, rows - 1), column: inside(column + moved[1]!, 0, columns.length - 1) };
    setChosen({ whole: shifted ? chosen.whole : null, from: shifted ? chosen.from : to, to });
    reveal(to);
    return true;
  };

  // ── 더하기
  const [sum, setSum] = useState<TableSum | null>(null);
  useEffect(() => {
    if (!block || cells < 2) return setSum(null);
    const task = nextId();
    let live = true;
    // 끌어서 고르는 동안 줄마다 새로 세지 않는다.
    const timer = setTimeout(() => void host.sumTable(id, task, block).then((found) => live && setSum(found), trouble), 60);
    return () => {
      live = false;
      clearTimeout(timer);
      host.cancel(task);
    };
  }, [block]);

  const copy = async (titled: boolean, what = block, said = `${count(cells)}칸을 복사했습니다`) => {
    if (!what) return;
    try {
      await copyText(await host.copyTable(id, what, titled && info.header), said);
    } catch (error) {
      trouble(error);
    }
  };
  const copyColumn = (column: number) =>
    copy(true, { top: 0, bottom: rows - 1, left: column, right: column }, `‘${titles[column] || columnName(column)}’ 열을 복사했습니다`);

  // ── 정렬
  const [sort, setSort] = useState(place.sort ?? null);
  const [sorting, setSorting] = useState(false);
  const ordering = useRef(0);
  const sortBy = async (next: Sort | null) => {
    host.cancel(ordering.current);
    const task = (ordering.current = nextId());
    const late = setTimeout(() => ordering.current === task && setSorting(true), 300);
    setSort(next);
    try {
      await host.sortTable(id, task, next?.column ?? null, next?.descending ?? false);
      // 보이는 줄을 먼저 읽고 한 번에 바꾸어, 빈 표가 스치지 않는다.
      const fresh = new Map<number, TableRow[] | null>();
      for (let at = Math.floor(seen.first / size); at * size <= seen.last; at++) fresh.set(at, await host.tableRows(id, at * size, size));
      if (ordering.current !== task) return;
      place.sort = next;
      blocks.current = fresh;
      setChosen(null);
      redraw();
      play(body.current!, [{ opacity: 0 }, { opacity: 1 }], MOVE);
      if (query.current) find(query.current.text, query.current.found);
    } catch (error) {
      if (ordering.current === task) trouble(error);
    } finally {
      clearTimeout(late);
      if (ordering.current === task) setSorting(false);
    }
  };

  // ── 찾기
  const query = useRef<{ text: string; found: (hits: Hits) => void } | null>(null);
  const [words, setWords] = useState<string[] | null>(null);
  const [hit, setHit] = useState<TableCell | null>(null);
  const finding = useRef(0);
  const show = async (at: number, task = finding.current) => {
    const cell = await host.tableHit(id, at).catch(trouble);
    if (!cell || finding.current !== task) return;
    setHit(cell);
    reveal(cell, true);
  };
  const find = (text: string, found: (hits: Hits) => void) => {
    host.cancel(finding.current);
    const task = (finding.current = nextId());
    query.current = { text, found };
    host.findInTable(id, task, text, hit?.row ?? Math.floor(place.row ?? 0)).then(({ count: many, nearest }) => {
      if (finding.current !== task) return;
      setWords(forms(text));
      setHit(null);
      found({ count: many, at: nearest });
      if (many) void show(nearest, task);
    }, trouble);
  };

  useAsViewer(on, {
    key,
    scroller: () => box.current,
    finder: {
      find, show: (at) => void show(at),
      clear: () => {
        host.cancel(finding.current);
        finding.current = 0;
        query.current = null;
        setWords(null);
        setHit(null);
      },
    },
    copy: () => (block ? () => void copy(chosen!.whole === 'columns') : null),
    selectAll: () => rows > 0 && setChosen({ whole: 'all', from: { row: 0, column: 0 }, to: { row: rows - 1, column: columns.length - 1 } }),
    menu: (target) => {
      const title = target.closest<HTMLElement>('.sheet-title');
      if (!title) return [block !== null && info.header && { label: '제목과 함께 복사', icon: Copy, run: () => void copy(true) }];
      const column = Number(title.dataset.column);
      return menu(
        { label: '오름차순 정렬', icon: ArrowUp, run: () => void sortBy({ column, descending: false }) },
        { label: '내림차순 정렬', icon: ArrowDown, run: () => void sortBy({ column, descending: true }) },
        sort && { label: '파일에 적힌 순서로', icon: ArrowDownUp, run: () => void sortBy(null) },
        '-',
        { label: '열 고르기', icon: TableColumnsSplit, run: () => setChosen({ whole: 'columns', from: { row: 0, column }, to: { row: 0, column } }) },
        { label: '열 복사', icon: Copy, run: () => void copyColumn(column) },
        { label: '내용에 너비 맞추기', icon: MoveHorizontal, run: () => fit(column) },
      );
    },
  });
  useEffect(() => () => {
    host.cancel(finding.current);
    host.cancel(ordering.current);
  }, []);

  const shownColumns = Array.from({ length: seen.to - seen.from + 1 }, (_, i) => seen.from + i);
  return (
    <>
      <div
        ref={box} className="sheet" role="grid" aria-label={name} aria-rowcount={rows + 1} aria-colcount={columns.length} aria-busy={sorting || undefined}
        style={{ '--numbers': `${numbers}px` } as CSSProperties} onPointerDown={press}
      >
        <div className="sheet-head" role="row" style={{ width: wide + numbers }}>
          <button type="button" className="sheet-corner" aria-label="모두 고르기" tabIndex={-1} onClick={() => setChosen({ whole: 'all', from: { row: 0, column: 0 }, to: { row: rows - 1, column: 0 } })} />
          {shownColumns.map((column) => (
            <Title
              key={column} column={column} text={titles[column]!} left={lefts[column]!} width={widths[column]!} numeric={columns[column]!.numeric}
              sort={sort?.column === column ? (sort.descending ? 'descending' : 'ascending') : undefined}
              onSort={() => void sortBy(sort?.column !== column ? { column, descending: false } : sort.descending ? null : { column, descending: true })}
              onResize={(width) => resize(widths.with(column, Math.max(Math.round(width), NARROWEST)))}
              onFit={() => fit(column)}
            />
          ))}
        </div>
        <div ref={body} className="sheet-body" style={{ width: wide + numbers, height: tall }}>
          {rows > 0 && Array.from({ length: seen.last - seen.first + 1 }, (_, i) => {
            const row = seen.first + i;
            const within = block !== null && row >= block.top && row <= block.bottom;
            return (
              <Row
                key={row} index={row} data={rowAt(row)} y={row * height - seen.shift} from={seen.from} to={seen.to} lefts={lefts} widths={widths} columns={columns}
                left={within ? block.left : -1} right={within ? block.right : -1} words={words} hit={hit?.row === row ? hit.column : -1}
              />
            );
          })}
        </div>
      </div>
      {rows === 0 && <div className="empty"><p>제목만 있고 내용이 없습니다</p></div>}
      {on && sorting && <Pill label="정렬"><span className="pill-text">정렬하는 중</span></Pill>}
      {on && !sorting && cells > 1 && (
        <Pill label="고른 칸">
          {sum && sum.count > 0 ? (
            <>
              <span className="pill-fact">개수 {count(sum.count)}</span>
              <span className="pill-fact">합계 {grouped(sum.sum)}</span>
              <span className="pill-fact">평균 {grouped(sum.average)}</span>
            </>
          ) : <span className="pill-fact">{`${count(cells)}칸 선택`}</span>}
          <IconButton icon={Copy} label="복사" keys="Ctrl+C" onClick={() => void copy(chosen!.whole === 'columns')} />
        </Pill>
      )}
    </>
  );
}

interface TitleProps {
  column: number;
  text: string;
  left: number;
  width: number;
  numeric: boolean;
  sort: 'ascending' | 'descending' | undefined;
  onSort: () => void;
  onResize: (width: number) => void;
  onFit: () => void;
}

/** 열의 제목. 누르면 정렬하고, 오른쪽 끝을 끌면 너비를 바꾼다. */
function Title({ column, text, left, width, numeric, sort, onSort, onResize, onFit }: TitleProps) {
  const Arrow = sort === 'descending' ? ArrowDown : ArrowUp;
  const drag = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const start = event.clientX;
    handle.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => onResize(width + (e.clientX - start));
    const stop = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('lostpointercapture', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', stop);
  };
  return (
    <div
      className="sheet-title" role="columnheader" aria-colindex={column + 1} aria-sort={sort} data-column={column} data-numeric={numeric || undefined}
      style={{ left: `calc(var(--numbers) + ${left}px)`, width }}
    >
      <button type="button" tabIndex={-1} onClick={onSort}>
        <span className="cut" data-tip={text}>{text}</span>
        {sort && <Arrow size={14} strokeWidth={1.5} />}
      </button>
      <i className="sheet-size" onPointerDown={drag} onDoubleClick={onFit} />
    </div>
  );
}

interface RowProps {
  index: number;
  data: TableRow | undefined;
  y: number;
  from: number;
  to: number;
  lefts: number[];
  widths: number[];
  columns: TableInfo['columns'];
  /** 고른 칸의 왼쪽과 오른쪽 끝. 이 줄에 고른 것이 없으면 -1 */
  left: number;
  right: number;
  words: string[] | null;
  /** 지금 보고 있는 찾은 칸 */
  hit: number;
}

const Row = memo(function Row({ index, data, y, from, to, lefts, widths, columns, left, right, words, hit }: RowProps) {
  const cells = [];
  for (let column = from; column <= to; column++) {
    const text = (data?.cells[column] ?? '').replace(/\s*\r?\n\s*/g, ' ');
    const chosen = column >= left && column <= right;
    cells.push(
      <div
        key={column} className="sheet-cell" role="gridcell" aria-colindex={column + 1} aria-selected={chosen}
        data-numeric={columns[column]!.numeric || undefined} data-hit={column === hit || undefined}
        style={{ left: `calc(var(--numbers) + ${lefts[column]!}px)`, width: widths[column]! }}
      >
        <span className="cut" data-tip={text.slice(0, 500)}>{words ? <Marked text={text} words={words} /> : text}</span>
      </div>,
    );
  }
  return (
    <div className="sheet-row" role="row" aria-rowindex={index + 2} style={{ transform: `translateY(${y}px)` }}>
      <div className="sheet-number" role="rowheader">{data?.number.toLocaleString('ko')}</div>
      {cells}
    </div>
  );
});

/** 찾은 글자에 칠을 한다. */
function Marked({ text, words }: { text: string; words: string[] }): ReactNode {
  const folded = fold(text);
  const [word, at] = words.map((one) => [one, folded.indexOf(one)] as const).find(([, found]) => found >= 0) ?? ['', -1];
  if (at < 0) return text;
  return <>{text.slice(0, at)}<mark className="hit">{text.slice(at, at + word.length)}</mark>{text.slice(at + word.length)}</>;
}
