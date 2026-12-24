/** 겹침 검사와 눈으로 보는 비교에 함께 쓰는 화면들. 이름은 아주 길게, 상태는 여러 가지로 둔다. */

import { expect, type Page } from '@playwright/test';
import type { AppError, Boot, Conflict, Job } from '../src/bindings/core';
import { CONNECTIONS, HOME, KINDS, LONG, LONGS, NEWER, NOW, PHOTOS, PICTURES, SITE } from './sample';
import { problem, row } from './windows';

const visit = (path: string | null, kind = 'folder', open: string[] = []) =>
  ({ visits: [{ place: path === null ? { kind } : { kind, path }, scroll: 0, selected: [], cursor: null }], at: 0, open });
const tab = (...panes: ReturnType<typeof visit>[]) => ({ panes, focus: 0, pinned: false });
export const job = (more: Partial<Job>): Job => ({
  id: 1, kind: 'copy', phase: 'running', window: 'w1', count: 4, firstName: '강의 1편.mp4', dest: 'D:\\', filesDone: 1, filesTotal: 4, progress: 0.62,
  etaSecs: 20, verifying: false, conflicts: [], failures: [], results: [], ...more,
});
const brief = (path: string, name: string, size: number, modified: number) => ({ path: `${path}\\${name}`, name, size, modified, isDir: false });
const conflict = (id: number, name: string): Conflict => ({
  id, source: brief(`${HOME}\\Downloads`, name, 9_900_000, NOW), target: brief(`${HOME}\\Documents\\${LONG}`, name, 1_023_000, NOW - 9e9), canReplace: true,
});

export interface Scene {
  boot?: Partial<Boot>;
  /** 이 명령에는 이렇게 답한다. */
  answers?: Record<string, () => unknown>;
  act?: (page: Page) => Promise<void>;
}

const open = (path: string): Partial<Boot> => ({ tabs: { folder: path } });
const setting = async (page: Page) => {
  await page.getByRole('button', { name: '더보기' }).first().click();
  await page.locator('.menu-item', { hasText: '설정' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
};
const OFFICE = '\\\\FILES\\공용';
const fail = (code: AppError['code'], path = OFFICE) => () => Promise.reject(problem(code, path));
/** 두 번째 것은 이름이 아주 길고 끊겨 있다. */
const wordy = CONNECTIONS.map((item) => (item.path === OFFICE ? { ...item, name: `${LONG} 공용 저장소`, broken: true } : item));
const fillConnect = async (page: Page) => {
  await page.getByRole('button', { name: '주소 연결' }).click();
  await page.getByLabel('주소', { exact: true }).fill('\\\\아주-긴-이름을-가진-사무실-공용-저장소-2026\\고객 만족도 조사');
  await expect(page.getByText('공유 폴더(SMB)로 연결합니다')).toBeVisible();
};
const view = (n: number) => async (page: Page) => page.keyboard.press(`Control+Shift+${n}`);
/** 이름이 긴 파일을 크게 미리 본다. */
const look = (ext: string, more?: (page: Page) => Promise<unknown>): Scene => ({
  boot: open(LONGS),
  act: async (page) => {
    await row(page, `${LONG}.${ext}`).click();
    await page.keyboard.press('Space');
    await expect(page.locator('.preview .take[data-on]:not([data-wait]), .preview [role="alert"]').first()).toBeVisible();
    await more?.(page);
  },
});
const seek = async (page: Page, text: string) => {
  await page.keyboard.press('Control+f');
  await page.keyboard.type(text);
  await expect(page.locator('.found small')).toBeVisible();
};
/** 오른쪽 패널에 작게 나오는 것 */
const small = (ext: string): Scene => ({
  boot: open(LONGS),
  act: async (page) => {
    await row(page, `${LONG}.${ext}`).click();
    // 글자가 크면 패널이 접혀 있다.
    if (await page.locator('.small').isHidden()) await page.getByRole('button', { name: '오른쪽 패널', exact: true }).click();
    await expect(page.locator('.small-take[data-look="ready"]')).toBeVisible();
  },
});

export const SCENES: Record<string, Scene> = {
  '홈': {},
  '폴더': { boot: open(SITE), act: (page) => page.locator('.row').nth(2).click() },
  '모든 종류': { boot: open(KINDS), act: (page) => page.locator('.row').nth(3).click() },
  '모든 종류의 큰 아이콘': { boot: open(KINDS), act: view(2) },
  '저장 공간': { boot: open(SITE), act: (page) => page.getByRole('button', { name: '오른쪽 패널', exact: true }).click() },
  '긴 이름': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row').nth(2).click();
    await page.locator('.row').nth(1).click({ modifiers: ['Shift'] });
  } },
  '긴 이름 하나': { boot: open(`${HOME}\\Documents`), act: (page) => page.locator('.row', { hasText: '고객' }).nth(1).click() },
  '아주 큰 아이콘': { boot: open(`${HOME}\\Documents`), act: view(1) },
  '큰 아이콘': { boot: open(`${HOME}\\Documents`), act: view(2) },
  '보통 아이콘': { boot: open(`${HOME}\\Documents`), act: view(3) },
  '작은 아이콘': { boot: open(`${HOME}\\Documents`), act: view(4) },
  '목록': { boot: open(`${HOME}\\Documents`), act: view(5) },
  '타일': { boot: open(`${HOME}\\Documents`), act: view(7) },
  '내용': { boot: open(`${HOME}\\Documents`), act: view(8) },
  '트리': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await view(9)(page);
    await page.locator('.twist').first().click();
    await row(page, `${LONG}.csv`).click();
  } },
  '모두 펼친 트리': { boot: open(HOME), act: async (page) => {
    await view(9)(page);
    await page.getByRole('button', { name: '모두 펼치기' }).click();
    await expect(row(page, '회의 메모.txt')).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.locator('.twist-note').first()).toBeVisible();
  } },
  '나란히 본 트리': {
    boot: {
      tabs: { active: 0, tabs: [tab(visit(HOME, 'folder', [`${HOME}\\Projects`, SITE, `${SITE}\\사진 원본`]), visit(`${HOME}\\Documents`, 'folder', [LONGS]))] },
      folderViews: Object.fromEntries([HOME, `${HOME}\\Documents`].map((path) => [path.toLowerCase(), { mode: 'tree' }])),
    },
    act: (page) => row(page, `${LONG}.md`).click(),
  },
  '단': { boot: open(SITE), act: async (page) => {
    await view(0)(page);
    await row(page, 'Documents').click();
    await row(page, LONG).click();
    await expect(page.locator('.step')).toHaveCount(3);
  } },
  '나란히 본 단': {
    boot: {
      tabs: { active: 0, tabs: [tab(visit(SITE), visit(HOME))] },
      folderViews: { [HOME.toLowerCase()]: { mode: 'columns' } },
    },
    act: async (page) => {
      await page.locator('.pane').nth(1).locator('.row').nth(1).click();
      await expect(page.locator('.pane').nth(1).locator('.step')).toHaveCount(2);
    },
  },
  '보기 설정': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await view(9)(page);
    await page.getByRole('button', { name: '보기 설정' }).click();
    await expect(page.getByRole('dialog', { name: '보기 설정' })).toBeVisible();
  } },
  '묶어 본 단': {
    boot: {
      ...open(KINDS), folderViews: { [KINDS.toLowerCase()]: { mode: 'columns', order: { sort: 'name', descending: false, group: 'kind' } } },
    },
    act: async (page) => {
      await page.locator('.group[data-group]').nth(1).click();
      await page.locator('.group[data-group]').nth(3).hover();
      await expect(page.locator('[data-group-all]').nth(2)).toHaveCSS('opacity', '1');
    },
  },
  '하위 폴더까지 한꺼번에': {
    boot: open(HOME),
    act: async (page) => {
      await page.keyboard.press('Control+Shift+H');
      await expect(page.locator('.status')).toContainText('하위 폴더까지');
      await expect(page.locator('.pane .row').first()).toBeVisible();
    },
  },
  '축소판': { boot: { ...open(PICTURES), folderViews: {} } },
  '큰 축소판': { boot: { ...open(PICTURES), folderViews: { [PICTURES.toLowerCase()]: { mode: 'extraLarge' } } } },
  '타일 축소판': { boot: { ...open(PICTURES), folderViews: { [PICTURES.toLowerCase()]: { mode: 'tiles' } } } },
  '나란히 보기와 여러 탭': {
    boot: {
      tabs: { active: 0, tabs: [tab(visit(`${HOME}\\Downloads`), visit(`${HOME}\\Documents`)), tab(visit(`${HOME}\\Documents\\${LONG}`)), ...Array.from({ length: 7 }, () => tab(visit(SITE)))] },
      jobs: [job({}), job({ id: 2, kind: 'move', count: 1, firstName: `${LONG}.xlsx`, phase: 'paused' })],
    },
    act: (page) => page.locator('.pane').first().locator('.row').nth(1).click(),
  },
  '진행 상황': {
    boot: { ...open(SITE), jobs: [job({ count: 1, firstName: `${LONG}.xlsx` })] },
    act: async (page) => {
      await page.locator('.row').nth(1).click();
      await page.locator('.row').nth(4).click({ modifiers: ['Shift'] });
    },
  },
  '여러 작업': {
    boot: { ...open(SITE), jobs: [job({ count: 1, firstName: `${LONG}.xlsx` }), job({ id: 2, phase: 'diskFull' }), job({ id: 3, phase: 'waiting', count: 12000 }), job({ id: 4, phase: 'disconnected' })] },
    act: (page) => page.getByRole('button', { name: '외 3건' }).click(),
  },
  '네트워크': { boot: open('\\\\'), act: (page) => page.locator('.row').first().click() },
  '펼친 네트워크와 Linux': { boot: open('\\\\NAS'), act: async (page) => {
    for (const name of ['민지의 S24', '네트워크', 'NAS', 'Linux', 'Ubuntu']) {
      await page.locator('.side-item').filter({ hasText: name }).first().focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.side-item').filter({ hasText: name }).first()).toHaveAttribute('aria-expanded', 'true');
    }
    await expect(page.locator('.side-item').filter({ hasText: 'etc' })).toBeVisible();
  } },
  '연결할 수 없는 컴퓨터': { boot: open('\\\\아주-긴-이름을-가진-사무실-공용-저장소-2026') },
  '휴지통': { boot: { tabs: { active: 0, tabs: [tab(visit(null, 'trash'))] } }, act: (page) => page.locator('.row').nth(1).click() },
  '찾기': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.keyboard.press('Control+f');
    await page.locator('.search input').fill('없는 이름');
  } },
  '경로 입력': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.keyboard.press('Control+l');
    await page.getByLabel('경로 입력').fill(`${HOME}\\D`);
    await expect(page.locator('.suggest')).toBeVisible();
  } },
  '사라진 폴더': { boot: open(`${HOME}\\Pictures\\제주 2026`) },
  '같은 이름 하나': { boot: { ...open(SITE), jobs: [job({ phase: 'needsDecision', conflicts: [conflict(1, `${LONG}.xlsx`)] })] } },
  '같은 이름 여럿': { boot: { ...open(SITE), jobs: [job({ phase: 'needsDecision', conflicts: [conflict(1, `${LONG}.xlsx`), conflict(2, '일정.xlsx'), { ...conflict(3, '발표.pptx'), canReplace: false }] })] } },
  '실패': {
    boot: { ...open(SITE), jobs: [job({ phase: 'done', filesDone: 12, failures: [
      { path: `${SITE}\\${LONG}.xlsx`, name: `${LONG}.xlsx`, error: { code: 'inUse', message: '', path: null, program: 'Microsoft Excel' } },
      { path: `${SITE}\\가.txt`, name: '가.txt', error: { code: 'accessDenied', message: '', path: null, program: null } },
    ] })] },
    act: (page) => page.getByRole('button', { name: '자세히' }).click(),
  },
  '폴더 등록': { boot: open(SITE), act: async (page) => {
    await page.getByRole('button', { name: '폴더 등록' }).click();
    await page.getByLabel('폴더', { exact: true }).fill(`${HOME}\\Documents`);
    await expect(page.locator('.picker-list')).toContainText('고객 만족도');
  } },
  '설정': { boot: open(SITE), act: setting },
  '한꺼번에 이름 변경': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.keyboard.press('Control+a');
    await page.keyboard.press('F2');
    await page.getByLabel('새 이름').fill(LONG);
  } },
  '이름 변경': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row', { hasText: '고객' }).nth(1).click();
    await page.keyboard.press('F2');
  } },
  '파일 메뉴': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row', { hasText: '고객' }).nth(1).click({ button: 'right' });
    await expect(page.locator('.menu')).toBeVisible();
  } },
  '연결한 폴더': { boot: { ...open(PHOTOS), connections: wordy }, act: (page) => page.locator('.row').nth(4).click() },
  '끊긴 연결': {
    boot: { ...open(PHOTOS), connections: CONNECTIONS.map((item) => ({ ...item, name: `${LONG} 공용 저장소`, broken: item.id === 1 })) },
    act: (page) => expect(page.locator('.notice')).toBeVisible(),
  },
  '아직 연결하지 않은 곳': { boot: open(OFFICE), answers: { list_dir: fail('notConnected') } },
  '연결하지 못한 곳': { boot: { ...open(OFFICE), connections: wordy }, answers: { list_dir: fail('disconnected') } },
  '주소 연결': { act: fillConnect },
  '주소 연결 실패': { answers: { add_connection: fail('loginConflict') }, act: async (page) => {
    await fillConnect(page);
    await page.getByLabel('아이디').fill('minji');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
  } },
  '주소 편집': { act: async (page) => {
    await page.locator('.side-item', { hasText: '집 NAS' }).click({ button: 'right' });
    await page.locator('.menu-item', { hasText: '주소 편집' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  } },
  '로그인': { boot: { connections: wordy }, answers: { list_dir: fail('loginNeeded'), log_in: fail('wrongPassword') }, act: async (page) => {
    await page.locator('.side-item', { hasText: '공용 저장소' }).click();
    await page.getByLabel('비밀번호', { exact: true }).fill('1234567890'.repeat(8));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
  } },
  '수정 허용': { boot: { ...open(PHOTOS), connections: [{ ...CONNECTIONS[0]!, name: `${LONG} 공용 저장소` }] }, act: async (page) => {
    await page.getByRole('button', { name: '보기 전용' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  } },
  '연결 메뉴': { act: async (page) => {
    await page.locator('.side-item', { hasText: '집 NAS' }).click({ button: 'right' });
    await expect(page.locator('.menu')).toBeVisible();
  } },
  '새 버전': { boot: { update: NEWER } },
  '업데이트 내려받는 중': { boot: { update: { ...NEWER, phase: 'downloading', progress: 0.43 } } },
  '업데이트가 기다리는 중': { boot: { update: { ...NEWER, phase: 'waiting' } } },
  '업데이트 설치': { boot: { update: { ...NEWER, phase: 'installing' } } },
  '설정의 업데이트': {
    boot: { update: { ...NEWER, found: { version: '0.3.0', notes: `- ${LONG}\n- ${'https://'.repeat(20)}` } } },
    act: async (page) => {
      await setting(page);
      await page.getByText('새 버전 자동으로 확인').scrollIntoViewIfNeeded();
    },
  },
  '비어 있음': { boot: { ...open(`${SITE}\\사진 원본`), favorites: [], disks: [] } },
  '미리보기 · 그림': look('jpg'),
  '미리보기 · 글': look('txt', (page) => seek(page, '고객')),
  '미리보기 · 코드': look('js'),
  '미리보기 · 표': look('csv', async (page) => {
    await seek(page, '고객');
    await page.getByLabel('모두 고르기').click();
    await expect(page.locator('.pill')).toContainText('평균');
  }),
  '미리보기 · 마크다운': look('md'),
  '미리보기 · PDF': look('pdf', async (page) => {
    await page.getByRole('button', { name: '축소판 펴기' }).click();
    await expect(page.locator('.thumb canvas').first()).toBeVisible();
    await seek(page, '제주');
  }),
  '미리보기 · 목차': look('pdf', async (page) => {
    await page.getByRole('button', { name: '축소판 펴기' }).click();
    await page.getByRole('button', { name: '목차' }).click();
  }),
  '미리보기 · 압축 파일': look('zip'),
  '미리보기 · 영상': look('mov'),
  '미리보기 · 열 수 없는 파일': look('hwp'),
  '미리보기 · 큰 파일': { boot: open(LONGS), act: async (page) => {
    await row(page, '큰 그림.png').click();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: '미리보기 불러오기' }).last()).toBeVisible();
  } },
  '미리보기 · 메뉴': look('pdf', async (page) => {
    await page.locator('.preview').getByRole('button', { name: '더보기' }).click();
    await expect(page.locator('.menu')).toBeVisible();
  }),
  '작은 미리보기 · 표': small('csv'),
  '작은 미리보기 · 마크다운': small('md'),
  '작은 미리보기 · 압축 파일': small('zip'),
};
