import { ArrowUp, ChevronLeft, ChevronRight, Ellipsis, LayoutGrid, List, PanelRight, Search, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { isNarrow } from '../actions';
import { openMoreMenu } from '../menus';
import { changeSettings, changeView, core, useCore, viewOf } from '../state/core';
import { focusList } from '../state/shown';
import { folderOf, focusPane, goUp, parentPlace, placeOf, searchDeep, setQuery, step, type Pane } from '../state/tabs';
import { useUi } from '../state/ui';
import { IconButton, Segmented } from './parts';
import { PathBar } from './PathBar';

const VIEWS = [
  { value: 'details', label: '목록으로 보기', icon: List },
  { value: 'large', label: '아이콘으로 보기', icon: LayoutGrid },
] as const;

/** 접혀 있으면 열고, 열려 있으면 접는다. 창이 좁을 때는 목록 위에 잠깐 띄운다. */
export function togglePanel() {
  if (isNarrow()) useUi.setState((state) => ({ panelOver: !state.panelOver }));
  else changeSettings({ rightPanel: !core().settings.rightPanel });
}

export function Toolbar({ pane, split }: { pane: Pane; split: boolean }) {
  const place = placeOf(pane);
  const path = folderOf(pane);
  const mode = useCore((state) => viewOf(state, path).mode);
  const listed = mode === 'details' || mode === 'content' || mode === 'list';
  return (
    <div className="toolbar" onPointerDown={() => focusPane(pane.id)}>
      <IconButton icon={ChevronLeft} label="뒤로" keys="Alt+←" disabled={pane.at === 0} onClick={() => step(pane.id, -1)} />
      <IconButton icon={ChevronRight} label="앞으로" keys="Alt+→" disabled={pane.at === pane.visits.length - 1} data-wide="" onClick={() => step(pane.id, 1)} />
      {place.kind !== 'home' && (
        <IconButton icon={ArrowUp} label="상위 폴더" keys="Alt+↑" disabled={parentPlace(pane) === null} onClick={() => goUp(pane.id)} />
      )}
      <PathBar pane={pane} />
      <SearchField pane={pane} />
      {path !== null && (
        <span className="view-toggle" data-wide="">
          <Segmented
            label="보기 전환" value={listed ? 'details' : 'large'} options={[...VIEWS]}
            onChange={(next) => changeView(path, { mode: next })}
          />
        </span>
      )}
      <IconButton
        icon={Ellipsis} label="더보기"
        onClick={(event) => {
          focusPane(pane.id);
          const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
          void openMoreMenu(pane.id, { x, y, width, height });
        }}
      />
      {!split && <IconButton icon={PanelRight} label="오른쪽 패널" keys="Alt+P" onClick={togglePanel} />}
    </div>
  );
}

function SearchField({ pane }: { pane: Pane }) {
  const home = placeOf(pane).kind === 'home';
  const opened = useUi((state) => state.searching === pane.id);
  const input = useRef<HTMLInputElement>(null);
  const open = opened || pane.query !== '';

  useEffect(() => {
    if (!opened) return;
    input.current?.focus();
    input.current?.select();
  }, [opened]);

  const close = () => {
    setQuery(pane.id, '');
    useUi.setState({ searching: null });
    focusList();
  };
  return (
    <>
      <IconButton icon={Search} label="찾기" keys="Ctrl+F" className="search-open" onClick={() => useUi.setState({ searching: pane.id })} />
      <div className="search" role="search" data-open={open || undefined} data-filled={pane.query !== '' || undefined}>
        <Search size={16} strokeWidth={1.5} />
        <input
          ref={input}
          className="field"
          value={pane.query}
          placeholder={home ? '파일과 폴더 찾기' : '이 폴더에서 찾기'}
          aria-label={home ? '파일과 폴더 찾기' : '이 폴더에서 찾기'}
          spellCheck={false}
          onChange={(event) => setQuery(pane.id, event.target.value)}
          onFocus={() => {
            focusPane(pane.id);
            useUi.setState({ searching: pane.id });
          }}
          onBlur={() => useUi.setState((state) => (state.searching === pane.id ? { searching: null } : state))}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') searchDeep(pane.id);
            else if (event.key === 'Escape') close();
            else if (event.key === 'ArrowDown') {
              event.preventDefault();
              focusList();
            }
          }}
        />
        {pane.query !== '' && <IconButton icon={X} label="검색 지우기" small onClick={close} />}
      </div>
    </>
  );
}
