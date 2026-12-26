/** 명세서의 속도 목표. 이 컴퓨터에서 잰 값이라 넉넉하게 보고, 자세한 값은 기록으로 남긴다. */

import { type Page } from '@playwright/test';
import type { Entry } from '../src/bindings/core';
import { expect, test } from './app';
import { pdf, png, scenery } from './made';
import { pick } from './menus';
import { cleanOf, NOW, surveyOf } from './sample';
import { settled } from './shim';
import { at, open } from './windows';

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
  const heavy = pdf(['첫 쪽', ...Array.from({ length: 250 }, () => '제주 '.repeat(3500))]);
  expect(heavy.length).toBeGreaterThan(10_000_000);
  const folders = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`폴더/고객 ${i % 9}/자료 ${i}/`, '']));
  app.files({ ...many('천 개', 1000), ...many('만 개', 10000), ...folders, 'A/가.pdf': heavy });
  await app.start();
  const { page } = app;
  await page.evaluate(() => Object.assign(window, {
    dispatchKey: (key: string, more: object) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more })),
    openRow: (name: string) => {
      const row = [...document.querySelectorAll('.row')].find((row) => row.textContent!.includes(name))!;
      const at = row.getBoundingClientRect();
      const event = { bubbles: true, cancelable: true, clientX: at.x + 60, clientY: at.y + 10, button: 0, buttons: 1, pointerId: 1, detail: 1 };
      row.dispatchEvent(new PointerEvent('pointerdown', event));
      row.dispatchEvent(new PointerEvent('pointerup', { ...event, buttons: 0 }));
      row.dispatchEvent(new MouseEvent('click', event));
      row.dispatchEvent(new MouseEvent('dblclick', { ...event, detail: 2 }));
    },
  }));
  const said = (text: string) => `document.querySelector('.status')?.textContent.includes(${JSON.stringify(text)})`;
  const times: Record<string, number> = {};
  await app.go(app.home);
  await expect(app.row('천 개')).toBeVisible();

  times['1,000개 폴더 열기'] = await timed(page, `openRow('천 개')`, said('항목 1,000개'));
  times['뒤로 가기'] = await timed(page, press('ArrowLeft', 'altKey: true'), said('항목 7개'));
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

  // 최근에 연 폴더가 많을 때 이름으로 가기
  for (let i = 0; i < 200; i++) await app.invoke('list_dir', { path: app.path(`폴더/고객 ${i % 9}/자료 ${i}`), id: 1e6 + i, visit: true, quiet: false });
  await page.keyboard.press('Control+k');
  await expect(page.locator('.jump-row')).toHaveCount(30);
  await page.keyboard.press('Escape');
  await app.settled();
  times['이름으로 가기 열기'] = await timed(page, press('k', `code: 'KeyK', ctrlKey: true`), `document.querySelectorAll('.jump-row').length === 30`);
  times['이름으로 찾기'] = await timed(page, `const input = document.activeElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '고객 ㅈㄹ 77'); input.dispatchEvent(new Event('input', { bubbles: true }))`, `document.querySelector('.jump-row .cut').textContent === '자료 77'`);
  await page.keyboard.press('Escape');

  await app.go(app.path('A'));
  await app.row('가.pdf').click();
  times['10MB 문서의 첫 쪽'] = await timed(page, press(' ', `code: 'Space'`), `document.querySelector('.preview .take[data-on]:not([data-wait]) canvas')`);
  console.log(JSON.stringify(times, null, 1));

  expect(times['10MB 문서의 첫 쪽']).toBeLessThan(3000);
  expect(times['1,000개 폴더 열기']).toBeLessThan(500);
  expect(times['뒤로 가기']).toBeLessThan(100);
  expect(times['10,000개에서 거르기']).toBeLessThan(150);
  expect(times['이름으로 가기 열기']).toBeLessThan(100);
  expect(times['이름으로 찾기']).toBeLessThan(100);
  expect(times['스크롤 한 장(중간)']).toBeLessThan(35);
});

/** 시킨 다음 `time`밀리초 동안 화면을 그린 간격. 한 번이라도 길게 멈추면 눈에 띈다. */
const watchFrames = (page: Page, act: string, time = 400) =>
  page.evaluate(async ([act, time]) => {
    const run = new Function(act);
    const next = () => new Promise<number>((then) => requestAnimationFrame(then));
    await next();
    let before = await next();
    const start = before;
    const gaps: number[] = [];
    run();
    while (before - start < time) {
      const now = await next();
      gaps.push(now - before);
      before = now;
    }
    return { worst: Math.round(Math.max(...gaps)), slow: gaps.filter((gap) => gap > 40).length, frames: gaps.length };
  }, [act, time] as const);

test('누르고 넘기는 동안 화면이 끊기지 않는다', async ({ app }) => {
  app.files({ ...Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`많은 것/자료 ${i}.${['xlsx', 'txt', 'png'][i % 3]}`, '내용'])), '많은 것/안/가.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('많은 것'));
  await expect(app.row('안')).toBeVisible();
  await page.keyboard.press('Control+t');
  await page.keyboard.press('Control+1');
  await page.evaluate(() => Object.assign(window, {
    key: (code: string, more: object = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: code, code, bubbles: true, cancelable: true, ...more })),
    button: (name: string) => document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!.click(),
    menu: () => document.querySelectorAll('.row')[3]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 420, clientY: 260 })),
  }));
  const steps: [string, string, number?][] = [
    ['오른쪽 패널 펴기', `button('오른쪽 패널')`], ['오른쪽 패널 접기', `button('오른쪽 패널')`],
    ['메뉴 열기', 'menu()'], ['메뉴 닫기', `key('Escape')`],
    ['탭 바꾸기', `key('Digit2', { ctrlKey: true })`], ['탭 돌아오기', `key('Digit1', { ctrlKey: true })`],
    ['보기 설정 열기', `button('보기 설정')`], ['아이콘으로 보기', `document.querySelector('.kinds button:nth-of-type(4)').click()`],
    ['목록으로 보기', `document.querySelector('.kinds button:nth-of-type(1)').click()`], ['보기 설정 닫기', `key('Escape')`],
    ['위로', `key('ArrowUp', { altKey: true })`], ['뒤로', `key('ArrowLeft', { altKey: true })`],
    ['구역 접기', `document.querySelector('.side-section > button').click()`], ['구역 펴기', `document.querySelector('.side-section > button').click()`],
    ['창 열기', `button('주소 연결')`], ['창 닫기', `key('Escape')`],
    ['이름으로 가기 열기', `key('KeyK', { ctrlKey: true })`], ['이름으로 가기 닫기', `key('Escape')`],
    // 고른 것을 보여 줄 패널은 조금 뒤에 나온다.
    ['파일 고르기', `key('Home'); key('ArrowDown'); key('ArrowDown')`, 900], ['미리보기 열기', `key(' ', { code: 'Space' })`],
    ['다음 파일', `key('ArrowRight')`], ['미리보기 닫기', `key('Escape')`],
  ];
  const seen: Record<string, object> = {};
  for (const [name, act, time] of steps) {
    seen[name] = await watchFrames(page, act, time);
    await app.settled();
  }
  console.log(Object.entries(seen).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join('\n'));
  for (const [name, value] of Object.entries(seen)) expect((value as { worst: number }).worst, name).toBeLessThan(150);
});

test('폴더가 수천 개여도 용량을 세는 동안 화면이 끊기지 않는다', async ({ page }) => {
  const root = 'D:\\많은 폴더';
  const entries = Array.from({ length: 4000 }, (_, i): Entry => ({
    name: `폴더 ${i}`, path: `${root}\\폴더 ${i}`, isDir: true, size: 0, modified: NOW, created: NOW, hidden: false, system: false, readOnly: false, isLink: false,
  }));
  let round = 0;
  await open(page, at(root), {
    list_dir: () => entries,
    survey_look: async ({ dir, patience }: { dir: string; patience: number }) => {
      await new Promise((done) => setTimeout(done, patience));
      round += 1;
      const items = entries.map(({ name }, i) => ({ name, bytes: ((i * 7919 + round * 104_729) % 10_007) * round * 1000, done: false }));
      return surveyOf(dir, { done: false, counted: round * 1e9, bytes: round * 1e9, items });
    },
  });
  await page.getByRole('button', { name: '더보기' }).first().click();
  await pick(page, '정리와 용량', '용량 살펴보기');
  await expect(page.getByRole('group', { name: '용량 살펴보기' })).toContainText('세는 중');
  const [from, frames] = [round, await watchFrames(page, '', 2500)];
  console.log(`세는 동안: ${JSON.stringify(frames)}, 새 숫자 ${round - from}번`);
  expect(frames.worst).toBeLessThan(200);
  expect(round - from).toBeGreaterThan(3);
});

test('사진이 많은 폴더를 빠르게 굴려도 끊기지 않고, 지나간 사진은 읽지 않는다', async ({ app }) => {
  const pictures = Array.from({ length: 12 }, (_, i) => png(640, 420, scenery(i / 12)));
  app.files(Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`사진/사진 ${String(i).padStart(4, '0')}.png`, pictures[i % 12]!])));
  await app.start();
  const { page } = app;
  await app.go(app.path('사진'));
  await page.keyboard.press('Control+Shift+2');
  /** 화면에 보이는 것이 모두 축소판으로 바뀌었는지 */
  const drawn = () => page.evaluate(() => {
    const box = document.querySelector('.pane .scroller')!.getBoundingClientRect();
    const seen = [...document.querySelectorAll('.pane .row')].filter((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return bottom > box.top && top < box.bottom;
    });
    return seen.length > 0 && seen.every((row) => row.querySelector('.miniature'));
  });
  await expect.poll(drawn).toBe(true);
  const frames = await watchFrames(page, `let left = 60; const roll = () => { document.querySelector('.pane .scroller').scrollTop += 240; if (--left) requestAnimationFrame(roll); }; roll()`, 1000);
  const from = Date.now();
  await expect.poll(drawn, { intervals: [20] }).toBe(true);
  const asked = await page.evaluate(() => (window as unknown as { __calls: { cmd: string }[] }).__calls.filter((call) => call.cmd === 'thumbnail').length);
  console.log(`사진 굴리기: ${JSON.stringify(frames)}, 멈춘 뒤 ${Date.now() - from}ms, 읽은 사진 ${asked}장`);
  expect(frames.worst).toBeLessThan(150);
  expect(asked).toBeLessThan(700);
});

test('파일이 천 개인 폴더도 바로 정리해 보이고, 규칙을 바꾸면 곧바로 다시 그린다', async ({ app }) => {
  const words = ['카페 하루', '가계부', '제주 여행', '회의록', '블로그 글', '이력서'];
  const names = (i: number) => {
    const day = `2026${String(1 + (i % 12)).padStart(2, '0')}${String(1 + (i % 28)).padStart(2, '0')}`;
    return [`IMG_${day}_${100000 + i}.jpg`, `${words[i % 6]}_${day}_v${i % 5}.docx`, `${words[i % 6]} 정리 최종 ${i}.xlsx`, `견적서${day} (${i}).pdf`, `KakaoTalk_${day}_${100000 + i}.png`][i % 5]!;
  };
  app.files(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`많은 것/${i % 4 ? '' : `모음 ${i % 9}/`}${names(i)}`, `내용 ${i}`])));
  await app.start();
  const { page } = app;
  await app.go(app.path('많은 것'));
  await page.evaluate(() => Object.assign(window, {
    dispatchKey: (key: string, more: object) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more })),
    menuItem: (name: string) => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((item) => item.textContent!.startsWith(name)),
  }));
  /** 메뉴를 펴서 고를 것이 나온 때부터 잰다. */
  const choose = async (button: string, label: string, shown: string, inside?: string) => {
    await page.getByRole('button', { name: button }).first().click();
    if (inside) await app.menu(inside).hover();
    await expect(page.locator('[role^="menuitem"]', { hasText: label }).first()).toBeVisible();
    await app.settled();
    return timed(page, `menuItem(${JSON.stringify(label)}).click()`, shown);
  };
  const times: Record<string, number> = {};
  // 바뀔 이름이 먼저 나오고, 그림은 ‘지금’을 잠깐 보인 다음 정리한 모습으로 움직여 간다.
  times['바뀔 이름이 나오기까지'] = await choose('더보기', '폴더 정리', `document.querySelector('.tidy-row')`, '정리와 용량');
  await expect.poll(() => page.locator('.tidy-card').count()).toBeGreaterThan(2);
  await app.settled();
  const card = (name: string) => `[...document.querySelectorAll('.tidy-card')].some((card) => card.textContent.includes(${JSON.stringify(name)}))`;
  times['나누는 방법 바꾸기'] = await choose('폴더 나누는 방법', '해마다 나누기', card('2026새 폴더'));
  await app.settled();
  times['되돌리기'] = await timed(page, press('z', `code: 'KeyZ', ctrlKey: true`), `!(${card('2026새 폴더')})`);
  await app.settled();
  await page.getByRole('button', { name: '이름 규칙' }).click();
  await app.settled();
  times['날짜 모양 바꾸기'] = await timed(page, `[...document.querySelectorAll('[role="radio"]')].find((item) => item.textContent.includes('년')).click()`, `/\\d년 \\d/.test(document.querySelector('.tidy-row').textContent)`);
  await page.keyboard.press('Escape');
  await app.settled();
  const frames = await watchFrames(page, `[...document.querySelectorAll('.tidy button[aria-pressed]')].find((item) => item.textContent === '지금').click()`, 700);
  console.log(JSON.stringify({ ...times, '지금의 모습으로': frames }, null, 1));
  expect(times['바뀔 이름이 나오기까지']).toBeLessThan(1000);
  for (const name of ['나누는 방법 바꾸기', '되돌리기', '날짜 모양 바꾸기']) expect(times[name], name).toBeLessThan(250);
  expect(frames.worst).toBeLessThan(150);
});

test('디스크에서 수만 개를 찾는 동안에도, 고르고 거를 때에도 화면이 끊기지 않는다', async ({ page }) => {
  const kinds = ['temp', 'copy', 'large', 'received'] as const;
  const total = 20_000;
  let given = 0;
  const [blank] = cleanOf().items;
  await open(page, at('C:\\'), {
    clean_look: async () => {
      await new Promise((done) => setTimeout(done, 250));
      const items = Array.from({ length: Math.min(1250, total - given) }, (_, i) => {
        const id = given + i;
        const [kind, name] = [kinds[id % 4]!, `자료 ${id}.pdf`];
        return { ...blank!, id, kind, name, path: `C:\\Users\\minji\\Documents\\모음 ${id % 200}\\${name}`, bytes: ((id * 7919) % 100_003) * 1000, modified: NOW - id * 1e6, suggested: kind === 'temp' };
      });
      given += items.length;
      return cleanOf(0, { turn: given, items, searching: given < total ? [...kinds] : [], seen: given * 9 });
    },
  });
  await page.getByRole('button', { name: '더보기' }).first().click();
  await pick(page, '정리와 용량', '디스크 정리');
  const kind = (title: string) => page.getByRole('treeitem', { name: title, exact: true });
  await kind('임시 파일').click();
  await expect(kind('임시 파일')).toHaveAttribute('aria-expanded', 'true');
  const seen: Record<string, { worst: number }> = { '찾는 동안': await watchFrames(page, '', 3000) };
  await expect(page.locator('.clean-over [role="status"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(kind('임시 파일')).toContainText('5,000개');
  await page.evaluate(() => Object.assign(window, {
    kindAt: (title: string) => document.querySelector(`.clean-line[aria-label="${title}"]`)!,
    press: (row: Element, on = '.clean-text') => row.querySelector(on)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })),
    type: (text: string) => {
      const input = document.querySelector<HTMLInputElement>('.toolbar .search input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  }));
  for (const [name, act] of [
    ['갈래를 통째로 빼기', `press(kindAt('임시 파일'), '[data-check]')`], ['갈래를 통째로 고르기', `press(kindAt('임시 파일'), '[data-check]')`],
    ['접기', `press(kindAt('임시 파일'))`], ['펼치기', `press(kindAt('똑같은 파일'))`],
    ['맨 아래로 굴리기', `document.querySelector('.list > .scroller').scrollTop = 1e7`], ['찾는 말로 거르기', `type('자료 77')`], ['그만 거르기', `type('')`],
  ] as const) {
    seen[name] = await watchFrames(page, act, 500);
    await settled(page);
  }
  console.log(Object.entries(seen).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join('\n'));
  for (const [name, { worst }] of Object.entries(seen)) expect(worst, name).toBeLessThan(200);
});
