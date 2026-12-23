/** 본보기 자료로 화면을 띄우는 도구. Windows에서만 되는 것을 볼 때 쓴다. */

import { expect, type Page } from '@playwright/test';
import type { AppError, Boot } from '../src/bindings/core';
import { NOW, sample } from './sample';
import { connect } from './shim';

export async function open(page: Page, change: Partial<Boot>, answers = {}) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const core = sample(change, answers);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.setFixedTime(NOW);
  await connect(page, core);
  await page.goto('/');
  await page.waitForSelector('.shell');
  return { core, errors };
}

export const at = (path: string): Partial<Boot> => ({ tabs: { folder: path } });
/** 화면이 이 명령을 부르며 넘긴 것 */
export const calls = (page: Page, cmd: string) =>
  page.evaluate((name) => (window as never as { __calls: { cmd: string; args: unknown }[] }).__calls.filter((call) => call.cmd === name).map((call) => call.args), cmd);
export const row = (page: Page, name: string) => page.locator('.row').filter({ has: page.locator(`[data-tip="${name}"]`) });
export const side = (page: Page, name: string) => page.locator('.side-item').filter({ hasText: name }).first();
/** 명령이 실패할 때 핵심이 돌려주는 것 */
export const problem = (code: AppError['code'], path: string | null = null, message = ''): AppError => ({ code, message, path, program: null });

/** 메뉴의 항목을 확인하고 닫는다. */
export async function expectMenu(page: Page, items: string[]) {
  await expect(page.locator('.menu')).toBeVisible();
  expect(await page.locator('.menu').first().locator('.menu-item > .cut').allTextContents()).toEqual(items);
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
}
