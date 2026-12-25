/** 계획을 짜기 전에 파일 안에서 읽어 올 것을 고른다. 이름만으로 알 수 있는 파일은 열지 않는다. */

import type { TidyLook } from '../../bindings/core';
import { extOf } from '../paths';
import { itemsOf, spotsOf, type Item } from './items';
import type { Scope } from './plan';

/** 핵심이 찍은 때를 읽을 수 있는 것 */
const SHOT = new Set('jpg jpeg jfif heic heif avif tif tiff png webp dng cr2 nef arw orf rw2 raf mp4 m4v mov 3gp 3g2 m4a'.split(' '));
/** 핵심이 첫 줄을 읽을 수 있는 것 */
const PAPER = new Set('hwp hwpx doc docx docm ppt pptx pptm xls xlsx xlsm xlsb txt md markdown'.split(' '));

const paths = new WeakMap<TidyLook, string[]>();

/** 파일마다 정리하는 폴더에서부터의 자리 */
export function pathsOf(look: TidyLook): string[] {
  let list = paths.get(look);
  if (!list) {
    const dirs = look.folders.map(({ path }) => (path ? `${path}/` : ''));
    paths.set(look, (list = look.files.map(({ folder, name }) => dirs[folder]! + name)));
  }
  return list;
}

/** 안을 읽어야 이름이나 날짜를 알 수 있는지 */
function isDim({ name, file }: Item): boolean {
  const ext = extOf(file.name);
  if (PAPER.has(ext)) return name.blank;
  return SHOT.has(ext) && name.epoch === null && !name.day?.time && (!name.day || name.made !== null || name.blank);
}

/** 안을 읽을 파일의 번호. 이름을 지어 줄 폴더에 든 것도 들어간다. 언제 찍은 사진인지가 그 폴더의 이름이 되기도 한다. */
export function dimIn(look: TidyLook, scope: Scope): number[] {
  const spots = spotsOf(look);
  const inUnnamed = new Map<string, boolean>();
  for (const { path, unnamed } of spots) inUnnamed.set(path, unnamed || (path !== '' && inUnnamed.get(path.slice(0, Math.max(0, path.lastIndexOf('/'))))!));
  return itemsOf(look).filter((item) => {
    const { folder } = item.file;
    return !item.left && (folder === 0 || scope !== 'here' || inUnnamed.get(spots[folder]!.path)) && isDim(item);
  }).map(({ at }) => at);
}

/** 크기와 확장자가 같아서 똑같은 파일일지도 모르는 것끼리. 금방 비교할 수 있는 작은 것부터 온다. */
export function alikeIn(look: TidyLook, scope: Scope): number[][] {
  const groups = new Map<string, Item[]>();
  for (const item of itemsOf(look)) {
    const { size, name } = item.file;
    if (!size || item.left === 'hidden' || item.left === 'partial') continue;
    const key = `${size} ${extOf(name)}`;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].filter((group) => group.length > 1 && group.some(({ left, file }) => !left && (file.folder === 0 || scope !== 'here')))
    .sort(([a], [b]) => a!.file.size - b!.file.size).map((group) => group.map(({ at }) => at));
}
