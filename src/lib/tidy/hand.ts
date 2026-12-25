/** 손으로 고치기. 추천한 것 위에 덧적기만 하므로, 규칙을 바꿔도 남고 하나씩 거둘 수 있다. */

import type { Hand, Place, Target, Wish } from './plan';

/** 이름으로 쓸 수 없으면 그 까닭. 핵심의 `validate_name`과 같은 말이다. */
export function problemIn(name: string): string | null {
  if (!name.trim()) return '이름을 입력해 주세요';
  if (/[<>:"/\\|?*\x00-\x1f\x7f-\x9f]/.test(name)) return '이름에 \\ / : * ? " < > | 문자는 쓸 수 없습니다';
  if (/[. ]$/.test(name)) return '이름은 마침표나 빈칸으로 끝날 수 없습니다';
  if (name.length > 255) return '이름이 너무 깁니다';
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(?:\.|$)/i.test(name) ? 'Windows가 쓰는 이름이라 사용할 수 없습니다' : null;
}

/**
 * 폴더에 그 이름을 쓸 수 없으면 그 까닭. 있던 폴더끼리는 이름이 같을 수 없다.
 * 새로 만들 폴더에 이미 있는 이름을 적는 것은 거기에 합치라는 뜻이라 막지 않는다.
 */
export function clashIn(places: readonly Place[], key: string, name: string): string | null {
  const same = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
  const place = places.find((one) => one.key === key);
  const taken = place && place.was !== null && places.some((one) => one !== place && one.parent === place.parent && one.was !== null && !one.gone && same(one.name, name));
  return taken ? '같은 이름의 폴더가 이미 있습니다' : null;
}

const changed = (wish: Wish, hand: Partial<Hand>): Wish => ({ ...wish, hand: { ...wish.hand, ...hand } });

function without<T>(record: Readonly<Record<string, T>>, keys: readonly string[]): Readonly<Record<string, T>> {
  if (!keys.some((key) => key in record)) return record;
  const gone = new Set(keys);
  return Object.fromEntries(Object.entries(record).filter(([key]) => !gone.has(key)));
}

function except(list: readonly string[], paths: readonly string[]): readonly string[] {
  const gone = new Set(paths);
  return list.some((path) => gone.has(path)) ? list.filter((path) => !gone.has(path)) : list;
}

/** 파일의 새 이름을 정한다. */
export const nameFile = (wish: Wish, path: string, name: string): Wish =>
  changed(wish, { names: { ...wish.hand.names, [path]: name }, out: except(wish.hand.out, [path]) });

/** 다른 폴더로 보낸다. 빼 두었던 것이면 다시 넣는다. */
export const sendTo = (wish: Wish, paths: readonly string[], target: Target): Wish =>
  changed(wish, { places: { ...wish.hand.places, ...Object.fromEntries(paths.map((path) => [path, target])) }, out: except(wish.hand.out, paths) });

/** 파일이나 있던 폴더를 빼 둔다. 정해 둔 이름과 자리도 거둔다. */
export const leaveOut = (wish: Wish, paths: readonly string[]): Wish =>
  changed(wish, {
    names: without(wish.hand.names, paths), places: without(wish.hand.places, paths), folders: without(wish.hand.folders, paths),
    out: [...except(wish.hand.out, paths), ...paths],
  });

/** 손댄 것을 거두고 처음 제안으로 돌아간다. 파일이면 경로를, 폴더면 열쇠를 넣는다. */
export const suggestAgain = (wish: Wish, paths: readonly string[]): Wish =>
  changed(wish, {
    names: without(wish.hand.names, paths), places: without(wish.hand.places, paths), folders: without(wish.hand.folders, paths),
    out: except(wish.hand.out, paths),
  });

export const isTouched = ({ hand: { names, places, folders, out } }: Wish, path: string) =>
  path in names || path in places || path in folders || out.includes(path);

/** 폴더의 이름을 정한다. */
export const nameFolder = (wish: Wish, key: string, name: string): Wish =>
  changed(wish, { folders: { ...wish.hand.folders, [key]: { ...wish.hand.folders[key], name } }, out: except(wish.hand.out, [key]) });

/** 새 폴더에 넣으려던 것을 `into`로 보낸다. 빈 글자면 새 폴더를 만들지 않고 제자리에 둔다. */
export const mergeFolder = (wish: Wish, key: string, into: string): Wish =>
  changed(wish, { folders: { ...wish.hand.folders, [key]: { ...wish.hand.folders[key], into } } });
