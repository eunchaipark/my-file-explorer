import { describe, expect, it } from 'vitest';
import { decodeStart, firstRows } from './start';

const bytes = (...list: number[]) => new Uint8Array(list);

describe('파일의 앞부분', () => {
  it('UTF-8, CP949, UTF-16을 알아본다', () => {
    expect(decodeStart(new TextEncoder().encode('제주 여행'))).toBe('제주 여행');
    expect(decodeStart(bytes(0xc1, 0xa6, 0xc1, 0xd6))).toBe('제주');
    expect(decodeStart(bytes(0xff, 0xfe, 0x1c, 0xc8, 0xfc, 0xc8))).toBe('제주');
  });

  it('글자 가운데에서 잘려도 앞은 읽고, 글자가 아니면 읽지 않는다', () => {
    expect(decodeStart(new TextEncoder().encode('제주').slice(0, 5))).toBe('제');
    expect(decodeStart(bytes(0x4d, 0x5a, 0, 0, 1))).toBeNull();
  });

  it('표의 처음 몇 줄을 나눈다', () => {
    expect(firstRows('이름,메모\r\n협재,"바다, ""정말"" 좋음"\r\n\r\n', 'a.csv')).toEqual([['이름', '메모'], ['협재', '바다, "정말" 좋음']]);
    expect(firstRows('이름;값\n가;1', 'a.csv')).toEqual([['이름', '값'], ['가', '1']]);
    expect(firstRows('이름,뜻\t값\n가\t1', 'a.tsv')).toEqual([['이름,뜻', '값'], ['가', '1']]);
    expect(firstRows('가,나\n'.repeat(100), 'a.csv', 3, 1)).toEqual([['가'], ['가'], ['가']]);
  });
});
