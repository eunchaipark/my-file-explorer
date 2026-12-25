/** 단으로 보기. 폴더의 안을 옆으로 이어 놓아, 드나들지 않고 여러 층을 한눈에 본다. */

import {
  Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type RefObject,
} from 'react';
import * as act from '../actions';
import type { Entry, FolderView } from '../bindings/core';
import { matches } from '../lib/hangul';
import { fontOf, widthOf } from '../lib/measure';
import { explainFolder } from '../lib/messages';
import { passAway, still } from '../lib/motion';
import { nameOf, parentOf, pathKey, samePath } from '../lib/paths';
import { groupEntries } from '../lib/sort';
import { openListMenu } from '../menus';
import { changeSettings, core, shownName, useCore, viewOf } from '../state/core';
import { useDirs } from '../state/dirs';
import { textScale } from '../state/scale';
import { lineOf, paneView, watchPeek, type Pane } from '../state/tabs';
import { FileList } from './FileList';
import type { ListColumn } from './FileRow';
import { Fold } from './Fold';
import { Nothing, Problem, Status, useArrange, useLost } from './Pane';
import { roomOf, useRoom } from './useSize';

const NONE: Entry[] = [];
const NO_COLUMNS: ListColumn[] = [];

/** 이만큼 머물러야 그 폴더를 연다. 화살표로 지나가기만 한 폴더까지 읽지 않는다. */
const REST = 120;
/** 이만큼 지나도 다 읽지 못했으면, 앞의 폴더를 치우고 여는 중이라고 알린다. */
const LATE = 420;
/** 단이 없어진 지 이만큼 안에 나온 단은 그 자리에서 바뀐 것으로 본다. */
const SWAPS = 260;

const steps = (pane: Pane) => lineOf(pane).join('\n');

export function Steps({ pane }: { pane: Pane }) {
  const line = useCore(() => steps(pane)).split('\n');
  const path = line.at(-1)!;
  const dir = useDirs((state) => state[pathKey(path)]);
  const view = useCore((state) => paneView(state, pane));
  const { shown, total } = useListing(path, view, pane.query);
  const peek = usePeek(pane, path, dir?.entries ?? NONE);
  const paths = peek === null ? line : [...line, peek];
  const { shelf, room, onScroll } = useFollow(paths, line.length - 1);
  const lost = useLost(path, dir);
  const before = useRef<string[]>([]);
  const gone = useRef(-Infinity);
  useLayoutEffect(() => void (before.current = paths));

  /** 단이 옆으로 움직이는 사이에 두 번째를 누르면 다른 단에 떨어질 수 있다. 그래도 처음 누른 것을 두 번 누른 것이다. */
  const first = useRef({ time: 0, x: 0, y: 0, step: null as Element | null });
  const isStray = (event: PointerEvent | MouseEvent) => {
    const { time, x, y, step } = first.current;
    return event.timeStamp - time < 500 && Math.hypot(event.clientX - x, event.clientY - y) < 6 && (event.target as Element).closest('.step') !== step;
  };
  const press = (event: PointerEvent) => {
    if (isStray(event)) return event.stopPropagation();
    first.current = { time: event.timeStamp, x: event.clientX, y: event.clientY, step: (event.target as Element).closest('.step') };
  };

  return (
    <>
      <div className="pane-body">
        <div ref={shelf} className="steps" onScroll={onScroll} onPointerDownCapture={press} onClickCapture={(event) => event.detail > 1 && isStray(event) && event.stopPropagation()}>
          <Room box={room} paths={paths} onGone={() => (gone.current = performance.now())}>
            {paths.map((at, i) => (
              <Step
                key={pathKey(at)} pane={pane} path={at} current={i === line.length - 1} through={line[i + 1] ?? null}
                swaps={i < before.current.length || performance.now() - gone.current < SWAPS}
              />
            ))}
          </Room>
        </div>
      </div>
      <Fold open={lost !== null}>{lost}</Fold>
      <Status pane={pane} shown={shown} total={total} unknown={total === 0 && (!dir?.ready || !!dir.error)} />
    </>
  );
}

interface RoomProps {
  box: RefObject<HTMLDivElement | null>;
  paths: string[];
  onGone: () => void;
  children: ReactNode;
}

/**
 * 단이 놓이는 자리. 없어질 단은 제자리에서 흐려진다.
 * 여러 단이 함께 없어지면 하나씩 빠지며 나머지가 당겨지므로, 아무것도 빠지기 전에 옮겨 둔다. 그때를 아는 길은 이것뿐이다.
 */
class Room extends Component<RoomProps> {
  override getSnapshotBeforeUpdate({ paths }: RoomProps) {
    const stays = new Set(this.props.paths.map(pathKey));
    paths.forEach((path, i) => {
      const step = this.props.box.current?.children[i];
      const [view, content] = [step?.querySelector<HTMLElement>('.scroller'), step?.querySelector<HTMLElement>('.rows')];
      if (stays.has(pathKey(path))) return;
      this.props.onGone();
      if (view && content) passAway(view, content);
    });
    return null;
  }

  override componentDidUpdate() { /* 위의 것과 함께 있어야 한다. */ }

  override render() {
    return <div ref={this.props.box} className="steps-room">{this.props.children}</div>;
  }
}

/** 폴더 하나를 보일 차례대로 놓은 것 */
function useListing(path: string, view: FolderView, query: string) {
  const dir = useDirs((state) => state[pathKey(path)]);
  const arrange = useArrange(view);
  const sorted = arrange(dir?.entries ?? NONE);
  const wanted = query.trim();
  const shown = useMemo(() => (wanted ? sorted.filter((entry) => matches(entry.name, wanted)) : sorted), [sorted, wanted]);
  return { dir, shown, total: sorted.length };
}

/** 하나만 고른 폴더의 안을 보여 줄 마지막 단. 다 읽을 때까지는 앞의 것을 그대로 두어 단이 깜박이지 않는다. */
function usePeek(pane: Pane, path: string, entries: Entry[]): string | null {
  const target = useMemo(() => {
    const only = pane.selected.size === 1 ? entries.find((entry) => pane.selected.has(entry.path)) : undefined;
    return only?.isDir ? only.path : null;
  }, [pane.selected, entries]);
  const ready = useDirs((state) => target !== null && state[pathKey(target)]?.ready === true);
  const [late, setLate] = useState<string | null>(null);
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (target === null) return watchPeek(pane.id, null);
    const open = () => watchPeek(pane.id, target);
    if (ready) return open();
    const timers = [setTimeout(open, REST), setTimeout(() => setLate(target), LATE)];
    return () => timers.forEach(clearTimeout);
  }, [pane.id, target, ready]);
  useEffect(() => () => watchPeek(pane.id, null), [pane.id]);

  const before = last.current !== null && samePath(parentOf(last.current) ?? '', path) ? last.current : null;
  const peek = target === null || ready || late === target ? target : before;
  last.current = peek;
  return peek;
}

/** 새 단이 나오면 보이게 옆으로 따라간다. 단이 없어질 때는 가만히 둔다. 보던 단이 튀면 누르려던 것을 놓친다. */
function useFollow(paths: string[], current: number) {
  const shelf = useRef<HTMLDivElement>(null);
  const room = useRef<HTMLDivElement>(null);
  const { width } = useRoom(shelf, true);
  /** 단마다 놓였던 자리와, 그때의 너비 */
  const last = useRef<{ places: Map<string, number>; width: number } | null>(null);

  // 지금 보이는 데까지는 단이 없어져도 자리를 비워 둔다.
  const hold = useCallback(() => {
    room.current!.style.minWidth = `${Math.floor(shelf.current!.scrollLeft + roomOf(shelf.current!))}px`;
  }, []);

  useLayoutEffect(() => {
    const view = shelf.current!;
    const all = [...room.current!.children] as HTMLElement[];
    const before = last.current;
    const places = new Map(all.map((step, i) => [pathKey(paths[i]!), step.offsetLeft]));
    last.current = { places, width };
    if (before?.width !== width) hold();
    // 왼쪽에 단이 더 나왔으면 보던 단이 제자리에 있게 옮긴 다음 따라간다.
    const kept = before && [...places].find(([key]) => before.places.has(key));
    if (kept) view.scrollLeft += kept[1] - before.places.get(kept[0])!;
    const [now, end] = [all[current]!, all.at(-1)!];
    const [from, right, inner] = [view.scrollLeft, end.offsetLeft + end.offsetWidth, roomOf(view)];
    const to = from > now.offsetLeft ? now.offsetLeft : right > from + inner ? Math.min(right - inner, now.offsetLeft) : from;
    // 오른쪽 패널이 나오거나 창이 좁아진 것이면 바로 옮긴다. 패널과 함께 미끄러지는 모습은 lib/passage.ts가 보여 준다.
    if (Math.abs(to - from) >= 1) view.scrollTo({ left: to, behavior: before?.width === width && !still() ? 'smooth' : 'instant' });
  }, [paths.join('\n'), current, width]);

  return { shelf, room, onScroll: hold };
}

const [NARROWEST, WIDEST] = [120, 640];
/** 너비를 따로 맞춘 단. 앱을 켜 둔 동안 기억한다. */
const widths = new Map<string, number>();
/** 이름 말고 한 줄에 들어가는 것의 너비. 양쪽 여백, 아이콘, 화살표와 그 사이 */
const AROUND = 88;

interface StepProps {
  pane: Pane;
  path: string;
  /** 보고 있는 폴더인지. 고르기와 키보드는 여기에만 있다. */
  current: boolean;
  /** 오른쪽 단이 이 가운데 어느 폴더의 안인지 */
  through: string | null;
  /** 있던 단의 자리에 나오는 것인지. 그러면 옆에서 들어오지 않고 제자리에서 바뀐다. */
  swaps: boolean;
}

function Step({ pane, path, current, through, swaps }: StepProps) {
  const [inPlace] = useState(swaps);
  const own = useCore((state) => (current ? paneView(state, pane) : viewOf(state, path)));
  const view = useMemo<FolderView>(() => ({ ...own, mode: 'columns' }), [own]);
  const { dir, shown } = useListing(path, view, current ? pane.query : '');
  const groups = useMemo(() => groupEntries(shown, view), [shown, view]);
  const [width, setWidth] = useState(() => widths.get(pathKey(path)) ?? core().settings.columnWidth);
  const box = useRef<HTMLDivElement>(null);

  /** 앞으로 여는 단도 이 너비로 나온다. 이미 나와 있는 다른 단은 그대로다. */
  const settle = (wanted: number) => {
    widths.set(pathKey(path), wanted);
    setWidth(wanted);
    void changeSettings({ columnWidth: wanted });
  };
  const within = (wanted: number) => Math.round(Math.min(Math.max(wanted, NARROWEST), WIDEST));
  const resize = (event: PointerEvent<HTMLElement>) => {
    event.preventDefault();
    const [grip, from] = [event.currentTarget, event.clientX];
    let now = width;
    // 끄는 동안에는 화면만 바꾸고, 놓으면 기억한다.
    const start = box.current!.offsetWidth / textScale();
    const move = (e: globalThis.PointerEvent) => {
      now = within(start + (e.clientX - from) / textScale());
      if (!box.current) return;
      box.current.dataset.own = 'true';
      box.current.style.width = `${now / 10}rem`;
    };
    const up = () => {
      for (const type of ['pointerup', 'pointercancel']) grip.removeEventListener(type, up);
      grip.removeEventListener('pointermove', move);
      if (now !== width) settle(now);
    };
    grip.setPointerCapture(event.pointerId);
    grip.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel']) grip.addEventListener(type, up);
  };
  const fit = () => {
    const font = fontOf(box.current!);
    const longest = shown.reduce((most, entry) => Math.max(most, widthOf(shownName(entry, core().settings.showExtensions), font)), 0);
    settle(within(Math.ceil(longest / textScale()) + AROUND));
  };

  const ready = dir?.ready ?? false;
  const problem = dir?.listed ? null : dir?.error;
  return (
    <div
      ref={box} className="step" data-current={current || undefined} data-swap={inPlace || undefined} data-own={widths.has(pathKey(path)) || undefined}
      style={{ width: `${width / 10}rem` }}
    >
      {problem && current ? <Problem pane={pane} path={path} error={problem} />
        : problem ? <div className="empty" role="alert"><p>{explainFolder(problem, path)}</p></div>
        : !ready && !shown.length ? <div className="empty slow" role="status"><p>여는 중</p></div>
        : (
          <FileList
            pane={pane} groups={groups} view={view} columns={NO_COLUMNS} ready={ready} dir={path}
            step={{ current, through, name: nameOf(path) }}
            onOpen={(entries) => void act.openEntries(pane.id, entries)}
            onMenu={(at) => void openListMenu(pane.id, at)}
          />
        )}
      {ready && !problem && !shown.length && (
        current && pane.query.trim() ? <Nothing pane={pane} path={path} />
          : <div className="empty" style={{ pointerEvents: 'none' }}><p>비어 있는 폴더입니다</p></div>
      )}
      <i className="step-grip" data-tip="끌어서 너비 바꾸기, 두 번 눌러 이름에 맞추기" onPointerDown={resize} onDoubleClick={fit} />
    </div>
  );
}
