/** 표를 보여 줄 때 쓰는 계산 */

/** 제목 줄이 없을 때의 열 이름. A, B, …, Z, AA */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** `-1234567.5`를 `-1,234,567.5`로. 자릿수가 아무리 많아도 바뀌지 않게 글자인 채로 다룬다. */
export function grouped(number: string): string {
  const [whole, ...rest] = number.split('.');
  return [whole!.replace(/\B(?=(\d{3})+$)/g, ','), ...rest].join('.');
}

/**
 * 크롬이 그릴 수 있는 높이에는 끝이 있다. 아주 긴 표는 이 높이까지만 만들고,
 * 스크롤 막대의 자리를 실제 자리로 바꾸어 센다.
 */
const TALLEST = 8_000_000;

export interface Track {
  /** 만들 높이 */
  tall: number;
  /** 스크롤한 자리에서 실제 자리로 */
  topOf(scroll: number): number;
  scrollOf(top: number): number;
}

/** `full`은 모두 폈을 때의 높이, `room`은 보이는 높이 */
export function track(full: number, room: number, tallest = TALLEST): Track {
  const same = (at: number) => at;
  if (full <= tallest) return { tall: full, topOf: same, scrollOf: same };
  const [scrolls, tops] = [tallest - room, full - room];
  // 처음과 끝에서는 스크롤한 만큼 그대로 움직여야 끝까지 한 번에 닿는다.
  const edge = Math.min(room * 8, scrolls / 4);
  const ratio = (tops - edge * 2) / (scrolls - edge * 2);
  return {
    tall: tallest,
    topOf: (scroll) => (scroll <= edge ? scroll : scroll >= scrolls - edge ? tops - (scrolls - scroll) : edge + (scroll - edge) * ratio),
    scrollOf: (top) => (top <= edge ? top : top >= tops - edge ? scrolls - (tops - top) : edge + (top - edge) / ratio),
  };
}
