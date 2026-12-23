/** 겹침 검사와 눈으로 보는 비교에 함께 쓰는 화면들. 이름은 아주 길게, 상태는 여러 가지로 둔다. */

import { expect, type Page } from '@playwright/test';
import type { Boot, Conflict, Job } from '../src/bindings/core';
import { HOME, LONG, NOW, SITE } from './sample';

const visit = (path: string | null, kind = 'folder') => ({ visits: [{ place: path === null ? { kind } : { kind, path }, scroll: 0, selected: [], cursor: null }], at: 0 });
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
  act?: (page: Page) => Promise<void>;
}

const open = (path: string): Partial<Boot> => ({ tabs: { folder: path } });
const setting = async (page: Page) => {
  await page.getByRole('button', { name: '더보기' }).first().click();
  await page.locator('.menu-item', { hasText: '설정' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
};
const view = (n: number) => async (page: Page) => page.keyboard.press(`Control+Shift+${n}`);

export const SCENES: Record<string, Scene> = {
  '홈': {},
  '폴더': { boot: open(SITE), act: (page) => page.locator('.row').nth(2).click() },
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
  '비어 있음': { boot: { ...open(`${SITE}\\사진 원본`), favorites: [], disks: [] } },
};
