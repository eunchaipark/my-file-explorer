import { useEffect, useMemo, useState } from 'react';
import type { Entry, FolderView, TrashEntry } from '../bindings/core';
import { fileSize, fullDate, when } from '../lib/format';
import { matches } from '../lib/hangul';
import { sortEntries, type Group } from '../lib/sort';
import { openTrashMenu } from '../menus';
import { placeName, useCore, viewOf } from '../state/core';
import { refreshTrash, usePlaces } from '../state/places';
import type { Pane } from '../state/tabs';
import { FileList } from './FileList';
import type { ListColumn } from './FileRow';
import { Status } from './Pane';

/** 목록은 경로로 항목을 구분한다. 휴지통에서는 번호가 그 자리를 대신한다. */
const asEntry = (item: TrashEntry): Entry => ({
  name: item.name, path: item.id, isDir: item.isDir, size: item.size, modified: item.deleted, created: item.deleted,
  hidden: false, system: false, readOnly: false, isLink: false,
});

export function Trash({ pane }: { pane: Pane }) {
  const items = usePlaces((state) => state.trash);
  const error = usePlaces((state) => state.trashError);
  const base = useCore((state) => viewOf(state, null));
  const [order, setOrder] = useState<Pick<FolderView, 'sort' | 'descending'>>({ sort: 'modified', descending: true });
  useEffect(() => refreshTrash(true), []);

  const query = pane.query.trim();
  const groups = useMemo<Group[]>(() => {
    const entries = (items ?? []).filter((item) => !query || matches(item.name, query)).map(asEntry);
    return [{ label: '', entries: sortEntries(entries, order.sort, order.descending) }];
  }, [items, query, order]);
  const columns = useMemo<ListColumn[]>(() => {
    const folderOf = new Map(items?.map((item) => [item.id, item.originalFolder]));
    return [
      { key: 'where', label: '원래 위치', width: 200, text: (entry) => placeName(useCore.getState(), folderOf.get(entry.path) ?? ''), tip: (entry) => folderOf.get(entry.path) ?? '' },
      { key: 'modified', label: '지운 날짜', width: 120, text: (entry) => when(entry.modified), tip: (entry) => fullDate(entry.modified) },
      { key: 'size', label: '크기', width: 80, end: true, text: (entry) => (entry.isDir ? '–' : fileSize(entry.size)) },
    ];
  }, [items]);
  const view = useMemo<FolderView>(() => ({ ...base, ...order, mode: 'details', group: null }), [base, order]);
  const { entries } = groups[0]!;
  const total = items?.length ?? 0;

  return (
    <>
      <div className="pane-body">
        {items && (
          <FileList
            pane={pane} groups={groups} view={view} columns={columns} dir={null} ready
            onSort={(sort) => setOrder((before) => ({ sort, descending: before.sort === sort ? !before.descending : false }))}
            onOpen={() => {}}
            onMenu={(at) => openTrashMenu(items.filter((item) => pane.selected.has(item.id)), total, at)}
          />
        )}
        {items && entries.length === 0 && (
          <div className="empty"><p>{error ? '휴지통을 읽을 수 없습니다' : query ? '일치하는 항목이 없습니다' : '휴지통이 비어 있습니다'}</p></div>
        )}
      </div>
      <Status pane={pane} shown={entries} total={total} />
    </>
  );
}
