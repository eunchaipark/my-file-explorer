/** 엑셀 시트에서 고른 칸으로 하는 일. 줄과 열은 엑셀처럼 1부터 센다. */

import type { Worksheet, XlsxSelectionState } from '@silurus/ooxml/xlsx';
import { fold } from './search';
import { grouped } from './table';

export type Sheet = Pick<Worksheet, 'rows' | 'mergeCells' | 'colHidden'>;
type Row = Worksheet['rows'][number];
type Cell = Row['cells'][number];
type Chosen = Pick<XlsxSelectionState, 'areas'>;

/** 칸에 보이는 글. 날짜와 금액은 서식이 붙은 모습이다. */
export type TextOf = (cell: Cell) => string;

export interface Spot {
  row: number;
  col: number;
}

/** 시트를 여러 번 훑지 않게 적어 두는 것 */
interface Outline {
  /** 위에서부터 늘어세운 줄 */
  rows: Row[];
  /** 글이 있는 마지막 줄과 열 */
  end: Spot;
  hiddenRows: number[];
  hiddenColumns: number[];
}

const outlines = new WeakMap<Row[], Outline>();

function outlineOf({ rows, colHidden = {} }: Sheet): Outline {
  let outline = outlines.get(rows);
  if (!outline) {
    const sorted = rows.every((row, i) => !i || rows[i - 1]!.index < row.index) ? rows : rows.toSorted((a, b) => a.index - b.index);
    const end = { row: 1, col: 1 };
    for (const { index, cells } of sorted) {
      for (const { col, value } of cells) {
        if (value.type === 'empty') continue;
        end.row = index;
        end.col = Math.max(end.col, col);
      }
    }
    const hiddenColumns = Object.keys(colHidden).map(Number).filter((col) => colHidden[col]).sort((a, b) => a - b);
    outline = { rows: sorted, end, hiddenRows: sorted.filter((row) => row.hidden).map((row) => row.index), hiddenColumns };
    outlines.set(rows, outline);
  }
  return outline;
}

export const endOf = (sheet: Sheet): Spot => outlineOf(sheet).end;

/** 고른 곳에 들어 있는 칸인지 */
export const holds = ({ areas }: Chosen, { row, col }: Spot) => areas.some((area) => {
  if (area.kind === 'cells') return row >= area.top && row <= area.bottom && col >= area.left && col <= area.right;
  if (area.kind === 'rows') return row >= area.firstRow && row <= area.lastRow;
  return area.kind === 'sheet' || (col >= area.firstColumn && col <= area.lastColumn);
});

const within = (list: number[], from: number, to: number) => list.reduce((count, one) => count + Number(one >= from && one <= to), 0);

/** 고른 곳을 겹치지 않게 나눈 가로띠. 여러 곳을 겹치게 골라도 한 칸은 한 번만 나온다. */
interface Band {
  top: number;
  bottom: number;
  /** 이어진 열의 처음과 끝 */
  spans: [number, number][];
}

/** 줄이나 열을 통째로 골랐으면 글이 있는 데까지만 본다. */
function bandsOf({ areas }: Chosen, { end }: Outline): Band[] {
  const blocks = areas.map((area) => ({
    top: 1, left: 1, bottom: end.row, right: end.col,
    ...(area.kind === 'cells' ? area : area.kind === 'rows' ? { top: area.firstRow, bottom: area.lastRow } : area.kind === 'columns' ? { left: area.firstColumn, right: area.lastColumn } : {}),
  }));
  const edges = [...new Set(blocks.flatMap(({ top, bottom }) => [top, bottom + 1]))].sort((a, b) => a - b);
  return edges.slice(0, -1).flatMap((top, i) => {
    const bottom = edges[i + 1]! - 1;
    const spans: [number, number][] = [];
    for (const { left, right } of blocks.filter((block) => block.top <= top && block.bottom >= bottom).sort((a, b) => a.left - b.left)) {
      const last = spans.at(-1);
      if (last && left <= last[1] + 1) last[1] = Math.max(last[1], right);
      else spans.push([left, right]);
    }
    return spans.length ? [{ top, bottom, spans }] : [];
  });
}

/** 고른 곳에서 보이는 칸의 수. 숨긴 줄과 열은 세지 않는다. */
export function countOf(chosen: Chosen, sheet: Sheet): number {
  const outline = outlineOf(sheet);
  return bandsOf(chosen, outline).reduce((sum, { top, bottom, spans }) => {
    const rows = bottom - top + 1 - within(outline.hiddenRows, top, bottom);
    return sum + rows * spans.reduce((wide, [from, to]) => wide + to - from + 1 - within(outline.hiddenColumns, from, to), 0);
  }, 0);
}

/** 고른 곳에 든 보이는 칸 */
function* cellsOf(chosen: Chosen, sheet: Sheet): Generator<Cell> {
  const outline = outlineOf(sheet);
  const bands = bandsOf(chosen, outline);
  let at = 0;
  for (const { index, hidden, cells } of outline.rows) {
    while (at < bands.length && bands[at]!.bottom < index) at++;
    const band = bands[at];
    if (!band) return;
    if (hidden || index < band.top) continue;
    for (const cell of cells) {
      if (!sheet.colHidden?.[cell.col] && band.spans.some(([from, to]) => cell.col >= from && cell.col <= to)) yield cell;
    }
  }
}

// ── 더하기 ────────────────────────────────────────────────────

/** 엑셀에서는 날짜도 숫자다. 날짜, 시각, 전화번호처럼 보이는 것은 더해도 뜻이 없다. */
const NOT_AMOUNT = /[\d\p{L}][-/:]\s?\d|\d[-/]\p{L}|\d\.\s\d|\d\.\d+\.\d|[년월일시분초]|오[전후]|\d\s?[AP]M/iu;

function decimalsOf(number: number): number {
  const text = String(number);
  if (text.includes('e-')) return 10;
  const point = text.indexOf('.');
  return point < 0 ? 0 : Math.min(10, text.length - point - 1);
}

export interface Total {
  /** 숫자가 든 칸의 수 */
  count: number;
  sum: string;
  average: string;
}

export function totalOf(chosen: Chosen, sheet: Sheet, textOf: TextOf): Total {
  /** 서식이 같으면 날짜인지도 같다. */
  const amounts = new Map<number | undefined, boolean>();
  let [count, sum, decimals] = [0, 0, 0];
  for (const cell of cellsOf(chosen, sheet)) {
    if (cell.value.type !== 'number') continue;
    if (!amounts.has(cell.styleIndex)) amounts.set(cell.styleIndex, !NOT_AMOUNT.test(textOf(cell)));
    if (!amounts.get(cell.styleIndex)) continue;
    count++;
    sum += cell.value.number;
    decimals = Math.max(decimals, decimalsOf(cell.value.number));
  }
  // 소수를 이진수로 더하면서 생긴 0.30000000000000004 같은 꼬리를 떼고, 엑셀처럼 열 자리까지만 적는다.
  const neat = (number: number, digits: number) => {
    const whole = String(Math.trunc(Math.abs(number))).length;
    return grouped(String(Number(number.toFixed(Math.min(digits, Math.max(0, 10 - whole))))));
  };
  return { count, sum: neat(sum, decimals), average: count ? neat(sum / count, decimals + 2) : '' };
}

// ── 오래 걸릴 수 있는 일 ──────────────────────────────────────

/** 칸이 많아도 화면이 멈추지 않게, 조금 할 때마다 쉰다. */
function breather() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < 8) return;
    await new Promise((resolve) => setTimeout(resolve));
    since = performance.now();
  };
}

const quote = (text: string) => (/["\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** 엑셀에 붙여넣으면 칸이 그대로 나뉘는 글. 고른 줄과 열만 남기고, 줄 끝의 빈칸은 적지 않는다. */
export async function copyOf(chosen: Chosen, sheet: Sheet, textOf: TextOf): Promise<string> {
  const outline = outlineOf(sheet);
  const bands = bandsOf(chosen, outline);
  const rest = breather();
  // 어느 줄에서든 고른 열에는 자리를 준다. 떨어진 열을 골랐으면 붙어서 나온다.
  const places = new Map<number, number>();
  for (const [from, to] of bands.flatMap(({ spans }) => spans).sort((a, b) => a[0] - b[0])) {
    for (let col = from; col <= to; col++) if (!places.has(col) && !sheet.colHidden?.[col]) places.set(col, places.size);
  }
  const rows = new Map(outline.rows.map((row) => [row.index, row]));
  const lines: string[] = [];
  for (const { top, bottom, spans } of bands) {
    for (let index = top; index <= bottom; index++) {
      const row = rows.get(index);
      if (row?.hidden) continue;
      let [line, at] = ['', 0];
      for (const cell of row?.cells ?? []) {
        const place = places.get(cell.col);
        if (place === undefined || !spans.some(([from, to]) => cell.col >= from && cell.col <= to)) continue;
        // 돈의 서식은 줄을 맞추려고 앞뒤와 빼기표 뒤를 띄운다. 숫자는 그 빈칸을 빼야 엑셀이 숫자로 받는다.
        const text = quote(cell.value.type === 'number' ? textOf(cell).trim().replace(/^-\s+/, '-') : textOf(cell));
        if (!text) continue;
        line += '\t'.repeat(place - at) + text;
        at = place;
      }
      lines.push(line);
      await rest();
    }
  }
  return lines.join('\r\n');
}

/** 시트에서 글이 있는 칸. 한 번 만들어 두면 글자를 칠 때마다 바로 찾는다. */
export interface Written {
  spots: Spot[];
  texts: string[];
}

export async function writtenIn(sheet: Sheet, textOf: TextOf): Promise<Written> {
  const written: Written = { spots: [], texts: [] };
  const rest = breather();
  for (const { index, hidden, cells } of outlineOf(sheet).rows) {
    if (hidden) continue;
    for (const cell of cells) {
      const text = cell.value.type === 'empty' || sheet.colHidden?.[cell.col] ? '' : textOf(cell);
      if (!text) continue;
      written.spots.push({ row: index, col: cell.col });
      written.texts.push(fold(text));
    }
    await rest();
  }
  return written;
}

export const spotsOf = ({ spots, texts }: Written, words: string[]): Spot[] =>
  spots.filter((_, i) => words.some((word) => texts[i]!.includes(word)));

// ── 옮겨 다니기 ───────────────────────────────────────────────

/** 이 칸이 들어 있는 병합한 칸. 병합하지 않았으면 그 칸 하나다. */
export const blockAt = ({ mergeCells }: Sheet, { row, col }: Spot) =>
  mergeCells.find(({ top, left, bottom, right }) => row >= top && row <= bottom && col >= left && col <= right)
  ?? { top: row, left: col, bottom: row, right: col };

/** 아래와 오른쪽으로 몇 칸 옮긴 자리. 숨긴 줄과 열은 건너뛰고, 병합한 칸은 한 칸으로 센다. 끝없이 옮기면 글이 있는 데까지 간다. */
export function moved(sheet: Sheet, from: Spot, down: number, right: number): Spot {
  const { end, hiddenRows, hiddenColumns } = outlineOf(sheet);
  const block = blockAt(sheet, from);
  const along = (now: number, edge: number, by: number, last: number, hidden: number[]) => {
    if (!by) return now;
    const way = Math.sign(by);
    let at = edge;
    for (let next = at + way, left = Math.abs(by); left > 0 && next >= 1 && next <= Math.max(last, now); next += way) {
      if (hidden.includes(next)) continue;
      at = next;
      left--;
    }
    return at === edge ? now : at;
  };
  return {
    row: along(from.row, down > 0 ? block.bottom : block.top, down, end.row, hiddenRows),
    col: along(from.col, right > 0 ? block.right : block.left, right, end.col, hiddenColumns),
  };
}
