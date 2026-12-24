/** PDF.js로 PDF를 연다. 파일은 필요한 자리만 골라 읽고, 문서에 든 스크립트와 인터넷 주소는 쓰지 않는다. */

import {
  getDocument, GlobalWorkerOptions, PasswordException, PDFDataRangeTransport, PDFWorker, TextLayer,
  type PDFDocumentProxy, type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { host } from './host';
import type { Heading, Letters, Paged } from './paged';

GlobalWorkerOptions.workerSrc = workerUrl;

/** PDF의 길이 단위는 1/72인치이고, 화면의 1픽셀은 1/96인치다. */
const PIXELS = 96 / 72;
/** 이보다 작으면 한 번에 다 읽는다. */
const WHOLE = 2 * 1024 * 1024;
const PIECE = 256 * 1024;

export class LockedError extends Error {}

/** 엔진은 처음 볼 때 띄워 계속 쓴다. */
let engine: PDFWorker | null = null;

class FileRange extends PDFDataRangeTransport {
  constructor(private readonly path: string, size: number, private readonly failed: (error: unknown) => void) {
    super(size, null);
  }

  override requestDataRange(from: number, to: number) {
    host.previewBytes(this.path, from, to).then((bytes) => this.onDataRange(from, new Uint8Array(bytes)), this.failed);
  }
}

/** `failed`는 다 연 다음에 파일을 더 읽지 못했을 때 부른다. */
export async function openPdf(path: string, size: number, signal: AbortSignal, failed: (error: unknown) => void): Promise<Paged> {
  if (engine?.destroyed) engine = null;
  engine ??= new PDFWorker();
  let stop: (error: unknown) => void = () => {};
  const broken = new Promise<never>((_, reject) => (stop = reject));
  broken.catch(() => {});
  const source = size <= WHOLE ? { data: new Uint8Array(await host.previewBytes(path, 0, size)) }
    : { range: new FileRange(path, size, (error) => (stop(error), failed(error))), rangeChunkSize: PIECE, disableAutoFetch: true, disableStream: true };
  signal.throwIfAborted();
  const task = getDocument({
    ...source, worker: engine, cMapUrl: '/pdf/cmaps/', standardFontDataUrl: '/pdf/standard_fonts/', wasmUrl: '/pdf/wasm/', iccUrl: '/pdf/iccs/',
    enableXfa: false, stopAtErrors: false, verbosity: 0,
  });
  const close = () => void task.destroy();
  signal.addEventListener('abort', close);
  try {
    return new Pdf(await Promise.race([task.promise, broken]), close);
  } catch (error) {
    close();
    throw error instanceof PasswordException ? new LockedError() : error;
  }
}

class Pdf implements Paged {
  readonly count: number;
  private readonly texts = new Map<number, Promise<Letters>>();
  private readonly fonts = new Set<string>();

  constructor(private readonly document: PDFDocumentProxy, readonly close: () => void) {
    this.count = document.numPages;
  }

  private page = (index: number): Promise<PDFPageProxy> => this.document.getPage(index + 1);

  async size(index: number) {
    const { width, height } = (await this.page(index)).getViewport({ scale: PIXELS });
    return { width, height };
  }

  async draw(index: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal) {
    const page = await this.page(index);
    signal.throwIfAborted();
    const viewport = page.getViewport({ scale: scale * PIXELS });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const task = page.render({ canvas, viewport });
    const cancel = () => task.cancel();
    signal.addEventListener('abort', cancel);
    try {
      await task.promise;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  letters(index: number): Promise<Letters> {
    let found = this.texts.get(index);
    if (!found) this.texts.set(index, (found = this.read(index)));
    return found;
  }

  private async read(index: number): Promise<Letters> {
    const page = await this.page(index);
    const { items } = await page.getTextContent({ includeMarkedContent: true, disableNormalization: true });
    const viewport = page.getViewport({ scale: 1 });
    const made: Letters = { text: '', starts: [], tops: [] };
    for (const item of items) {
      if (!('str' in item)) continue;
      made.starts.push(made.text.length);
      const [, y] = viewport.convertToViewportPoint(item.transform[4] as number, item.transform[5] as number) as [number, number];
      made.tops.push(y / viewport.height);
      made.text += item.str + (item.hasEOL ? '\n' : '');
    }
    return made;
  }

  async cover(index: number, layer: HTMLElement, signal: AbortSignal) {
    const page = await this.page(index);
    signal.throwIfAborted();
    const text = new TextLayer({
      textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: layer,
      viewport: page.getViewport({ scale: PIXELS }),
    });
    const cancel = () => text.cancel();
    signal.addEventListener('abort', cancel);
    try {
      await text.render();
    } finally {
      signal.removeEventListener('abort', cancel);
    }
    return text.textDivs;
  }

  async outline() {
    const headings: Heading[] = [];
    const walk = async (items: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>, depth: number) => {
      for (const { title, dest, items: inside } of items ?? []) {
        if (headings.length >= 5000) return;
        headings.push({ title: title.trim() || '제목 없음', depth, page: await this.pageOf(dest).catch(() => null) });
        await walk(inside, depth + 1);
      }
    };
    await walk(await this.document.getOutline(), 0);
    return headings;
  }

  private async pageOf(target: string | unknown[] | null): Promise<number | null> {
    const place = typeof target === 'string' ? await this.document.getDestination(target) : target;
    const page = place?.[0];
    if (typeof page === 'number') return page;
    return page && typeof page === 'object' ? this.document.getPageIndex(page as Parameters<PDFDocumentProxy['getPageIndex']>[0]) : null;
  }

  async missingFonts(index: number) {
    const page = await this.page(index);
    const missing: string[] = [];
    for (const [, value] of page.commonObjs as Iterable<[string, FontData | null]>) {
      // 파일이 들어 있지 않은 글꼴은 엔진이 붙인 이름 대신 원래 이름을 갖고 있다.
      const name = value?.missingFile ? value.loadedName : undefined;
      if (!name || this.fonts.has(name) || STANDARD.test(name)) continue;
      this.fonts.add(name);
      if (!(await isInstalled(name))) missing.push(name);
    }
    return missing;
  }
}

interface FontData {
  loadedName?: string;
  missingFile?: boolean;
}

/** PDF를 보는 프로그램이면 늘 갖추고 있는 글꼴. 비슷한 것으로 바꾸어도 모양이 거의 같다. */
const STANDARD = /^(Helvetica|Arial|Times|TimesNewRoman|Courier|CourierNew|Symbol|ZapfDingbats)/i;

async function isInstalled(name: string): Promise<boolean> {
  try {
    await new FontFace('있는지 보기', `local("${name.replace(/["\\]/g, '')}")`).load();
    return true;
  } catch {
    return false;
  }
}
