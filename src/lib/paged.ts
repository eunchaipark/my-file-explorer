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

/** 문서를 어디까지 놓았는지 */
export interface Progress {
  readonly count: number;
  /** 쪽이 더 늘지 않는지 */
  readonly done: boolean;
  /** 이미 보여 준 쪽까지 달라졌을 수 있을 때마다 늘어난다. */
  readonly edition: number;
  /** 뒤쪽을 마저 읽지 못하고 끝났는지 */
  readonly cut?: boolean;
}

export interface Paged {
  readonly progress: Progress;
  /** `progress`가 바뀔 때마다 부른다. 돌려준 함수를 부르면 그만둔다. */
  readonly watch: (changed: () => void) => () => void;
  /** 첫 쪽만 놓아 두는 문서이면, 나머지도 뒤에서 놓게 한다. */
  rest?(): void;
  size(page: number): Promise<PageSize>;
  /** 100%일 때를 1로 한 배율로 그린다. 캔버스의 크기도 정한다. */
  draw(page: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal): Promise<void>;
  letters(page: number): Promise<Letters>;
  /** 글자를 고를 수 있게 그림 위에 덮는 투명한 글을 `layer`에 채운다. `letters`의 조각과 차례가 같다. */
  cover(page: number, layer: HTMLElement, signal: AbortSignal): Promise<HTMLElement[]>;
  outline(): Promise<Heading[]>;
  /** 이 컴퓨터에 없어 다른 것으로 바꾸어 보여 주는 글꼴. 그린 쪽에서 나온 것만 알 수 있다. */
  missingFonts(page: number): Promise<string[]>;
  /** 발표자 노트. 노트가 하나도 없는 문서에는 이 함수도 없다. */
  notes?(page: number): string;
  /** 발표할 때 건너뛰는 슬라이드인지 */
  hidden?(page: number): boolean;
  close(): void;
}

/** 암호가 걸려 열 수 없는 문서 */
export class LockedError extends Error {}

/** 뒤에서 마저 놓는 문서. 쪽이 늘 때마다 보는 화면에 알린다. */
export abstract class Growing {
  progress: Progress = { count: 0, done: false, edition: 0 };
  private readonly watchers = new Set<() => void>();

  readonly watch = (changed: () => void) => {
    this.watchers.add(changed);
    return () => void this.watchers.delete(changed);
  };

  protected grow(next: Partial<Progress>) {
    this.progress = { ...this.progress, ...next };
    for (const changed of this.watchers) changed();
  }
}

/** `page`까지 놓일 때까지 기다린다. 그 전에 끝나는 짧은 문서이면 다 놓인 때까지다. */
export function reaching(doc: Paged, page: number): Promise<void> {
  const reached = () => doc.progress.done || doc.progress.count > page;
  if (reached()) return Promise.resolve();
  doc.rest?.();
  return new Promise((resolve) => {
    const stop = doc.watch(() => {
      if (!reached()) return;
      stop();
      resolve();
    });
  });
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
