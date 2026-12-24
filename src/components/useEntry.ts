import { useEffect, useState } from 'react';
import type { Entry } from '../bindings/core';
import { host } from '../lib/host';
import { parentOf, pathKey, samePath } from '../lib/paths';
import { useDirs } from '../state/dirs';

/** 보고 있는 폴더에서 먼저 찾고, 최근 파일처럼 거기에 없는 것은 물어본다. 다른 프로그램을 쓰다 돌아오면 다시 물어본다. */
export function useEntry(path: string | null): Entry | null {
  const dir = path === null ? '' : pathKey(parentOf(path) ?? '');
  const listed = useDirs((state) => (path === null ? undefined : state[dir]?.entries.find((entry) => entry.path === path)));
  const [asked, setAsked] = useState<Entry | null>(null);
  const missing = path !== null && !listed;
  useEffect(() => {
    if (!missing) return;
    let live = true;
    const ask = () => void host.entry(path).then((entry) => live && setAsked(entry), () => live && setAsked(null));
    ask();
    window.addEventListener('focus', ask);
    return () => {
      live = false;
      window.removeEventListener('focus', ask);
    };
  }, [path, missing]);
  if (listed) return listed;
  return path !== null && asked && samePath(asked.path, path) ? asked : null;
}
