import { describe, expect, it } from 'vitest';
import { columnName, grouped, track } from './table';

describe('표', () => {
  it('제목이 없는 열을 엑셀처럼 부른다', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('세 자리마다 쉼표를 넣고 소수는 그대로 둔다', () => {
    expect(['5', '1234', '-1234567.12345', '12345678901234567890'].map(grouped))
      .toEqual(['5', '1,234', '-1,234,567.12345', '12,345,678,901,234,567,890']);
  });

  it('짧은 표는 스크롤한 만큼 그대로 움직인다', () => {
    const { tall, topOf, scrollOf } = track(32_000, 600);
    expect([tall, topOf(1234), scrollOf(1234)]).toEqual([32_000, 1234, 1234]);
  });

  it('긴 표는 높이를 줄이고도 처음과 끝에 정확히 닿는다', () => {
    const [full, room] = [96_000_000, 600];
    const { tall, topOf, scrollOf } = track(full, room);
    expect(tall).toBe(8_000_000);
    expect([topOf(0), topOf(100), topOf(tall - room), topOf(tall - room - 100)]).toEqual([0, 100, full - room, full - room - 100]);
    for (const top of [0, 50, 4800, 1_000_000, 48_000_000, full - room - 5000, full - room]) {
      expect(topOf(scrollOf(top))).toBeCloseTo(top, 3);
    }
  });
});
