import { ArrowUp, Network } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { host, toAppError } from '../../lib/host';
import { diskIcon, FOLDER, kindOf, locationIcon } from '../../lib/kinds';
import { pathKey, samePath, serverOf } from '../../lib/paths';
import { compareNames } from '../../lib/sort';
import { connectionOf, core, trail, useCore } from '../../state/core';
import { readDir, useDirs } from '../../state/dirs';
import { Fold } from '../Fold';

interface Props {
  value: string;
  onChange: (path: string) => void;
  problem: string | null;
}

/** 경로를 적거나 목록에서 골라 폴더를 정한다. 한 번 누르면 고르고, 두 번 누르면 들어간다. */
export function FolderPicker({ value, onChange, problem }: Props) {
  const disks = useCore((state) => state.disks);
  const known = useCore((state) => state.known);
  const connections = useCore((state) => state.connections);
  const locations = useCore((state) => state.locations);
  const showHidden = useCore((state) => state.settings.showHidden);
  const [dir, setDir] = useState<string | null>(value || null);
  const listed = useDirs((state) => (dir === null ? undefined : state[pathKey(dir)]));
  const timer = useRef(0);
  useEffect(() => {
    if (dir !== null) void readDir(dir, false, false);
  }, [dir]);

  const type = (text: string) => {
    onChange(text);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      if (!text.trim()) return setDir(null);
      // 글자를 치는 동안에는 접속하지 않는다. 다 적고 누르면 그때 접속한다.
      if (connectionOf(core(), text)?.live === false) return;
      const found = await host.resolve(text, null).catch(() => null);
      if (found?.kind === 'folder') setDir(found.path);
    }, 150);
  };
  const enter = (path: string | null) => {
    setDir(path);
    onChange(path ?? '');
  };

  const roots = [
    ...known.map((item) => ({ path: item.path, name: item.name, icon: FOLDER.icon })),
    ...connections.map((item) => ({ path: item.path, name: item.name, icon: Network })),
    ...disks.filter((disk) => disk.ready).map((disk) => ({ path: disk.path, name: disk.name, icon: diskIcon(disk) })),
    ...locations.map((location) => ({ path: location.path, name: location.name, icon: locationIcon(location) })),
  ];
  const inside = (listed?.entries ?? [])
    .filter((entry) => entry.isDir && (showHidden || !entry.hidden))
    .sort((a, b) => compareNames(a.name, b.name))
    .map((entry) => ({ path: entry.path, name: entry.name.normalize('NFC'), icon: kindOf(entry).icon }));
  const list = dir === null ? roots : inside;

  return (
    <div className="picker">
      <label>
        <span>폴더</span>
        <input
          className="field" value={value} placeholder={roots[0]?.path} spellCheck={false} autoComplete="off" autoFocus
          aria-invalid={problem !== null} onChange={(event) => type(event.target.value)}
        />
      </label>
      <Fold open={problem !== null}><p className="problem" role="alert">{problem}</p></Fold>
      <div className="picker-list" role="listbox" aria-label="폴더 고르기">
        {dir !== null && (
          <button type="button" onClick={() => enter(trail(core(), dir).at(-2)?.path ?? null)}>
            <ArrowUp size={16} strokeWidth={1.5} /><span className="cut">상위 폴더</span>
          </button>
        )}
        {list.map(({ path, name, icon: Icon }) => (
          <button
            key={path} type="button" role="option" aria-selected={value !== '' && samePath(value, path)}
            onClick={() => onChange(path)} onDoubleClick={() => enter(path)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowRight') return;
              event.preventDefault();
              enter(path);
            }}
          >
            <Icon size={16} strokeWidth={1.5} /><span className="cut" data-tip={name}>{name}</span>
          </button>
        ))}
        {dir !== null && listed?.ready && !list.length && <p>{listed.error ? '이 폴더를 열 수 없습니다' : '안에 폴더가 없습니다'}</p>}
      </div>
    </div>
  );
}

/** 적은 것이 실제로 있는 폴더인지 확인한다. 로그인을 그만두었으면 알릴 까닭도 없다. */
export async function checkFolder(text: string): Promise<{ path: string } | { problem: string | null }> {
  if (!text.trim()) return { problem: '폴더를 골라 주세요' };
  const found = await host.resolve(text, null).catch((error) => (toAppError(error).code === 'cancelled' ? 'cancelled' : null));
  if (found === 'cancelled') return { problem: null };
  if (found?.kind === 'address') return { problem: '등록하지 않은 주소입니다. 사이드바의 ‘연결’에서 먼저 등록해 주세요' };
  if (found?.kind !== 'folder') return { problem: '폴더를 찾을 수 없습니다' };
  return serverOf(found.path) === null ? { path: found.path } : { problem: '그 안에 있는 폴더를 골라 주세요' };
}
