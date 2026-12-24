/** 화면의 글을 하나로 이어 놓고 찾은 곳을 칠한다. 문서의 구조는 건드리지 않는다. */

const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, dt, dd, summary, div';

/** 여러 요소에 나뉘어 있는 글. 문단이 바뀌는 곳에는 줄바꿈을 넣어, 두 문단에 걸친 것을 찾지 않게 한다. */
export class TextMap {
  readonly text: string;
  private readonly nodes: Text[] = [];
  private readonly starts: number[] = [];

  constructor(root: Element) {
    let text = '';
    let last: Element | null = null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const block = node.parentElement!.closest(BLOCK);
      if (last && block !== last) text += '\n';
      last = block;
      this.nodes.push(node);
      this.starts.push(text.length);
      text += node.data;
    }
    this.text = text;
  }

  range(from: number, to: number): Range {
    const range = document.createRange();
    const at = (place: number, end: boolean): [Text, number] => {
      let low = 0;
      let high = this.starts.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (end ? this.starts[middle]! < place : this.starts[middle]! <= place) low = middle;
        else high = middle - 1;
      }
      const node = this.nodes[low]!;
      return [node, Math.min(place - this.starts[low]!, node.length)];
    };
    range.setStart(...at(from, false));
    range.setEnd(...at(to, true));
    return range;
  }
}

/** 찾은 곳은 `found`, 그 가운데 지금 보고 있는 것은 `found-now`로 칠한다. */
export function paintFound(ranges: Range[], now: Range | null) {
  CSS.highlights.set('found', new Highlight(...ranges));
  if (now) {
    const one = new Highlight(now);
    one.priority = 1;
    CSS.highlights.set('found-now', one);
  } else CSS.highlights.delete('found-now');
}

export function clearFound() {
  CSS.highlights.delete('found');
  CSS.highlights.delete('found-now');
}
