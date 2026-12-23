import { Network, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as act from '../actions';
import type { Disk, Entry } from '../bindings/core';
import { useCurrentFolder } from './Sidebar';
import { count, diskSize, fileSize, fullDate, toward, when } from '../lib/format';
import { host } from '../lib/host';
import { diskIcon, isProgram, kindOf } from '../lib/kinds';
import { useSoftChange } from '../lib/motion';
import { extOf, parentOf, pathKey, samePath } from '../lib/paths';
import { openConnectionMenu, openDiskMenu } from '../menus';
import { connectionOf, placeName, shownName, useCore } from '../state/core';
import { useDirs } from '../state/dirs';
import { programsOf, startMeasuring, stopMeasuring, useMeasured, useProgramNames } from '../state/places';
import { activePane, folder, go, pathOf, placeOf, useTabs } from '../state/tabs';
import type { At } from '../state/ui';
import { Bar, Button, FileIcon, levelOf, LevelText } from './parts';

/** 하나를 고르면 그 정보, 아니면 디스크 용량 */
export function RightPanel() {
  const chosen = useTabs((state) => {
    if (!state.tabs.length) return null;
    const pane = activePane(state);
    return !['trash', 'network'].includes(placeOf(pane).kind) && pane.selected.size === 1 ? [...pane.selected][0]! : null;
  });
  const entry = useEntry(chosen);
  const panel = useRef<HTMLElement>(null);
  useSoftChange(panel, entry ? 'info' : 'disks');
  return (
    <aside ref={panel} className="panel" aria-label="오른쪽 패널" data-area="panel">
      {entry ? <Info entry={entry} /> : <Disks />}
    </aside>
  );
}

/** 보고 있는 폴더에서 먼저 찾고, 최근 파일처럼 거기에 없는 것은 물어본다. */
function useEntry(path: string | null): Entry | null {
  const dir = path === null ? '' : pathKey(parentOf(path) ?? '');
  const listed = useDirs((state) => (path === null ? undefined : state[dir]?.entries.find((entry) => entry.path === path)));
  const [asked, setAsked] = useState<Entry | null>(null);
  const missing = path !== null && !listed;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    void host.entry(path).then((entry) => live && setAsked(entry), () => live && setAsked(null));
    return () => void (live = false);
  }, [path, missing]);
  if (listed) return listed;
  return path !== null && asked && samePath(asked.path, path) ? asked : null;
}

function Disks() {
  const disks = useCore((state) => state.disks);
  const ready = disks.filter((disk) => disk.ready);
  const path = useTabs((state) => (state.tabs.length ? pathOf(activePane(state)) : null));
  const connection = useCore((state) => (path === null ? undefined : connectionOf(state, path)));
  const space = connection?.space;
  return (
    <>
      <h2>저장 공간</h2>
      {connection && space && (
        <DiskCard
          key={connection.path} disk={{ path: connection.path, name: connection.name, ...space }} icon={Network} first
          onMenu={(at) => openConnectionMenu(connection, at)}
        />
      )}
      {ready.map((disk, index) => (
        <DiskCard key={disk.path} disk={disk} icon={diskIcon(disk)} first={index === 0 && !space} onMenu={(at) => openDiskMenu(disk, at)} />
      ))}
    </>
  );
}

interface DiskCardProps {
  disk: Pick<Disk, 'path' | 'name' | 'total' | 'free'>;
  icon: LucideIcon;
  first: boolean;
  onMenu: (at: At) => void;
}

function DiskCard({ disk, icon: Icon, first, onMenu }: DiskCardProps) {
  const level = levelOf(disk);
  const used = disk.total - disk.free;
  return (
    <button
      type="button" className="card disk-card" data-first={first || undefined} data-drop-dir={disk.path}
      onClick={() => go(activePane().id, folder(disk.path))}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className="disk-head">
        <Icon size={16} strokeWidth={1.5} />
        <span className="cut" data-tip={disk.name}>{disk.name}</span>
        <LevelText level={level} />
      </div>
      <div className="disk-free">{diskSize(disk.free)}</div>
      <div className="disk-note">사용 가능</div>
      <Bar value={used / disk.total} level={level} label={`${disk.name} 사용량`} />
      <div className="disk-total"><span>사용 {diskSize(used)}</span><span>전체 {diskSize(disk.total)}</span></div>
    </button>
  );
}

function Info({ entry }: { entry: Entry }) {
  const showExtensions = useCore((state) => state.settings.showExtensions);
  const state = useCore();
  const here = useCurrentFolder();
  const parent = parentOf(entry.path);
  const program = useProgramNames((names) => names[extOf(entry.name)]?.default);
  useEffect(() => {
    if (!entry.isDir && !isProgram(entry.name)) void programsOf(entry.path);
  }, [entry.path, entry.isDir, entry.name]);
  return (
    <>
      <h2>정보</h2>
      <div className="card info">
        <FileIcon key={entry.path} entry={entry} />
        <h3>{shownName(entry, showExtensions)}</h3>
        <p className="info-kind">{kindOf(entry).label}</p>
        <dl>
          <dt>크기</dt>
          <dd>{entry.isDir ? <FolderSize path={entry.path} /> : fileSize(entry.size)}</dd>
          <dt>수정</dt>
          <dd data-tip={fullDate(entry.modified)} data-tip-always="">{when(entry.modified)}</dd>
          {entry.created > 0 && (
            <>
              <dt>만듦</dt>
              <dd data-tip={fullDate(entry.created)} data-tip-always="">{when(entry.created)}</dd>
            </>
          )}
          {parent && (
            <>
              <dt>위치</dt>
              <dd>
                {here && samePath(here, parent) ? parent : (
                  <button type="button" className="link" data-tip={parent} onClick={() => act.revealIn(activePane().id, entry.path)}>
                    {placeName(state, parent)}
                  </button>
                )}
              </dd>
            </>
          )}
        </dl>
        <Button onClick={() => void act.openEntry(activePane().id, entry)}>
          {program && !entry.isDir && !isProgram(entry.name) ? `${toward(program.name)} 열기` : '열기'}
        </Button>
      </div>
    </>
  );
}

/** 누를 때만 센다. 큰 폴더는 오래 걸려서 중간에 멈출 수 있다. */
function FolderSize({ path }: { path: string }) {
  const { path: measured, size } = useMeasured();
  if (measured !== path || !size) {
    return <button type="button" className="link" onClick={() => startMeasuring(path)}>크기 계산</button>;
  }
  const inside = `파일 ${count(size.files)}개, 폴더 ${count(size.folders)}개`;
  return (
    <>
      {fileSize(size.bytes)}{size.done ? '' : '…'}
      <br />
      {inside}
      {!size.done && <> <button type="button" className="link" onClick={stopMeasuring}>멈추기</button></>}
    </>
  );
}
