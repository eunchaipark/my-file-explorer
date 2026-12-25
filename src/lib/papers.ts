/** 쪽으로 나뉜 문서를 형식에 맞는 엔진으로 연다. 엔진은 그 형식을 처음 볼 때 읽어 온다. */

import type { Entry } from '../bindings/core';
import { isAppError } from './host';
import { LockedError, type Paged } from './paged';
import type { ViewerKind } from './preview';

/** `failed`는 다 연 다음에 문서를 더 읽지 못하게 되었을 때 부른다. */
export type OpenPaper = (path: string, size: number, signal: AbortSignal, failed: (error: unknown) => void) => Promise<Paged>;

const OPENERS = {
  pdf: async (...args) => (await import('./pdf')).openPdf(...args),
  hwp: async (...args) => (await import('./hwp')).openHwp(...args),
  word: async (path, size, signal) => (await import('./word')).openWord(path, size, signal),
  slides: async (path, size, signal) => (await import('./slides')).openSlides(path, size, signal),
} satisfies Partial<Record<ViewerKind, OpenPaper>>;

export type PaperKind = keyof typeof OPENERS;
export const isPaper = (kind: ViewerKind): kind is PaperKind => kind in OPENERS;

export const openPaper = (kind: PaperKind): OpenPaper => OPENERS[kind];

/** 엔진이 `error`로 열지 못한 문서에서 글이라도 꺼내 볼지. 파일을 읽지 못했거나 암호가 걸린 것이면 소용없다. */
export const mayHaveWords = (kind: PaperKind, error: unknown) =>
  (kind === 'word' || kind === 'slides') && !isAppError(error) && !(error instanceof LockedError);

/** 첫 쪽만 그린다. `scaleOf`는 100%일 때의 크기를 받아 배율을 정한다. */
export async function drawFirst(kind: PaperKind, { path, size }: Entry, scaleOf: (width: number, height: number) => number, signal: AbortSignal) {
  const doc = await OPENERS[kind](path, size, signal, () => {});
  try {
    const { width, height } = await doc.size(0);
    const canvas = document.createElement('canvas');
    await doc.draw(0, canvas, scaleOf(width, height), signal);
    return canvas;
  } finally {
    doc.close();
  }
}
