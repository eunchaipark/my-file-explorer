import { describe, expect, it } from 'vitest';
import { blockAt, copyOf, countOf, endOf, moved, spotsOf, totalOf, writtenIn, type Sheet, type TextOf } from './cells';
import { forms } from './search';

type Value = string | number | null;
/** 줄마다 칸의 값을 적어 시트를 만든다. `null`은 서식만 있는 빈칸이다. */
function sheet(values: Value[][], more: Partial<Sheet> = {}, hidden: number[] = []): Sheet {
  return {
    mergeCells: [], ...more,
    rows: values.map((cells, r) => ({
      index: r + 1, height: null, hidden: hidden.includes(r + 1),
      cells: cells.map((value, c) => ({
        row: r + 1, col: c + 1, styleIndex: c,
        value: value === null ? { type: 'empty' } : typeof value === 'number' ? { type: 'number', number: value } : { type: 'text', text: value },
      })),
    })),
  };
}
const textOf: TextOf = ({ value }) => (value.type === 'number' ? value.number.toLocaleString('en-US') : value.type === 'text' ? value.text : '');
const cells = (top: number, left: number, bottom: number, right: number) => ({ kind: 'cells', top, left, bottom, right }) as const;

const sales = sheet([
  ['지점', '1월', '2월', '메모'],
  ['서울', 1200, 0.1, null],
  ['부산', 800, 0.2, '이월\n포함'],
  ['제주', 'x', 0.3, null],
]);

describe('고른 칸', () => {
  it('글이 있는 마지막 칸까지만 시트로 본다', () => {
    expect(endOf(sales)).toEqual({ row: 4, col: 4 });
    expect(endOf(sheet([[null, null]]))).toEqual({ row: 1, col: 1 });
  });
  it('겹치게 골라도 한 번만 세고, 숨긴 줄과 열은 세지 않는다', () => {
    expect(countOf({ areas: [cells(1, 1, 3, 2), cells(2, 2, 4, 3)] }, sales)).toBe(10);
    expect(countOf({ areas: [{ kind: 'columns', firstColumn: 2, lastColumn: 2 }] }, sales)).toBe(4);
    expect(countOf({ areas: [{ kind: 'rows', firstRow: 2, lastRow: 3 }] }, sales)).toBe(8);
    const folded = sheet([['가', 1], ['나', 2], ['다', 4]], { colHidden: { 1: true } }, [2]);
    expect(countOf({ areas: [{ kind: 'sheet' }] }, folded)).toBe(2);
    expect(totalOf({ areas: [{ kind: 'sheet' }] }, folded, textOf)).toEqual({ count: 2, sum: '5', average: '2.5' });
  });
  it('숫자만 더하고, 소수를 더해도 꼬리가 남지 않는다', () => {
    expect(totalOf({ areas: [cells(1, 2, 4, 2)] }, sales, textOf)).toEqual({ count: 2, sum: '2,000', average: '1,000' });
    expect(totalOf({ areas: [cells(2, 3, 4, 3)] }, sales, textOf)).toEqual({ count: 3, sum: '0.6', average: '0.2' });
    expect(totalOf({ areas: [cells(1, 1, 1, 4)] }, sales, textOf)).toEqual({ count: 0, sum: '0', average: '' });
  });
  it.each(['2026-03-01', '2026. 3. 1.', '3월 1일', '14:05', '오후 2:05', '010-1234-5678', '1-Mar-26', 'Mar-26', '2026/3/1'])('‘%s’처럼 보이는 숫자는 더하지 않는다', (text) => {
    expect(totalOf({ areas: [{ kind: 'sheet' }] }, sheet([[46082]]), () => text).count).toBe(0);
  });
  it.each(['-1,234', '₩1,234', '12.5%', '(1,234)', '1,234원', '3.14', '$ 5', '-₩3'])('‘%s’처럼 보이는 숫자는 더한다', (text) => {
    expect(totalOf({ areas: [{ kind: 'sheet' }] }, sheet([[1234]]), () => text).count).toBe(1);
  });
});

describe('복사', () => {
  const copy = (...areas: Parameters<typeof copyOf>[0]['areas'][number][]) => copyOf({ areas }, sales, textOf);
  it('칸을 탭으로 나누고, 줄이 바뀌는 칸은 따옴표로 묶는다', async () => {
    expect(await copy(cells(1, 1, 3, 4))).toBe('지점\t1월\t2월\t메모\r\n서울\t1,200\t0.1\r\n부산\t800\t0.2\t"이월\n포함"');
  });
  it('떨어진 열을 골랐으면 붙여서, 떨어진 줄을 골랐으면 이어서 적는다', async () => {
    expect(await copy(cells(1, 1, 2, 1), cells(1, 3, 2, 3))).toBe('지점\t2월\r\n서울\t0.1');
    expect(await copy(cells(4, 1, 4, 2), cells(1, 1, 1, 2))).toBe('지점\t1월\r\n제주\tx');
  });
  it('숨긴 줄은 빼고, 가운데의 빈 줄은 남긴다', async () => {
    const folded = sheet([['가', 1], ['나', 2], [null, null], ['라', 4]], {}, [2]);
    expect(await copyOf({ areas: [{ kind: 'sheet' }] }, folded, textOf)).toBe('가\t1\r\n\r\n라\t4');
  });
});

describe('찾기', () => {
  it('대소문자를 가리지 않고 보이는 글에서 찾는다', async () => {
    const written = await writtenIn(sales, textOf);
    expect(spotsOf(written, forms('X'))).toEqual([{ row: 4, col: 2 }]);
    expect(spotsOf(written, forms('1,2'))).toEqual([{ row: 2, col: 2 }]);
    expect(spotsOf(written, forms('월'))).toHaveLength(3);
  });
});

describe('옮겨 다니기', () => {
  const merged = sheet([['제목', null, null], ['가', '나', '다'], ['라', '마', '바']], { mergeCells: [{ top: 1, left: 1, bottom: 1, right: 2 }] });
  it('병합한 칸은 한 칸으로 센다', () => {
    expect(moved(merged, { row: 1, col: 1 }, 0, 1)).toEqual({ row: 1, col: 3 });
    expect(moved(merged, { row: 1, col: 1 }, 1, 0)).toEqual({ row: 2, col: 1 });
    expect(blockAt(merged, { row: 1, col: 2 })).toEqual({ top: 1, left: 1, bottom: 1, right: 2 });
  });
  it('끝에서는 멈추고, 끝까지 가라면 글이 있는 데까지 간다', () => {
    expect(moved(merged, { row: 3, col: 3 }, 1, 0)).toEqual({ row: 3, col: 3 });
    expect(moved(merged, { row: 1, col: 1 }, -1, 0)).toEqual({ row: 1, col: 1 });
    expect(moved(merged, { row: 1, col: 1 }, Infinity, Infinity)).toEqual({ row: 3, col: 3 });
    expect(moved(merged, { row: 3, col: 3 }, -Infinity, -Infinity)).toEqual({ row: 1, col: 1 });
    expect(moved(merged, { row: 9, col: 9 }, -1, 0)).toEqual({ row: 8, col: 9 });
  });
  it('숨긴 줄과 열은 건너뛴다', () => {
    const folded = sheet([['가', '나', '다'], ['라', '마', '바'], ['사', '아', '자']], { colHidden: { 2: true } }, [2]);
    expect(moved(folded, { row: 1, col: 1 }, 1, 1)).toEqual({ row: 3, col: 3 });
  });
});
