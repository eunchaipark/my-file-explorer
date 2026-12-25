/** 파일마다 어떤 모습으로 미리 보여 줄지와, 묻지 않고 읽는 크기 */

import type { Entry } from '../bindings/core';
import { extOf } from './paths';
import { isShortcut } from './kinds';

export type ViewerKind = 'pdf' | 'hwp' | 'word' | 'slides' | 'sheets' | 'markdown' | 'picture' | 'video' | 'audio' | 'table' | 'text' | 'archive' | 'none';

const MB = 1024 * 1024;

const VIEWERS: [ViewerKind, string][] = [
  ['pdf', 'pdf'],
  ['hwp', 'hwp hwpx'],
  ['word', 'docx docm dotx dotm doc dot'],
  ['slides', 'pptx pptm ppsx ppsm potx potm ppt pps pot'],
  ['sheets', 'xlsx xlsm xltx xltm xlsb xls xlt'],
  ['markdown', 'md markdown'],
  ['picture', 'jpg jpeg jfif png apng gif webp avif svg bmp ico heic heif'],
  ['video', 'mp4 m4v mov webm'],
  ['audio', 'mp3 wav m4a m4b aac flac ogg oga opus'],
  ['table', 'csv tsv'],
  ['archive', 'zip'],
  // 글자가 아닌 것이 뻔한 파일은 읽어 보지 않는다.
  ['none', 'rtf odt ods odp cell show key'],
  ['none', 'tif tiff raw psd ai eps indd fig sketch mkv avi wmv mpg mpeg wma 7z rar tar gz tgz bz2 xz egg alz iso img vhd vhdx'],
  ['none', 'exe msi msix appx dll sys lnk ttf otf woff woff2 ttc bin dat db sqlite pdb obj o a lib class jar pyc'],
];

const BY_EXT = new Map(VIEWERS.flatMap(([viewer, exts]) => exts.split(' ').map((ext) => [ext, viewer] as const)));

/** 처음 보는 종류는 글자로 읽어 보고, 글자가 아니면 그때 알린다. */
export const viewerOf = (name: string): ViewerKind => BY_EXT.get(extOf(name)) ?? 'text';

const FIND: Partial<Record<ViewerKind, string>> = {
  pdf: '문서에서 찾기', hwp: '문서에서 찾기', word: '문서에서 찾기', slides: '슬라이드에서 찾기', sheets: '시트에서 찾기',
  markdown: '문서에서 찾기', text: '파일에서 찾기', table: '표에서 찾기', archive: '압축 파일에서 찾기',
};
/** 찾는 칸에 흐리게 적는 말. 찾을 글이 없는 종류에는 찾는 칸도 없다. */
export const findLabel = (name: string): string | undefined => FIND[viewerOf(name)];

/** 줄이 길면 다음 줄로 넘겨 보여 줄 글. 코드와 기록은 줄의 모양이 중요해 넘기지 않는다. */
export const isProse = (name: string) => ['', 'txt', 'md', 'markdown'].includes(extOf(name));

/** 이보다 크면 스스로 읽지 않고 물어본다. 영상과 음악은 보는 만큼만 읽어서 정해 두지 않는다. */
const LIMITS: Partial<Record<ViewerKind, number>> = {
  pdf: 100 * MB, hwp: 100 * MB, word: 100 * MB, slides: 100 * MB, sheets: 100 * MB, table: 100 * MB, picture: 50 * MB, markdown: 5 * MB, text: 5 * MB,
};
/** 다른 컴퓨터에 있는 것은 내려받아야 볼 수 있다. */
const REMOTE_LIMIT = 20 * MB;

/** `remote`는 다른 컴퓨터에 있는 파일인지. 압축 파일은 끝에 있는 목록만 읽으므로 크기와 상관없다. */
export function isTooBig(viewer: ViewerKind, size: number, remote: boolean): boolean {
  if (viewer === 'none' || viewer === 'archive') return false;
  return size > Math.min(LIMITS[viewer] ?? Infinity, remote ? REMOTE_LIMIT : Infinity);
}

/** 내용을 미리 볼 수 있는 파일인지 */
export const hasPreview = (entry: Pick<Entry, 'name' | 'isDir'>) =>
  !entry.isDir && !isShortcut(entry.name) && viewerOf(entry.name) !== 'none';

/** 확대와 축소의 단계(%) */
const STEPS = [5, 10, 15, 25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500, 800, 1200, 1600];

/** 지금 배율에서 한 단계 크거나 작은 것. 끝이면 그대로 */
export function nextZoom(scale: number, by: 1 | -1, most = 5, least = 0.25): number {
  const steps = STEPS.map((step) => step / 100).filter((step) => step >= least && step <= most);
  const next = by > 0 ? steps.find((step) => step > scale * 1.01) : steps.findLast((step) => step < scale * 0.99);
  return next ?? (by > 0 ? Math.max(scale, most) : Math.min(scale, least));
}
