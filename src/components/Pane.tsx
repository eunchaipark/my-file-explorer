import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import * as act from '../actions';
import type { AppError, Connection, Entry, FolderView, SortKey } from '../bindings/core';
import { count, fileSize, fullDate, when, withAnd } from '../lib/format';
import { matches } from '../lib/hangul';
import { host } from '../lib/host';
import { kindOf } from '../lib/kinds';
import { menu } from '../lib/menu';
import { explainConnect, explainFolder } from '../lib/messages';
import { computerOf, isInside, parentOf, pathKey, samePath } from '../lib/paths';
import { countedIn, shareText } from '../lib/sizes';
import { arrange, groupEntries } from '../lib/sort';
import { unfoldGroups, type Inside } from '../lib/unfold';
import { SORT_KEYS } from '../lib/views';
import { openListMenu } from '../menus';
import { askLogin, isBroken, mayChange, needsLogin } from '../state/connections';
import { changeView, connectionOf, placeName, useCore } from '../state/core';
import { retryDir, useDirs, type Dir } from '../state/dirs';
import { seenBy, useSurvey } from '../state/survey';
import {
  cancelSearch, cleanOf, folderOf, focusPane, gatherAgain, go, goUp, HOME, isFlat, isScattered, isWorking, pathOf, placeOf, searchDeep, setQuery, showFlat,
  showLargest, sortBy, step, surveyOf, tidyOf, unfolded, useTabs, viewShown,
  type Pane,
} from '../state/tabs';
import { openDialog, openMenu, report, useUi } from '../state/ui';
import { Clean } from './Clean';
import { FileList } from './FileList';
import type { ListColumn } from './FileRow';
import { Fold } from './Fold';
import { Home } from './Home';
import { Network } from './Network';
import { Button } from './parts';
import { Steps } from './Steps';
import { SurveyBar } from './SurveyBar';
import { Tidy } from './tidy/Tidy';
import { Toolbar } from './Toolbar';
import { Trash } from './Trash';
import { useSteady } from './useSteady';

const NONE: Entry[] = [];
const pathOfEntry = ({ path }: Entry) => path;

const TEXT: Record<Exclude<SortKey, 'name'>, Pick<ListColumn, 'text' | 'tip' | 'end'>> = {
  modified: { text: (entry) => when(entry.modified), tip: (entry) => fullDate(entry.modified) },
  created: { text: (entry) => when(entry.created), tip: (entry) => fullDate(entry.created) },
  kind: { text: (entry) => kindOf(entry).label },
  size: { text: (entry) => (entry.isDir ? '–' : fileSize(entry.size)), end: true },
};

const label = (key: SortKey) => SORT_KEYS.find(([sort]) => sort === key)![1];

/** `covered`는 큰 미리보기에 덮여 있는지. 그동안은 누르거나 키보드로 갈 수 없다. */
export function PaneView({ id, split, covered }: { id: string; split: boolean; covered: boolean }) {
  const pane = useTabs((state) => state.panes[id]);
  const inSteps = useCore((state) => pane !== undefined && placeOf(pane).kind === 'folder' && !isWorking(pane) && viewShown(state, pane).mode === 'columns');
  if (!pane) return null;
  const place = placeOf(pane);
  // 옮길 때마다 새로 그려서 스크롤이 섞이지 않게 하고, 들어오는 움직임을 보여 준다.
  const [survey, tidy, clean] = [surveyOf(pane), tidyOf(pane), cleanOf(pane)];
  const key = `${pane.turn}${isFlat(pane) ? 'flat' : pane.found ? 'found' : survey ? `sizes ${survey.largest}` : ''}`;
  return (
    <section
      className="pane" data-area="list" data-pane={id} data-motion={pane.motion ?? undefined} data-banner={survey && ''} inert={covered}
      onPointerDownCapture={() => focusPane(id)}
    >
      <Toolbar pane={pane} split={split} />
      {survey && <SurveyBar pane={pane} survey={survey} />}
      {tidy !== undefined ? <Tidy key={`${pane.turn} tidy`} pane={pane} root={tidy} />
        : clean !== undefined ? <Clean key={`${pane.turn} clean`} pane={pane} root={clean} />
        : inSteps ? <Steps key="steps" pane={pane} />
        : pane.found || place.kind === 'folder' ? <Folder key={key} pane={pane} split={split} />
        : place.kind === 'home' ? <Home key={key} pane={pane} />
        : place.kind === 'network' ? <Network key={key} pane={pane} path={place.path} />
        : <Trash key={key} pane={pane} />}
    </section>
  );
}

/** 보일 것만 남겨 이 보기의 차례대로 놓는 일. `whole`이면 숨긴 것도 빼지 않고, 크기 순일 때 폴더와 파일을 섞는다. */
export function useArrange({ sort, descending }: FolderView, whole = false): (entries: Entry[]) => Entry[] {
  const showHidden = useCore((state) => whole || state.settings.showHidden);
  const showProtected = useCore((state) => whole || state.settings.showProtected);
  return useMemo(
    () => (source) => arrange(source, { sort, descending }, { showHidden, showProtected, mixed: whole }),
    [sort, descending, showHidden, showProtected, whole],
  );
}

const insideOf = (dir: Dir | undefined): Inside => ({
  entries: dir?.entries ?? NONE,
  state: dir?.error && !dir.listed ? 'failed' : dir?.ready ? 'ready' : 'reading',
});

/** 폴더 안이나, 하위 폴더까지 찾거나 모은 것. 용량을 살펴볼 때는 크기 순으로 놓은 것 */
function Folder({ pane, split }: { pane: Pane; split: boolean }) {
  const { found, query } = pane;
  const path = folderOf(pane);
  const root = path ?? useCore.getState().home;
  const dir = useDirs((state) => (path === null ? undefined : state[pathKey(path)]));
  const view = useCore((state) => viewShown(state, pane));
  const flat = isFlat(pane);
  const scattered = isScattered(pane);
  const survey = surveyOf(pane);
  const largest = survey?.largest === true;
  const seen = useSurvey((state) => seenBy(state, pane));
  const counting = seen !== undefined && !seen.done && !seen.paused;
  const ready = survey ? seen !== undefined && dir?.ready === true
    : scattered ? found !== null && (found.done || found.before !== undefined) : (dir?.ready ?? false);

  // 한꺼번에 볼 파일은 화면에 나온 다음에 모은다. 안 보는 동안 바뀌었으면 그때 다시 모은다.
  const wanting = flat && (found === null || (found.done && found.stale === true)) && dir?.listed === true;
  useEffect(() => {
    if (wanting) gatherAgain(pane.id);
  }, [wanting, pane.id]);

  const listed = dir?.entries ?? NONE;
  const counted = useMemo(() => (survey && !largest ? countedIn(seen ? listed : NONE, seen?.items ?? [], seen?.done === true) : null), [survey, largest, listed, seen]);
  const arrange = useArrange(view, survey !== undefined);
  const inTurn = arrange((counted ? counted.entries : largest ? seen?.largest : scattered ? (found?.before ?? found?.entries) : listed) ?? NONE);
  const { entries: sorted, moved } = useSteady(inTurn, survey !== undefined, counting, `${path} ${view.sort} ${view.descending}`, pathOfEntry);
  const wanted = found?.text ? '' : query.trim();
  const matched = useMemo(() => (wanted ? sorted.filter((entry) => matches(entry.name, wanted)) : sorted), [sorted, wanted]);

  const isTree = view.mode === 'tree';
  const open = unfolded(pane);
  const inside = useDirs(useShallow((state) => open.map((at) => state[pathKey(at)])));
  const tree = useMemo(() => {
    if (!isTree) return undefined;
    const dirs = new Map(open.map((at, i) => [pathKey(at), insideOf(inside[i])]));
    return unfoldGroups(groupEntries(sorted, view), {
      arrange, inside: (at) => dirs.get(pathKey(at)), fits: wanted ? (entry) => matches(entry.name, wanted) : undefined,
    });
  }, [isTree, open, inside, sorted, view, arrange, wanted]);
  const groups = useMemo(() => tree?.groups ?? groupEntries(matched, view), [tree, matched, view]);
  const shown = useMemo(() => (tree ? tree.groups.flatMap((group) => group.entries) : matched), [tree, matched]);
  const folds = useMemo(() => (tree ? [...tree.blocks.keys()].join('|') : ''), [tree]);

  const whole = seen?.bytes ?? 0;
  const columns = useMemo<ListColumn[]>(() => {
    // 나란히 본 칸에는 너비를 바꿀 열 제목이 없으므로 날짜를 좁혀 이름에 자리를 준다.
    const list = view.columns.flatMap(({ key, width, visible: on }): ListColumn[] =>
      on && key !== 'name' ? [{ key, width: split ? Math.min(width, 118) : width, label: label(key), ...TEXT[key] }] : []);
    if (!scattered && !survey) return list;
    const where: ListColumn = {
      key: 'where', label: '위치', width: 200,
      text: (entry) => {
        const parent = parentOf(entry.path) ?? '';
        const inside = isInside(parent, root) ? parent.slice(root.length).replace(/^[\\/]/, '') : parent;
        return inside || placeName(useCore.getState(), root);
      },
      tip: (entry) => parentOf(entry.path) ?? '',
    };
    if (!survey) return [where, ...list.filter((column) => column.key !== 'kind')];
    const bytesOf = ({ path: at, size }: Entry) =>
      counted?.uncounted.has(at) ? '–' : `${size || !counted?.counting.has(at) ? fileSize(size) : ''}${counted?.counting.has(at) ? '…' : ''}`;
    const size: ListColumn = {
      key: 'size', label: '크기', width: 184, end: true, text: bytesOf, share: (entry) => (whole ? Math.min(entry.size / whole, 1) : 0),
      tip: (entry) => {
        const real = counted?.real.get(entry.path);
        return `이 폴더의 ${shareText(entry.size, whole)}${real === undefined ? '' : ` · 파일 크기는 ${fileSize(real)}`}`;
      },
    };
    return [...(largest ? [where] : []), { key: 'modified', label: label('modified'), width: 118, ...TEXT.modified }, size];
  }, [view.columns, scattered, root, split, survey, largest, counted, whole]);

  const resize = (key: SortKey, width: number) =>
    changeView(root, { columns: view.columns.map((column) => (column.key === key ? { ...column, width } : column)) });
  const showEmpty = shown.length === 0 && ready;

  const lost = useLost(path, dir);
  const problem = (flat || !found) && !lost ? dir?.error : null;

  return (
    <>
      <div className="pane-body" onPointerMove={survey && moved}>
        {problem ? <Problem pane={pane} path={path!} error={problem} />
          : !ready && shown.length === 0 ? (
            <Waiting text={found?.text ? '찾는 중' : flat ? '모으는 중' : '여는 중'} onCancel={() => (found ? cancelSearch(pane.id) : turnBack(pane))} />
          )
          : (
            <FileList
              pane={pane} groups={groups} view={view} tree={tree} open={folds} columns={columns} ready={ready} dir={scattered ? null : path}
              banner={survey !== undefined}
              onSort={split ? undefined : (key) => sortBy(pane.id, key)}
              onResize={survey ? undefined : resize}
              onOpen={(entries) => void act.openEntries(pane.id, entries)}
              onMenu={(at) => void openListMenu(pane.id, at)}
              onHeaderMenu={survey ? undefined : (at) => openMenu(at, menu(...view.columns.map((column) => ({
                label: label(column.key), checked: column.visible,
                run: () => changeView(root, {
                  columns: view.columns.map((other) => (other === column ? { ...other, visible: !other.visible } : other)),
                }),
              }))))}
            />
          )}
        {showEmpty && !problem && <Nothing pane={pane} path={path} counted={seen?.done} />}
      </div>
      <Fold open={lost !== null}>{lost}</Fold>
      <Status
        pane={pane} shown={shown} total={wanted ? sorted.length : shown.length} unknown={sorted.length === 0 && (!ready || !!problem)}
        locked={seen?.locked}
      />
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

/** 등록한 곳을 보던 중에 끊겼으면, 목록은 그대로 두고 아래에 알릴 것 */
export function useLost(path: string | null, dir: Dir | undefined): ReactNode {
  const connection = useCore((state) => (path === null ? undefined : connectionOf(state, path)));
  const lost = connection && dir?.listed && (dir.error ? isBroken(dir.error) : connection.broken);
  return lost ? <Lost connection={connection} error={dir.error} /> : null;
}

function Lost({ connection, error }: { connection: Connection; error: AppError | null }) {
  const [busy, setBusy] = useState(false);
  const login = error !== null && needsLogin(error);
  const resume = async () => {
    setBusy(true);
    await (login ? askLogin(connection, error) : act.reconnect(connection));
    setBusy(false);
  };
  return (
    <div className="notice" role="status">
      <span className="cut">{login ? '로그인이 필요합니다' : `${withAnd(connection.name)} 연결이 끊겼습니다`}</span>
      <Button disabled={busy} onClick={() => void resume()}>{busy ? '연결하는 중' : login ? '로그인' : '다시 연결'}</Button>
    </div>
  );
}

/** 등록한 주소를 열지 못했을 때. 로그인하거나 다시 이어지면 보려던 폴더가 바로 열린다. */
function Unreachable({ pane, connection, path, error }: { pane: Pane; connection: Connection; path: string; error: AppError }) {
  const { code } = error;
  const isRoot = samePath(path, connection.path);
  const logIn = async () => {
    if (await askLogin(connection, error)) retryDir(path);
  };
  const login = needsLogin(error);
  const again = <Button onClick={() => retryDir(path)}>{code === 'notConnected' ? '연결' : '다시 연결'}</Button>;
  const edit = <Button onClick={() => openDialog({ kind: 'editConnection', connection })}>주소 편집</Button>;
  const up = <Button onClick={() => goUp(pane.id)}>상위 폴더</Button>;
  return (
    <div className="empty" role="alert">
      <p>
        {login ? `${withAnd(connection.name)} 연결하려면 로그인해야 합니다`
          : isRoot || isBroken(error) ? explainConnect(error, connection.path) : explainFolder(error, path)}
      </p>
      <div>
        {login ? <><Button onClick={() => void logIn()}>로그인</Button>{edit}</>
          : code === 'accessDenied' ? <><Button onClick={() => void logIn()}>다른 아이디로 로그인</Button>{!isRoot && up}</>
          : code === 'notConnected' ? again
          : isRoot || isBroken(error) ? <>{again}{edit}</> : up}
      </div>
    </div>
  );
}

export function Problem({ pane, path, error }: { pane: Pane; path: string; error: AppError }) {
  const connection = useCore((state) => connectionOf(state, path));
  if (connection) return <Unreachable pane={pane} connection={connection} path={path} error={error} />;
  return <Closed pane={pane} path={path} error={error} />;
}

function Closed({ pane, path, error }: { pane: Pane; path: string; error: AppError }) {
  const favorite = useCore((state) => state.favorites.find((item) => samePath(item.path, path)));
  const onWindows = useCore((state) => state.onWindows);
  const phone = useCore((state) => state.locations.some((item) => item.kind === 'phone' && isInside(path, item.path)));
  // 다른 기기에 있는 것은 켜지거나 이어지면 다시 열 수 있다.
  const remote = computerOf(path) !== null || (phone && error.code === 'disconnected');
  const login = computerOf(path) !== null && (needsLogin(error) || error.code === 'accessDenied');
  const inExplorer = () => {
    // 거기서 로그인하고 돌아오면 바로 다시 연다.
    window.addEventListener('focus', () => {
      const now = useTabs.getState().panes[pane.id];
      if (login && now && pathOf(now) === path) retryDir(path);
    }, { once: true });
    void host.openInExplorer(path).catch(report);
  };
  return (
    <div className="empty" role="alert">
      <p>{phone && remote ? '휴대폰에 연결할 수 없습니다. 휴대폰이 켜져 있는지 확인해 주세요' : explainFolder(error, path)}</p>
      <div>
        {login && <Button onClick={() => void act.connectTo(path, pane.id)}>주소 연결</Button>}
        {remote && !login && <Button onClick={() => retryDir(path)}>다시 연결</Button>}
        {remote && !phone && !login && (
          <Button onClick={() => useUi.setState({ typingPath: pane.id })}>주소 편집</Button>
        )}
        {error.code === 'notFound' && favorite && (
          <>
            <Button onClick={() => openDialog({ kind: 'relocate', path })}>위치 다시 지정</Button>
            <Button onClick={() => void act.removeFavorite(favorite.id)}>즐겨찾기 해제</Button>
          </>
        )}
        {(login || error.code === 'accessDenied') && onWindows && (
          <Button onClick={inExplorer}>기본 탐색기로 열기</Button>
        )}
        {!remote && (error.code !== 'notFound' || !favorite) && <Button onClick={() => go(pane.id, HOME)}>홈으로</Button>}
      </div>
    </div>
  );
}

/** `counted`는 용량을 살펴볼 때 다 세었는지. 그전에는 큰 파일이 더 나올 수 있다. */
export function Nothing({ pane, path, counted = false }: { pane: Pane; path: string | null; counted?: boolean }) {
  const searching = Boolean(pane.found?.text) || pane.query.trim() !== '';
  const flat = isFlat(pane);
  const largest = surveyOf(pane)?.largest === true;
  const locked = useCore((state) => path !== null && connectionOf(state, path)?.readOnly === true);
  return (
    <div className="empty" style={{ pointerEvents: 'none' }}>
      <p>
        {searching ? '일치하는 항목이 없습니다' : flat ? '하위 폴더에도 파일이 없습니다'
          : !largest ? '비어 있는 폴더입니다' : counted ? '1MB가 넘는 파일이 없습니다' : '1MB가 넘는 파일을 아직 찾지 못했습니다'}
      </p>
      <div style={{ pointerEvents: 'auto' }}>
        {searching && !pane.found && !flat && <Button onClick={() => searchDeep(pane.id)}>하위 폴더 찾기</Button>}
        {searching && <Button onClick={() => setQuery(pane.id, '')}>검색 지우기</Button>}
        {!searching && flat && <Button onClick={() => showFlat(pane.id, false)}>이 폴더만 보기</Button>}
        {!searching && largest && counted && <Button onClick={() => showLargest(pane.id, false)}>폴더별로 보기</Button>}
        {!searching && !flat && !largest && path !== null && !locked && <Button onClick={() => void act.newFolder(path)}>새 폴더</Button>}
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
  /** 아직 열지 못해 몇 개인지 모르는지 */
  unknown?: boolean;
  /** 권한이 없어 크기를 세지 못한 폴더 수 */
  locked?: number;
}

/** 큰 파일은 이만큼까지만 온다. */
const MOST = 500;

/** 항목 수, 고른 개수와 크기 */
export function Status({ pane, shown, total, searching, unknown, locked = 0 }: StatusProps) {
  const chosen = useMemo(() => (pane.selected.size ? shown.filter((entry) => pane.selected.has(entry.path)) : []), [shown, pane.selected]);
  // 폴더의 크기는 용량을 살펴볼 때만 안다. 그 밖에는 0이다.
  const bytes = chosen.reduce((sum, entry) => sum + entry.size, 0);
  const { found } = pane;
  const flat = isFlat(pane);
  const survey = surveyOf(pane);
  const path = folderOf(pane);
  const readOnly = useCore((state) => path !== null && connectionOf(state, path)?.readOnly === true);
  const many = shown.length === total ? `${count(total)}개` : `${count(total)}개 중 ${count(shown.length)}개`;
  const working = found !== null && !found.done && !found.before;
  return (
    <footer className="status" role="status">
      <span className="cut" hidden={unknown && !working}>
        {found?.text ? `${count(shown.length)}개 찾음` : flat ? `하위 폴더까지 파일 ${many}`
          : survey?.largest ? (total >= MOST ? `가장 큰 파일 ${many}` : `1MB가 넘는 파일 ${many}`) : `항목 ${many}`}
        {working && ` · ${count(found.scanned)}개 확인 중`}
        {found?.full && ' · 너무 많아 여기까지만 모았습니다'}
        {searching && ' · 찾는 중'}
      </span>
      {chosen.length > 0 && (
        <span className="cut">
          {count(chosen.length)}개 선택{(survey || chosen.some((entry) => !entry.isDir)) && ` · ${fileSize(bytes)}`}
        </span>
      )}
      {locked > 0 && <span className="cut">권한이 없어 세지 못한 폴더 {count(locked)}개</span>}
      {readOnly && (
        <button type="button" className="status-lock" data-tip="눌러서 수정 허용" onClick={() => void mayChange([path!]).catch(report)}>보기 전용</button>
      )}
      {flat ? <button type="button" className="status-button" onClick={() => showFlat(pane.id, false)}>이 폴더만 보기</button>
        : working && <button type="button" className="status-button" onClick={() => cancelSearch(pane.id)}>그만 찾기</button>}
    </footer>
  );
}
