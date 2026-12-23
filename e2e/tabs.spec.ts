import type { Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { expect, test, type App } from './app';

const tabs = (page: Page) => page.locator('.tab');
const titles = (page: Page) => page.locator('.tab').evaluateAll((all) => all.map((tab) => tab.getAttribute('data-tip')));
const here = (page: Page) => page.locator('.crumbs [aria-current]');

const threeTabs = async (app: App) => {
  app.files({ 'A/가.txt': '', 'A/속/깊은 곳/': '', 'B/나.txt': '', 'C/다.txt': '' });
  await app.start();
  await app.go(app.path('A'));
  for (const name of ['B', 'C']) {
    await app.page.keyboard.press('Control+t');
    await app.go(app.path(name));
  }
  await expect.poll(() => titles(app.page)).toEqual(['A', 'B', 'C']);
};

test('탭을 열고, 넘기고, 닫고, 다시 연다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+Tab');
  await expect(here(page)).toHaveText('A');
  await page.keyboard.press('Control+Shift+Tab');
  await expect(here(page)).toHaveText('C');
  await page.keyboard.press('Control+2');
  await expect(app.row('나.txt')).toBeVisible();
  await page.keyboard.press('Control+w');
  await expect.poll(() => titles(page)).toEqual(['A', 'C']);
  await page.keyboard.press('Control+Shift+t');
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);
  await expect(here(page)).toHaveText('B');

  // 폴더를 가운데 버튼으로 누르면 뒤에서 새 탭이 열린다.
  await page.keyboard.press('Control+1');
  await app.row('속').click({ button: 'middle' });
  await expect.poll(() => titles(page)).toEqual(['A', '속', 'B', 'C']);
  await expect(here(page)).toHaveText('A');
  await app.row('속').click({ button: 'right' });
  await app.menu('새 탭에서 열기').click();
  await expect(tabs(page)).toHaveCount(5);

  await tabs(page).first().click({ button: 'right' });
  await app.menu('다른 탭 모두 닫기').click();
  await expect.poll(() => titles(page)).toEqual(['A']);
});

test('탭을 끌어 순서를 바꾸고, 고정하고, 복제한다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  const first = (await tabs(page).first().boundingBox())!;
  await app.drag(tabs(page).nth(2), { x: first.x + 20, y: first.y + 16 });
  await expect.poll(() => titles(page)).toEqual(['C', 'A', 'B']);

  await tabs(page).nth(2).click({ button: 'right' });
  await app.menu('고정').click();
  await expect.poll(() => titles(page)).toEqual(['B', 'C', 'A']);
  await expect(tabs(page).first()).toHaveAttribute('data-pinned', 'true');
  // 고정한 탭은 ‘다른 탭 모두 닫기’에도 남는다.
  await tabs(page).nth(2).click({ button: 'right' });
  await app.menu('다른 탭 모두 닫기').click();
  await expect.poll(() => titles(page)).toEqual(['B', 'A']);
  await tabs(page).nth(1).click({ button: 'right' });
  await app.menu('복제').click();
  await expect.poll(() => titles(page)).toEqual(['B', 'A', 'A']);
});

test('탭마다 위치, 기록, 선택, 스크롤을 따로 기억한다', async ({ app }) => {
  app.files({ 'B/나.txt': '', ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`A/파일 ${i}.txt`, ''])), 'A/0 폴더/안.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('파일 0.txt').click();
  await page.locator('.scroller').evaluate((element) => void (element.scrollTop = 2400));
  await page.waitForTimeout(100);
  await page.keyboard.press('Control+t');
  await app.go(app.path('B'));
  await page.keyboard.press('Control+1');
  await expect.poll(() => page.locator('.scroller').evaluate((element) => element.scrollTop)).toBe(2400);
  await expect(page.locator('.status')).toContainText('1개 선택');

  // 안으로 들어갔다 돌아와도 그대로다.
  await app.go(app.path('A/0 폴더'));
  await expect(app.row('안.txt')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => page.locator('.scroller').evaluate((element) => element.scrollTop)).toBe(2400);
  await expect(page.locator('.status')).toContainText('1개 선택');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(app.row('안.txt')).toBeVisible();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(here(page)).toHaveText('A');
  await expect.poll(() => app.selected()).toEqual(['0 폴더']);
});

test('나란히 보고, 사이에서 끌어 옮긴다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  // 세 번째 탭을 화면 오른쪽 끝으로 끈다.
  const main = (await page.locator('.main').boundingBox())!;
  await app.drag(tabs(page).nth(2), { x: main.x + main.width - 60, y: main.y + 300 }, {
    before: () => expect(page.locator('.split-zone')).toHaveAttribute('data-over', 'true'),
  });
  const panes = page.locator('.pane');
  await expect(panes).toHaveCount(2);
  await expect.poll(() => titles(page).then((all) => all.length)).toBe(2);
  await expect(panes.nth(1).locator('.row')).toHaveCount(1);
  await app.drag(panes.nth(1).locator('.row').first(), panes.nth(0).locator('.scroller'), {
    before: () => expect(page.locator('.drag-label')).toContainText('1개 이동 ·'),
  });
  await expect(panes.nth(1).locator('.row')).toHaveCount(0);
  await expect(panes.nth(0).locator('.row').filter({ hasText: '다.txt' })).toBeVisible();

  // 우클릭으로도 연다. 한쪽을 닫으면 다시 하나가 된다.
  await tabs(page).filter({ has: page.locator('svg') }).first().click({ button: 'right' });
  await expect(app.menu('나란히 보기')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
});

test('파일을 끈 채 다른 탭 위에 머물면 그 탭이 열리고 놓을 수 있다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+1');
  await app.drag(app.row('가.txt'), tabs(page).nth(1), {
    hold: 900,
    before: async () => {
      await expect(here(page)).toHaveText('B');
      const box = (await page.locator('.scroller').boundingBox())!;
      await page.mouse.move(box.x + 300, box.y + 300, { steps: 4 });
      await expect(page.locator('.drag-label')).toHaveText('1개 이동 · B');
    },
  });
  await expect.poll(() => app.has('B/가.txt')).toBe(true);
  expect(app.has('A/가.txt')).toBe(false);
});

test('폴더를 끌면 새 탭과 새 창 자리가 나타나고, 사이드바의 폴더는 탭 줄에 놓아 연다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+1');
  const zone = page.locator('[data-drop-zone="tab"]');
  const row = (await app.row('속').boundingBox())!;
  await app.row('속').hover();
  await page.mouse.move(row.x + 24, row.y + 16);
  await page.mouse.down();
  await page.mouse.move(row.x + 60, row.y + 40, { steps: 4 });
  await expect(zone).toBeVisible();
  const box = (await zone.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 16, { steps: 4 });
  await expect(page.locator('.drag-label')).toHaveText('새 탭으로 열기');
  await page.mouse.up();
  await expect(here(page)).toHaveText('속');
  expect(app.has('A/속')).toBe(true);

  await app.settled();
  const last = (await tabs(page).last().boundingBox())!;
  await app.drag(app.side('문서'), { x: last.x + last.width - 10, y: last.y + 16 });
  await expect.poll(() => titles(page).then((all) => all.at(-1))).toBe('문서');
});

test('여러 창에서 파일과 즐겨찾기가 함께 바뀐다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+1');
  await page.keyboard.press('Control+n');
  const second = await app.open(2);
  await expect(here(second)).toHaveText('A');
  await expect(app.row('가.txt', second)).toBeVisible();

  await page.bringToFront();
  await app.row('가.txt').click();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('바뀐 이름.txt');
  await page.keyboard.press('Enter');
  await expect(app.row('바뀐 이름.txt', second)).toBeVisible();
  await expect(app.row('가.txt', second)).toHaveCount(0);

  await page.getByRole('button', { name: '즐겨찾기 등록' }).click();
  await expect(app.side('A', second)).toBeVisible();

  // 다른 프로그램이 바꾼 것도 두 창에 나타난다.
  writeFileSync(app.path('A/밖에서.txt'), '');
  await expect(app.row('밖에서.txt')).toBeVisible();
  await expect(app.row('밖에서.txt', second)).toBeVisible();
});

test('폴더 이름을 바꾸면 그 안을 보던 탭도 따라간다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+t');
  await app.go(app.path('A/속/깊은 곳'));
  await page.keyboard.press('Control+1');
  await app.row('속').click();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('겉');
  await page.keyboard.press('Enter');
  await expect(app.row('겉')).toBeVisible();
  await page.keyboard.press('Control+4');
  await expect(page.locator('.crumbs')).toContainText('겉');
  await expect(page.locator('.empty')).toContainText('비어 있는 폴더입니다');
});

test('앱을 다시 켜면 창과 탭이 그대로 돌아온다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await tabs(page).nth(1).click({ button: 'right' });
  await app.menu('고정').click();
  await page.keyboard.press('Control+2');
  await page.keyboard.press('Control+n');
  const second = await app.open(2);
  await app.go(app.path('A/속'), second);
  await expect(here(second)).toHaveText('속');
  await app.restart();
  await expect.poll(() => titles(app.page)).toEqual(['B', 'A', 'C']);
  await expect(tabs(app.page).first()).toHaveAttribute('data-pinned', 'true');
  await expect(here(app.page)).toHaveText('A');
  // 마지막에 쓰던 창을 나중에 열어 맨 앞에 둔다.
  await expect(here(await app.open(2))).toHaveText('속');
});
