/** 한 번에 하나씩만 하는 일의 줄. 차례가 오기 전에 그만둔 일은 시작하지 않는다. */
export class Line {
  private last: Promise<unknown> = Promise.resolve();

  run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const turn = this.last.then(() => {
      signal?.throwIfAborted();
      return work();
    });
    this.last = turn.catch(() => {});
    return turn;
  }
}
