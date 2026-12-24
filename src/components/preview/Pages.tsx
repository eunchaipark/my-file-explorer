import { ChevronLeft, ChevronRight, Minus, PanelLeft, Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { copyText } from '../../actions';
import { count as grouped } from '../../lib/format';
import { glide, heading, keepAt, stopGlide } from '../../lib/glide';
import { clearFound, paintFound } from '../../lib/highlight';
import { menu } from '../../lib/menu';
import { patternOf, pieceAt, searchPage, type Heading, type Letters, type Paged, type PageSize } from '../../lib/paged';
import { nextZoom } from '../../lib/preview';
import { placeIn, useAsViewer, type Hits } from '../../state/preview';
import { focusList } from '../../state/shown';
import { notify, openMenu } from '../../state/ui';
import { IconButton } from '../parts';
import { useSize } from '../useSize';
import { Pill } from './Pill';
import { Thumbs } from './Thumbs';

/** 종이 둘레와 종이 사이에 두는 자리 */
const EDGE = 24;
const GAP = 16;
/** 아래에 뜬 도구막대에 마지막 쪽이 가리지 않게 두는 자리 */
const UNDER = 72;
/** 넓은 창에서도 글이 지나치게 커지지 않게, 너비에 맞출 때는 종이의 실제 크기까지만 키운다. */
const WIDEST = 1;
const [LEAST, MOST] = [0.25, 5];
/** 캔버스 하나가 가질 수 있는 픽셀 수. 이보다 크게 확대하면 조금 흐리게 그린다. */
const PIXELS = 2 ** 24;

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const inside = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

interface Place {
  page: number;
  /** 그 쪽에서 얼마나 내려왔는지. 0부터 1까지 */
  down: number;
  /** 없으면 너비에 맞춘다. */
  zoom: number | null;
}

/** 확대해도 제자리에 있어야 할 곳. 쪽의 어디가 화면의 (x, y)에 있는지 */
interface Anchor {
  page: number;
  across: number;
  down: number;
  x: number;
  y: number;
}

interface Hit {
  page: number;
  from: number;
  to: number;
}

/** 축소판을 펴 둔 것은 다음에 볼 때도 그대로다. */
let withThumbs = false;

interface Props {
  doc: Paged;
  path: string;
  on: boolean;
  onReady: () => void;
}

/** 쪽으로 나뉜 문서. 보이는 쪽만 그리고, 확대하는 동안에는 그려 둔 것을 늘려 보이다가 멈추면 다시 그린다. */
export function Pages({ doc, path, on, onReady }: Props) {
  const { count } = doc;
  const [place] = useState(() => placeIn<Place>(path));
  const box = useRef<HTMLDivElement>(null);
  const room = useSize(box);
  const [thumbs, setThumbs] = useState(withThumbs);
  const [outline, setOutline] = useState<Heading[]>([]);

  // ── 크기와 자리
  /** 아직 재지 않은 쪽은 처음 잰 쪽과 같다고 보고, 가까이 오면 재서 고친다. */
  const [sizes, setSizes] = useState<ReadonlyMap<number, PageSize>>(new Map());
  const usual = sizes.values().next().value ?? { width: 794, height: 1123 };
  const sizeOf = (page: number) => sizes.get(page) ?? usual;
  const widest = useMemo(() => Math.max(...[...sizes.values()].map((size) => size.width), 1), [sizes]);

  const [zoom, setZoom] = useState<number | null>(place.zoom ?? null);
  /** 단계를 바꿀 때 그 사이를 지나가는 배율 */
  const [passing, setPassing] = useState<number | null>(null);
  const fit = inside((room.width - EDGE * 2) / widest, 0.1, WIDEST);
  const scale = passing ?? zoom ?? fit;
  place.zoom = zoom;

  const layout = useMemo(() => {
    const tops = new Float64Array(count + 1);
    let y = EDGE;
    for (let page = 0; page < count; page++) {
      tops[page] = y;
      y += Math.round((sizes.get(page) ?? usual).height * scale) + GAP;
    }
    tops[count] = y - GAP + UNDER;
    return { tops, tall: tops[count]!, wide: Math.max(room.width, Math.round(widest * scale) + EDGE * 2) };
  }, [sizes, scale, room.width, count]);
  /** `y`에 있는 쪽 */
  const pageAt = (y: number) => {
    let [low, high] = [0, count - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (layout.tops[middle]! <= y) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  const [seen, setSeen] = useState({ from: 0, to: -1, now: place.page ?? 0 });
  // 처음 보는 문서는 종이 위의 여백부터 보인다.
  const anchor = useRef<Anchor>({ page: inside(place.page ?? 0, 0, count - 1), across: 0.5, down: place.down ?? 0, x: 0, y: place.page === undefined ? EDGE : 0 });
  /** 배율을 바꾸는 동안 붙잡고 있는 곳. 그동안은 스크롤이 바뀌어도 새로 잡지 않는다. */
  const held = useRef(false);

  const anchorAt = (x: number, y: number): Anchor => {
    const { scrollTop, scrollLeft } = box.current!;
    const page = pageAt(scrollTop + y);
    const { width, height } = sizeOf(page);
    return {
      page, x, y, down: (scrollTop + y - layout.tops[page]!) / (height * scale),
      across: (scrollLeft + x - (layout.wide - width * scale) / 2) / (width * scale),
    };
  };
  /** `top`까지 스크롤했을 때 보고 있는 쪽 */
  const pageOver = (top: number) => {
    const { scrollHeight, clientHeight } = box.current!;
    return top > 0 && top >= scrollHeight - clientHeight - 2 ? count - 1 : pageAt(top + clientHeight * 0.4);
  };
  const look = () => {
    const { scrollTop, clientHeight } = box.current!;
    const next = {
      from: Math.max(0, pageAt(scrollTop - clientHeight / 2) - 1), to: Math.min(count - 1, pageAt(scrollTop + clientHeight * 1.5) + 1), now: pageOver(scrollTop),
    };
    setSeen((old) => (old.from === next.from && old.to === next.to && old.now === next.now ? old : next));
    if (!held.current) {
      anchor.current = anchorAt(room.width / 2, 0);
      place.page = anchor.current.page;
      place.down = anchor.current.down;
    }
  };

  // 창이나 배율, 쪽의 크기가 바뀌어도 보던 곳이 제자리에 있다.
  useLayoutEffect(() => {
    if (!sizes.size || !room.width) return;
    const { page, across, down, x, y } = anchor.current;
    const { width, height } = sizeOf(page);
    keepAt(box.current!, (layout.wide - width * scale) / 2 + across * width * scale - x, layout.tops[page]! + down * height * scale - y);
    look();
  }, [layout, room.height]);

  useEffect(() => {
    let live = true;
    const wanted = sizes.size ? Array.from({ length: seen.to - seen.from + 1 }, (_, i) => seen.from + i) : [anchor.current.page];
    const missing = wanted.filter((page) => !sizes.has(page));
    if (!missing.length) return;
    void Promise.all(missing.map((page) => doc.size(page).then((size) => [page, size] as const, () => null))).then((found) => {
      const measured = found.filter((one) => one !== null);
      if (live && measured.length) setSizes((old) => new Map([...old, ...measured]));
      else if (live && !sizes.size) setSizes(new Map([[0, usual]]));
    });
    return () => void (live = false);
  }, [seen.from, seen.to, sizes]);

  // ── 확대와 축소
  /** 다시 그릴 배율. 움직이는 동안에는 바꾸지 않는다. */
  const [sharp, setSharp] = useState(0);
  useEffect(() => {
    if (!sizes.size || !room.width) return;
    if (!sharp) return setSharp(scale);
    const timer = setTimeout(() => setSharp(scale), 120);
    return () => clearTimeout(timer);
  }, [scale, sizes.size > 0, room.width > 0]);

  const gliding = useRef(0);
  const zoomTo = (target: number | null, at = { x: room.width / 2, y: room.height / 3 }) => {
    cancelAnimationFrame(gliding.current);
    stopGlide(box.current!);
    const from = scale;
    const to = target ?? fit;
    held.current = true;
    anchor.current = anchorAt(at.x, at.y);
    const begun = performance.now();
    const glide = () => {
      const t = still() ? 1 : Math.min(1, (performance.now() - begun) / 180);
      const eased = 1 - (1 - t) ** 3;
      if (t < 1) {
        setPassing(from * (to / from) ** eased);
        gliding.current = requestAnimationFrame(glide);
        return;
      }
      setPassing(null);
      setZoom(target);
      requestAnimationFrame(() => (held.current = false));
    };
    glide();
  };
  useEffect(() => () => cancelAnimationFrame(gliding.current), []);
  const wheel = (event: WheelEvent) => {
    const at = box.current!.getBoundingClientRect();
    cancelAnimationFrame(gliding.current);
    held.current = true;
    anchor.current = anchorAt(event.clientX - at.left, event.clientY - at.top);
    setPassing(null);
    setZoom(inside(scale * Math.exp(-event.deltaY * (event.deltaMode ? 0.06 : 0.002)), LEAST, MOST));
    requestAnimationFrame(() => (held.current = false));
  };

  // ── 쪽 넘기기
  const go = (page: number, down = 0) =>
    glide(box.current!, page === 0 && !down ? 0 : layout.tops[page]! - GAP / 2 + down * sizeOf(page).height * scale);
  /** 앞이나 뒤 쪽으로. 미끄러져 가는 중에 또 누르면 가려던 쪽에서부터 센다. */
  const turn = (by: 1 | -1) => go(inside(pageOver(heading(box.current!)) + by, 0, count - 1));

  // ── 찾기
  const layers = useRef(new Map<number, HTMLElement[]>());
  const texts = useRef(new Map<number, Letters>());
  const hits = useRef<{ pages: Map<number, Hit[]>; now: Hit | null }>({ pages: new Map(), now: null });
  const painted = useRef(false);
  /** 화면에 있는 쪽에서 찾은 곳만 칠한다. */
  const repaint = useCallback(() => {
    const { pages, now } = hits.current;
    if (!pages.size) {
      if (painted.current) clearFound();
      painted.current = false;
      return;
    }
    const ranges: Range[] = [];
    let current: Range | null = null;
    for (const [page, spans] of layers.current) {
      const letters = texts.current.get(page);
      for (const hit of (letters && pages.get(page)) ?? []) {
        const range = rangeOf(hit, letters!, spans);
        if (!range) continue;
        ranges.push(range);
        if (hit === now) current = range;
      }
    }
    paintFound(ranges, current);
    painted.current = true;
  }, []);
  const covered = useCallback((page: number, spans: HTMLElement[] | null) => {
    if (spans) layers.current.set(page, spans);
    else layers.current.delete(page);
    if (hits.current.pages.size) repaint();
  }, []);
  useEffect(() => () => {
    scan.current.stopped = true;
    if (painted.current) clearFound();
  }, []);

  const show = (hit: Hit) => {
    hits.current.now = hit;
    const letters = texts.current.get(hit.page)!;
    const y = layout.tops[hit.page]! + letters.tops[pieceAt(letters.starts, hit.from)]! * sizeOf(hit.page).height * scale;
    const { scrollTop, clientHeight } = box.current!;
    if (y < scrollTop + 48 || y > scrollTop + clientHeight - 120) box.current!.scrollTo({ top: y - clientHeight * 0.4, behavior: 'instant' });
    repaint();
  };
  const inOrder = () => [...hits.current.pages].sort(([a], [b]) => a - b).flatMap(([, list]) => list);
  const scan = useRef({ stopped: false });
  const find = async (text: string, tell: (hits: Hits) => void) => {
    scan.current.stopped = true;
    const run = (scan.current = { stopped: false });
    const pattern = patternOf(text)!;
    const start = hits.current.now?.page ?? seen.now;
    hits.current = { pages: new Map(), now: null };
    // 보던 쪽부터 찾기 시작해, 앞쪽을 다 읽기 전에도 가까운 것이 먼저 나온다.
    for (let i = 0; i < count; i++) {
      const page = (start + i) % count;
      const letters = texts.current.get(page) ?? await doc.letters(page).catch((): Letters => ({ text: '', starts: [], tops: [] }));
      if (run.stopped) return;
      texts.current.set(page, letters);
      const got = searchPage(letters, pattern).map(([from, to]) => ({ page, from, to }));
      if (got.length) hits.current.pages.set(page, got);
      if (got.length && !hits.current.now) latest.current.show(got[0]!);
      if (i === count - 1 || i % 25 === 24 || (got.length > 0 && i < 25)) {
        const all = inOrder();
        tell({ count: all.length, at: Math.max(0, all.indexOf(hits.current.now!)) });
        repaint();
      }
    }
  };
  const latest = useRef({ show });
  latest.current = { show };

  // ── 고르고 복사하기
  /** 모두 골랐는지. 화면에 없는 쪽의 글까지 복사해야 한다. */
  const everything = useRef(false);
  useSelecting(box, () => (everything.current = false));
  const copyAll = async () => {
    const pages: string[] = [];
    for (let page = 0; page < count; page++) pages.push((await doc.letters(page).catch(() => null))?.text ?? '');
    void copyText(clean(pages.join('\n\n')), '문서의 글을 모두 복사했습니다');
  };

  useAsViewer(on && sizes.size > 0, {
    scroller: () => box.current,
    zoom: (by) => zoomTo(by ? nextZoom(scale, by, MOST, LEAST) : null),
    wheel,
    finder: {
      find: (text, tell) => void find(text, tell),
      show: (at) => {
        const hit = inOrder()[at];
        if (hit) show(hit);
      },
      clear: () => {
        scan.current.stopped = true;
        hits.current = { pages: new Map(), now: null };
        repaint();
      },
    },
    copy: () => {
      if (everything.current) return () => void copyAll();
      const selection = getSelection();
      const text = selection && box.current!.contains(selection.anchorNode) ? clean(selection.toString()) : '';
      return text ? () => void copyText(text, '복사했습니다') : null;
    },
    selectAll: () => {
      getSelection()!.selectAllChildren(box.current!);
      everything.current = true;
    },
  });

  // ── 처음 보일 때
  const ready = useRef(false);
  const drawn = useCallback((page: number) => {
    if (!ready.current && page === anchor.current.page) {
      ready.current = true;
      onReady();
    }
    void doc.missingFonts(page).then((names) => {
      if (!names.length || told.current || !live.current) return;
      told.current = notify(`‘${names[0]}’${names.length > 1 ? ` 외 ${names.length - 1}개` : ''} 글꼴이 없어 모양이 다를 수 있습니다`);
    }, () => {});
  }, []);
  /** 글꼴이 없다고 알린 말을 거두는 것. 다른 파일을 보는데 그 말이 남아 있으면 헷갈린다. */
  const told = useRef<() => void>(undefined);
  const live = useRef(true);
  useEffect(() => {
    void doc.outline().then((found) => live.current && setOutline(found), () => {});
    return () => {
      live.current = false;
      told.current?.();
    };
  }, []);

  const pages = seen.to < 0 ? [] : Array.from({ length: seen.to - seen.from + 1 }, (_, i) => seen.from + i);
  return (
    <>
      <div className="pages" data-thumbs={thumbs || undefined}>
        <Thumbs doc={doc} now={seen.now} usual={usual} outline={outline} open={thumbs} onGo={go} />
        <div ref={box} className="paper-room" onScroll={look}>
          <div className="papers" style={{ width: layout.wide, height: layout.tall }}>
            {sizes.size > 0 && sharp > 0 && pages.map((page) => {
              const { width, height } = sizeOf(page);
              return (
                <Paper
                  key={page} doc={doc} page={page} scale={scale} sharp={sharp} width={Math.round(width * scale)} height={Math.round(height * scale)}
                  dots={width * height} left={Math.round((layout.wide - width * scale) / 2)} top={layout.tops[page]!} onDrawn={drawn} onCovered={covered}
                />
              );
            })}
          </div>
        </div>
      </div>
      {on && sizes.size > 0 && (
        <Pill label="쪽과 배율">
          <IconButton
            icon={PanelLeft} label={thumbs ? '축소판 접기' : '축소판 펴기'} aria-pressed={thumbs}
            onClick={() => {
              withThumbs = !thumbs;
              setThumbs(withThumbs);
            }}
          />
          <hr />
          <IconButton icon={ChevronLeft} label="이전 쪽" disabled={seen.now === 0} onClick={() => turn(-1)} />
          <PageField page={seen.now} count={count} onGo={go} />
          <IconButton icon={ChevronRight} label="다음 쪽" disabled={seen.now === count - 1} onClick={() => turn(1)} />
          <hr />
          <IconButton icon={Minus} label="축소" keys="−" disabled={scale <= LEAST} onClick={() => zoomTo(nextZoom(scale, -1, MOST, LEAST))} />
          <button
            type="button" className="pill-label" aria-haspopup="menu"
            onClick={(event) => {
              const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
              openMenu({ x, y, width, height }, menu(
                { label: '너비에 맞춤', checked: zoom === null, keys: 'Ctrl+0', run: () => zoomTo(null) },
                '-',
                ...[0.5, 0.75, 1, 1.25, 1.5, 2].map((one) => ({ label: `${one * 100}%`, checked: zoom === one, run: () => zoomTo(one) })),
              ));
            }}
          >
            {zoom === null && passing === null ? '너비에 맞춤' : `${Math.round(scale * 100)}%`}
          </button>
          <IconButton icon={Plus} label="확대" keys="+" disabled={scale >= MOST} onClick={() => zoomTo(nextZoom(scale, 1, MOST, LEAST))} />
        </Pill>
      )}
    </>
  );
}

const clean = (text: string) => text.replaceAll('\0', '').normalize('NFC').trim();

/** 찾은 곳을 화면의 글자로. 투명한 글이 아직 없으면 null */
function rangeOf({ from, to }: Hit, { starts }: Letters, spans: HTMLElement[]): Range | null {
  const [first, last] = [pieceAt(starts, from), pieceAt(starts, to - 1)];
  const [begin, end] = [spans[first]?.firstChild, spans[last]?.firstChild];
  if (!(begin instanceof Text) || !(end instanceof Text) || !begin.isConnected) return null;
  const range = document.createRange();
  range.setStart(begin, Math.min(from - starts[first]!, begin.length));
  range.setEnd(end, Math.min(to - starts[last]!, end.length));
  return range;
}

/** 글자 사이의 빈 곳을 지나며 끌어도 고른 것이 튀지 않게 한다. `onPress`는 새로 고르기 시작할 때 부른다. */
function useSelecting(box: RefObject<HTMLElement | null>, onPress: () => void) {
  useEffect(() => {
    const layers = () => box.current?.querySelectorAll('.textLayer') ?? [];
    let pressed = false;
    const press = (event: globalThis.PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element) || !box.current?.contains(event.target)) return;
      pressed = true;
      onPress();
      event.target.closest('.textLayer')?.classList.add('selecting');
    };
    const release = () => {
      pressed = false;
      for (const layer of layers()) layer.classList.remove('selecting');
    };
    const change = () => {
      const selection = getSelection();
      if (!pressed || !selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      for (const layer of layers()) layer.classList.toggle('selecting', range.intersectsNode(layer));
    };
    document.addEventListener('pointerdown', press);
    document.addEventListener('selectionchange', change);
    for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, release);
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('selectionchange', change);
      for (const type of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(type, release);
    };
  }, []);
}

interface PaperProps {
  doc: Paged;
  page: number;
  scale: number;
  sharp: number;
  width: number;
  height: number;
  /** 100%일 때의 픽셀 수 */
  dots: number;
  left: number;
  top: number;
  onDrawn: (page: number) => void;
  onCovered: (page: number, spans: HTMLElement[] | null) => void;
}

/** 종이 한 장. 그림 위에 투명한 글이 덮여 있다. */
const Paper = memo(function Paper({ doc, page, scale, sharp, width, height, dots, left, top, onDrawn, onCovered }: PaperProps) {
  const picture = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const stop = new AbortController();
    const canvas = document.createElement('canvas');
    const fine = Math.min(window.devicePixelRatio, Math.sqrt(PIXELS / dots) / sharp);
    doc.draw(page, canvas, sharp * fine, stop.signal).then(() => {
      if (stop.signal.aborted) return;
      const place = picture.current!;
      if (place.firstChild) place.dataset.again = '';
      place.replaceChildren(canvas);
      setDrawn(true);
      onDrawn(page);
    }, () => {
      if (stop.signal.aborted) return;
      setBroken(true);
      onDrawn(page);
    });
    return () => stop.abort();
  }, [sharp]);

  // 글은 그림이 나온 다음에 덮는다.
  useEffect(() => {
    if (!drawn) return;
    const stop = new AbortController();
    const element = layer.current!;
    doc.cover(page, element, stop.signal).then((spans) => {
      if (stop.signal.aborted) return;
      element.append(Object.assign(document.createElement('div'), { className: 'endOfContent' }));
      onCovered(page, spans);
    }, () => {});
    return () => {
      stop.abort();
      onCovered(page, null);
    };
  }, [drawn]);

  return (
    <div className="paper" style={{ width, height, transform: `translate(${left}px, ${top}px)`, '--scale': scale } as CSSProperties} aria-label={`${page + 1}쪽`}>
      <div ref={picture} className="paper-picture" />
      {broken && !drawn && <p className="paper-broken">이 쪽은 보여 줄 수 없습니다</p>}
      <div ref={layer} className="textLayer" />
    </div>
  );
});

/** 지금 쪽. 번호를 치고 Enter를 누르면 그 쪽으로 간다. */
function PageField({ page, count, onGo }: { page: number; count: number; onGo: (page: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <span className="pill-page">
      <input
        className="pill-input" inputMode="numeric" aria-label="쪽 번호" value={text ?? String(page + 1)} style={{ width: `${String(count).length + 1.4}ch` }}
        onFocus={(event) => {
          setText(String(page + 1));
          event.currentTarget.select();
        }}
        onChange={(event) => setText(event.target.value.replace(/\D/g, ''))}
        onBlur={() => setText(null)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          if (event.key === 'Enter' && Number(text) > 0) onGo(Math.min(Number(text), count) - 1);
          focusList();
        }}
      />
      {`/ ${grouped(count)}`}
    </span>
  );
}
