import { expect, test } from '@playwright/test';
import { findProblems } from './overlaps';
import { NOW, sample } from './sample';
import { SCENES } from './scenes';
import { connect } from './shim';

const WIDTHS = [720, 800, 900, 1000, 1080, 1200, 1280, 1440, 1600];
const SCALES = [1, 2];

for (const scale of SCALES) {
  for (const [name, { boot, act }] of Object.entries(SCENES)) {
    test(`${name} · 글자 ${scale * 100}%`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.clock.setFixedTime(NOW);
      await connect(page, sample({ ...boot, textScale: scale }));
      await page.goto('/');
      await page.waitForSelector('.shell');
      await act?.(page);
      const found: string[] = [];
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 760 });
        // 움직임이 끝난 다음에 본다.
        await page.waitForTimeout(60);
        await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))));
        found.push(...(await page.evaluate(findProblems)).map((problem) => `${width}px ${problem}`));
      }
      expect([...errors, ...found]).toEqual([]);
    });
  }
}
