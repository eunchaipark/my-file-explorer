import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { copied, expect, found, look, search, shown, test } from './app';
import { docx, hangul, pptx, xlsx, type SheetMade } from './documents';
import { png } from './made';

/** 그 자리에서 만들 수 없는 옛 형식의 견본 */
const old = (name: string) => readFileSync(join(import.meta.dirname, 'files', name));

/** 미리보기의 `where`에 그려진 것에서 `color`로 칠한 점이 몇 개인지 */
const painted = (page: Page, where: string, color: string) => shown(page).locator(`${where} canvas`).first().evaluate((canvas: HTMLCanvasElement, wanted) => {
  const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d')!;
  copy.drawImage(canvas, 0, 0);
  const { data } = copy.getImageData(0, 0, canvas.width, canvas.height);
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(wanted.slice(at, at + 2), 16));
  let count = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] === r && data[i + 1] === g && data[i + 2] === b) count++;
  return count;
}, color);

// ── 한글과 워드 ───────────────────────────────────────────────

const LONG = '제주의 바람은 하루에도 몇 번씩 방향을 바꾼다. 우리는 아침 일찍 숙소를 나서 동쪽 해안을 따라 걸었고, 점심 무렵에는 작은 항구에 닿았다.';
const PLAN = [['날짜', '장소', '할 일'], ['10월 2일', '성산', '일출 보기'], ['10월 3일', '우도', '자전거 타기']];
/** 한 가지 색(50A0DC)으로 칠한 그림 */
const SEA = png(240, 120, () => [80, 160, 220]);
const PLAN_TEXT = PLAN.map((row) => row.join('\t')).join('\n');

/** 쪽을 넘기는 막대 */
const pill = (page: Page) => page.locator('.pill');
const number = (page: Page) => pill(page).getByLabel(/번호$/);

/** 보이는 쪽에서 `text`를 끌어서 고른다. 여러 줄에 걸쳐 있어도 된다. */
async function pick(page: Page, text: string) {
  const [from, to] = await shown(page).locator('.textLayer').first().evaluate((layer, wanted) => {
    const letters = [...layer.querySelectorAll('span')].map((span) => span.firstChild as Text).flatMap((node) => Array.from(node.data, (letter, i) => ({ node, i, letter })));
    const at = letters.map(({ letter }) => letter).join('').indexOf(wanted);
    const boxOf = ({ node, i }: (typeof letters)[number]) => {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      return range.getBoundingClientRect();
    };
    const [first, last] = [boxOf(letters[at]!), boxOf(letters[at + wanted.length - 1]!)];
    return [[first.left + 1, first.top + first.height / 2], [last.right - 1, last.top + last.height / 2]] as const;
  }, text);
  await page.mouse.move(...from!);
  await page.mouse.down();
  await page.mouse.move(...to!, { steps: 8 });
  await page.mouse.up();
}

for (const as of ['hwp', 'hwpx'] as const) {
  test(`한글 문서(${as})를 쪽마다 그리고, 찾고, 복사한다`, async ({ app }) => {
    app.files({
      [`A/안내.${as}`]: hangul([
        ['가을 여행 안내', LONG, { text: '숙소는 바다가 보이는 곳으로 한다', note: '예약은 두 달 전에 한다.' }, { rows: PLAN }, '표 다음 문단', { picture: SEA, width: 240, height: 120 }],
        ['두 번째 쪽', LONG], ['세 번째 쪽', '동백꽃을 본 곳'],
      ], { as, header: '여행 모임' }),
    });
    await app.start();
    const { page } = app;
    await app.go(app.path('A'));
    await look(app, `안내.${as}`);
    await expect(page.locator('.pill-page')).toHaveText('/ 3');
    // 이 컴퓨터에 없는 글꼴로 만든 문서라고 한 번 알린다.
    await expect(app.toast()).toContainText('모양이 다를 수 있습니다');
    expect(await painted(page, '.paper', '50A0DC')).toBeGreaterThan(20_000);

    const text = await copied(page, ['Control+a', 'Control+c']);
    // 줄이 바뀐 곳에서 문단이 끊기지 않고, 표는 칸마다 탭으로 나뉜다.
    expect(text.split(LONG)).toHaveLength(3);
    expect(text).toContain(PLAN_TEXT);
    expect(text).toContain('예약은 두 달 전에 한다.');
    expect(text.match(/여행 모임/g)).toHaveLength(3);
    // 끌어서 고른 것도 같다.
    await pick(page, LONG);
    expect(await copied(page)).toBe(LONG);

    await search(page, '동백꽃');
    await expect(found(page)).toHaveText('1/1');
    await expect(number(page)).toHaveValue('3');
    await search(page, '몇 번씩 방향을');
    await expect(found(page)).toHaveText('1/2');
    await page.keyboard.press('Escape');

    // 화살표로 다른 파일에 갈 수 있고, 다시 열면 보던 쪽이다.
    await number(page).click();
    await page.keyboard.type('2');
    await page.keyboard.press('Enter');
    await expect(number(page)).toHaveValue('2');
    await page.keyboard.press('Space');
    await expect(page.locator('.preview')).toHaveCount(0);
    await page.keyboard.press('Space');
    await expect(number(page)).toHaveValue('2');
  });
}

test('워드 문서의 표, 그림, 각주, 머리글을 그리고, 줄이 바뀐 곳에서 끊기지 않게 복사한다', async ({ app }) => {
  app.files({
    'A/기획안.docx': docx([
      { heading: '가을 여행 기획안' }, LONG, { text: '숙소는 바다가 보이는 곳으로 한다', note: '예약은 두 달 전에 한다.' }, { rows: PLAN },
      { picture: SEA, width: 240, height: 120 }, { lines: ['주소는 제주시', '첫째 길 1'] }, 'new page',
      { heading: '비용' }, ...Array.from({ length: 60 }, (_, i) => `${i + 1}번째 항목. ${LONG}`), '동백꽃을 본 곳',
    ], { header: '여행 모임', footer: '- ' }),
  });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '기획안.docx');
  await expect(page.locator('.pill-page')).toHaveText(/^\/ \d+$/);
  const last = Number((await page.locator('.pill-page').textContent())!.slice(2));
  expect(last).toBeGreaterThan(3);
  expect(await painted(page, '.paper', '50A0DC')).toBeGreaterThan(20_000);

  const text = await copied(page, ['Control+a', 'Control+c']);
  expect(text).toContain(`가을 여행 기획안\n${LONG}`);
  expect(text).toContain(PLAN_TEXT);
  expect(text).toContain('주소는 제주시\n첫째 길 1');
  expect(text).toContain('예약은 두 달 전에 한다.');
  expect(text).toContain(`60번째 항목. ${LONG}`);
  expect(text.match(/여행 모임/g)).toHaveLength(last);
  expect(text).toMatch(new RegExp(`- ${last}$`));
  await pick(page, LONG);
  expect(await copied(page)).toBe(LONG);

  await search(page, '동백꽃');
  await expect(found(page)).toHaveText('1/1');
  await expect(number(page)).toHaveValue(String(last));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await expect(number(page)).toHaveValue('1');
});

// ── PPT ───────────────────────────────────────────────────────

const MENU = '자몽 에이드와 흑임자 라테를 새로 냅니다. 여름에는 차가운 음료를, 겨울에는 따뜻한 음료를 앞에 두고, 봄과 가을에는 둘을 나란히 둡니다.';
const SLIDES = pptx([
  { title: '새 메뉴 제안', lines: [MENU, '값은 모두 5,500원'], notes: '첫 장에서는 인사만 짧게 한다.', back: 'FFF4E5' },
  { title: '자몽 에이드', lines: ['재료는 세 가지'], table: [['재료', '양'], ['자몽청', '40g'], ['탄산수', '200ml']] },
  { title: '남은 이야기', lines: ['시간이 모자라면 건너뛴다'], hidden: true },
  { title: '사진', picture: { file: png(320, 180, () => [240, 180, 60]), x: 400, y: 200, width: 480, height: 270 }, notes: '사진은 다섯 초만 보여 준다.' },
]);

test('PPT는 슬라이드를 한 장씩 꽉 채워 넘긴다', async ({ app }) => {
  app.files({ 'A/발표.pptx': SLIDES, 'A/회의.txt': '회의' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '발표.pptx');
  await expect(page.locator('.pill-page')).toHaveText('/ 4');
  await expect(pill(page)).toContainText('화면에 맞춤');
  expect(await painted(page, '.paper', 'FFF4E5')).toBeGreaterThan(100_000);
  // 축소판은 펴 둔 채로 시작하고, 발표할 때 건너뛰는 장에는 그렇게 적는다.
  const thumbs = page.locator('.thumb');
  await expect(thumbs).toHaveCount(4);
  await expect(thumbs.nth(2)).toHaveAttribute('aria-label', '슬라이드 3, 숨김');
  await expect(thumbs.nth(3).locator('canvas')).toBeVisible();

  // 지금 보이는 장. 한 장이 화면 하나를 차지한다.
  const now = (at: number) => expect(shown(page).locator(`.paper[aria-label="슬라이드 ${at}"]`)).toBeInViewport({ ratio: 0.99 });
  for (const [key, at] of [['ArrowDown', 2], ['PageDown', 3], ['ArrowUp', 2], ['End', 4], ['PageUp', 3], ['Home', 1]] as const) {
    await page.keyboard.press(key);
    await expect(number(page)).toHaveValue(String(at));
    await now(at);
  }
  await page.locator('.paper-room').hover();
  await page.mouse.wheel(0, 100);
  await expect(number(page)).toHaveValue('2');
  await now(2);
  await thumbs.nth(3).click();
  await expect(number(page)).toHaveValue('4');
  await now(4);
  expect(await painted(page, '.paper[aria-label="슬라이드 4"]', 'F0B43C')).toBeGreaterThan(20_000);

  // 좌우 화살표는 앞뒤 파일이고, 돌아오면 보던 장이다.
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('회의');
  await page.keyboard.press('ArrowLeft');
  await expect(number(page)).toHaveValue('4');
  await now(4);
});

test('PPT에서 찾고, 복사하고, 발표자 노트를 편다', async ({ app }) => {
  app.files({ 'A/발표.pptx': SLIDES, 'A/짧은 발표.pptx': pptx([{ title: '노트가 없는 발표' }]) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '발표.pptx');
  await expect(pill(page)).not.toContainText('…');
  const text = await copied(page, ['Control+a', 'Control+c']);
  expect(text).toContain(`새 메뉴 제안\n`);
  expect(text).toContain(`${MENU}\n`);
  expect(text).toContain('재료\t양\n자몽청\t40g\n탄산수\t200ml');
  await search(page, '탄산수');
  await expect(found(page)).toHaveText('1/1');
  await expect(number(page)).toHaveValue('2');
  await page.keyboard.press('Escape');

  const notes = page.getByRole('region', { name: '발표자 노트' });
  await pill(page).getByRole('button', { name: '발표자 노트 펴기' }).click();
  await expect(notes).toHaveText('이 슬라이드에는 노트가 없습니다');
  await page.keyboard.press('Home');
  await expect(notes).toHaveText('첫 장에서는 인사만 짧게 한다.');
  await expect(notes).toBeInViewport({ ratio: 0.99 });
  // 노트가 하나도 없는 문서에는 단추도 없고, 다시 돌아오면 펴 둔 그대로다.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.preview .crumbs h1')).toHaveText('짧은 발표.pptx');
  await expect(pill(page)).toContainText('/ 1');
  await expect(page.getByRole('button', { name: /발표자 노트/ })).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(notes).toHaveText('첫 장에서는 인사만 짧게 한다.');
  await pill(page).getByRole('button', { name: '발표자 노트 접기' }).click();
});

// ── 옛 문서와 열 수 없는 문서 ─────────────────────────────────

test('옛 오피스 문서도 같은 화면으로 보고, 모양을 그릴 수 없으면 글만 본다', async ({ app }) => {
  app.files({
    'A/1 안내.doc': old('trip.doc'), 'A/2 기획안.doc': old('plan.doc'), 'A/3 새 메뉴.ppt': old('menu.ppt'), 'A/4 매출.xls': old('sales.xls'),
    // 이름만 바꾼 파일은 이름이 아니라 내용대로 연다.
    'A/5 새 형식.doc': docx(['이름만 옛 형식인 문서']), 'A/6 옛 형식.docx': old('plan.doc'),
  });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '1 안내.doc');
  await expect(pill(page)).toContainText('/ 2');
  expect(await copied(page, ['Control+a', 'Control+c'])).toContain('첫날은 성산에서 해가 뜨는 것을 봅니다.');

  const plain = '모양은 보여 줄 수 없어 글만 보입니다';
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText(plain);
  await expect(shown(page)).toContainText('버스\t320,000');
  await search(page, '둘레길');
  await expect(found(page)).toHaveText('1/1');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText(plain);
  await expect(shown(page).locator('h2')).toHaveText(['슬라이드 1', '슬라이드 2']);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tablist', { name: '시트' }).getByRole('tab')).toHaveText(['매출', '메모']);
  await expect(shown(page).locator('.cells canvas').first()).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.paper .textLayer')).toContainText('이름만 옛 형식인 문서');
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText(plain);
});

test('암호가 걸렸거나 깨진 문서는 까닭을 말하고, 앱은 멀쩡하다', async ({ app }) => {
  const half = (file: Buffer) => file.subarray(0, file.length / 2);
  app.files({
    'A/1.hwp': hangul([['비밀']], { password: '1234' }), 'A/2.hwpx': hangul([['비밀']], { as: 'hwpx', password: '1234' }), 'A/3.xlsx': old('locked.xlsx'), 'A/4.doc': old('locked.doc'),
    'B/1.hwp': half(hangul([['깨짐']])), 'B/2.hwpx': half(hangul([['깨짐']], { as: 'hwpx' })), 'B/3.docx': half(docx(['깨짐'])), 'B/4.pptx': half(SLIDES),
    'B/5.xlsx': half(xlsx({ 매출: SHOPS })), 'B/6.doc': half(old('plan.doc')), 'B/7.xls': half(old('sales.xls')), 'B/8.hwp': '', 'B/9.txt': '끝',
  });
  await app.start();
  const { page } = app;
  const said = page.locator('.preview [role="alert"]');
  const name = page.locator('.preview .crumbs h1');
  for (const [folder, why, last] of [['A', '암호가 걸린 문서입니다', 4], ['B', '파일을 읽을 수 없습니다', 8]] as const) {
    await app.go(app.path(folder));
    await app.row(`1.hwp`).click();
    await page.keyboard.press('Space');
    for (let at = 1; at <= last; at++) {
      await expect(name).toHaveText(new RegExp(`^${at}\\.`));
      await expect(said).toContainText(why);
      await expect(said.getByRole('button', { name: '원래 프로그램으로 열기' })).toBeVisible();
      await page.keyboard.press('ArrowRight');
    }
    if (folder === 'B') await expect(shown(page)).toContainText('끝');
    await page.keyboard.press('Escape');
  }
});

// ── 엑셀 ──────────────────────────────────────────────────────

/** 1900년부터 센 날수. 엑셀은 날짜를 이렇게 적는다. */
const day = (text: string) => Math.round((Date.parse(text) - Date.UTC(1899, 11, 30)) / 86_400_000);
const head = (names: string[]) => names.map((value) => ({ value, style: 'head' as const }));

const SHOPS: SheetMade = {
  rows: [
    [{ value: '지점별 매출', style: 'title' }], [], head(['지점', '개점일', '금액', '비율']),
    ...([['서울', '2024-03-02', 1_250_000], ['부산', '2025-11-20', 830_000], ['제주', '2026-05-07', 2_400_000]] as const).map(([name, opened, money]) => [
      name, { value: day(opened), style: 'date' as const }, { value: money, style: 'money' as const }, { value: money / 4_480_000, style: 'percent' as const },
    ]),
    ['모두', null, { value: 4_480_000, style: 'money', formula: 'SUM(C4:C6)' }],
  ],
  widths: [12, 14, 14, 10], merges: ['A1:D1', 'A7:B7'], tone: 'C0504D',
  chart: { names: 'A4:A6', values: 'C4:C6', from: [5, 2], to: [11, 16], color: '4F81BD' },
};
const ORDERS: SheetMade = {
  rows: [head(['번호', '손님', '금액', '메모']), ...Array.from({ length: 3000 }, (_, i) => [i + 1, `손님 ${i + 1}`, { value: (i * 37) % 1000, style: 'money' as const }, i % 1000 === 999 ? '제주로 보냄' : null])],
  freeze: [1, 1],
};

/** 시트에서 줄 번호와 열 이름 바로 다음 칸의 왼쪽 위를 (0, 0)으로 하는 자리 */
async function spot(page: Page, x: number, y: number) {
  const box = (await page.locator('.cells').boundingBox())!;
  return { x: box.x + 50 + x, y: box.y + 22 + y };
}

test('엑셀의 시트를 넘기고, 칸을 골라 더하고, 복사한다', async ({ app }) => {
  app.files({ 'A/매출.xlsx': xlsx({ 매출: SHOPS, 계산용: { rows: [['숨긴 값']], hidden: true }, '주문 목록': ORDERS }), 'A/메모.txt': '메모' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '매출.xlsx');
  // 숨긴 시트는 나오지 않는다.
  const tabs = page.getByRole('tablist', { name: '시트' }).getByRole('tab');
  await expect(tabs).toHaveText(['매출', '주문 목록']);
  expect(await painted(page, '.cells', '4F81BD')).toBeGreaterThan(1000);
  await expect(pill(page)).toContainText('100%');

  // 끌어서 고르면 아래에 합계가 나온다.
  const [from, to] = [await spot(page, 230, 75), await spot(page, 230, 115)];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(pill(page)).toContainText('개수 3');
  await expect(pill(page)).toContainText('합계 4,480,000');
  expect(await copied(page)).toBe('1,250,000\r\n830,000\r\n2,400,000');
  // 화살표는 칸을 옮기고, 처음 누른 Esc는 고른 칸을 놓기만 한다.
  await page.keyboard.press('ArrowLeft');
  expect(await copied(page)).toBe('2024-03-02');
  await page.keyboard.press('Shift+ArrowDown');
  expect(await copied(page)).toBe('2024-03-02\r\n2025-11-20');
  await page.keyboard.press('Escape');
  await expect(pill(page)).not.toContainText('개수');
  expect(await copied(page, ['Control+a', 'Control+c'])).toContain('모두\t\t4,480,000');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+PageDown');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.book-view')).not.toHaveAttribute('aria-busy');
  await page.keyboard.press('End');
  await page.keyboard.press('Control+PageUp');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');

  // 화살표로 다음 파일에 갔다가 돌아와도 보던 시트다.
  await tabs.nth(1).click();
  await expect(page.locator('.book-view')).not.toHaveAttribute('aria-busy');
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('메모');
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.cells canvas').first()).toBeVisible();
});

test('엑셀에서 찾으면 다른 시트에 있는 것까지 이어서 간다', async ({ app }) => {
  app.files({ 'A/매출.xlsx': xlsx({ 매출: SHOPS, 계산용: { rows: [['제주']], hidden: true }, '주문 목록': ORDERS }) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '매출.xlsx');
  const tabs = page.getByRole('tablist', { name: '시트' }).getByRole('tab');
  const now = page.locator('.cells-found [data-now]');

  await search(page, '제주');
  await expect(found(page)).toHaveText('1/4');
  await expect(now).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(found(page)).toHaveText('2/4');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(now).toBeInViewport();
  await page.keyboard.press('Shift+Enter');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(now).toBeInViewport();
  // 서식이 붙어 보이는 대로 찾는다.
  await search(page, '2025-11');
  await expect(found(page)).toHaveText('1/1');
  await search(page, '없는 말');
  await expect(found(page)).toHaveText('없음');
  await page.keyboard.press('Escape');
  await expect(page.locator('.cells-found i')).toHaveCount(0);
});

test('엑셀의 날짜, 시각, 돈은 한국어 엑셀과 같은 모습이다', async ({ app }) => {
  // 2026년 3월 2일 월요일 오후 1시 30분 43초
  const moment = day('2026-03-02') + 0.563;
  const looks: [code: string | number, value: number, look: string][] = [
    [14, moment, '2026-03-02'], [22, moment, '2026-03-02 13:30'], [31, moment, '2026년 03월 02일'], [16, moment, '02-Mar'],
    ['yyyy-mm-dd(aaa)', moment, '2026-03-02(월)'], ['m"월" d"일" aaaa', moment, '3월 2일 월요일'],
    ['h"시" mm"분"', moment, '13시 30분'], ['[$-412]AM/PM\\ h"시"\\ m"분";@', moment, '오후 1시 30분'], ['mm"분" ss"초"', moment, '30분 43초'], ['h:mm AM/PM', moment, '1:30 PM'],
    ['[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy', moment, '2026년 3월 2일 월요일'], ['[$-F400]h:mm:ss\\ AM/PM', moment, '오후 1:30:43'],
    [38, -1250, '-1,250'], [42, 1250, '₩ 1,250'], ['_-* #,##0_-;-* #,##0_-;_-* "-"_-;_-@_-', 1250, '1,250'], ['#,##0"원"', 1250, '1,250원'],
  ];
  app.files({ 'A/서식.xlsx': xlsx({ 서식: { rows: looks.map(([code, value]) => [{ value, code }]), widths: [40] } }) });
  await app.start();
  await app.go(app.path('A'));
  await look(app, '서식.xlsx');
  expect((await copied(app.page, ['Control+a', 'Control+c'])).split('\r\n')).toEqual(looks.map(([, , text]) => text));
});

test('이진 엑셀 파일은 시트마다 값을 표로 보여 준다', async ({ app }) => {
  app.files({ 'A/매출.xlsb': old('sales.xlsb') });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '매출.xlsb');
  await expect(shown(page)).toContainText('모양은 보여 줄 수 없어 값만 보입니다');
  await expect(page.getByRole('tablist', { name: '시트' }).getByRole('tab')).toHaveText(['매출', '메모']);
});
