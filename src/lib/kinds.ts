/** 확장자로 파일 종류를 정한다. */

import {
  AppWindow,
  Cloud,
  Disc,
  File,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileSymlink,
  FileText,
  Film,
  Folder,
  FolderNetwork,
  FolderSymlink,
  HardDrive,
  Image,
  Monitor,
  Music,
  Network,
  Presentation,
  Smartphone,
  SquareTerminal,
  Type,
  Usb,
  type LucideIcon,
} from 'lucide-react';
import type { Disk, Entry, Location } from '../bindings/core';
import { extOf, isLinux } from './paths';

export type KindGroup = 'document' | 'image' | 'media' | 'other';

export interface Kind {
  label: string;
  icon: LucideIcon;
  group: KindGroup;
}

const kind = (label: string, icon: LucideIcon, group: KindGroup = 'other'): Kind => ({ label, icon, group });

const TABLE: [string, Kind][] = [
  ['hwp hwpx', kind('한글 문서', FileText, 'document')],
  ['doc docx docm dotx rtf odt', kind('워드 문서', FileText, 'document')],
  ['xls xlsx xlsm xlsb ods cell', kind('엑셀 문서', FileSpreadsheet, 'document')],
  ['ppt pptx pptm ppsx odp show key', kind('프레젠테이션', Presentation, 'document')],
  ['pdf', kind('PDF', FileText, 'document')],
  ['md markdown', kind('마크다운', FileText, 'document')],
  ['csv', kind('CSV 표', FileSpreadsheet, 'document')],
  ['tsv', kind('TSV 표', FileSpreadsheet, 'document')],
  ['txt', kind('텍스트 문서', FileText, 'document')],
  ['log', kind('기록 파일', FileText, 'document')],
  ['jpg jpeg jfif png apng gif webp bmp svg heic heif avif tif tiff ico raw', kind('이미지', Image, 'image')],
  ['psd ai eps indd fig sketch', kind('디자인 파일', Image, 'image')],
  ['mp4 mov webm mkv avi wmv m4v mpg mpeg', kind('동영상', Film, 'media')],
  ['mp3 wav m4a m4b flac aac ogg oga opus wma', kind('음악', Music, 'media')],
  ['zip 7z rar tar gz tgz bz2 xz egg alz', kind('압축 파일', FileArchive)],
  ['iso img vhd vhdx', kind('디스크 이미지', Disc)],
  ['exe msi msix appx', kind('실행 파일', AppWindow)],
  ['bat cmd ps1 sh', kind('명령 파일', FileCode)],
  ['lnk url', kind('바로 가기', FileSymlink)],
  ['ttf otf woff woff2 ttc', kind('글꼴', Type)],
  ['js jsx mjs cjs ts tsx py rs go java kt c h cpp hpp cs rb php swift lua sql', kind('코드', FileCode)],
  ['html htm css scss json xml yml yaml toml ini', kind('코드', FileCode)],
];

const BY_EXT = new Map(TABLE.flatMap(([exts, value]) => exts.split(' ').map((ext) => [ext, value] as const)));

export const FOLDER: Kind = kind('폴더', Folder);
const LINKED_FOLDER: Kind = kind('폴더', FolderSymlink);

const NETWORK: Kind = kind('네트워크', Network);
const COMPUTER: Kind = kind('컴퓨터', Monitor);
const SHARED_FOLDER: Kind = kind('공유 폴더', FolderNetwork);
const LINUX: Kind = kind('Linux', SquareTerminal);

/** 네트워크의 컴퓨터와 거기서 공유한 폴더, 설치한 Linux. 그 안의 폴더는 여느 폴더와 같다. */
function remoteKind(path: string): Kind | null {
  const [, computer, share] = /^\\\\([^\\]*)(\\[^\\]+)?\\*$/.exec(path) ?? [];
  if (computer === undefined) return null;
  return isLinux(computer) ? LINUX : share ? SHARED_FOLDER : computer ? COMPUTER : NETWORK;
}

export function kindOf(entry: Pick<Entry, 'name' | 'isDir'> & { path?: string; isLink?: boolean }): Kind {
  if (entry.isDir) return remoteKind(entry.path ?? '') ?? (entry.isLink ? LINKED_FOLDER : FOLDER);
  const ext = extOf(entry.name);
  return BY_EXT.get(ext) ?? kind(ext ? `${ext.toUpperCase()} 파일` : '파일', File);
}

/** 그 프로그램의 아이콘을 그대로 보여 줄 파일 */
export const hasOwnIcon = (name: string) => ['exe', 'lnk', 'msi', 'url'].includes(extOf(name));

export const isShortcut = (name: string) => extOf(name) === 'lnk';
export const isProgram = (name: string) => ['exe', 'msi', 'bat', 'cmd'].includes(extOf(name));

export function locationIcon(location: Location): LucideIcon {
  return { phone: Smartphone, cloud: Cloud, network: Network, linux: SquareTerminal }[location.kind];
}

export function diskIcon(disk: Disk): LucideIcon {
  return { fixed: HardDrive, removable: Usb, network: Network, optical: Disc }[disk.kind];
}
