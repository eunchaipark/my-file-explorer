/** 화면에서 쓰는 경로 계산. 규칙은 핵심의 paths.rs와 같다. */

let onWindows = true;

export function setWindowsPaths(value: boolean) {
  onWindows = value;
}

const separator = () => (onWindows ? '\\' : '/');

function trimEnd(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** 같은 경로인지 비교할 때 쓰는 값. Windows는 대소문자를 가리지 않는다. */
export function pathKey(path: string): string {
  const base = trimEnd(path);
  return onWindows ? base.replaceAll('/', '\\').toLowerCase() : base;
}

export const samePath = (a: string, b: string) => pathKey(a) === pathKey(b);

/** `child`가 `parent` 자신이거나 그 안에 있는지 */
export function isInside(child: string, parent: string): boolean {
  const [a, b] = [pathKey(child), pathKey(parent)];
  return a === b || a.startsWith(b.endsWith(separator()) ? b : b + separator());
}

/**
 * 옮기기 전의 경로가 지금은 어디인지 알려 주는 것을 만든다. 이름을 서로 바꿀 때처럼 같은 것을 여러 번 옮겼으면, 옮긴 차례대로 끝까지 따라간다.
 * 수천 개를 한꺼번에 옮기기도 하므로 옮긴 것과 하나하나 견주지 않고, 위 폴더로 거슬러 오르며 찾는다.
 */
export function follower(moved: [string, string][]): (path: string) => string {
  const turns = new Map<string, number[]>();
  moved.forEach(([from], turn) => {
    const key = pathKey(from);
    turns.set(key, [...(turns.get(key) ?? []), turn]);
  });
  const sep = separator();
  return (path) => {
    let at = path;
    for (let done = -1; ;) {
      let [next, length] = [Infinity, 0];
      for (let end = at.length; end > 0; end = at.lastIndexOf(sep, end - 1)) {
        const turn = turns.get(pathKey(at.slice(0, end)))?.find((one) => one > done) ?? Infinity;
        if (turn < next) [next, length] = [turn, end];
      }
      if (next === Infinity) return at;
      at = moved[next]![1] + at.slice(length);
      done = next;
    }
  };
}

/** 폴더와 그 안의 것을 함께 골랐으면 폴더만 남긴다. 안의 것은 폴더를 따라간다. */
export function outermost(paths: string[]): string[] {
  const keys = paths.map(pathKey);
  const chosen = new Set(keys);
  const up = (key: string) => key.slice(0, Math.max(key.lastIndexOf(separator()), 0));
  // 같은 폴더에 든 것이 대부분이라, 폴더마다 한 번만 알아본다.
  const known = new Map<string, boolean>([['', false]]);
  const covered = (key: string): boolean => {
    const before = known.get(key);
    if (before !== undefined) return before;
    const found = chosen.has(key) || covered(up(key));
    known.set(key, found);
    return found;
  };
  return paths.filter((_, i) => !covered(up(keys[i]!)));
}

/** 네트워크 전체. 그 안에 컴퓨터가 있고, 컴퓨터 안에 공유 폴더가 있다. */
const NETWORK = '\\\\';

/** 내 컴퓨터에 설치한 Linux가 모여 있는 곳. 주소만 다른 컴퓨터처럼 생겼다. */
export const isLinux = (server: string) => /^wsl(\.localhost|\$)$/i.test(server);

/** 다른 컴퓨터에 있는 곳이면 그 컴퓨터의 이름. 네트워크 전체면 빈 글자다. */
export const computerOf = (path: string): string | null => (onWindows ? (/^\\\\([^\\/]*)/.exec(path)?.[1] ?? null) : null);

/**
 * `\\서버`에서 서버의 이름. 네트워크 전체면 빈 글자, 폴더면 null.
 * 여기에는 파일이 아니라 컴퓨터나 공유 폴더가 들어 있어서 목록을 보는 것만 할 수 있다.
 */
export function serverOf(path: string): string | null {
  const name = onWindows ? /^\\\\([^\\/]*)\\*$/.exec(path)?.[1] : undefined;
  return name === undefined || name === '?' || name === '.' ? null : name;
}

/** 디스크마다 버린 것을 모아 두는 숨긴 폴더인지. 안에는 이름을 알아볼 수 없게 바뀐 파일뿐이다. */
export const isBin = (path: string) => onWindows && /^[a-z]:\\\$recycle\.bin\\*$/i.test(path);

/** 이 경로가 있는 드라이브나 공유 폴더 */
export function volumeOf(path: string): string {
  return (onWindows && /^\\\\[^\\]+\\[^\\]+/.exec(path)?.[0]) || crumbs(path)[0]!.path;
}

export interface Crumb {
  name: string;
  path: string;
}

/** 맨 위부터 이 폴더까지. 다른 컴퓨터의 폴더는 네트워크에서, Linux의 폴더는 Linux에서 시작한다. */
export function crumbs(path: string): Crumb[] {
  const sep = separator();
  const server = computerOf(path);
  if (server !== null) {
    const top = NETWORK + server;
    const list = isLinux(server) ? [{ name: 'Linux', path: top }]
      : [{ name: '네트워크', path: NETWORK }, ...(server ? [{ name: server, path: top }] : [])];
    for (const name of path.slice(top.length).split(/[\\/]+/).filter(Boolean)) {
      list.push({ name, path: `${list.at(-1)!.path}${sep}${name}` });
    }
    return list;
  }
  const root = onWindows ? (/^[a-z]:\\?/i.exec(path)?.[0] ?? '') : '/';
  if (!path.startsWith(root) || root === '') return [{ name: path, path }];
  const top = /^[a-z]:$/i.test(root) ? `${root}\\` : root;
  const list: Crumb[] = [{ name: /^[a-z]:\\$/i.test(top) ? top.slice(0, 2) : trimEnd(top), path: top }];
  let at = top;
  for (const name of path.slice(root.length).split(/[\\/]+/).filter(Boolean)) {
    at = at.endsWith(sep) ? at + name : at + sep + name;
    list.push({ name, path: at });
  }
  return list;
}

export const parentOf = (path: string): string | null => crumbs(path).at(-2)?.path ?? null;

export const nameOf = (path: string): string => crumbs(path).at(-1)?.name ?? path;

export function join(dir: string, name: string): string {
  return /[\\/]$/.test(dir) ? dir + name : dir + separator() + name;
}

/**
 * 문서에 적힌 상대 경로가 가리키는 파일. `folder`는 그 문서가 있는 폴더다.
 * 인터넷 주소나 다른 드라이브처럼 이 폴더에서 이어지지 않는 것은 null이고, `..`로 드라이브 밖까지 나가지 못한다.
 */
export function resolveRelative(folder: string, link: string): string | null {
  const [text] = link.split(/[?#]/);
  let relative = text!;
  try {
    relative = decodeURIComponent(relative);
  } catch {
    // %가 그대로 적힌 이름이다.
  }
  if (!relative || /^([a-z][a-z\d+.-]*:|[\\/])/i.test(relative)) return null;
  const top = volumeOf(folder);
  let at = folder;
  for (const part of relative.split(/[\\/]+/)) {
    if (part === '..') at = samePath(at, top) ? at : (parentOf(at) ?? at);
    else if (part && part !== '.') at = join(at, part);
  }
  return at;
}

/** 이름과 확장자(점 포함). 폴더와 `.gitignore`는 통째로 이름이다. */
export function splitName(name: string, isDir: boolean): [string, string] {
  const dot = name.lastIndexOf('.');
  return isDir || dot <= 0 ? [name, ''] : [name.slice(0, dot), name.slice(dot)];
}

export const extOf = (name: string): string => splitName(name, false)[1].slice(1).toLowerCase();
