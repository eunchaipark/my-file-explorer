/** 열어 둔 메뉴와 팝업은 다른 곳을 누르면 그 자리에서 닫힌다. */

import { rmSync } from 'node:fs';
import { expect, test, type App } from './app';
import { pdf, png } from './made';

/** 누르는 자리와, 그 안에서 어디쯤인지. 누름을 제 일에만 쓰는 손잡이와 눌러도 아무 일이 없는 막힌 버튼까지 든다. */
const SPOTS: Record<string, [selector: string, x?: number, y?: number]> = {
  '목록의 빈 곳': ['.scroller', 0.5, 0.75],
  '다른 파일': ['.row:last-of-type', 0.4],
  '열 너비의 손잡이': ['.column-grip'],
  '탭 줄의 빈 곳': ['.title-space'],
  '막힌 버튼': ['.toolbar .icon-button:disabled'],
  '왼쪽 경계선': ['.edge[data-side="left"]', 0.5, 0.9],
  '오른쪽 경계선': ['.edge[data-side="right"]', 0.5, 0.9],
  '오른쪽 패널의 글': ['.panel .info-kind'],
  '오른쪽 패널의 빈 곳': ['.panel', 0.5, 0.97],
  '상태 줄': ['.status', 0.3],
  '왼쪽 목록의 구역 이름': ['.side-section > button'],
};
const FLOATING = '.menu, .jump, .suggest';

/** 그 자리를 누른다. 떠 있는 것에 가려졌으면 누르지 않고 `false`를 돌려준다. */
async function press({ page }: App, [selector, x = 0.5, y = 0.5]: [string, number?, number?]): Promise<boolean> {
  const box = (await page.locator(selector).first().boundingBox())!;
  const at = [box.x + box.width * x, box.y + box.height * y] as const;
  if (await page.evaluate(([left, top, floating]) => document.elementFromPoint(left, top)?.closest(floating) != null, [...at, FLOATING] as const)) return false;
  await page.mouse.click(...at);
  return true;
}

const OPENERS: Record<string, (app: App) => Promise<void>> = {
  '파일의 메뉴': (app) => app.row('나.txt').click({ button: 'right' }),
  '옆 메뉴까지 연 메뉴': async (app) => {
    await app.row('나.txt').click({ button: 'right' });
    await app.menu('다른 폴더로').hover();
    await expect(app.page.getByRole('menu')).toHaveCount(2);
  },
  '더보기': (app) => app.page.getByRole('button', { name: '더보기' }).click(),
  '왼쪽 목록의 메뉴': (app) => app.side('다운로드').click({ button: 'right' }),
  '패널의 메뉴': (app) => app.page.locator('.panel .info-kind').click({ button: 'right' }),
  '보기 설정': (app) => app.page.getByRole('button', { name: '보기 설정' }).click(),
  '모아 둔 것': (app) => app.page.getByRole('button', { name: '모아 둔 것' }).click(),
  '이름으로 가기': (app) => app.page.keyboard.press('Control+k'),
  '경로를 적는 칸': async (app) => {
    await app.page.keyboard.press('Control+l');
    await app.page.getByLabel('경로 입력').fill(app.path('자'));
    await expect(app.page.locator('.suggest')).toBeVisible();
  },
};

for (const [name, open] of Object.entries(OPENERS)) {
  test(`${name}: 어디를 눌러도 닫힌다`, async ({ app }) => {
    app.files({ '자료/가.txt': '', '자료/나.txt': '', '자료/그림.png': png(300, 200), '자료/다.txt': '' });
    await app.start();
    const { page } = app;
    await app.go(app.path('자료'));
    await app.row('가.txt').click();
    await page.keyboard.press('Control+b');
    const floating = page.locator(FLOATING);
    const left: string[] = [];
    let pressed = 0;
    for (const [where, spot] of Object.entries(SPOTS)) {
      await app.row('그림.png').click();
      await expect(page.locator('.panel .info-kind')).toBeVisible();
      await app.settled();
      await open(app);
      await expect(floating.first()).toBeVisible();
      // 내려오는 중에 재면, 누를 때는 가려진 자리일 수 있다.
      await app.settled();
      if (await press(app, spot)) {
        pressed += 1;
        await expect(floating).toHaveCount(0, { timeout: 1000 }).catch(() => left.push(where));
      }
      if (await floating.count()) await page.keyboard.press('Escape');
    }
    expect(left, '눌러도 닫히지 않는 자리').toEqual([]);
    expect(pressed, '가려져서 누르지 못한 자리는 몇 없다').toBeGreaterThanOrEqual(Object.keys(SPOTS).length - 3);
  });
}

test('다른 곳을 눌러 닫으면 누른 것도 그대로 되고, 연 버튼을 다시 누르면 닫히기만 한다', async ({ app }) => {
  app.files({ '자료/가.txt': '', '자료/나.txt': '', '자료/폴더/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('자료'));
  await app.row('가.txt').click();
  for (const [name, popup] of [['더보기', '[role="menu"]'], ['보기 설정', '.view-sheet']] as const) {
    const button = page.getByRole('button', { name });
    await button.click();
    await expect(page.locator(popup)).toBeVisible();
    await button.click();
    await expect(page.locator(popup)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page.locator(popup)).toHaveCount(0);
    // 다시 누르면 또 열린다.
    await button.click();
    await expect(page.locator(popup)).toBeVisible();
    await app.row('나.txt').click({ position: { x: 60, y: 12 } });
    await expect(page.locator(popup)).toHaveCount(0);
    expect(await app.selected()).toEqual(['나.txt']);
    await app.row('가.txt').click();
  }
  // 하나를 열어 둔 채 다른 것을 열면 앞의 것이 닫히고 바로 열린다.
  await page.getByRole('button', { name: '더보기' }).click();
  await page.getByRole('button', { name: '보기 설정' }).click();
  await expect(page.locator('.view-sheet')).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await app.row('폴더').click({ button: 'right', position: { x: 60, y: 12 } });
  await expect(app.menu('열기')).toBeVisible();
  await expect(page.locator('.view-sheet')).toHaveCount(0);
});

test('다른 프로그램을 누르거나 창의 크기를 바꾸면 메뉴가 닫힌다', async ({ app }) => {
  app.files({ '자료/가.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('자료'));
  const leave = [() => page.evaluate(() => void window.dispatchEvent(new Event('blur'))), () => page.setViewportSize({ width: 1240, height: 780 })];
  for (const away of leave) {
    await app.row('가.txt').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await away();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
  }
});

test('좁은 창에서 목록 위에 뜬 패널은 고른 파일을 따라가고, 그 밖의 곳을 누르면 들어간다', async ({ app }) => {
  app.files({ '자료/가.txt': '', '자료/나.pdf': pdf(['']), '자료/다.txt': '' });
  await app.start();
  const { page } = app;
  await page.setViewportSize({ width: 960, height: 700 });
  await app.go(app.path('자료'));
  await app.row('가.txt').click();
  const button = page.getByRole('button', { name: '오른쪽 패널', exact: true });
  const panel = page.locator('.panel');
  await expect(panel).toBeHidden();
  await button.click();
  await expect(panel).toBeInViewport();
  await expect(panel).toContainText('가.txt');
  // 여러 파일을 차례로 눌러 보는 동안에는 나와 있다.
  await page.locator('.row').filter({ hasText: '나' }).click({ position: { x: 60, y: 12 } });
  await expect(panel).toContainText('나.pdf');
  // 패널의 메뉴를 열고 닫아도 그대로다.
  await panel.locator('.info-kind').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  for (const spot of ['상태 줄', '탭 줄의 빈 곳', '왼쪽 경계선'] as const) {
    await expect(panel).toBeVisible();
    await press(app, SPOTS[spot]!);
    await expect(panel).toBeHidden();
    await button.click();
  }
  await expect(panel).toBeVisible();
  await button.click();
  await expect(panel).toBeHidden();
  await page.waitForTimeout(300);
  await expect(panel).toBeHidden();
});

test('펼쳐 둔 작업 목록은 다른 곳을 누르면 접힌다', async ({ app }) => {
  app.files({ '자료/가.txt': '', '자료/나.txt': '', '옮길 곳/': '' });
  await app.start();
  const { page } = app;
  const jobs = page.locator('.jobs .job');
  for (const name of ['가.txt', '나.txt']) {
    await app.go(app.path('자료'));
    await app.row(name).click();
    await page.keyboard.press('Control+c');
    await app.go(app.path('옮길 곳'));
    // 그사이에 없어진 파일은 붙여넣지 못해, 확인할 때까지 작업이 남는다.
    rmSync(app.path('자료', name));
    await page.keyboard.press('Control+v');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  const spread = page.getByRole('button', { name: '외 1건' });
  for (const spot of ['목록의 빈 곳', '탭 줄의 빈 곳', '왼쪽 경계선'] as const) {
    await spread.click();
    await expect(jobs).toHaveCount(2);
    // 펼친 것 안을 누르면 그대로다.
    await jobs.nth(1).locator('.job-text').click();
    await expect(page.getByRole('button', { name: '접기' })).toBeVisible();
    await press(app, SPOTS[spot]!);
    await expect(spread).toBeVisible();
    await expect(page.getByRole('button', { name: '접기' })).toHaveCount(0);
  }
});

test('적은 것이 없는 창은 바깥을 누르면 닫히고, 적던 것이 있으면 그대로 있다', async ({ app }) => {
  await app.start();
  const { page } = app;
  const connect = page.getByRole('dialog', { name: '주소 연결' });
  await page.getByRole('button', { name: '주소 연결' }).click();
  await expect(connect).toBeVisible();
  // 창은 나온 다음부터 바깥을 누르는지 듣는다. 빠른 컴퓨터에서는 시험이 그보다 먼저 누른다.
  await app.settled();
  await page.mouse.click(40, 700);
  await expect(connect).toHaveCount(0);
  await page.getByRole('button', { name: '주소 연결' }).click();
  await connect.getByLabel('주소', { exact: true }).fill('\\\\nas\\사진');
  await page.mouse.click(40, 700);
  await page.waitForTimeout(300);
  await expect(connect.getByLabel('주소', { exact: true })).toHaveValue('\\\\nas\\사진');
  await connect.getByRole('button', { name: '취소' }).click();
  await expect(connect).toHaveCount(0);
});
