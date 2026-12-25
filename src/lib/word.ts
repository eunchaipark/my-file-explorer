/** 워드 문서를 연다. 첫 쪽이 놓이면 바로 보여 주고, 나머지는 엔진이 뒤에서 이어서 놓는다. */

import { DocxDocument, type DocxTextRunInfo } from '@silurus/ooxml/docx';
import { show } from './bitmap';
import { Drawn } from './engine';
import { wholeFile } from './host';
import { BLANK, familyOf, load } from './office';
import type { Paged, PageSize } from './paged';
import { runsOf } from './word.runs';

/** 문서의 길이 단위는 1/72인치이고, 화면의 1픽셀은 1/96인치다. */
const PIXELS = 96 / 72;

export async function openWord(path: string, size: number, signal: AbortSignal): Promise<Paged> {
  const file = await wholeFile(path, size, signal);
  signal.throwIfAborted();
  const word = new Word();
  signal.addEventListener('abort', word.close);
  await word.open(file, signal);
  return word;
}

class Word extends Drawn implements Paged {
  private doc: DocxDocument | null = null;
  private readonly infos = new Map<number, Promise<DocxTextRunInfo[]>>();

  async open(file: ArrayBuffer, signal: AbortSignal) {
    const doc = await load(
      (options) => DocxDocument.load(file, { ...options, progressiveLayout: true, onLayoutPartial: () => this.reach() }),
      async () => ({ legacyDoc: (await import('@silurus/ooxml-legacy-office/doc')).legacyDoc }), signal,
    );
    this.doc = doc;
    this.grow({ count: doc.pageCount, done: doc.layoutComplete });
    if (!doc.layoutComplete) doc.waitUntilLayoutComplete().then(() => this.finish(false), () => this.finish(true));
  }

  private reach() {
    if (this.doc && !this.progress.done) this.grow({ count: this.doc.pageCount });
  }

  /** 다 놓기 전에 보여 준 쪽은 자리를 어림잡은 것이라, 다 놓은 다음에 새로 그린다. */
  private finish(cut: boolean) {
    if (!this.doc) return;
    this.forget();
    this.infos.clear();
    this.grow({ count: this.doc.pageCount, done: true, cut, edition: this.progress.edition + 1 });
  }

  async size(page: number): Promise<PageSize> {
    const { widthPt, heightPt } = this.doc!.pageSize(page);
    return { width: widthPt * PIXELS, height: heightPt * PIXELS };
  }

  async draw(page: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal) {
    const { width } = await this.size(page);
    const picture = await this.line.run(() => this.doc!.renderPageToBitmap(page, { width: Math.max(1, Math.round(width * scale)), dpr: 1, errorPlaceholder: BLANK }), signal);
    show(picture, canvas, signal);
  }

  private info(page: number): Promise<DocxTextRunInfo[]> {
    let found = this.infos.get(page);
    if (!found) this.infos.set(page, (found = this.size(page).then(({ width }) => this.doc!.collectPageRuns(page, { width }))));
    return found;
  }

  protected async readRuns(page: number) {
    return runsOf(await this.info(page));
  }

  protected async fontsIn(page: number) {
    return [...new Set((await this.info(page)).flatMap(({ font }) => familyOf(font) ?? []))];
  }

  readonly close = () => {
    this.doc?.destroy();
    this.doc = null;
  };
}
