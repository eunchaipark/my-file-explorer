import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, useState } from 'react';
import type { Heading, Paged, PageSize } from '../../lib/paged';
import { Segmented } from '../parts';
import { grow, useScale } from '../../state/scale';

const WIDTH = 112;
/** 그려 둔 축소판. 다시 올라가도 새로 그리지 않는다. */
const KEPT = 200;

interface Props {
  doc: Paged;
  now: number;
  usual: PageSize;
  outline: Heading[];
  open: boolean;
  onGo: (page: number) => void;
}

/** 왼쪽에 펴는 축소판. 목차가 있는 문서는 목차도 볼 수 있다. */
export function Thumbs({ doc, now, usual, outline, open, onGo }: Props) {
  const [tab, setTab] = useState<'pages' | 'outline'>('pages');
  // 접히는 동안에는 있던 것이 그대로 보여야 하고, 한 번도 펴지 않았으면 그리지 않는다.
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  return (
    <aside className="thumbs" aria-label="축소판" inert={!open}>
      {used && (
        <div className="thumbs-in">
          {outline.length > 0 && (
            <Segmented label="축소판과 목차" value={tab} options={[{ value: 'pages', label: '쪽' }, { value: 'outline', label: '목차' }]} onChange={setTab} />
          )}
          {tab === 'outline' && outline.length > 0 ? <Outline headings={outline} now={now} onGo={onGo} /> : <Pictures {...{ doc, now, usual, open, onGo }} />}
        </div>
      )}
    </aside>
  );
}

function Pictures({ doc, now, usual, open, onGo }: Omit<Props, 'outline'>) {
  const box = useRef<HTMLDivElement>(null);
  const [kept] = useState(() => new Map<number, HTMLCanvasElement>());
  /** 문서를 보는 데 방해되지 않게 한 장씩 그린다. */
  const line = useRef(Promise.resolve());
  const scale = useScale((state) => state.value);
  const height = Math.round((WIDTH * usual.height) / usual.width);
  const list = useVirtualizer({
    count: doc.count, getScrollElement: () => box.current, estimateSize: () => height + grow(16, 20, scale), overscan: 3, paddingStart: 12, paddingEnd: 12,
  });
  useEffect(() => list.measure(), [height, scale]);
  // 문서를 넘기면 축소판도 따라간다.
  useEffect(() => {
    if (open) list.scrollToIndex(now, { align: 'auto' });
  }, [now, open]);

  const draw = (page: number, signal: AbortSignal) => {
    const ready = kept.get(page);
    if (ready) return Promise.resolve(ready);
    const work = line.current.then(async () => {
      signal.throwIfAborted();
      const canvas = document.createElement('canvas');
      const { width } = await doc.size(page);
      await doc.draw(page, canvas, (WIDTH / width) * window.devicePixelRatio, signal);
      kept.set(page, canvas);
      if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
      return canvas;
    });
    line.current = work.then(() => {}, () => {});
    return work;
  };
  return (
    <div ref={box} className="thumbs-list">
      <div style={{ height: list.getTotalSize(), position: 'relative' }}>
        {list.getVirtualItems().map(({ index, start }) => (
          <Thumb key={index} page={index} y={start} height={height} now={index === now} draw={draw} onGo={onGo} />
        ))}
      </div>
    </div>
  );
}

interface ThumbProps {
  page: number;
  y: number;
  height: number;
  now: boolean;
  draw: (page: number, signal: AbortSignal) => Promise<HTMLCanvasElement>;
  onGo: (page: number) => void;
}

function Thumb({ page, y, height, now, draw, onGo }: ThumbProps) {
  const paper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const stop = new AbortController();
    draw(page, stop.signal).then((canvas) => stop.signal.aborted || paper.current!.replaceChildren(canvas), () => {});
    return () => stop.abort();
  }, []);
  return (
    <button
      type="button" className="thumb" tabIndex={now ? 0 : -1} aria-label={`${page + 1}쪽`} aria-current={now ? 'page' : undefined}
      style={{ transform: `translateY(${y}px)` }} onClick={() => onGo(page)}
    >
      <span ref={paper} className="thumb-paper" style={{ width: WIDTH, height }} />
      <small>{page + 1}</small>
    </button>
  );
}

function Outline({ headings, now, onGo }: { headings: Heading[]; now: number; onGo: (page: number) => void }) {
  const current = headings.findLastIndex(({ page }) => page !== null && page <= now);
  return (
    <div className="thumbs-list" role="list">
      {headings.map(({ title, depth, page }, i) => (
        <button
          key={i} type="button" className="outline" data-tip={title} disabled={page === null} aria-current={i === current || undefined}
          style={{ '--depth': Math.min(depth, 4) } as React.CSSProperties} onClick={() => onGo(page!)}
        >
          <span className="cut">{title}</span>
        </button>
      ))}
    </div>
  );
}
