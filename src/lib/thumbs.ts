/** 축소판을 만드는 차례와, 만든 것을 들고 있는 곳. 화면과 상관없는 일만 한다. */

export interface Thumb {
  url: string;
  width: number;
  height: number;
  /** 비치는 데가 있는 그림 */
  clear: boolean;
  bytes: number;
}

type Make = () => Promise<Thumb | null>;

interface Wish {
  file: string;
  make: Make;
  /** 함께 부탁한 무리의 번호. 뒤에 온 무리가 지금 화면에 있는 것이다. */
  batch: number;
  running: boolean;
  waiting: Set<() => void>;
}

/** 한꺼번에 만드는 수 */
const AT_ONCE = 4;
/** 들고 있는 그림의 양. 넘으면 오래 보지 않은 것부터 버린다. */
const ROOM = 64 * 1024 * 1024;
/** 만들 수 없는 파일을 적어 두는 데 드는 양 */
const NOTE = 200;

export class ThumbShelf {
  private readonly made = new Map<string, Thumb | null>();
  /** 파일마다 마지막으로 만든 것. 크기를 바꾸거나 파일이 바뀌면 새것이 나올 때까지 이것을 보여 준다. */
  private readonly latest = new Map<string, string>();
  private readonly wishes = new Map<string, Wish>();
  private batch = 0;
  private gathering = false;
  private running = 0;
  private held = 0;

  constructor(private readonly atOnce = AT_ONCE, private readonly room = ROOM) {}

  /** 만들어 둔 것. 만들 수 없는 파일이면 null, 아직 모르면 undefined */
  peek(key: string): Thumb | null | undefined {
    const thumb = this.made.get(key);
    if (thumb === undefined) return undefined;
    // 방금 본 것은 맨 나중에 버린다.
    this.made.delete(key);
    this.made.set(key, thumb);
    return thumb;
  }

  last(file: string): Thumb | undefined {
    return this.made.get(this.latest.get(file) ?? '') ?? undefined;
  }

  /** 만들어 달라고 한다. 다 되거나 실패하면 `done`을 부른다. 돌려준 함수를 부르면 더 기다리지 않는다. */
  want(file: string, key: string, make: Make, done: () => void): () => void {
    if (!this.gathering) {
      // 한꺼번에 화면에 나온 것이 다 모이면 시작한다.
      this.gathering = true;
      this.batch += 1;
      queueMicrotask(() => {
        this.gathering = false;
        this.pump();
      });
    }
    const wish = this.wishes.get(key) ?? { file, make, batch: 0, running: false, waiting: new Set() };
    wish.batch = this.batch;
    wish.waiting.add(done);
    this.wishes.set(key, wish);
    return () => {
      wish.waiting.delete(done);
      // 지나가 버린 것은 만들지 않는다. 만들던 것은 마저 만들어 둔다.
      if (!wish.running && wish.waiting.size === 0 && this.wishes.get(key) === wish) this.wishes.delete(key);
    };
  }

  private pump() {
    while (this.running < this.atOnce) {
      // 나중에 온 무리부터, 그 안에서는 위에서 아래로 만든다.
      let next: [string, Wish] | undefined;
      for (const [key, wish] of this.wishes) if (!wish.running && (!next || wish.batch > next[1].batch)) next = [key, wish];
      if (!next) return;
      void this.run(...next);
    }
  }

  private async run(key: string, wish: Wish) {
    wish.running = true;
    this.running += 1;
    // 다른 프로그램이 쓰고 있는 파일처럼 지금만 안 되는 것은 적어 두지 않는다. 다음에 화면에 나올 때 다시 해 본다.
    const thumb = await wish.make().catch(() => undefined);
    if (thumb !== undefined) this.keep(wish.file, key, thumb);
    this.running -= 1;
    this.wishes.delete(key);
    wish.waiting.forEach((done) => done());
    this.pump();
  }

  private keep(file: string, key: string, thumb: Thumb | null) {
    this.made.set(key, thumb);
    this.latest.set(file, key);
    this.held += thumb?.bytes ?? NOTE;
    for (const [old, dropped] of this.made) {
      if (this.held <= this.room || old === key) break;
      this.made.delete(old);
      this.held -= dropped?.bytes ?? NOTE;
    }
    if (this.latest.size > this.made.size * 2 + 100) {
      for (const [name, at] of this.latest) if (!this.made.has(at)) this.latest.delete(name);
    }
  }
}

/** 화면의 점으로 셀 때 필요한 크기. 조금씩 다른 크기를 저마다 만들지 않게 몇 단계로 맞춘다. */
export function sideOf(box: number, ratio: number): number {
  const steps = [48, 96, 160, 256, 384, 512];
  return steps.find((side) => side >= box * ratio) ?? steps.at(-1)!;
}

/** 자리에 들어가게 줄인 크기. 작은 그림을 늘리지는 않는다. */
export function fitIn(box: number, { width, height }: Pick<Thumb, 'width' | 'height'>): { width: number; height: number } {
  const scale = Math.min(1, box / width, box / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** 그림을 통째로 적은 주소. 따로 읽어 올 것이 없어서, 스크롤하는 동안 수십 장이 한꺼번에 나와도 주고받는 일로 막히지 않는다. */
export function inline(file: ArrayBuffer, type: string): string {
  const bytes = new Uint8Array(file) as Uint8Array & { toBase64?: () => string };
  if (bytes.toBase64) return `data:${type};base64,${bytes.toBase64()}`;
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return `data:${type};base64,${btoa(text)}`;
}

/** 핵심이 준 그림(PNG)의 머리에 적힌 크기와, 비치는 데가 있는지 */
export function readPng(file: ArrayBuffer): Pick<Thumb, 'width' | 'height' | 'clear'> {
  const view = new DataView(file);
  return { width: view.getUint32(16), height: view.getUint32(20), clear: view.getUint8(25) === 6 };
}
