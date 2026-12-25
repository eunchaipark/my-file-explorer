/** rhwp로 한글 문서를 연다. 문서마다 작업자를 하나씩 띄우고, 덮으면 작업자째 없앤다. */

import wasmUrl from '@rhwp/core/rhwp_bg.wasm?url';
import { place, show, type Placement } from './bitmap';
import { Drawn } from './engine';
import { wholeFile } from './host';
import type { FromPage, HwpOps, ToPage } from './hwp.worker';
import { LockedError, type Paged, type PageSize } from './paged';

/** 엔진은 한 번만 풀어 두고, 문서마다 작업자가 그것으로 시작한다. */
let engine: Promise<WebAssembly.Module> | null = null;
function prepared() {
  engine ??= fetch(wasmUrl).then((file) => WebAssembly.compileStreaming(file));
  engine.catch(() => (engine = null));
  return engine;
}

/** `failed`는 다 연 다음에 작업자가 멈추었을 때 부른다. */
export async function openHwp(path: string, size: number, signal: AbortSignal, failed: (error: unknown) => void): Promise<Paged> {
  const [module, file] = await Promise.all([prepared(), wholeFile(path, size, signal)]);
  signal.throwIfAborted();
  const doc = new Hwp(failed);
  signal.addEventListener('abort', doc.close);
  try {
    await doc.open(module, file);
    return doc;
  } catch (error) {
    doc.close();
    throw error;
  }
}

class Hwp extends Drawn implements Paged {
  private readonly worker = new Worker(new URL('./hwp.worker.ts', import.meta.url), { type: 'module' });
  private readonly waiting = new Map<number, { resolve: (result: never) => void; reject: (error: unknown) => void }>();
  private asked = 0;
  private resting = false;

  constructor(failed: (error: unknown) => void) {
    super();
    this.worker.onmessage = ({ data }: MessageEvent<ToPage>) => {
      if ('drawing' in data) return void this.decode(data.drawing, data.file, data.placement);
      const asked = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if ('result' in data) asked?.resolve(data.result as never);
      else asked?.reject(/암호|비밀번호/.test(data.trouble) ? new LockedError() : new Error(data.trouble));
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      const error = new Error(event.message);
      this.stop(error);
      failed(error);
    };
  }

  private ask<K extends keyof HwpOps>(op: K, args: Parameters<HwpOps[K]>, transfer: Transferable[] = []): Promise<Awaited<ReturnType<HwpOps[K]>>> {
    return new Promise((resolve, reject) => {
      this.waiting.set(++this.asked, { resolve, reject });
      this.worker.postMessage({ id: this.asked, op, args } as FromPage, transfer);
    });
  }

  async open(module: WebAssembly.Module, file: ArrayBuffer) {
    this.grow(await this.ask('open', [module, file], [file]));
  }

  rest() {
    if (this.progress.done || this.resting) return;
    this.resting = true;
    this.line.run(() => this.ask('rest', [])).then(
      (count) => {
        this.forget();
        this.grow({ count, done: true, edition: this.progress.edition + 1 });
      },
      () => this.grow({ done: true, cut: true }),
    );
  }

  size(page: number): Promise<PageSize> {
    return this.ask('size', [page]);
  }

  async draw(page: number, canvas: HTMLCanvasElement, scale: number, signal: AbortSignal) {
    const picture = await this.line.run(() => this.ask('draw', [page, scale]), signal);
    show(picture, canvas, signal);
  }

  protected readRuns(page: number) {
    return this.ask('runs', [page]);
  }

  protected fontsIn(page: number) {
    return this.ask('fonts', [page]);
  }

  override outline() {
    return this.ask('outline', []);
  }

  /** 선으로 된 그림. 그림 안에 적힌 스크립트나 인터넷 주소는 `<img>`가 무시한다. */
  private async decode(drawing: number, file: Uint8Array<ArrayBuffer>, placement: Placement) {
    const url = URL.createObjectURL(new Blob([file], { type: 'image/svg+xml' }));
    let picture: ImageBitmap | null = null;
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      picture = await place(image, placement);
    } catch { /* 풀 수 없는 그림은 비워 둔다. */ } finally {
      URL.revokeObjectURL(url);
    }
    this.worker.postMessage({ drawing, picture } satisfies FromPage, picture ? [picture] : []);
  }

  private stop(error: unknown) {
    this.worker.terminate();
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }

  readonly close = () => this.stop(new DOMException('덮은 문서', 'AbortError'));
}
