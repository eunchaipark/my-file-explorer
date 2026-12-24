import { mkdirSync } from 'node:fs';
import { expect, test } from './app';

test('경로를 적어 열고, 이어질 폴더를 알려 주고, 없는 곳은 알린다', async ({ app }) => {
  app.files({ 'Work/자료실/깊은/': '', 'Work/자료/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('Work'));
  await page.keyboard.press('Control+l');
  const input = page.getByLabel('경로 입력');
  await input.fill(app.path('Work/자'));
  await expect(page.locator('.suggest button')).toHaveCount(2);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(app.row('깊은')).toBeVisible();

  await page.keyboard.press('Alt+d');
  await input.fill(app.path('없는 곳'));
  await input.press('Enter');
  await expect(page.locator('.suggest [role="alert"]')).toBeVisible();
  await input.press('Escape');
  await expect(app.row('깊은')).toBeVisible();

  await page.locator('.crumbs button', { hasText: 'Work' }).click();
  await expect(app.row('자료실')).toBeVisible();
});

test('찾기는 치는 즉시 거르고, Enter를 누르면 하위 폴더까지 찾는다', async ({ app }) => {
  app.files({
    '가/보고서.txt': '', '가/사진.png': '', '가/속/작년 보고서.txt': '', '가/속/더/보고서 원본.txt': '',
    // macOS에서 온 풀어쓴 이름
    [`가/${'한글 문서.txt'.normalize('NFD')}`]: '',
  });
  await app.start();
  const { page } = app;
  await app.go(app.path('가'));
  await page.keyboard.press('Control+f');
  const input = page.locator('.search input');
  await input.fill('한글');
  await expect.poll(() => app.names()).toEqual(['한글 문서.txt']);
  await input.fill('보고');
  await expect.poll(() => app.names()).toEqual(['보고서.txt']);
  await input.press('Enter');
  await expect.poll(async () => (await app.names()).sort()).toEqual(['보고서 원본.txt', '보고서.txt', '작년 보고서.txt'].sort());
  await expect(page.locator('.status')).toContainText('3개 찾음');

  await input.fill('zzz');
  await expect(page.locator('.empty')).toContainText('일치하는 항목이 없습니다');
  await page.locator('.empty').getByRole('button', { name: '검색 지우기' }).click();
  await expect.poll(async () => (await app.names()).length).toBe(4);
});

test('보기, 정렬, 묶기, 열은 폴더마다 기억한다', async ({ app }) => {
  app.files({ 'A/큰.txt': 5000, 'A/작은.txt': 10, 'A/중간.png': 900, 'A/폴더/': '', 'B/나.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  // 크기와 날짜는 처음 누르면 큰 것과 최근 것이 먼저다.
  await page.locator('.columns').getByRole('button', { name: '크기' }).click();
  await expect.poll(() => app.names()).toEqual(['폴더', '큰.txt', '중간.png', '작은.txt']);
  await page.locator('.columns').getByRole('button', { name: '크기' }).click();
  await expect.poll(() => app.names()).toEqual(['폴더', '작은.txt', '중간.png', '큰.txt']);

  await page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 500 } });
  await app.menu('묶어 보기').hover();
  await page.locator('.menu').last().locator('.menu-item', { hasText: '종류' }).click();
  await expect(page.locator('.group').first()).toBeVisible();
  await expect.poll(async () => (await page.locator('.group').allTextContents()).length).toBeGreaterThan(2);

  await page.keyboard.press('Control+Shift+2');
  await expect(page.locator('.list')).toHaveAttribute('data-mode', 'large');
  await app.go(app.path('B'));
  await expect(page.locator('.list')).toHaveAttribute('data-mode', 'details');
  await app.restart();
  await app.go(app.path('A'));
  await expect(app.page.locator('.list')).toHaveAttribute('data-mode', 'large');
});

test('같은 폴더도 탭마다 다르게 정렬해 보고, 다시 켜도 그대로다', async ({ app }) => {
  app.files({ 'A/가.txt': 10, 'A/나.txt': 3000, 'B/다.txt': '' });
  await app.start();
  const { page } = app;
  const bySize = () => page.locator('.columns').getByRole('button', { name: '크기' }).click();
  await app.go(app.path('A'));
  await page.keyboard.press('Control+t');
  await app.go(app.path('A'));
  await bySize();
  await expect.poll(() => app.names()).toEqual(['나.txt', '가.txt']);
  await page.keyboard.press('Control+1');
  await expect.poll(() => app.names()).toEqual(['가.txt', '나.txt']);
  await app.restart();
  await expect.poll(() => app.names()).toEqual(['가.txt', '나.txt']);
  await app.page.keyboard.press('Control+2');
  await expect.poll(() => app.names()).toEqual(['나.txt', '가.txt']);

  // 새로 열면 마지막에 정한 순서다. 모든 폴더에 같은 보기를 쓰면 탭에 적어 둔 것도 바뀐다.
  await app.page.keyboard.press('Control+t');
  await app.go(app.path('A'));
  await expect.poll(() => app.names()).toEqual(['나.txt', '가.txt']);
  await app.page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 500 } });
  await app.menu('보기').hover();
  await app.menu('모든 폴더에 이 보기 쓰기').click();
  await app.page.keyboard.press('Control+1');
  await expect.poll(() => app.names()).toEqual(['나.txt', '가.txt']);
});

test('열 너비를 끌어 바꾸고 열을 숨긴다', async ({ app }) => {
  app.files({ 'A/가.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const kind = page.locator('.column', { hasText: '종류' });
  const before = (await kind.boundingBox())!;
  await page.mouse.move(before.x - 4, before.y + 14);
  await page.mouse.down();
  await page.mouse.move(before.x - 64, before.y + 14, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await kind.boundingBox())!.width - before.width)).toBe(60);

  await page.locator('.columns').click({ button: 'right' });
  await app.menu('만든 날짜').click();
  await expect(page.locator('.column', { hasText: '만든 날짜' })).toBeVisible();
});

test('숨긴 항목과 확장자, 확인란을 켜고 끈다', async ({ app }) => {
  app.files({ 'A/.숨김': '', 'A/가.txt': '', 'A/나.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await expect.poll(() => app.names()).toEqual(['가.txt', '나.txt']);
  await page.getByRole('button', { name: '더보기' }).click();
  await app.menu('설정').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: '숨긴 항목 보기' }).click();
  await expect.poll(async () => (await app.names()).length).toBe(3);
  await dialog.getByRole('checkbox', { name: '파일 확장자 보기' }).click();
  await expect.poll(async () => (await app.names()).slice(-2)).toEqual(['가', '나']);
  await dialog.getByRole('checkbox', { name: '선택 확인란' }).click();
  await dialog.getByRole('checkbox', { name: '한 번 눌러 열기' }).click();
  await dialog.getByRole('button', { name: '닫기' }).click();
  await app.row('가').locator('[data-check]').click();
  await app.row('나').locator('[data-check]').click();
  await expect.poll(() => app.selected()).toEqual(['가', '나']);

  await page.getByRole('button', { name: '더보기' }).click();
  await app.menu('설정').click();
  await dialog.getByRole('button', { name: '기본값으로 되돌리기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '되돌리기', exact: true }).click();
  await expect.poll(() => app.names()).toEqual(['가.txt', '나.txt']);
});

test('사이드바에서 폴더를 펼쳐 내려간다', async ({ app }) => {
  app.files({ 'Documents/회사/계약/올해/': '', 'Documents/개인/': '' });
  await app.start();
  await app.side('문서').hover();
  await app.side('문서').getByRole('button', { name: '펼치기' }).click();
  await expect(app.side('회사')).toBeVisible();
  await app.side('회사').hover();
  await app.side('회사').getByRole('button', { name: '펼치기' }).click();
  await app.side('계약').click();
  await expect(app.row('올해')).toBeVisible();
  await expect(app.side('계약')).toHaveAttribute('aria-current', 'page');
  mkdirSync(app.path('Documents/회사/새로 생김'));
  await expect(app.side('새로 생김')).toBeVisible();
});

test('오른쪽 패널은 고른 것이 있을 때만 나오고, 저장 공간은 버튼을 누를 때만 보인다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'A/다.txt': '다' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const open = page.locator('.shell[data-panel]');
  const title = page.locator('.panel h2');
  const shown = page.locator('.panel h3');
  const button = page.getByRole('button', { name: '오른쪽 패널', exact: true });
  await expect(open).toHaveCount(0);
  await app.row('가.txt').click();
  await expect(open).toHaveCount(1);
  await expect(shown).toHaveText('가.txt');
  // 여러 개를 고르는 동안에는 자리를 지킨다.
  await app.row('나.txt').click({ modifiers: ['Control'] });
  await expect(shown).toHaveText('나.txt');
  await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);

  await button.click();
  await expect(open).toHaveCount(1);
  await expect(title).toHaveText('저장 공간');
  await app.row('다.txt').click();
  await expect(shown).toHaveText('다.txt');
  await page.keyboard.press('Escape');
  await expect(open).toHaveCount(0);

  // 고른 채로 접으면 다음에 고를 때도 나오지 않는다. 다시 켜도 그렇다.
  await app.row('가.txt').click();
  await expect(open).toHaveCount(1);
  await button.click();
  await expect(open).toHaveCount(0);
  await app.restart();
  const again = app.page;
  await app.row('나.txt').click();
  await again.waitForTimeout(700);
  await expect(again.locator('.shell[data-panel]')).toHaveCount(0);
  await again.getByRole('button', { name: '오른쪽 패널', exact: true }).click();
  await expect(again.locator('.shell[data-panel] .panel h3')).toHaveText('나.txt');
});

test('옆 메뉴를 옮겨 다녀도 비는 틈이 없고, 메뉴가 떠 있는 동안에는 패널이 움직이지 않는다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const menus = page.locator('.menu');
  const box = (await page.locator('.pane-body').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await app.menu('보기').hover();
  await expect(menus).toHaveCount(2);
  await page.evaluate(() => {
    const seen: number[] = ((window as unknown as { __menus: number[] }).__menus = []);
    const look = () => {
      seen.push(document.querySelectorAll('.menu').length);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  for (const [name, inside] of [['정렬', '가나다 거꾸로'], ['묶어 보기', '묶지 않음'], ['보기', '간단히 보기']] as const) {
    await app.menu(name).hover();
    await expect(menus.last()).toContainText(inside);
  }
  const seen = await page.evaluate(() => (window as unknown as { __menus: number[] }).__menus);
  expect(Math.min(...seen), '옆 메뉴가 없는 장면이 없어야 한다').toBe(2);

  // 옆 메뉴의 아래쪽으로 비스듬히 가는 동안에는 다른 항목을 지나도 바뀌지 않고, 가다가 멈추면 멈춘 데의 것이 나온다.
  const at = async (name: string) => (await app.menu(name).boundingBox())!;
  const [start, over, end] = [await at('보기'), await at('정렬'), await at('모든 폴더에 이 보기 쓰기')];
  const from = { x: start.x + start.width - 60, y: start.y + start.height - 4 };
  const to = { x: end.x + 30, y: end.y + end.height / 2 };
  const slide = async (share: number) => {
    await page.mouse.move(from.x, from.y);
    await expect(menus.last()).toContainText('간단히 보기');
    for (let step = share / 12; step <= share; step += share / 12) await page.mouse.move(from.x + (to.x - from.x) * step, from.y + (to.y - from.y) * step);
  };
  await slide(1);
  await page.waitForTimeout(400);
  await expect(menus.last()).toContainText('간단히 보기');
  // `정렬` 위에서 멈춘다.
  await slide((over.y + over.height / 2 - from.y) / (to.y - from.y));
  await expect(menus.last()).toContainText('가나다 거꾸로');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(menus).toHaveCount(0);

  const panel = page.locator('.shell[data-panel]');
  await app.row('가.txt').click({ button: 'right' });
  await expect(menus.first()).toBeVisible();
  await page.waitForTimeout(700);
  await expect(panel).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(1);
});

test('두 번 누르는 사이에 패널이 나와 자리가 바뀌어도 처음 누른 것을 연다', async ({ app }) => {
  app.files(Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`A/${String(i).padStart(2, '0')}/속.txt`, ''])));
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await page.getByRole('button', { name: '아이콘으로 보기' }).click();
  await app.settled();
  // 넓은 창의 오른쪽 끝에 있어서, 패널이 나오면 다음 줄로 밀려나는 것
  const [index, x, y] = await page.locator('.row').evaluateAll((rows) => {
    const top = rows[0]!.getBoundingClientRect().top;
    const line = rows.filter((row) => row.getBoundingClientRect().top === top);
    const box = line.at(-1)!.getBoundingClientRect();
    return [line.length - 1, box.x + box.width / 2, box.y + 40] as const;
  });
  await page.mouse.click(x, y);
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(page.locator('.tab')).toHaveText(String(index).padStart(2, '0'));
});

test('Windows의 애니메이션 설정이 꺼져 있어도 움직이고, 앱의 설정에서 끌 수 있다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'B/': '' });
  await app.start();
  const { page } = app;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await app.go(app.path('A'));
  const menu = page.locator('.menu');
  await app.row('가.txt').click({ button: 'right' });
  await expect(menu).toHaveCSS('animation-duration', '0.2s');
  await page.keyboard.press('Escape');
  await expect(page.locator('.stage')).toHaveCount(1);

  await page.getByRole('button', { name: '더보기' }).first().click();
  await app.menu('설정').click();
  await page.getByRole('checkbox', { name: '부드럽게 움직이기' }).click();
  await expect(page.locator('html[data-still]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await app.restart();
  const again = app.page;
  await app.row('가.txt').click({ button: 'right' });
  await expect(again.locator('.menu')).toHaveCSS('animation-duration', '0s');
  await again.keyboard.press('Escape');
  await expect(again.locator('.menu')).toHaveCount(0);
  await app.go(app.path('B'));
  await again.locator('.side-section > button').first().click();
  await expect(app.side('다운로드')).toHaveCount(0);
  expect(await again.evaluate(() => document.getAnimations().filter((animation) => Number(animation.effect!.getComputedTiming().duration) > 0).length)).toBe(0);
  await expect(again.locator('.stage')).toHaveCount(0);
});

test('폴더 크기는 누를 때만 계산한다', async ({ app }) => {
  app.files({ 'A/사진/1.bin': 3 << 20, 'A/사진/속/2.bin': 2 << 20 });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('사진').click();
  const panel = page.locator('.panel');
  await expect(panel).toContainText('사진');
  await panel.getByRole('button', { name: '크기 계산' }).click();
  await expect(panel).toContainText('5MB');
});

test('홈에서 최근 파일을 보고, 기록을 뺀다', async ({ app }) => {
  app.files({ 'Documents/보고서.docx': '1', 'Documents/사진.png': '1', 'Downloads/노래.mp3': '1' });
  await app.start();
  const { page } = app;
  const recent = page.locator('.recent');
  await expect(recent).toHaveCount(3);
  await page.getByRole('button', { name: '이미지' }).click();
  await expect(recent).toHaveCount(1);
  await expect(recent).toContainText('사진.png');
  await page.getByRole('button', { name: '전체', exact: true }).click();
  await recent.filter({ hasText: '노래.mp3' }).click({ button: 'right' });
  await app.menu('최근 파일에서 빼기').click();
  await expect(recent).toHaveCount(2);
  expect(app.has('Downloads/노래.mp3')).toBe(true);
});
