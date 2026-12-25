import { readdirSync, renameSync, symlinkSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { SurveyView } from '../src/bindings/core';
import { expect, test, type App } from './app';
import { HOME, surveyOf } from './sample';
import { at, calls, expectMenu, open, row, side } from './windows';

const [KB, MB] = [1024, 1024 * 1024];
const FILES = {
  '자료/영상/여행.mp4': 3 * MB, '자료/영상/안/인터뷰.mp4': 2 * MB, '자료/사진/하늘.raw': 1.5 * MB, '자료/.숨김/기록.log': 40 * KB,
  '자료/설명.txt': 700 * KB, '자료/빈 폴더/': '',
};

const strip = (app: App) => app.page.getByRole('group', { name: '용량 살펴보기' });
const total = (app: App) => strip(app).locator('strong');
const press = (app: App, name: string) => strip(app).getByRole('button', { name, exact: true }).click();
/** 목록에 나온 차례대로 이름과 크기 */
const sizes = (app: App) => app.page.locator('.row').evaluateAll((rows) =>
  rows.map((row) => [row.querySelector('[data-tip]')!.getAttribute('data-tip'), row.querySelector('.cell:last-child')!.textContent]));
/** 큰 파일의 이름과 위치 */
const places = (app: App) => app.page.locator('.row').evaluateAll((rows) =>
  rows.map((row) => [...row.querySelectorAll('.cell')].slice(0, 1).concat(row.querySelector('[data-tip]')!).map((cell) => cell.textContent).reverse()));

async function survey(app: App, dir: string) {
  await app.go(app.path(dir));
  await app.settled();
  await app.page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 380 } });
  await app.menu('용량 살펴보기').click();
}

test('폴더에 든 것을 모두 세어 큰 것부터 보여 주고, 안으로 들어가도 이어진다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await survey(app, '자료');
  const all = [['영상', '5MB'], ['사진', '1.5MB'], ['설명.txt', '700KB'], ['.숨김', '40KB'], ['빈 폴더', '0KB']];
  await expect.poll(() => sizes(app)).toEqual(all);
  await expect(strip(app).locator('p')).toHaveText('7.2MB파일 5개');

  await app.row('영상').dblclick();
  await expect.poll(() => sizes(app)).toEqual([['여행.mp4', '3MB'], ['안', '2MB']]);
  await expect(total(app)).toHaveText('5MB');
  // 이름을 눌러 정렬해도 이 폴더에 정해 둔 것은 바뀌지 않는다.
  await page.locator('.columns').getByRole('button', { name: '이름' }).click();
  await expect.poll(() => app.names()).toEqual(['안', '여행.mp4']);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => sizes(app)).toEqual(all);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(strip(app)).toHaveCount(0);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => sizes(app)).toEqual(all);

  await press(app, '용량 그만 보기');
  await expect(strip(app)).toHaveCount(0);
  await expect.poll(() => app.names()).toEqual(['빈 폴더', '사진', '영상', '설명.txt']);
  await app.row('영상').dblclick();
  await expect.poll(() => app.names()).toEqual(['안', '여행.mp4']);
  await expect(strip(app)).toHaveCount(0);
});

test('지우거나 옮기거나 새로 만들면 크기와 차례가 바로 맞춰진다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await survey(app, '자료');
  await expect(total(app)).toHaveText('7.2MB');
  await app.row('영상').click();
  await page.keyboard.press('Delete');
  await expect.poll(() => app.names()).toEqual(['사진', '설명.txt', '.숨김', '빈 폴더']);
  await expect(total(app)).toHaveText('2.2MB');
  await page.keyboard.press('Control+z');
  await expect.poll(() => app.names()).toEqual(['영상', '사진', '설명.txt', '.숨김', '빈 폴더']);
  await expect(total(app)).toHaveText('7.2MB');

  // 다른 프로그램이 안쪽에서 바꾼 것도 따라간다.
  await app.row('빈 폴더').dblclick();
  app.files({ '자료/빈 폴더/새것.bin': 6 * MB });
  await expect.poll(() => sizes(app)).toEqual([['새것.bin', '6MB']]);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => app.names()).toEqual(['빈 폴더', '영상', '사진', '설명.txt', '.숨김']);
  renameSync(app.path('자료/사진/하늘.raw'), app.path('하늘.raw'));
  await app.row('사진').dblclick();
  await expect(page.getByText('비어 있는 폴더입니다')).toBeVisible();
  await expect(total(app)).toHaveText('0KB');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => app.names()).toEqual(['빈 폴더', '영상', '설명.txt', '.숨김', '사진']);
});

test('안쪽까지 뒤져 찾은 큰 파일을 보고, 든 폴더를 열거나 바로 지운다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await survey(app, '자료');
  await press(app, '큰 파일');
  await expect.poll(() => places(app)).toEqual([['여행.mp4', '영상'], ['인터뷰.mp4', '영상/안'], ['하늘.raw', '사진']]);
  await expect(page.locator('.status')).toContainText('1MB가 넘는 파일 3개');
  await app.row('여행.mp4').click();
  await page.keyboard.press('Delete');
  await expect.poll(() => app.names()).toEqual(['인터뷰.mp4', '하늘.raw']);
  await expect(total(app)).toHaveText('4.2MB');

  await app.row('인터뷰.mp4').click({ button: 'right' });
  await app.menu('들어 있는 폴더 열기').click();
  await expect.poll(() => app.selected()).toEqual(['인터뷰.mp4']);
  await expect(strip(app).getByRole('button', { name: '폴더별' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(() => app.names()).toEqual(['인터뷰.mp4', '하늘.raw']);

  // 새 폴더는 큰 파일에 나오지 않으므로 폴더별로 돌아가서 보여 준다.
  await page.keyboard.press('Control+Shift+n');
  await page.locator('.rename').press('Enter');
  await expect.poll(() => app.selected()).toEqual(['새 폴더']);
  await press(app, '큰 파일');
  await app.all();
  await page.keyboard.press('Delete');
  await expect(page.getByText('1MB가 넘는 파일이 없습니다')).toBeVisible();
  await page.getByRole('button', { name: '폴더별로 보기' }).click();
  await expect.poll(() => app.names()).toEqual(expect.arrayContaining(['사진', '새 폴더', '영상']));
});

test('세지 않는 곳으로 가면 보통 보기가 되고, 한 창에서 같은 곳은 한 번만 센다', async ({ app }) => {
  app.files({ ...FILES, '다른 곳/큰 것.bin': 9 * MB });
  symlinkSync(app.path('다른 곳'), app.path('자료/밖으로'));
  await app.start();
  const { page } = app;
  await survey(app, '자료');
  await expect.poll(async () => (await sizes(app)).find(([name]) => name === '밖으로')).toEqual(['밖으로', '–']);
  await expect(total(app)).toHaveText('7.2MB');
  await app.row('밖으로').dblclick();
  await expect.poll(() => app.names()).toEqual(['큰 것.bin']);
  await expect(strip(app)).toHaveCount(0);
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(total(app)).toHaveText('7.2MB');

  // 안에 든 것을 이름으로 찾는 동안에는 줄이 없고, 지우면 다시 나온다.
  await page.keyboard.press('Control+f');
  await page.keyboard.type('여행');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.names()).toEqual(['여행.mp4']);
  await expect(strip(app)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(total(app)).toHaveText('7.2MB');
  expect(readdirSync(app.path('자료')).length).toBe(6);
});

// ── 본보기 자료로 보는 것 ─────────────────────────────────────

const C = 'C:\\';
/** 크기를 정해 준 대로 센 척하는 핵심. `state`를 바꾸면 다음에 가져갈 때 그렇게 나온다. */
function pretend(state: Partial<SurveyView> & { sizes: Record<string, number> }) {
  return {
    survey_look: async ({ dir, patience }: { dir: string; patience: number }) => {
      if (!state.done && !state.paused) await new Promise((done) => setTimeout(done, Math.min(patience, 60)));
      const { sizes, ...more } = state;
      const items = Object.entries(sizes).map(([name, bytes]) => ({ name, bytes, done: state.done === true }));
      return surveyOf(dir, { items, ...more });
    },
    survey_pause: ({ paused }: { paused: boolean }) => void (state.paused = paused),
  };
}
const slow = { sizes: { Users: 30 * MB, Windows: 20 * MB, 'Program Files': 10 * MB } as Record<string, number>, done: false, paused: false, counted: 100e9 };
const top = (page: Page) => page.locator('.row').evaluateAll((rows) =>
  rows.slice(0, 3).map((row) => `${row.querySelector('[data-tip]')!.getAttribute('data-tip')} ${row.querySelector('.cell:last-child')!.textContent}`));

test('세는 동안 크기는 바로 바뀌지만, 줄은 마우스가 멈춰 있을 때만 자리를 바꾼다', async ({ page }) => {
  const state = structuredClone(slow);
  const { errors } = await open(page, at(C), pretend(state));
  await side(page, '로컬 디스크').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: '용량 살펴보기' }).click();
  // 숨긴 시스템 파일도 나온다. 크기를 아직 모르는 폴더는 맨 뒤에 있다.
  await expect.poll(() => top(page)).toEqual(['pagefile.sys 12.8GB', 'hiberfil.sys 6.4GB', 'Users 30MB…']);
  await expect(row(page, 'ProgramData').locator('.cell:last-child')).toHaveText('…');

  const list = (await page.locator('.scroller').boundingBox())!;
  state.sizes['Program Files'] = 90 * 1024 * MB;
  const size = row(page, 'Program Files').locator('.cell:last-child');
  for (let i = 0; i < 16; i++) {
    await page.mouse.move(list.x + 200 + i * 5, list.y + 200);
    await page.waitForTimeout(100);
  }
  await expect(size).toHaveText('90GB…');
  expect(await top(page)).toEqual(['pagefile.sys 12.8GB', 'hiberfil.sys 6.4GB', 'Users 30MB…']);
  await expect.poll(() => top(page)).toEqual(['Program Files 90GB…', 'pagefile.sys 12.8GB', 'hiberfil.sys 6.4GB']);
  expect(errors).toEqual([]);
});

test('세기를 멈추고, 이어서 세고, 처음부터 다시 셀 수 있다', async ({ page }) => {
  const state = structuredClone(slow);
  const { errors } = await open(page, at(C), pretend(state));
  const strip = page.getByRole('group', { name: '용량 살펴보기' });
  await page.getByRole('button', { name: '더보기' }).first().click();
  await page.locator('.menu-item', { hasText: '용량 살펴보기' }).click();
  await expect(strip).toContainText(/세는 중 \d\d%/);
  await strip.getByRole('button', { name: '멈추기' }).click();
  await expect(strip).toContainText(/멈춤 \d\d%/);
  await strip.getByRole('button', { name: '이어서 세기' }).click();
  await expect(strip).toContainText('세는 중');
  const [{ id }] = await calls(page, 'survey') as [{ id: number }];
  expect(await calls(page, 'survey_pause')).toEqual([{ id, paused: true }, { id, paused: false }]);
  state.done = true;
  await expect(strip).not.toContainText('세는 중');
  await strip.getByRole('button', { name: '처음부터 다시 세기' }).click();
  await expect.poll(async () => (await calls(page, 'survey')).length).toBe(2);
  expect(await calls(page, 'survey_forget')).toEqual([{ id }]);

  // 다 세기 전에 그만두면 핵심도 더 세지 않는다.
  state.done = false;
  await strip.getByRole('button', { name: '처음부터 다시 세기' }).click();
  await expect(strip).toContainText('세는 중');
  await strip.getByRole('button', { name: '용량 그만 보기' }).click();
  await expect(strip).toHaveCount(0);
  await expect.poll(async () => (await calls(page, 'survey_forget')).length).toBe(3);
  expect(errors).toEqual([]);
});

test('디스크의 휴지통 폴더는 앱의 휴지통으로 이어지고, 지우면 휴지통을 비운다', async ({ page }) => {
  const { errors } = await open(page, at(HOME));
  await page.getByRole('button', { name: '오른쪽 패널', exact: true }).click();
  await page.locator('.disk-card', { hasText: 'C:' }).getByRole('button', { name: '용량 살펴보기' }).click();
  await row(page, '휴지통').click({ button: 'right' });
  await expectMenu(page, ['열기', '새 탭에서 열기', '새 창에서 열기', '나란히 열기', '휴지통 비우기']);
  await page.keyboard.press('Delete');
  await expect(page.getByRole('dialog')).toContainText('휴지통에 있는 3개 항목을 모두 삭제합니다');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 다른 것과 함께 골랐으면 그것만 뺀다.
  await row(page, 'ProgramData').click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect.poll(() => calls(page, 'trash')).toEqual([{ paths: ['C:\\ProgramData'] }]);
  await row(page, '휴지통').dblclick();
  await expect(row(page, '지난 시안.png')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.getByRole('group', { name: '용량 살펴보기' })).toBeVisible();
  expect(errors).toEqual([]);
});
