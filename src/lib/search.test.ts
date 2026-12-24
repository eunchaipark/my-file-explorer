import { describe, expect, it } from 'vitest';
import { firstFrom, fold, forms, occurrences } from './search';

describe('글에서 찾기', () => {
  it('대소문자를 가리지 않고 글자 수를 그대로 둔다', () => {
    expect(fold('Width WIDTH 너비')).toBe('width width 너비');
    expect(fold('İstanbul').length).toBe('İstanbul'.length);
  });

  it('맥에서 풀어 적은 한글도 찾는다', () => {
    const text = fold('오늘 제주'.normalize('NFD'));
    expect(forms('제주').some((word) => occurrences(text, word).length === 1)).toBe(true);
    expect(forms('abc')).toEqual(['abc']);
  });

  it('겹치지 않게 앞에서부터 찾는다', () => {
    expect(occurrences('aaaa b aa', 'aa')).toEqual([0, 2, 7]);
    expect(occurrences('abc', 'x')).toEqual([]);
  });

  it('차례대로 놓인 것에서 자리를 찾는다', () => {
    const at = [2, 5, 5, 9];
    expect([0, 2, 5, 6, 10].map((value) => firstFrom(at.length, value, (i) => at[i]!))).toEqual([0, 0, 1, 3, 4]);
  });
});
