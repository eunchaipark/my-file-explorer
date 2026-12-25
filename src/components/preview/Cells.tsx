import { XlsxSheetViewer, type Worksheet, type XlsxSelectionState, type XlsxWorkbook } from '@silurus/ooxml/xlsx';
import { Copy } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { copyText } from '../../actions';
import { blockAt, copyOf, countOf, holds, moved, spotsOf, totalOf, writtenIn, type Spot, type Total, type Written } from '../../lib/cells';
import { isInstalled } from '../../lib/fonts';
import { count } from '../../lib/format';
import { play } from '../../lib/motion';
import { BLANK } from '../../lib/office';
import { nextZoom } from '../../lib/preview';
import { forms } from '../../lib/search';
import { columnName } from '../../lib/table';
import { useAsViewer, type Hits } from '../../state/preview';
import { IconButton } from '../parts';
import type { Place, Tab } from './Book';
import { Pill, Zooms } from './Pill';
import { tellMissing } from './viewer';

const [LEAST, MOST] = [0.25, 4];
/** 100%일 때 줄 번호의 너비와 열 이름의 높이, 보통 줄의 높이 */
const HEAD = { width: 50, height: 22, row: 20 };
/** 찾은 곳이 아래에 뜬 도구막대에 가리지 않게 두는 자리 */
const UNDER = 72;

const nameOf = ({ row, col }: Spot) => `${columnName(col - 1)}${row}`;
const isResourceLimit = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error && error.code === 'ooxml-resource-limit';

interface Props {
  book: XlsxWorkbook;
  tabs: Tab[];
  /** 그릴 시트. 값만 보여 주는 시트를 골랐으면 null */
  sheet: number | null;
  name: string;
  place: Partial<Place>;
  on: boolean;
  /** 값만 보여 주는 시트인지. 그런 시트에서는 그 표가 따로 찾는다. */
  skips: (sheet: number) => boolean;
  /** 시트를 넘기는 단축키이면 넘기고 참을 돌려준다. */
  turn: (key: string) => boolean;
  onGo: (sheet: number) => void;
  onShown: (sheet: number) => void;
  /** 그릴 수 없는 시트다. */
  onRefused: (sheet: number, isLarge: boolean) => void;
}

/** 찾고 있는 글 */
interface Search {
  words: string[];
  tell: (hits: Hits) => void;
  /** 시트마다 찾은 칸. 아직 찾지 않은 시트는 없다. */
  hits: Map<number, Spot[]>;
  now: { sheet: number; at: number } | null;
}

/** 엔진이 그리는 시트. 고르기와 스크롤은 엔진이 하고, 키보드와 찾기, 복사는 여기서 한다. */
export function Cells({ book, tabs, sheet, name, place, on, skips, turn, onGo, onShown, onRefused }: Props) {
  const room = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<Omit<XlsxSheetViewer, 'load'> | null>(null);
  const [scale, setScale] = useState(place.scale ?? 1);
  const [chosen, setChosen] = useState<XlsxSelectionState | null>(null);
  /** 다 그려져 보이고 있는 시트와 그 내용. 내용은 조금 늦게 올 수 있다. */
  const drawn = useRef<number | null>(null);
  const [model, setModel] = useState<Worksheet | null>(null);

  const latest = useRef({ onShown, onRefused });
  latest.current = { onShown, onRefused };
  /** 지금 그려 달라고 한 시트. 늦게 온 답은 버린다. */
  const asked = useRef<number | null>(null);
  const refuse = (error: unknown) => {
    if (asked.current !== null) latest.current.onRefused(asked.current, isResourceLimit(error));
  };

  // ── 엔진 붙이기
  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width: 100%; height: 100%';
    room.current!.prepend(canvas);
    const made = XlsxSheetViewer.fromWorkbook(canvas, book, {
      cellScale: scale, zoomMin: LEAST, zoomMax: MOST, hiddenSheetMode: 'skip', enableHyperlinks: false, errorPlaceholder: BLANK,
      selectionColor: getComputedStyle(room.current!).getPropertyValue('--accent').trim(),
      onScaleChange: (next) => {
        place.scale = next;
        setScale(next);
        requestAnimationFrame(paint);
      },
      onSelectionStateChange: setChosen,
      onViewportChange: ({ x, y }) => {
        const zoom = made.getScale();
        if (drawn.current !== null) (place.offsets ??= {})[drawn.current] = { x: x / zoom, y: y / zoom };
        paint();
      },
      onError: refuse,
      onPartFailure: (failure) => failure.kind === 'sheet' && latest.current.onRefused(failure.sheetIndex, false),
    });
    // 엔진이 만든 자리 위, 고른 칸의 테두리 아래에 찾은 곳을 칠한다.
    layer.current = canvas.parentElement!.appendChild(Object.assign(document.createElement('div'), { className: 'cells-found' }));
    setViewer(made);
    return () => {
      asked.current = null;
      made.destroy();
      canvas.remove();
    };
  }, []);
  const scroller = () => room.current!.querySelector<HTMLElement>('[data-xlsx-viewport-input]')!;

  // ── 시트 바꾸기
  /** 다른 시트에 있는 찾은 칸. 시트가 바뀐 다음에 그 칸으로 간다. */
  const target = useRef<Spot | null>(null);
  const change = async (next: number) => {
    // 새 시트가 다 그려질 때까지 앞의 시트를 찍어 둔 그림이 남아 있다가 비쳐 사라진다.
    const canvas = room.current!.querySelector('canvas')!;
    const veil = drawn.current === null ? null : document.createElement('canvas');
    if (veil) {
      Object.assign(veil, { width: canvas.width, height: canvas.height, className: 'cells-veil' });
      veil.getContext('2d')!.drawImage(canvas, 0, 0);
      room.current!.append(veil);
    }
    drawn.current = null;
    setModel(null);
    paint();
    try {
      await viewer!.goToSheet(next);
      if (asked.current !== next) return;
      const [spot, offset] = [target.current, place.offsets?.[next]];
      target.current = null;
      if (spot) await viewer!.scrollToCell(nameOf(spot), { align: 'center' });
      else if (offset?.x || offset?.y) await viewer!.setViewportOffset({ x: offset.x * viewer!.getScale(), y: offset.y * viewer!.getScale() });
      if (asked.current !== next) return;
      drawn.current = next;
      scroller().setAttribute('aria-label', `${name} ${book.sheetNames[next]}`);
      paint();
      latest.current.onShown(next);
      const read = await book.getWorksheet(next);
      if (asked.current === next) setModel(read);
    } catch (error) {
      if (asked.current === next) refuse(error);
    } finally {
      const { opacity } = veil ? getComputedStyle(veil) : { opacity: 0 };
      const fading = play(veil, [{ opacity }, { opacity: 0 }]);
      if (fading) fading.onfinish = () => veil!.remove();
      else veil?.remove();
    }
  };
  useEffect(() => {
    if (!viewer || asked.current === sheet) return;
    asked.current = sheet;
    if (sheet !== null) void change(sheet);
  }, [viewer, sheet]);

  // 시트의 기본 글꼴이 이 컴퓨터에 없으면 한 번 알린다.
  const told = useRef<() => void>(undefined);
  useEffect(() => {
    const font = model?.defaultFontFamily;
    if (!font || told.current) return;
    let live = true;
    void isInstalled(font).then((found) => {
      if (!found && live) told.current = tellMissing([font]);
    });
    return () => void (live = false);
  }, [model]);
  useEffect(() => () => told.current?.(), []);

  // ── 고르기
  const cells = chosen && model ? countOf(chosen, model) : 0;
  const textOf = (cell: Parameters<XlsxWorkbook['cellText']>[1]) => book.cellText(model!, cell);
  const select = (from: Spot, to: Spot) => {
    const [a, b] = [blockAt(model!, from), blockAt(model!, to)];
    const area = { kind: 'cells' as const, top: Math.min(a.top, b.top), left: Math.min(a.left, b.left), bottom: Math.max(a.bottom, b.bottom), right: Math.max(a.right, b.right) };
    viewer!.setSelection({ areas: [area], activeAreaIndex: 0, activeCell: { row: a.top, col: a.left }, extensionAnchor: { row: a.top, col: a.left } });
  };
  /** 이어서 고를 때 움직이는 쪽의 끝 */
  const tip = ({ areas, activeAreaIndex, activeCell }: XlsxSelectionState): Spot => {
    const area = areas[activeAreaIndex];
    if (area?.kind !== 'cells') return activeCell;
    return { row: area.top === activeCell.row ? area.bottom : area.top, col: area.left === activeCell.col ? area.right : area.left };
  };

  /** 칸을 고른 다음에는 화살표로 칸을 옮긴다. Shift를 누르면 이어서 고른다. */
  const key = (pressed: string, event: KeyboardEvent): boolean => {
    if (turn(pressed)) return true;
    if (!chosen || !model) return false;
    if (pressed === 'Escape') {
      viewer!.setSelection(null);
      return true;
    }
    const [, ctrl, shifted, code] = /^(Ctrl\+)?(Shift\+)?(Arrow\w+|PageUp|PageDown|Home|End)$/.exec(pressed) ?? [];
    if (!code) return false;
    event.preventDefault();
    const page = Math.max(1, Math.floor(scroller().clientHeight / (HEAD.row * scale)) - 3);
    const far = ctrl ? Infinity : 1;
    const [down, right] = {
      ArrowUp: [-far, 0], ArrowDown: [far, 0], ArrowLeft: [0, -far], ArrowRight: [0, far], PageUp: [-page, 0], PageDown: [page, 0],
      Home: [ctrl ? -Infinity : 0, -Infinity], End: [ctrl ? Infinity : 0, Infinity],
    }[code]!;
    const to = moved(model, shifted ? tip(chosen) : chosen.activeCell, down!, right!);
    select(shifted ? chosen.activeCell : to, to);
    void viewer!.scrollToCell(nameOf(to), { align: 'nearest' });
    return true;
  };
  /** 고른 것 위에서 누른 오른쪽 버튼은 고른 것을 그대로 두고 메뉴만 연다. */
  const press = (event: PointerEvent) => {
    if (event.button !== 2 || !model) return;
    const at = viewer!.getCellAt(event.clientX, event.clientY);
    if (at && !(chosen && holds(chosen, at))) select(at, at);
  };

  const [total, setTotal] = useState<Total | null>(null);
  useEffect(() => {
    if (cells < 2) return setTotal(null);
    // 끌어서 고르는 동안 칸마다 새로 세지 않는다.
    const timer = setTimeout(() => setTotal(totalOf(chosen!, model!, textOf)), 60);
    return () => clearTimeout(timer);
  }, [chosen, model]);
  const copy = async () => void copyText(await copyOf(chosen!, model!, textOf), `${count(cells)}칸을 복사했습니다`);

  // ── 찾기
  const search = useRef<Search | null>(null);
  /** 시트마다 한 번 훑어 둔 글 */
  const written = useRef(new Map<number, Promise<Written>>());
  const writtenOf = (at: number) => {
    let texts = written.current.get(at);
    if (!texts) {
      texts = book.getWorksheet(at).then((read) => writtenIn(read, (cell) => book.cellText(read, cell))).catch(() => ({ spots: [], texts: [] }));
      written.current.set(at, texts);
    }
    return texts;
  };
  const tellHits = ({ hits, now, tell }: Search) => {
    const counts = tabs.map(({ index }) => hits.get(index)?.length ?? 0);
    const before = now ? counts.slice(0, tabs.findIndex((tab) => tab.index === now.sheet)).reduce((sum, one) => sum + one, 0) + now.at : 0;
    tell({ count: counts.reduce((sum, one) => sum + one, 0), at: before });
  };
  const reveal = ({ hits, now }: Search) => {
    const spot = now && hits.get(now.sheet)?.[now.at];
    if (!spot) return paint();
    if (now.sheet !== drawn.current) {
      target.current = spot;
      return onGo(now.sheet);
    }
    paint();
    const box = viewer!.getCellViewportRect(spot);
    const { clientWidth, clientHeight } = scroller();
    const edge = edgeOf();
    const isIn = box && box.x >= edge.x && box.y >= edge.y && box.x + box.width <= clientWidth && box.y + box.height <= clientHeight - UNDER;
    if (!isIn) void viewer!.scrollToCell(nameOf(spot), { align: 'center' });
  };
  const find = async (text: string, tell: Search['tell']) => {
    const last = search.current?.now;
    const mine: Search = (search.current = { words: forms(text), tell, hits: new Map(), now: null });
    const places = tabs.map((tab) => tab.index).filter((index) => !skips(index));
    const start = Math.max(0, places.indexOf(drawn.current ?? -1));
    const from = last && last.sheet === drawn.current ? null : viewer!.getViewportOffset();
    for (const at of [...places.slice(start), ...places.slice(0, start)]) {
      const spots = spotsOf(await writtenOf(at), mine.words);
      if (search.current !== mine) return;
      mine.hits.set(at, spots);
      if (!spots.length) continue;
      if (!mine.now) {
        // 보던 곳에서 가장 가까운 것부터 보여 준다.
        const near = at === drawn.current && from ? spots.findIndex((spot) => (viewer!.getCellViewportRect(spot)?.y ?? -1) >= HEAD.height * viewer!.getScale() - 1) : 0;
        mine.now = { sheet: at, at: Math.max(0, near) };
        reveal(mine);
      }
      tellHits(mine);
    }
    if (!mine.now) {
      paint();
      tell({ count: 0, at: 0 });
    }
  };
  const show = (at: number) => {
    const mine = search.current;
    if (!mine) return;
    let left = at;
    for (const { index } of tabs) {
      const { length } = mine.hits.get(index) ?? [];
      if (left < length) {
        mine.now = { sheet: index, at: left };
        return reveal(mine);
      }
      left -= length;
    }
  };

  /** 스크롤되는 칸이 시작하는 곳. 고정한 줄과 열, 줄 번호와 열 이름 아래로 들어간 칸은 보이지 않는다. */
  const edgeOf = () => {
    const zoom = viewer!.getScale();
    const { freezeRows = 0, freezeCols = 0 } = model ?? {};
    const last = freezeRows || freezeCols ? viewer!.getCellViewportRect({ row: Math.max(1, freezeRows), col: Math.max(1, freezeCols) }) : null;
    return {
      x: last && freezeCols ? last.x + last.width : HEAD.width * zoom,
      y: last && freezeRows ? last.y + last.height : HEAD.height * zoom,
    };
  };
  /** 보이는 칸 가운데 찾은 곳을 칠한다. 스크롤하고 확대할 때마다 다시 놓는다. */
  const paintNow = () => {
    const mine = search.current;
    const at = drawn.current;
    const spots = mine && at !== null ? mine.hits.get(at) ?? [] : [];
    if (!spots.length || !viewer) return layer.current?.replaceChildren();
    const { freezeRows = 0, freezeCols = 0 } = model ?? {};
    const { clientWidth, clientHeight } = scroller();
    const edge = edgeOf();
    const now = mine!.now?.sheet === at ? spots[mine!.now.at] : null;
    const boxes: HTMLElement[] = [];
    // 줄의 차례로 늘어서 있으므로, 보이는 줄이 시작하는 곳은 반씩 나누어 찾는다.
    let [low, high] = [0, spots.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      const box = viewer.getCellViewportRect(spots[middle]!);
      if (spots[middle]!.row > freezeRows && box && box.y + box.height > edge.y) high = middle;
      else low = middle + 1;
    }
    const fixed = spots.slice(0, 2000).filter((spot) => spot.row <= freezeRows);
    for (const spot of [...fixed, ...spots.slice(low, low + 4000)]) {
      const box = viewer.getCellViewportRect(spot);
      if (!box) continue;
      if (box.y >= clientHeight) break;
      const x = spot.col > freezeCols ? Math.max(box.x, edge.x) : box.x;
      const y = spot.row > freezeRows ? Math.max(box.y, edge.y) : box.y;
      const [width, height] = [box.x + box.width - x, box.y + box.height - y];
      if (width <= 0 || height <= 0 || x >= clientWidth) continue;
      const mark = document.createElement('i');
      if (spot === now) mark.dataset.now = '';
      mark.style.cssText = `transform: translate(${x}px, ${y}px); width: ${width}px; height: ${height}px`;
      boxes.push(mark);
    }
    layer.current!.replaceChildren(...boxes);
  };
  const painter = useRef(paintNow);
  painter.current = paintNow;
  const paint = () => painter.current();
  useEffect(paint, [model]);

  useAsViewer(on, {
    key, scroller,
    zoom: (by) => viewer!.setScale(by ? nextZoom(scale, by, MOST, LEAST) : 1),
    finder: {
      find: (text, tell) => void find(text, tell), show,
      clear: () => {
        search.current = null;
        paint();
      },
    },
    copy: () => (cells ? () => void copy() : null),
    selectAll: () => viewer!.setSelection({ areas: [{ kind: 'sheet' }], activeAreaIndex: 0, activeCell: { row: 1, col: 1 }, extensionAnchor: { row: 1, col: 1 } }),
  });

  return (
    <>
      <div
        ref={room} className="cells" data-on={on || undefined} inert={!on} onPointerDownCapture={press}
        onKeyDownCapture={(event) => {
          // 엔진도 같은 키를 쓴다. 막아 두면 앱이 정한 대로만 움직인다.
          if (/^(Arrow|Enter)/.test(event.key) || (event.ctrlKey && event.code === 'KeyC')) event.preventDefault();
        }}
      />
      {on && (
        <Pill label="고른 칸과 배율">
          {cells > 1 && (
            <>
              {total && total.count > 0 ? (
                <>
                  <span className="pill-fact">개수 {count(total.count)}</span>
                  <span className="pill-fact">합계 {total.sum}</span>
                  <span className="pill-fact">평균 {total.average}</span>
                </>
              ) : <span className="pill-fact">{`${count(cells)}칸 선택`}</span>}
              <IconButton icon={Copy} label="복사" keys="Ctrl+C" onClick={() => void copy()} />
              <hr />
            </>
          )}
          <Zooms scale={scale} least={LEAST} most={MOST} onZoom={(next) => viewer!.setScale(next ?? 1)} />
        </Pill>
      )}
    </>
  );
}
