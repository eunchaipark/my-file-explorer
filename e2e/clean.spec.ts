import { closeSync, openSync, readdirSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, search, test, type App } from './app';
import { at, calls, open } from './windows';

// 갈래가 스크롤하지 않고도 다 보이게 한다.
test.use({ viewport: { width: 1280, height: 1100 } });

const MB = 1024 * 1024;
const CHROME = 'Local/Google/Chrome/User Data/Default';
const HELD = `${CHROME}/Cache/Cache_Data/data_1`;

/** 모두 `days`일 전에 만든 것으로 한다. 앱이 쓰는 폴더는 두고 */
function age(app: App, days: number) {
  const at = Date.now() / 1000 - days * 86400;
  const turn = (dir: string) => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      if (one.name.startsWith('.')) continue;
      if (one.isDirectory()) turn(join(dir, one.name));
      utimesSync(join(dir, one.name), at, at);
    }
  };
  turn(app.home);
}

/** 디스크 하나. 이름은 모두 지어낸 것이다. */
async function fill(app: App) {
  app.files({
    [HELD]: 5 * MB, [`${CHROME}/Login Data`]: '로그인 정보', [`${CHROME}/History`]: '방문 기록',
    'Temp/설치 기록.log': 2 * MB, 'Temp/받다 만 것/조각.bin': MB, 'Local/npm-cache/_cacache/index': 3 * MB, 'Roaming/메신저/chat_data/대화.db': 7 * MB,
    'Downloads/프로그램 설치.exe': 4 * MB, 'Downloads/바다.jpg': MB + 5, 'Pictures/여행/바다.jpg': MB + 5, 'Documents/보고서.txt': '보고서',
    'Projects/옛 블로그/package.json': '{ "name": "blog" }', 'Projects/옛 블로그/node_modules/lib/a.js': 12 * MB,
    'Videos/졸업 공연.mp4': '',
  });
  truncateSync(app.path('Videos/졸업 공연.mp4'), 120 * MB);
  age(app, 200);
  await app.start({ EXPLORER_DATA: app.home });
}

const number = (page: Page) => page.locator('.clean-over > strong');
const kind = (page: Page, title: string) => page.locator('.list[data-mode="clean"]').getByRole('treeitem', { name: title, exact: true });
const box = (page: Page, title: string) => kind(page, title).locator('[data-check]');
const main = (page: Page, label = '비우기') => page.locator('.clean-over').getByRole('button', { name: label, exact: true });
/** 갈래마다 고른 모양과 개수, 크기. 없는 갈래는 나오지 않는다. */
const kinds = (page: Page) => page.locator('.clean-line[aria-level="1"]').evaluateAll((rows) => rows.map((row) =>
  [row.getAttribute('aria-label'), row.getAttribute('aria-checked'), ...[...row.querySelectorAll('.clean-end > *')].map((one) => one.textContent)].join(' ')));

/** 디스크를 열고 메뉴에서 정리를 고른다. */
async function choose(app: App) {
  await app.go(app.home);
  await app.page.getByRole('button', { name: '더보기' }).click();
  await app.page.getByRole('menuitem', { name: '디스크 정리', exact: true }).click();
  await expect(app.page.locator('.clean-over')).toBeVisible();
}

/** 다 찾을 때까지 기다린다. 없는 갈래는 한 줄로 모인다. */
async function clean(app: App) {
  await choose(app);
  await expect(app.page.locator('.clean-over [role="status"]')).toHaveCount(0);
  await expect(app.page.locator('.clean-none')).toHaveCount(2);
}

test('지울 수 있는 것을 갈래마다 찾아 크기와 까닭을 보이고, 다시 생기는 것만 골라 둔다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  expect(await kinds(page)).toEqual([
    '임시 파일 true 2개 3MB', '브라우저 캐시 true 1개 5MB', '개발 도구가 받아 둔 것 false 1개 3MB',
    '똑같은 파일 false 1개 1MB', '다 쓴 설치 파일 false 1개 4MB', '크고 오래 안 쓴 파일 false 1개 120MB', '다시 받을 수 있는 프로젝트 폴더 false 1개 12MB',
  ]);
  await expect(number(page)).toHaveText('8MB');
  await expect(page.locator('.clean-none')).toHaveText(['지금은 없는 것: 휴지통, 앱 캐시, 오류 보고', '지금은 없는 것: 풀어 둔 압축 파일, 메신저로 받은 오래된 파일']);
  await expect(kind(page, '브라우저 캐시').locator('small').first()).toHaveText(/로그인과 방문 기록은 그대로/);
  await expect(page.locator('.clean-legend')).toContainText('바로 비울 자리 8MB');
  // 펼치면 무엇인지 나온다. 저장한 것은 어디에도 없다.
  for (const title of ['임시 파일', '브라우저 캐시', '똑같은 파일']) await kind(page, title).click();
  await expect(page.locator('.clean-line[aria-level="2"]')).toHaveCount(4);
  await expect(page.getByRole('treeitem', { name: '바다.jpg' })).toContainText('다운로드 · 남겨 둘 것은 사진 › 여행에 있습니다');
  await expect(page.locator('.list')).not.toContainText(/Login Data|History|대화/);
});

test('비우기 전에 한 번 묻고, 고른 것만 지우고 나머지는 그대로 둔다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  await main(page).click();
  const asks = page.getByRole('dialog');
  await expect(asks).toContainText('8MB를 바로 비웁니다');
  await asks.getByRole('button', { name: '취소' }).click();
  await expect(asks).toHaveCount(0);
  expect(app.has(HELD)).toBe(true);

  // 하나를 빼면 그만큼 줄고, 뺀 것은 남는다.
  await kind(page, '임시 파일').click();
  await page.getByRole('treeitem', { name: '받다 만 것' }).locator('[data-check]').click();
  await expect(number(page)).toHaveText('7MB');
  await expect(kind(page, '임시 파일')).toHaveAttribute('aria-checked', 'mixed');
  await main(page).click();
  await asks.getByRole('button', { name: '비우기' }).click();
  await expect(app.toast()).toContainText('7MB를 비웠습니다');
  await expect(app.toast().getByRole('button', { name: '실행 취소' })).toHaveCount(0);
  await expect(number(page)).toHaveText('0KB');
  await expect(main(page)).toBeDisabled();
  await expect(kind(page, '브라우저 캐시')).toHaveCount(0);
  expect([HELD, `${CHROME}/Login Data`, `${CHROME}/History`, 'Temp/설치 기록.log', 'Temp/받다 만 것/조각.bin', 'Temp', 'Local/npm-cache/_cacache/index', 'Roaming/메신저/chat_data/대화.db',
    'Downloads/프로그램 설치.exe', 'Downloads/바다.jpg', 'Videos/졸업 공연.mp4', 'Projects/옛 블로그/node_modules/lib/a.js'].map(app.has))
    .toEqual([false, true, true, false, true, true, true, true, true, true, true, true]);
});

test('내 파일은 휴지통으로 옮기고, 되돌리면 목록에도 다시 나온다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  for (const title of ['임시 파일', '브라우저 캐시']) await box(page, title).click();
  await box(page, '다 쓴 설치 파일').click();
  await expect(page.locator('.clean-legend')).toContainText('휴지통으로 옮길 자리 4MB');
  await main(page, '휴지통으로 옮기기').click();
  await expect(app.toast()).toContainText('내 파일 1개를 휴지통으로 옮겼습니다');
  await expect(kind(page, '다 쓴 설치 파일')).toHaveCount(0);
  expect(app.has('Downloads/프로그램 설치.exe')).toBe(false);
  // 옮긴 것은 휴지통에 있다가, 비우면 자리가 난다. 버린 지 얼마 안 된 것은 골라 두지 않는다.
  await expect(kind(page, '휴지통')).toHaveAttribute('aria-checked', 'false');
  await app.toast().getByRole('button', { name: '실행 취소' }).click();
  await expect(kind(page, '다 쓴 설치 파일')).toBeVisible();
  await expect(kind(page, '휴지통')).toHaveCount(0);
  expect(app.has('Downloads/프로그램 설치.exe')).toBe(true);
});

test('휴지통을 비울 때는 되돌릴 수 없다고 알린다', async ({ app }) => {
  await fill(app);
  await app.go(app.path('Documents'));
  await app.row('보고서.txt').click();
  await app.page.keyboard.press('Delete');
  await expect(app.toast()).toBeVisible();
  await clean(app);
  const { page } = app;
  await box(page, '휴지통').click();
  await main(page).click();
  await expect(page.getByRole('dialog')).toContainText('휴지통에 있던 1개는 완전히 지워져 되돌릴 수 없습니다');
  await page.getByRole('dialog').getByRole('button', { name: '비우기' }).click();
  await expect(kind(page, '휴지통')).toHaveCount(0);
  await app.go(app.home);
  await app.side('휴지통').click();
  await expect(page.locator('.empty')).toBeVisible();
});

test('켜져 있는 앱의 것은 지우지 않고, 앱을 닫고 돌아오면 저절로 넣는다', async ({ app }) => {
  await fill(app);
  const held = openSync(app.path(HELD), 'r');
  await clean(app);
  const { page } = app;
  await expect(kind(page, '브라우저 캐시')).toContainText('Chrome을 닫으면 지울 수 있습니다');
  await expect(number(page)).toHaveText('3MB');
  await main(page).click();
  await page.getByRole('dialog').getByRole('button', { name: '비우기' }).click();
  await expect(app.toast()).toContainText('3MB를 비웠습니다');
  expect([app.has(HELD), app.has('Temp/설치 기록.log')]).toEqual([true, false]);
  closeSync(held);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(number(page)).toHaveText('5MB');
  await expect(kind(page, '브라우저 캐시')).not.toContainText('닫으면');
});

test('찾은 뒤에 켠 앱의 것도 그대로 둔다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  await main(page).click();
  const held = openSync(app.path(HELD), 'r');
  await page.getByRole('dialog').getByRole('button', { name: '비우기' }).click();
  await expect(app.toast()).toContainText('3MB를 비웠습니다. 쓰고 있는 1개는 두었습니다');
  expect(app.has(HELD)).toBe(true);
  await expect(kind(page, '브라우저 캐시')).toContainText('Chrome을 닫으면 지울 수 있습니다');
  closeSync(held);
});

test('키보드로 펼치고 고르고 연다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  const at = () => page.locator('.clean-line[data-cursor]').getAttribute('aria-label');
  for (const [key, where] of [['ArrowDown', '임시 파일'], ['ArrowDown', '브라우저 캐시'], ['ArrowUp', '임시 파일'], ['ArrowRight', '임시 파일'], ['ArrowRight', '설치 기록.log'], ['ArrowDown', '받다 만 것'], ['End', '다시 받을 수 있는 프로젝트 폴더'], ['Home', '임시 파일']] as const) {
    await page.keyboard.press(key);
    await expect.poll(at, key).toBe(where);
  }
  await expect(kind(page, '임시 파일')).toHaveAttribute('aria-expanded', 'true');
  // Delete는 지우지 않고, 지울 것에 넣거나 뺀다.
  for (const key of ['ArrowRight', 'Delete']) await page.keyboard.press(key);
  await expect(number(page)).toHaveText('6MB');
  await page.keyboard.press('Delete');
  await expect(number(page)).toHaveText('8MB');
  await page.keyboard.press('Control+a');
  await expect(page.locator('.clean-line[aria-selected="true"]')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(number(page)).toHaveText('5MB');
  // 왼쪽 화살표는 제목으로 올라가고, 한 번 더 누르면 접는다.
  for (const key of ['ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key);
  await expect(kind(page, '임시 파일')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(kind(page, '임시 파일')).toHaveAttribute('aria-expanded', 'true');
  expect(app.has('Temp/설치 기록.log')).toBe(true);
});

test('내 파일은 미리 보고, 들어 있는 폴더로 갔다가 돌아와도 고른 것이 그대로다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  await kind(page, '똑같은 파일').click();
  const copy = page.getByRole('treeitem', { name: '바다.jpg' });
  await copy.locator('[data-check]').click();
  await copy.click();
  await expect(page.locator('.right-panel, .panel').first()).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('.preview .crumbs h1')).toHaveText('바다.jpg');
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);

  await copy.click({ button: 'right' });
  await expect(app.menu('지울 것에서 빼기')).toBeVisible();
  await app.menu('들어 있는 폴더 열기').click();
  await expect(app.row('바다.jpg')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.tab')).toHaveCount(2);
  await page.locator('.tab').first().click();
  await expect(copy).toHaveAttribute('aria-checked', 'true');
  await expect(number(page)).toHaveText('9MB');
  // 같은 탭에서 다른 폴더로 갔다가 뒤로 와도 마찬가지다.
  await app.side('Documents').or(app.side('문서')).first().click();
  await expect(app.row('보고서.txt')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(copy).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.clean-over [role="status"]')).toHaveCount(0);
});

test('다른 곳에서 지우거나 바꾼 것은 목록과 고른 것에서 빠진다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  for (const title of ['다 쓴 설치 파일', '똑같은 파일']) await box(page, title).click();
  await expect(number(page)).toHaveText('13MB');
  rmSync(app.path('Downloads/프로그램 설치.exe'));
  writeFileSync(app.path('Downloads/바다.jpg'), '다른 그림');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(kind(page, '다 쓴 설치 파일')).toHaveCount(0);
  await expect(kind(page, '똑같은 파일')).toHaveCount(0);
  await expect(number(page)).toHaveText('8MB');
});

test('찾은 뒤에 바뀐 파일은 휴지통으로 옮기지 않고 알린다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  for (const title of ['임시 파일', '브라우저 캐시']) await box(page, title).click();
  for (const title of ['다 쓴 설치 파일', '크고 오래 안 쓴 파일']) await box(page, title).click();
  writeFileSync(app.path('Downloads/프로그램 설치.exe'), '새로 받은 것');
  await main(page, '휴지통으로 옮기기').click();
  const says = page.getByRole('dialog');
  await expect(says).toContainText('1개를 그대로 두었습니다');
  await expect(says).toContainText('찾은 뒤에 바뀌어서 그대로 두었습니다');
  await says.getByRole('button', { name: '확인' }).click();
  await expect(says).toHaveCount(0);
  expect([app.read('Downloads/프로그램 설치.exe'), app.has('Videos/졸업 공연.mp4')]).toEqual(['새로 받은 것', false]);
  for (const title of ['다 쓴 설치 파일', '크고 오래 안 쓴 파일']) await expect(kind(page, title)).toHaveCount(0);
});

test('찾는 말로 거르고, 거른 것만 고른다', async ({ app }) => {
  await fill(app);
  await clean(app);
  const { page } = app;
  await search(page, '설치');
  await expect(page.locator('.clean-line')).toHaveCount(4);
  expect(await kinds(page)).toEqual(['임시 파일 true 1개 2MB', '다 쓴 설치 파일 false 1개 4MB']);
  await box(page, '임시 파일').click();
  await expect(number(page)).toHaveText('6MB');
  // 폴더 이름으로도 찾는다.
  await search(page, '여행');
  await expect(page.locator('.empty')).toContainText('‘여행’에 맞는 것이 없습니다');
  await search(page, '동영상');
  await expect(page.getByRole('treeitem', { name: '졸업 공연.mp4' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(kind(page, '임시 파일')).toHaveAttribute('aria-checked', 'mixed');
});

test('디스크에서만 권하고, 이름으로 가기에서는 어디서나 부른다', async ({ app }) => {
  await fill(app);
  const { page } = app;
  await app.go(app.path('Documents'));
  await page.getByRole('button', { name: '더보기' }).click();
  await expect(page.getByRole('menuitem', { name: '폴더 정리', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '디스크 정리', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: '이름으로 가기' }).getByRole('combobox').fill('디스크 정리');
  await expect(page.locator('[aria-selected="true"] > .cut').first()).toHaveText('디스크 정리');
  await page.keyboard.press('Enter');
  await expect(page.locator('.clean-over')).toBeVisible();

  // 왼쪽 목록의 디스크와 ‘저장 공간’에서도 부른다.
  await app.go(app.path('Documents'));
  await app.side('로컬 디스크 (C:)').click({ button: 'right' });
  await app.menu('디스크 정리').click();
  await expect(page.locator('.clean-over')).toBeVisible();
  await app.go(app.path('Documents'));
  await page.getByRole('button', { name: '오른쪽 패널' }).click();
  await page.locator('.disk-card', { hasText: '로컬 디스크 (C:)' }).getByRole('button', { name: '디스크 정리' }).click();
  await expect(page.locator('.clean-over')).toBeVisible();
});

test('관리자 권한이 드는 일은 Windows의 화면을 연다', async ({ page }) => {
  const { errors } = await open(page, at('C:\\'), { open_storage_settings: () => null, open_drive_optimizer: () => null });
  await page.getByRole('button', { name: '더보기' }).first().click();
  await page.getByRole('menuitem', { name: '디스크 정리', exact: true }).click();
  await page.locator('.list[data-mode="clean"] > .scroller').evaluate((view) => view.scrollTo(0, 1e6));
  await page.getByRole('button', { name: /Windows 업데이트가 남긴 것/ }).click();
  await page.getByRole('button', { name: /드라이브 최적화/ }).click();
  await expect.poll(async () => [await calls(page, 'open_storage_settings'), await calls(page, 'open_drive_optimizer')].flat()).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('껐다 켜면 정리하던 디스크의 목록이 나온다', async ({ app }) => {
  await fill(app);
  await clean(app);
  await app.restart({ EXPLORER_DATA: app.home });
  await expect(app.row('Downloads')).toBeVisible();
  await expect(app.page.locator('.clean-over')).toHaveCount(0);
});
