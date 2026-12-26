import { readdirSync } from 'node:fs';
import { expect, test, type App } from './app';

const pill = (app: App, page = app.page) => page.getByRole('group', { name: '모아 둔 것' });
const count = (app: App, page = app.page) => pill(app, page).locator('.shelf-open > b');
/** 넣는 버튼을 접고 수만 보이는지 */
const small = (app: App) => expect(pill(app).locator('> .slip')).toHaveAttribute('data-shut');
/** 담았다는 표시가 붙은 줄의 이름 */
const marked = (app: App) => app.page.locator('.row:has(.shelved)').evaluateAll((rows) => rows.map((row) => row.querySelector('[data-tip]')!.getAttribute('data-tip')));
const inside = (app: App, name: string) => readdirSync(app.path(name)).sort();

test('여러 폴더에서 모아 두었다가 한 번에 복사하고, 옮기고, 한 번에 되돌린다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'B/다/속.txt': '속', 'B/라.txt': '라', 'C/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('가.txt').click();
  await expect(pill(app)).toHaveCount(0);
  await page.keyboard.press('Control+b');
  await expect(count(app)).toHaveText('1');
  await expect.poll(() => marked(app)).toEqual(['가.txt']);

  await app.go(app.path('B'));
  await app.row('다').click({ button: 'right' });
  await app.pick('다른 폴더로', '모아 두기');
  await expect(count(app)).toHaveText('2');
  // 담은 것을 다시 누르면 뺀다. 담은 폴더의 안에 있는 것은 따로 담지 않는다.
  await page.keyboard.press('Control+b');
  await expect(count(app)).toHaveText('1');
  await expect.poll(() => marked(app)).toEqual([]);
  await page.keyboard.press('Control+b');
  await expect(count(app)).toHaveText('2');
  await app.go(app.path('B/다'));
  await app.row('속.txt').click();
  await page.keyboard.press('Control+b');
  await expect(app.toast()).toContainText('모아 둔 폴더에 이미 들어 있습니다');
  await expect(count(app)).toHaveText('2');
  // 담기만 했으므로 파일은 제자리에 있다.
  expect([inside(app, 'A'), inside(app, 'B')]).toEqual([['가.txt', '나.txt'], ['다', '라.txt']]);

  await app.go(app.path('C'));
  await pill(app).getByRole('button', { name: '여기로 복사' }).click();
  await expect(pill(app)).toHaveCount(0);
  expect(inside(app, 'C')).toEqual(['가.txt', '다']);
  expect(app.read('C/다/속.txt')).toBe('속');
  expect(app.has('A/가.txt') && app.has('B/다/속.txt')).toBe(true);
  await expect.poll(() => app.selected()).toEqual(['다', '가.txt']);
  await page.keyboard.press('Control+z');
  await expect.poll(() => inside(app, 'C')).toEqual([]);

  // 여러 개를 고르면 아래의 버튼으로 담는다. 그동안 모아 둔 것은 수만 남는다.
  await app.go(app.path('A'));
  await app.all();
  await page.getByRole('toolbar', { name: '고른 항목' }).getByRole('button', { name: '모아 두기' }).click();
  await expect(count(app)).toHaveText('2');
  await small(app);
  await app.go(app.path('B'));
  await app.row('다').click();
  await page.keyboard.press('Control+b');
  await expect(count(app)).toHaveText('3');
  await app.go(app.path('C'));
  await pill(app).getByRole('button', { name: '여기로 옮기기' }).click();
  await expect(pill(app)).toHaveCount(0);
  expect([inside(app, 'A'), inside(app, 'B'), inside(app, 'C')]).toEqual([[], ['라.txt'], ['가.txt', '나.txt', '다']]);
  await page.keyboard.press('Control+z');
  await expect.poll(() => [inside(app, 'A'), inside(app, 'B'), inside(app, 'C')]).toEqual([['가.txt', '나.txt'], ['다', '라.txt'], []]);
});

test('모아 둔 것을 펼쳐 하나씩 빼거나 비우고, 이름이 바뀌거나 앱을 다시 켜도 남는다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'B/다.txt': '다', 'B/라.txt': '라' });
  await app.start();
  let { page } = app;
  for (const dir of ['A', 'B']) {
    await app.go(app.path(dir));
    await app.all();
    await page.keyboard.press('Control+b');
    await expect(count(app)).toHaveText(dir === 'A' ? '2' : '4');
  }
  await page.keyboard.press('Escape');
  const sheet = () => page.getByRole('dialog', { name: '모아 둔 것' });
  const lines = () => sheet().locator('li').evaluateAll((items) => items.map((item) => [item.querySelector('.name')!.textContent, item.querySelector('small')!.textContent]));
  await pill(app).getByRole('button', { name: '모아 둔 것' }).click();
  await expect.poll(lines).toEqual([['가.txt', 'A'], ['나.txt', 'A'], ['다.txt', 'B'], ['라.txt', 'B']]);
  await sheet().locator('li').nth(1).getByRole('button', { name: '빼기' }).click();
  await expect(count(app)).toHaveText('3');
  // 이름을 누르면 그 폴더에서 그 파일을 고른다.
  await sheet().getByText('가.txt').click();
  await expect(sheet()).toHaveCount(0);
  await expect.poll(() => app.selected()).toEqual(['가.txt']);

  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('새 이름.txt');
  await page.keyboard.press('Enter');
  await expect.poll(() => marked(app)).toEqual(['새 이름.txt']);
  await page.waitForTimeout(300);
  await app.restart();
  page = app.page;
  await expect(count(app)).toHaveText('3');
  await pill(app).getByRole('button', { name: '모아 둔 것' }).click();
  await expect.poll(lines).toEqual([['새 이름.txt', 'A'], ['다.txt', 'B'], ['라.txt', 'B']]);

  await sheet().getByRole('button', { name: '모두 비우기' }).click();
  await expect(pill(app)).toHaveCount(0);
  await expect(app.toast()).toContainText('모아 둔 것을 비웠습니다');
  await app.toast().getByRole('button', { name: '실행 취소' }).click();
  await expect(count(app)).toHaveText('3');
  expect([inside(app, 'A'), inside(app, 'B')]).toEqual([['나.txt', '새 이름.txt'], ['다.txt', '라.txt']]);

  // 지운 것은 목록에서도 빠진다.
  await app.go(app.path('B'));
  await app.row('다.txt').click();
  await page.keyboard.press('Delete');
  await expect(count(app)).toHaveText('2');
});

test('끄는 동안 나오는 자리에 놓으면 담기고, 모아 둔 것을 통째로 끌어 폴더에 놓는다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'B/폴더/': '', 'B/다.txt': '다' });
  await app.start();
  const { page } = app;
  const label = page.locator('.drag-label');
  const zone = page.locator('[data-drop-shelf]');
  await app.go(app.path('A'));
  await expect(zone).toHaveCount(0);
  const collect = async (name: string) => app.drag(app.row(name), { x: 400, y: 300 }, { before: async () => {
    await expect(zone).toBeVisible();
    await app.settled();
    const box = (await zone.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await expect(label).toHaveText('1개 모아 두기');
  } });
  await collect('가.txt');
  await expect(zone).toHaveCount(0);
  await expect(count(app)).toHaveText('1');
  await collect('나.txt');
  await expect(count(app)).toHaveText('2');
  expect(inside(app, 'A')).toEqual(['가.txt', '나.txt']);

  await app.go(app.path('B'));
  await app.drag(pill(app).getByRole('button', { name: '모아 둔 것' }), app.row('폴더'), { before: () => expect(label).toHaveText('2개 이동 · 폴더') });
  await expect.poll(() => inside(app, 'B/폴더')).toEqual(['가.txt', '나.txt']);
  await expect(pill(app)).toHaveCount(0);
  // 끌고 난 뒤에 펼쳐지지 않는다.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect.poll(() => inside(app, 'A')).toEqual(['가.txt', '나.txt']);
});

test('넣을 수 없는 곳에서는 수만 보이고, 같은 이름이라 건너뛴 것은 제자리에 있다', async ({ app }) => {
  app.files({ 'A/가.txt': '새것', 'A/나.txt': '나', 'B/가.txt': '원래' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.all();
  await page.keyboard.press('Control+b');
  await expect(count(app)).toHaveText('2');
  await page.keyboard.press('Escape');
  // 이미 들어 있는 폴더로는 옮길 수 없고 복사는 할 수 있다.
  await expect(pill(app).getByRole('button', { name: '여기로 옮기기' })).toBeDisabled();
  await expect(pill(app).getByRole('button', { name: '여기로 복사' })).toBeEnabled();

  await app.side('홈').click();
  await expect(page.getByRole('heading', { name: '최근 파일' })).toBeVisible();
  await expect(count(app)).toHaveText('2');
  await small(app);

  await app.go(app.path('B'));
  await pill(app).getByRole('button', { name: '여기로 옮기기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '건너뛰기' }).click();
  await expect(pill(app)).toHaveCount(0);
  expect([inside(app, 'A'), inside(app, 'B')]).toEqual([['가.txt'], ['가.txt', '나.txt']]);
  expect(app.read('B/가.txt')).toBe('원래');
});

test('모아 둔 것은 모든 창이 함께 보고, 폴더를 골라 보낼 수도 있다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'B/': '' });
  await app.start();
  const { page } = app;
  await page.keyboard.press('Control+n');
  const other = await app.open(2);
  await app.go(app.path('A'));
  await app.row('가.txt').click();
  await page.keyboard.press('Control+b');
  await expect(count(app)).toHaveText('1');
  await expect(count(app, other)).toHaveText('1');
  // 홈에는 넣을 수 없으므로 폴더를 골라서 보낸다.
  await pill(app, other).getByRole('button', { name: '모아 둔 것' }).click();
  await other.getByRole('button', { name: '폴더 골라 옮기기' }).click();
  await expect(other.getByRole('dialog')).toContainText('어디로 이동할까요?');
  await other.getByLabel('폴더', { exact: true }).fill(app.path('B'));
  await other.getByRole('dialog').getByRole('button', { name: '이동', exact: true }).click();
  await expect.poll(() => inside(app, 'B')).toEqual(['가.txt']);
  await expect(pill(app)).toHaveCount(0);
  await expect(pill(app, other)).toHaveCount(0);
});
