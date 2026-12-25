/** PPT를 연다. 첫 슬라이드가 준비되면 바로 보여 주고, 나머지는 엔진이 뒤에서 이어서 읽는다. */

import { PptxPresentation, type PptxTextRunInfo } from '@silurus/ooxml/pptx';
import { show } from './bitmap';
import { Drawn } from './engine';
import { wholeFile } from './host';
import { BLANK, familyOf, load } from './office';
import type { Paged, PageSize } from './paged';
import { runsOf } from './slides.runs';

/** 문서의 길이 단위(EMU)로 1픽셀 */
const PIXEL = 9525;

export async function openSlides(path: string, size: number, signal: AbortSignal): Promise<Paged> {
  const file = await wholeFile(path, size, signal);
  signal.throwIfAborted();
  const slides = new Slides();
  signal.addEventListener('abort', slides.close);
  await slides.open(file, signal);
  return slides;
}

class Slides extends Drawn implements Paged {
  private doc: PptxPresentation | null = null;
  private readonly infos = new Map<number, Promise<PptxTextRunInfo[]>>();
  notes?: (page: number) => string;

  async open(file: ArrayBuffer, signal: AbortSignal) {
    const doc = await load(
      (options) => PptxPresentation.load(file, { ...options, progressiveLayout: true }),
      async () => ({ legacyPpt: (await import('@silurus/ooxml-legacy-office/ppt')).legacyPpt }), signal,
    );
    this.doc = doc;
    if (doc.layoutComplete) return this.finish(false);
    // 몇 장인지는 처음부터 안다. 아직 읽지 않은 장을 그려 달라고 하면 엔진이 읽을 때까지 기다린다.
    this.grow({ count: doc.slideCount });
    doc.waitUntilLayoutComplete().then(() => this.finish(false), () => this.finish(true));
  }

  private finish(cut: boolean) {
    const { doc } = this;
    if (!doc) return;
    const count = cut ? doc.availableSlideCount : doc.slideCount;
    const notes = Array.from({ length: count }, (_, page) => doc.getNotes(page)?.trim() ?? '');
    if (notes.some(Boolean)) this.notes = (page) => notes[page] ?? '';
    this.grow({ count, done: true, cut });
  }

  hidden = (page: number) => this.doc?.isHidden(page) ?? false;

  async size(): Promise<PageSize> {
    return { width: this.doc!.slideWidth / PIXEL, height: this.doc!.slideHeight / PIXEL };
  }

  async draw(page: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal) {
    const { width } = await this.size();
    const picture = await this.line.run(() => this.doc!.renderSlideToBitmap(page, { width: Math.max(1, Math.round(width * scale)), dpr: 1, errorPlaceholder: BLANK }), signal);
    show(picture, canvas, signal);
  }

  private info(page: number): Promise<PptxTextRunInfo[]> {
    let found = this.infos.get(page);
    if (!found) this.infos.set(page, (found = this.size().then(({ width }) => this.doc!.collectSlideRuns(page, width))));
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
