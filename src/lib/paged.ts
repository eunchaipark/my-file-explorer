/** 쪽으로 나뉜 문서. 형식마다 엔진이 달라도 보는 화면은 하나다. 쪽은 0부터 센다. */

export interface PageSize {
  /** 100%일 때의 픽셀 */
  width: number;
  height: number;
}

/** 한 쪽의 글. 화면에서는 조각마다 요소 하나가 된다. */
export interface Letters {
  /** 조각을 모두 이은 것. 줄이 바뀌는 곳에는 줄바꿈이 있다. */
  text: string;
  /** 조각마다 `text`에서 시작하는 자리 */
  starts: number[];
  /** 조각마다 쪽의 위에서 얼마나 내려온 곳인지. 0부터 1까지 */
  tops: number[];
}

export interface Heading {
  title: string;
  depth: number;
  page: number | null;
}

export interface Paged {
  readonly count: number;
  size(page: number): Promise<PageSize>;
  /** 100%일 때를 1로 한 배율로 그린다. 캔버스의 크기도 정한다. */
  draw(page: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal): Promise<void>;
  letters(page: number): Promise<Letters>;
  /** 글자를 고를 수 있게 그림 위에 덮는 투명한 글을 `layer`에 채운다. `letters`의 조각과 차례가 같다. */
  cover(page: number, layer: HTMLElement, signal: AbortSignal): Promise<HTMLElement[]>;
  outline(): Promise<Heading[]>;
  /** 이 컴퓨터에 없어 다른 것으로 바꾸어 보여 주는 글꼴. 그린 쪽에서 나온 것만 알 수 있다. */
  missingFonts(page: number): Promise<string[]>;
  close(): void;
}

/** 한 쪽에서 찾은 곳. 줄이 바뀌며 나뉜 낱말도 찾는다. */
export function searchPage({ text }: Letters, pattern: RegExp): [number, number][] {
  return [...text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);
}

const escaped = (letter: string) => letter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 빈칸은 여러 칸이거나 줄이 바뀐 것이어도 되고, 낱말 가운데에서 줄이 바뀌어도 된다. 찾을 것이 없으면 null */
export function patternOf(query: string): RegExp | null {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const one = (form: 'NFC' | 'NFD') => words.map((word) => Array.from(word.normalize(form), escaped).join('\\n?')).join('\\s+');
  return new RegExp([...new Set([one('NFC'), one('NFD')])].join('|'), 'giu');
}

/** `place`가 들어 있는 조각의 차례 */
export function pieceAt(starts: number[], place: number): number {
  let [low, high] = [0, starts.length - 1];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle]! <= place) low = middle;
    else high = middle - 1;
  }
  return low;
}
