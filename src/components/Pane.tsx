import { useMemo } from 'react';
import * as act from '../actions';
import type { AppError, Entry, SortKey } from '../bindings/core';
import { count, fileSize, fullDate, when } from '../lib/format';
import { matches } from '../lib/hangul';
import { host } from '../lib/host';
import { kindOf } from '../lib/kinds';
import { menu } from '../lib/menu';
import { explainFolder } from '../lib/messages';
import { computerOf, isInside, parentOf, pathKey, samePath } from '../lib/paths';
import { groupEntries, sortEntries } from '../lib/sort';
import { openListMenu, SORT_KEYS } from '../menus';
import { changeView, placeName, useCore, viewOf } from '../state/core';
import { retryDir, useDirs } from '../state/dirs';
import {
  cancelSearch, changeOrder, folderOf, focusPane, go, HOME, placeOf, searchDeep, setQuery, step, useTabs, type Pane,
} from '../state/tabs';
import { openDialog, openMenu, report, useUi } from '../state/ui';
import { FileList } from './FileList';
import type { ListColumn } from './FileRow';
import { Home } from './Home';
import { Network } from './Network';
import { Button } from './parts';
import { Toolbar } from './Toolbar';
import { Trash } from './Trash';

const NONE: Entry[] = [];

const TEXT: Record<Exclude<SortKey, 'name'>, Pick<ListColumn, 'text' | 'tip' | 'end'>> = {
  modified: { text: (entry) => when(entry.modified), tip: (entry) => fullDate(entry.modified) },
  created: { text: (entry) => when(entry.created), tip: (entry) => fullDate(entry.created) },
  kind: { text: (entry) => kindOf(entry).label },
  size: { text: (entry) => (entry.isDir ? '–' : fileSize(entry.size)), end: true },
};

const label = (key: SortKey) => SORT_KEYS.find(([sort]) => sort === key)![1];

export function PaneView({ id, split }: { id: string; split: boolean }) {
  const pane = useTabs((state) => state.panes[id]);
  if (!pane) return null;
  const place = placeOf(pane);
  // 옮길 때마다 새로 그려서 스크롤이 섞이지 않게 하고, 들어오는 움직임을 보여 준다.
  const key = `${pane.turn}${pane.found ? 'found' : ''}`;
  return (
    <section className="pane" data-area="list" data-pane={id} onPointerDownCapture={() => focusPane(id)}>
      <Toolbar pane={pane} split={split} />
      {pane.found || place.kind === 'folder' ? <Folder key={key} pane={pane} split={split} />
        : place.kind === 'home' ? <Home key={key} pane={pane} />
        : place.kind === 'network' ? <Network key={key} pane={pane} path={place.path} />
        : <Trash key={key} pane={pane} />}
    </section>
  );
}

/** 폴더 안이나, 하위 폴더까지 찾은 결과 */
function Folder({ pane, split }: { pane: Pane; split: boolean }) {
  const { found, query } = pane;
  const path = folderOf(pane);
  const root = path ?? useCore.getState().home;
  const dir = useDirs((state) => (path === null ? undefined : state[pathKey(path)]));
  const showHidden = useCore((state) => state.settings.showHidden);
  const showProtected = useCore((state) => state.settings.showProtected);
  const base = useCore((state) => viewOf(state, root));
  const { order } = pane.visits[pane.at]!;
  const view = useMemo(() => (order ? { ...base, ...order } : base), [base, order]);
  const source = found?.entries ?? dir?.entries ?? NONE;
  const ready = found ? found.done : (dir?.ready ?? false);

  const visible = useMemo(
    () => source.filter((entry) => (showHidden || !entry.hidden) && (showProtected || !(entry.system && entry.hidden))),
    [source, showHidden, showProtected],
  );
  const sorted = useMemo(() => sortEntries(visible, view.sort, view.descending), [visible, view.sort, view.descending]);
  const wanted = found ? '' : query.trim();
  const matched = useMemo(() => (wanted ? sorted.filter((entry) => matches(entry.name, wanted)) : sorted), [sorted, wanted]);
  const groups = useMemo(() => groupEntries(matched, view), [matched, view]);

  const columns = useMemo<ListColumn[]>(() => {
    // 나란히 본 칸에는 너비를 바꿀 열 제목이 없으므로 날짜를 좁혀 이름에 자리를 준다.
    const list = view.columns.flatMap(({ key, width, visible: on }): ListColumn[] =>
      on && key !== 'name' ? [{ key, width: split ? Math.min(width, 118) : width, label: label(key), ...TEXT[key] }] : []);
    if (!found) return list;
    const where: ListColumn = {
      key: 'where', label: '위치', width: 200,
      text: (entry) => {
        const parent = parentOf(entry.path) ?? '';
        const inside = isInside(parent, root) ? parent.slice(root.length).replace(/^[\\/]/, '') : parent;
        return inside || placeName(useCore.getState(), root);
      },
      tip: (entry) => parentOf(entry.path) ?? '',
    };
    return [where, ...list.filter((column) => column.key !== 'kind')];
  }, [view.columns, found !== null, root, split]);

  const sort = (key: SortKey) => changeOrder(pane.id, { sort: key, descending: view.sort === key ? !view.descending : false });
  const resize = (key: SortKey, width: number) =>
    changeView(root, { columns: view.columns.map((column) => (column.key === key ? { ...column, width } : column)) });
  const showEmpty = matched.length === 0 && ready;

  return (
    <>
      <div className="pane-body">
        {dir?.error && !found ? <Problem pane={pane} path={path!} error={dir.error} />
          : !ready && matched.length === 0 ? (
            <Waiting text={found ? '찾는 중' : '여는 중'} onCancel={() => (found ? cancelSearch(pane.id) : turnBack(pane))} />
          )
          : (
            <FileList
              pane={pane} groups={groups} view={view} columns={columns} ready={ready} dir={found ? null : path}
              onSort={split ? undefined : sort}
              onResize={resize}
              onOpen={(entries) => void act.openEntries(pane.id, entries)}
              onMenu={(at) => void openListMenu(pane.id, at)}
              onHeaderMenu={(at) => openMenu(at, menu(...view.columns.map((column) => ({
                label: label(column.key), checked: column.visible,
                run: () => changeView(root, {
                  columns: view.columns.map((other) => (other === column ? { ...other, visible: !other.visible } : other)),
                }),
              }))))}
            />
          )}
        {showEmpty && !dir?.error && <Nothing pane={pane} path={path} />}
      </div>
      <Status pane={pane} shown={matched} total={visible.length} />
    </>
  );
}

/** 여는 것을 그만두고 오기 전의 자리로 돌아간다. */
export const turnBack = (pane: Pane) => (pane.at > 0 ? step(pane.id, -1) : go(pane.id, HOME));

/** 0.15초가 지나면 회색 줄을, 1초가 지나면 그만둘 수 있는 버튼을 보여 준다. */
export function Waiting({ text, onCancel }: { text: string; onCancel: () => void }) {
  return (
    <>
      <div className="scroller skeleton" aria-hidden>
        {[38, 52, 30, 45, 26, 48, 34].map((width) => <i key={width} style={{ '--w': `${width}%` } as React.CSSProperties} />)}
      </div>
      <div className="empty slow" role="status">
        <p>{text}</p>
        <div><Button onClick={onCancel}>취소</Button></div>
      </div>
    </>
  );
}

export function Problem({ pane, path, error }: { pane: Pane; path: string; error: AppError }) {
  const favorite = useCore((state) => state.favorites.find((item) => samePath(item.path, path)));
  const onWindows = useCore((state) => state.onWindows);
  const phone = useCore((state) => state.locations.some((item) => item.kind === 'phone' && isInside(path, item.path)));
  // 다른 기기에 있는 것은 켜지거나 이어지면 다시 열 수 있다.
  const remote = computerOf(path) !== null || (phone && error.code === 'disconnected');
  return (
    <div className="empty" role="alert">
      <p>{phone && remote ? '휴대폰에 연결할 수 없습니다. 휴대폰이 켜져 있는지 확인해 주세요' : explainFolder(error, path)}</p>
      <div>
        {remote && <Button onClick={() => retryDir(path)}>다시 연결</Button>}
        {remote && !phone && error.code !== 'accessDenied' && (
          <Button onClick={() => useUi.setState({ typingPath: pane.id })}>주소 편집</Button>
        )}
        {error.code === 'notFound' && favorite && (
          <>
            <Button onClick={() => openDialog({ kind: 'relocate', path })}>위치 다시 지정</Button>
            <Button onClick={() => void act.removeFavorite(favorite.id)}>즐겨찾기 해제</Button>
          </>
        )}
        {error.code === 'accessDenied' && onWindows && (
          <Button onClick={() => void host.openInExplorer(path).catch(report)}>기본 탐색기로 열기</Button>
        )}
        {!remote && (error.code !== 'notFound' || !favorite) && <Button onClick={() => go(pane.id, HOME)}>홈으로</Button>}
      </div>
    </div>
  );
}

function Nothing({ pane, path }: { pane: Pane; path: string | null }) {
  const searching = pane.found !== null || pane.query.trim() !== '';
  return (
    <div className="empty" style={{ pointerEvents: 'none' }}>
      <p>{searching ? '일치하는 항목이 없습니다' : '비어 있는 폴더입니다'}</p>
      <div style={{ pointerEvents: 'auto' }}>
        {searching && !pane.found && <Button onClick={() => searchDeep(pane.id)}>하위 폴더 찾기</Button>}
        {searching && <Button onClick={() => setQuery(pane.id, '')}>검색 지우기</Button>}
        {!searching && path !== null && <Button onClick={() => void act.newFolder(path)}>새 폴더</Button>}
      </div>
    </div>
  );
}

interface StatusProps {
  pane: Pane;
  shown: Entry[];
  total: number;
  /** 아직 더 나올 수 있는지 */
  searching?: boolean;
}

/** 항목 수, 고른 개수와 크기 */
export function Status({ pane, shown, total, searching }: StatusProps) {
  const chosen = useMemo(() => (pane.selected.size ? shown.filter((entry) => pane.selected.has(entry.path)) : []), [shown, pane.selected]);
  const bytes = chosen.reduce((sum, entry) => sum + (entry.isDir ? 0 : entry.size), 0);
  const { found } = pane;
  return (
    <footer className="status" role="status">
      <span className="cut">
        {found ? (found.done ? `${count(shown.length)}개 찾음` : `${count(shown.length)}개 찾음 · ${count(found.scanned)}개 확인 중`)
          : shown.length === total ? `항목 ${count(total)}개` : `항목 ${count(total)}개 중 ${count(shown.length)}개`}
        {searching && ' · 찾는 중'}
      </span>
      {chosen.length > 0 && (
        <span className="cut">
          {count(chosen.length)}개 선택{chosen.some((entry) => !entry.isDir) && ` · ${fileSize(bytes)}`}
        </span>
      )}
      {found && !found.done && <button type="button" className="status-button" onClick={() => cancelSearch(pane.id)}>그만 찾기</button>}
    </footer>
  );
}
