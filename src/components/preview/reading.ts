/** 위에서 아래로 이어진 글을 읽는 보기가 함께 쓰는 것. 글자 크기, 찾기, 복사 */

import { useEffect, useLayoutEffect, useRef, useState, type UIEvent } from 'react';
import { clearFound, paintFound, TextMap } from '../../lib/highlight';
import { nextZoom } from '../../lib/preview';
import { fold, forms, occurrences } from '../../lib/search';
import { useAsViewer } from '../../state/preview';
import { notify } from '../../state/ui';

/** 글자 크기는 다음에 볼 때도 그대로다. */
let zoomed = 1;

/** `box`는 스크롤하는 요소, `page`는 글이 든 요소. 읽던 곳은 `place.at`에 적는다. 문서 전체에서 어디쯤인지를 0부터 1까지로 나타낸다. */
export function useReading(on: boolean, isRead: boolean, place: { at?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const [zoom, setZoom] = useState(zoomed);
  const change = (next: number) => {
    zoomed = next;
    setZoom(next);
  };
  // 크기를 바꾸어도 읽던 곳이 그대로 보인다.
  const kept = useRef(0);
  kept.current = place.at ?? 0;
  useLayoutEffect(() => {
    if (isRead) box.current!.scrollTop = kept.current * box.current!.scrollHeight;
  }, [zoom]);

  // ── 찾기
  const found = useRef<Range[] | null>(null);
  const show = (at: number) => {
    const now = found.current?.[at];
    if (!now) return;
    paintFound(found.current!, now);
    const [inner, outer] = [now.getBoundingClientRect(), box.current!.getBoundingClientRect()];
    if (inner.top < outer.top + 40 || inner.bottom > outer.bottom - 100) {
      box.current!.scrollBy({ top: inner.top - outer.top - outer.height / 2.5 });
    }
  };
  useEffect(() => () => {
    if (found.current) clearFound();
  }, []);

  const spin = useRef(0);
  useAsViewer(on && isRead, {
    scroller: () => box.current,
    zoom: (by) => change(by ? nextZoom(zoom, by, 3, 0.5) : 1),
    wheel: (event) => {
      spin.current += event.deltaY * (event.deltaMode ? 40 : 1);
      if (Math.abs(spin.current) < 50) return;
      change(nextZoom(zoom, spin.current < 0 ? 1 : -1, 3, 0.5));
      spin.current = 0;
    },
    finder: {
      find: (text, tell) => {
        const map = new TextMap(page.current!);
        const folded = fold(map.text);
        const hits = forms(text).flatMap((word) => occurrences(folded, word).map((at) => [at, at + word.length] as const)).sort((a, b) => a[0] - b[0]);
        const ranges = (found.current = hits.map(([from, to]) => map.range(from, to)));
        const top = box.current!.getBoundingClientRect().top;
        const nearest = Math.max(0, ranges.findIndex((range) => range.getBoundingClientRect().bottom > top));
        paintFound(ranges, null);
        show(nearest);
        tell({ count: ranges.length, at: nearest });
      },
      show,
      clear: () => {
        found.current = null;
        clearFound();
      },
    },
    copy: () => {
      const selection = getSelection();
      // 꾸민 모양까지 함께 복사해, 워드나 한글에 붙여 넣어도 제목과 목록이 남는다.
      return selection && !selection.isCollapsed && page.current!.contains(selection.anchorNode)
        ? () => document.execCommand('copy') && notify('복사했습니다') : null;
    },
    selectAll: () => getSelection()!.selectAllChildren(page.current!),
  });

  const onScroll = ({ currentTarget: { scrollTop, scrollHeight } }: UIEvent<HTMLElement>) => void (place.at = scrollTop / scrollHeight);
  return { box, page, zoom, onScroll };
}
