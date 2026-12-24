import { mkdirSync, renameSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test, type App } from './app';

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
