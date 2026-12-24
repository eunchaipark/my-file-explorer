import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { count } from '../../lib/format';
import { nameOf } from '../../lib/paths';
import { findLabel } from '../../lib/preview';
import { useViewer, type Hits } from '../../state/preview';
import { focusList } from '../../state/shown';
import { activePane } from '../../state/tabs';
import { useUi } from '../../state/ui';
import { IconButton } from '../parts';

/** 문서 안에서 찾기. 치는 대로 찾고, Enter로 다음, Shift+Enter로 이전 것에 간다. 아직 열리는 중에 친 것은 열리면 찾는다. */
export function FindField({ path }: { path: string }) {
  const label = findLabel(nameOf(path));
  const shut = useViewer((state) => state.shut);
  const finder = useViewer((state) => state.viewer?.finder);
  const pane = activePane().id;
  const opened = useUi((state) => state.searching === pane);
  const [text, setText] = useState('');
  const [hits, setHits] = useState<Hits | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = opened || text !== '';

  useEffect(() => {
    if (!opened) return;
    input.current?.focus();
    input.current?.select();
  }, [opened]);

  // 다른 파일로 넘어가면 찾던 것도 지운다.
  const last = useRef(path);
  if (last.current !== path) {
    last.current = path;
    if (text) setText('');
  }

  useEffect(() => {
    if (!finder) return;
    if (!text.trim()) {
      setHits(null);
      return finder.clear();
    }
    let live = true;
    const timer = setTimeout(() => finder.find(text, (found) => live && setHits(found)), 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [finder, text]);

  const step = (by: 1 | -1) => {
    if (!finder || !hits?.count) return;
    const at = (hits.at + by + hits.count) % hits.count;
    setHits({ ...hits, at });
    finder.show(at);
  };
  const close = () => {
    setText('');
    useUi.setState({ searching: null });
    focusList();
  };

  if (!label || shut) return null;
  return (
    <>
      <IconButton icon={Search} label={label} keys="Ctrl+F" className="search-open" onClick={() => useUi.setState({ searching: pane })} />
      <div className="search" role="search" data-open={open || undefined} data-filled={text !== '' || undefined}>
        <Search size={16} strokeWidth={1.5} />
        <input
          ref={input} className="field" value={text} placeholder={label} aria-label={label} spellCheck={false}
          onChange={(event) => setText(event.target.value)}
          onFocus={() => useUi.setState({ searching: pane })}
          onBlur={() => useUi.setState((state) => (state.searching === pane ? { searching: null } : state))}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') step(event.shiftKey ? -1 : 1);
            else if (event.key === 'Escape') close();
          }}
        />
        {text !== '' && (
          // 버튼을 눌러도 찾는 칸에서 계속 칠 수 있다.
          <span className="found" onMouseDown={(event) => event.preventDefault()}>
            {hits && <small role="status">{hits.count ? `${count(hits.at + 1)}/${count(hits.count)}` : '없음'}</small>}
            <IconButton icon={ChevronUp} label="이전 것" keys="Shift+Enter" small disabled={!hits?.count} onClick={() => step(-1)} />
            <IconButton icon={ChevronDown} label="다음 것" keys="Enter" small disabled={!hits?.count} onClick={() => step(1)} />
            <IconButton icon={X} label="검색 지우기" keys="Esc" small onClick={close} />
          </span>
        )}
      </div>
    </>
  );
}
