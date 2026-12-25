/** 양옆 패널의 너비. 정한 값은 글자 크기 100%일 때의 것이고, 글자를 키우면 글자가 놓이는 자리만큼 함께 넓어진다. */

export type Side = 'left' | 'right';

export const SIDES = {
  /** `fixed`는 글자를 키워도 그대로인 아이콘과 여백의 너비다. */
  left: { fixed: 80, min: 160, usual: 240, max: 480 },
  right: { fixed: 120, min: 260, usual: 320, max: 640 },
} as const;

/** 넓힌 패널이 목록에 남겨 두는 너비 */
const LEAVES = 360;

const within = (side: Side, wanted: number) => Math.min(Math.max(wanted, SIDES[side].min), SIDES[side].max);
const scaled = (side: Side, wanted: number, scale: number) => SIDES[side].fixed + (within(side, wanted) - SIDES[side].fixed) * scale;

/** 창의 너비가 `room`일 때 실제로 차지하는 너비. `over`는 오른쪽 패널이 목록 옆이 아니라 위에 뜨는지다. */
export function widthsIn(room: number, scale: number, wanted: Record<Side, number>, over: boolean): Record<Side, number> {
  // 글자를 키워서 넓어지는 것은 창의 36%까지, 끌어서 넓힌 것은 반까지다.
  const left = Math.round(Math.min(scaled('left', wanted.left, scale), Math.max(room * 0.36, Math.min(wanted.left, room / 2))));
  const rest = over ? room - left - 16 : room - left - LEAVES * scale;
  return { left, right: Math.round(Math.min(scaled('right', wanted.right, scale), Math.max(rest, scaled('right', SIDES.right.usual, scale)))) };
}

/** 선을 끌어 `width`가 되게 했을 때 정해 둘 값 */
export const wantedFrom = (side: Side, width: number, scale: number) =>
  Math.round(within(side, SIDES[side].fixed + (width - SIDES[side].fixed) / scale));
