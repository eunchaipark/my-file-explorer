/** 파일의 축소판. 만든 것은 기억에만 두고, 앱을 닫으면 사라진다. */

import type { Entry } from '../bindings/core';
import { host } from '../lib/host';
import { hasOwnIcon } from '../lib/kinds';
import { extOf, pathKey } from '../lib/paths';
import { isTooBig, viewerOf } from '../lib/preview';
import { readPng, ThumbShelf, type Thumb } from '../lib/thumbs';
import { isRemote } from './core';

const shelf = new ThumbShelf((old) => URL.revokeObjectURL(old.url));

/** 화면이 직접 줄이는 그림의 가장 큰 크기 */
const DRAWN = 10 * 1024 * 1024;

const keyOf = (entry: Entry, side: number) => `${pathKey(entry.path)}|${entry.modified}|${entry.size}|${side}`;

/** 프로그램과 바로 가기는 그 프로그램의 아이콘이 곧 그림이다. */
export const mayHaveThumb = (entry: Entry) => !entry.isDir && entry.size > 0 && !hasOwnIcon(entry.name);

/** 만들어 둔 것. 새것을 만드는 동안에는 앞의 것이고, 없으면 `thumb`도 없다. `known`이 거짓이면 아직 모른다. */
export function thumbOf(entry: Entry, side: number): { thumb: Thumb | undefined; known: boolean } {
  const made = shelf.peek(keyOf(entry, side));
  return { thumb: made === undefined ? shelf.last(pathKey(entry.path)) : (made ?? undefined), known: made !== undefined };
}

/** 만들어 달라고 한다. 돌려준 함수를 부르면 그만둔다. */
export const wantThumb = (entry: Entry, side: number, done: () => void) =>
  shelf.want(pathKey(entry.path), keyOf(entry, side), () => make(entry, side), done);

const pack = (blob: Blob, about: Pick<Thumb, 'width' | 'height' | 'clear'>): Thumb => ({ ...about, url: URL.createObjectURL(blob), bytes: blob.size });

async function make(entry: Entry, side: number): Promise<Thumb | null> {
  if (extOf(entry.name) !== 'svg') {
    const file = await host.thumbnail(entry.path, side);
    if (file.byteLength) return pack(new Blob([file], { type: 'image/png' }), readPng(file));
  }
  // Windows가 만들지 못하는 것은 미리보기와 같은 방법으로 직접 그린다.
  const kind = viewerOf(entry.name);
  if (isTooBig(kind, entry.size, isRemote(entry.path))) return null;
  if (kind === 'pdf') return firstPage(entry, side);
  if (kind !== 'picture' || entry.size > DRAWN) return null;
  const file = await host.previewBytes(entry.path, 0, entry.size);
  return (extOf(entry.name) === 'svg' ? vector(file, side) : shrunk(file, side)).catch(() => null);
}

/** 선으로 된 그림은 줄이지 않고 그대로 쓴다. 늘려도 흐려지지 않는다. */
async function vector(file: ArrayBuffer, side: number): Promise<Thumb> {
  const picture = new Image();
  const blob = new Blob([file], { type: 'image/svg+xml' });
  picture.src = URL.createObjectURL(blob);
  try {
    await picture.decode();
    const [width, height] = [picture.naturalWidth || 1, picture.naturalHeight || 1];
    const scale = side / Math.max(width, height);
    return { url: picture.src, width: width * scale, height: height * scale, clear: true, bytes: blob.size };
  } catch (error) {
    URL.revokeObjectURL(picture.src);
    throw error;
  }
}

async function shrunk(file: ArrayBuffer, side: number): Promise<Thumb> {
  const picture = await createImageBitmap(new Blob([file]));
  const scale = Math.min(1, side / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)));
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
  const clear = data.some((value, i) => i % 4 === 3 && value < 255);
  return pack(await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 }), { width: canvas.width, height: canvas.height, clear });
}

/** 쪽을 그리는 일은 화면이 하므로, 목록을 굴리는 데 걸리지 않게 한가할 때 하나씩 한다. */
let line: Promise<unknown> = Promise.resolve();
function firstPage(entry: Entry, side: number): Promise<Thumb | null> {
  const drawn = line.then(async () => {
    await new Promise<void>((done) => requestIdleCallback(() => done(), { timeout: 500 }));
    const { openPdf } = await import('../lib/pdf');
    const never = new AbortController().signal;
    const doc = await openPdf(entry.path, entry.size, never, () => {});
    try {
      const { width, height } = await doc.size(0);
      const canvas = document.createElement('canvas');
      await doc.draw(0, canvas, side / Math.max(width, height), never);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', 0.85));
      return blob && pack(blob, { width: canvas.width, height: canvas.height, clear: false });
    } finally {
      doc.close();
    }
  });
  line = drawn.catch(() => {});
  // 암호가 걸렸거나 깨진 문서는 아이콘으로 둔다.
  return drawn.catch(() => null);
}
