import { ChevronLeft, ChevronRight, NotebookText, PanelLeft } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { copyText } from '../../actions';
import { count as grouped } from '../../lib/format';
import { glide, heading, keepAt, stopGlide } from '../../lib/glide';
import { clearFound, paintFound } from '../../lib/highlight';
import { still } from '../../lib/motion';
import { patternOf, pieceAt, reaching, searchPage, type Heading, type Letters, type Paged, type PageSize } from '../../lib/paged';
import { nextZoom } from '../../lib/preview';
import { placeIn, useAsViewer, type Hits } from '../../state/preview';
import { grow, useScale } from '../../state/scale';
import { focusList } from '../../state/shown';
import { notify } from '../../state/ui';
import { useLift } from '../Dock';
import { IconButton } from '../parts';
import { useSize } from '../useSize';
import { Paper, useSelecting } from './Paper';
import { Pill, Zooms } from './Pill';
import { Thumbs } from './Thumbs';
import { tellMissing } from './viewer';

/** 종이 둘레와 종이 사이에 두는 자리 */
const EDGE = 24;
const GAP = 16;
/** 아래에 뜬 도구막대에 마지막 쪽이 가리지 않게 두는 자리 */
const UNDER = 72;
/** 넓은 창에서도 글이 지나치게 커지지 않게, 너비에 맞출 때는 종이의 실제 크기까지만 키운다. */
const WIDEST = 1;
const [LEAST, MOST] = [0.25, 5];

const inside = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

export interface Place {
  page: number;
  /** 그 쪽에서 얼마나 내려왔는지. 0부터 1까지 */
  down: number;
  /** 없으면 너비에 맞춘다. */
  zoom: number | null;
  /** 화면에 걸쳐 있거나 바로 아래에 있던 쪽 가운데 마지막 */
  last: number;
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

/** 축소판과 노트를 펴 둔 것은 다음에 볼 때도 그대로다. 슬라이드는 축소판을 펴 둔 채로 시작한다. */
const unfolded = { thumbs: { pages: false, slides: true }, notes: false };

interface Props {
  doc: Paged;
  path: string;
  on: boolean;
  /** 한 장을 화면에 꽉 채워 놓고 한 장씩 넘겨 볼 것인지 */
  slides: boolean;
  onReady: () => void;
}

/** 쪽으로 나뉜 문서. 보이는 쪽만 그리고, 확대하는 동안에는 그려 둔 것을 늘려 보이다가 멈추면 다시 그린다. */
export function Pages({ doc, path, on, slides, onReady }: Props) {
  const { count, done, edition, cut } = useSyncExternalStore(doc.watch, () => doc.progress);
  const shape = slides ? 'slides' : 'pages';
  const unit = slides ? '슬라이드' : '쪽';
  const [place] = useState(() => placeIn<Place>(path));
  const box = useRef<HTMLDivElement>(null);
  const room = useSize(box);
  const [thumbs, setThumbs] = useState(unfolded.thumbs[shape]);
  const [noted, setNoted] = useState(unfolded.notes);
  const notes = Boolean(doc.notes) && noted;
  const notesTall = grow(40, 104, useScale((state) => state.value));
  useLift(on && notes ? notesTall : 0);
  const [outline, setOutline] = useState<Heading[]>([]);

  // ── 크기와 자리
  /** 아직 재지 않은 쪽은 처음 잰 쪽과 같다고 보고, 가까이 오면 재서 고친다. */
  const [sizes, setSizes] = useState<ReadonlyMap<number, PageSize>>(new Map());
  const usual = sizes.values().next().value ?? { width: 794, height: 1123 };
  const sizeOf = (page: number) => sizes.get(page) ?? usual;
  const [widest, tallest] = useMemo(() => {
    const known = [...sizes.values()];
    return [Math.max(...known.map((size) => size.width), 1), Math.max(...known.map((size) => size.height), 1)];
  }, [sizes]);

  const [zoom, setZoom] = useState<number | null>(place.zoom ?? null);
  /** 단계를 바꿀 때 그 사이를 지나가는 배율 */
  const [passing, setPassing] = useState<number | null>(null);
  const across = (room.width - EDGE * 2) / widest;
  const fit = slides ? inside(Math.min(across, (room.height - EDGE - UNDER) / tallest), 0.05, MOST) : inside(across, 0.1, WIDEST);
  const scale = passing ?? zoom ?? fit;
  /** 슬라이드 한 장이 화면에 꽉 차 있는지. 그때는 스크롤하지 않고 한 장씩 넘긴다. */
  const whole = slides && zoom === null && passing === null;
  place.zoom = zoom;

  const layout = useMemo(() => {
    /** 쪽마다 차지하는 자리가 시작하는 곳. 마지막은 전체 높이다. */
    const starts = new Float64Array(count + 1);
    /** 그 안에서 종이가 놓이는 곳 */
    const tops = slides ? new Float64Array(count) : starts;
    let y = slides ? 0 : EDGE;
    for (let page = 0; page < count; page++) {
      const tall = Math.round((sizes.get(page) ?? usual).height * scale);
      starts[page] = y;
      // 슬라이드는 한 장이 화면 하나를 차지하고, 도구막대 위의 빈 곳 가운데에 놓인다.
      const slot = slides ? Math.max(room.height, EDGE + tall + UNDER) : tall + GAP;
      if (slides) tops[page] = y + Math.round((slot + EDGE - UNDER - tall) / 2);
      y += slot;
    }
    starts[count] = slides ? y : y - GAP + UNDER;
    return { starts, tops, wide: Math.max(room.width, Math.round(widest * scale) + EDGE * 2) };
  }, [sizes, scale, room.width, slides && room.height, count]);
  /** `y`에 있는 쪽 */
  const pageAt = (y: number) => {
    let [low, high] = [0, count - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (layout.starts[middle]! <= y) low = middle;
      else high = middle - 1;
    }
    return low;
  };

  const [seen, setSeen] = useState({ from: 0, to: -1, now: place.page ?? 0 });
  // 처음 보는 문서는 종이 위의 여백부터 보인다.
  const anchor = useRef<Anchor>({ page: inside(place.page ?? 0, 0, count - 1), across: 0.5, down: place.down ?? 0, x: 0, y: place.page === undefined ? EDGE : 0 });
  /** 배율을 바꾸는 동안 붙잡고 있는 곳. 그동안은 스크롤이 바뀌어도 새로 잡지 않는다. */
  const held = useRef(false);
  /** 보고 있거나, 미끄러져 가고 있는 쪽 */
  const aim = useRef(anchor.current.page);

  const anchorAt = (x: number, y: number, scrollTop = box.current!.scrollTop): Anchor => {
    const { scrollLeft } = box.current!;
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
    const goal = heading(box.current!);
    const lastBelow = (top: number) => Math.min(count - 1, pageAt(top + clientHeight * 1.5) + 1);
    const next = { from: Math.max(0, pageAt(scrollTop - clientHeight / 2) - 1), to: lastBelow(scrollTop), now: pageOver(scrollTop) };
    setSeen((old) => (old.from === next.from && old.to === next.to && old.now === next.now ? old : next));
    if (goal === scrollTop) aim.current = next.now;
    if (held.current) return;
    anchor.current = anchorAt(room.width / 2, 0);
    // 미끄러져 가는 중에 덮어도, 다음에는 가려던 곳에서 시작한다.
    const { page, down } = anchorAt(0, 0, goal);
    Object.assign(place, { page: whole ? aim.current : page, down, last: lastBelow(goal) } satisfies Partial<Place>);
  };

  // 창이나 배율, 쪽의 크기가 바뀌어도 보던 곳이 제자리에 있다.
  useLayoutEffect(() => {
    if (!sizes.size || !room.width) return;
    const element = box.current!;
    if (whole) {
      const top = layout.starts[Math.min(aim.current, count - 1)]!;
      // 이미 그리로 가고 있으면 마저 가게 둔다.
      if (Math.abs(heading(element) - top) >= 1) {
        stopGlide(element);
        element.scrollTo({ top, left: 0, behavior: 'instant' });
      }
    } else {
      const { across, down, x, y } = anchor.current;
      const page = Math.min(anchor.current.page, count - 1);
      const { width, height } = sizeOf(page);
      keepAt(element, (layout.wide - width * scale) / 2 + across * width * scale - x, layout.tops[page]! + down * height * scale - y);
    }
    look();
  }, [layout, room.height, whole]);

  /** 쪽의 크기를 몇 번째 판에서 쟀는지 */
  const measuredIn = useRef(edition);
  useEffect(() => {
    let live = true;
    const wanted = sizes.size ? Array.from({ length: seen.to - seen.from + 1 }, (_, i) => seen.from + i) : [anchor.current.page];
    const stale = measuredIn.current !== edition;
    const missing = (stale ? [...new Set([...sizes.keys(), ...wanted])] : wanted.filter((page) => !sizes.has(page))).filter((page) => page < count);
    if (!missing.length) return;
    void Promise.all(missing.map((page) => doc.size(page).then((size) => [page, size] as const, () => null))).then((found) => {
      const measured = found.filter((one) => one !== null);
      if (!live) return;
      measuredIn.current = edition;
      if (measured.length) setSizes((old) => new Map([...(stale ? [] : old), ...measured]));
      else if (!sizes.size) setSizes(new Map([[0, usual]]));
    });
    return () => void (live = false);
  }, [seen.from, seen.to, sizes, edition, count]);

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
  const go = (page: number) => {
    aim.current = page;
    glide(box.current!, slides ? layout.starts[page]! : page === 0 ? 0 : layout.tops[page]! - GAP / 2);
  };
  /** 앞이나 뒤 쪽으로. 미끄러져 가는 중에 또 누르면 가려던 쪽에서부터 센다. */
  const turn = (by: 1 | -1) => go(inside((slides ? aim.current : pageOver(heading(box.current!))) + by, 0, count - 1));

  /** 슬라이드가 꽉 차 있을 때의 휠. 한 칸에 한 장씩 넘기고, 잘게 끊겨 오는 터치패드는 모아서 센다. */
  const roll = (event: WheelEvent) => {
    if (!whole || event.ctrlKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const now = rolled.current;
    const since = event.timeStamp - now.at;
    if (since > 200 || event.deltaY * now.sum < 0) now.sum = 0;
    now.sum += event.deltaY * [1, 40, 400][event.deltaMode]!;
    now.at = event.timeStamp;
    if (Math.abs(now.sum) < (since < 40 ? 240 : 30) || event.timeStamp - now.turned < 160) return;
    turn(now.sum > 0 ? 1 : -1);
    Object.assign(now, { sum: 0, turned: event.timeStamp });
  };
  const rolled = useRef({ sum: 0, at: 0, turned: 0 });
  /** 스크롤 막대를 끌다 놓은 자리가 두 장 사이이면 가까운 장으로 맞춘다. */
  const settle = () => {
    if (whole && Math.abs(box.current!.scrollTop - layout.starts[aim.current]!) >= 1) requestAnimationFrame(() => latest.current.go(aim.current));
  };
  useEffect(() => {
    const element = box.current!;
    const [onWheel, onEnd] = [(event: WheelEvent) => latest.current.roll(event), () => latest.current.settle()];
    if (!slides) return;
    element.addEventListener('wheel', onWheel, { passive: false });
    element.addEventListener('scrollend', onEnd);
    return () => {
      element.removeEventListener('wheel', onWheel);
      element.removeEventListener('scrollend', onEnd);
    };
  }, []);
  const TURNS: Record<string, () => void> = { ArrowUp: () => turn(-1), ArrowDown: () => turn(1), Home: () => go(0), End: () => go(count - 1) };
  if (whole) Object.assign(TURNS, { PageUp: TURNS.ArrowUp, PageDown: TURNS.ArrowDown });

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
    // 처음 보이는 쪽을 다 갖추기 전에 나머지를 놓기 시작하면, 그동안 글자를 고를 수 없다.
    if (spans) doc.rest?.();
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
    if (whole) box.current!.scrollTo({ top: layout.starts[hit.page]!, behavior: 'instant' });
    else if (y < scrollTop + 48 || y > scrollTop + clientHeight - 120) box.current!.scrollTo({ top: y - clientHeight * 0.4, behavior: 'instant' });
    repaint();
  };
  const inOrder = () => [...hits.current.pages].sort(([a], [b]) => a - b).flatMap(([, list]) => list);
  const scan = useRef({ stopped: false });
  /** 지금 찾고 있는 것. 문서를 마저 놓으면 그 글을 다시 찾는다. */
  const asked = useRef<{ text: string; tell: (hits: Hits) => void } | null>(null);
  const find = async (text: string, tell: (hits: Hits) => void) => {
    scan.current.stopped = true;
    const run = (scan.current = { stopped: false });
    const pattern = patternOf(text)!;
    const old = asked.current?.text === text ? hits.current.now : null;
    const start = Math.min(old?.page ?? hits.current.now?.page ?? seen.now, count - 1);
    asked.current = { text, tell };
    hits.current = { pages: new Map(), now: null };
    // 보던 쪽부터 찾기 시작해, 앞쪽을 다 읽기 전에도 가까운 것이 먼저 나온다.
    for (let i = 0; i < count; i++) {
      const page = (start + i) % count;
      const letters = texts.current.get(page) ?? await doc.letters(page).catch((): Letters => ({ text: '', starts: [], tops: [] }));
      if (run.stopped) return;
      texts.current.set(page, letters);
      const got = searchPage(letters, pattern).map(([from, to]) => ({ page, from, to }));
      if (got.length) hits.current.pages.set(page, got);
      if (got.length && !hits.current.now) {
        // 다시 찾는 것이면 보던 데서 움직이지 않는다.
        if (old) hits.current.now = (page === old.page && got.find((hit) => hit.from >= old.from)) || got[0]!;
        else latest.current.show(got[0]!);
      }
      if (i === count - 1 || i % 25 === 24 || (got.length > 0 && i < 25)) {
        const all = inOrder();
        tell({ count: all.length, at: Math.max(0, all.indexOf(hits.current.now!)) });
        repaint();
      }
    }
  };
  const latest = useRef({ show, go, roll, settle });
  latest.current = { show, go, roll, settle };

  // 나머지를 다 놓았으면 달라졌을 수 있는 것을 새로 읽는다.
  const settled = useRef(done);
  useEffect(() => {
    if (done) void doc.outline().then((found) => live.current && setOutline(found), () => {});
    if (settled.current === done) return;
    settled.current = done;
    texts.current.clear();
    if (asked.current) void find(asked.current.text, asked.current.tell);
    if (cut) notify(`뒤쪽을 읽을 수 없어 앞의 ${grouped(count)}${slides ? '장' : '쪽'}만 보입니다`);
  }, [done, edition]);

  // ── 고르고 복사하기
  /** 모두 골랐는지. 화면에 없는 쪽의 글까지 복사해야 한다. */
  const everything = useRef(false);
  useSelecting(box, () => (everything.current = false));
  const copyAll = async () => {
    await reaching(doc, Infinity);
    const pages: string[] = [];
    for (let page = 0; page < doc.progress.count; page++) pages.push((await doc.letters(page).catch(() => null))?.text ?? '');
    void copyText(clean(pages.join('\n\n')), '문서의 글을 모두 복사했습니다');
  };

  const side = useRef<HTMLDivElement>(null);
  useAsViewer(on && sizes.size > 0, {
    key: (key) => {
      if (!slides || !TURNS[key]) return false;
      TURNS[key]();
      return true;
    },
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
        asked.current = null;
        hits.current = { pages: new Map(), now: null };
        repaint();
      },
    },
    copy: () => {
      if (everything.current) return () => void copyAll();
      const selection = getSelection();
      const text = selection && side.current!.contains(selection.anchorNode) ? clean(selection.toString()) : '';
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
      told.current = tellMissing(names);
    }, () => {});
  }, []);
  /** 글꼴이 없다고 알린 말을 거두는 것. 다른 파일을 보는데 그 말이 남아 있으면 헷갈린다. */
  const told = useRef<() => void>(undefined);
  const live = useRef(true);
  useEffect(() => () => {
    live.current = false;
    told.current?.();
  }, []);

  const last = Math.min(seen.to, count - 1);
  const pages = Array.from({ length: Math.max(last - seen.from + 1, 0) }, (_, i) => seen.from + i);
  return (
    <>
      <div className="pages" data-thumbs={thumbs || undefined}>
        <Thumbs {...{ doc, count, edition, usual, outline, unit }} now={seen.now} open={thumbs} onGo={go} />
        <div ref={side} className="paper-side" data-notes={notes || undefined} style={{ '--notes': `${notesTall}px` } as CSSProperties}>
          <div ref={box} className="paper-room" onScroll={look}>
            <div className="papers" style={{ width: layout.wide, height: layout.starts[count] }}>
              {sizes.size > 0 && sharp > 0 && pages.map((page) => {
                const { width, height } = sizeOf(page);
                return (
                  <Paper
                    key={page} {...{ doc, page, edition, scale, sharp }} label={slides ? `슬라이드 ${page + 1}` : `${page + 1}쪽`}
                    width={Math.round(width * scale)} height={Math.round(height * scale)} dots={width * height}
                    left={Math.round((layout.wide - width * scale) / 2)} top={layout.tops[page]!} onDrawn={drawn} onCovered={covered}
                  />
                );
              })}
            </div>
          </div>
          {doc.notes && (
            <section key={seen.now} className="notes" aria-label="발표자 노트" inert={!notes}>
              {doc.notes(seen.now) ? <p>{doc.notes(seen.now)}</p> : <p data-none="">이 슬라이드에는 노트가 없습니다</p>}
            </section>
          )}
        </div>
      </div>
      {on && sizes.size > 0 && (
        <Pill label={`${unit}${slides ? '와' : '과'} 배율`}>
          <IconButton
            icon={PanelLeft} label={thumbs ? '축소판 접기' : '축소판 펴기'} aria-pressed={thumbs}
            onClick={() => setThumbs((unfolded.thumbs[shape] = !thumbs))}
          />
          {doc.notes && (
            <IconButton
              icon={NotebookText} label={notes ? '발표자 노트 접기' : '발표자 노트 펴기'} aria-pressed={notes}
              onClick={() => setNoted((unfolded.notes = !notes))}
            />
          )}
          <hr />
          <IconButton icon={ChevronLeft} label={`이전 ${unit}`} keys={slides ? '↑' : undefined} disabled={seen.now === 0} onClick={() => turn(-1)} />
          <PageField {...{ count, done, unit }} page={seen.now} onGo={go} />
          <IconButton icon={ChevronRight} label={`다음 ${unit}`} keys={slides ? '↓' : undefined} disabled={seen.now === count - 1} onClick={() => turn(1)} />
          <hr />
          <Zooms
            scale={scale} least={LEAST} most={MOST} onZoom={zoomTo}
            fit={{ label: slides ? '화면에 맞춤' : '너비에 맞춤', on: zoom === null && passing === null }}
          />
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

/** 지금 쪽. 번호를 치고 Enter를 누르면 그 쪽으로 간다. */
function PageField({ page, count, done, unit, onGo }: { page: number; count: number; done: boolean; unit: string; onGo: (page: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <span className="pill-page">
      <input
        className="pill-input" inputMode="numeric" aria-label={`${unit} 번호`} value={text ?? String(page + 1)} style={{ width: `${String(count).length + 1.4}ch` }}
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
      {`/ ${grouped(count)}${done ? '' : '…'}`}
    </span>
  );
}
