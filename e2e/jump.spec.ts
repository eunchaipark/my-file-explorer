/** 이름으로 가기 */

import { renameSync, rmSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test, type App } from './app';

const box = (page: Page) => page.getByRole('dialog', { name: '이름으로 가기' });
const input = (page: Page) => box(page).getByRole('combobox');
/** 나온 줄의 이름과, 어디에서 온 것인지 */
const rows = (page: Page) => box(page).getByRole('option').evaluateAll((all) => all.map((one) => [one.querySelector('.cut')!.textContent, one.lastElementChild!.textContent].join(' · ')));
const names = async (page: Page) => (await rows(page)).map((row) => row.split(' · ')[0]);
const picked = (page: Page) => box(page).locator('[aria-selected="true"] > .cut').first();
/** 지금 보는 폴더의 이름 */
const here = (app: App) => app.page.locator('.tab[aria-selected="true"] .cut');

async function find(page: Page, text: string) {
  await page.keyboard.press('Control+k');
  await expect(input(page)).toBeFocused();
  await input(page).fill(text);
}

test('초성으로 찾아 가고, 아무것도 적지 않고 Enter를 누르면 앞서 보던 폴더로 돌아간다', async ({ app }) => {
  app.files({ '일/홈페이지 리뉴얼/사진 원본/': '', '일/홈페이지 리뉴얼/기획안.txt': '가', '일/가계부/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('일/홈페이지 리뉴얼/사진 원본'));
  await app.go(app.path('일/가계부'));
  await app.side('홈').click();

  // 홈에서는 방금 보던 폴더부터 나온다.
  await page.keyboard.press('Control+k');
  await expect(picked(page)).toHaveText('가계부');
  await expect.poll(() => names(page)).toEqual(expect.arrayContaining(['가계부', '사진 원본', '다운로드', '문서', '휴지통']));
  expect((await names(page)).slice(0, 2)).toEqual(['가계부', '사진 원본']);
  expect(await rows(page)).not.toContain('홈 · 위치');
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveCount(0);
  await expect(here(app)).toHaveText('가계부');
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Enter');
  await expect(here(app)).toHaveText('사진 원본');
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Enter');
  await expect(here(app)).toHaveText('가계부');

  // 초성, 섞어 쓴 글자, 들어 있는 폴더의 이름과 함께 띄어 적은 것
  for (const [text, name] of [['ㄷㅇㄹㄷ', '다운로드'], ['ㅅㅈㅇ', '사진 원본'], ['문ㅅ', '문서'], ['리뉴얼 원본', '사진 원본'], ['ㅎㅈㅌ', '휴지통']] as const) {
    await find(page, text);
    await expect(picked(page)).toHaveText(name);
    await page.keyboard.press('Enter');
    await expect(here(app)).toHaveText(name);
  }
  // 목록으로 포커스가 돌아와 바로 키보드를 쓸 수 있다.
  await find(page, 'ㄱㄱㅂ');
  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveCount(0);
  await expect(here(app)).toHaveText('휴지통');
  await page.keyboard.press('Backspace');
  await expect(here(app)).toHaveText('사진 원본');
});

test('이미 열린 탭이면 그 탭으로 가고, Ctrl+Enter나 가운데 버튼이면 새 탭에 연다', async ({ app }) => {
  app.files({ '은하수/': '', '구름/': '', '노을/': '' });
  await app.start();
  const { page } = app;
  const tabs = page.locator('.tab');
  await app.go(app.path('은하수'));
  await page.keyboard.press('Control+t');
  await app.go(app.path('구름'));
  await app.go(app.path('노을'));
  await find(page, '은하수');
  await expect.poll(() => rows(page)).toEqual(['은하수 · 열린 탭', '이 폴더에서 ‘은하수’ 찾기 · ']);
  await page.keyboard.press('Enter');
  await expect(tabs).toHaveCount(2);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');

  await find(page, '구름');
  await expect.poll(() => rows(page)).toEqual(['구름 · 최근 폴더', '이 폴더에서 ‘구름’ 찾기 · ']);
  await page.keyboard.press('Control+Enter');
  await expect(tabs).toHaveCount(3);
  await expect(here(app)).toHaveText('구름');
  await find(page, '노을');
  await box(page).getByRole('option').first().click({ button: 'middle' });
  await expect(tabs).toHaveCount(4);
  await expect(here(app)).toHaveText('노을');
});

test('화살표와 마우스로 고르고, 바깥을 누르거나 다시 누르면 닫힌다', async ({ app }) => {
  await app.start();
  const { page } = app;
  const opener = app.side('이름으로 가기');
  await opener.click();
  await expect(input(page)).toBeFocused();
  await opener.click();
  await expect(box(page)).toHaveCount(0);
  await opener.click();
  const all = box(page).getByRole('option');
  await expect(all.first()).toHaveAttribute('aria-selected', 'true');
  const total = await all.count();
  await page.keyboard.press('ArrowDown');
  await expect(all.nth(1)).toHaveAttribute('aria-selected', 'true');
  expect(await input(page).getAttribute('aria-activedescendant')).toBe(await all.nth(1).getAttribute('id'));
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(all.nth(total - 1)).toHaveAttribute('aria-selected', 'true');
  await expect(all.nth(total - 1)).toBeInViewport();
  await page.keyboard.press('ArrowDown');
  await expect(all.first()).toHaveAttribute('aria-selected', 'true');
  await all.nth(2).hover();
  await expect(all.nth(2)).toHaveAttribute('aria-selected', 'true');
  // 글자를 치면 다시 맨 위부터다. 마우스가 가만히 있으면 그 밑으로 들어온 줄이 골라지지 않는다.
  await input(page).fill('ㅁ');
  await expect(all.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+k');
  await expect(box(page)).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.mouse.click(700, 600);
  await expect(box(page)).toHaveCount(0);
  // 메뉴에서 열어도 바로 적을 수 있다.
  await page.getByRole('button', { name: '더보기' }).click();
  await app.menu('이름으로 가기').click();
  await expect(input(page)).toBeFocused();
  await page.keyboard.type('다운');
  await expect(picked(page)).toHaveText('다운로드');
});

test('지운 폴더는 빼고, 이름을 바꾼 폴더는 새 이름으로 나온다', async ({ app }) => {
  app.files({ '작업/옛 이름/': '', '작업/지울 폴더/': '', '작업/남길 폴더/': '' });
  await app.start();
  const { page } = app;
  for (const name of ['옛 이름', '지울 폴더', '남길 폴더']) await app.go(app.path('작업', name));
  await app.go(app.path('작업'));
  await app.row('옛 이름').click();
  await page.keyboard.press('F2');
  await page.locator('.rename').fill('새 이름');
  await page.keyboard.press('Enter');
  await expect(app.row('새 이름')).toBeVisible();
  // 다른 프로그램이 지운 것도 뺀다.
  rmSync(app.path('작업/지울 폴더'), { recursive: true });
  await page.keyboard.press('Control+k');
  await expect.poll(async () => (await names(page)).slice(0, 3)).toEqual(['남길 폴더', '새 이름', '바탕화면']);
  await input(page).fill('폴더');
  await expect.poll(() => names(page)).not.toContain('지울 폴더');
  await page.keyboard.press('Escape');
  renameSync(app.path('작업/남길 폴더'), app.path('작업/또 다른 이름'));
  await page.keyboard.press('Control+k');
  await expect.poll(async () => (await names(page))[0]).toBe('새 이름');
});

test('이름으로 명령을 부르고, 고른 파일에 하는 일은 그 파일의 이름이 함께 나온다', async ({ app }) => {
  app.files({ '작업/보고서.txt': '가', '작업/메모.txt': '나', '모음/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('모음'));
  await app.go(app.path('작업'));
  await find(page, '보기 트리');
  await expect(picked(page)).toHaveText('보기: 트리');
  await page.keyboard.press('Enter');
  await expect(page.locator('.list')).toHaveAttribute('data-mode', 'tree');

  await find(page, '새 폴더');
  await expect(picked(page)).toHaveText('새 폴더');
  // ‘새로 만들기’ 안에도 있지만 같은 일이라 한 번만 나온다.
  expect(await names(page)).not.toContain('새로 만들기: 폴더');
  await page.keyboard.press('Enter');
  // 새 폴더의 이름을 바로 적는다. 목록이 포커스를 도로 가져가지 않는다.
  await expect(page.locator('.rename')).toBeFocused();
  await page.locator('.rename').fill('정리');
  await page.keyboard.press('Enter');
  await expect(app.row('정리')).toBeVisible();

  await app.row('보고서.txt').click();
  // 옮길 폴더는 옮긴다는 말까지 쳐야 나온다.
  await page.keyboard.press('Control+k');
  await input(page).fill('다운');
  await expect.poll(() => names(page)).toEqual(['다운로드', '이 폴더에서 ‘다운’ 찾기']);
  await input(page).fill('이동 다운');
  const move = box(page).getByRole('option').first();
  await expect(move).toContainText('이동: 다운로드');
  await expect(move).toContainText('보고서.txt');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.has('Downloads/보고서.txt')).toBe(true);
  expect(app.has('작업/보고서.txt')).toBe(false);
  await find(page, '실행 취소');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.has('작업/보고서.txt')).toBe(true);

  await find(page, '설정');
  await expect(picked(page)).toHaveText('설정');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible();
});

test('경로를 적으면 안의 폴더가 이어서 나오고, 맞는 곳이 없으면 이 폴더에서 파일을 찾는다', async ({ app }) => {
  app.files({ '작업/사진/제주/': '', '작업/사진첩/': '', '작업/안쪽/가계부 2026.txt': '가' });
  await app.start();
  const { page } = app;
  await find(page, app.path('작업', '사'));
  await expect.poll(() => names(page)).toEqual(['사진', '사진첩', app.path('작업', '사')]);
  await page.keyboard.press('Tab');
  await expect(input(page)).toHaveValue(`${app.path('작업/사진')}/`);
  await expect.poll(() => names(page)).toEqual([`${app.path('작업/사진')}/`, '제주']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(here(app)).toHaveText('제주');
  // 적은 그대로도 연다. 파일이면 그 폴더에서 골라 준다.
  await find(page, app.path('작업/안쪽/가계부 2026.txt'));
  await page.keyboard.press('Enter');
  await expect(here(app)).toHaveText('안쪽');
  await expect.poll(() => app.selected()).toEqual(['가계부 2026.txt']);
  await find(page, app.path('없는 곳'));
  await page.keyboard.press('Enter');
  await expect(app.toast()).toContainText('폴더를 찾을 수 없습니다');

  await app.go(app.path('작업'));
  await find(page, '가계부');
  await expect(box(page).getByRole('status')).toHaveText('‘가계부’와 맞는 곳이 없습니다');
  await expect(picked(page)).toHaveText('이 폴더에서 ‘가계부’ 찾기');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.names()).toEqual(['가계부 2026.txt']);
  await expect(page.locator('.search input')).toHaveValue('가계부');
});

test('한글을 쓰던 중에도 다음 글자를 쳐서 찾고, 쓰던 글자를 끝낸 뒤에만 간다', async ({ app }) => {
  app.files({ '다람쥐/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('다람쥐'));
  await app.side('홈').click();
  await page.keyboard.press('Control+k');
  await input(page).fill('다라');
  await expect(picked(page)).toHaveText('다람쥐');
  await input(page).dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true });
  await expect(box(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(here(app)).toHaveText('다람쥐');
});
