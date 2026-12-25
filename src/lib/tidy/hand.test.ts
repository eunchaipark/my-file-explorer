import { expect, test } from 'vitest';
import { clashIn, isTouched, leaveOut, mergeFolder, nameFile, nameFolder, problemIn, sendTo, suggestAgain } from './hand';
import { factsOf, tree } from './made';
import { FIRST_WISH, plan, type Wish } from './plan';

test('쓸 수 없는 이름은 그 까닭을 알려 준다', () => {
  expect(['', '  '].map(problemIn)).toEqual(['이름을 입력해 주세요', '이름을 입력해 주세요']);
  for (const name of ['a:b', 'a/b', 'a\\b', 'a*', 'a?', '"a"', '<a>', 'a|b', 'a\tb', 'a\u0085b']) expect(problemIn(name), name).toContain('문자는 쓸 수 없습니다');
  for (const name of ['메모.', '메모 ', '.', '..']) expect(problemIn(name), name).toBe('이름은 마침표나 빈칸으로 끝날 수 없습니다');
  for (const name of ['CON', 'nul.txt', 'com1', 'LPT9.pdf', 'aux .txt']) expect(problemIn(name), name).toContain('Windows가 쓰는 이름');
  for (const name of ['메모.txt', '.gitignore', 'com0', 'com10', 'console.log', '콘.txt', 'a'.repeat(255)]) expect(problemIn(name), name).toBeNull();
  expect(problemIn('a'.repeat(256))).toBe('이름이 너무 깁니다');
});

test('고친 것은 나중에 고친 것이 남고, 하나씩 거둘 수 있다', () => {
  const box = { key: '+hand:1', name: '보관', parent: '' };
  let wish: Wish = nameFile(FIRST_WISH, '메모.txt', '장보기.txt');
  wish = sendTo(wish, ['메모.txt', '사진.jpg'], box);
  expect(wish.hand).toEqual({ names: { '메모.txt': '장보기.txt' }, places: { '메모.txt': box, '사진.jpg': box }, out: [], folders: {} });

  // 빼 두면 정해 둔 이름과 자리도 거두고, 다시 고치면 다시 정리에 들어온다.
  wish = leaveOut(wish, ['메모.txt', '여행']);
  expect(wish.hand).toEqual({ names: {}, places: { '사진.jpg': box }, out: ['메모.txt', '여행'], folders: {} });
  expect(leaveOut(wish, ['메모.txt']).hand.out).toEqual(['여행', '메모.txt']);
  expect(nameFile(wish, '메모.txt', '할 일.txt').hand.out).toEqual(['여행']);
  expect(sendTo(wish, ['메모.txt'], box).hand.out).toEqual(['여행']);
  expect(nameFolder(wish, '여행', '제주').hand).toMatchObject({ out: ['메모.txt'], folders: { 여행: { name: '제주' } } });

  // 새 폴더의 이름을 고친 다음 합쳐도 이름은 남아 있어서, 합치지 않기로 하면 그 이름으로 돌아온다.
  wish = mergeFolder(nameFolder(wish, '+image', '우리 집'), '+image', '여행');
  expect(wish.hand.folders).toEqual({ '+image': { name: '우리 집', into: '여행' } });
  expect(['메모.txt', '사진.jpg', '+image', '여행', '다른 것.txt'].map((path) => isTouched(wish, path))).toEqual([true, true, true, true, false]);
  expect(suggestAgain(wish, ['메모.txt', '사진.jpg', '+image', '여행']).hand).toEqual(FIRST_WISH.hand);
  // 처음 제안은 건드리지 않는다.
  expect(FIRST_WISH.hand).toEqual({ names: {}, places: {}, out: [], folders: {} });
});

test('있던 폴더끼리는 이름이 같을 수 없고, 새 폴더는 있던 폴더에 합쳐진다', () => {
  const { places } = plan(factsOf(tree(['여행/a.txt', '회사/b.txt', '회사/영수증/c.pdf', '바다.jpg', '산.jpg', '메모.hwp'])), FIRST_WISH);
  expect(places.map(({ key }) => key)).toEqual(['', '여행', '회사', '회사/영수증', '+image']);
  expect(clashIn(places, '여행', '회사')).toBe('같은 이름의 폴더가 이미 있습니다');
  expect(clashIn(places, '회사/영수증', '여행')).toBeNull();
  expect(clashIn(places, '여행', '여행')).toBeNull();
  expect(clashIn(places, '여행', '사진')).toBeNull();
  expect(clashIn(places, '+image', '여행')).toBeNull();
});
