import { ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Package, PanelRight, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { togglePanel } from '../actions';
import { fadeAway } from '../lib/motion';
import { KINDS } from '../lib/projects';
import { openMoreMenu, openProjectMenu } from '../menus';
import { useProject } from '../state/projects';
import { focusList } from '../state/shown';
import { cleanOf, folderOf, focusPane, goUp, isWorking, parentPlace, placeOf, searchDeep, setQuery, step, tidyOf, type Pane } from '../state/tabs';
import { useUi, type At } from '../state/ui';
import { IconButton } from './parts';
import { PathBar } from './PathBar';
import { ViewButton } from './ViewSettings';

/** 누르면 메뉴가 바로 아래에 붙어 나오는 버튼 */
export function useMenuButton(pane: Pane, open: (at: At) => void, start = false) {
  const [at, setAt] = useState<At | null>(null);
  const shown = useUi((state) => at !== null && state.menu?.at === at);
  return {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': shown,
    onClick: (event: MouseEvent<HTMLElement>) => {
      focusPane(pane.id);
      const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
      const now = { x, y, width, height, start };
      setAt(now);
      open(now);
    },
  };
}

export function Toolbar({ pane, split }: { pane: Pane; split: boolean }) {
  const place = placeOf(pane);
  const isFolder = folderOf(pane) !== null;
  const more = useMenuButton(pane, (at) => void openMoreMenu(pane.id, at));
  return (
    <div className="toolbar" onPointerDown={() => focusPane(pane.id)}>
      <IconButton icon={ChevronLeft} label="뒤로" keys="Alt+←" disabled={pane.at === 0} onClick={() => step(pane.id, -1)} />
      <IconButton icon={ChevronRight} label="앞으로" keys="Alt+→" disabled={pane.at === pane.visits.length - 1} data-wide="" onClick={() => step(pane.id, 1)} />
      {place.kind !== 'home' && (
        <IconButton icon={ArrowUp} label="상위 폴더" keys="Alt+↑" disabled={parentPlace(pane) === null} onClick={() => goUp(pane.id)} />
      )}
      <PathBar pane={pane} />
      <ProjectButton pane={pane} />
      <SearchField pane={pane} />
      {isFolder && !isWorking(pane) && <ViewButton pane={pane} />}
      <IconButton icon={Ellipsis} label="더보기" {...more} />
      {!split && <IconButton icon={PanelRight} label="오른쪽 패널" className="panel-open" onClick={togglePanel} />}
    </div>
  );
}

/** 보고 있는 폴더가 프로젝트일 때만 나온다. 앱으로 만들거나 보내기 좋게 묶는다. */
function ProjectButton({ pane }: { pane: Pane }) {
  const project = useProject(folderOf(pane));
  const button = useMenuButton(pane, (at) => project && openProjectMenu(project, at));
  if (!project) return null;
  return (
    <button ref={fadeAway} type="button" className="icon-button project-open" aria-label="프로젝트" data-tip={KINDS[project.kind]} {...button}>
      <Package size={16} strokeWidth={1.5} /><span>프로젝트</span><ChevronDown size={14} strokeWidth={1.5} />
    </button>
  );
}

function SearchField({ pane }: { pane: Pane }) {
  const label = placeOf(pane).kind === 'home' ? '파일과 폴더 찾기' : tidyOf(pane) !== undefined ? '바뀌는 이름에서 찾기' : cleanOf(pane) !== undefined ? '찾은 것에서 찾기' : '이 폴더에서 찾기';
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
          placeholder={label}
          aria-label={label}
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
