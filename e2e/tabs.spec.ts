import type { Locator, Page } from '@playwright/test';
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

  // 폴더를 가운데 버튼으로 누르면 뒤에서 새 탭이 열림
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
  // 고정한 탭은 ‘다른 탭 모두 닫기’에도 남음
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

  // 안으로 들어갔다 돌아와도 그대로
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
  // 세 번째 탭을 화면 오른쪽 끝으로 끔
  const main = (await page.locator('.main').boundingBox())!;
  await app.drag(tabs(page).nth(2), { x: main.x + main.width - 60, y: main.y + 300 }, {
    before: () => expect(page.locator('.split-zone')).toHaveAttribute('data-over', 'true'),
  });
  const panes = page.locator('.pane');
  await expect(panes).toHaveCount(2);
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);
  await expect(page.getByRole('tablist', { name: '오른쪽 탭' }).getByRole('tab')).toHaveCount(1);
  await expect(panes.nth(1).locator('.row')).toHaveCount(1);
  await app.drag(panes.nth(1).locator('.row').first(), panes.nth(0).locator('.scroller'), {
    before: () => expect(page.locator('.drag-label')).toContainText('1개 이동 ·'),
  });
  await expect(panes.nth(1).locator('.row')).toHaveCount(0);
  const moved = panes.nth(0).locator('.row').filter({ hasText: '다.txt' });
  await expect(moved).toBeVisible();
  // 방금 옮겼다고 알리는 것이 가리고 있는 자리에도 놓음
  const notice = page.locator('.toast');
  await app.drag(moved, notice, {
    before: async () => {
      const box = (await notice.boundingBox())!;
      await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
      await expect(page.locator('.drag-label')).toHaveText('1개 이동 · C');
    },
  });
  await expect.poll(() => app.has('C/다.txt')).toBe(true);
  await expect(moved).toHaveCount(0);

  // 합쳐도 두 쪽에서 열었던 탭이 모두 남음
  await tabs(page).first().click({ button: 'right' });
  await app.menu('나란히 보기 끝내기').click();
  await expect(panes).toHaveCount(1);
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);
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

/**
 * 끌어서 탭 줄에 올린 채로 둠. `part`는 탭 안의 위치(0 왼쪽, 1 오른쪽), `beyond`는 더 간 거리
 * 끌면 탭이 좁아지므로 위치는 끌기 시작한 다음에 잼
 */
async function hold(app: App, from: Locator, index: number, part: number, beyond = 0) {
  const { page } = app;
  await app.settled();
  const inside = Math.min(24, (await from.boundingBox())!.width / 2);
  await from.hover({ position: { x: inside, y: 10 } });
  const start = (await from.boundingBox())!;
  const [x, y] = [start.x + inside, start.y + 10];
  await page.mouse.down();
  await page.mouse.move(x + 20, y + 8, { steps: 4 });
  await app.settled();
  const box = (await tabs(page).nth(index).boundingBox())!;
  await page.mouse.move(box.x + box.width * part + beyond, 20, { steps: 6 });
}
const label = (page: Page) => page.locator('.drag-label');

test('폴더를 탭 줄 어디에 놓아도 그 자리에 새 탭으로 열린다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+1');

  // 빈 곳에 놓으면 맨 끝
  await hold(app, app.row('속'), 2, 1, 260);
  await expect(label(page)).toHaveText('새 탭으로 열기');
  await expect(page.locator('.tab-zones > span').first()).toHaveAttribute('data-over', '');
  await page.mouse.up();
  await expect(here(page)).toHaveText('속');
  expect(await titles(page)).toEqual(['A', 'B', 'C', '속']);
  expect(app.has('A/속')).toBe(true);

  // 탭과 탭 사이에 놓으면 그 사이
  await page.keyboard.press('Control+1');
  await hold(app, app.row('속'), 1, 0.95);
  await expect(label(page)).toHaveText('새 탭으로 열기');
  await expect(page.locator('.tab-gap')).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(['A', 'B', '속', 'C', '속']);

  // 보고 있던 탭 위에 놓아도 옮길 것이 없으니 새 탭
  await page.keyboard.press('Control+1');
  await hold(app, app.row('속'), 0, 0.55);
  await expect(label(page)).toHaveText('새 탭으로 열기');
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(['A', '속', 'B', '속', 'C', '속']);
  expect(app.has('A/속')).toBe(true);

  // 다른 탭의 가운데에 놓으면 그 탭이 보던 폴더로 옮김
  await page.keyboard.press('Control+1');
  await hold(app, app.row('속'), 2, 0.5);
  await expect(label(page)).toHaveText('1개 이동 · B');
  await page.mouse.up();
  await expect.poll(() => app.has('B/속')).toBe(true);
});

test('사이드바와 경로의 폴더도 탭 줄에 놓아 열고, 파일은 들어 있는 곳을 연다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await page.keyboard.press('Control+1');
  await hold(app, app.side('문서'), 0, 0.05);
  await expect(label(page)).toHaveText('새 탭으로 열기');
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(['문서', 'A', 'B', 'C']);

  // 주소에서 끌면 지금 폴더도 위 폴더도 열림. 끌던 탭은 그대로
  await page.keyboard.press('Control+2');
  await expect(here(page)).toHaveText('A');
  await hold(app, here(page), 3, 1, 60);
  await expect(label(page)).toHaveText('새 탭으로 열기');
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(['문서', 'A', 'B', 'C', 'A']);
  await expect(tabs(page).last()).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('경로 입력')).toHaveCount(0);

  await page.keyboard.press('Control+2');
  await hold(app, app.row('가.txt'), 4, 1, 30);
  await expect(label(page)).toHaveText('새 탭에서 위치 열기');
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(['문서', 'A', 'B', 'C', 'A', 'A']);
  await expect.poll(() => app.selected()).toEqual(['가.txt']);
});

test('탭을 Ctrl과 함께 끌면 같은 주소가 하나 더 열리고, Esc를 누르면 제자리로 돌아간다', async ({ app }) => {
  await threeTabs(app);
  const { page } = app;
  await hold(app, tabs(page).first(), 2, 0.9);
  await expect.poll(() => titles(page)).toEqual(['B', 'C', 'A']);
  // 누르는 동안에는 원래 탭이 제자리로 돌아가고, 새 탭이 들어갈 자리가 보임
  await page.keyboard.down('Control');
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C']);
  await expect(label(page)).toHaveText('복제 · A');
  await expect(page.locator('.tab-gap')).toHaveCount(1);
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C', 'A']);
  await expect(tabs(page).last()).toHaveAttribute('aria-selected', 'true');

  await hold(app, tabs(page).nth(1), 3, 0.9);
  await expect.poll(() => titles(page)).toEqual(['A', 'C', 'A', 'B']);
  await page.keyboard.press('Escape');
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C', 'A']);
  await page.mouse.up();
  await expect.poll(() => titles(page)).toEqual(['A', 'B', 'C', 'A']);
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

  // 다른 프로그램이 바꾼 것도 두 창에 나타남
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

test('바깥에서 연 폴더는 쓰던 창의 새 탭으로, Win+E는 새 창으로 열린다', async ({ app }) => {
  app.files({ 'A/가.txt': '', 'B/나.txt': '' });
  await app.start();
  const { page } = app;
  const tabs = page.locator('.tab');
  await app.go(app.path('A'));
  await app.runAgain(app.path('B'));
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(app.row('나.txt')).toBeVisible();
  // 이미 열어 둔 폴더면 그 탭으로 감
  await app.runAgain(app.path('A'));
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs).toHaveCount(2);

  await app.runAgain();
  const second = await app.open(2);
  await expect(second.locator('.tab')).toHaveCount(1);
  await expect(second.locator('.tab')).toContainText('홈');

  // 지난번 창을 되살리며 켤 때도 맨 앞에 오는 창의 새 탭으로 열림
  app.files({ 'C/다.txt': '' });
  await app.restart({ EXPLORER_FOLDER: app.path('C') });
  const front = await app.open(2);
  await expect(front.locator('.tab')).toHaveCount(2);
  await expect(front.locator('.tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(app.row('다.txt', front)).toBeVisible();
  await expect(app.page.locator('.tab')).toHaveCount(2);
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
  // 마지막에 쓰던 창을 나중에 열어 맨 앞에 둠
  await expect(here(await app.open(2))).toHaveText('속');
});
