import { describe, expect, it } from 'vitest';
import { patternOf, pieceAt, searchPage } from './paged';

const page = (...pieces: string[]) => {
  const starts: number[] = [];
  let text = '';
  for (const piece of pieces) {
    starts.push(text.length);
    text += piece;
  }
  return { text, starts, tops: [] };
};

describe('쪽에서 찾기', () => {
  it('낱말 가운데에서 줄이 바뀌어도 찾는다', () => {
    expect(searchPage(page('지난 제주 여\n', '행에서 찍은 사진'), patternOf('여행')!)).toEqual([[6, 9]]);
    expect(searchPage(page('제주\n', '여행'), patternOf('제주 여행')!)).toEqual([[0, 5]]);
  });

  it('대소문자를 가리지 않고, 특별한 글자도 적힌 그대로 찾는다', () => {
    expect(searchPage(page('Total (won): 3.200'), patternOf('total (WON)')!)).toEqual([[0, 11]]);
    expect(searchPage(page('3x200'), patternOf('3.200')!)).toEqual([]);
    expect(patternOf('   ')).toBeNull();
  });

  it('자리가 들어 있는 조각을 찾는다', () => {
    const { starts } = page('하나', '둘', '', '셋넷');
    expect([0, 1, 2, 3, 4].map((at) => pieceAt(starts, at))).toEqual([0, 0, 1, 3, 3]);
  });
});
