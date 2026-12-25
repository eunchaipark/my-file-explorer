/** 글을 조각으로 내주는 엔진의 문서. 한 번 읽은 글을 찾기와 고르기에 함께 쓴다. */

import { isInstalled } from './fonts';
import { Line } from './line';
import { Growing, type Heading, type PageSize } from './paged';
import { coverWith, lettersOf, type Run } from './runs';

export abstract class Drawn extends Growing {
  /** 엔진에게는 한 번에 하나씩만 시킨다. 그래야 지나쳐 간 쪽을 그리느라 보고 있는 쪽이 늦어지지 않는다. */
  protected readonly line = new Line();
  private readonly runs = new Map<number, Promise<Run[]>>();
  private readonly fonts = new Set<string>();

  abstract size(page: number): Promise<PageSize>;
  protected abstract readRuns(page: number): Promise<Run[]>;
  protected abstract fontsIn(page: number): Promise<string[]>;

  /** 쪽을 새로 놓아 앞서 읽은 글이 달라졌을 수 있다. */
  protected forget() {
    this.runs.clear();
  }

  private read(page: number): Promise<Run[]> {
    let found = this.runs.get(page);
    if (!found) this.runs.set(page, (found = this.line.run(() => this.readRuns(page))));
    return found;
  }

  async letters(page: number) {
    const [runs, size] = await Promise.all([this.read(page), this.size(page)]);
    return lettersOf(runs, size);
  }

  async cover(page: number, layer: HTMLElement, signal: AbortSignal) {
    const [runs, size] = await Promise.all([this.read(page), this.size(page)]);
    signal.throwIfAborted();
    return coverWith(runs, size, layer);
  }

  async outline(): Promise<Heading[]> {
    return [];
  }

  async missingFonts(page: number) {
    const names = (await this.fontsIn(page)).filter((name) => !this.fonts.has(name));
    for (const name of names) this.fonts.add(name);
    const installed = await Promise.all(names.map(isInstalled));
    return names.filter((_, i) => !installed[i]);
  }
}
