import { ChevronRight, Ellipsis, Star } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { openTyped, toggleFavorite } from '../actions';
import { host, toAppError } from '../lib/host';
import { explain } from '../lib/messages';
import { crumbs, serverOf, type Crumb } from '../lib/paths';
import { isFavorite, placeName, useCore } from '../state/core';
import { useScale } from '../state/scale';
import { focusList } from '../state/shown';
import { focusPane, folder, go, openTab, pathOf, placeOf, type Pane } from '../state/tabs';
import { openMenu, useUi } from '../state/ui';
import { IconButton } from './parts';
import { useSize } from './useSize';

const pen = document.createElement('canvas').getContext('2d')!;

/** 들어가는 만큼만 뒤에서부터 보여 준다. 지금 폴더의 이름은 늘 남는다. */
function visibleCount(names: string[], room: number, scale: number): number {
  const family = getComputedStyle(document.body).fontFamily;
  const width = (name: string, current: boolean) => {
    pen.font = `${current ? 600 : 400} ${(current ? 14 : 13) * scale}px ${family}`;
    return pen.measureText(name).width + 8;
  };
  const between = 16;
  const dots = 24 + between;
  let used = width(names.at(-1)!, true);
  let count = 1;
  for (let i = names.length - 2; i >= 0; i--) {
    used += width(names[i]!, false) + between;
    if (used + (i > 0 ? dots : 0) > room) break;
    count += 1;
  }
  return count;
}

export function PathBar({ pane }: { pane: Pane }) {
  const typing = useUi((state) => state.typingPath === pane.id);
  const place = placeOf(pane);
  const path = pathOf(pane);
  const stop = () => {
    useUi.setState({ typingPath: null });
    focusList();
  };
  if (typing) return <div className="path"><PathField pane={pane} start={path ?? ''} onDone={stop} /></div>;
  return (
    <div className="path">
      {path !== null && <Crumbs pane={pane} path={path} />}
      {place.kind === 'trash' && <div className="crumbs"><button type="button" aria-current="page">휴지통</button></div>}
    </div>
  );
}

const typePath = (pane: Pane) => {
  focusPane(pane.id);
  useUi.setState({ typingPath: pane.id });
};

function Crumbs({ pane, path }: { pane: Pane; path: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { width } = useSize(ref);
  const scale = useScale((state) => state.value);
  const favorite = useCore((state) => isFavorite(state, path));
  const [fonts, setFonts] = useState(0);
  const names = useCore((state) => state.disks.length + state.known.length + state.locations.length);
  const [all, setAll] = useState<(Crumb & { shown: string })[]>([]);
  const [count, setCount] = useState(1);

  useEffect(() => void document.fonts.ready.then(() => setFonts(1)), []);
  useLayoutEffect(() => {
    const list = crumbs(path).map((crumb) => ({ ...crumb, shown: placeName(useCore.getState(), crumb.path) }));
    setAll(list);
    if (width) setCount(visibleCount(list.map((crumb) => crumb.shown), width - 32, scale));
  }, [path, width, scale, fonts, names]);

  const hidden = all.slice(0, -count);
  return (
    <div ref={ref} className="path-room">
      <nav className="crumbs" aria-label="경로">
        {hidden.length > 0 && (
          <>
            <IconButton
              icon={Ellipsis} label="전체 경로" small
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                openMenu({ x: box.left, y: box.bottom + 4 }, all.map((crumb) => ({
                  label: crumb.shown, run: () => go(pane.id, folder(crumb.path)),
                })));
              }}
            />
            <ChevronRight size={16} strokeWidth={1.5} />
          </>
        )}
        {all.slice(-count).map((crumb, i, list) => (
          <Fragment key={crumb.path}>
            {i > 0 && <ChevronRight size={16} strokeWidth={1.5} />}
            <button
              type="button"
              data-tip={crumb.shown}
              data-drop-dir={serverOf(crumb.path) === null ? crumb.path : undefined}
              aria-current={i === list.length - 1 ? 'page' : undefined}
              onClick={() => (i === list.length - 1 ? typePath(pane) : go(pane.id, folder(crumb.path)))}
              onAuxClick={(event) => event.button === 1 && openTab(folder(crumb.path), { activate: false })}
            >
              {crumb.shown}
            </button>
          </Fragment>
        ))}
      </nav>
      {serverOf(path) === null && (
        <button
          type="button" className="icon-button star" data-wide="" aria-pressed={favorite}
          aria-label={favorite ? '즐겨찾기 해제' : '즐겨찾기 등록'} data-tip={favorite ? '즐겨찾기 해제' : '즐겨찾기 등록'}
          onClick={() => toggleFavorite(path)}
        >
          <Star size={16} strokeWidth={1.5} fill={favorite ? 'currentColor' : 'none'} />
        </button>
      )}
      <div className="path-space" onClick={() => typePath(pane)} />
    </div>
  );
}

/** 경로를 직접 적는 칸. 적는 대로 아래에 이어질 폴더가 나온다. */
function PathField({ pane, start, onDone }: { pane: Pane; start: string; onDone: () => void }) {
  const [text, setText] = useState(start);
  const [problem, setProblem] = useState<string | null>(null);
  const [list, setList] = useState<string[]>([]);
  const [at, setAt] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const asked = useRef(0);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const change = (value: string) => {
    setText(value);
    setProblem(null);
    setAt(-1);
    const mine = ++asked.current;
    if (!value.trim()) return setList([]);
    void host.complete(value).then((found) => mine === asked.current && setList(found.slice(0, 12)), () => setList([]));
  };
  const open = async (value: string) => {
    try {
      const failed = await openTyped(pane.id, value);
      if (failed) {
        setList([]);
        setProblem(failed);
      } else onDone();
    } catch (error) {
      setProblem(explain(toAppError(error)));
    }
  };

  return (
    <>
      <input
        ref={input}
        className="field"
        value={text}
        aria-label="경로 입력"
        aria-invalid={problem !== null}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => change(event.target.value)}
        onBlur={onDone}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') void open(list[at] ?? text);
          else if (event.key === 'Escape') onDone();
          else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = at + (event.key === 'ArrowDown' ? 1 : -1);
            setAt(next < -1 ? list.length - 1 : next >= list.length ? -1 : next);
          } else if (event.key === 'Tab' && list.length) {
            event.preventDefault();
            change(`${list[Math.max(at, 0)]!}${/[\\/]$/.test(list[Math.max(at, 0)]!) ? '' : start.startsWith('/') ? '/' : '\\'}`);
          }
        }}
      />
      {(list.length > 0 || problem) && (
        <div className="suggest" onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}>
          {problem && <p role="alert">{problem}</p>}
          {!problem && list.map((path, i) => (
            <button key={path} type="button" tabIndex={-1} className="cut" aria-selected={i === at} onClick={() => void open(path)}>
              <bdi>{path}</bdi>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
