/** 시안에 나오는 폴더와 파일. 눈으로 비교하고 겹침을 검사할 때 쓴다. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Address, AppError, Archive, Boot, BuildGoal, BuildPlan, BundlePlan, CleanItem, CleanKind, CleanView, Connection, Disk, Entry, FolderView, Location, Project,
  SearchProgress, Settings, SheetInfo, SurveyView, TableInfo, TableRow, TextPart, TidyDetail, TidyLook, UpdateState, VisitedFolder, WordsPart,
} from '../src/bindings/core';
import { docx, hangul, pptx, xlsx, type SheetMade } from './documents';
import { paper, pdf, png, scenery, video } from './made';
import { Raw, type Core } from './shim';

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

/** 시안의 시각. 브라우저의 시계도 여기에 맞춘다. */
export const NOW = new Date(2026, 11, 22, 16, 30).getTime();
const day = (days: number, hour = 12, minute = 20) => new Date(2026, 11, 22 - days, hour, minute).getTime();
const ago = (minutes: number) => NOW - minutes * 60_000;

const HOME = 'C:\\Users\\minji';
const SITE = `${HOME}\\Projects\\홈페이지 리뉴얼`;
const PHONE = `${HOME}\\CrossDevice\\민지의 S24`;
const NAS = '\\\\192.168.0.10\\자료';
const PHOTOS = `${NAS}\\가족 사진`;
/** 사진이 많은 폴더 */
export const PICTURES = `${HOME}\\Pictures`;

const file = (dir: string, name: string, size: number, modified: number, more: Partial<Entry> = {}): Entry => ({
  name, path: `${dir}\\${name}`, isDir: false, size, modified, created: day(1, 17, 8), hidden: false, system: false,
  readOnly: false, isLink: false, ...more,
});
const dir = (parent: string, name: string, modified: number, more: Partial<Entry> = {}) => file(parent, name, 0, modified, { isDir: true, ...more });

export const LONG = '2026년 4분기 고객 만족도 설문 조사 결과 정리본과 부서별 의견 모음 (최종 검토 완료, 대표님 확인본)';
/** 이름이 긴 파일이 종류마다 하나씩 있는 폴더 */
export const LONGS = `${HOME}\\Documents\\${LONG}`;
/** 아이콘이 다른 것이 모두 하나씩 있는 폴더 */
export const KINDS = 'D:\\종류별';
/** 앱을 만드는 프로젝트와, 이름이 아주 긴 프로젝트 */
export const APP = 'C:\\dev\\budget-app';
export const LONG_APP = `C:\\dev\\${LONG}`;
export const projectAt = (path: string): Project => ({
  path, name: path.split('\\').at(-1)!, kind: 'flutter', goals: ['releaseApk', 'testApk', 'storeBundle'], unbuildable: null,
});
export const planOf = (path: string, goal: BuildGoal, more: Partial<BuildPlan> = {}): BuildPlan => ({
  project: projectAt(path), goal, folder: path, command: 'C:\\dev\\flutter\\bin\\flutter.bat build apk --release', allowed: false, downloaded: false, needs: null, ...more,
});
export const bundleOf = (path: string): BundlePlan => ({
  project: projectAt(path), file: `${path.split('\\').at(-1)}.zip`, dest: 'C:\\dev', contents: { files: 214, size: 5.2 * MB },
  leftOut: [{ name: 'node_modules', count: 2 }, { name: 'build', count: 3 }, { name: '.dart_tool', count: 1 }, { name: '.gradle', count: 1 }], links: 0,
  git: { files: 1893, size: 34.6 * MB }, secrets: ['android/key.properties', 'android/app/upload-keystore.jks', '.env'], secret: { files: 3, size: 6 * KB },
});

/** 쪽이 많고 목차의 제목이 긴 문서 */
const PDF = pdf(Array.from({ length: 128 }, (_, i) => `${i + 1}번째 쪽입니다\n제주에서 들를 곳과 비용`), { outline: [[LONG, 0], ['둘째 날', 40]] });

const FILES: Record<string, Entry[]> = {
  'C:': [
    dir('C:', 'Program Files', day(20)), dir('C:', 'Users', day(40)), dir('C:', 'Windows', day(3)),
    ...['$Recycle.Bin', 'ProgramData', 'System Volume Information'].map((name, i) => dir('C:', name, day(i), { hidden: true, system: i !== 1 })),
    ...['pagefile.sys', 'hiberfil.sys'].map((name, i) => file('C:', name, (12.8 - i * 6.4) * GB, day(0), { hidden: true, system: true })),
  ],
  'D:': [dir('D:', '영상 원본', day(2)), dir('D:', '백업', day(60))],
  [KINDS]: [
    dir(KINDS, '사진 원본', day(1)), dir(KINDS, '옮겨 둔 폴더', day(1), { isLink: true }),
    ...['제안서.hwpx', '기획안.docx', '계약서.pdf', '정산.xlsx', '발표 자료.pptx', '설문 결과.csv', '회의 메모.txt', '소개 문구.md', '첫 화면.png', '로고.psd', '화면 기록.mov', '배경 음악.mp3',
      '자료 모음.zip', '설치 화면.iso', '가계부.apk', '정리.bat', 'main.ts', '나눔고딕.ttf', '이름만 있는 것'].map((name, i) => file(KINDS, name, (i + 1) * 340 * KB, day(i, 11))),
  ],
  'D:\\백업': [file('D:\\백업', '설치.exe', 3 * MB, day(4)), file('D:\\백업', '계산기.lnk', 1 * KB, day(5), { isLink: true })],
  'C:\\Users': [dir('C:\\Users', 'minji', day(1)), dir('C:\\Users', 'Public', day(400))],
  [HOME]: ['Desktop', 'Documents', 'Downloads', 'Music', 'Pictures', 'Projects', 'Videos'].map((name) => dir(HOME, name, day(1))),
  [`${HOME}\\Desktop`]: [file(`${HOME}\\Desktop`, '회의 메모.txt', 2 * KB, day(0, 14)), file(`${HOME}\\Desktop`, '화면 기록 12월 21일.mov', 84 * MB, day(1, 15))],
  [PHONE]: [dir(PHONE, 'DCIM', day(0)), dir(PHONE, 'Download', day(6)), dir(PHONE, 'Music', day(90))],
  [NAS]: [dir(NAS, '가족 사진', day(12)), dir(NAS, '문서 보관', day(80)), file(NAS, '공유기 설정.txt', 3 * KB, day(200))],
  [PHOTOS]: [
    dir(PHOTOS, '2024 여름', new Date(2025, 6, 20, 11).getTime()), dir(PHOTOS, '2025 가을', new Date(2025, 10, 7, 11).getTime()),
    dir(PHOTOS, '2026 제주', new Date(2026, 9, 19, 11).getTime()), file(PHOTOS, '가족 모임.mov', 652 * MB, new Date(2026, 10, 21, 11).getTime()),
    file(PHOTOS, '돌잔치 초대장.hwp', 207 * KB, new Date(2026, 7, 24, 11).getTime()), file(PHOTOS, '사진 목록.xlsx', 57 * KB, new Date(2026, 11, 10, 11).getTime()),
    file(PHOTOS, '증조할머니 앨범.pdf', 44.1 * MB, new Date(2026, 5, 2, 11).getTime()), file(PHOTOS, '할머니 생신.jpg', 6.1 * MB, new Date(2026, 10, 21, 11).getTime()),
  ],
  // 네트워크 전체, 컴퓨터, 공유 폴더
  '': [dir('\\', 'NAS', 0), dir('\\', 'LIVINGROOM-PC', 0)],
  '\\\\NAS': [dir('\\\\NAS', '백업', 0), dir('\\\\NAS', '가족 사진', 0)],
  '\\\\NAS\\가족 사진': [dir('\\\\NAS\\가족 사진', '2026', day(3)), file('\\\\NAS\\가족 사진', '제주 바다.jpg', 5.2 * MB, day(3))],
  '\\\\wsl.localhost': [dir('\\\\wsl.localhost', 'Ubuntu', 0)],
  '\\\\wsl.localhost\\Ubuntu': ['etc', 'home', 'usr'].map((name) => dir('\\\\wsl.localhost\\Ubuntu', name, day(30))),
  'C:\\dev': [dir('C:\\dev', 'budget-app', day(0)), dir('C:\\dev', 'flutter', day(30)), dir('C:\\dev', LONG, day(4))],
  ...Object.fromEntries([APP, LONG_APP].map((path) => [path, [
    ...['.dart_tool', 'android', 'assets', 'build', 'ios', 'lib', 'test'].map((name) => dir(path, name, day(1))),
    ...['.gitignore', 'analysis_options.yaml', 'pubspec.lock', 'pubspec.yaml', 'README.md'].map((name, i) => file(path, name, (i + 1) * 900, day(i + 1))),
  ]])),
  [`${HOME}\\Projects`]: [dir(`${HOME}\\Projects`, '홈페이지 리뉴얼', ago(12)), dir(`${HOME}\\Projects`, '블로그', day(5))],
  [SITE]: [
    dir(SITE, '사진 원본', day(3)), dir(SITE, '코드', day(0)),
    file(SITE, '기획안.docx', 207 * KB, ago(12)), file(SITE, '발표 자료.pptx', 13.5 * MB, day(2)),
    file(SITE, '소개 문구.md', 2.4 * KB, day(0, 13)), file(SITE, '일정.xlsx', 35 * KB, day(1, 16)),
    file(SITE, '첫 화면 시안.png', 3.4 * MB, day(0, 15)),
  ],
  [`${SITE}\\사진 원본`]: [],
  [PICTURES]: [
    dir(PICTURES, '제주 2026', day(60)), dir(PICTURES, '화면 갈무리', day(2)),
    ...['가족 사진.jpg', '고양이.jpg', '노을.jpg', '돌잔치.heic', '마당.jpg', '바다.jpg', '부산 여행.mov', '산책길.jpg', '생일.jpg', '설악산.jpg', '우리 집.png', '일정표.docx', '첫눈.jpg', '한강.jpg']
      .map((name, i) => file(PICTURES, name, (i + 3) * 410 * KB, day(i + 2, 11))),
  ],
  [`${HOME}\\Downloads`]: [
    file(`${HOME}\\Downloads`, '강의 1편.mp4', 1.2 * GB, day(13)), file(`${HOME}\\Downloads`, '강의 2편.mp4', 1.4 * GB, day(13)),
    file(`${HOME}\\Downloads`, '글꼴 모음.zip', 36.2 * MB, day(3)), file(`${HOME}\\Downloads`, '매장 정면.jpg', 7.1 * MB, day(0, 14, 2)),
    file(`${HOME}\\Downloads`, '작업대.jpg', 6.6 * MB, day(0, 14, 2)), file(`${HOME}\\Downloads`, '진열장.jpg', 6.9 * MB, day(0, 14, 3)),
    file(`${HOME}\\Downloads`, '설치 안내.pdf', 879 * KB, day(8)), file(`${HOME}\\Downloads`, 'Q4 고객 설문 결과.csv', 625 * KB, ago(50)),
  ],
  [`${HOME}\\Documents`]: [
    dir(`${HOME}\\Documents`, LONG, day(500)),
    file(`${HOME}\\Documents`, `${LONG}.xlsx`, 1023.9 * MB, new Date(2024, 10, 28, 22, 58).getTime()),
    file(`${HOME}\\Documents`, `${LONG.replaceAll(' ', '_')}.presentation.pptx`, 999.9 * GB, new Date(2025, 11, 31, 22, 58).getTime()),
    file(`${HOME}\\Documents`, `${'a'.repeat(180)}.txt`, 0, day(0, 10, 58)),
    file(`${HOME}\\Documents`, '제주 일정.hwp', 88 * KB, day(4)), file(`${HOME}\\Documents`, '2026 연말 정산.xlsx', 41 * KB, day(0)),
    ...Array.from({ length: 60 }, (_, i) => file(`${HOME}\\Documents`, `회의록 ${i + 1}.docx`, (i * 7 + 20) * KB, day(i + 9))),
  ],
  [LONGS]: ['jpg', 'txt', 'js', 'csv', 'md', 'pdf', 'zip', 'mov', 'hwp', 'docx', 'doc', 'pptx', 'xlsx', '7z']
    .map((ext) => file(LONGS, `${LONG}.${ext}`, ext === 'pdf' ? PDF.length : 3.4 * MB, day(2)))
    .concat(file(LONGS, '큰 그림.png', 60 * MB, day(2))),
};

export const entriesOf = (path: string): Entry[] => FILES[path]!;

/** 안을 보여 주지 않는 폴더에 들었다고 칠 크기 */
const WEIGHTS: Record<string, number> = {
  'C:\\Windows': 38.4 * GB, 'C:\\Program Files': 61.2 * GB, 'C:\\ProgramData': 9.7 * GB, 'C:\\$Recycle.Bin': 23.5 * GB, 'C:\\System Volume Information': 0,
  'C:\\Users\\Public': 1.1 * GB, [`${HOME}\\Videos`]: 84.6 * GB, [`${HOME}\\Music`]: 6.3 * GB,
};
const inFolder = (path: string): Entry[] => (FILES[path] ?? []).flatMap((entry) => (entry.isDir ? inFolder(entry.path) : [entry]));
const heavy = ({ name }: Entry) => !name.startsWith(LONG.replaceAll(' ', '_'));
const weigh = (path: string): number =>
  Object.entries(WEIGHTS).reduce((sum, [dir, size]) => sum + (`${dir}\\`.startsWith(`${path}\\`) ? size : 0), 0)
  + inFolder(path).filter(heavy).reduce((sum, entry) => sum + entry.size, 0);

/** `dir`의 안을 다 센 모습 */
export function surveyOf(dir: string, more: Partial<SurveyView> = {}): SurveyView {
  const at = dir.replace(/\\$/, '');
  const files = inFolder(at).filter(heavy);
  return {
    bytes: weigh(at), files: files.length * 1043, locked: 0, counted: weigh(at), done: true, paused: false, outside: false,
    items: (FILES[at] ?? []).filter((entry) => entry.isDir).map(({ name, path }) => ({ name, bytes: weigh(path), done: true })),
    largest: files.filter((entry) => entry.size >= MB).sort((a, b) => b.size - a.size), ...more,
  };
}

/** 정리할 폴더를 둘러본 것. 이름이 아주 긴 것과, 한 폴더에 다 그리지 못할 만큼 많은 사진을 섞어 둔다. */
export function untidyOf(more: Partial<TidyLook> = {}): TidyLook {
  const photos = Array.from({ length: 260 }, (_, i) => `IMG_202610${String(1 + (i % 28)).padStart(2, '0')}_${String(101500 + i * 7)}.jpg`);
  const inside: [path: string, names: string[]][] = [
    ['', [
      `${LONG}.xlsx`, `${LONG} 최종.docx`, `${LONG.replaceAll(' ', '_')}_v2.pdf`, '카페 하루 메뉴판.hwp', '카페하루_견적서 20261103.xlsx', '카페 하루 계약서 - 복사본.pdf',
      '회의록 최종.docx', '회의록 진짜최종.docx', '2026.11.10 회의록.docx', '문서1.docx', 'ChromeSetup.exe', '바로 가기.lnk', '받는 중.crdownload', ...photos,
    ]],
    [LONG, [`${LONG}.pptx`, '가계부.xlsx']], ['새 폴더 (2)', []], ['제주 여행', ['항공권.pdf']], ['budget-app', []], ['제주 여행/새 폴더', ['숙소 예약.pdf', 'IMG_2231.JPG']],
  ];
  return {
    folders: inside.map(([path, names]) => ({
      path, kept: path === 'budget-app' ? 'project' : null,
      items: names.length + inside.filter(([other]) => other && other.split('/').slice(0, -1).join('/') === path).length,
    })),
    files: inside.flatMap(([, names], folder) => names.map((name, i) => ({ folder, name, size: 40 * KB + i, modified: day(i % 90, 9), hidden: false }))),
    refused: null, cut: false, ...more,
  };
}

/** 디스크 정리에서 찾은 것. 갈래마다 하나 넘게, 이름은 아주 길게 둔다. */
export function cleanOf(since = 0, more: Partial<CleanView> = {}): CleanView {
  const [temp, down] = [`${HOME}\\AppData\\Local\\Temp`, `${HOME}\\Downloads`];
  const junk = (kind: CleanKind, name: string, bytes: number, files: number, rest: Partial<CleanItem> = {}): Partial<CleanItem> => ({
    kind, name, bytes, files, path: `${HOME}\\AppData\\Local\\${name}`, isDir: true, suggested: kind !== 'tool', ...rest,
  });
  const own = (kind: CleanKind, path: string, bytes: number, rest: Partial<CleanItem> = {}): Partial<CleanItem> => ({
    kind, name: path.slice(path.lastIndexOf('\\') + 1), bytes, path, modified: NOW - 2.2e10, ...rest,
  });
  const items: Partial<CleanItem>[] = [
    junk('trash', '버린 지 30일이 지난 것', 6.4 * GB, 214, { path: null, isDir: false }),
    junk('trash', '최근에 버린 것', 1.2 * GB, 18, { path: null, isDir: false, suggested: false }),
    ...Array.from({ length: 40 }, (_, i) => junk('temp', i ? `tmp${(i * 7919).toString(16)}.tmp` : `${LONG}.tmp`, (40 - i) * 9e6, 1 + (i % 3) * 40, { path: `${temp}\\${i}.tmp`, isDir: i % 3 > 0 })),
    junk('browser', 'Chrome', 1.8 * GB, 21400, { inUse: true }), junk('browser', 'Edge', 0.7 * GB, 9120), junk('browser', '웨일', 0.2 * GB, 1204),
    junk('app', 'VS Code', 0.6 * GB, 4210, { inUse: true }), junk('app', 'Discord', 0.4 * GB, 2210, { inUse: true }), junk('app', 'Slack', 0.3 * GB, 812, { inUse: true }),
    junk('tool', 'npm', 3.1 * GB, 80210), junk('tool', 'Gradle', 2.4 * GB, 12044, { inUse: true }),
    ...Array.from({ length: 60 }, (_, i) => own('copy', i ? `${down}\\계약서 (${i}).pdf` : `${LONGS}\\${LONG}.pdf`, (60 - i) * 2e6, { keep: `${HOME}\\Documents\\${i ? '계약' : LONG}\\계약서.pdf` })),
    own('installer', `${down}\\ChromeSetup.exe`, 1.4e8), own('installer', `${down}\\${LONG}.msi`, 4.2e8),
    own('archive', `${down}\\겨울 여행.zip`, 0.9 * GB),
    own('large', 'D:\\영상\\졸업 공연 원본.mov', 14.2 * GB), own('large', `${HOME}\\Videos\\${LONG}.mp4`, 3.3 * GB),
    own('project', `${SITE}\\node_modules`, 0.6 * GB, { isDir: true, files: 38210 }),
  ];
  const blank: CleanItem = { id: 0, kind: 'temp', name: '', path: null, isDir: false, bytes: 0, files: 1, modified: NOW - 8e8, inUse: false, suggested: false, keep: null };
  return { turn: 1, items: since ? [] : items.map((item, id) => ({ ...blank, ...item, id })), gone: [], searching: [], seen: 48213, ...more };
}

const DISKS: Disk[] = [
  { path: 'C:\\', name: '로컬 디스크 (C:)', kind: 'fixed', total: 494.4 * GB, free: 187.3 * GB, ready: true },
  { path: 'D:\\', name: '작업 SSD (D:)', kind: 'removable', total: 1000.9 * GB * 1.0231, free: 82.4 * GB, ready: true },
];

const LOCATIONS: Location[] = [
  { kind: 'phone', name: '민지의 S24', path: PHONE },
  { kind: 'network', name: '네트워크', path: '\\\\' },
  { kind: 'linux', name: 'Linux', path: '\\\\wsl.localhost' },
];

/** 이어진 것, 아직 누르지 않은 것, 끊긴 것 */
const connection = (id: number, path: string, name: string, more: Partial<Connection> = {}): Connection => ({
  id, path, name, renamed: true, user: 'minji', guest: false, saved: true, readOnly: true, live: false, broken: false, space: null, ...more,
});
export const CONNECTIONS: Connection[] = [
  connection(1, NAS, '집 NAS', { live: true, space: { total: 7.9e12, free: 2.61e12 } }),
  connection(2, '\\\\FILES\\공용', '회사 자료'),
  connection(3, '\\\\STUDIO\\스튜디오', '작업실 PC', { broken: true }),
];

const KNOWN = [
  { path: `${HOME}\\Desktop`, name: '바탕화면' }, { path: `${HOME}\\Downloads`, name: '다운로드' }, { path: `${HOME}\\Documents`, name: '문서' },
  { path: `${HOME}\\Pictures`, name: '사진' }, { path: `${HOME}\\Music`, name: '음악' }, { path: `${HOME}\\Videos`, name: '동영상' },
];

const VIEW: FolderView = {
  mode: 'details', sort: 'name', descending: false, group: null,
  columns: [
    { key: 'modified', width: 156, visible: true }, { key: 'created', width: 156, visible: false },
    { key: 'kind', width: 100, visible: true }, { key: 'size', width: 80, visible: true },
  ],
};

export const SETTINGS: Settings = {
  showHidden: false, showProtected: false, showExtensions: true, showCheckboxes: false, singleClick: false, compact: false,
  motion: true, rightPanel: true, panelPreview: true, panelInfo: true, checkUpdates: true, startFolder: null, restoreWindows: true, defaultView: VIEW,
  columnWidth: 240, sideWidth: 240, panelWidth: 320, listMode: 'details', iconMode: 'large',
  sidebar: (['favorites', 'connections', 'places'] as const).map((id) => ({ id, collapsed: false, hidden: false })),
};

/** 새 버전이 나와 있을 때 */
export const NEWER: UpdateState = {
  version: '0.2.0', supported: true, phase: 'idle', progress: 0,
  found: { version: '0.3.0', notes: '- 파일을 열지 않고 내용을 미리 봅니다\n- 폴더 크기가 큰 순서대로 보여 줍니다' },
};

const favorite = (id: number, path: string, name: string) => ({ id, path, name, renamed: false, isDir: true });
const recent = (folder: string, name: string, time: number) => ({ path: `${folder}\\${name}`, name, folder, time, size: 10 * KB });
const key = (path: string) => path.replace(/\\+$/, '');
const NAMES: Record<string, string> = { docx: '워드', xlsx: '엑셀', csv: '엑셀', pptx: 'PowerPoint', hwp: '한글', txt: '메모장', md: '메모장' };

// ── 미리보기에 나오는 내용 ────────────────────────────────────

const NOTE = `# 제주 여행 안내

${LONG}을 **함께** 봅니다. [홈페이지](https://example.com)와 \`일정표.xlsx\`도 있습니다.

- [x] 표 사기
- [ ] ${LONG}

| 날짜 | 들를 곳 | 비용 |
| --- | --- | ---: |
| 10월 18일 | ${LONG} | 120,000 |
| 10월 19일 | 동백꽃 숲 | 8,000 |

\`\`\`js
const address = 'https://example.com/${'아주-긴-주소/'.repeat(20)}';
\`\`\`

${`${LONG}. `.repeat(40)}
`;
const COLUMNS = ['응답 번호', '날짜', '연령대', '만족도', '다시 오실 생각이 있으신가요? (있다면 언제쯤인지도 적어 주세요)', '의견', '우편번호', '금액'];
const TABLE: TableInfo = {
  encoding: 'cp949', delimiter: 'comma', header: true, rows: 1_284_302,
  columns: COLUMNS.map((title, i) => ({ title, numeric: [0, 3, 7].includes(i) })),
};
const tableRow = (i: number): TableRow => ({
  number: i + 2, cells: [String(i + 1), '2026-10-18', '30대', String((i % 5) + 1), '네', i % 3 ? '좋았습니다' : LONG, '06035', String(i * 1200)],
});
const inZip = (path: string, size: number, locked = false) => ({ path, isDir: false, size, modified: '2026-05-03T14:13:20', locked });
const ZIPPED: Archive = {
  files: 1284, size: 210 * MB, locked: true,
  entries: [
    { path: '글꼴/', isDir: true, size: 0, modified: null, locked: false }, inZip('글꼴/프리텐다드.woff2', 2 * MB),
    inZip(`글꼴/${LONG}/${LONG}.woff2`, 3 * MB, true), inZip('읽어보기.txt', 1 * KB, true),
  ],
};
/** 사진과 영상, 워드 문서에는 축소판이 있고 나머지에는 없다. */
function smallPicture(path: string, side: number): Buffer {
  const seed = [...path].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) % 997, 7) / 997;
  if (/\.docx?$/.test(path)) return png(Math.round(side * 0.7), side, paper);
  if (!/\.(png|jpe?g|heic|mov|mp4)$/.test(path)) return Buffer.alloc(0);
  return seed < 0.3 ? png(Math.round(side * 0.7), side, scenery(seed)) : png(side, Math.round(side * 0.64), scenery(seed));
}
const thumbnails: Record<string, Buffer> = {};

const words = (path: string) => (/\.(md|js)$/.test(path) ? NOTE : `${LONG}\n`.repeat(200));

const PLAN = [['날짜', '들를 곳', '비용'], ['10월 18일', LONG, '120,000'], ['10월 19일', '동백꽃 숲', '8,000']];
const SALES: SheetMade = {
  rows: [
    [{ value: LONG, style: 'title' }], [], ['지점', '개점일', '금액'].map((value) => ({ value, style: 'head' as const })),
    ...Array.from({ length: 400 }, (_, i) => [i % 3 ? `지점 ${i + 1}` : LONG, { value: 45_000 + i, style: 'date' as const }, { value: (i * 370_000) % 9_000_000, style: 'money' as const }]),
  ],
  widths: [14, 14, 14], freeze: [3, 1], tone: 'C0504D',
};
const SHEETS = ['지점별 매출', LONG.slice(0, 31), ...Array.from({ length: 12 }, (_, i) => `${i + 1}월`)];
/** 쪽이나 시트로 보여 주는 문서. 글이 길고, 표와 노트가 있다. `doc`은 모양을 그릴 수 없어 글만 보인다. */
const PAPERS: Record<string, () => Buffer> = {
  pdf: () => PDF,
  hwp: () => hangul([[LONG, { rows: PLAN }, { text: LONG, note: LONG }], ...Array.from({ length: 8 }, (_, i) => [`${i + 2}번째 쪽`, LONG])], { header: LONG }),
  docx: () => docx([{ heading: LONG }, LONG, { rows: PLAN }, { text: LONG, note: LONG }, 'new page', ...Array<string>(90).fill(LONG)], { header: LONG, footer: LONG }),
  pptx: () => pptx(Array.from({ length: 24 }, (_, i) => ({ title: i ? `${i + 1}번째 장` : LONG, lines: [LONG], table: i ? undefined : PLAN, hidden: i === 2, notes: `${LONG}. `.repeat(12) }))),
  xlsx: () => xlsx(Object.fromEntries(SHEETS.map((name, i) => [name, i ? { rows: [[name, i]] } : SALES]))),
  doc: () => readFileSync(join(import.meta.dirname, 'files/plan.doc')),
};
const papers: Record<string, Buffer> = {};
/** 파일에 들었다고 칠 내용. 문서는 처음 볼 때 한 번만 만든다. */
function contentOf(path: string): Buffer {
  const ext = path.split('.').at(-1)!;
  return PAPERS[ext] ? (papers[ext] ??= PAPERS[ext]()) : Buffer.from(words(path));
}

/** 빌드 도구가 적은 것 */
const BUILT = [
  'Resolving dependencies...', 'Got dependencies!', "Running Gradle task 'assembleRelease'...", '',
  ...Array.from({ length: 60 }, (_, i) => `> Task :app:step${i + 1}Release`), `w: ${APP}\\android\\app\\src\\main\\kotlin\\${'아주긴이름'.repeat(12)}.kt:12:5 Parameter 'x' is never used`,
  "Running Gradle task 'assembleRelease'...                           83.4s", '√ Built build\\app\\outputs\\flutter-apk\\app-release.apk (18.2MB)',
];

type Answers = Record<string, (args: never) => unknown>;

export function sample(change: Partial<Boot> = {}, answers: Answers = {}): Core & { boot: Boot; emit: (payload: unknown) => void } {
  const listeners: ((event: string, payload: unknown) => void)[] = [];
  const boot: Boot = {
    window: 'w1', onWindows: true, settings: SETTINGS, defaults: SETTINGS, folderViews: {}, home: HOME,
    // 처음부터 있는 여섯 개와 직접 등록한 것
    favorites: [
      ...KNOWN.map(({ path, name }, i) => favorite(i + 1, path, name)),
      favorite(7, SITE, '홈페이지 리뉴얼'), favorite(8, 'D:\\영상 원본', '영상 원본'), favorite(9, `${HOME}\\Pictures\\제주 2026`, '제주 2026'),
    ],
    connections: CONNECTIONS, disks: DISKS, locations: LOCATIONS, known: KNOWN,
    jobs: [], history: { undo: null, redo: null }, clipboard: { paths: [], cut: false, text: false, picture: false }, shelf: [], textScale: 1, tabs: null,
    update: { ...NEWER, found: null }, updated: false, ...change,
  };
  const emit = (payload: unknown) => listeners.forEach((handle) => handle('core', payload));
  const problem = (code: AppError['code'], path: string): AppError => ({ code, message: '', path, program: null });
  const known = (path: string) => Object.values(FILES).flat().find((entry) => entry.path === path);
  const answer: Answers = {
    boot: () => boot,
    asked_folders: () => [],
    default_explorer: () => false,
    list_dir: ({ path }: { path: string }) => {
      const found = FILES[key(path)];
      if (!found) throw problem('notFound', path);
      return found;
    },
    entry: ({ path }: { path: string }) => {
      const found = known(path);
      if (!found) throw problem('notFound', path);
      return found;
    },
    search_in: ({ root, text }: { root: string; text: string }): SearchProgress => {
      const inside = Object.entries(FILES).filter(([dir]) => dir === key(root) || dir.startsWith(`${key(root)}\\`)).flatMap(([, entries]) => entries);
      const entries = inside.filter((entry) => (text ? entry.name.includes(text) : !entry.isDir));
      return { entries, scanned: inside.length, done: true, full: false };
    },
    resolve: ({ text }: { text: string }) => (FILES[key(text)] ? { kind: 'folder', path: text } : { kind: 'missing', path: text }),
    read_address: ({ text }: { text: string }): Address | null => {
      const shared = /^\\\\([^\\]+)(?:\\([^\\]+))?/.exec(text);
      if (shared) return { kind: 'share', path: text, name: shared[2] ? `${shared[2]} (${shared[1]})` : shared[1]!, user: null };
      const kind = /^(sftp|ftp|https?):\/\/./.exec(text)?.[1];
      return kind ? { kind: kind === 'sftp' || kind === 'ftp' ? kind : 'website', path: text, name: text, user: null } : null;
    },
    complete: ({ text }: { text: string }) => {
      const at = text.lastIndexOf('\\');
      return (FILES[key(text.slice(0, at))] ?? []).filter((e) => e.isDir && e.name.toLowerCase().startsWith(text.slice(at + 1).toLowerCase())).map((e) => e.path);
    },
    frequent_folders: () => [
      { path: SITE, name: '홈페이지 리뉴얼', favorite: true, missing: false, newFiles: 3, lastChanged: ago(12) },
      { path: `${HOME}\\Downloads`, name: '다운로드', favorite: true, missing: false, newFiles: 1, lastChanged: ago(50) },
      { path: `${HOME}\\Documents`, name: '문서', favorite: true, missing: false, newFiles: 0, lastChanged: day(1, 17) },
      { path: `${HOME}\\Projects\\블로그`, name: '블로그', favorite: false, missing: false, newFiles: 0, lastChanged: day(5) },
    ],
    visited_folders: ({ shown }: { shown: string[] }): VisitedFolder[] => {
      const opened = [
        { path: SITE, count: 42, last: ago(12) }, { path: `${HOME}\\Downloads`, count: 30, last: ago(50) }, { path: `${SITE}\\사진 원본`, count: 9, last: day(1) },
        { path: `${HOME}\\Projects\\블로그`, count: 7, last: day(5) }, { path: `${PHOTOS}\\2026 제주`, count: 3, last: day(6) }, { path: LONGS, count: 1, last: day(9) },
      ];
      return [...opened, ...shown.filter((path) => !opened.some((other) => other.path === path)).map((path) => ({ path, count: 0, last: 0 }))];
    },
    recent_files: () => [
      recent(SITE, '기획안.docx', ago(12)), recent(`${HOME}\\Downloads`, 'Q4 고객 설문 결과.csv', ago(50)),
      recent(SITE, '첫 화면 시안.png', day(0, 15)), recent(`${HOME}\\Desktop`, '회의 메모.txt', day(0, 14)),
      recent(SITE, '소개 문구.md', day(0, 13)), recent(`${HOME}\\Documents`, '2026 연말 정산.xlsx', day(0, 12)),
      recent(SITE, '일정.xlsx', day(1, 16)), recent(`${HOME}\\Desktop`, '화면 기록 12월 21일.mov', day(1, 15)),
      recent(`${HOME}\\Downloads`, '프로젝트 자료.zip', day(1, 12)), recent(SITE, '발표 자료.pptx', day(2)),
      recent(`${HOME}\\Pictures`, '가족 사진.jpg', day(2, 11)), recent(`${HOME}\\Downloads`, '글꼴 모음.zip', day(3)),
      recent(`${HOME}\\Documents`, '제주 일정.hwp', day(4)), recent(`${HOME}\\Documents`, `${LONG}.xlsx`, day(700)),
    ],
    preview_file: ({ path }: { path: string }) => answer.entry!({ path } as never),
    preview_text: ({ path }: { path: string }): TextPart => ({ text: words(path), encoding: 'utf8', next: null }),
    preview_bytes: ({ path, from, to }: { path: string; from: number; to: number }) => new Raw(contentOf(path).subarray(from, to).toString('base64')),
    read_words: (): WordsPart[] => [{ title: null, lines: Array<string>(60).fill(LONG) }, { title: '각주', lines: [LONG] }],
    list_sheets: (): SheetInfo[] => SHEETS.map((name, i) => ({ name, hidden: false, large: i === 1 })),
    thumbnail: ({ path, side }: { path: string; side: number }) => new Raw((thumbnails[`${path}|${side}`] ??= smallPicture(path, side)).toString('base64')),
    list_archive: () => ZIPPED,
    open_table: () => TABLE,
    table_rows: ({ from, count }: { from: number; count: number }) => Array.from({ length: Math.min(count, TABLE.rows - from) }, (_, i) => tableRow(from + i)),
    find_in_table: () => ({ count: 12_843, nearest: 0 }),
    table_hit: ({ at }: { at: number }) => ({ row: at * 3, column: 5 }),
    sum_table: () => ({ count: 12_843, sum: '15411600000.25', average: '1200000.5' }),
    picture_info: () => ({ taken: '2026-10-18T14:13:00', camera: 'Galaxy S24', lens: null, aperture: 1.8, exposure: 1 / 120, iso: 50 }),
    trash_entries: () => [
      { id: 't1', name: '지난 시안.png', originalFolder: SITE, deleted: ago(30), isDir: false, size: 2 * MB },
      { id: 't2', name: `${LONG}.docx`, originalFolder: `${HOME}\\Documents`, deleted: day(9), isDir: false, size: 1.2 * MB },
      { id: 't3', name: '옛 폴더', originalFolder: 'D:\\백업', deleted: day(20), isDir: true, size: 0 },
    ],
    programs: ({ path }: { path: string }) => {
      const name = NAMES[path.split('.').at(-1)!];
      return { default: name ? { id: name, name } : null, others: [{ id: 'n', name: '메모장' }, { id: 'v', name: 'Visual Studio Code' }] };
    },
    move_targets: () => ['D:\\백업', `${SITE}\\코드`],
    new_templates: () => [{ ext: '.txt', name: '텍스트 문서' }, { ext: '.hwp', name: '한글 문서' }, { ext: '.docx', name: 'Microsoft Word 문서' }],
    survey_look: ({ dir }: { dir: string }) => surveyOf(dir),
    tidy_look: () => untidyOf(),
    tidy_details: ({ paths }: { paths: string[] }): TidyDetail[] => paths.map((path) => ({ taken: null, filmed: null, title: path === '문서1.docx' ? LONG : null })),
    tidy_same: () => [],
    clean_look: ({ since }: { since: number }) => cleanOf(since),
    excluded_folders: () => [`${HOME}\\Documents\\비공개`],
    shortcut_target: () => null,
    project_at: ({ path }: { path: string }) => ([APP, LONG_APP].includes(path) ? projectAt(path) : null),
    plan_build: ({ path, goal }: { path: string; goal: BuildGoal }) => planOf(path, goal),
    build_log: ({ from }: { from: number }) => ({ first: from, lines: from ? [] : BUILT }),
    allowed_builds: () => [APP],
    plan_bundle: ({ path }: { path: string }) => bundleOf(path),
    plan_pack: ({ paths, dest }: { paths: string[]; dest: string | null }) => ({ name: `${LONG}.zip`, dest: dest ?? paths[0]!.slice(0, paths[0]!.lastIndexOf('\\')) }),
    pack: () => Promise.reject({ code: 'alreadyExists', message: '같은 이름이 이미 있습니다', path: null, program: null }),
    unpack: ({ paths }: { paths: string[] }) => Promise.reject({ code: 'locked', message: '', path: paths[0], program: null }),
    drop_tab: () => 'left',
    modifiers: () => ({ ctrl: false, shift: false, alt: false, rightButton: false }),
    ...answers,
  };
  return {
    boot,
    emit,
    listen: (_, handle) => void listeners.push(handle),
    invoke: async (_, cmd, args) => answer[cmd]?.(args as never) ?? null,
    file: async (path) => (/\.(mov|mp4)$/.test(path)
      ? { status: 200, headers: { 'content-type': 'video/webm' }, body: video() }
      : { status: 200, headers: { 'content-type': 'image/svg+xml' }, body: Buffer.from(PICTURE) }),
  };
}

/** 그림을 달라고 하면 주는 것 */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 16 10">
  <path fill="#E8E8ED" d="M0 0h16v10H0z"/><path fill="#AEAEB2" d="m0 10 5-6 4 4 2-2 5 4z"/><circle cx="12" cy="3" r="1" fill="#C7C7CC"/>
</svg>`;

export { HOME, NAS, PHONE, PHOTOS, SITE };
