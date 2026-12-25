import { mkdirSync, renameSync, utimesSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, showAs, test, type App } from './app';
import { pdf, png, scenery } from './made';

/** 트리로 볼 때의 화살표 */
const twist = (app: App, name: string) => app.row(name).locator('[data-twist]');
const focus = (page: Page) => page.locator('.row[data-cursor] [data-tip]').first();
const WORK = {
  'Work/가/속/깊은.txt': '깊은', 'Work/가/일.txt': '일', 'Work/가/이.txt': '이',
  'Work/나/삼.txt': '삼', 'Work/다/': '', 'Work/끝.txt': '끝',
};

async function openTree(app: App, path = 'Work') {
  app.files(WORK);
  await app.start();
  await app.go(app.path(path));
  await app.page.keyboard.press('Control+Shift+9');
  await expect(app.page.locator('.pane').getByRole('tree')).toBeVisible();
}

test('트리로 보면 폴더를 그 자리에서 펼치고 접는다', async ({ app }) => {
  await openTree(app);
  const { page } = app;
  await expect.poll(() => app.names()).toEqual(['가', '나', '다', '끝.txt']);

  // 화살표는 펼치기만 한다. 골라 둔 것은 그대로다.
  await app.row('끝.txt').click();
  await twist(app, '가').click();
  await expect.poll(() => app.names()).toEqual(['가', '속', '이.txt', '일.txt', '나', '다', '끝.txt']);
  expect(await app.selected()).toEqual(['끝.txt']);
  await expect(app.row('가')).toHaveAttribute('aria-expanded', 'true');
  await expect(app.row('일.txt')).toHaveAttribute('aria-level', '2');
  await expect(page.locator('.status')).toContainText('항목 7개');

  await twist(app, '속').click();
  await twist(app, '다').click();
  await expect(app.row('다')).toContainText('비어 있음');
  await expect.poll(() => app.names()).toEqual(['가', '속', '깊은.txt', '이.txt', '일.txt', '나', '다', '끝.txt']);

  // 위 폴더를 접었다 펼치면 안쪽까지 그대로다. 접힌 곳에 있던 것을 골라 두었으면 접은 폴더를 고른다.
  await app.row('깊은.txt').click();
  await twist(app, '가').click();
  await expect.poll(() => app.names()).toEqual(['가', '나', '다', '끝.txt']);
  expect(await app.selected()).toEqual(['가']);
  await twist(app, '가').click();
  await expect(app.row('깊은.txt')).toBeVisible();

  // 두 번 누르면 원래대로 그 폴더로 들어가고, 돌아오면 펼친 것이 그대로다.
  await app.row('나').dblclick();
  await expect.poll(() => app.names()).toEqual(['삼.txt']);
  await expect(page.locator('.pane').getByRole('tree')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(app.row('깊은.txt')).toBeVisible();

  // 앱을 껐다 켜도 그대로다.
  await app.restart();
  await expect.poll(() => app.names()).toEqual(['가', '속', '깊은.txt', '이.txt', '일.txt', '나', '다', '끝.txt']);
});

test('트리에서 화살표 키로 펼치고, 들어가고, 접는다', async ({ app }) => {
  await openTree(app);
  const { page } = app;
  await app.row('가').click();
  await page.keyboard.press('ArrowRight');
  await expect(app.row('일.txt')).toBeVisible();
  await expect(focus(page)).toHaveAttribute('data-tip', '가');
  await page.keyboard.press('ArrowRight');
  await expect(focus(page)).toHaveAttribute('data-tip', '속');
  await page.keyboard.press('ArrowDown');
  await expect(focus(page)).toHaveAttribute('data-tip', '이.txt');
  // 안에서 ←를 누르면 들어 있는 폴더로 나오고, 한 번 더 누르면 접힌다.
  await page.keyboard.press('ArrowLeft');
  await expect(focus(page)).toHaveAttribute('data-tip', '가');
  await page.keyboard.press('ArrowLeft');
  await expect(app.row('일.txt')).toHaveCount(0);

  // Ctrl과 함께 누르면 안쪽까지 모두
  await page.keyboard.press('Control+ArrowRight');
  await expect(app.row('깊은.txt')).toBeVisible();
  await page.keyboard.press('Control+ArrowLeft');
  await expect.poll(() => app.names()).toEqual(['가', '나', '다', '끝.txt']);
  await page.keyboard.press('ArrowRight');
  await expect(app.row('속')).toBeVisible();
  await expect(app.row('깊은.txt')).toHaveCount(0);

  // 글자로 찾아가기는 펼친 안쪽까지 간다.
  await page.keyboard.type('일');
  await expect(focus(page)).toHaveAttribute('data-tip', '일.txt');

  // 여러 폴더를 함께 골라 한꺼번에
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await expect(app.row('속')).toHaveCount(0);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => app.names()).toEqual(['가', '속', '이.txt', '일.txt', '나', '삼.txt', '다', '끝.txt']);
});

test('모두 펼치고 모두 접는다', async ({ app }) => {
  await openTree(app);
  const { page } = app;
  await page.getByRole('button', { name: '모두 펼치기' }).click();
  await expect.poll(() => app.names()).toEqual(['가', '속', '깊은.txt', '이.txt', '일.txt', '나', '삼.txt', '다', '끝.txt']);
  await page.getByRole('button', { name: '모두 접기' }).click();
  await expect.poll(() => app.names()).toEqual(['가', '나', '다', '끝.txt']);
  // Alt를 누른 채 화살표를 누르면 그 폴더만 안쪽까지
  await twist(app, '가').click({ modifiers: ['Alt'] });
  await expect.poll(() => app.names()).toEqual(['가', '속', '깊은.txt', '이.txt', '일.txt', '나', '다', '끝.txt']);
});

test('펼친 폴더 안에서도 만들고, 바꾸고, 붙여넣고, 지운다', async ({ app }) => {
  await openTree(app);
  const { page } = app;
  await twist(app, '가').click();
  await expect(app.row('일.txt')).toBeVisible();

  // 안에 있는 파일을 골라 두었으면 새 폴더도 그 안에 생긴다.
  await app.row('일.txt').click();
  await page.keyboard.press('Control+Shift+n');
  await page.getByLabel('새 이름').fill('새것');
  await page.keyboard.press('Enter');
  await expect(app.row('새것')).toBeVisible();
  expect(app.has('Work/가/새것')).toBe(true);

  // 접혀 있는 폴더의 메뉴에서 만들면 펼쳐서 보여 준다.
  await app.row('나').click({ button: 'right' });
  await app.menu('새로 만들기').hover();
  await app.menu('Ctrl+Shift+N').click();
  await page.getByLabel('새 이름').fill('안쪽');
  await page.keyboard.press('Enter');
  await expect(app.row('안쪽')).toHaveAttribute('aria-level', '2');
  expect(app.has('Work/나/안쪽')).toBe(true);

  // 이름을 바꿔도 펼친 것이 그대로다.
  await app.row('가').click();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('갸');
  await page.keyboard.press('Enter');
  await expect(app.row('갸')).toHaveAttribute('aria-expanded', 'true');
  await expect(app.row('일.txt')).toBeVisible();
  expect(app.has('Work/갸/일.txt')).toBe(true);

  // 펼친 폴더를 골라 붙여넣으면 그 안에, 아무것도 고르지 않으면 보고 있는 폴더에 들어간다.
  await app.row('끝.txt').click();
  await page.keyboard.press('Control+c');
  await app.row('갸').click();
  await page.keyboard.press('Control+v');
  await expect.poll(() => app.read('Work/갸/끝.txt')).toBe('끝');
  await expect.poll(() => app.selected()).toEqual(['끝.txt']);
  await expect(app.row('끝.txt')).toHaveCount(2);

  // 폴더와 그 안의 것을 함께 골라 지우면 폴더째 한 번만 지운다.
  await app.row('갸').click();
  await app.row('일.txt').click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect(app.toast()).toHaveText(/^‘갸’ 항목을 휴지통으로 옮겼습니다/);
  await expect(app.row('갸')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(app.row('갸')).toBeVisible();
  expect(app.read('Work/갸/일.txt')).toBe('일');
});

test('펼친 폴더 안이 밖에서 바뀌면 저절로 바뀐다', async ({ app }) => {
  await openTree(app);
  await twist(app, '가').click();
  await twist(app, '속').click();
  await expect(app.row('깊은.txt')).toBeVisible();
  app.files({ 'Work/가/속/밖에서.txt': '' });
  await expect(app.row('밖에서.txt')).toBeVisible();
  // 펼쳐 둔 폴더도 다른 프로그램이 옮기고 이름을 바꿀 수 있다.
  renameSync(app.path('Work/가'), app.path('Work/거'));
  await expect(app.row('거')).toBeVisible();
  await expect(app.row('가')).toHaveCount(0);
  await expect(app.row('밖에서.txt')).toHaveCount(0);
  mkdirSync(app.path('Work/거/또'));
  await twist(app, '거').click();
  await expect(app.row('또')).toBeVisible();
});

test('트리에서 끌어서 펼친 폴더에 넣는다', async ({ app }) => {
  await openTree(app);
  await twist(app, '나').click();
  await expect(app.row('삼.txt')).toBeVisible();

  // 안에 있는 파일 위에 놓아도 그 폴더에 들어간다. 폴더와 그 안의 것이 함께 짙어진다.
  await app.drag(app.row('끝.txt'), app.row('삼.txt'), {
    before: async () => {
      await expect(app.row('나')).toHaveAttribute('data-over', '');
      await expect(app.row('삼.txt')).toHaveAttribute('data-over', '');
      await expect(app.row('다')).not.toHaveAttribute('data-over', '');
      await expect(app.page.locator('.drag-label')).toContainText('나');
    },
  });
  await expect.poll(() => app.has('Work/나/끝.txt')).toBe(true);
  expect(app.has('Work/끝.txt')).toBe(false);
  await expect(app.row('끝.txt')).toHaveAttribute('aria-level', '2');

  // 접힌 폴더 위에 머물면 그 자리에서 펼쳐지고, 넣지 않고 지나갔으면 다시 접힌다.
  await app.drag(app.row('끝.txt').locator('[data-grip]'), app.row('가'), {
    hold: 900,
    before: async () => {
      await expect(app.row('속')).toBeVisible();
      await app.page.keyboard.press('Escape');
    },
  });
  await expect(app.row('속')).toHaveCount(0);
  expect(app.has('Work/나/끝.txt')).toBe(true);

  // 펼쳐진 다음 그 안의 폴더에 놓으면 넣은 곳은 펼쳐진 채로 있다.
  await app.drag(app.row('끝.txt').locator('[data-grip]'), app.row('가'), {
    hold: 900,
    before: async () => {
      const box = (await app.row('속').boundingBox())!;
      await app.page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 4 });
    },
  });
  await expect.poll(() => app.has('Work/가/속/끝.txt')).toBe(true);
  await expect(app.row('속')).toBeVisible();

  // 빈 곳에 놓으면 보고 있는 폴더로 나온다.
  await app.drag(app.row('삼.txt').locator('[data-grip]'), { x: 700, y: 640 });
  await expect.poll(() => app.has('Work/삼.txt')).toBe(true);
});

test('트리에서 찾으면 펼친 안쪽까지 거르고, 정렬은 폴더마다 안에서 한다', async ({ app }) => {
  await openTree(app);
  const { page } = app;
  await twist(app, '가').click();
  await twist(app, '속').click();
  await expect(app.row('깊은.txt')).toBeVisible();
  await page.locator('.columns').getByRole('button', { name: '이름' }).click();
  await expect.poll(() => app.names()).toEqual(['다', '나', '가', '속', '깊은.txt', '일.txt', '이.txt', '끝.txt']);

  await page.keyboard.press('Control+f');
  await page.locator('.search input').fill('깊은');
  await expect.poll(() => app.names()).toEqual(['가', '속', '깊은.txt']);
  await expect(app.row('속')).toHaveAttribute('data-through');
  await expect(app.row('깊은.txt')).not.toHaveAttribute('data-through');
  // 하위 폴더까지 찾은 결과는 위치와 함께 나온다.
  await page.keyboard.press('Enter');
  await expect(page.locator('.columns')).toContainText('위치');
  await expect(page.locator('.pane').getByRole('listbox')).toBeVisible();
});

test('보기는 하위 폴더로 이어지고, 따로 바꾼 폴더는 그대로다', async ({ app }) => {
  await openTree(app);
  const { page } = app;
  await app.row('가').dblclick();
  await expect(app.row('일.txt')).toBeVisible();
  await expect(page.locator('.pane').getByRole('tree')).toBeVisible();
  await page.keyboard.press('Control+Shift+6');
  await expect(page.locator('.pane').getByRole('listbox')).toBeVisible();
  await app.row('속').dblclick();
  await expect(app.row('깊은.txt')).toBeVisible();
  await expect(page.locator('.pane').getByRole('listbox')).toBeVisible();
  await app.go(app.path('Work/나'));
  await expect(app.row('삼.txt')).toBeVisible();
  await expect(page.locator('.pane').getByRole('tree')).toBeVisible();
  // 옆에 있는 다른 폴더에는 이어지지 않는다.
  await app.go(app.path('Documents'));
  await expect(page.locator('.pane').getByRole('tree')).toHaveCount(0);
});

// ── 단 ────────────────────────────────────────────────────────

/** 왼쪽 단부터, 단마다 나온 이름. 맨 왼쪽의 집 폴더는 뺀다. */
const steps = (page: Page) => page.locator('.step').evaluateAll((all) =>
  all.map((step) => [...step.querySelectorAll('.row')].map((row) => row.querySelector('[data-tip]')?.getAttribute('data-tip') ?? '이름 적는 중')).slice(1));
const here = (page: Page) => page.locator('.crumbs button[aria-current]');
const [TOP, GA, SOK, NA] = [['가', '나', '다', '끝.txt'], ['속', '이.txt', '일.txt'], ['깊은.txt'], ['삼.txt']];

async function openSteps(app: App) {
  app.files(WORK);
  await app.start();
  await app.go(app.path('Work'));
  await app.page.keyboard.press('Control+Shift+0');
  await expect.poll(() => steps(app.page)).toEqual([TOP]);
}

test('단으로 보면 고른 폴더의 안이 옆에 이어서 나온다', async ({ app }) => {
  await openSteps(app);
  const { page } = app;
  await app.row('가').click();
  await expect.poll(() => steps(page)).toEqual([TOP, GA]);
  // 아직 들어간 것은 아니다. 다른 폴더를 고르면 그 단만 바뀌고, 파일을 고르면 없어진다.
  await expect(here(page)).toHaveText('Work');
  await app.row('나').click();
  await expect.poll(() => steps(page)).toEqual([TOP, NA]);
  await app.row('다').click();
  await expect(page.locator('.step').last()).toContainText('비어 있는 폴더입니다');
  await app.row('끝.txt').click();
  await expect.poll(() => steps(page)).toEqual([TOP]);

  // 옆 단에 있는 것을 고르면 그 폴더로 옮겨 간다. 지나온 폴더는 따로 표시한다.
  await app.row('가').click();
  await app.row('속').click();
  await expect(here(page)).toHaveText('가');
  await expect.poll(() => steps(page)).toEqual([TOP, GA, SOK]);
  expect(await app.selected()).toEqual(['속']);
  await expect(app.row('가')).toHaveAttribute('data-passed');
  await expect(page.locator('.status')).toContainText('항목 3개');

  // 왼쪽 단에서 다른 것을 고르면 오른쪽 단은 그것의 안으로 바뀐다.
  await app.row('나').click();
  await expect(here(page)).toHaveText('Work');
  await expect.poll(() => steps(page)).toEqual([TOP, NA]);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => steps(page)).toEqual([TOP, GA, SOK]);
  expect(await app.selected()).toEqual(['속']);

  // 왼쪽 단에서 Ctrl과 함께 누르면 이어진 폴더와 함께 고른다.
  await app.row('끝.txt').click({ modifiers: ['Control'] });
  await expect.poll(() => app.selected()).toEqual(['가', '끝.txt']);
  await expect.poll(() => steps(page)).toEqual([TOP]);

  // 앱을 껐다 켜도 그대로다.
  await app.row('가').click();
  await app.row('속').click();
  await expect.poll(() => steps(page)).toEqual([TOP, GA, SOK]);
  await app.restart();
  await expect.poll(() => steps(app.page)).toEqual([TOP, GA, SOK]);
  await expect(here(app.page)).toHaveText('가');
});

test('단 사이를 화살표 키로 다닌다', async ({ app }) => {
  await openSteps(app);
  const { page } = app;
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app.selected()).toEqual(['가']);
  await expect.poll(() => steps(page)).toEqual([TOP, GA]);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => app.selected()).toEqual(['속']);
  await expect.poll(() => steps(page)).toEqual([TOP, GA, SOK]);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => app.selected()).toEqual(['깊은.txt']);
  // 파일에서는 더 들어갈 곳이 없다.
  await page.keyboard.press('ArrowRight');
  await expect(here(page)).toHaveText('속');

  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => app.selected()).toEqual(['속']);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app.selected()).toEqual(['이.txt']);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => app.selected()).toEqual(['가']);
  // 방금 나온 단으로 다시 들어가면 그때 고른 것이 그대로다.
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => app.selected()).toEqual(['이.txt']);

  // 글자로 찾아가기는 지금 단에서 한다.
  await page.keyboard.type('일');
  await expect.poll(() => app.selected()).toEqual(['일.txt']);

  // 맨 왼쪽에서 더 나가면 그 위의 폴더가 왼쪽에 나온다.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.step .row[aria-selected="true"]')).toHaveCount(1);
  await expect(here(page)).not.toHaveText('가');

  // 빠르게 이어 눌러도 다 읽을 때까지 기다리지 않는다.
  await app.go(app.path('Work'));
  await expect.poll(() => steps(page).then((all) => all[0])).toEqual(TOP);
  for (const key of ['ArrowDown', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
  await expect(here(page)).toHaveText('속');
  await expect.poll(() => app.selected()).toEqual(['깊은.txt']);
});

test('단에서 만들고, 붙여넣고, 끌어 옮긴다', async ({ app }) => {
  await openSteps(app);
  const { page } = app;
  // 고른 폴더의 안이 옆에 나와 있으면 새 폴더도 그 안에 생기고, 그 단으로 옮겨 가 이름을 적는다.
  await app.row('나').click();
  await expect.poll(() => steps(page)).toEqual([TOP, NA]);
  await page.keyboard.press('Control+Shift+n');
  await page.getByLabel('새 이름').fill('새것');
  await page.keyboard.press('Enter');
  await expect.poll(() => steps(page)).toEqual([TOP, ['새것', '삼.txt'], []]);
  expect(app.has('Work/나/새것')).toBe(true);
  await expect(here(page)).toHaveText('나');

  // 파일을 복사해 옆 폴더를 고르고 붙여넣기
  await app.row('끝.txt').click();
  await page.keyboard.press('Control+c');
  await app.row('다').click();
  await page.keyboard.press('Control+v');
  await expect.poll(() => steps(page)).toEqual([TOP, ['끝.txt']]);
  expect(app.has('Work/다/끝.txt')).toBe(true);
  await expect(here(page)).toHaveText('다');

  // 폴더를 복사해 그대로 붙여넣으면 자기 안이 아니라 옆에 생긴다.
  await app.row('나').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(() => app.has('Work/나 - 복사본') || app.has('Work/나 (2)')).toBe(true);

  // 오른쪽 단의 파일을 왼쪽 단으로
  await app.row('가').click();
  await expect(app.row('일.txt')).toBeVisible();
  const left = (await page.locator('.step').nth(1).boundingBox())!;
  await app.drag(app.row('일.txt'), { x: left.x + 40, y: left.y + left.height - 80 });
  await expect.poll(() => app.has('Work/일.txt')).toBe(true);
  expect(app.has('Work/가/일.txt')).toBe(false);
  // 폴더 위에 놓기
  await app.drag(app.row('일.txt'), app.row('다'));
  await expect.poll(() => app.has('Work/다/일.txt')).toBe(true);
});

test('단이 옆으로 움직이는 사이에 두 번 눌러도 처음 누른 폴더가 열린다', async ({ app }) => {
  await openSteps(app);
  const { page } = app;
  await page.setViewportSize({ width: 760, height: 700 });
  await app.row('가').click();
  await app.row('속').click();
  await expect.poll(() => steps(page)).toEqual([TOP, GA, SOK]);
  await app.row('나').click();
  await expect.poll(() => steps(page)).toEqual([TOP, NA]);
  const box = (await app.row('가').boundingBox())!;
  const [x, y] = [box.x + box.width - 30, box.y + 10];
  await page.mouse.click(x, y);
  await page.waitForTimeout(170);
  await page.mouse.click(x, y, { clickCount: 2 });
  await expect(here(page)).toHaveText('가');
  expect(await app.selected()).toEqual([]);
  await expect.poll(() => steps(page)).toEqual([TOP, GA]);
});

test('단에 나와 있는 폴더도 다른 프로그램이 바꾸면 바로 고친다', async ({ app }) => {
  await openSteps(app);
  const { page } = app;
  await app.row('가').click();
  await app.row('속').click();
  await expect.poll(() => steps(page)).toEqual([TOP, GA, SOK]);
  mkdirSync(app.path('Work/라'));
  renameSync(app.path('Work/가/속/깊은.txt'), app.path('Work/가/속/바뀐.txt'));
  await expect.poll(() => steps(page)).toEqual([['가', '나', '다', '라', '끝.txt'], GA, ['바뀐.txt']]);
  // 보고 있는 폴더의 이름을 바꾸면 따라간다.
  await app.row('가').click();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('갸');
  await page.keyboard.press('Enter');
  await expect.poll(() => steps(page)).toEqual([['갸', '나', '다', '라', '끝.txt'], GA]);
});

test('단의 너비를 끌어서 바꾸고, 두 번 눌러 이름에 맞춘다', async ({ app }) => {
  const long = '아주 긴 이름을 가진 고객 만족도 조사 결과 정리.txt';
  app.files({ ...WORK, [`Work/가/${long}`]: '' });
  await app.start();
  await app.go(app.path('Work'));
  const { page } = app;
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.keyboard.press('Control+Shift+0');
  await app.row('가').click();
  const [middle, last] = [page.locator('.step').nth(1), page.locator('.step').nth(2)];
  await expect(last).toContainText('일.txt');
  await app.settled();
  const width = async (step = middle) => (await step.boundingBox())!.width;
  expect(await width()).toBe(240);
  const grip = async (step = middle) => {
    const box = (await step.locator('.step-grip').boundingBox())!;
    return [box.x + box.width / 2, box.y + 200] as const;
  };
  const [x, y] = await grip();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => width()).toBe(300);
  // 옆에 나와 있던 단은 그대로고, 앞으로 여는 단은 이 너비로 나온다.
  expect(await width(last)).toBe(240);
  await page.mouse.dblclick(...(await grip(last)));
  await expect.poll(() => width(last)).toBeGreaterThan(300);
  const cut = await last.locator(`[data-tip="${long}"] .name-head`).evaluate((head) => head.scrollWidth - head.clientWidth);
  expect(cut).toBeLessThanOrEqual(0);
});

// ── 보기 바꾸기 ───────────────────────────────────────────────

const mode = (page: Page) => expect(page.locator('.list').last());

test('버튼 하나로 네 가지 보기를 오가고, 갈래마다 고른 모양을 기억한다', async ({ app }) => {
  app.files({ ...WORK, 'Other/가.txt': '' });
  await app.start();
  await app.go(app.path('Work'));
  let { page } = app;
  await mode(page).toHaveAttribute('data-mode', 'details');
  await showAs(page, '트리');
  await mode(page).toHaveAttribute('data-mode', 'tree');
  await showAs(page, '단');
  await mode(page).toHaveAttribute('data-mode', 'columns');
  await showAs(page, '아이콘');
  await mode(page).toHaveAttribute('data-mode', 'large');

  // 설정은 여러 가지를 바꾸는 동안 닫히지 않는다.
  await page.keyboard.press('Alt+v');
  const sheet = page.getByRole('dialog', { name: '보기 설정' });
  await sheet.getByRole('button', { name: '보통' }).click();
  await mode(page).toHaveAttribute('data-mode', 'medium');
  await sheet.getByRole('button', { name: '목록' }).click();
  await sheet.getByRole('button', { name: '내용' }).click();
  await mode(page).toHaveAttribute('data-mode', 'content');
  await sheet.getByRole('button', { name: '트리' }).click();
  await sheet.getByRole('button', { name: '모두 펼치기' }).click();
  await expect(app.row('깊은.txt')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  // 다른 갈래에 다녀오거나 앱을 껐다 켜도 마지막에 고른 모양으로 돌아온다.
  await app.restart();
  ({ page } = app);
  await showAs(page, '아이콘');
  await mode(page).toHaveAttribute('data-mode', 'medium');
  await showAs(page, '목록');
  await mode(page).toHaveAttribute('data-mode', 'content');
  await app.go(app.path('Other'));
  await mode(page).toHaveAttribute('data-mode', 'details');
  await showAs(page, '아이콘');
  await mode(page).toHaveAttribute('data-mode', 'medium');
});

test('보기 설정에서 정렬하고 묶고, 무엇을 따르는지 보고 되돌린다', async ({ app }) => {
  app.files({ 'Work/작은.txt': 1, 'Work/중간.txt': 200, 'Work/큰.png': 5000, 'Work/안/나.txt': 7, 'Work/안/가.txt': 3 });
  await app.start();
  await app.go(app.path('Work'));
  const { page } = app;
  await page.getByRole('button', { name: '보기 설정' }).click();
  const sheet = page.getByRole('dialog', { name: '보기 설정' });
  await expect(sheet).toContainText('기본 보기입니다');
  const sort = sheet.getByRole('radiogroup', { name: '정렬' });
  await sort.getByRole('radio', { name: '크기' }).click();
  await expect.poll(() => app.names()).toEqual(['안', '큰.png', '중간.txt', '작은.txt']);
  await sheet.getByRole('button', { name: '큰 것부터' }).click();
  await expect.poll(() => app.names()).toEqual(['안', '작은.txt', '중간.txt', '큰.png']);
  await sheet.getByRole('radiogroup', { name: '묶기' }).getByRole('radio', { name: '종류' }).click();
  await expect(page.locator('.group').first()).toBeVisible();
  await expect(sheet).toContainText('이 폴더에서 정한 보기입니다');

  // 하위 폴더에서는 위에서 정한 것을 따른다고 알려 준다.
  await app.go(app.path('Work/안'));
  await page.keyboard.press('Alt+v');
  await expect(sheet).toContainText('‘Work’에서 정한 보기를 따릅니다');
  await expect(sort.getByRole('radio', { name: '크기' })).toHaveAttribute('aria-checked', 'true');
  await sort.getByRole('radio', { name: '이름' }).click();
  await expect(sheet).toContainText('이 폴더에서 정한 보기입니다');
  await sheet.getByRole('button', { name: '되돌리기' }).click();
  await expect(sheet).toContainText('‘Work’에서 정한 보기를 따릅니다');
  await expect(sort.getByRole('radio', { name: '크기' })).toHaveAttribute('aria-checked', 'true');

  // 열어 둔 채로 목록을 눌러도 바로 골라진다.
  await app.row('가.txt').click();
  await expect(sheet).toHaveCount(0);
  expect(await app.selected()).toEqual(['가.txt']);
});

test('다운로드 폴더는 최근에 받은 것이 맨 위에 나온다', async ({ app }) => {
  app.files({ 'Downloads/가 옛것.txt': '', 'Downloads/나 새것.txt': '', 'Downloads/안/가.txt': '', 'Downloads/안/나.txt': '' });
  utimesSync(app.path('Downloads/가 옛것.txt'), 1_700_000_000, 1_700_000_000);
  utimesSync(app.path('Downloads/안/가.txt'), 1_700_000_000, 1_700_000_000);
  await app.start();
  const { page } = app;
  await app.go(app.path('Downloads'));
  await expect.poll(() => app.names()).toEqual(['안', '나 새것.txt', '가 옛것.txt']);
  // 그 안의 폴더는 이름대로
  await app.go(app.path('Downloads/안'));
  await expect.poll(() => app.names()).toEqual(['가.txt', '나.txt']);
  // 바꾸면 바꾼 대로 기억한다.
  await app.go(app.path('Downloads'));
  await page.locator('.columns').getByRole('button', { name: '이름' }).click();
  await expect.poll(() => app.names()).toEqual(['안', '가 옛것.txt', '나 새것.txt']);
  await app.restart();
  await expect.poll(() => app.names()).toEqual(['안', '가 옛것.txt', '나 새것.txt']);
});

test('묶음을 접고 펼치고, 한 묶음을 통째로 고른다', async ({ app }) => {
  app.files({ 'Work/글 1.txt': '', 'Work/글 2.txt': '', 'Work/그림 1.png': '', 'Work/그림 2.png': '', 'Work/폴더/안.txt': '' });
  await app.start();
  await app.go(app.path('Work'));
  let { page } = app;
  await page.keyboard.press('Alt+v');
  await page.getByRole('radiogroup', { name: '묶기' }).getByRole('radio', { name: '종류' }).click();
  await page.keyboard.press('Escape');
  const title = (name: string) => page.locator('.group', { hasText: name });
  await expect(title('이미지')).toContainText('2');
  const all = ['폴더', '그림 1.png', '그림 2.png', '글 1.txt', '글 2.txt'];
  await expect.poll(async () => (await app.names()).sort()).toEqual([...all].sort());

  // 접은 묶음에서 골라 둔 것은 풀린다. 보이지 않는 것이 함께 지워지면 안 된다.
  await app.all();
  await title('이미지').click();
  await expect(title('이미지')).toHaveAttribute('aria-expanded', 'false');
  await expect(app.row('그림 1.png')).toHaveCount(0);
  await expect.poll(async () => (await app.selected()).sort()).toEqual(['글 1.txt', '글 2.txt', '폴더'].sort());

  await title('텍스트').hover();
  await title('텍스트').getByRole('button', { name: '모두 선택' }).click();
  await expect.poll(async () => (await app.selected()).sort()).toEqual(['글 1.txt', '글 2.txt']);

  // 거르는 동안에는 접어 둔 것도 나온다.
  await page.keyboard.press('Control+f');
  await page.keyboard.type('그림');
  await expect.poll(async () => (await app.names()).sort()).toEqual(['그림 1.png', '그림 2.png']);
  await page.keyboard.press('Escape');
  await expect(title('이미지')).toHaveAttribute('aria-expanded', 'false');

  // 앱을 껐다 켜도 접은 대로다.
  await app.restart();
  ({ page } = app);
  await expect(title('이미지')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(async () => (await app.names()).sort()).toEqual(['글 1.txt', '글 2.txt', '폴더'].sort());
  // Alt와 함께 누르면 모든 묶음이 함께 움직인다.
  await title('이미지').click({ modifiers: ['Alt'] });
  await expect.poll(async () => (await app.names()).length).toBe(5);
  await title('텍스트').click({ button: 'right' });
  await app.menu('묶음 모두 접기').click();
  await expect.poll(async () => (await app.names()).length).toBe(0);
  await expect(page.locator('.empty')).toHaveCount(0);
});

test('아이콘으로 보면 사진과 PDF의 축소판이 나온다', async ({ app }) => {
  const sky = scenery(0.2);
  app.files({
    '앨범/가로.png': png(400, 200, sky), '앨범/세로.png': png(100, 400, sky), '앨범/작은 것.png': png(24, 16),
    '앨범/비치는 것.png': png(200, 200, (x) => [200, 60, 60, x < 0.5 ? 0 : 255]), '앨범/계획.pdf': pdf(['제주 여행']),
    '앨범/선.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 2 1"><path d="M0 0h2v1z" fill="green"/></svg>',
    '앨범/깨진 것.png': 'not a picture', '앨범/메모.txt': '사진 설명', '앨범/폴더/': '',
  });
  await app.start();
  await app.go(app.path('앨범'));
  const { page } = app;
  await page.keyboard.press('Control+Shift+2');
  await mode(page).toHaveAttribute('data-mode', 'large');
  const thumb = (name: string) => app.row(name).locator('.miniature');
  const size = async (name: string) => {
    const box = (await thumb(name).boundingBox())!;
    return [Math.round(box.width), Math.round(box.height)];
  };
  await expect(thumb('가로.png')).toBeVisible();
  await app.settled();
  expect(await size('가로.png')).toEqual([96, 48]);
  expect(await size('세로.png')).toEqual([24, 96]);
  expect(await size('작은 것.png')).toEqual([24, 16]);
  await expect(thumb('비치는 것.png')).toHaveAttribute('data-clear');
  await expect(thumb('가로.png')).not.toHaveAttribute('data-clear');
  // 화면이 직접 그리는 것. 선으로 된 그림은 자리에 꽉 차게 늘린다.
  await expect(thumb('선.svg')).toBeVisible();
  expect(await size('선.svg')).toEqual([96, 48]);
  await expect(thumb('계획.pdf')).toBeVisible();
  // 그림이 아닌 것에만 종류 아이콘이 붙는다.
  await expect(thumb('계획.pdf').locator('> svg')).toHaveCount(1);
  await expect(thumb('가로.png').locator('> svg')).toHaveCount(0);
  for (const name of ['깨진 것.png', '메모.txt', '폴더']) await expect(thumb(name)).toHaveCount(0);

  // 파일이 바뀌면 그림도 바뀐다.
  app.files({ '앨범/가로.png': png(200, 400, scenery(0.7)) });
  await expect.poll(() => size('가로.png')).toEqual([48, 96]);

  // Ctrl을 누르고 휠을 굴리면 한 단계씩 커지고 작아진다.
  await app.row('메모.txt').hover();
  const roll = async (delta: number) => {
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, delta);
    await page.keyboard.up('Control');
  };
  await roll(-100);
  await mode(page).toHaveAttribute('data-mode', 'extraLarge');
  await expect.poll(() => size('가로.png')).toEqual([96, 192]);
  await roll(-100);
  for (const next of ['large', 'medium', 'small', 'list', 'details']) {
    await roll(100);
    await mode(page).toHaveAttribute('data-mode', next);
  }
});

test('사진 폴더는 처음부터 축소판으로 보이고, 바꾸면 바꾼 대로 기억한다', async ({ app }) => {
  app.files({ 'Pictures/제주/바다.png': png(300, 200, scenery(0.4)), 'Pictures/산.png': png(300, 200, scenery(0.6)) });
  await app.start();
  const { page } = app;
  await app.go(app.path('Pictures'));
  await mode(page).toHaveAttribute('data-mode', 'large');
  await expect(app.row('산.png').locator('.miniature')).toBeVisible();
  await page.keyboard.press('Alt+v');
  await expect(page.locator('.view-sheet footer')).toContainText('그림이 보이게');
  await page.keyboard.press('Escape');
  await app.go(app.path('Pictures/제주'));
  await mode(page).toHaveAttribute('data-mode', 'large');

  await app.go(app.path('Pictures'));
  await page.keyboard.press('Control+Shift+6');
  await mode(page).toHaveAttribute('data-mode', 'details');
  await app.restart();
  await mode(app.page).toHaveAttribute('data-mode', 'details');
});

test('하위 폴더에 든 파일까지 한꺼번에 보고, 바뀌면 따라간다', async ({ app }) => {
  app.files({
    '일/개요.txt': 'a', '일/시안/첫째.png': png(20, 20), '일/시안/원본/둘째.png': png(20, 20), '일/회의/10월.txt': 'bb', '일/빈 곳/': '',
    '일/.숨김/몰래.txt': '', '밖/': '',
  });
  await app.start();
  const { page } = app;
  const status = page.locator('.status');
  const where = (name: string) => app.row(name).locator('.cell').first();
  await app.go(app.path('일'));
  await page.keyboard.press('Control+Shift+9');
  await expect(app.row('시안')).toBeVisible();
  await page.keyboard.press('Control+Shift+H');
  await expect.poll(() => app.names()).toEqual(['10월.txt', '개요.txt', '둘째.png', '첫째.png']);
  // 트리로 보던 폴더도 한 줄로 늘어놓는다.
  await mode(page).toHaveAttribute('data-mode', 'details');
  await expect(status).toContainText('하위 폴더까지 파일 4개');
  await expect(where('둘째.png')).toHaveText(/^시안.원본$/);
  await expect(where('개요.txt')).toHaveText('일');

  // 찾는 말은 모아 둔 것에서 거르고, 지우면 다시 모두 나온다.
  await page.keyboard.press('Control+f');
  await page.keyboard.type('째');
  await expect.poll(() => app.names()).toEqual(['둘째.png', '첫째.png']);
  await expect(status).toContainText('4개 중 2개');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await app.names()).length).toBe(4);

  // 다른 프로그램이 안쪽 깊은 곳을 바꾸어도 따라간다.
  app.files({ '일/회의/지난달/9월.txt': 'ccc' });
  await expect(app.row('9월.txt')).toBeVisible();
  await app.row('9월.txt').click();
  await page.keyboard.press('F2');
  await page.keyboard.type('팔월');
  await page.keyboard.press('Enter');
  await expect(app.row('팔월.txt')).toBeVisible();
  await expect(app.row('9월.txt')).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(app.row('팔월.txt')).toHaveCount(0);
  await expect(status).toContainText('파일 4개');

  // 다른 폴더로 가면 풀리고, 뒤로 돌아오면 그대로다. 다시 켜도 그대로다.
  await app.row('둘째.png').click({ button: 'right' });
  await app.menu('들어 있는 폴더 열기').click();
  await expect.poll(() => app.names()).toEqual(['둘째.png']);
  await expect(status).toContainText('항목 1개');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(async () => (await app.names()).length).toBe(4);
  await app.restart();
  await expect.poll(async () => (await app.names()).length).toBe(4);

  // 새 폴더를 만들면 그것이 보이는 목록으로 돌아간다.
  await app.page.keyboard.press('Control+Shift+N');
  await expect(app.page.locator('.rename input, input.rename').first()).toBeFocused();
  await app.page.keyboard.press('Enter');
  await expect(app.row('새 폴더')).toBeVisible();
  await expect(app.row('둘째.png')).toHaveCount(0);

  // 트리를 고르면 풀린다. 보기 설정에서도 켜고 끈다.
  await app.page.keyboard.press('Alt+v');
  const toggle = app.page.getByRole('checkbox', { name: '하위 폴더까지 한꺼번에 보기' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(app.row('둘째.png')).toBeVisible();
  await app.page.locator('.view-sheet .kinds').getByText('트리').click();
  await expect(toggle).not.toBeChecked();
  await expect(app.row('시안')).toBeVisible();
  await expect(app.row('둘째.png')).toHaveCount(0);
  await app.page.keyboard.press('Escape');

  await app.go(app.path('밖'));
  await app.page.keyboard.press('Control+Shift+H');
  await expect(app.page.locator('.empty')).toContainText('하위 폴더에도 파일이 없습니다');
  await app.page.locator('.empty').getByRole('button', { name: '이 폴더만 보기' }).click();
  await expect(app.page.locator('.empty')).toContainText('비어 있는 폴더입니다');
});

test('한꺼번에 모은 것이 많으면 나누어 받고, 다녀오면 다시 모으는 동안에도 바로 보인다', async ({ app }) => {
  const many = 6000;
  app.files(Object.fromEntries(Array.from({ length: many }, (_, i) => [`일/묶음 ${i % 60}/자료 ${String(i).padStart(4, '0')}.txt`, ''])));
  await app.start();
  const { page } = app;
  const status = page.locator('.status');
  await app.go(app.path('일'));
  await page.keyboard.press('Control+Shift+h');
  await expect(status).toContainText('하위 폴더까지 파일 6,000개');
  const calls = (cmd: string) => page.evaluate((cmd) => (window as unknown as { __calls: { cmd: string }[] }).__calls.filter((call) => call.cmd === cmd).length, cmd);
  expect(await calls('search_more')).toBeGreaterThan(0);

  // 다시 모으는 일이 끝나지 않게 붙들어 둔다.
  await page.evaluate(() => {
    const held = window as unknown as { __core: (cmd: string, args: unknown) => Promise<unknown>; __let: () => void };
    const core = held.__core;
    const answered = new Promise<void>((done) => (held.__let = done));
    held.__core = async (cmd, args) => {
      if (cmd === 'search_in') await answered;
      return core(cmd, args);
    };
  });
  const asked = await calls('search_in');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(app.row('일')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(app.row('자료 0000.txt')).toBeVisible();
  await expect.poll(() => calls('search_in')).toBe(asked + 1);
  await page.evaluate(() => (window as unknown as { __let: () => void }).__let());
  await expect(status).toContainText('하위 폴더까지 파일 6,000개');

  // 다녀온 사이에 안에서 바뀐 것이 있으면 앞서 모은 것은 버린다.
  await app.go(app.path('일/묶음 0'));
  await expect(app.row('자료 0000.txt')).toBeVisible();
  app.files({ '일/묶음 0/가 새것.txt': '' });
  await expect(app.row('가 새것.txt')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(status).toContainText('하위 폴더까지 파일 6,001개');
});

test('트리 안쪽으로 굴려 내려가도 펼친 폴더의 줄이 위에 붙어 있다', async ({ app }) => {
  const many = (dir: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${dir}/${String(i + 1).padStart(2, '0')}.txt`, '']));
  app.files({ ...many('일/가/나', 60), '일/가/마지막.txt': '', ...many('일', 40) });
  await app.start();
  const { page } = app;
  await app.go(app.path('일'));
  await page.keyboard.press('Control+Shift+9');
  for (const name of ['가', '나']) {
    await twist(app, name).click();
    await app.settled();
  }
  const scroll = (to: number) => page.locator('.pane .scroller').evaluate((element, to) => void (element.scrollTop = to), to);
  const scrolled = () => page.locator('.pane .scroller').evaluate((element) => Math.round(element.scrollTop));
  const top = async (name: string) => Math.round((await app.row(name).boundingBox())!.y);
  const line = Math.round(await page.locator('.columns').evaluate((element) => element.getBoundingClientRect().bottom));
  const { height } = (await app.row('가').boundingBox())!;
  expect(await top('가')).toBe(line);

  await scroll(900);
  await expect.poll(() => top('가')).toBe(line);
  await expect.poll(() => top('나')).toBe(line + height);
  // 안쪽 폴더가 끝나면 그 줄은 바깥 폴더의 줄 밑으로 들어가고, 바깥 폴더도 끝나면 위로 나간다.
  await scroll(60 * height + 10);
  await expect.poll(() => top('나')).toBe(line + height - 10);
  expect(await top('가')).toBe(line);
  await scroll(70 * height);
  await expect(app.row('가')).not.toBeInViewport();

  // 붙어 있는 줄을 누르면 그 폴더가 시작하는 곳으로 돌아간다. 누른 줄은 그 자리에 있다.
  await scroll(900);
  await expect.poll(() => top('나')).toBe(line + height);
  await app.row('나').click();
  await expect.poll(scrolled).toBe(0);
  expect(await top('나')).toBe(line + height);
  expect(await app.selected()).toEqual(['나']);

  // 가운데에서 접어도 접은 줄은 그 자리에 있고, 다음 것이 바로 아래로 온다.
  await scroll(900);
  await expect.poll(() => top('나')).toBe(line + height);
  await twist(app, '나').click();
  await app.settled();
  await expect(app.row('02.txt')).toHaveCount(1);
  expect(await top('나')).toBe(line + height);
  expect(await top('마지막.txt')).toBe(line + 2 * height);

  // 키보드로 올라갈 때는 붙어 있는 줄에 가리지 않는다.
  await twist(app, '나').click();
  await app.settled();
  await scroll(900);
  const under = app.page.locator('.pane .row').filter({ hasText: '40.txt' }).first();
  await under.click();
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowUp');
  expect(await app.selected()).toEqual(['15.txt']);
  await expect.poll(async () => (await page.locator('.pane .row[aria-selected="true"]').boundingBox())!.y).toBeGreaterThanOrEqual(line + 2 * height - 1);

  // ←로 폴더에 나오면 그 폴더가 시작하는 곳으로 돌아가고, 한 번 더 누르면 접힌다. 그동안 그 줄은 제자리에 있다.
  await page.keyboard.press('ArrowLeft');
  expect(await app.selected()).toEqual(['나']);
  await expect.poll(scrolled).toBe(0);
  expect(await top('나')).toBe(line + height);
  await scroll(900);
  await expect.poll(() => top('나')).toBe(line + height);
  await page.keyboard.press('ArrowLeft');
  await app.settled();
  expect(await top('나')).toBe(line + height);
  expect(await top('마지막.txt')).toBe(line + 2 * height);
});

test('붙어 있는 폴더를 접자마자, 아래에서 올라올 줄이 그려져 있다', async ({ app }) => {
  const many = (dir: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${dir}/${String(i + 1).padStart(2, '0')}.txt`, '']));
  app.files({ ...many('일/가', 80), ...many('일', 60), '일/나/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('일'));
  await showAs(page, '트리');
  await app.row('가').click();
  await page.keyboard.press('ArrowRight');
  await expect(app.row('나')).toHaveCount(0);
  await app.settled();
  await page.locator('.pane .scroller').evaluate((view) => view.scrollTo(0, 2000));
  await expect(app.row('60.txt')).toBeVisible();
  // 스크롤했다는 알림은 한 장면 뒤에 온다. 그때까지 비어 있으면, 접히는 동안 흰 바탕이 올라온다.
  const drawn = await page.evaluate(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true, cancelable: true }));
    for (let i = 0; i < 5; i++) await null;
    return [...document.querySelectorAll('.pane .row')].slice(0, 3).map((row) => row.querySelector('[data-tip]')!.getAttribute('data-tip'));
  });
  expect(drawn).toEqual(['가', '나', '01.txt']);
});

test('트리 안쪽을 보다가 모두 접으면 보던 폴더가 그 자리에 남는다', async ({ app }) => {
  const many = (dir: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${dir}/${dir} ${String(i + 1).padStart(2, '0')}.txt`, '']));
  app.files({ ...many('가', 30), ...many('나', 30), ...many('다', 30), ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`밖 ${i + 10}.txt`, ''])) });
  await app.start();
  const { page } = app;
  await app.go(app.home);
  await page.keyboard.press('Control+Shift+9');
  // 아래쪽부터 펼쳐야 다음 것이 화면 밖으로 밀려나지 않는다.
  for (const name of ['다', '나', '가']) {
    await twist(app, name).click();
    await app.settled();
  }
  const line = Math.round(await page.locator('.columns').evaluate((element) => element.getBoundingClientRect().bottom));
  const { height } = (await app.row('가').boundingBox())!;
  const top = async (name: string) => Math.round((await app.row(name).boundingBox())!.y);
  // ‘나’의 열 번째쯤을 보고 있다.
  await page.locator('.pane .scroller').evaluate((element, to) => void (element.scrollTop = to), 42 * height);
  await expect.poll(() => top('나')).toBe(line);
  await page.getByRole('button', { name: '모두 접기' }).click();
  await expect(app.row('나 10.txt')).toHaveCount(0);
  await expect.poll(() => top('나')).toBe(line);
  expect(await top('다')).toBe(line + height);
});

test('보기를 바꾸거나 파일이 늘어도 보던 것은 그 자리에 있다', async ({ app }) => {
  const name = (i: number) => `자료 ${String(i).padStart(3, '0')}.txt`;
  app.files(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`많음/${name(i)}`, ''])));
  await app.start();
  const { page } = app;
  await app.go(app.path('많음'));
  await page.keyboard.press('Control+Shift+6');
  const list = page.locator('.pane .scroller').last();
  const scroll = (to: number) => list.evaluate((element, to) => void (element.scrollTop = to), to);
  /** 화면에서 이 항목의 가운데가 있는 높이 */
  const middle = async (i: number) => {
    await app.settled();
    const box = await app.row(name(i)).boundingBox();
    return box ? Math.round(box.y + box.height / 2) : null;
  };
  // 목록이 다 들어온 다음에 누른다. 움직이는 동안에 누르면 시험 도구가 목록을 이리저리 옮기며 다시 눌러서, 처음 자리가 달라진다.
  await app.row(name(0)).waitFor();
  await app.settled();
  await scroll(4000);
  await app.row(name(130)).click();
  const at = (await middle(130))!;

  // 키보드로 바꾸면 고른 것이 그대로 있고, 되돌아오면 처음 그 자리다.
  for (const key of ['2', '7', '5', '1', '6']) {
    await page.keyboard.press(`Control+Shift+${key}`);
    expect(Math.abs((await middle(130))! - at)).toBeLessThan(180);
    await expect(app.row(name(130))).toBeInViewport({ ratio: 0.9 });
  }
  expect(await middle(130)).toBe(at);

  // 목록을 통째로 새로 그리는 단으로 갔다 와도 같다.
  for (const [family, kind] of [['단', 'columns'], ['아이콘', 'extraLarge'], ['단', 'columns'], ['목록', 'details']] as const) {
    await showAs(page, family);
    await mode(page).toHaveAttribute('data-mode', kind);
    await expect(app.row(name(130))).toBeInViewport({ ratio: 0.9 });
    expect(Math.abs((await middle(130))! - at)).toBeLessThan(180);
  }

  // 휠로 바꾸면 고른 것이 아니라 가리키던 것이 남는다.
  const box = (await app.row(name(135)).boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + box.height / 2);
  await page.keyboard.down('Control');
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -100);
    await expect(app.row(name(135))).toBeInViewport({ ratio: 0.9 });
  }
  await page.keyboard.up('Control');
  await page.keyboard.press('Control+Shift+6');

  // 보고 있는 자리보다 위에 파일이 생기거나 지워져도 보던 줄은 밀리지 않는다.
  await scroll(4000);
  const before = (await middle(130))!;
  app.files({ '많음/가.txt': '', '많음/나.txt': '', '많음/다.txt': '' });
  await expect(page.locator('.status')).toContainText('항목 303개');
  expect(await middle(130)).toBe(before);
  // 그러고 나서 바로 스크롤해도 가는 데의 줄이 보인다.
  await scroll(0);
  await expect(app.row('가.txt')).toBeInViewport();
  // 맨 위를 보고 있으면 새로 생긴 것이 나온다.
  app.files({ '많음/0.txt': '' });
  await expect(app.row('0.txt')).toBeInViewport();
});

test('거르고 나서 고른 것은 원래 있던 자리에 보인다', async ({ app }) => {
  const name = (i: number) => `자료 ${String(i).padStart(3, '0')}.txt`;
  app.files(Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`많음/${name(i)}`, ''])));
  await app.start();
  const { page } = app;
  await app.go(app.path('많음'));
  const list = page.locator('.pane .scroller');
  const scrolled = () => list.evaluate((element) => Math.round(element.scrollTop));
  await list.evaluate((element) => void (element.scrollTop = 3000));
  await expect.poll(scrolled).toBe(3000);

  // 거르면 처음부터 보이고, 아무것도 고르지 않고 지우면 보던 자리로 돌아간다.
  await page.keyboard.press('Control+f');
  await page.keyboard.type('1');
  await expect.poll(scrolled).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.status')).toContainText('항목 300개');
  await expect.poll(scrolled).toBe(3000);

  // 골라 두고 지우면 고른 것이 앞뒤의 파일과 함께 보인다. 한 번 더 누르면 풀린다.
  await page.keyboard.press('Control+f');
  await page.keyboard.type('250');
  await app.row(name(250)).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.status')).toContainText('항목 300개');
  expect(await app.selected()).toEqual([name(250)]);
  for (const i of [249, 250, 251]) await expect(app.row(name(i))).toBeInViewport();
  await page.keyboard.press('Escape');
  expect(await app.selected()).toEqual([]);
});
