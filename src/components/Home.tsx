import { Star } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import * as act from '../actions';
import type { Disk, Entry, FrequentFolder, RecentItem } from '../bindings/core';
import { watchDrag } from '../drag';
import { daysAgo, diskSize, fullDate, when, whenInGroup } from '../lib/format';
import { matches } from '../lib/hangul';
import { diskIcon, FOLDER, kindOf, type KindGroup } from '../lib/kinds';
import { useSoftChange } from '../lib/motion';
import { nameOf } from '../lib/paths';
import { openDiskMenu, openFrequentMenu, openRecentMenu } from '../menus';
import { useCore } from '../state/core';
import { refreshHome, usePlaces } from '../state/places';
import { registerList } from '../state/shown';
import { folder, go, openTab, rememberScroll, scrollOf, searchDeep, setSelection, type Pane } from '../state/tabs';
import { openDialog, type At } from '../state/ui';
import { Bar, Button, EntryName, FileIcon, IconButton, levelOf, LevelText, Name, Segmented } from './parts';

const at = (event: { clientX: number; clientY: number }): At => ({ x: event.clientX, y: event.clientY });

const KINDS: { value: KindGroup | 'all'; label: string }[] = [
  { value: 'all', label: '전체' }, { value: 'document', label: '문서' }, { value: 'image', label: '이미지' }, { value: 'media', label: '미디어' },
];

const FIRST = 12;
const MOST = 200;

const asEntry = (item: RecentItem): Entry => ({
  name: item.name, path: item.path, isDir: false, size: item.size, modified: item.time, created: 0,
  hidden: false, system: false, readOnly: false, isLink: false,
});

const dayGroup = (time: number) => {
  const days = daysAgo(time);
  return days <= 0 ? '오늘' : days === 1 ? '어제' : days < 7 ? '지난 7일' : '이전';
};

export function Home({ pane }: { pane: Pane }) {
  const frequent = usePlaces((state) => state.frequent);
  const recent = usePlaces((state) => state.recent);
  const disks = useCore((state) => state.disks);
  const noFavorites = useCore((state) => state.favorites.length === 0);
  const [kind, setKind] = useState<KindGroup | 'all'>('all');
  const [all, setAll] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const typed = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useSoftChange(list, kind);
  useEffect(() => refreshHome(true), []);

  const query = pane.query.trim();
  const folders = (frequent ?? []).filter((item) => !query || matches(item.name, query));
  const files = useMemo(
    () => (recent ?? []).filter((item) => (kind === 'all' || kindOf({ name: item.name, isDir: false }).group === kind) && (!query || matches(item.name, query))),
    [recent, kind, query],
  );
  const shown = useMemo(() => files.slice(0, all || query ? MOST : FIRST), [files, all, query]);
  const entries = useMemo(() => shown.map(asEntry), [shown]);

  const start = useRef(scrollOf(pane.id));
  useEffect(() => {
    if (!recent || !frequent || !start.current) return;
    if (scroller.current) scroller.current.scrollTop = start.current;
    start.current = 0;
  }, [recent, frequent]);

  useEffect(() => registerList(pane.id, {
    entries,
    step: (index, dx, dy) => Math.min(Math.max(index + dx + dy, 0), entries.length - 1),
    page: (index, direction) => Math.min(Math.max(index + direction * 10, 0), entries.length - 1),
    reveal: (index) => rowAt(index)?.scrollIntoView({ block: 'nearest' }),
    focus: () => typed.current?.focus({ preventScroll: true }),
    pointOf: (index) => {
      const box = rowAt(index)?.getBoundingClientRect();
      return { x: (box?.left ?? 0) + 40, y: (box?.bottom ?? 0) - 8 };
    },
  }), [pane.id, entries]);
  const rowAt = (index: number) => scroller.current?.querySelector(`[data-i="${index}"]`);

  useEffect(() => {
    if (!document.activeElement?.matches('input')) typed.current?.focus({ preventScroll: true });
  }, []);

  let group = '';
  return (
    <div className="pane-body">
      <button ref={typed} type="button" className="typed" tabIndex={-1} aria-label="홈" />
      <div
        ref={scroller} className="scroller" data-scroll
        onScroll={(event) => rememberScroll(pane.id, event.currentTarget.scrollTop)}
        onMouseDown={(event) => {
          event.preventDefault();
          typed.current?.focus({ preventScroll: true });
        }}
        onPointerDown={(event) => (event.target as Element).closest('[data-i], button') || setSelection(pane.id, [], null)}
        onContextMenu={(event) => event.preventDefault()}
      >
        {recent && frequent && (
          <div className="home">
            {noFavorites && !query && (
              <div className="home-start">
                <p>자주 가는 폴더를 등록하면 여기서 바로 열 수 있습니다</p>
                <Button kind="primary" onClick={() => openDialog({ kind: 'addFavorite', path: null })}>폴더 등록</Button>
              </div>
            )}
            {folders.length > 0 && (
              <>
                <h2>자주 가는 폴더</h2>
                <div className="cards">{folders.map((item) => <FolderCard key={item.path} pane={pane} item={item} />)}</div>
              </>
            )}
            {!query && (
              <div className="home-disks">
                <h2>저장 공간</h2>
                <div className="cards">{disks.filter((disk) => disk.ready).map((disk) => <DiskCard key={disk.path} pane={pane} disk={disk} />)}</div>
              </div>
            )}
            <div className="home-head">
              <h2>최근 파일</h2>
              <Segmented label="종류 고르기" value={kind} options={KINDS} onChange={setKind} />
            </div>
            <div ref={list} className="recents">
              {shown.map((item, index) => {
                const label = dayGroup(item.time);
                const head = label !== group && <p className="home-group">{(group = label)}</p>;
                return (
                  <div key={item.path} style={{ display: 'contents' } as CSSProperties}>
                    {head}
                    <RecentRow pane={pane} item={item} index={index} />
                  </div>
                );
              })}
              {files.length === 0 && (
                <div className="home-none">
                  <p>{query ? '일치하는 항목이 없습니다' : kind === 'all' ? '최근에 연 파일이 여기에 나타납니다' : '이 종류의 최근 파일이 없습니다'}</p>
                  {query && <Button onClick={() => searchDeep(pane.id)}>내 폴더 전체에서 찾기</Button>}
                </div>
              )}
            </div>
            {!query && files.length > shown.length && !all && <Button onClick={() => setAll(true)}>더 보기</Button>}
          </div>
        )}
      </div>
    </div>
  );
}

function RecentRow({ pane, item, index }: { pane: Pane; item: RecentItem; index: number }) {
  const known = useCore((state) => state.known);
  const singleClick = useCore((state) => state.settings.singleClick);
  const entry = { path: item.path, name: item.name, isDir: false, modified: item.time };
  const open = () => void act.openEntry(pane.id, entry);
  const where = known.find((other) => other.path === item.folder)?.name ?? nameOf(item.folder).normalize('NFC');
  return (
    <div
      className="recent" role="option" aria-selected={pane.selected.has(item.path)} data-i={index}
      onPointerDown={(event) => {
        setSelection(pane.id, [item.path], item.path);
        if (event.button !== 1) {
          watchDrag(event, () => ({
            kind: 'files', paths: [item.path], allFolders: false, name: item.name, icon: kindOf(entry).icon, byRight: event.button === 2,
          }));
        }
      }}
      onClick={() => singleClick && open()}
      onDoubleClick={() => singleClick || open()}
      onContextMenu={(event) => {
        event.preventDefault();
        void openRecentMenu(pane.id, item, at(event));
      }}
    >
      <span className="first"><FileIcon entry={entry} /><EntryName entry={entry} /></span>
      <small className="cut" data-tip={item.folder} data-tip-short="">{where}</small>
      <small data-tip={fullDate(item.time)} data-tip-short="">{whenInGroup(item.time)}</small>
    </div>
  );
}

function FolderCard({ pane, item }: { pane: Pane; item: FrequentFolder }) {
  const place = folder(item.path);
  const news = [item.newFiles > 0 && `새 파일 ${item.newFiles}개`, item.lastChanged && when(item.lastChanged)].filter(Boolean).join(' · ');
  return (
    <div className="folder-card" data-drop-dir={item.path} data-drop-name={item.name}>
      <button
        type="button"
        onClick={() => go(pane.id, place)}
        onAuxClick={(event) => event.button === 1 && openTab(place, { activate: false })}
        onPointerDown={(event) => event.button === 0 && watchDrag(event, () => ({ kind: 'place', place, name: item.name, icon: FOLDER.icon }))}
        onContextMenu={(event) => {
          event.preventDefault();
          openFrequentMenu(item, at(event));
        }}
      >
        <FOLDER.icon size={16} strokeWidth={1.5} />
        <span className="lines">
          <strong className="cut" data-tip={item.name}>{item.name}</strong>
          <small className="cut">{item.missing ? '폴더를 찾을 수 없습니다' : news || '비어 있음'}</small>
        </span>
      </button>
      {!item.favorite && <IconButton icon={Star} label="즐겨찾기 등록" onClick={() => void act.addFavorite(item.path)} />}
    </div>
  );
}

function DiskCard({ pane, disk }: { pane: Pane; disk: Disk }) {
  const Icon = diskIcon(disk);
  const level = levelOf(disk);
  return (
    <div className="folder-card" data-drop-dir={disk.path} data-drop-name={disk.name}>
      <button
        type="button"
        onClick={() => go(pane.id, folder(disk.path))}
        onContextMenu={(event) => {
          event.preventDefault();
          openDiskMenu(disk, at(event));
        }}
      >
        <Icon size={16} strokeWidth={1.5} />
        <span className="lines home-disk">
          <Name text={disk.name} isDir />
          <Bar value={1 - disk.free / disk.total} level={level} label={`${disk.name} 사용량`} />
          <small className="cut">{diskSize(disk.free)} 사용 가능 · 전체 {diskSize(disk.total)}</small>
        </span>
      </button>
      <LevelText level={level} />
    </div>
  );
}
