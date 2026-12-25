import type { XlsxWorkbook } from '@silurus/ooxml/xlsx';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { openBook } from '../../lib/book';
import { host, isAppError, nextId } from '../../lib/host';
import { useMark } from '../../lib/motion';
import { LockedError } from '../../lib/paged';
import { placeIn } from '../../state/preview';
import { grow, useScale } from '../../state/scale';
import { useLift } from '../Dock';
import { Cells } from './Cells';
import { Grid } from './Table';
import { BROKEN, troubleOf, type ViewerProps } from './viewer';

/** 다시 돌아왔을 때 그대로여야 하는 것 */
export interface Place {
  /** 보던 시트 */
  sheet: number;
  scale: number;
  /** 시트마다 스크롤한 자리. 100%일 때의 값이다. */
  offsets: Record<number, { x: number; y: number }>;
}

/** 보이는 시트. `index`는 숨긴 시트까지 센 차례다. */
export interface Tab {
  index: number;
  name: string;
  tone: string | null;
}

/** 이보다 작은 파일에는 칸이 너무 많은 시트가 들어갈 수 없다. */
const SMALL = 400 * 1024;

const MANY = '칸이 많은 시트라 서식 없이 값만 보입니다';
const PLAIN = '모양은 보여 줄 수 없어 값만 보입니다';

interface Opened {
  /** 엔진으로 열지 못한 파일이면 null */
  book: XlsxWorkbook | null;
  tabs: Tab[];
  /** 그리지 않고 값만 보여 줄 시트와 그 까닭 */
  plain: Map<number, string>;
}

async function open(path: string, size: number, id: number, signal: AbortSignal): Promise<Opened> {
  // 칸이 너무 많은 시트는 엔진이 한참 읽다가 그만둔다. 여는 동안 함께 알아 둔다.
  const listed = size > SMALL ? host.listSheets(id, path) : null;
  listed?.catch(() => {});
  const book = await openBook(path, size, signal).catch((error: unknown) => {
    if (error instanceof LockedError || isAppError(error) || signal.aborted) throw error;
    return null;
  });
  const sheets = book ? await listed?.catch(() => null) : await (listed ?? host.listSheets(id, path));
  const names = book?.sheetNames ?? sheets!.map((sheet) => sheet.name);
  const isHidden = (i: number) => (book ? book.isHidden(i) : sheets![i]!.hidden);
  const all = names.map((name, index): Tab => ({ index, name, tone: book?.tabColors[index] ?? null }));
  const tabs = all.filter(({ index }) => !isHidden(index));
  const plain = new Map<number, string>();
  for (const { index, name } of all) {
    const sheet = sheets?.[index];
    if (!book) plain.set(index, PLAIN);
    // 따로 읽은 두 목록의 차례가 같은지 이름으로 확인한다.
    else if (sheet?.large && sheet.name === name) plain.set(index, MANY);
  }
  return { book, tabs: tabs.length ? tabs : all, plain };
}

/** 엑셀 파일. 시트마다 엔진이 그린 모습이나, 그릴 수 없으면 값만 담은 표를 보여 준다. */
export default function Book({ entry, on, onReady, onTrouble }: ViewerProps) {
  const { path, size } = entry;
  const [place] = useState(() => placeIn<Place>(path));
  const [opened, setOpened] = useState<Opened | null>(null);
  const [wanted, setWanted] = useState(0);
  /** 지금 보이는 시트. 새로 고른 시트가 준비되면 바뀐다. */
  const [shown, setShown] = useState<number | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    const id = nextId();
    open(path, size, id, stop.signal).then((found) => {
      if (stop.signal.aborted) return;
      if (!found.tabs.length) return onTrouble(BROKEN);
      setWanted(found.tabs.find((tab) => tab.index === place.sheet)?.index ?? found.tabs[0]!.index);
      setOpened(found);
    }, (error) => stop.signal.aborted || onTrouble(error));
    return () => {
      stop.abort();
      host.cancel(id);
    };
  }, []);

  const height = grow(16, 20, useScale((state) => state.value));
  const { book, tabs, plain } = opened ?? { book: null, tabs: [], plain: new Map<number, string>() };
  const hasTabs = tabs.length > 1;
  useLift(on && hasTabs ? height : 0);
  if (!opened) return null;

  const go = (sheet: number) => {
    place.sheet = sheet;
    setWanted(sheet);
  };
  const turn = (key: string) => {
    const by = { 'Ctrl+PageDown': 1, 'Ctrl+PageUp': -1 }[key];
    if (!by) return false;
    const next = tabs[tabs.findIndex((tab) => tab.index === wanted) + by];
    if (next) go(next.index);
    return true;
  };
  const show = (sheet: number) => {
    if (shown === null) onReady();
    setShown(sheet);
  };
  const isPlain = (sheet: number | null): sheet is number => sheet !== null && plain.has(sheet);
  return (
    <div className="book" style={{ '--tabs': `${hasTabs ? height : 0}px` } as CSSProperties}>
      <div className="book-view" aria-busy={(shown !== null && shown !== wanted) || undefined}>
        {book && (
          <Cells
            {...{ book, tabs, place, turn }} name={entry.name} sheet={isPlain(wanted) ? null : wanted} on={on && shown !== null && !isPlain(shown)}
            skips={isPlain} onGo={go} onShown={show}
            onRefused={(sheet, isLarge) => setOpened({ ...opened, plain: new Map(plain).set(sheet, isLarge ? MANY : PLAIN) })}
          />
        )}
        {[...new Set([shown, wanted])].filter(isPlain).map((sheet) => (
          <div key={sheet} className="book-values" data-on={sheet === shown || undefined} inert={sheet !== shown}>
            <Values {...{ entry, sheet, turn, onTrouble }} on={on && sheet === shown} note={plain.get(sheet)!} alone={!hasTabs} onReady={() => show(sheet)} />
          </div>
        ))}
      </div>
      {hasTabs && <Tabs {...{ tabs, wanted }} onGo={go} />}
    </div>
  );
}

interface ValuesProps extends ViewerProps {
  sheet: number;
  note: string;
  alone: boolean;
  turn: (key: string) => boolean;
}

/** 값만 담은 시트. 시트 하나를 읽지 못해도 다른 시트는 볼 수 있어야 한다. */
function Values({ sheet, note, alone, turn, onTrouble, onReady, ...rest }: ValuesProps) {
  const [broken, setBroken] = useState(false);
  if (broken) return <div className="empty"><p>이 시트는 보여 줄 수 없습니다</p></div>;
  return (
    <Grid
      {...rest} sheet={{ index: sheet, note, turn }} onReady={onReady}
      onTrouble={(error) => {
        if (alone || troubleOf(error).next !== 'open') return onTrouble(error);
        setBroken(true);
        onReady();
      }}
    />
  );
}

/** 엑셀처럼 맨 아래에 늘어놓은 시트 이름 */
function Tabs({ tabs, wanted, onGo }: { tabs: Tab[]; wanted: number; onGo: (sheet: number) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const mark = useMark(strip, '[aria-selected="true"]', [wanted, tabs]);
  useEffect(() => {
    strip.current!.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [wanted]);
  useEffect(() => {
    // 휠을 위아래로 굴려도 옆으로 움직인다.
    const element = strip.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaX || element.scrollWidth <= element.clientWidth) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);
  return (
    <div ref={strip} className="book-tabs" role="tablist" aria-label="시트">
      {mark && <i className="book-mark" {...mark} />}
      {tabs.map(({ index, name, tone }) => (
        <button
          key={index} type="button" role="tab" aria-selected={index === wanted} tabIndex={index === wanted ? 0 : -1} data-tip={name}
          style={tone ? { '--tone': tone } as CSSProperties : undefined} data-toned={tone ? '' : undefined} onClick={() => onGo(index)}
        >
          <span className="cut">{name}</span>
        </button>
      ))}
    </div>
  );
}
