import { Network, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import * as act from '../actions';
import type { Disk, Entry } from '../bindings/core';
import { useCurrentFolder } from './Sidebar';
import { count, diskSize, fileSize, fullDate, toward, when } from '../lib/format';
import { diskIcon, isProgram, isArchive, kindOf } from '../lib/kinds';
import { useSoftChange } from '../lib/motion';
import { extOf, nameOf, onServer, parentOf, samePath } from '../lib/paths';
import { openConnectionMenu, openDiskMenu, openPanelMenu } from '../menus';
import { canClean } from '../state/clean';
import { connectionOf, placeName, shownName, useCore } from '../state/core';
import { chosenOne, usePanel } from '../state/panel';
import { isOwnArchive, programsOf, startMeasuring, stopMeasuring, useMeasured, useProgramNames } from '../state/places';
import { canSurvey, seenBy, useSurvey } from '../state/survey';
import { activePane, folder, go, isBesides, LEFT, openClean, openSurvey, pathOf, previewed, useTabs } from '../state/tabs';
import { useUi, type At } from '../state/ui';
import { isNarrow } from '../state/widths';
import { unpack } from '../zip';
import { Bar, Button, FileIcon, levelOf, LevelText, PathName } from './parts';
import { SmallPreview } from './preview/SmallPreview';
import { useEntry } from './useEntry';

/** 고른 것의 미리보기와 정보. 고른 것이 없는데 버튼을 눌러 열었으면 저장 공간 */
export function RightPanel() {
  const found = useEntry(useTabs(chosenOne));
  const asked = usePanel((state) => state.held);
  const over = useUi((state) => state.panelOver);
  const here = useCurrentFolder();
  // 접히는 동안에는 보던 것을 그대로 보여 줌. 어느 폴더에서 보던 것인지도 함께 둠
  const last = useRef<{ entry: Entry; here: string | null } | null>(null);
  if (found) last.current = { entry: found, here };
  const shown = found || !(asked || over) ? last.current : null;
  const entry = shown?.entry ?? null;
  // 지웠거나 옮겨 간 것은 흐리게 두고 누르지 못하게 함. 손을 멈추면 접힘
  const gone = useTabs((state) => state.tabs.length > 0 && activePane(state).selected === LEFT) && !found && entry !== null;
  const panel = useRef<HTMLElement>(null);
  useSoftChange(panel, entry ? 'info' : 'disks');
  return (
    <aside
      ref={panel} className="panel" aria-label="오른쪽 패널" data-area="panel" inert={gone}
      onContextMenu={(event) => openPanelMenu({ x: event.clientX, y: event.clientY })}
    >
      {shown ? <Info {...shown} /> : <Disks />}
    </aside>
  );
}

/** 패널이 나와 있거나 곧 나올지. 접어 두었거나 크게 미리 보는 동안에는 작은 미리보기를 읽지 않음 */
function usePanelShown(): boolean {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    const measure = () => setNarrow(isNarrow());
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const over = useUi((state) => state.panelOver);
  const beside = useCore((state) => state.settings.rightPanel);
  const held = usePanel((state) => state.held);
  const alone = useTabs((state) => state.tabs.length > 0 && state.shown.length < 2 && previewed(state) === null);
  return alone && (narrow ? over : beside || held);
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
    <div
      className="card disk-card" data-first={first || undefined} data-drop-dir={disk.path}
      onContextMenu={(event) => {
        // 패널의 메뉴가 뒤이어 열리지 않게 함
        event.stopPropagation();
        onMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className="disk-head">
        <Icon size={16} strokeWidth={1.5} />
        <button type="button" data-tip={disk.name} onClick={() => go(activePane().id, folder(disk.path))}><span className="cut">{disk.name}</span></button>
        <LevelText level={level} />
      </div>
      <div className="disk-left"><strong className="disk-free">{diskSize(disk.free)}</strong><small>사용 가능</small></div>
      <Bar value={used / disk.total} level={level} label={`${disk.name} 사용량`} />
      <div className="disk-total"><span>사용 {diskSize(used)}</span><span>전체 {diskSize(disk.total)}</span></div>
      <div className="disk-links">
        {canSurvey(disk.path) && <button type="button" className="link" onClick={() => openSurvey(activePane().id, disk.path)}>용량 살펴보기</button>}
        {canClean(disk.path) && <button type="button" className="link" onClick={() => openClean(activePane().id, disk.path)}>디스크 정리</button>}
      </div>
    </div>
  );
}

function Info({ entry, here }: { entry: Entry; here: string | null }) {
  const { showExtensions, panelPreview, panelInfo } = useCore((state) => state.settings);
  const shown = usePanelShown();
  const state = useCore();
  const parent = parentOf(entry.path);
  // 단으로 볼 때는 고른 폴더의 안이 옆 단에 나와 있음
  const beside = useTabs((tabs) => entry.isDir && isBesides(activePane(tabs), entry.path));
  const program = useProgramNames((names) => names[extOf(entry.name)]?.default);
  useEffect(() => {
    if (!entry.isDir && !isProgram(entry.name)) void programsOf(entry.path);
  }, [entry.path, entry.isDir, entry.name]);
  return (
    <>
      <h2>정보</h2>
      <div className="card info">
        {panelPreview ? <SmallPreview entry={entry} shown={shown} bare={beside} /> : <FileIcon key={entry.path} entry={entry} />}
        <h3>{shownName(entry, showExtensions)}</h3>
        <p className="info-kind">{kindOf(entry).label}</p>
        <dl hidden={!panelInfo}>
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
                {here && samePath(here, parent) ? <PathName text={parent} /> : (
                  <button type="button" className="link" onClick={() => act.revealIn(activePane().id, entry.path)}>
                    <PathName text={placeName(state, parent)} tip={parent} />
                  </button>
                )}
              </dd>
            </>
          )}
        </dl>
        <div className="info-does">
          {!entry.isDir && isArchive(entry.name) && !onServer(entry.path) && <Button kind="primary" onClick={() => void unpack([entry.path])}>압축 풀기</Button>}
          <Button onClick={() => void act.openEntry(activePane().id, entry)}>
            {program && !entry.isDir && !isProgram(entry.name) && !isOwnArchive(entry.name, program) ? `${toward(program.name)} 열기` : '열기'}
          </Button>
        </div>
      </div>
    </>
  );
}

/** 누를 때만 셈. 큰 폴더는 오래 걸려서 중간에 멈출 수 있음 */
function FolderSize({ path }: { path: string }) {
  const { path: measured, size } = useMeasured();
  // 용량을 살펴보는 중이면 이미 센 것을 보여 줌
  const pane = useTabs(activePane);
  const counted = useSurvey((state) => seenBy(state, pane)?.items.find((item) => item.name === nameOf(path)));
  if (counted && measured !== path) return <>{fileSize(counted.bytes)}{counted.done ? '' : '…'}</>;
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
