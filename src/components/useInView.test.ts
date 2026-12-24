import { describe, expect, it } from 'vitest';
import { evenly, lineAt, scrollToSee, spanOf } from './useInView';

/** 높이 10짜리 줄 100개를, 위에서 20만큼 내려온 데부터 100만큼 보이는 칸에 놓는다. */
const long = { starts: evenly(100, 10), lead: 20, room: 100, most: 920 };

describe('긴 목록에서 보이는 줄', () => {
  it('자리에 걸친 줄을 찾는다', () => {
    expect(lineAt([0, 10, 30, 35], 0)).toBe(0);
    expect(lineAt([0, 10, 30, 35], 9.5)).toBe(0);
    expect(lineAt([0, 10, 30, 35], 10)).toBe(1);
    expect(lineAt([0, 10, 30, 35], 500)).toBe(2);
    expect(lineAt([0, 10, 30, 35], -5)).toBe(0);
    expect(lineAt([0], 5)).toBe(0);
  });

  it('보이는 줄과 그 앞뒤를 고른다', () => {
    expect(spanOf(long, 0)).toEqual([0, 9]);
    expect(spanOf(long, 120)).toEqual([10, 21]);
    expect(spanOf(long, 120, 0.5)).toEqual([5, 26]);
    expect(spanOf(long, 120, 0.5, 1)).toEqual([5, 31]);
    expect(spanOf(long, 920, 1)).toEqual([80, 100]);
  });

  it('아직 크기를 모르거나 든 것이 없으면 그리지 않는다', () => {
    expect(spanOf({ ...long, room: 0 }, 0)).toEqual([0, 0]);
    expect(spanOf({ ...long, starts: [0] }, 0)).toEqual([0, 0]);
  });

  it('가려진 줄만 보이는 데까지 스크롤한다', () => {
    expect(scrollToSee(long, 5, 0)).toBe(0);
    expect(scrollToSee(long, 20, 0)).toBe(130);
    expect(scrollToSee(long, 20, 0, 30)).toBe(160);
    expect(scrollToSee(long, 5, 300)).toBe(50);
    expect(scrollToSee(long, 0, 300)).toBe(0);
    expect(scrollToSee(long, 99, 0, 30)).toBe(920);
  });
});
