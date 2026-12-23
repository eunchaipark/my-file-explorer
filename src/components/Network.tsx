import { useMemo } from 'react';
import * as act from '../actions';
import type { Entry, FolderView } from '../bindings/core';
import { matches } from '../lib/hangul';
import { host } from '../lib/host';
import { isLinux, pathKey, serverOf } from '../lib/paths';
import { sortEntries, type Group } from '../lib/sort';
import { openListMenu } from '../menus';
import { useCore, viewOf } from '../state/core';
import { useDirs } from '../state/dirs';
import { setQuery, type Pane } from '../state/tabs';
import { report, useUi } from '../state/ui';
import { FileList } from './FileList';
import { Fold } from './Fold';
import { Problem, Status, turnBack, useLost, Waiting } from './Pane';
import { Button } from './parts';

const NONE: Entry[] = [];

/** 네트워크의 컴퓨터, 컴퓨터가 공유하는 폴더, 설치한 Linux. 몇 개 되지 않아 늘 아이콘과 종류를 함께 보여 준다. */
export function Network({ pane, path }: { pane: Pane; path: string }) {
  const dir = useDirs((state) => state[pathKey(path)]);
  const base = useCore((state) => viewOf(state, null));
  const source = dir?.entries ?? NONE;
  const ready = dir?.ready ?? false;
  const query = pane.query.trim();
  const groups = useMemo<Group[]>(() => {
    const matched = query ? source.filter((entry) => matches(entry.name, query)) : source;
    return [{ label: '', entries: sortEntries(matched, 'name', false) }];
  }, [source, query]);
  const view = useMemo<FolderView>(() => ({ ...base, mode: 'tiles', sort: 'name', descending: false, group: null }), [base]);
  const { entries } = groups[0]!;
  const lost = useLost(path, dir);
  const problem = lost ? null : dir?.error;

  return (
    <>
      <div className="pane-body">
        {problem ? <Problem pane={pane} path={path} error={problem} />
          : !ready && entries.length === 0 ? <Waiting text={serverOf(path) ? '여는 중' : '찾는 중'} onCancel={() => turnBack(pane)} />
          : (
            <FileList
              pane={pane} groups={groups} view={view} columns={[]} dir={null} ready={ready}
              onOpen={(chosen) => void act.openEntries(pane.id, chosen)}
              onMenu={(at) => void openListMenu(pane.id, at)}
            />
          )}
        {ready && !problem && entries.length === 0 && <Nothing pane={pane} path={path} searching={query !== ''} />}
      </div>
      <Fold open={lost !== null}>{lost}</Fold>
      <Status
        pane={pane} shown={entries} total={source.length} searching={!ready && entries.length > 0}
        unknown={source.length === 0 && (!ready || !!problem)}
      />
    </>
  );
}

function Nothing({ pane, path, searching }: { pane: Pane; path: string; searching: boolean }) {
  const server = serverOf(path)!;
  if (searching) {
    return (
      <div className="empty">
        <p>일치하는 항목이 없습니다</p>
        <div><Button onClick={() => setQuery(pane.id, '')}>검색 지우기</Button></div>
      </div>
    );
  }
  const all = server === '';
  return (
    <div className="empty">
      <p>
        {all ? '찾은 컴퓨터가 없습니다. 이름이나 주소를 알면 바로 열 수 있습니다'
          : isLinux(server) ? '설치한 Linux가 없습니다' : '공유한 폴더가 없습니다'}
      </p>
      <div>
        {all && <Button onClick={() => useUi.setState({ typingPath: pane.id })}>주소 입력</Button>}
        <Button onClick={() => void host.openInExplorer(path).catch(report)}>기본 탐색기로 열기</Button>
      </div>
    </div>
  );
}
