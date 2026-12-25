/** 이름으로 가기. 이름을 몇 글자 치면 열린 탭, 즐겨찾기, 최근 폴더와 할 수 있는 일을 한 목록에서 찾는다. */

import { Compass } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { askVisited, placesToGo, recentFirst, searchFor, thingsToDo, typedPaths, type Goal } from '../goals';
import { quoted, withAnd } from '../lib/format';
import { findNamed, isPath } from '../lib/jump';
import { useLeave } from '../lib/motion';
import { returnFocus } from '../state/shown';
import { useUi } from '../state/ui';
import { Fold } from './Fold';

/** 한 번에 보이는 줄의 수와, 스크롤해서 볼 수 있는 줄의 수 */
const SEEN = 9;
const MOST = 30;

export const Jump = () => useUi((state) => state.jumping) && <Box />;

function Box() {
  const box = useLeave<HTMLDivElement>('lift');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [places, setPlaces] = useState(placesToGo);
  const [commands, setCommands] = useState<Goal[]>([]);
  const [paths, setPaths] = useState<{ text: string; goals: Goal[] }>({ text: '', goals: [] });
  /** 화살표나 마우스로 고른 줄. 없으면 맨 위의 것이다. */
  const [chosen, setChosen] = useState<string | null>(null);
  const typed = text.trim();
  const path = isPath(typed);

  useEffect(() => {
    input.current!.focus();
    void askVisited().then(() => setPlaces(placesToGo()));
    void thingsToDo().then(setCommands);
    // 이 창을 연 줄을 다시 누르면 그 줄이 닫는다.
    const outside = ({ target }: Event) => box.current?.contains(target as Node) || (target as Element).closest('[data-jump]') || close();
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, []);

  useEffect(() => {
    if (!path) return;
    let live = true;
    void typedPaths(typed).then((goals) => live && setPaths({ text: typed, goals }));
    return () => void (live = false);
  }, [typed, path]);

  const found = useMemo(
    () => (!typed ? recentFirst(places) : path ? paths.goals : findNamed([...places, ...commands], typed)).slice(0, MOST),
    [typed, path, places, commands, paths],
  );
  const rows = useMemo(() => (typed && !path ? [...found, searchFor(typed)] : found), [found, typed, path]);
  const at = Math.max(rows.findIndex((goal) => goal.key === chosen), 0);
  const nothing = typed !== '' && !path && found.length === 0;

  const close = () => {
    useUi.setState({ jumping: false });
    setTimeout(returnFocus);
  };
  const run = (goal: Goal | undefined, aside: boolean) => {
    if (!goal) return;
    close();
    goal.run(aside);
  };
  const change = (value: string) => {
    setText(value);
    setChosen(null);
    list.current?.scrollTo(0, 0);
  };
  const move = (to: number) => {
    const next = Math.min(Math.max(to, 0), rows.length - 1);
    setChosen(rows[next]?.key ?? null);
    list.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: 'nearest' });
  };

  const keys = (event: KeyboardEvent) => {
    // 쓰던 한글이 있으면 그 글자를 끝낸 다음에 같은 키가 한 번 더 온다.
    if (event.nativeEvent.isComposing) return;
    const goal = rows[at];
    if (event.code === 'KeyK' && event.ctrlKey) close();
    else {
      switch (event.key) {
        case 'Escape': close(); break;
        // 적은 경로의 폴더를 아직 읽는 중이면 앞서 적은 것이 골라져 있다. 다 읽기 전에 닫았으면 가지 않는다.
        case 'Enter': {
          const aside = event.ctrlKey;
          if (path && paths.text !== typed) void typedPaths(typed).then(([first]) => box.current && run(first, aside));
          else run(goal, aside);
          break;
        }
        case 'ArrowDown': move(at + 1 < rows.length ? at + 1 : 0); break;
        case 'ArrowUp': move(at > 0 ? at - 1 : rows.length - 1); break;
        case 'PageDown': move(at + SEEN - 1); break;
        case 'PageUp': move(at - SEEN + 1); break;
        // 경로를 적는 중이면 고른 폴더까지 적고 그 안을 보여 준다.
        case 'Tab': if (path && goal?.path) change(goal.path.replace(/([^\\/])$/, `$1${goal.path.startsWith('/') ? '/' : '\\'}`)); break;
        default: return;
      }
    }
    event.preventDefault();
  };

  return (
    <div ref={box} className="jump" role="dialog" aria-label="이름으로 가기" onKeyDown={keys}>
      <div className="jump-field">
        <Compass size={16} strokeWidth={1.5} />
        <input
          ref={input} value={text} onChange={(event) => change(event.target.value)} placeholder="이름이나 초성으로 찾기" spellCheck={false} autoComplete="off"
          role="combobox" aria-label="갈 곳이나 할 일" aria-expanded aria-controls="jump-list" aria-activedescendant={rows[at] && `jump-${at}`}
        />
      </div>
      <Fold open={nothing}><p className="jump-none" role="status">{quoted(typed, withAnd)} 맞는 곳이 없습니다</p></Fold>
      <div className="jump-room" style={{ '--rows': Math.min(rows.length, SEEN) } as CSSProperties}>
        <div
          ref={list} id="jump-list" className="jump-list" role="listbox" aria-label="찾은 것"
          onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()}
        >
          {rows.map((goal, i) => (
            <div
              key={goal.key} id={`jump-${i}`} className="jump-row" role="option" aria-selected={i === at}
              // 목록이 바뀌어 마우스 밑으로 들어온 줄이 골라지지 않게, 실제로 움직였을 때만 고른다.
              onPointerMove={(event) => (event.movementX || event.movementY) && i !== at && setChosen(goal.key)}
              onClick={(event) => run(goal, event.ctrlKey)}
              onAuxClick={(event) => event.button === 1 && run(goal, true)}
            >
              <goal.icon size={16} strokeWidth={1.5} />
              <span className="cut" data-tip={goal.name}>{goal.name}</span>
              <small className="cut jump-note" data-path={goal.path === undefined ? undefined : ''}><bdi>{goal.note}</bdi></small>
              <small>{goal.source}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
