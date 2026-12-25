/** 한글 문서 하나를 맡는 작업자. 풀고, 쪽을 놓고, 그리는 일이 모두 여기서 일어나 그동안 화면이 멈추지 않는다. */

import init, { HwpDocument } from '@rhwp/core';
import { place, type Placement } from './bitmap';
import type { Heading, PageSize } from './paged';
import { between, isBeside, type Run } from './runs';

export type FromPage =
  | { [K in keyof HwpOps]: { id: number; op: K; args: Parameters<HwpOps[K]> } }[keyof HwpOps]
  | { drawing: number; picture: ImageBitmap | null };

export type ToPage =
  | { id: number; result: unknown }
  | { id: number; trouble: string }
  /** 선으로 된 그림은 작업자가 풀 수 없어 화면에 맡긴다. */
  | { drawing: number; file: Uint8Array<ArrayBuffer>; placement: Placement };

const send = (message: ToPage, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

// ── 글자의 너비 ───────────────────────────────────────────────

const pen = new OffscreenCanvas(1, 1).getContext('2d')!;
let penFont = '';
/** 엔진은 글자의 너비를 스스로 재지 못해 이것을 부른다. */
Object.assign(globalThis, {
  measureTextWidth(font: string, text: string): number {
    if (font !== penFont) pen.font = penFont = font;
    return pen.measureText(text).width;
  },
});

// ── 문서에 든 그림 ────────────────────────────────────────────

type Needed = [key: string, type: string, file: Uint8Array<ArrayBuffer>, placement: string];
/** 쪽을 그리다가 아직 풀지 않은 그림을 만나면, 엔진은 그 그림들을 오류처럼 던진다. */
const isNeeded = (error: unknown): error is Needed[] =>
  Array.isArray(error) && error.length > 0 && error.every((one) => Array.isArray(one) && one.length === 4 && one[2] instanceof Uint8Array);

const asked = new Map<number, (picture: ImageBitmap | null) => void>();
let asks = 0;

async function decode([, type, file, placement]: Needed): Promise<ImageBitmap | null> {
  const where = JSON.parse(placement) as Placement;
  if (type === 'image/svg+xml') {
    return new Promise((resolve) => {
      asked.set(++asks, resolve);
      const copy = file.slice();
      send({ drawing: asks, file: copy, placement: where }, [copy.buffer]);
    });
  }
  const picture = await createImageBitmap(new Blob([file.slice()], { type })).catch(() => null);
  if (!picture) return null;
  try {
    return await place(picture, where);
  } finally {
    picture.close();
  }
}

/** 그리다가 그림이 필요하다고 하면 풀어 주고 처음부터 다시 그린다. */
async function paint(page: number, canvas: OffscreenCanvas, scale: number) {
  const given = new Set<string>();
  for (;;) {
    try {
      return doc.renderViewportPageToCanvas(page, canvas, scale);
    } catch (error) {
      if (!isNeeded(error) || error.some(([key]) => given.has(key))) throw error;
      for (const needed of error) {
        const picture = await decode(needed);
        // 풀 수 없는 그림은 빈 채로 두고 나머지를 그린다.
        const surface = new OffscreenCanvas(picture?.width ?? 1, picture?.height ?? 1);
        const context = surface.getContext('2d')!;
        if (picture) context.drawImage(picture, 0, 0);
        picture?.close();
        given.add(needed[0]);
        doc.supplyViewportImage(needed[0], surface);
      }
    }
  }
}

// ── 글 ────────────────────────────────────────────────────────

/** 엔진이 알려 주는 글 조각 */
interface Piece {
  text: string;
  /** 문서에 적힌 글자와 다르게 보이는 것. 글머리표나 특별한 기호가 그렇다. */
  displayText?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  /** 아래는 어느 문단의 몇 번째 글자인지. 쪽 번호처럼 문단에 속하지 않은 것에는 없다. */
  charStart?: number;
  [place: string]: unknown;
}

/** 화면에 보이는 글과 문서에 적힌 글을 함께 가진 조각 */
type Read = Piece & Omit<Run, 'end'> & { written: string };

const PLACES = ['secIdx', 'parentParaIdx', 'controlIdx', 'cellIdx', 'cellParaIdx', 'paraIdx'];
const paragraphOf = (piece: Piece) => `${PLACES.map((key) => piece[key]).join()} ${JSON.stringify(piece.cellPath)}`;

function endOf(a: Read, b: Read | undefined): Run['end'] {
  if (!b) return '\n';
  if (a.charStart === undefined || b.charStart === undefined || paragraphOf(a) !== paragraphOf(b)) return between(a, b);
  // 이어진 글자이면 줄이 바뀌었어도 한 문단이다. 사이에 글자가 비면 수식이 끼어 있거나, 일부러 줄을 바꾼 것이다.
  if (b.charStart <= a.charStart + Array.from(a.written).length) return '';
  return isBeside(a, b) ? ' ' : '\n';
}

// ── 시키는 일 ─────────────────────────────────────────────────

let doc: HwpDocument;
/** 배포용 문서처럼 쪽을 나누어 놓지 못하는 것은 한꺼번에 놓는다. 암호가 걸린 문서도 이 길에서 까닭을 말한다. */
function read(file: Uint8Array): HwpDocument {
  try {
    return HwpDocument.openForViewport(file);
  } catch (error) {
    if (!String(error).includes('VIEWPORT_STANDARD_EDITOR_REQUIRED')) throw error;
    return new HwpDocument(file);
  }
}
const advance = () => JSON.parse(doc.advanceViewportLayout(0, 1)) as { complete: boolean; readyPages: number };

const ops = {
  /** 첫 쪽까지만 놓는다. */
  async open(engine: WebAssembly.Module, file: ArrayBuffer) {
    await init({ module_or_path: engine });
    doc = read(new Uint8Array(file));
    for (;;) {
      const { complete, readyPages } = advance();
      if (complete || readyPages > 0) return { count: readyPages, done: complete };
    }
  },

  /** 나머지 쪽을 모두 놓는다. 조금씩 나누어 놓으면 오히려 몇 배 느리고 메모리도 많이 쓴다. */
  rest() {
    doc.finishViewportLayout();
    return advance().readyPages;
  },

  size(page: number): PageSize {
    const { width, height } = JSON.parse(doc.getPageInfo(page)) as PageSize;
    return { width, height };
  },

  async draw(page: number, scale: number) {
    const canvas = new OffscreenCanvas(1, 1);
    await paint(page, canvas, scale);
    return canvas.transferToImageBitmap();
  },

  runs(page: number): Run[] {
    const { runs } = JSON.parse(doc.getPageTextLayout(page)) as { runs: Piece[] };
    const pieces = runs.filter(({ text }) => text).map((piece): Read => ({
      ...piece, written: piece.text, text: piece.displayText ?? piece.text, width: piece.w, height: piece.h, size: piece.fontSize,
    }));
    return pieces.map((piece, i) => {
      const { text, x, y, width, height, size } = piece;
      return { text, x, y, width, height, size, end: endOf(piece, pieces[i + 1]) };
    });
  },

  fonts(page: number): string[] {
    const { requiredFontFamilies } = JSON.parse(doc.getViewportPageFontFamilies(page)) as { requiredFontFamilies: string[] };
    // 옛한글과 수식에 쓰려고 엔진이 지어낸 이름은 문서에 쓰인 글꼴이 아니다.
    return requiredFontFamilies.filter((name) => !name.startsWith('RHWP '));
  },

  outline(): Heading[] {
    const { outline } = JSON.parse(doc.getOutlineNavigation()) as { outline: { level: number; number: string; title: string; page: number }[] };
    const top = Math.min(...outline.map(({ level }) => level));
    // 엔진은 여기서만 쪽을 1부터 센다.
    return outline.map(({ level, number, title, page }) => ({ title: `${number} ${title}`.trim(), depth: level - top, page: page - 1 }));
  },
};
export type HwpOps = typeof ops;

self.onmessage = async ({ data }: MessageEvent<FromPage>) => {
  if ('drawing' in data) {
    asked.get(data.drawing)?.(data.picture);
    asked.delete(data.drawing);
    return;
  }
  const { id, op, args } = data;
  try {
    const result = await (ops[op] as (...args: unknown[]) => unknown)(...args);
    send({ id, result }, result instanceof ImageBitmap ? [result] : []);
  } catch (error) {
    send({ id, trouble: error instanceof Error ? error.message : String(error) });
  }
};
