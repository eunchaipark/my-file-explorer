import { ChevronRight, Ellipsis, Star } from 'lucide-react';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { openTyped, toggleFavorite, type TypedProblem } from '../actions';
import { watchDrag } from '../drag';
import { host, toAppError } from '../lib/host';
import { explain } from '../lib/messages';
import { rollAway } from '../lib/motion';
import { serverOf } from '../lib/paths';
import { core, isFavorite, trail, useCore } from '../state/core';
import { useScale } from '../state/scale';
import { focusList, returnFocus } from '../state/shown';
import { focusPane, folder, go, openTab, pathOf, placeOf, type Pane } from '../state/tabs';
import { openMenu, report, useUi } from '../state/ui';
import { Button, IconButton, useLate } from './parts';
import { titleOf } from './TitleBar';
import { useOutside } from './useOutside';
import { useRoom } from './useSize';

const pen = document.createElement('canvas').getContext('2d')!;

interface Fit {
  count: number;
  /** 앞을 줄였다는 점 세 개를 보여 줄지 */
  dots: boolean;
}

/** 들어가는 만큼만 뒤에서부터 보여 준다. 지금 폴더의 이름은 늘 남고, 그마저 모자라면 점 세 개도 뺀다. */
function fit(names: string[], room: number, scale: number): Fit {
  const family = getComputedStyle(document.body).fontFamily;
  const width = (name: string, current: boolean) => {
    pen.font = `${current ? 600 : 400} ${(current ? 14 : 13) * scale}px ${family}`;
    return pen.measureText(name).width + 8;
  };
  const between = 16;
  const dots = 24 + between;
  const last = width(names.at(-1)!, true);
  let used = last;
  let count = 1;
  for (let i = names.length - 2; i >= 0; i--) {
    used += width(names[i]!, false) + between;
    if (used + (i > 0 ? dots : 0) > room) break;
    count += 1;
  }
  return { count, dots: count < names.length && room - dots >= Math.min(last, 60 * scale) };
}

export function PathBar({ pane }: { pane: Pane }) {
  const typing = useUi((state) => state.typingPath === pane.id);
  const place = placeOf(pane);
  const path = pathOf(pane);
  if (typing) return <div className="path"><PathField pane={pane} start={path ?? ''} /></div>;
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
  const star = useRef<HTMLButtonElement>(null);
  const { width } = useRoom(ref, true);
  const scale = useScale((state) => state.value);
  const favorite = useCore((state) => isFavorite(state, path));
  const [fonts, setFonts] = useState(0);
  const names = useCore((state) => trail(state, path).map((crumb) => crumb.name).join('\n'));
  const all = useMemo(() => trail(core(), path), [path, names]);
  const [{ count, dots }, setFit] = useState<Fit>({ count: 1, dots: false });

  useEffect(() => void document.fonts.ready.then(() => setFonts(1)), []);
  useLayoutEffect(() => {
    if (!width) return;
    // 좁은 창에는 별이 없어 그 자리까지 쓴다.
    const next = fit(all.map((crumb) => crumb.name), width - (star.current?.offsetWidth ?? 0), scale);
    setFit((before) => (before.count === next.count && before.dots === next.dots ? before : next));
  }, [all, width, scale, fonts]);

  return (
    <div ref={ref} className="path-room">
      <nav className="crumbs" aria-label="경로">
        {dots && (
          <>
            <IconButton
              icon={Ellipsis} label="전체 경로" small
              onClick={(event) => {
                const { x, y, height } = event.currentTarget.getBoundingClientRect();
                openMenu({ x, y, height }, all.map((crumb) => ({
                  label: crumb.name, run: () => go(pane.id, folder(crumb.path)),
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
              data-tip={crumb.name}
              data-drop-dir={serverOf(crumb.path) === null ? crumb.path : undefined}
              aria-current={i === list.length - 1 ? 'page' : undefined}
              onClick={() => (i === list.length - 1 ? typePath(pane) : go(pane.id, folder(crumb.path)))}
              onAuxClick={(event) => event.button === 1 && openTab(folder(crumb.path), { activate: false })}
              onPointerDown={(event) => event.button === 0 && watchDrag(event, () => {
                const place = folder(crumb.path);
                return { kind: 'place', place, name: crumb.name, icon: titleOf(core(), place).icon };
              })}
            >
              {crumb.name}
            </button>
          </Fragment>
        ))}
      </nav>
      {serverOf(path) === null && (
        <button
          ref={star} type="button" className="icon-button star" data-wide="" aria-pressed={favorite}
          aria-label={favorite ? '즐겨찾기 해제' : '즐겨찾기 등록'} data-tip={favorite ? '즐겨찾기 해제' : '즐겨찾기 등록'}
          onClick={() => toggleFavorite(path)}
        >
          <Star size={16} strokeWidth={1.5} />
        </button>
      )}
      <div className="path-space" onClick={() => typePath(pane)} />
    </div>
  );
}

/** 경로를 직접 적는 칸. 적는 대로 아래에 이어질 폴더가 나온다. */
function PathField({ pane, start }: { pane: Pane; start: string }) {
  const [text, setText] = useState(start);
  const [problem, setProblem] = useState<TypedProblem | null>(null);
  const [list, setList] = useState<string[]>([]);
  const [at, setAt] = useState(-1);
  const [opening, setOpening] = useState(false);
  const late = useLate(opening);
  const input = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    input.current?.focus();
    input.current?.select();
    return () => void (live.current = false);
  }, []);
  const close = () => {
    live.current = false;
    useUi.setState({ typingPath: null });
    // 주소를 연결하는 창이 떴으면 포커스는 그 창의 것이다.
    if (!useUi.getState().dialog) focusList();
  };
  const leave = () => {
    // 로그인을 묻는 창이 잠깐 가져간 것이면 하던 일을 이어서 한다.
    if (useUi.getState().question) return;
    live.current = false;
    useUi.setState({ typingPath: null });
    setTimeout(returnFocus);
  };
  // 눌러도 포커스를 가져가지 않는 곳이 있다.
  useOutside(input, leave, '.suggest');

  const change = (value: string) => {
    setText(value);
    setProblem(null);
    setAt(-1);
    const mine = ++asked.current;
    if (!value.trim()) return setList([]);
    void host.complete(value).then((found) => mine === asked.current && setList(found.slice(0, 12)), () => setList([]));
  };
  const open = async (value: string) => {
    if (opening) return;
    asked.current++;
    setOpening(true);
    try {
      const failed = await openTyped(pane.id, value, () => live.current);
      if (!live.current) return;
      if (!failed) return close();
      setList([]);
      setProblem(failed);
    } catch (error) {
      const failed = toAppError(error);
      if (!live.current) return report(failed);
      if (failed.code === 'cancelled') return close();
      setList([]);
      setProblem({ text: explain(failed) });
    } finally {
      if (live.current) setOpening(false);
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
        onBlur={leave}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') void open(list[at] ?? text);
          else if (event.key === 'Escape') close();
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
      {(list.length > 0 || problem || late) && (
        <div
          ref={rollAway} className="suggest"
          onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}
        >
          {problem ? (
            <div className="suggest-note">
              <p className="problem" role="alert">{problem.text}</p>
              {problem.url && (
                <Button onClick={() => void host.openWebsite(problem.url!).then(close, report)}>브라우저에서 열기</Button>
              )}
            </div>
          ) : late ? (
            <div className="suggest-note"><p role="status">여는 중</p><Button onClick={close}>취소</Button></div>
          ) : list.map((path, i) => (
            <button key={path} type="button" tabIndex={-1} className="cut" aria-selected={i === at} onClick={() => void open(path)}>
              <bdi>{path}</bdi>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
