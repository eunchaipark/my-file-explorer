import type { Page } from '@playwright/test';
import { rmSync, writeFileSync } from 'node:fs';
import { expect, test, type App } from './app';
import { pdf, png, video, wav, zip } from './made';
import { LONGS, PHOTOS } from './sample';
import { at, calls, open, row } from './windows';

/** 지금 보이는 것. 사라지는 중인 앞의 것은 빼고 본다. */
const shown = (page: Page) => page.locator('.preview .stage-view').first().locator('> .take[data-on]:not([data-wait])');
const facts = (page: Page) => shown(page).locator('.facts').first();
const title = (page: Page) => page.locator('.preview .crumbs h1');
const found = (page: Page) => page.locator('.found small');
const scroller = (page: Page, name: string) => page.locator(name).evaluate((box) => Math.round(box.scrollTop));

/** 목록에서 골라 스페이스바로 크게 연다. 다 열릴 때까지 기다린다. */
async function look(app: App, name: string) {
  await app.row(name).click();
  await app.page.keyboard.press('Space');
  await expect(title(app.page)).toHaveText(name);
  await expect(shown(app.page)).toBeVisible();
}

async function search(page: Page, text: string) {
  await page.keyboard.press('Control+f');
  await page.keyboard.type(text);
}

/** 고른 것을 복사하고, 복사된 글을 돌려준다. */
async function copied(page: Page, keys = ['Control+c']) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText(''));
  for (const key of keys) await page.keyboard.press(key);
  const read = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(read).not.toBe('');
  return read();
}

test('스페이스바로 크게 열고, 닫으면 보던 목록의 그 자리로 돌아온다', async ({ app }) => {
  app.files(Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`A/메모 ${String(i + 1).padStart(3, '0')}.txt`, `${i + 1}번째 메모`])));
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('메모 001.txt').click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('PageDown');
  const [name] = await app.selected();
  const at = await scroller(page, '.list .scroller');
  expect(at).toBeGreaterThan(500);

  for (const close of ['Space', 'Escape', 'Backspace', 'Alt+ArrowLeft']) {
    await page.keyboard.press('Space');
    await expect(shown(page)).toContainText(`${Number(/\d+/.exec(name!)![0])}번째 메모`);
    await page.keyboard.press(close);
    await expect(page.locator('.preview')).toHaveCount(0);
    expect(await app.selected()).toEqual([name]);
    expect(await scroller(page, '.list .scroller')).toBe(at);
  }
  // 다시 목록에서 화살표를 쓸 수 있다.
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await app.selected())[0]).not.toBe(name);

  await page.keyboard.press('Space');
  await expect(page.locator('.preview')).toBeVisible();
  await page.getByRole('button', { name: '목록으로', exact: true }).click();
  await expect(page.locator('.preview')).toHaveCount(0);
});

test('화살표로 앞뒤 파일을 넘기고, 폴더는 건너뛴다', async ({ app }) => {
  app.files({ 'A/폴더/': '', 'A/가.txt': '가나다', 'A/나.png': png(40, 30), 'A/다.xlsx': 'x', 'A/라.txt': '라마바' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '가.txt');
  await page.keyboard.press('ArrowLeft');
  await expect(title(page)).toHaveText('가.txt');
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('나.png');
  await expect(shown(page).locator('img')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.preview')).toContainText('미리보기를 지원하지 않는 형식입니다');
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('라마바');
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('라.txt');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.preview')).toContainText('미리보기를 지원하지 않는 형식입니다');
  await page.keyboard.press('Space');
  await expect.poll(() => app.selected()).toEqual(['다.xlsx']);
});

test('폴더에서 스페이스바는 고르기만 하고, 빠르게 넘겨도 마지막 것만 연다', async ({ app }) => {
  app.files({ 'A/폴더/': '', ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`A/${String(i + 10)}.txt`, `글 ${i + 10}`])) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('폴더').click();
  await page.keyboard.press('Space');
  await expect(page.locator('.preview')).toHaveCount(0);

  await look(app, '10.txt');
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('글 35');
  const read = await page.evaluate(() => (window as never as { __calls: { cmd: string }[] }).__calls.filter(({ cmd }) => cmd === 'preview_file').length);
  expect(read).toBeLessThan(12);
});

test('그림을 화면에 맞추고, 확대하고, 끌어서 옮긴다', async ({ app }) => {
  app.files({ 'A/바다.png': png(1600, 1000), 'A/작은 그림.png': png(80, 60) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '바다.png');
  await expect(facts(page)).toHaveText('1600 × 1000');
  const image = shown(page).locator('img');
  const frame = (await page.locator('.preview .picture').boundingBox())!;
  await app.settled();
  const box = async () => (await image.boundingBox())!;
  const fitted = await box();
  expect(fitted.width).toBeLessThanOrEqual(frame.width);
  expect(fitted.height).toBeLessThanOrEqual(frame.height);
  expect(fitted.width / fitted.height).toBeCloseTo(1.6, 1);

  await page.keyboard.press('Equal');
  await page.keyboard.press('Equal');
  await page.keyboard.press('Equal');
  await expect(page.locator('.pill')).toContainText('%');
  await app.settled();
  const large = await box();
  expect(large.width).toBeGreaterThan(frame.width);
  await page.mouse.move(frame.x + 300, frame.y + 200);
  await page.mouse.down();
  await page.mouse.move(frame.x + 260, frame.y + 180, { steps: 4 });
  await page.mouse.up();
  const moved = await box();
  expect(Math.round(moved.x - large.x)).toBe(-40);
  expect(Math.round(moved.y - large.y)).toBe(-20);

  await page.keyboard.press('Control+0');
  await expect(page.locator('.pill')).toContainText('화면에 맞춤');
  // 작은 그림은 억지로 키우지 않는다.
  await page.keyboard.press('ArrowRight');
  await expect(facts(page)).toHaveText('80 × 60');
  await app.settled();
  expect(Math.round((await box()).width)).toBe(80);
});

test('글자를 적은 방식을 알아내고, 찾고, 복사한다', async ({ app }) => {
  // ‘제주 바다’와, CP949에만 있는 글자 ‘똠’
  const line = [0xc1, 0xa6, 0xc1, 0xd6, 0x20, 0xb9, 0xd9, 0xb4, 0xd9, 0x20, 0x8c, 0x63, 0x0d, 0x0a];
  app.files({ 'A/옛 메모.txt': new Uint8Array([...line, ...line, ...line]), 'A/코드.js': "// 바다\nalert('실행되면 안 된다');\n" });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '옛 메모.txt');
  await expect(shown(page)).toContainText('제주 바다 똠');
  await expect(facts(page)).toContainText('한국어 (EUC-KR)');
  await facts(page).getByRole('button', { name: /글자를 읽는 방식/ }).click();
  await app.menu('UTF-8').click();
  await expect(shown(page)).not.toContainText('제주');
  await facts(page).getByRole('button', { name: /글자를 읽는 방식/ }).click();
  await app.menu('한국어').click();
  await expect(shown(page)).toContainText('제주 바다 똠');

  await search(page, '바다');
  await expect(found(page)).toHaveText('1/3');
  await page.keyboard.press('Enter');
  await expect(found(page)).toHaveText('2/3');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await expect(found(page)).toHaveText('3/3');
  await expect(page.locator('.hit')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(page.locator('.hit')).toHaveCount(0);
  await expect(page.locator('.preview')).toBeVisible();
  expect(await copied(page, ['Control+a', 'Control+c'])).toContain('제주 바다 똠\n제주 바다 똠');

  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('실행되면 안 된다');
  await expect(shown(page).locator('.code-quiet')).toHaveText('// 바다');
});

test('CSV를 표로 보고, 정렬하고, 더하고, 복사한다', async ({ app }) => {
  const rows = Array.from({ length: 3000 }, (_, i) => `손님 ${i + 1},0${6000 + (i % 900)},${(i * 37) % 1000},"서울, 마포"`);
  app.files({ 'A/주문.csv': `\uFEFF이름,우편번호,금액,주소\n${rows.join('\n')}\n` });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '주문.csv');
  await expect(facts(page)).toContainText('3,000행 × 4열');
  await expect(facts(page)).toContainText('쉼표로 구분');
  const cell = (row: number, column: number) => page.locator(`.sheet-row[aria-rowindex="${row + 2}"] .sheet-cell`).nth(column);
  await expect(cell(0, 1)).toHaveText('06000');
  await expect(cell(0, 3)).toHaveText('서울, 마포');

  const heading = page.getByRole('columnheader', { name: '금액' });
  await heading.click();
  await expect(cell(0, 2)).toHaveText('0');
  await expect(cell(3, 2)).toHaveText('1');
  await heading.click();
  await expect(cell(0, 2)).toHaveText('999');
  await heading.click();
  await expect(cell(1, 2)).toHaveText('37');

  // 끌어서 고르면 아래에 합계가 나온다.
  const [from, to] = [(await cell(0, 2).boundingBox())!, (await cell(2, 2).boundingBox())!];
  await page.mouse.move(from.x + 10, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 12, to.y + 12, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.pill')).toContainText('개수 3');
  await expect(page.locator('.pill')).toContainText('합계 111');
  await expect(page.locator('.pill')).toContainText('평균 37');
  expect(await copied(page)).toBe('0\r\n37\r\n74');
  // 첫 Esc는 고른 칸을 놓고, 다음 Esc가 닫는다.
  await page.keyboard.press('Escape');
  await expect(page.locator('.pill')).toHaveCount(0);

  await page.keyboard.press('End');
  await expect(cell(2999, 0)).toHaveText('손님 3000');
  await search(page, '손님 1500');
  await expect(found(page)).toHaveText('1/1');
  await expect(cell(1499, 0)).toBeVisible();
  await page.keyboard.press('Escape');

  await facts(page).getByRole('button', { name: /첫 줄이 제목인지/ }).click();
  await expect(facts(page)).toContainText('3,001행 × 4열');
  await page.getByRole('button', { name: '원문', exact: true }).click();
  await expect(page.locator('.preview .cm-content')).toContainText('이름,우편번호,금액,주소');
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);
});

test('마크다운을 꾸며서 보여 주고, 스크립트와 바깥 그림은 막는다', async ({ app }) => {
  app.files({
    'A/그림/바다.png': png(60, 40),
    'A/소개.md': '# 제주 여행\n\n**가족과** 함께 [일정표](일정.xlsx)와 [홈페이지](https://example.com/jeju)를 본다.\n\n- [x] 표 사기\n- [ ] 짐 싸기\n\n'
      + '![바다](그림/바다.png) ![바깥](https://example.com/tracker.png)\n\n<script>window.bad = 1</script><img src="x" onerror="window.bad = 2">\n\n'
      + `${'본문입니다.\n\n'.repeat(80)}## 마지막 장\n\n끝`,
    'A/일정.xlsx': 'x',
  });
  await app.start();
  const { page } = app;
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).host));
  await app.go(app.path('A'));
  await look(app, '소개.md');
  const article = shown(page).locator('article');
  await expect(article.locator('h1')).toHaveText('제주 여행');
  await expect(article.locator('strong')).toHaveText('가족과');
  await expect.poll(() => article.locator('img').evaluateAll((all) => all.filter((image) => (image as HTMLImageElement).naturalWidth === 60).length)).toBe(1);
  await expect(article).toContainText('바깥');
  expect(await page.evaluate(() => (window as never as { bad?: number }).bad)).toBeUndefined();

  // 링크는 바로 가지 않고 무엇을 할지 묻는다.
  await article.getByText('홈페이지').click();
  await expect(app.menu('브라우저로 열기')).toBeVisible();
  await page.keyboard.press('Escape');
  await article.getByText('일정표').click();
  await app.menu('파일이 있는 폴더 열기').click();
  await expect.poll(() => app.selected()).toEqual(['일정.xlsx']);

  await look(app, '소개.md');
  await search(page, '마지막 장');
  await expect(found(page)).toHaveText('1/1');
  await expect(article.locator('h2')).toBeInViewport();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '원문', exact: true }).click();
  await expect(page.locator('.preview .cm-content')).toContainText('# 제주 여행');
  expect(asked.filter((host) => !['localhost:1420', 'preview.localhost'].includes(host))).toEqual([]);
});

test('PDF의 쪽을 넘기고, 목차와 축소판으로 가고, 찾고, 복사한다', async ({ app }) => {
  const pages = Array.from({ length: 30 }, (_, i) => `${i + 1}번째 쪽입니다\n제주 여행`);
  app.files({ 'A/일정.pdf': pdf([...pages, '동백꽃을 본 곳'], { outline: [['첫날', 0], ['동백꽃', 30]] }) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '일정.pdf');
  const pill = page.locator('.pill');
  const number = pill.getByLabel('쪽 번호');
  await expect(pill).toContainText('/ 31');
  await expect(page.locator('.paper canvas').first()).toBeVisible();
  // 글꼴이 들어 있지 않은 문서라, 다른 글꼴로 보여 준다고 한 번 알린다.
  await expect(app.toast()).toContainText('모양이 다를 수 있습니다');
  await expect(page.locator('.paper[aria-label="1쪽"] .textLayer')).toContainText('1번째 쪽입니다');

  await pill.getByRole('button', { name: '다음 쪽' }).click();
  await expect(number).toHaveValue('2');
  await number.click();
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect(number).toHaveValue('20');
  await expect(page.locator('.paper[aria-label="20쪽"] canvas')).toBeVisible();
  // 멀리 있는 쪽은 그려 두지 않는다.
  expect(await page.locator('.paper').count()).toBeLessThan(8);

  await search(page, '동백꽃을 본');
  await expect(found(page)).toHaveText('1/1');
  await expect(number).toHaveValue('31');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await expect(number).toHaveValue('1');

  await pill.getByRole('button', { name: '축소판 펴기' }).click();
  await expect(page.locator('.thumb canvas').first()).toBeVisible();
  await page.locator('.thumb').nth(3).click();
  await expect(number).toHaveValue('4');
  await expect(page.locator('.thumb[aria-current]')).toHaveAttribute('aria-label', '4쪽');
  await page.getByRole('button', { name: '목차' }).click();
  await page.locator('.outline').filter({ hasText: '동백꽃' }).click();
  await expect(number).toHaveValue('31');

  await page.keyboard.press('Control+Minus');
  await expect(pill).toContainText('%');
  await expect(number).toHaveValue('31');
  await page.keyboard.press('Control+0');
  await expect(pill).toContainText('너비에 맞춤');
  const text = await copied(page, ['Control+a', 'Control+c']);
  expect(text).toContain('1번째 쪽입니다');
  expect(text).toContain('동백꽃을 본 곳');

  // 닫았다가 다시 열면 보던 쪽이다.
  await page.keyboard.press('Space');
  await expect(page.locator('.preview')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(number).toHaveValue('31');
  await pill.getByRole('button', { name: '축소판 접기' }).click();
});

test('열 수 없는 문서는 까닭을 말하고, 다음 파일로 넘어갈 수 있다', async ({ app }) => {
  app.files({
    'A/1 암호.pdf': pdf(['비밀'], { locked: true }), 'A/2 깨짐.pdf': pdf(['깨짐']).subarray(0, 300), 'A/3 빈 것.pdf': '',
    'A/4 깨짐.png': 'x', 'A/5 깨짐.zip': 'PK', 'A/6 모름.dat2': new Uint8Array([1, 0, 2, 0, 0, 3]), 'A/7 빈 글.txt': '', 'A/8 글.txt': '끝',
  });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('1 암호.pdf').click();
  await page.keyboard.press('Space');
  const said = page.locator('.preview [role="alert"]');
  for (const text of ['암호가 걸린 문서입니다', '파일을 읽을 수 없습니다', '파일을 읽을 수 없습니다', '파일을 읽을 수 없습니다', '파일을 읽을 수 없습니다', '미리보기를 지원하지 않는 형식입니다']) {
    await expect(said).toContainText(text);
    await expect(said.getByRole('button', { name: '원래 프로그램으로 열기' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
  }
  await expect(title(page)).toHaveText('7 빈 글.txt');
  await expect(said).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('끝');
  // 브라우저가 스스로 적는 기록은 앱의 오류가 아니다.
  app.problems = app.problems.filter((text) => !text.includes('Failed to load resource'));
});

test('압축 파일에 든 것을 보여 준다', async ({ app }) => {
  app.files({ 'A/묶음.zip': zip({ '사진/바다.jpg': 'x'.repeat(2000), '사진/오름.jpg': 'x', '읽어보기.txt': '안녕' }) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '묶음.zip');
  await expect(facts(page)).toHaveText('파일 3개 · 풀면 2KB');
  await expect(page.locator('.zip-row')).toHaveCount(4);
  await expect(page.locator('.zip-row').first()).toContainText('사진');
  await search(page, '오름');
  await expect(found(page)).toHaveText('1/1');
  await expect(page.locator('.zip-row[data-mark="now"]')).toContainText('오름.jpg');
});

test('영상과 소리를 재생하고, 넘기거나 닫으면 멈춘다', async ({ app }) => {
  app.files({ 'A/1 산책.webm': video(), 'A/2 연주.wav': wav(65), 'A/3 깨짐.mp4': 'x' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '1 산책.webm');
  await expect(facts(page)).toHaveText('160 × 90 · 0:03');
  const media = page.locator('.preview video, .preview audio');
  const state = () => media.first().evaluate((one) => ({ paused: (one as HTMLMediaElement).paused, time: (one as HTMLMediaElement).currentTime }));
  expect((await state()).paused).toBe(true);
  await page.getByRole('button', { name: '재생', exact: true }).click();
  await expect.poll(async () => (await state()).time).toBeGreaterThan(0.2);
  await page.getByLabel('재생 위치').fill('2');
  await expect.poll(async () => (await state()).time).toBeGreaterThanOrEqual(2);
  // 막대를 만진 뒤에도 단축키가 그대로 된다.
  const played = await media.elementHandle();
  await page.getByLabel('재생 위치').press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);
  expect(await played!.evaluate((one) => (one as HTMLMediaElement).paused)).toBe(true);

  await look(app, '2 연주.wav');
  await expect(page.locator('.pill')).toContainText('0:00 / 1:05');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.preview')).toContainText('이 컴퓨터에서 재생할 수 없는 형식입니다');
});

test('보던 파일을 고치면 스스로 바뀌고, 지우면 알린다', async ({ app }) => {
  app.files({ 'A/가.txt': '처음 내용', 'A/나.txt': '다음 파일' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '가.txt');
  await expect(shown(page)).toContainText('처음 내용');
  writeFileSync(app.path('A/가.txt'), '고친 내용입니다');
  await expect(shown(page)).toContainText('고친 내용입니다');
  rmSync(app.path('A/가.txt'));
  await expect(page.locator('.preview')).toContainText('파일을 찾을 수 없습니다');
  await page.keyboard.press('ArrowRight');
  await expect(shown(page)).toContainText('다음 파일');
});

test('탭마다 보던 미리보기가 그대로 있다', async ({ app }) => {
  app.files({ 'A/가.txt': '가나다', 'B/나.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await look(app, '가.txt');
  await page.keyboard.press('Control+t');
  await expect(page.locator('.preview')).toHaveCount(0);
  await app.go(app.path('B'));
  await expect(app.row('나.txt')).toBeVisible();
  await page.keyboard.press('Control+Shift+Tab');
  await expect(shown(page)).toContainText('가나다');
  await page.keyboard.press('Space');
  await expect.poll(() => app.selected()).toEqual(['가.txt']);
});

test('오른쪽 패널에 첫 쪽이 보이고, 누르면 크게 열린다', async ({ app }) => {
  app.files({
    'A/계획.pdf': pdf(['제주 여행']), 'A/메모.txt': '제주에서 들를 곳', 'A/비용.csv': '날짜,금액\n10-18,12000\n', 'A/사진.png': png(80, 60),
    'A/소개.md': '# 제목\n\n본문', 'A/묶음.zip': zip({ '바다.jpg': '' }), 'A/산책.webm': video(), 'A/초대장.hwp': 'x', 'A/폴더/': '',
  });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const small = page.locator('.panel .small');
  const ready = small.locator('.small-take[data-look="ready"]').last();
  await app.row('메모.txt').click();
  await expect(ready).toContainText('제주에서 들를 곳');
  await app.row('비용.csv').click();
  await expect(ready.locator('td').nth(3)).toHaveText('12000');
  await app.row('소개.md').click();
  await expect(ready.locator('h1')).toHaveText('제목');
  await app.row('묶음.zip').click();
  await expect(ready).toContainText('바다.jpg');
  await app.row('사진.png').click();
  await expect(ready.locator('img')).toBeVisible();
  await app.row('산책.webm').click();
  await expect(ready.locator('video')).toBeVisible();
  await app.row('초대장.hwp').click();
  await expect(small.locator('.small-take[data-look="icon"]')).toHaveCount(1);
  await expect(ready).toHaveCount(0);
  await app.row('폴더').click();
  await expect(page.locator('.panel h3')).toHaveText('폴더');
  await expect(small.getByRole('button')).toHaveCount(0);
  await app.row('계획.pdf').click();
  await expect(ready.locator('canvas')).toBeVisible();

  await small.getByRole('button', { name: '크게 보기' }).click();
  await expect(title(page)).toHaveText('계획.pdf');
  await expect(shown(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);

  // 미리보기와 정보를 따로 끈다. 둘 다 끄면 패널이 접힌다.
  const info = page.locator('.panel dl');
  await page.keyboard.press('Alt+p');
  await expect(small).toHaveCount(0);
  await expect(info).toBeVisible();
  await page.keyboard.press('Alt+Shift+P');
  await expect(page.locator('.shell[data-panel]')).toHaveCount(0);
  await page.keyboard.press('Alt+p');
  await expect(small).toBeVisible();
  await expect(info).toBeVisible();
  for (const visible of [false, true]) {
    await page.locator('.panel h2').click({ button: 'right' });
    await app.menu('파일 정보').click();
    await expect(info).toBeVisible({ visible });
  }
});

test('큰 파일은 묻고 나서 읽고, 다른 컴퓨터의 것은 얼마나 내려받는지 알린다', async ({ page }) => {
  const { errors } = await open(page, at(LONGS));
  const small = page.locator('.panel .small');
  const view = page.locator('.preview');
  const read: string[] = [];
  page.on('request', (request) => void (request.url().startsWith('http://preview.') && read.push(request.url())));
  const LOAD = '미리보기 불러오기';
  await row(page, '큰 그림.png').click();
  await expect(small.getByRole('button', { name: LOAD })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(view).toContainText('이미지 · 60MB');
  await expect(view).toContainText('큰 파일이라 불러오는 데 시간이 걸릴 수 있습니다');
  expect(read).toEqual([]);
  await view.getByRole('button', { name: LOAD }).click();
  await expect(view.locator('.picture img')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view).toHaveCount(0);
  // 크게 본 것과 상관없이, 작은 것은 거기서 따로 묻는다.
  await small.getByRole('button', { name: LOAD }).click();
  await expect(small.locator('.small-take[data-look="ready"] img')).toBeVisible();
  await expect(small.getByRole('button', { name: LOAD })).toHaveCount(0);

  await page.keyboard.press('Control+l');
  await page.getByLabel('경로 입력').fill(PHOTOS);
  await page.keyboard.press('Enter');
  await row(page, '증조할머니 앨범.pdf').click();
  await page.keyboard.press('Space');
  await expect(view).toContainText('‘집 NAS’에서 44.1MB를 내려받아야 볼 수 있습니다');
  expect(await calls(page, 'preview_bytes')).toEqual([]);
  // 영상은 보는 만큼만 읽지만, 다른 컴퓨터의 큰 영상은 묻는다.
  await page.keyboard.press('Escape');
  await row(page, '가족 모임.mov').click();
  await page.keyboard.press('Space');
  await expect(view).toContainText('‘집 NAS’에서 652MB를 내려받아야 볼 수 있습니다');
  await view.getByRole('button', { name: LOAD }).click();
  await expect(view.locator('video')).toBeVisible();
  expect(errors).toEqual([]);
});
