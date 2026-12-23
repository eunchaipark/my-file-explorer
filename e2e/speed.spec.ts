/** 명세서의 속도 목표. 이 컴퓨터에서 잰 값이라 넉넉하게 보고, 자세한 값은 기록으로 남긴다. */

import { type Page } from '@playwright/test';
import { expect, test } from './app';

/** 시킨 때부터 화면에 나타나 그려질 때까지 걸린 시간 */
const timed = (page: Page, act: string, shown: string) =>
  page.evaluate(async ([act, shown]) => {
    const [run, ready] = [new Function(act!), new Function(`return ${shown}`)];
    const start = performance.now();
    run();
    while (!ready()) await new Promise((next) => requestAnimationFrame(next));
    await new Promise((next) => requestAnimationFrame(next));
    return Math.round(performance.now() - start);
  }, [act, shown]);

const press = (key: string, more = '') => `dispatchKey(${JSON.stringify(key)}, { ${more} })`;

test('목록이 커도 빠르게 열리고 걸러진다', async ({ app }) => {
  const many = (dir: string, count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`${dir}/자료 ${String(i).padStart(5, '0')}.${['xlsx', 'txt', 'png', 'pdf'][i % 4]}`, '내용']));
  app.files({ ...many('천 개', 1000), ...many('만 개', 10000), 'A/가.txt': '' });
  await app.start();
  const { page } = app;
  await page.evaluate(() => Object.assign(window, {
    dispatchKey: (key: string, more: object) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more })),
    openRow: (name: string) => {
      const row = [...document.querySelectorAll('.row')].find((row) => row.textContent!.includes(name))!;
      const at = row.getBoundingClientRect();
      const event = { bubbles: true, cancelable: true, clientX: at.x + 60, clientY: at.y + 10, button: 0, buttons: 1, pointerId: 1, detail: 2 };
      row.dispatchEvent(new PointerEvent('pointerdown', event));
      row.dispatchEvent(new PointerEvent('pointerup', { ...event, buttons: 0 }));
      row.dispatchEvent(new MouseEvent('click', event));
      row.dispatchEvent(new MouseEvent('dblclick', event));
    },
  }));
  const said = (text: string) => `document.querySelector('.status')?.textContent.includes(${JSON.stringify(text)})`;
  const times: Record<string, number> = {};
  await app.go(app.home);
  await expect(app.row('천 개')).toBeVisible();

  times['1,000개 폴더 열기'] = await timed(page, `openRow('천 개')`, said('항목 1,000개'));
  times['뒤로 가기'] = await timed(page, press('ArrowLeft', 'altKey: true'), said('항목 6개'));
  times['10,000개 폴더 열기'] = await timed(page, `openRow('만 개')`, said('항목 10,000개'));
  times['뒤로 갔다 다시 10,000개'] = await timed(page, `${press('ArrowLeft', 'altKey: true')}; setTimeout(() => ${press('ArrowRight', 'altKey: true')}, 0)`, said('항목 10,000개'));

  // 스크롤하는 동안 화면을 얼마나 자주 그리는지
  const frames = await page.evaluate(async () => {
    const scroller = document.querySelector('.scroller')!;
    const gaps: number[] = [];
    let before = await new Promise<number>((next) => requestAnimationFrame(next));
    for (let i = 0; i < 120; i++) {
      scroller.scrollTop += 700;
      const now = await new Promise<number>((next) => requestAnimationFrame(next));
      gaps.push(now - before);
      before = now;
    }
    gaps.sort((a, b) => a - b);
    return { middle: gaps[60]!, slow: gaps[114]!, worst: gaps[119]! };
  });
  times['스크롤 한 장(중간)'] = Math.round(frames.middle);
  times['스크롤 한 장(느린 5%)'] = Math.round(frames.slow);

  await page.getByPlaceholder('이 폴더에서 찾기').click();
  times['10,000개에서 거르기'] = await timed(page, `const input = document.activeElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '자료 0777'); input.dispatchEvent(new Event('input', { bubbles: true }))`, `document.querySelectorAll('.row').length === 10`);
  console.log(JSON.stringify(times, null, 1));

  expect(times['1,000개 폴더 열기']).toBeLessThan(500);
  expect(times['뒤로 가기']).toBeLessThan(100);
  expect(times['10,000개에서 거르기']).toBeLessThan(150);
  expect(times['스크롤 한 장(중간)']).toBeLessThan(35);
});
