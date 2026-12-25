/**
 * 파일과 폴더의 아이콘. 종류마다 색과 표시가 달라, 이름을 읽지 않아도 한글인지 워드인지 PDF인지 보인다.
 *
 * 16칸짜리 종이 한 장에 흰 표시를 얹는다. 글자도 글이 아니라 모양으로 그려서, 찾기나 읽어 주기에 섞이지 않는다.
 */

import type { ComponentType, ReactNode } from 'react';

/** 아이콘을 받는 자리의 모양. 선으로 그린 것도, 색으로 채운 것도 들어간다. */
export type Icon = ComponentType<{ size?: number; strokeWidth?: number }>;

const draw = (inside: ReactNode): Icon => ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">{inside}</svg>
);

const PAGE = 'M4 1h6.4L14 4.6V13a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2Z';
const CORNER = 'M10.4 1v2.1a1.5 1.5 0 0 0 1.5 1.5H14Z';
const WHITE = 'var(--kind-mark)';

const page = (color: string, mark: ReactNode) => draw(
  <>
    <path d={PAGE} fill={`var(--kind-${color})`} />
    <path d={CORNER} fill={WHITE} opacity=".45" />
    {mark}
  </>,
);

/** 글자처럼 속이 찬 표시 */
const solid = (d: string) => <path d={d} fill={WHITE} />;
/** 선으로 그은 표시 */
const line = (d: string, width = 1.25) => (
  <path d={d} fill="none" stroke={WHITE} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
);

export const HwpIcon = page('hwp', solid('M10.51 6.01H9.33V11.62H10.51V9.22H11.49V8.26H10.51ZM8.97 6.76H7.33V6H6.15V6.76H4.51V7.68H8.97ZM6.74 7.89C5.64 7.89 4.86 8.49 4.87 9.37C4.86 10.24 5.64 10.82 6.74 10.82C7.84 10.82 8.61 10.24 8.61 9.37C8.61 8.49 7.84 7.89 6.74 7.89ZM6.74 8.79C7.18 8.79 7.49 8.99 7.49 9.37C7.49 9.75 7.18 9.93 6.74 9.93C6.31 9.93 6.01 9.75 6.01 9.37C6.01 8.99 6.31 8.79 6.74 8.79ZM10.76 12.46H6.76V11.19H5.58V13.4H10.76Z'));
export const WordIcon = page('word', solid('M5.64 12.65H6.94L7.98 9.14H8.02L9.06 12.65H10.35L12.01 6.95H10.53L9.65 10.74H9.61L8.61 6.95H7.39L6.39 10.73H6.35L5.47 6.95H3.99Z'));
export const SheetIcon = page('sheet', solid('M6.85 6.8H5.25L7.08 9.8L5.21 12.8H6.83L7.97 10.86H8.02L9.16 12.8H10.79L8.92 9.8L10.73 6.8H9.15L8.02 8.72H7.97Z'));
export const SlidesIcon = page('slides', solid('M5.88 12.8H7.29V10.92H8.3C9.67 10.92 10.52 10.11 10.52 8.86C10.52 7.65 9.69 6.8 8.34 6.8H5.88ZM7.29 9.8V7.94H8.04C8.7 7.94 9.06 8.3 9.06 8.86C9.06 9.43 8.7 9.8 8.04 9.8Z'));
export const PdfIcon = page('pdf', solid('M2.99 11.85H3.91V10.63H4.56C5.45 10.63 6 10.1 6 9.29C6 8.5 5.47 7.95 4.59 7.95H2.99ZM3.91 9.9V8.69H4.39C4.82 8.69 5.06 8.93 5.06 9.29C5.06 9.66 4.82 9.9 4.39 9.9ZM7.89 11.85C9.09 11.85 9.82 11.12 9.82 9.9C9.82 8.68 9.09 7.95 7.89 7.95H6.47V11.85ZM7.38 11.06V8.73H7.85C8.53 8.73 8.9 9.05 8.9 9.9C8.9 10.75 8.53 11.06 7.86 11.06ZM10.36 11.85H11.28V10.27H12.83V9.52H11.28V8.7H13.01V7.95H10.36Z'));
export const MarkdownIcon = page('code', <>{solid('M3.76 7.6V12H4.77V9.25H4.8L5.87 11.98H6.53L7.6 9.27H7.63V12H8.64V7.6H7.36L6.22 10.37H6.18L5.04 7.6Z')}{line('M11 7.7v4M9.7 10.5l1.3 1.3 1.3-1.3', 1.1)}</>);
export const TableIcon = page('table', line('M4.5 6.5h7v6h-7ZM4.5 9.5h7M7.5 6.5v6', 1));
export const TextIcon = page('text', line('M5 7.5h6M5 9.5h6M5 11.5h3.5', 1));
export const ImageIcon = page('image', <>{solid('M3.9 12.7 6.7 8.4l2 2.7 1-1.3 2.4 2.9Z')}<circle cx="10.3" cy="7.5" r="1.1" fill={WHITE} /></>);
export const DesignIcon = page('image', line('m5.2 12.5.7-2.5 3.7-3.7 1.8 1.8-3.7 3.7Z', 1.2));
export const VideoIcon = page('video', <path d="M6.3 7v5.4l4.6-2.7Z" fill={WHITE} stroke={WHITE} strokeWidth=".8" strokeLinejoin="round" />);
export const MusicIcon = page('music', <>{line('M7 11.7V7l3.6-.7v4.7', 1.2)}<circle cx="5.9" cy="11.8" r="1.3" fill={WHITE} /><circle cx="9.5" cy="11.1" r="1.3" fill={WHITE} /></>);
export const ArchiveIcon = page('archive', <>{solid('M6.7 1H8v1H6.7ZM8 2h1.3v1H8ZM6.7 3H8v1H6.7ZM8 4h1.3v1H8ZM6.7 5H8v1H6.7ZM8 6h1.3v1H8Z')}<path fillRule="evenodd" d="M7.2 7.8h1.6a.9.9 0 0 1 .9.9v3a1.1 1.1 0 0 1-1.1 1.1H7.4a1.1 1.1 0 0 1-1.1-1.1v-3a.9.9 0 0 1 .9-.9Zm.1 2.7v1.2h1.4v-1.2Z" fill={WHITE} /></>);
export const DiscIcon = page('text', <><circle cx="8" cy="9.7" r="2.9" fill="none" stroke={WHITE} strokeWidth="1.2" /><circle cx="8" cy="9.7" r=".9" fill={WHITE} /></>);
export const ProgramIcon = page('code', <>{line('M4.5 6.5h7v6h-7Z', 1)}{solid('M4.5 6.5h7v2h-7Z')}</>);
export const AppIcon = page('code', <><rect x="5.6" y="5.9" width="4.8" height="7.2" rx="1.2" fill="none" stroke={WHITE} strokeWidth="1.1" />{line('M7.3 11.4h1.4', 1)}</>);
export const CommandIcon = page('code', line('m4.8 7.5 2.2 2.2-2.2 2.2M8.6 12.3h2.7', 1.2));
export const CodeIcon = page('code', line('M6.3 7.4 4 9.7 6.3 12M9.7 7.4 12 9.7 9.7 12', 1.2));
export const LinkIcon = page('text', line('m5.5 12.2 5-5M6.7 7h4v4', 1.25));
export const FontIcon = page('code', solid('M6.55 12.6 6.96 11.32H9.05L9.45 12.6H10.97L8.94 6.6H7.07L5.03 12.6ZM7.3 10.24 7.98 8.08H8.03L8.71 10.24Z'));

/** 모르는 종류. 색이 있는 것들 사이에서 빈 종이로 보인다. */
export const FileIcon = draw(
  <g fill="var(--kind-none)" stroke="var(--kind-none-line)" strokeLinejoin="round">
    <path d="M4 1.5h6.2l3.3 3.3V13A1.5 1.5 0 0 1 12 14.5H4A1.5 1.5 0 0 1 2.5 13V3A1.5 1.5 0 0 1 4 1.5Z" />
    <path d="M10 1.5v2.3a1.2 1.2 0 0 0 1.2 1.2h2.3" fill="none" />
  </g>,
);

const folder = (mark?: ReactNode) => draw(
  <>
    <path d="M1 3.6A1.6 1.6 0 0 1 2.6 2h3c.5 0 .9.2 1.2.5L8 3.7h5.4A1.6 1.6 0 0 1 15 5.3v7.1a1.6 1.6 0 0 1-1.6 1.6H2.6A1.6 1.6 0 0 1 1 12.4Z" fill="var(--kind-folder-back)" />
    <path d="M1 6.7a1.4 1.4 0 0 1 1.4-1.4h11.2A1.4 1.4 0 0 1 15 6.7v5.7a1.6 1.6 0 0 1-1.6 1.6H2.6A1.6 1.6 0 0 1 1 12.4Z" fill="var(--kind-folder)" />
    {mark && <g fill="none" stroke="var(--kind-folder-mark)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">{mark}</g>}
  </>,
);

export const FolderIcon = folder();
export const LinkedFolderIcon = folder(<path d="m6.2 11.7 3.7-3.7M7 7.9h3v3" />);
export const SharedFolderIcon = folder(<path d="M8 7.6v2M5.3 11.7V10.6a1 1 0 0 1 1-1h3.4a1 1 0 0 1 1 1v1.1" />);
