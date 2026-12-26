/** 펴진 메뉴를 다루는 도구 */

import { expect, type Page } from '@playwright/test';

/** 메뉴의 항목. 맨 윗줄에 나란히 놓인 것은 온전한 이름이나 그림 밑에 적힌 말로 찾는다. */
export const item = (page: Page, label: string, level?: number) => {
  const menu = level === undefined ? page.locator('.menu') : page.locator('.menu').nth(level);
  return menu.locator('.menu-item, .menu-cell').filter({ hasText: label }).or(menu.locator(`.menu-cell[aria-label="${label}"]`)).first();
};

/** 메뉴에서 고른다. 하위 메뉴에 든 것이면 그 하위 메뉴의 이름부터 차례로 적는다. */
export async function pick(page: Page, ...labels: string[]) {
  const last = labels.length - 1;
  for (const [level, label] of labels.entries()) await (level < last ? item(page, label, level).hover() : item(page, label, level).click());
}

/** 하위 메뉴의 이름과 거기에 든 것 */
type Sub = [string, string[]];
/** 여러 메뉴에 똑같이 있는 하위 메뉴 */
export const OPENS: Sub = ['다른 방법으로 열기', ['새 창에서 열기', '나란히 열기']];
export const SENDS: Sub = ['다른 폴더로', ['이동', '복사', '모아 두기', '고른 것으로 새 폴더']];
export const SHIFTS: Sub = ['자리 옮기기', ['위로 이동', '아래로 이동']];

/** 메뉴에 있는 것을 확인하고 닫는다. `top`은 맨 윗줄에 나란히 놓인 것이다. */
export async function expectMenu(page: Page, items: (string | Sub)[], top: string[] = []) {
  const menu = page.locator('.menu');
  await expect(menu).toBeVisible();
  const lines = (level: number) => menu.nth(level).locator('.menu-item > .cut').allTextContents();
  expect(await lines(0)).toEqual(items.map((one) => (typeof one === 'string' ? one : one[0])));
  expect(await menu.locator('.menu-cell').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('aria-label')))).toEqual(top);
  for (const one of items) {
    if (typeof one === 'string') continue;
    await item(page, one[0], 0).hover();
    await expect.poll(() => lines(1)).toEqual(one[1]);
  }
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
}
