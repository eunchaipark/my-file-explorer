import { expect, test } from './app';

test('처음 켜면 기본 폴더가 모두 있고, 뺀 것은 다시 켜도 돌아오지 않는다', async ({ app }) => {
  app.files({ 'Pictures/': '', 'Music/': '', 'Videos/': '' });
  await app.start();
  await expect.poll(async () => (await app.sides()).slice(0, 7)).toEqual(['홈', '바탕화면', '다운로드', '문서', '사진', '음악', '동영상']);
  await app.side('음악').click({ button: 'right' });
  await app.menu('즐겨찾기 해제').click();
  await expect(app.side('음악')).toHaveCount(0);
  await app.restart();
  await expect.poll(async () => (await app.sides()).slice(0, 6)).toEqual(['홈', '바탕화면', '다운로드', '문서', '사진', '동영상']);
  await expect(app.side('음악')).toHaveCount(0);
});

test('즐겨찾기의 순서와 표시 이름은 다시 켜도 남는다', async ({ app }) => {
  app.files({ 'Projects/홈페이지/': '', 'Projects/블로그/': '' });
  await app.start();

  await app.go(app.path('Projects/홈페이지'));
  await app.page.getByRole('button', { name: '즐겨찾기 등록' }).click();
  await expect(app.side('홈페이지')).toBeVisible();

  await app.side('홈페이지').click({ button: 'right' });
  await app.menu('표시 이름 변경').click();
  await app.page.getByLabel('표시 이름', { exact: true }).fill('회사 사이트');
  await app.page.keyboard.press('Enter');
  await expect(app.side('회사 사이트')).toBeVisible();
  expect(app.has('Projects/홈페이지')).toBe(true);

  await app.side('회사 사이트').click({ button: 'right' });
  await app.pick('자리 옮기기', '위로 이동');
  await expect.poll(async () => (await app.sides()).slice(1, 5)).toEqual(['바탕화면', '다운로드', '회사 사이트', '문서']);
  await app.drag(app.side('다운로드'), app.side('바탕화면'), {
    before: async () => app.page.mouse.move((await app.side('바탕화면').boundingBox())!.x + 60, (await app.side('바탕화면').boundingBox())!.y + 2),
  });
  await expect.poll(async () => (await app.sides()).slice(1, 5)).toEqual(['다운로드', '바탕화면', '회사 사이트', '문서']);

  await app.restart();
  await expect.poll(async () => (await app.sides()).slice(1, 5)).toEqual(['다운로드', '바탕화면', '회사 사이트', '문서']);
});

test('이미 등록한 폴더는 다시 등록되지 않고, 해제는 되돌릴 수 있다', async ({ app }) => {
  await app.start();
  await app.page.getByRole('button', { name: '폴더 등록' }).click();
  await app.page.getByLabel('폴더', { exact: true }).fill(app.path('Documents'));
  await app.page.getByRole('button', { name: '등록', exact: true }).click();
  await expect(app.page.getByRole('alert')).toHaveText('이미 등록한 폴더입니다');
  await app.page.keyboard.press('Escape');

  await app.side('문서').click({ button: 'right' });
  await app.menu('즐겨찾기 해제').click();
  await expect(app.side('문서')).toHaveCount(0);
  await app.toast().getByRole('button', { name: '실행 취소' }).click();
  await expect.poll(async () => (await app.sides()).slice(1, 4)).toEqual(['바탕화면', '다운로드', '문서']);
});

test('폴더를 사이드바로 끌면 등록되고, 파일을 즐겨찾기에 놓으면 옮겨진다', async ({ app }) => {
  app.files({ 'Work/자료/': '', 'Work/메모.txt': '내용' });
  await app.start();
  await app.go(app.path('Work'));
  const favorites = app.side('바탕화면');
  const box = (await favorites.boundingBox())!;
  await app.drag(app.row('자료'), { x: box.x + 80, y: box.y + 1 });
  await expect(app.side('자료')).toBeVisible();
  expect(app.has('Work/자료')).toBe(true);

  await app.drag(app.row('메모.txt'), app.side('다운로드'), {
    before: () => expect(app.page.locator('.drag-label')).toHaveText('1개 이동 · 다운로드'),
  });
  await expect.poll(() => app.has('Downloads/메모.txt')).toBe(true);
  expect(app.has('Work/메모.txt')).toBe(false);
  await app.page.keyboard.press('Control+z');
  await expect.poll(() => app.has('Work/메모.txt')).toBe(true);
});

test('Alt+숫자로 열고, 자주 여는 폴더는 홈에서 제안한다', async ({ app }) => {
  app.files({ 'Work/자료/가.txt': '' });
  await app.start();
  await app.page.keyboard.press('Alt+2');
  await expect(app.page.locator('.crumbs [aria-current]')).toHaveText('다운로드');
  for (let i = 0; i < 5; i++) {
    await app.go(app.path('Work/자료'));
    await app.page.keyboard.press('Alt+1');
    await expect(app.page.locator('.crumbs [aria-current]')).toHaveText('바탕화면');
  }
  await app.side('홈').click();
  const card = app.page.locator('.folder-card').filter({ hasText: '자료' });
  await card.getByRole('button', { name: '즐겨찾기 등록' }).click();
  await expect(app.side('자료')).toBeVisible();
});

test('즐겨찾기를 모두 빼면 홈에서 등록을 권한다', async ({ app }) => {
  app.files({ 'Work/가.txt': '' });
  await app.start();
  const { page } = app;
  for (const name of ['바탕화면', '문서', '다운로드']) {
    await app.side(name).click({ button: 'right' });
    await app.menu('즐겨찾기 해제').click();
    await expect(app.side(name)).toHaveCount(0);
  }
  await page.locator('.home-start').getByRole('button', { name: '폴더 등록' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('폴더', { exact: true }).fill(app.path('Work'));
  await dialog.getByLabel('표시 이름').fill('일');
  await dialog.getByRole('button', { name: '등록' }).click();
  await expect(app.side('일')).toBeVisible();
  await expect(page.locator('.home-start')).toHaveCount(0);
});

test('사라진 폴더는 위치를 다시 지정할 수 있다', async ({ app }) => {
  app.files({ 'Work/옛 폴더/': '', 'Work/새 폴더/가.txt': '' });
  await app.start();
  await app.invoke('add_favorite', { path: app.path('Work/옛 폴더'), name: null });
  await expect(app.side('옛 폴더')).toBeVisible();
  const { rmdirSync } = await import('node:fs');
  rmdirSync(app.path('Work/옛 폴더'));
  await app.side('옛 폴더').click();
  await expect(app.page.locator('.empty')).toContainText('폴더를 찾을 수 없습니다');
  await app.page.getByRole('button', { name: '위치 다시 지정' }).click();
  await app.page.getByLabel('폴더', { exact: true }).fill(app.path('Work/새 폴더'));
  await app.page.getByRole('button', { name: '지정', exact: true }).click();
  await expect(app.row('가.txt')).toBeVisible();
});
