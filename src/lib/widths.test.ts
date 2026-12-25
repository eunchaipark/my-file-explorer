import { expect, test } from 'vitest';
import { SIDES, wantedFrom, widthsIn } from './widths';

const USUAL = { left: SIDES.left.usual, right: SIDES.right.usual };

test('정해 두지 않으면 처음 너비이고, 글자를 키우면 글자 자리만큼 넓어진다', () => {
  expect(widthsIn(1280, 1, USUAL, false)).toEqual({ left: 240, right: 320 });
  expect(widthsIn(2560, 2, USUAL, false)).toEqual({ left: 400, right: 520 });
  // 좁은 창에서 글자를 크게 해도 목록이 놓일 자리는 남는다.
  expect(widthsIn(720, 2, USUAL, true).left).toBe(259);
});

test('끌어서 넓힌 너비는 창이 좁아지면 줄었다가 다시 넓어진다', () => {
  const wide = { left: 480, right: 640 };
  expect(widthsIn(1920, 1, wide, false)).toEqual(wide);
  expect(widthsIn(1280, 1, wide, false)).toEqual({ left: 480, right: 440 });
  expect(widthsIn(1100, 1, wide, false)).toEqual({ left: 480, right: 320 });
  expect(widthsIn(800, 1, wide, true)).toEqual({ left: 400, right: 384 });
});

test('끈 자리에서 정해 둘 값을 얻고, 그 값으로 다시 놓으면 같은 자리다', () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    for (const wanted of [160, 199, 240, 333, 480]) {
      const { left } = widthsIn(4000, scale, { ...USUAL, left: wanted }, false);
      expect(wantedFrom('left', left, scale)).toBe(wanted);
    }
  }
  expect(wantedFrom('left', 20, 1)).toBe(SIDES.left.min);
  expect(wantedFrom('left', 3000, 1)).toBe(SIDES.left.max);
});

test('망가진 값이 적혀 있어도 정해진 폭을 벗어나지 않는다', () => {
  expect(widthsIn(1920, 1, { left: 0, right: 99999 }, false)).toEqual({ left: SIDES.left.min, right: SIDES.right.max });
});
