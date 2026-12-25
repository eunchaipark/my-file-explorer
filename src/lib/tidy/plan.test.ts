import { expect, test } from 'vitest';
import type { TidyPlan } from '../../bindings/core';
import { EXAMPLES, grant, hear } from './ask';
import { DAY, factsOf, START, tree, type Made, type Tree } from './made';
import { leaveOut, mergeFolder, nameFile, nameFolder, sendTo, suggestAgain } from './hand';
import type { Style } from './names';
import { FIRST_WISH, NO_HAND, plan, type Hand, type Plan, type Wish } from './plan';
import { rowsOf } from './rows';

/** 핵심이 하는 차례대로 해 본다. 덮어쓰거나 없는 것을 옮기면 시험이 실패한다. */
function apply(before: Tree, steps: TidyPlan): Tree {
  let all: Tree = new Map(before);
  const dirs = new Set<string>();
  const note = (path: string) => {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) dirs.add(path.slice(0, at));
  };
  for (const path of all.keys()) note(path);
  const moveDir = (from: string, to: string) => {
    if (!dirs.has(from)) throw new Error(`없는 폴더를 옮긴다: ${from}`);
    if (dirs.has(to) || all.has(to)) throw new Error(`폴더를 덮어쓴다: ${from} → ${to}`);
    const goes = (path: string) => (path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path);
    all = new Map([...all].map(([path, value]) => [goes(path), value]));
    const list = [...dirs].map(goes);
    dirs.clear();
    for (const dir of list) dirs.add(dir);
  };
  for (const { path, same } of steps.copies) {
    if ((all.get(path) as Made).size !== (all.get(same) as Made).size) throw new Error(`다른 파일을 지운다: ${path}`);
    all.delete(path);
  }
  for (const dir of steps.folders) {
    if (dirs.has(dir) || all.has(dir)) throw new Error(`있는 폴더를 만든다: ${dir}`);
    if (dir.includes('/') && !dirs.has(dir.slice(0, dir.lastIndexOf('/')))) throw new Error(`들어갈 폴더가 없다: ${dir}`);
    dirs.add(dir);
  }
  const taken = steps.moves.map(({ from, to }) => {
    const value = all.get(from);
    if (!value) throw new Error(`없는 파일을 옮긴다: ${from}`);
    all.delete(from);
    return [to, value] as const;
  });
  const lowered = new Set([...all.keys()].map((path) => path.toLowerCase()));
  for (const [to, value] of taken) {
    if (lowered.has(to.toLowerCase())) throw new Error(`파일을 덮어쓴다: ${to}`);
    if (to.includes('/') && !dirs.has(to.slice(0, to.lastIndexOf('/')))) throw new Error(`들어갈 폴더가 없다: ${to}`);
    lowered.add(to.toLowerCase());
    all.set(to, value);
  }
  const done: [string, string][] = [];
  const now = (path: string) => done.reduce((at, [from, to]) => (at === from || at.startsWith(`${from}/`) ? to + at.slice(from.length) : at), path);
  const inside = (dir: string) => [...all.keys(), ...dirs].filter((path) => path.startsWith(`${dir}/`) && path !== `${dir}/`);
  for (const dir of steps.emptied) {
    if (inside(dir).some((path) => !/desktop\.ini$/.test(path))) throw new Error(`비지 않은 폴더를 없앤다: ${dir}`);
    for (const path of inside(dir)) all.delete(path);
    all.delete(`${dir}/`);
    dirs.delete(dir);
  }
  for (const { from, to } of steps.lifted) {
    if (inside(to).some((path) => path !== from && !path.startsWith(`${from}/`))) throw new Error(`다른 것이 든 폴더를 줄인다: ${to}`);
    all.delete(`${to}/`);
    // 안쪽 폴더를 비켜 두고, 바깥 폴더를 없앤 다음, 그 자리로 옮긴다.
    moveDir(from, '\0');
    dirs.delete(to);
    moveDir('\0', to);
    done.push([from, to]);
  }
  for (const { from, to } of steps.renames) {
    const [here, there] = [now(from), now(to)];
    moveDir(here, there);
    done.push([here, there]);
  }
  for (const dir of dirs) if (!inside(dir).length) all.set(`${dir}/`, all.get(`${dir}/`) ?? null);
  for (const [path, kept] of [...all]) if (path.endsWith('/') && !kept && inside(path.slice(0, -1)).length) all.delete(path);
  return all;
}

const wish = (more: Partial<Wish> = {}): Wish => ({ ...FIRST_WISH, ...more });
/** 정리한 뒤의 경로들. 한 번 더 정리해도 바뀔 것이 없는지 함께 본다. */
function tidied(list: Parameters<typeof tree>[0], more: Partial<Wish> = {}, name?: string, twice = true): string[] {
  const before = tree(list);
  const after = apply(before, plan(factsOf(before, name), wish(more)).steps);
  if (!twice) return [...after.keys()].sort();
  const again = plan(factsOf(after, name), wish(more));
  expect(again.steps, '다시 정리해도 그대로다').toEqual({ copies: [], folders: [], moves: [], lifted: [], emptied: [], renames: [] });
  return [...after.keys()].sort();
}

test('다운로드 폴더를 정리한다', () => {
  expect(tidied([
    '카페하루_메뉴판_최종.pdf', '카페 하루 메뉴판.pdf', '카페 하루 메뉴판 진짜최종.pdf', '카페 하루 로고.png', '카페_하루_견적서_20261103.xlsx',
    '쿠팡 영수증 (1).pdf', '스타벅스 영수증 2026.11.05.pdf', '20261106 이마트 영수증.jpg',
    'KakaoTalk_20261107_142233512.jpg', 'KakaoTalk_20261107_142233512_01.jpg', ['IMG_1234.JPG', { detail: { taken: '2026-11-08T10:20:30' } }],
    'ChromeSetup.exe', 'ChromeSetup (1).exe', 'KakaoTalk_Setup.exe',
    ['문서1.docx', { detail: { title: '2026년 마케팅 계획' } }], '집 계약서.pdf', '노래.mp3', '바로 가기.lnk',
  ], {}, '다운로드')).toEqual([
    '노래.mp3', '문서/2026년 마케팅 계획.docx', '문서/집 계약서.pdf', '바로 가기.lnk',
    '사진/2026-11-07 142233 카톡.jpg', '사진/2026-11-07 142233-2 카톡.jpg', '사진/2026-11-08 102030.jpg',
    '설치 파일/ChromeSetup 2.exe', '설치 파일/ChromeSetup.exe', '설치 파일/KakaoTalk_Setup.exe',
    '영수증/2026-11-05 스타벅스 영수증.pdf', '영수증/2026-11-06 이마트 영수증.jpg', '영수증/쿠팡 영수증.pdf',
    '카페 하루/2026-11-03 카페 하루 견적서.xlsx', '카페 하루/카페 하루 로고.png', '카페 하루/카페 하루 메뉴판 v2.pdf', '카페 하루/카페 하루 메뉴판 v3.pdf', '카페 하루/카페 하루 메뉴판 v1.pdf',
  ].sort());
});

/** 한 폴더에 모인 이름들이 어떻게 바뀌는지만 본다. */
const renamed = (list: Parameters<typeof tree>[0], more: Partial<Wish> = {}) => tidied(list, { split: 'keep', ...more });

test('날짜와 띄어쓰기를 많이 쓴 모양으로 맞춘다', () => {
  expect(renamed(['20261103_회의록.hwp', '20261104_회의록.hwp', '20261105_회의록.hwp', '2026.11.06_회의록.hwp', '회의록(261107).hwp', '메뉴 정리.xlsx']))
    .toEqual(['20261103_회의록.hwp', '20261104_회의록.hwp', '20261105_회의록.hwp', '20261106_회의록.hwp', '20261107_회의록.hwp', '메뉴_정리.xlsx']);
  const style: Partial<Style> = { shape: 'short', place: 'back', gap: '-' };
  expect(renamed(['20261103_회의록.hwp', '회의록 2026년 11월.hwp', '카페 e-ticket.pdf'], { style })).toEqual(['카페-e-ticket.pdf', '회의록-2026-11.hwp', '회의록-261103.hwp']);
  // 날짜를 뒤에 두어도, 번호만 남은 이름은 날짜가 먼저다.
  expect(renamed(['IMG_20260903_100985.jpg', 'IMG_20260903_100990.jpg', '20261103_회의록.hwp'], { style })).toEqual(['260903-2.jpg', '260903.jpg', '회의록-261103.hwp']);
  // 기간은 어느 날인지 알 수 없고, 차례를 매긴 이름은 차례가 먼저다.
  expect(renamed(['12월 1일~5일 일정.hwp', '01. 20261103 개요.hwp', '02. 회의_11월4일정리.hwp', '2026-11-03 회의.hwp']))
    .toEqual(['01. 2026-11-03 개요.hwp', '02. 회의 2026-11-04 정리.hwp', '12월 1일~5일 일정.hwp', '2026-11-03 회의.hwp']);
  expect(renamed(['20261103_회의록.hwp', '2026-11-04 회의록.hwp'], { off: ['date'] })).toEqual(['2026-11-04 회의록.hwp', '20261103 회의록.hwp']);
  expect(renamed(['20261103_회의록_카페.hwp', '2026-11-04 회의록.hwp'], { off: ['gap'] })).toEqual(['2026-11-03 회의록_카페.hwp', '2026-11-04 회의록.hwp']);
});

test('풀어 놓고 쓰는 프로그램과, 자리가 정해진 파일은 옮기지 않는다', () => {
  const programs = ['ChromeSetup.exe', 'KakaoTalk_Setup.exe', 'viewer.exe', '메일.pst', '윈도우 11.vhdx'];
  expect(tidied(programs, { split: 'kind' })).toEqual(['메일.pst', '설치 파일/ChromeSetup.exe', '설치 파일/KakaoTalk_Setup.exe', '설치 파일/viewer.exe', '윈도우 11.vhdx']);
  expect(tidied([...programs, 'viewer.dll'], { split: 'kind' })).toEqual([...programs, 'viewer.dll'].sort());
});

test('띄어 쓰기도 하고 붙여 쓰기도 한 말은 한 가지로 적는다', () => {
  // 어떻게 나누든 같다. 셋에 하나만 띄어 썼어도 띄어 쓴 쪽을 따른다.
  const cafe = ['카페 하루 간판.png', '카페하루 견적서.xlsx', '카페하루_메뉴판.pdf', '카페 하루 로고.png', '카페하루정산.xlsx', '카페하루에서 쓸 것.txt'];
  const spaced = ['카페 하루 간판.png', '카페 하루 견적서.xlsx', '카페 하루 로고.png', '카페 하루 메뉴판.pdf', '카페 하루 정산.xlsx', '카페 하루에서 쓸 것.txt'];
  expect(renamed(cafe)).toEqual([...spaced].sort());
  expect(tidied(cafe.slice(0, 3), { split: 'month' })).toEqual(['2026-11/카페 하루 간판.png', '2026-11/카페 하루 견적서.xlsx', '2026-11/카페 하루 메뉴판.pdf']);
  // 붙여 쓴 것이 훨씬 많거나, 사람이 지은 폴더 이름이 붙여 쓴 것이면 붙여 쓴다.
  expect(renamed(['주간회의 1조.hwp', '주간회의 2조.hwp', '주간회의 3조.hwp', '주간 회의 4조.hwp'])).toContain('주간회의 4조.hwp');
  expect(tidied(['우리학교/시간표.xlsx', '우리 학교 급식표.pdf', '우리 학교 가정통신문.pdf'])).toEqual(['우리학교/시간표.xlsx', '우리학교/우리학교 가정통신문.pdf', '우리학교/우리학교 급식표.pdf']);
  // 뜻이 달라질 수 있는 짧은 말과, 끈 규칙은 건드리지 않는다.
  expect(renamed(['이 사진.jpg', '이사진 명단.hwp'])).toEqual(['이 사진.jpg', '이사진 명단.hwp']);
  expect(renamed(cafe, { off: ['gap'] })).toEqual([...cafe].sort());
  // 고친 이름을 보고 자리를 정한다.
  expect(tidied(['로고/카페 로고.png', '로고/서점 로고.png', '우리집로고.png', '우리집 사진첩.pdf', '우리집 로고 시안.png'])).toContain('로고/우리집 로고.png');
});

test('이름을 바꾸는 까닭을 빠뜨리지 않는다', () => {
  const whyOf = (list: string[], more: Partial<Wish> = {}) => [...plan(factsOf(tree(list)), wish({ split: 'keep', ...more })).changes.values()].map(({ name, why }) => [name, why]);
  expect(whyOf(['주간회의 2026-11-03.docx'], { style: { place: 'front' } })).toEqual([['2026-11-03 주간회의.docx', ['date']]]);
  expect(whyOf(['2026-11-03_주간회의.docx'], { style: { gap: ' ' } })).toEqual([['2026-11-03 주간회의.docx', ['gap']]]);
});

test('최종과 수정본은 고친 차례대로 번호를 받는다', () => {
  expect(renamed(['보고서.hwp', '보고서_수정.hwp', '보고서 최종.hwp', '보고서_진짜최종.hwp', '보고서_진짜최종.pdf']))
    .toEqual(['보고서_v1.hwp', '보고서_v2.hwp', '보고서_v3.hwp', '보고서_v4.hwp', '보고서_v4.pdf']);
  // 이미 있는 번호는 지키고, 하나뿐인 최종은 그대로 둔다. 잘게 나눈 판은 건드리지 않는다.
  expect(renamed(['제안서 v2.pptx', '제안서 최종.pptx', '제안서 ver.4.pptx', '계획서_최종.hwp', '설계 v1.2.hwp', '설계 최종.hwp']))
    .toEqual(['계획서 최종.hwp', '설계 v1.2.hwp', '설계 최종.hwp', '제안서 v2.pptx', '제안서 v3.pptx', '제안서 v4.pptx']);
  expect(renamed(['보고서.hwp', '보고서_최종.hwp'], { off: ['version'] })).toEqual(['보고서.hwp', '보고서_최종.hwp']);
});

test('복사본 표시를 떼고, 이름이 같아지면 고친 날짜로 나눈다', () => {
  expect(renamed(['메뉴판.pdf', '견적서 (1).xlsx', '로고.png', '메뉴판 - 복사본.pdf'])).toEqual(['2026-11-02 메뉴판.pdf', '2026-11-04 메뉴판.pdf', '견적서.xlsx', '로고.png']);
  const once = { modified: START };
  expect(renamed([['메뉴판.pdf', once], ['메뉴판 (1).pdf', once], ['메뉴판 (2).pdf', once]])).toEqual(['메뉴판 2.pdf', '메뉴판 3.pdf', '메뉴판.pdf']);
  // 번호로만 나눈 것은 복사본이 아니다.
  expect(renamed(['여행 (1).jpg', '여행 (2).jpg', '여행 (3).jpg'])).toEqual(['여행 (1).jpg', '여행 (2).jpg', '여행 (3).jpg']);
  expect(renamed(['여행 (2).jpg', '여행 - 복사본.jpg'])).toEqual(['2026-11-02 여행.jpg', '2026-11-03 여행.jpg']);
  // 똑같은 파일은 하나만 남는다.
  expect(renamed([['메뉴판 (1).pdf', { size: 5 }], ['메뉴판.pdf', { size: 5 }], ['로고.png', { size: 6 }]].map(([name, made]) => [name, { ...(made as Made), modified: START }] as [string, Made]))).toEqual(['로고.png', '메뉴판.pdf']);
  expect(renamed([['메뉴판 (1).pdf', { size: 5 }], ['메뉴판.pdf', { size: 5 }]], { off: ['same', 'copy'] })).toEqual(['메뉴판 (1).pdf', '메뉴판.pdf']);
});

test('카메라와 앱이 지은 이름은 찍은 때로 바꾼다', () => {
  const taken = (time: string) => ({ detail: { taken: time } });
  expect(renamed([
    ['IMG_1234.HEIC', taken('2026-11-08T10:20:30')], ['IMG_1234.MOV', { detail: { filmed: 1 } }], ['IMG_1235.JPG', taken('2026-11-08T10:20:30')], 'IMG_1236.JPG',
    ['DSC_0001.NEF', taken('2026-11-09T08:00:00')], ['DSC_0001.JPG', taken('2026-11-09T08:00:00')],
    'Screenshot_20261110_111213_KakaoTalk.jpg', ['캡처.PNG', { modified: new Date(2026, 10, 11, 12, 13, 14).getTime() }], 'IMG-20261112-WA0001.jpg', 'IMG-20261112-WA0002.jpg',
    'FB_IMG_1762900000000.jpg', ['Scan0001.pdf', { modified: new Date(2026, 10, 13, 1, 2, 3).getTime() }],
  ])).toEqual([
    '2025-11-12 072640 페이스북.jpg', '2026-11-08 102030-2.jpg', '2026-11-08 102030.heic', '2026-11-08 102030.mov', '2026-11-09 080000.jpg', '2026-11-09 080000.nef',
    '2026-11-10 111213 화면 캡처 KakaoTalk.jpg', '2026-11-11 121314 화면 캡처.png', '2026-11-12 왓츠앱 2.jpg', '2026-11-12 왓츠앱.jpg', '2026-11-13 010203 스캔.pdf', 'IMG_1236.JPG',
  ].map((name) => (new Date().getTimezoneOffset() === -540 ? name : name.replace('2025-11-12 072640', stamp(1_762_900_000_000)))).sort());
  expect(renamed(['20261103_142233.jpg', '20261103_142234.jpg', '20261103_142235.jpg'])).toEqual(['20261103_142233.jpg', '20261103_142234.jpg', '20261103_142235.jpg']);
  expect(renamed(['KakaoTalk_20261107_142233512.jpg'], { off: ['camera'] })).toEqual(['KakaoTalk_20261107_142233512.jpg']);
});

test('뜻 없는 이름은 문서의 첫 줄로 짓는다', () => {
  const title = (text: string): Made => ({ detail: { title: text } });
  expect(renamed([
    ['문서1.docx', title('2026년 11월 3일 정기 회의록')], ['문서2.docx', title('ㅇㅇ')], ['새 텍스트 문서.txt', title('장보기: 우유/달걀')],
    ['제목 없음.hwp', title('카페 하루가 처음 문을 여는 날까지 우리가 함께 준비해야 하는 일들을 모두 적은 목록')], '통합 문서1.xlsx',
    ['download.png', { modified: new Date(2026, 10, 4, 5, 6, 7).getTime() }],
  ])).toEqual(['2026-11-03 정기 회의록.docx', '2026-11-04 050607 그림.png', '문서2.docx', '장보기 우유 달걀.txt', '카페 하루가 처음 문을 여는 날까지 우리가 함께 준비해야 하는 일들을.hwp', '통합 문서1.xlsx']);
});

const stamp = (time: number) => {
  const date = new Date(time);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
};

test('자막과 만든 곳에서 지은 이름은 따로 바꾸지 않는다', () => {
  expect(renamed(['여행_영상.mp4', '여행_영상.srt', 'node_v20.1.0_x64.msi', 'My_Font_Regular.ttf', 'Artist_Song (1).mp3', 'data_backup.zip', '영%EC%88%98%EC%A6%9D.zip'], { style: { gap: ' ' } }))
    .toEqual(['Artist_Song.mp3', 'My_Font_Regular.ttf', 'data_backup.zip', 'node_v20.1.0_x64.msi', '여행 영상.mp4', '여행 영상.srt', '영수증.zip'].sort());
});

test('있던 폴더를 먼저 쓴다', () => {
  // ‘이미지’가 있으면 ‘사진’을 새로 만들지 않고, 하나뿐인 것도 맞는 폴더가 있으면 넣는다.
  expect(tidied(['이미지/', '카페 하루/', 'Receipts/', '강아지.jpg', '고양이.jpg', '카페하루 메뉴.pdf', '쿠팡 영수증.pdf', '메모.txt']))
    .toEqual(['Receipts/쿠팡 영수증.pdf', '메모.txt', '이미지/강아지.jpg', '이미지/고양이.jpg', '카페 하루/카페 하루 메뉴.pdf']);
  // 번호를 붙여 왔으면 다음 번호로 짓는다.
  expect(tidied(['01_기획/a.hwp', '02_디자인/b.hwp', '강아지.jpg', '고양이.jpg', '바다.mp4', '하늘.mp4', '정리.hwp']))
    .toEqual(['01_기획/a.hwp', '02_디자인/b.hwp', '03_동영상/바다.mp4', '03_동영상/하늘.mp4', '04_사진/강아지.jpg', '04_사진/고양이.jpg', '정리.hwp']);
  // 달을 적은 폴더에도 번호를 붙여 왔을 수 있다.
  expect(tidied(['01_2026-09/a.pdf', '02_2026-10/b.pdf', '20261003 회의록.hwp', '2026.11.03 회의록.hwp']))
    .toEqual(['01_2026-09/a.pdf', '02_2026-10/2026-10-03 회의록.hwp', '02_2026-10/b.pdf', '03_2026-11/2026-11-03 회의록.hwp']);
  // 달마다 나눠 온 곳이면 이어서 나눈다.
  expect(tidied(['2026-09/a.pdf', '2026-10/b.pdf', '20261003 회의록.hwp', '2026.11.03 회의록.hwp']))
    .toEqual(['2026-09/a.pdf', '2026-10/2026-10-03 회의록.hwp', '2026-10/b.pdf', '2026-11/2026-11-03 회의록.hwp']);
  expect(tidied(['사진/2026-09/a.jpg', '사진/2026-10/b.jpg', 'IMG_20261003_142233.jpg', 'IMG_20261103_142233.jpg', '메모.txt']))
    .toEqual(['메모.txt', '사진/2026-09/a.jpg', '사진/2026-10/2026-10-03 142233.jpg', '사진/2026-10/b.jpg', '사진/2026-11/2026-11-03 142233.jpg']);
  // 프로그램이나 가리키는 폴더는 이름이 맞아도 쓰지 않는다.
  expect(tidied([['사진/', 'link'], ['문서/', 'project'], '강아지.jpg', '고양이.jpg', '메뉴.pdf', '일정.pdf']))
    .toEqual(['문서 2/메뉴.pdf', '문서 2/일정.pdf', '문서/', '사진 2/강아지.jpg', '사진 2/고양이.jpg', '사진/']);
});

test('거의 다 같은 종류면 폴더를 만들지 않는다', () => {
  const photos = Array.from({ length: 20 }, (_, n) => `바다 ${String.fromCharCode(0xac00 + n * 28)}.jpg`);
  expect(tidied([...photos, '메모.txt'])).toEqual([...photos, '메모.txt'].sort());
  // 여러 달에 걸친 사진이 많으면 달마다 나눈다.
  const many = Array.from({ length: 90 }, (_, n) => `IMG_2026${String(8 + Math.floor(n / 30)).padStart(2, '0')}${String((n % 30) + 1).padStart(2, '0')}_101010.jpg`);
  const after = tidied(many);
  expect([after.length, after[0], after[45], after[89]]).toEqual([90, '2026-08/2026-08-01 101010.jpg', '2026-09/2026-09-16 101010.jpg', '2026-10/2026-10-30 101010.jpg']);
});

test('종류별과 날짜별은 모든 파일에 자리를 준다', () => {
  const list = ['강아지 20261003.jpg', '2026-11-03 회의록.hwp', '회의록 (2026.11.04).hwp', '노래.mp3', '모름.xyz'];
  expect(tidied(list, { split: 'kind' })).toEqual(['모름.xyz', '문서/2026-11-03 회의록.hwp', '문서/2026-11-04 회의록.hwp', '사진/2026-10-03 강아지.jpg', '음악/노래.mp3']);
  expect(tidied(list, { split: 'date' })).toEqual(['2026-10/2026-10-03 강아지.jpg', '2026-11/2026-11-03 회의록.hwp', '2026-11/2026-11-04 회의록.hwp', '2026-11/노래.mp3', '2026-11/모름.xyz']);
  expect(tidied(['20230103 가.hwp', '20240103 나.hwp', '20260103 다.hwp'], { split: 'date', style: { shape: 'korean' } }))
    .toEqual(['2023년/2023년 1월 3일 가.hwp', '2024년/2024년 1월 3일 나.hwp', '2026년/2026년 1월 3일 다.hwp']);
});

test('부탁한 대로 모으고, 바꾸고, 그대로 둔다', () => {
  const list = ['쿠팡 영수증.pdf', '회의 자료.hwp', '정기 회의.hwp', '2025-10-03 강아지.jpg', '2026-11-03 고양이.jpg', '예산.xlsx', '메모.txt'];
  const said = (...texts: string[]) => tidied(list, texts.reduce((wish, text) => grant(wish, hear(text)!, FIRST_WISH), FIRST_WISH));
  expect(said('영수증은 지출 폴더로', '회의를 미팅으로', '엑셀은 그대로 둬')).toEqual([
    '메모.txt', '미팅/미팅 자료.hwp', '미팅/정기 미팅.hwp', '사진/2025-10-03 강아지.jpg', '사진/2026-11-03 고양이.jpg', '예산.xlsx', '지출/쿠팡 영수증.pdf',
  ]);
  expect(said('사진은 연도별로 나눠 줘', '나머지는 그대로 둬')).toEqual(['메모.txt', '사진/2025/2025-10-03 강아지.jpg', '사진/2026/2026-11-03 고양이.jpg', '예산.xlsx', '정기 회의.hwp', '쿠팡 영수증.pdf', '회의 자료.hwp']);
  expect(said('연도별로 나눠 줘')).toContain('2025/2025-10-03 강아지.jpg');
  expect(said('월별로 나눠 줘')).toContain('2025-10/2025-10-03 강아지.jpg');
  expect(said('2025년 사진은 따로 모아 줘')).toContain('2025년 사진/2025-10-03 강아지.jpg');
  // 새로 만들 폴더의 이름을 바꾸거나, 합치거나, 만들지 않는다.
  expect(said('사진 폴더를 우리 집으로 바꿔 줘')).toContain('우리 집/2025-10-03 강아지.jpg');
  expect(said('사진 폴더를 회의 폴더에 합쳐 줘')).toContain('회의/2025-10-03 강아지.jpg');
  expect(said('사진 폴더는 만들지 마')).toContain('2025-10-03 강아지.jpg');
});

test('뜻 없는 폴더와 빈 폴더, 겹친 폴더를 정리한다', () => {
  expect(tidied([
    '새 폴더/쿠팡 영수증.pdf', '새 폴더/이마트 영수증.pdf', '새 폴더 (2)/a/', '새 폴더 (3)/desktop.ini', '빈 것/', 'ㅇㅇ/IMG_20261103_101010.jpg', 'ㅇㅇ/IMG_20261104_101010.jpg',
    '여행 사진 (1)/여행 사진/a.jpg', '여행 사진 (1)/여행 사진/새 폴더/b.jpg', '자료/제주/c.hwp', '새 폴더 (4)/메모/d.txt', '기타/e.pdf',
  ], { scope: 'names' })).toEqual([
    '2026-11 사진/2026-11-03 101010.jpg', '2026-11 사진/2026-11-04 101010.jpg', '기타/e.pdf', '메모/d.txt', '여행 사진/a.jpg', '여행 사진/새 폴더/b.jpg', '영수증/이마트 영수증.pdf', '영수증/쿠팡 영수증.pdf', '자료/제주/c.hwp',
  ]);
  expect(tidied(['새 폴더/가/나.txt', '빈 것/', '겹침/겹침/다.txt'], { off: ['empty', 'nested', 'vague'] })).toEqual(['겹침/겹침/다.txt', '빈 것/', '새 폴더/가/나.txt']);
  // 겹친 폴더로 새 파일이 들어가면 안쪽 폴더에 담긴 다음 하나로 준다.
  expect(tidied(['카페 하루/카페 하루/메뉴.pdf', '카페 하루 로고.png', '메모.txt'])).toEqual(['메모.txt', '카페 하루/메뉴.pdf', '카페 하루/카페 하루 로고.png']);
  // 안쪽 이름을 다른 폴더가 쓰고 있으면 하나로 줄이지 않는다. 그 폴더가 비어서 없어질 것이면 이름을 물려받는다.
  expect(tidied(['새 폴더/디자인/a.psd', '디자인/b.psd'])).toEqual(['디자인/b.psd', '새 폴더/디자인/a.psd']);
  expect(tidied(['새 폴더/디자인/a.psd', '디자인/'])).toEqual(['디자인/a.psd']);
  // 폴더의 깨진 이름도 바로잡는다.
  expect(tidied([`${'사진첩'.normalize('NFD')}/a.jpg`])).toEqual(['사진첩/a.jpg']);
});

test('처음에는 흩어진 파일만 다루고, 고르면 하위 폴더까지 다룬다', () => {
  const list = ['모음/20261103_회의록.hwp', '모음/IMG_20261104_101010.jpg', '새 폴더/강아지.jpg', '새 폴더/쿠팡 영수증.pdf', '카페 하루/메뉴/a_b.pdf', '사진/바다.jpg', '사진/일정표.hwp', '이마트 영수증.pdf', '고양이.jpg'];
  expect(tidied(list)).toEqual(['모음/20261103_회의록.hwp', '모음/IMG_20261104_101010.jpg', '사진/고양이.jpg', '사진/바다.jpg', '사진/일정표.hwp', '새 폴더/강아지.jpg', '새 폴더/쿠팡 영수증.pdf', '이마트 영수증.pdf', '카페 하루/메뉴/a_b.pdf']);
  expect(tidied(list, { scope: 'names' })).toEqual([
    '모음/20261103 회의록.hwp', '모음/20261104 101010.jpg', '사진/고양이.jpg', '사진/바다.jpg', '사진/일정표.hwp', '새 폴더/강아지.jpg', '새 폴더/쿠팡 영수증.pdf', '이마트 영수증.pdf', '카페 하루/메뉴/a b.pdf',
  ]);
  // 뜻 있는 폴더에 든 것은 그 자리에 두고, 뜻 없는 폴더에 든 것과 종류가 다른 것만 꺼낸다.
  expect(tidied(list, { scope: 'all' })).toEqual([
    '모음/20261103 회의록.hwp', '모음/20261104 101010.jpg', '사진/강아지.jpg', '사진/고양이.jpg', '사진/바다.jpg', '사진/일정표.hwp', '영수증/이마트 영수증.pdf', '영수증/쿠팡 영수증.pdf', '카페 하루/메뉴/a b.pdf',
  ]);
  expect(tidied(['가/a.jpg', '나/b.hwp', '나/다/c.jpg'], { scope: 'all', split: 'kind' })).toEqual(['문서/b.hwp', '사진/a.jpg', '사진/c.jpg']);
  // 뜻이 같은 폴더는 많이 든 쪽으로 합친다.
  expect(tidied(['사진/a.jpg', '이미지/b.jpg', '이미지/c.jpg', '이미지/여행/d.jpg', '메모/e.txt'], { scope: 'all' }))
    .toEqual(['메모/e.txt', '이미지/a.jpg', '이미지/b.jpg', '이미지/c.jpg', '이미지/여행/d.jpg']);
});

test('손으로 고친 것은 규칙보다 먼저다', () => {
  const list = ['강아지.jpg', '고양이.jpg', '가을 메뉴.hwp', '겨울 메모.hwp', '바로 가기.lnk'];
  const hand = (more: Partial<Hand>): Hand => ({ ...NO_HAND, ...more });
  const box = { key: '+hand:보관', name: '보관', parent: '' };
  expect(tidied(list, { hand: hand({ names: { '강아지.jpg': '우리 집 콩이.jpg' }, places: { '가을 메뉴.hwp': box, '바로 가기.lnk': box }, out: ['고양이.jpg'] }) }, undefined, false))
    .toEqual(['겨울 메모.hwp', '고양이.jpg', '보관/가을 메뉴.hwp', '보관/바로 가기.lnk', '우리 집 콩이.jpg']);
  // 새 폴더의 이름을 바꾸거나, 다른 폴더에 합치거나, 만들지 않는다.
  expect(tidied(list, { hand: hand({ folders: { '+image': { name: '우리 집' } } }) }, undefined, false)).toEqual(['문서/가을 메뉴.hwp', '문서/겨울 메모.hwp', '바로 가기.lnk', '우리 집/강아지.jpg', '우리 집/고양이.jpg']);
  expect(tidied(list, { hand: hand({ folders: { '+image': { into: '+document' } } }) }, undefined, false)).toEqual(['문서/가을 메뉴.hwp', '문서/강아지.jpg', '문서/겨울 메모.hwp', '문서/고양이.jpg', '바로 가기.lnk']);
  expect(tidied(list, { hand: hand({ folders: { '+image': { into: '' }, '+document': { into: '+image' } } }) }, undefined, false).length).toBe(5);
  // 규칙이 바뀌어 없어진 폴더로 옮겨 두었어도 그 폴더는 남는다.
  expect(tidied(list, { split: 'date', hand: hand({ places: { '강아지.jpg': { key: '+image', name: '사진', parent: '' } } }) }, undefined, false)).toContain('사진/강아지.jpg');
  // 그대로 두라고 부탁한 것도 직접 고친 것은 고친 대로 한다.
  expect(tidied(list, { asks: hear('사진은 그대로 둬')!.asks, hand: hand({ names: { '강아지.jpg': '콩이.jpg' } }) }, undefined, false).filter((path) => path.endsWith('.jpg'))).toEqual(['고양이.jpg', '콩이.jpg']);
  // 이름만 고쳤으면 추천한 폴더로 그대로 간다.
  const pets = [...list, '토끼.jpg'];
  expect(tidied(pets, {}, undefined, false).filter((path) => path.startsWith('사진/'))).toEqual(['사진/강아지.jpg', '사진/고양이.jpg', '사진/토끼.jpg']);
  expect(tidied(pets, { hand: hand({ names: { '강아지.jpg': '콩이.jpg' } }) }, undefined, false).filter((path) => path.startsWith('사진/'))).toEqual(['사진/고양이.jpg', '사진/콩이.jpg', '사진/토끼.jpg']);
  // 이미 있는 이름으로 고치면 그 폴더에 들어간다. 파일끼리 겹치면 번호가 붙는다.
  expect(tidied(['사진첩/고양이.jpg', ...list], { off: ['same'], hand: hand({ folders: { '+image': { name: '사진첩' } } }) }, undefined, false)).toContain('사진첩/고양이 2.jpg');
});

test('손으로 고쳐도 폴더끼리 이름이나 열쇠가 겹치지 않는다', () => {
  const hand = (more: Partial<Hand>): Hand => ({ ...NO_HAND, ...more });
  // 비어 있던 ‘문서’에 파일이 들어가면, 그 이름은 다른 폴더가 가져갈 수 없다.
  const list = ['카페/메뉴.txt', '문서/', '가을 계획.hwp', '겨울 계획.hwp'];
  expect(tidied(list, { split: 'kind' })).toEqual(['문서/가을 계획.hwp', '문서/겨울 계획.hwp', '카페/메뉴.txt']);
  expect(tidied(list, { split: 'kind', hand: hand({ folders: { 카페: { name: '문서' } } }) }, undefined, false)).toEqual(['문서/가을 계획.hwp', '문서/겨울 계획.hwp', '카페/메뉴.txt']);
  // 아무것도 넣지 않으면 없어질 폴더라서 이름을 물려받는다.
  expect(tidied(list, { split: 'keep', hand: hand({ folders: { 카페: { name: '문서' } } }) }, undefined, false)).toEqual(['가을 계획.hwp', '겨울 계획.hwp', '문서/메뉴.txt']);
  // 겹친 폴더를 줄이면서, 비어서 없어질 폴더와 이름이 같은 것이 그 곁으로 와도 둘을 헷갈리지 않는다.
  const facts = factsOf(tree(['새 폴더/기획/a.txt', '새 폴더/2026-10/기획/b.txt', '새 폴더/2026-10/메모/c.txt']));
  const made = plan(facts, wish({ hand: hand({ places: { '새 폴더/기획/a.txt': { key: '+hand:1', name: '보관', parent: '' } } }) }));
  const keys = made.places.map(({ key }) => key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(made.places.flatMap(({ items }) => items).length).toBe(3);
});

// ── 아무렇게나 어질러진 폴더 ──────────────────────────────────

/** 같은 씨앗이면 같은 차례로 나오는 수. 실패한 폴더를 다시 만들어 볼 수 있다. */
function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  const one = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  return { next, one, chance: (share: number) => next() < share, upTo: (most: number) => Math.floor(next() * (most + 1)) };
}

const SUBJECTS = ['카페 하루', '카페하루', '봄_이벤트', '마케팅 계획', '제주 여행', '우리집', 'Project Alpha', '3학년 2반', '이준호', 'summer-camp', '2026 예산'];
const THINGS = ['영수증', '견적서', '계약서', '회의록', '메뉴판', '로고', '일정표', '보고서', 'invoice', '사진', '발표자료', '정산', '매뉴얼', '출석부', '안내문'];
const ENDS = ['', '', '', ' 최종', '_최종', ' 진짜최종', '_수정', ' v2', '_v3', ' (1)', ' (2)', ' - 복사본', '_final', ' 수정본 (1)', '최종최종', ' ver.2', '_초안'];
const EXTS = ['.hwp', '.pdf', '.docx', '.xlsx', '.pptx', '.jpg', '.PNG', '.txt', '.zip', '.mp4', '.psd', '.JPG', '.heic', '.mp3', '.exe', '.xyz'];
const FOLDERS = ['사진', '이미지', '문서', '새 폴더', '새 폴더 (2)', '카페 하루', '영수증', '2026-10', '2026-11', '기타', 'ㅇㅇ', '01_기획', '02 디자인', 'Photos', '카페 하루 (1)', '제주 여행', 'backup'];

/** 사람이 어질러 놓은 것처럼 이름을 짓는다. */
function messyName({ one, chance, upTo }: ReturnType<typeof dice>): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const [month, day] = [two(9 + upTo(2)), two(1 + upTo(27))];
  const clock = `${two(upTo(23))}${two(upTo(59))}${two(upTo(3))}`;
  if (chance(0.3)) {
    return one([
      `KakaoTalk_2026${month}${day}_${clock}${upTo(999)}.jpg`, `IMG_2026${month}${day}_${clock}.jpg`, `IMG_${1000 + upTo(20)}.JPG`, `IMG_${1000 + upTo(20)}.MOV`, `Screenshot_2026${month}${day}-${clock}.png`,
      `스크린샷 2026-${month}-${day} ${clock}.png`, `2026${month}${day}_${clock}.jpg`, `문서${upTo(9)}.docx`, '제목 없음.hwp', '새 텍스트 문서.txt', `새 텍스트 문서 (${2 + upTo(3)}).txt`, 'image.png', `image (${1 + upTo(4)}).png`,
      `${upTo(30)}.jpg`, 'ㅁㄴㅇㄹ.txt', 'download.pdf', `IMG-2026${month}${day}-WA000${upTo(9)}.jpg`, `여행 (${1 + upTo(6)}).jpg`, `녹음 ${upTo(5)}.m4a`, 'desktop.ini', '프로그램.lnk', '받는 중.crdownload',
      `2026-${month}-${day} ${clock.slice(0, 5)}${upTo(9)} 카톡.jpg`, `2026-${month}-${day} ${clock}-2.jpg`,
    ]);
  }
  const date = one([`2026${month}${day}`, `2026-${month}-${day}`, `26${month}${day}`, `2026.${month}.${day}`, `2026년 ${+month}월 ${+day}일`, `${+month}월${+day}일`, `(2026.${month}.${day})`, `2026-${month}`]);
  const [gap, body] = [one([' ', '_', '-', ' ']), `${one(SUBJECTS)}${one([' ', '_', '', ' - '])}${one(THINGS)}`];
  const name = chance(0.45) ? (chance(0.5) ? `${date}${gap}${body}` : `${body}${gap}${date}`) : body;
  return `${chance(0.1) ? `${upTo(12)}. ` : ''}${name}${one(ENDS)}${one(EXTS)}`;
}

function messy(seed: number): Tree {
  const roll = dice(seed);
  const all: Tree = new Map();
  const dirs = [''];
  for (let n = roll.upTo(9); n > 0; n -= 1) {
    const dir = `${roll.one(dirs.filter((path) => path.split('/').length < 3))}/${roll.one(FOLDERS)}`.replace(/^\//, '');
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  for (const dir of dirs) if (dir && roll.chance(0.2)) all.set(`${dir}/`, null);
  const seen = new Set<string>();
  for (let n = 3 + roll.upTo(60); n > 0; n -= 1) {
    const dir = roll.chance(0.6) ? '' : roll.one(dirs);
    const path = `${dir}${dir && '/'}${messyName(roll)}`;
    if (seen.has(path.toLowerCase()) || dirs.some((one) => one.toLowerCase() === path.toLowerCase())) continue;
    seen.add(path.toLowerCase());
    const taken = roll.chance(0.3) ? `2026-1${roll.upTo(1)}-0${1 + roll.upTo(8)}T0${roll.upTo(9)}:0${roll.upTo(2)}:00` : null;
    all.set(path, {
      size: 1 + roll.upTo(300), modified: START - roll.upTo(40) * DAY + roll.upTo(3) * 3_600_000,
      detail: { taken: /\.(jpe?g|heic)$/i.test(path) ? taken : null, title: roll.chance(0.6) ? `${roll.one(SUBJECTS)} ${roll.one(THINGS)}` : null },
    });
  }
  return all;
}

/** 폴더의 모양을 알아보기 쉽게 적는다. 실패했을 때 읽는다. */
const drawn = (all: Tree) => [...all.keys()].sort().join('\n');

const filesIn = (all: Tree) => [...all.keys()].filter((path) => !path.endsWith('/') && !path.endsWith('desktop.ini')).length;

test('어떤 폴더를 정리해도 덮어쓰거나 잃는 파일이 없고, 두 번 정리하면 바꿀 것이 없다', () => {
  const wishes: Partial<Wish>[] = [
    {}, { scope: 'names' }, { scope: 'all' }, { split: 'kind' }, { split: 'date' }, { split: 'keep', scope: 'names' }, { split: 'kind', scope: 'all' }, { split: 'date', scope: 'all' },
    { style: { shape: 'plain', place: 'back', gap: '_' } }, { style: { shape: 'korean', gap: '-' }, scope: 'names' }, { style: { shape: 'short', place: 'back' }, scope: 'all' }, { stamp: true }, { off: ['same', 'gap', 'title'], scope: 'all' },
    { off: ['date', 'camera', 'vague'], scope: 'names' }, { off: ['copy', 'version', 'empty', 'nested'] },
  ];
  for (let seed = 1; seed <= 900; seed += 1) {
    const more = wishes[seed % wishes.length]!;
    const before = messy(seed);
    const where = () => `${seed} ${JSON.stringify(more)}\n${drawn(before)}`;
    const first = plan(factsOf(before), wish(more));
    let after: Tree;
    try {
      after = apply(before, first.steps);
    } catch (error) {
      throw new Error(`${(error as Error).message}\n${where()}`, { cause: error });
    }
    for (const { item, name, why } of first.changes.values()) if (name !== item.file.name && !why.length) throw new Error(`까닭이 없다: ${name}\n${where()}`);
    expect(filesIn(after), where()).toBe(filesIn(before) - first.steps.copies.length);
    const { steps } = plan(factsOf(after), wish(more));
    if (Object.values(steps).flat().length) throw new Error(`두 번째에 ${JSON.stringify(steps)}\n${where()}\n\n→\n${drawn(after)}`);
  }
});

/** 손으로 고친 것과 어긋난 데가 있으면 알려 준다. */
function broken(before: Tree, made: Plan, facts: ReturnType<typeof factsOf>, { names, places, out }: Hand): string | null {
  if (filesIn(apply(before, made.steps)) !== filesIn(before) - made.steps.copies.length) return '잃은 파일이 있다';
  const at = new Map(facts.paths.map((path, index) => [path, index]));
  const changeOf = (path: string) => made.changes.get(at.get(path)!);
  for (const [path, name] of Object.entries(names)) {
    if (!(changeOf(path)?.name ?? path.slice(path.lastIndexOf('/') + 1)).startsWith(name.replace(/\.[^.]*$/, ''))) return `정한 이름이 아니다: ${path} → ${changeOf(path)?.name}`;
  }
  for (const path of [...Object.keys(names), ...Object.keys(places)]) if (changeOf(path)?.same) return `손댄 것을 버린다: ${path}`;
  for (const path of out) if (changeOf(path)) return `빼 둔 것이 바뀐다: ${path}`;
  const listed = rowsOf(facts, made, out).flatMap(({ rows }) => rows.flatMap(({ at }) => at ?? []));
  if (new Set(listed).size !== listed.length) return '한 파일이 목록에 두 번 나온다';
  return [...made.changes.keys()].every((index) => listed.includes(index)) ? null : '바뀌는 파일이 목록에 없다';
}

test('손으로 아무렇게나 고쳐도 덮어쓰거나 잃는 파일이 없고, 고친 대로 된다', () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const roll = dice(seed * 7 + 3);
    const before = messy(seed);
    const facts = factsOf(before);
    const files = facts.paths.filter((path) => !path.endsWith('desktop.ini'));
    let now = wish({ scope: roll.one(['here', 'names', 'all']), split: roll.one(['auto', 'kind', 'date', 'keep']) });
    const done: string[] = [];
    try {
      for (let turn = 0, made = plan(facts, now); turn < 8; turn += 1, made = plan(facts, now)) {
        const problem = broken(before, made, facts, now.hand);
        if (problem) throw new Error(problem);
        const open = made.places.filter(({ kept, gone }) => !kept && !gone);
        const [some, place, other] = [Array.from({ length: 1 + roll.upTo(3) }, () => roll.one(files)), roll.one(open), roll.one(open)];
        const hands: [string, () => Wish][] = [
          [`보내기 ${some} → ${place.key}`, () => sendTo(now, some, { key: place.key, name: place.name, parent: place.parent ?? '' })],
          [`새 폴더로 ${some}`, () => sendTo(now, some, { key: `+hand:${turn}`, name: roll.one(FOLDERS), parent: '' })],
          [`이름 ${some[0]}`, () => nameFile(now, some[0]!, `${roll.one(SUBJECTS)}${/\.[^.]*$/.exec(some[0]!)?.[0] ?? ''}`)],
          [`빼기 ${some}`, () => leaveOut(now, some)],
          [`폴더 빼기 ${place.key}`, () => (place.was ? leaveOut(now, [place.key]) : now)],
          [`폴더 이름 ${place.key} → ${other.name}`, () => (place.parent === null || !other.name ? now : nameFolder(now, place.key, other.name))],
          [`합치기 ${place.key} → ${other.key}`, () => (place.was === null ? mergeFolder(now, place.key, other.key) : now)],
          ['부탁', () => grant(now, hear(roll.one(EXAMPLES))!, FIRST_WISH)],
          [`처음대로 ${some}, ${place.key}`, () => suggestAgain(now, [...some, place.key])],
        ];
        const [says, act] = roll.one(hands);
        done.push(says);
        now = act();
      }
    } catch (error) {
      throw new Error(`${(error as Error).message}\n${seed} ${JSON.stringify(now)}\n${done.join('\n')}\n\n${drawn(before)}`, { cause: error });
    }
  }
});
