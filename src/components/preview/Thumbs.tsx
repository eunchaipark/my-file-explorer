import { useEffect, useMemo, useRef, useState } from 'react';
import type { Heading, Paged, PageSize } from '../../lib/paged';
import { Segmented } from '../parts';
import { evenly, scrollToSee, useInView } from '../useInView';
import { useSize } from '../useSize';
import { grow, useScale } from '../../state/scale';

const WIDTH = 112;
/** 맨 위와 맨 아래에 비워 두는 자리 */
const EDGE = 12;
/** 그려 둔 축소판. 다시 올라가도 새로 그리지 않는다. */
const KEPT = 200;

interface Props {
  doc: Paged;
  count: number;
  edition: number;
  now: number;
  usual: PageSize;
  outline: Heading[];
  open: boolean;
  /** 쪽이나 슬라이드 */
  unit: string;
  onGo: (page: number) => void;
}

/** 왼쪽에 펴는 축소판. 목차가 있는 문서는 목차도 볼 수 있다. */
export function Thumbs({ outline, ...rest }: Props) {
  const { open, now, unit, onGo } = rest;
  const [tab, setTab] = useState<'pages' | 'outline'>('pages');
  // 접히는 동안에는 있던 것이 그대로 보여야 하고, 한 번도 펴지 않았으면 그리지 않는다.
  const [used, setUsed] = useState(open);
  if (open && !used) setUsed(true);
  return (
    <aside className="thumbs" aria-label="축소판" inert={!open}>
      {used && (
        <div className="thumbs-in">
          {outline.length > 0 && (
            <Segmented label="축소판과 목차" value={tab} options={[{ value: 'pages', label: unit }, { value: 'outline', label: '목차' }]} onChange={setTab} />
          )}
          {tab === 'outline' && outline.length > 0 ? <Outline headings={outline} now={now} onGo={onGo} /> : <Pictures {...rest} />}
        </div>
      )}
    </aside>
  );
}

function Pictures({ doc, count, edition, now, usual, open, unit, onGo }: Omit<Props, 'outline'>) {
  const box = useRef<HTMLDivElement>(null);
  const kept = useMemo(() => new Map<number, HTMLCanvasElement>(), [edition]);
  /** 문서를 보는 데 방해되지 않게 한 장씩 그린다. */
  const line = useRef(Promise.resolve());
  const scale = useScale((state) => state.value);
  const height = Math.round((WIDTH * usual.height) / usual.width);
  const each = height + grow(16, 20, scale);
  const starts = useMemo(() => evenly(count, each), [count, each]);
  const total = EDGE + starts.at(-1)! + EDGE;
  const room = useSize(box).height;
  const long = { starts, lead: EDGE, room, most: Math.max(total - room, 0) };
  const [[from, to], look] = useInView(long);
  // 문서를 넘기면 축소판도 따라간다.
  useEffect(() => {
    if (open && room) box.current!.scrollTop = scrollToSee(long, now, box.current!.scrollTop);
  }, [now, open, room > 0]);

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
    <div ref={box} className="thumbs-list" onScroll={({ currentTarget }) => look(currentTarget.scrollTop)}>
      <div style={{ height: total, position: 'relative' }}>
        {Array.from({ length: to - from }, (_, i) => from + i).map((page) => (
          <Thumb
            key={page} {...{ page, edition, height, draw, onGo }} y={EDGE + starts[page]!} now={page === now}
            label={unit === '쪽' ? `${page + 1}쪽` : `${unit} ${page + 1}`} hidden={doc.hidden?.(page)}
          />
        ))}
      </div>
    </div>
  );
}

interface ThumbProps {
  page: number;
  edition: number;
  label: string;
  hidden?: boolean;
  y: number;
  height: number;
  now: boolean;
  draw: (page: number, signal: AbortSignal) => Promise<HTMLCanvasElement>;
  onGo: (page: number) => void;
}

function Thumb({ page, edition, label, hidden, y, height, now, draw, onGo }: ThumbProps) {
  const paper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const stop = new AbortController();
    draw(page, stop.signal).then((canvas) => stop.signal.aborted || paper.current?.replaceChildren(canvas), () => {});
    return () => stop.abort();
  }, [edition]);
  return (
    <button
      type="button" className="thumb" tabIndex={now ? 0 : -1} aria-label={hidden ? `${label}, 숨김` : label} aria-current={now ? 'page' : undefined}
      style={{ top: y }} onClick={() => onGo(page)}
    >
      <span ref={paper} className="thumb-paper" data-hidden={hidden || undefined} style={{ width: WIDTH, height }} />
      <small>{page + 1}{hidden && ' · 숨김'}</small>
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
