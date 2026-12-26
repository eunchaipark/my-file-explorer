/** 확장자로 파일 종류를 정한다. */

import {
  Cloud, Disc, Folder, FolderNetwork, FolderSymlink, HardDrive, Monitor, Network, Smartphone, SquareTerminal, Trash2, Usb,
  type LucideIcon,
} from 'lucide-react';
import type { Disk, Entry, Location } from '../bindings/core';
import * as icons from './icons';
import { extOf, isBin, isLinux } from './paths';

export type KindGroup = 'document' | 'image' | 'media' | 'other';

export interface Kind {
  label: string;
  /** 목록에서 종류를 알아보게 하는 색 아이콘 */
  icon: icons.Icon;
  group: KindGroup;
}

/** 폴더는 사이드바와 탭처럼 다니는 자리에서는 선으로만 그린다. 거기서는 색이 고른 것보다 먼저 보이면 안 된다. */
export interface PlaceKind extends Kind {
  line: LucideIcon;
}

const kind = (label: string, icon: icons.Icon, group: KindGroup = 'other'): Kind => ({ label, icon, group });
const place = (label: string, line: LucideIcon, icon: icons.Icon = line): PlaceKind => ({ ...kind(label, icon), line });

const TABLE: [string, Kind][] = [
  ['hwp hwpx', kind('한글 문서', icons.HwpIcon, 'document')],
  ['doc docx docm dotx rtf odt', kind('워드 문서', icons.WordIcon, 'document')],
  ['xls xlsx xlsm xlsb ods cell', kind('엑셀 문서', icons.SheetIcon, 'document')],
  ['ppt pptx pptm ppsx odp show key', kind('프레젠테이션', icons.SlidesIcon, 'document')],
  ['pdf', kind('PDF', icons.PdfIcon, 'document')],
  ['md markdown', kind('마크다운', icons.MarkdownIcon, 'document')],
  ['csv', kind('CSV 표', icons.TableIcon, 'document')],
  ['tsv', kind('TSV 표', icons.TableIcon, 'document')],
  ['txt', kind('텍스트 문서', icons.TextIcon, 'document')],
  ['log', kind('기록 파일', icons.TextIcon, 'document')],
  ['jpg jpeg jfif png apng gif webp bmp svg heic heif avif tif tiff ico raw', kind('이미지', icons.ImageIcon, 'image')],
  ['psd ai eps indd fig sketch', kind('디자인 파일', icons.DesignIcon, 'image')],
  ['mp4 mov webm mkv avi wmv m4v mpg mpeg', kind('동영상', icons.VideoIcon, 'media')],
  ['mp3 wav m4a m4b flac aac ogg oga opus wma', kind('음악', icons.MusicIcon, 'media')],
  ['zip 7z rar tar gz tgz bz2 xz egg alz', kind('압축 파일', icons.ArchiveIcon)],
  ['iso img vhd vhdx', kind('디스크 이미지', icons.DiscIcon)],
  ['exe msi msix appx', kind('실행 파일', icons.ProgramIcon)],
  ['apk aab', kind('Android 앱', icons.AppIcon)],
  ['bat cmd ps1 sh', kind('명령 파일', icons.CommandIcon)],
  ['lnk url', kind('바로 가기', icons.LinkIcon)],
  ['ttf otf woff woff2 ttc', kind('글꼴', icons.FontIcon)],
  ['js jsx mjs cjs ts tsx py rs go java kt c h cpp hpp cs rb php swift lua sql', kind('코드', icons.CodeIcon)],
  ['html htm css scss json xml yml yaml toml ini', kind('코드', icons.CodeIcon)],
];

const BY_EXT = new Map(TABLE.flatMap(([exts, value]) => exts.split(' ').map((ext) => [ext, value] as const)));

export const FOLDER = place('폴더', Folder, icons.FolderIcon);
const LINKED_FOLDER = place('폴더', FolderSymlink, icons.LinkedFolderIcon);

const NETWORK = place('네트워크', Network);
const COMPUTER = place('컴퓨터', Monitor);
const SHARED_FOLDER = place('공유 폴더', FolderNetwork, icons.SharedFolderIcon);
const LINUX = place('Linux', SquareTerminal);
const BIN = place('휴지통', Trash2);

/** 네트워크의 컴퓨터와 거기서 공유한 폴더, 설치한 Linux. 그 안의 폴더는 여느 폴더와 같다. */
function remoteKind(path: string): PlaceKind | null {
  const [, computer, share] = /^\\\\([^\\]*)(\\[^\\]+)?\\*$/.exec(path) ?? [];
  if (computer === undefined) return null;
  return isLinux(computer) ? LINUX : share ? SHARED_FOLDER : computer ? COMPUTER : NETWORK;
}

export const folderKind = (path: string, isLink = false): PlaceKind =>
  remoteKind(path) ?? (isBin(path) ? BIN : isLink ? LINKED_FOLDER : FOLDER);

export function kindOf(entry: Pick<Entry, 'name' | 'isDir'> & { path?: string; isLink?: boolean }): Kind {
  if (entry.isDir) return folderKind(entry.path ?? '', entry.isLink);
  const ext = extOf(entry.name);
  return BY_EXT.get(ext) ?? kind(ext ? `${ext.toUpperCase()} 파일` : '파일', icons.FileIcon);
}

/** 그 프로그램의 아이콘을 그대로 보여 줄 파일 */
export const hasOwnIcon = (name: string) => ['exe', 'lnk', 'msi', 'url'].includes(extOf(name));

export const isShortcut = (name: string) => extOf(name) === 'lnk';
export const isProgram = (name: string) => ['exe', 'msi', 'bat', 'cmd'].includes(extOf(name));
/** 이 앱이 풀 수 있는 압축 파일 */
export const isZip = (name: string) => extOf(name) === 'zip';

export function locationIcon(location: Location): LucideIcon {
  return { phone: Smartphone, cloud: Cloud, network: Network, linux: SquareTerminal }[location.kind];
}

export function diskIcon(disk: Disk): LucideIcon {
  return { fixed: HardDrive, removable: Usb, network: Network, optical: Disc }[disk.kind];
}
