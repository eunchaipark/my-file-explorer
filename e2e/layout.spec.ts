import { expect, test } from '@playwright/test';
import { findLongTexts, findProblems } from './overlaps';
import { NOW, sample } from './sample';
import { SCENES } from './scenes';
import { connect, settled } from './shim';

const WIDTHS = [720, 800, 900, 1000, 1080, 1200, 1280, 1440, 1600];
const SCALES = [1, 2];

for (const scale of SCALES) {
  for (const [name, { boot, answers, act }] of Object.entries(SCENES)) {
    test(`${name} · 글자 ${scale * 100}%`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(String(error)));
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.clock.setFixedTime(NOW);
      await connect(page, sample({ ...boot, textScale: scale }, answers));
      await page.goto('/');
      await page.waitForSelector('.shell');
      await act?.(page);
      const found: string[] = [];
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 760 });
        // 움직임이 끝난 다음에 본다.
        await page.waitForTimeout(60);
        await settled(page);
        found.push(...(await page.evaluate(findProblems)).map((problem) => `${width}px ${problem}`));
        // 글자를 크게 해 둔 사람에게는 줄이 바뀌어도 다 보이는 것이 낫다.
        if (scale === 1) found.push(...(await page.evaluate(findLongTexts)).map((problem) => `${width}px ${problem}`));
      }
      expect([...errors, ...found]).toEqual([]);
    });
  }
}
