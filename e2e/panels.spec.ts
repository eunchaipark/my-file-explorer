/** 양옆의 패널: 너비를 바꾸는 선과, 오른쪽 패널이 오갈 때의 움직임 */

import type { Page } from '@playwright/test';
import { expect, look, test } from './app';
import { pdf } from './made';

const LEFT = '왼쪽 패널의 너비';
const RIGHT = '오른쪽 패널의 너비';
const line = (page: Page, name: string) => page.getByRole('separator', { name });
const widthOf = (page: Page, part: '.sidebar' | '.slab') => page.locator(part).evaluate((element) => Math.round(element.getBoundingClientRect().width));

/** 선을 잡아 오른쪽으로 `by`만큼 끈다. 놓기 전에 `before`를 부른다. */
async function pull(page: Page, name: string, by: number, before?: () => Promise<void>) {
  const box = (await line(page, name).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + 300];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by, y, { steps: 8 });
  await before?.();
  await page.mouse.up();
}

const FILES = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`A/${String(i + 1).padStart(2, '0')} 회의록.txt`, '가'.repeat(i)]));

test('양옆 패널의 선을 끌면 너비가 따라오고, 다른 창과 다시 켠 앱에서도 그 너비다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  expect(await widthOf(page, '.sidebar')).toBe(240);
  await pull(page, LEFT, 100, async () => expect(await widthOf(page, '.sidebar'), '끄는 동안에도 따라온다').toBe(340));
  expect(await widthOf(page, '.sidebar')).toBe(340);

  await app.row('02 회의록.txt').click();
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await app.settled();
  const list = async () => (await page.locator('.main').boundingBox())!.width;
  const before = await list();
  await pull(page, RIGHT, -80);
  expect(await widthOf(page, '.slab')).toBe(400);
  expect(await list(), '목록은 그만큼 좁아진다').toBe(before - 80);
  // 선을 끌고 나서도 키보드는 목록에 있다.
  await page.keyboard.press('ArrowDown');
  expect(await app.selected()).toEqual(['03 회의록.txt']);

  await page.keyboard.press('Control+n');
  const other = await app.open(2);
  await expect.poll(() => widthOf(other, '.sidebar')).toBe(340);
  await pull(page, LEFT, -40);
  await expect.poll(() => widthOf(other, '.sidebar'), '열려 있던 창도 따라온다').toBe(300);
  await other.close();

  await app.restart();
  await expect.poll(() => widthOf(app.page, '.sidebar')).toBe(300);
  expect(await widthOf(app.page, '.slab')).toBe(400);
});

test('패널의 선은 정한 데까지만 가고, 두 번 누르거나 Enter를 누르면 처음 너비로 돌아온다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await pull(page, LEFT, -230);
  expect(await widthOf(page, '.sidebar')).toBe(160);
  await pull(page, LEFT, 700);
  expect(await widthOf(page, '.sidebar')).toBe(480);

  // 왼쪽을 넓혀 두었으면 오른쪽은 목록의 자리를 남기고 넓어진다.
  await app.row('02 회의록.txt').click();
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await app.settled();
  await pull(page, RIGHT, -700);
  expect(await widthOf(page, '.slab')).toBe(1280 - 480 - 360);
  await line(page, RIGHT).dblclick({ position: { x: 4, y: 200 } });
  await expect.poll(() => widthOf(page, '.slab')).toBe(320);
  await line(page, LEFT).dblclick({ position: { x: 4, y: 200 } });
  await expect.poll(() => widthOf(page, '.sidebar')).toBe(240);

  await line(page, LEFT).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect(await widthOf(page, '.sidebar')).toBe(272);
  await expect(line(page, LEFT)).toHaveAttribute('aria-valuenow', '272');
  expect(await app.selected(), '목록의 선택은 그대로다').toEqual(['02 회의록.txt']);
  await page.keyboard.press('Enter');
  await expect.poll(() => widthOf(page, '.sidebar')).toBe(240);
});

test('오른쪽 패널을 넓히면 작은 미리보기도 커지고, 다 넓히면 그 크기로 다시 그린다', async ({ app }) => {
  app.files({ 'A/계획.pdf': pdf(['제주 여행']) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('계획.pdf').click();
  const first = page.locator('.small-take[data-look="ready"] .shot-paper > canvas');
  await expect(first).toBeVisible();
  const heights = () => first.evaluate((canvas: HTMLCanvasElement) => [Math.round(canvas.getBoundingClientRect().height), canvas.height]);
  await app.settled();
  const [shown, drawn] = await heights();
  await pull(page, RIGHT, -240, async () => expect((await heights())[0], '끄는 동안 함께 커진다').toBeGreaterThan(shown! * 1.5));
  await expect.poll(async () => (await heights())[1], '커진 만큼 선명하게').toBeGreaterThan(drawn! * 1.5);
});

interface Seen { widths: number[]; spots: number[]; moved: string[] }

/** 지금부터 장면마다 목록이 놓인 모양을 적고, 무엇을 움직이는지 모은다. */
const watch = (page: Page) => page.evaluate(() => {
  const seen = { widths: new Set<number>(), spots: new Set<number>(), moved: new Set<string>() };
  (window as unknown as { seen: typeof seen }).seen = seen;
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, options) {
    for (const name of (frames as Keyframe[]).flatMap(Object.keys)) if (name !== 'offset') seen.moved.add(name);
    return animate.call(this, frames, options);
  };
  const each = () => {
    const row = document.querySelector<HTMLElement>('.pane .row')!;
    seen.widths.add(row.querySelector<HTMLElement>('.first')!.offsetWidth);
    seen.spots.add(Math.round(row.querySelector('.values')!.getBoundingClientRect().left));
    requestAnimationFrame(each);
  };
  each();
});
const seen = (page: Page): Promise<Seen> => page.evaluate(() => {
  const { widths, spots, moved } = (window as unknown as { seen: Record<keyof Seen, Set<never>> }).seen;
  return { widths: [...widths], spots: [...spots], moved: [...moved] };
});

test('오른쪽 패널이 오가는 동안 목록은 한 번만 다시 놓이고, 나머지는 그려 둔 것을 옮기기만 한다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('02 회의록.txt').waitFor();
  await app.settled();
  await watch(page);
  await app.row('02 회의록.txt').click();
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await app.settled();
  await page.getByRole('button', { name: '오른쪽 패널', exact: true }).click();
  await expect(page.locator('.shell[data-panel]')).toHaveCount(0);
  await app.settled();
  const { widths, spots, moved } = await seen(page);
  expect(widths.length, `이름 칸의 너비는 앞뒤의 두 가지뿐이다: ${widths.join()}`).toBe(2);
  expect(spots.length, '값이 적힌 칸은 그 사이를 미끄러진다').toBeGreaterThan(5);
  expect(moved.filter((name) => !['transform', 'opacity', 'translate'].includes(name)), '다시 놓거나 칠해야 하는 것은 움직이지 않는다').toEqual([]);
  await expect(page.locator('.shell[data-moving], .leftovers')).toHaveCount(0);
});

test('패널을 연달아 여닫아도 마지막에 누른 대로 끝나고, 움직이던 것이 남지 않는다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('02 회의록.txt').click();
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await app.settled();
  const places = () => page.evaluate(() => ['.toolbar > *', '.crumbs > *', '.pane .row > *', '.values > *', '.slab', '.status > *']
    .flatMap((selector) => [...document.querySelectorAll(selector)])
    .map((element) => { const { x, y, width } = element.getBoundingClientRect(); return [x, y, width].map(Math.round).join(); }));
  const before = await places();
  const button = page.getByRole('button', { name: '오른쪽 패널', exact: true });
  for (const wait of [30, 90, 10, 160, 50, 0]) {
    await button.dispatchEvent('click');
    await page.waitForTimeout(wait);
  }
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await app.settled();
  await expect(page.locator('.shell[data-moving], .leftovers')).toHaveCount(0);
  expect(await places()).toEqual(before);
});

test('크게 미리 보고 닫는 동안 덮인 목록은 그 자리에 그대로 있다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('02 회의록.txt').click();
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await app.settled();
  await watch(page);
  await look(app, '02 회의록.txt');
  await expect(page.locator('.shell[data-panel]')).toHaveCount(0);
  await app.settled();
  await page.keyboard.press('Escape');
  await expect(page.locator('.shell[data-panel]')).toHaveCount(1);
  await expect(page.locator('.preview')).toHaveCount(0);
  await app.settled();
  const { widths, spots } = await seen(page);
  expect([widths.length, spots.length], `너비 ${widths.join()}, 자리 ${spots.join()}`).toEqual([1, 1]);
});

test('하나씩 지우는 동안 오른쪽 패널은 그 자리에 있고, 손을 멈추면 접힌다', async ({ app }) => {
  app.files(FILES);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const panel = page.locator('.shell[data-panel]');
  const kept = async (name: string) => {
    await page.keyboard.press('Delete');
    await expect(app.row(name)).toHaveCount(0);
    // 다음 것으로 손을 옮기는 동안
    for (let i = 0; i < 24; i++) {
      await page.mouse.move(420 + i * 4, 420 - i * 4);
      await page.waitForTimeout(25);
      expect(await panel.count(), `${name}을 지운 다음 ${i}`).toBe(1);
    }
  };
  await app.row('02 회의록.txt').click();
  await expect(panel).toHaveCount(1);
  await kept('02 회의록.txt');
  // 지운 것의 정보는 흐리고, 버튼도 눌리지 않는다.
  await expect(page.locator('.panel')).toHaveAttribute('inert');
  await app.row('03 회의록.txt').click();
  await expect(page.locator('.panel h3')).toHaveText('03 회의록.txt');
  await expect(page.locator('.panel')).not.toHaveAttribute('inert');
  await kept('03 회의록.txt');
  await page.keyboard.press('ArrowDown');
  expect(await app.selected()).toEqual(['04 회의록.txt']);
  await expect(page.locator('.panel h3')).toHaveText('04 회의록.txt');
  await kept('04 회의록.txt');
  // 손을 멈추면 목록이 그 자리까지 넓어진다.
  await expect(panel).toHaveCount(0);

  // 고른 것을 직접 풀면 기다리지 않는다.
  await app.row('05 회의록.txt').click();
  await expect(panel).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0, { timeout: 1000 });
});
