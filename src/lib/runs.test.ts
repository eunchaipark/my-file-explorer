import { describe, expect, it } from 'vitest';
import { Line } from './line';
import { Growing, reaching, type Paged } from './paged';
import { between, isBeside, lettersOf, type Run } from './runs';
import { runsOf as slideRuns } from './slides.runs';
import { runsOf as wordRuns } from './word.runs';

const box = (x: number, y: number, width: number, height = 20) => ({ x, y, width, height });

describe('글 조각', () => {
  it('나란하면 같은 줄이고, 옆 칸은 탭으로, 아래 칸은 줄바꿈으로 나눈다', () => {
    expect([isBeside(box(0, 0, 50), box(60, 4, 50)), isBeside(box(0, 0, 50), box(0, 22, 50))]).toEqual([true, false]);
    // 크기가 다른 글자는 위쪽이 어긋나도 같은 줄이다.
    expect(isBeside(box(0, 0, 50, 40), box(60, 14, 50, 16))).toBe(true);
    expect([between(box(0, 0, 50), box(60, 0, 50)), between(box(60, 0, 50), box(0, 0, 50)), between(box(0, 0, 50), box(0, 30, 50))]).toEqual(['\t', '\n', '\n']);
  });

  it('이어서 읽을 글과, 조각마다 시작하는 자리를 만든다', () => {
    const run = (text: string, y: number, end: Run['end']): Run => ({ text, ...box(0, y, 10), size: 16, end });
    expect(lettersOf([run('가나', 0, ''), run('다', 25, '\n'), run('라', 50, '\t'), run('마', 50, '\n')], { width: 100, height: 100 }))
      .toEqual({ text: '가나다\n라\t마\n', starts: [0, 2, 4, 6], tops: [0, 0.25, 0.5, 0.5] });
  });
});

describe('워드의 글', () => {
  type Info = Parameters<typeof wordRuns>[0][number];
  const word = (text: string, x: number, y: number, about: Partial<Info> = {}): Info => ({
    text, x, y, w: text.length * 10, h: 20, fontSize: 16, sourceRunIndex: 0, source: { story: 'body', storyInstance: 'body', path: [0] } as unknown as Info['source'], ...about,
  });
  const other = (at: number) => ({ source: { story: 'body', storyInstance: 'body', path: [at] } as unknown as Info['source'] });
  const text = (infos: Info[]) => lettersOf(wordRuns(infos), { width: 100, height: 100 }).text;

  it('자리가 모자라 바뀐 줄은 잇고, 일부러 바꾼 줄과 문단은 나눈다', () => {
    expect(text([word('제주의 ', 0, 0), word('바람', 40, 0), word('은 분다.', 0, 24), word('끝', 0, 48, other(1))])).toBe('제주의 바람은 분다.\n끝\n');
    // 일부러 줄을 바꾼 것도 한 조각이라 번호가 하나 건너뛴다.
    expect(text([word('제주시', 0, 0), word('첫째 길', 0, 24, { sourceRunIndex: 2 })])).toBe('제주시\n첫째 길\n');
  });

  it('표의 옆 칸과, 글 사이의 탭은 탭이 된다', () => {
    expect(text([word('날짜', 0, 0), word('장소', 100, 0, other(1)), word('성산', 0, 30, other(2))])).toBe('날짜\t장소\n성산\n');
    expect(text([word('이름', 0, 0), word('', 20, 0, { inlineContent: 'tab' }), word('민지', 60, 0, { sourceRunIndex: 2 })])).toBe('이름\t민지\n');
  });
});

describe('슬라이드의 글', () => {
  type Info = Parameters<typeof slideRuns>[0][number];
  const piece = (text: string, x: number, y: number, w: number, about: Partial<Info> = {}): Info => ({
    text, inShapeX: x, inShapeY: y, w, h: 24, fontSize: 20, shapeId: '1', shapeX: 100, shapeY: 100, shapeW: 400, shapeH: 200, rotation: 0, shapeFlipH: false, shapeFlipV: false, ...about,
  } as Info);
  const text = (infos: Info[]) => lettersOf(slideRuns(infos), { width: 100, height: 100 }).text;

  it('다음 낱말이 들어갈 자리가 없던 줄은 한 문단으로 잇는다', () => {
    expect(text([piece('차가운 음료를, 겨울에', 10, 10, 372), piece('는 따뜻한 음료를', 10, 40, 200)])).toBe('차가운 음료를, 겨울에는 따뜻한 음료를\n');
    expect(text([piece('cold in summer ', 10, 10, 340), piece('comfortable', 10, 40, 110)])).toBe('cold in summer comfortable\n');
    // 자리가 남았는데 줄이 바뀌었으면 다른 문단이다.
    expect(text([piece('재료는 세 가지', 10, 10, 120), piece('값은 그대로', 10, 40, 100)])).toBe('재료는 세 가지\n값은 그대로\n');
  });

  it('같은 줄에서 모양만 바뀐 글은 붙이고, 표의 칸은 탭으로 나눈다', () => {
    expect(text([piece('값은 ', 10, 10, 50), piece('5,500원', 60, 10, 80)])).toBe('값은 5,500원\n');
    const cell = (value: string, row: number, column: number) => piece(value, 5, 5, 40, { shapeX: column * 100, shapeY: row * 30, shapeW: 100, shapeH: 30, tableCell: { row, column } as unknown as Info['tableCell'] });
    expect(text([cell('재료', 0, 0), cell('양', 0, 1), cell('자몽청', 1, 0)])).toBe('재료\t양\n자몽청\n');
  });
});

describe('뒤에서 마저 놓는 문서', () => {
  class Some extends Growing {
    rested = 0;
    rest = () => void this.rested++;
    override grow(next: Parameters<Growing['grow']>[0]) {
      super.grow(next);
    }
  }

  it('보려는 쪽이 놓이거나 문서가 끝날 때까지 기다린다', async () => {
    const doc = new Some();
    const log: string[] = [];
    void reaching(doc as unknown as Paged, 3).then(() => log.push('넷째 쪽'));
    void reaching(doc as unknown as Paged, 99).then(() => log.push('끝'));
    doc.grow({ count: 3 });
    await Promise.resolve();
    expect([log, doc.rested]).toEqual([[], 2]);
    doc.grow({ count: 4 });
    await Promise.resolve();
    expect(log).toEqual(['넷째 쪽']);
    doc.grow({ count: 5, done: true });
    await Promise.resolve();
    expect(log).toEqual(['넷째 쪽', '끝']);
    await reaching(doc as unknown as Paged, 500);
  });

  it('차례를 기다리다 그만둔 일은 시작하지 않고, 하나가 실패해도 다음 것을 한다', async () => {
    const line = new Line();
    const log: string[] = [];
    const stop = new AbortController();
    const first = line.run(async () => {
      await new Promise((done) => setTimeout(done, 5));
      throw new Error('못 그림');
    });
    const second = line.run(async () => void log.push('그만둔 것'), stop.signal);
    const third = line.run(async () => void log.push('다음 것'));
    stop.abort();
    await expect(first).rejects.toThrow('못 그림');
    await expect(second).rejects.toThrow();
    await third;
    expect(log).toEqual(['다음 것']);
  });
});
