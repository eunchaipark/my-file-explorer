import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { expect, test } from './app';
import { png } from './made';

test('복사해 붙여넣으면 같은 이름은 묻고, 묻지 않고 덮어쓰지 않는다', async ({ app }) => {
  app.files({ 'A/보고서.txt': '새 내용입니다', 'B/보고서.txt': '원래', 'B/그대로.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('보고서.txt').click();
  await page.keyboard.press('Control+c');
  await app.go(app.path('B'));
  await page.keyboard.press('Control+v');

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('같은 이름이 이미 있습니다');
  await expect(dialog.locator('.compare')).toContainText('더 큼');
  expect(readFileSync(app.path('B/보고서.txt'), 'utf8')).toBe('원래');
  await dialog.getByRole('button', { name: '건너뛰기' }).click();
  await expect(dialog).toHaveCount(0);
  expect(readFileSync(app.path('B/보고서.txt'), 'utf8')).toBe('원래');

  await page.keyboard.press('Control+v');
  await dialog.getByRole('button', { name: '둘 다 보관' }).click();
  await expect(app.row('보고서 (2).txt')).toBeVisible();
  // 새로 생긴 것을 골라 준다.
  await expect.poll(() => app.selected()).toEqual(['보고서 (2).txt']);
  expect(readFileSync(app.path('B/보고서.txt'), 'utf8')).toBe('원래');

  await page.keyboard.press('Control+v');
  await dialog.getByRole('button', { name: '바꾸기' }).click();
  await expect.poll(() => app.read('B/보고서.txt')).toBe('새 내용입니다');
  await page.keyboard.press('Control+z');
  await expect.poll(() => app.read('B/보고서.txt')).toBe('원래');
});

test('복사와 붙여넣기를 연달아 눌러도 방금 복사한 것을 붙여넣는다', async ({ app }) => {
  const names = ['가', '나', '다', '라', '마', '바'];
  app.files(Object.fromEntries(names.map((name) => [`A/${name}.txt`, name])));
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  for (const name of names) {
    await app.row(`${name}.txt`).click();
    await page.evaluate(() => {
      for (const key of ['c', 'v']) {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true, cancelable: true }));
      }
    });
    await expect.poll(() => app.has(`A/${name} - 복사본.txt`)).toBe(true);
  }
  expect(app.read('A/바 - 복사본.txt')).toBe('바');
});

test('복사한 글자와 그림을 붙여넣으면 파일이 된다', async ({ app }) => {
  const picture = png(40, 30, (x, y) => [x * 6, y * 8, 120]);
  app.files({ 'A/가.txt': '', '복사한 것/글자.txt': '첫 줄\n둘째 줄' });
  await app.start({ EXPLORER_COPIED: app.path('복사한 것') });
  const { page } = app;
  await app.go(app.path('A'));
  await expect(app.row('가.txt')).toBeVisible();
  await page.keyboard.press('Control+v');
  await expect(app.toast()).toContainText('복사한 글자를 파일로 붙여넣었습니다');
  const made = () => readdirSync(app.path('A')).filter((name) => name !== '가.txt').sort();
  expect(made()).toEqual([expect.stringMatching(/^글자 \d{4}-\d{2}-\d{2} \d{6}\.txt$/)]);
  expect(app.read(`A/${made()[0]}`)).toBe('첫 줄\n둘째 줄');
  // 생긴 파일이 골라지고, 이름을 고치라고 붙잡지 않는다.
  await expect.poll(() => app.selected()).toEqual(made());
  await expect(page.getByLabel('새 이름')).toHaveCount(0);
  await app.toast().getByRole('button', { name: '실행 취소' }).click();
  await expect.poll(made).toEqual([]);

  // 글자와 그림이 함께 있으면 글자가 먼저고, 그림은 메뉴에서 붙인다.
  app.files({ '복사한 것/그림.png': picture });
  await app.next('clipboard');
  await page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 300 } });
  await expect(app.menu('바로 가기로 붙여넣기')).toHaveCount(0);
  await app.menu('그림으로 붙여넣기').click();
  await expect(app.toast()).toContainText('복사한 그림을 파일로 붙여넣었습니다');
  await expect.poll(made).toEqual([expect.stringMatching(/^그림 .+\.png$/)]);
  expect(readFileSync(app.path('A', made()[0]!)).equals(picture)).toBe(true);
  await expect.poll(() => app.selected()).toEqual(made());

  // 파일을 복사하면 파일이 먼저다.
  await app.row('가.txt').click();
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(app.row('가 - 복사본.txt')).toBeVisible();
  await page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 300 } });
  await expect(app.menu('바로 가기로 붙여넣기')).toBeVisible();
  await expect(app.menu('그림으로 붙여넣기')).toHaveCount(0);
});

test('고른 것을 새 폴더 하나로 묶고, 이름을 짓고, 한 번에 되돌린다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'A/다/속.txt': '속', 'A/라.txt': '라', 'A/마/깊이/가.txt': '깊은 가' });
  await app.start();
  const { page } = app;
  const inside = (name: string) => readdirSync(app.path('A', name)).sort();
  await app.go(app.path('A'));
  await app.row('가.txt').click();
  await app.row('다').click({ modifiers: ['Control'] });
  await app.row('나.txt').click({ modifiers: ['Control'] });
  await page.keyboard.press('Control+g');
  const field = page.getByLabel('새 이름');
  await expect(field).toHaveValue('새 폴더');
  await field.fill('묶음');
  await field.press('Enter');
  await expect(app.row('묶음')).toBeVisible();
  await expect.poll(() => app.selected()).toEqual(['묶음']);
  expect(inside('묶음')).toEqual(['가.txt', '나.txt', '다']);
  expect(app.read('A/묶음/다/속.txt')).toBe('속');
  await expect.poll(() => app.names()).toEqual(['마', '묶음', '라.txt']);

  // 이름을 지은 것을 되돌리고, 묶은 것을 되돌린다.
  await page.keyboard.press('Control+z');
  await expect(app.row('새 폴더')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect.poll(() => app.names()).toEqual(['다', '마', '가.txt', '나.txt', '라.txt']);
  expect(app.has('A/새 폴더')).toBe(false);
  await page.keyboard.press('Control+y');
  await expect.poll(() => app.names()).toEqual(['마', '새 폴더', '라.txt']);
  await page.keyboard.press('Control+z');
  await expect(app.row('가.txt')).toBeVisible();

  // 찾아서 여러 폴더에 흩어져 있던 것을 고르면, 보고 있던 폴더에 묶고 그 폴더로 돌아온다.
  await page.keyboard.press('Control+f');
  await page.getByPlaceholder(/찾기/).fill('가.txt');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await app.names()).length).toBe(2);
  await page.locator('.row').first().click();
  await page.keyboard.press('Control+a');
  await page.locator('.row').first().click({ button: 'right' });
  await app.menu('고른 것으로 새 폴더').click();
  await expect(field).toHaveValue('새 폴더');
  await field.press('Enter');
  await expect.poll(() => app.selected()).toEqual(['새 폴더']);
  expect(inside('새 폴더')).toEqual(['가 (2).txt', '가.txt']);
  await expect(page.getByPlaceholder(/찾기/)).toHaveValue('');
});

test('같은 이름이 여러 개면 모아서 묻고 따로 고를 수 있다', async ({ app }) => {
  app.files({ 'A/1.txt': '새1', 'A/2.txt': '새2', 'A/3.txt': '새3', 'B/1.txt': '옛1', 'B/2.txt': '옛2', 'B/3.txt': '옛3' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.all();
  await page.keyboard.press('Control+x');
  await expect(app.row('1.txt')).toHaveAttribute('data-cut', 'true');
  await app.go(app.path('B'));
  await page.keyboard.press('Control+v');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('같은 이름이 3개 있습니다');
  await dialog.getByRole('group', { name: '모두에 적용' }).getByRole('button', { name: '바꾸기' }).click();
  await dialog.getByRole('group', { name: '2.txt 처리 방법' }).getByRole('button', { name: '건너뛰기' }).click();
  await dialog.getByRole('button', { name: '계속' }).click();
  await expect.poll(() => app.read('B/3.txt')).toBe('새3');
  expect(readFileSync(app.path('B/1.txt'), 'utf8')).toBe('새1');
  expect(readFileSync(app.path('B/2.txt'), 'utf8')).toBe('옛2');
  expect(app.has('A/2.txt')).toBe(true);
  expect(app.has('A/1.txt')).toBe(false);
});

test('이름을 바꾸고, 한꺼번에 바꾸고, 되돌리고 다시 실행한다', async ({ app }) => {
  app.files({ 'A/가.txt': '', 'A/나.txt': '', 'A/다.png': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('가.txt').click();
  await page.keyboard.press('F2');
  const field = page.getByLabel('새 이름');
  // 확장자는 빼고 골라져 있다.
  expect(await field.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart!, input.selectionEnd!))).toBe('가');
  await field.fill('나.txt');
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('같은 이름');
  await page.keyboard.type('무.txt');
  await field.fill('첫째.txt');
  await field.press('Enter');
  await expect(app.row('첫째.txt')).toBeVisible();
  await expect.poll(() => app.selected()).toEqual(['첫째.txt']);

  await app.all();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('사진');
  await expect(page.getByRole('dialog')).toContainText('사진 (1)');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await app.names()).sort()).toEqual(['사진 (1).txt', '사진 (2).png', '사진 (3).txt']);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await app.names()).sort()).toEqual(['나.txt', '다.png', '첫째.txt']);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await app.names()).length === 3 && app.has('A/사진 (1).txt')).toBe(true);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(app.row('가.txt')).toBeVisible();
});

test('이름 바꾸기나 붙여넣기가 끝나기 전에 다른 것을 고르면 고른 것이 그대로 있다', async ({ app }) => {
  app.files({ 'A/가.txt': '', 'A/나.txt': '', 'B/다.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('나.txt').click();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('하.txt');
  await app.row('가.txt').click();
  await expect(app.row('하.txt')).toBeVisible();
  await page.waitForTimeout(200);
  expect(await app.selected()).toEqual(['가.txt']);

  await app.row('하.txt').click();
  await page.keyboard.press('Control+c');
  await app.go(app.path('B'));
  await expect(app.row('다.txt')).toBeVisible();
  // 붙여넣기가 시작되자마자 맨 위의 것을 고른다.
  await page.evaluate(() => {
    const holder = window as unknown as { __emit: (event: string, payload: { type: string }) => void };
    const emit = holder.__emit;
    holder.__emit = (event, payload) => {
      emit(event, payload);
      if (payload.type !== 'jobs') return;
      holder.__emit = emit;
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', code: 'Home', bubbles: true, cancelable: true }));
    };
  });
  await page.keyboard.press('Control+v');
  await expect(app.row('하.txt')).toBeVisible();
  await page.waitForTimeout(200);
  expect(await app.selected()).toEqual(['다.txt']);
  // 그사이 고른 것이 없으면 새로 들어온 것을 골라 준다.
  await page.keyboard.press('Control+v');
  await page.getByRole('dialog').getByRole('button', { name: '둘 다 보관' }).click();
  await expect.poll(() => app.selected()).toEqual(['하 (2).txt']);
});

test('수백 개를 붙여넣거나 되돌려도 앞의 것만이 아니라 모두 골라지고, 다른 곳에 갔다 와도 그대로다', async ({ app }) => {
  app.files({ 'B/': '', ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`A/글 ${String(i + 1).padStart(3, '0')}.txt`, '글'])) });
  await app.start();
  const { page } = app;
  const status = page.locator('footer.status');
  await app.go(app.path('A'));
  await app.all();
  await page.keyboard.press('Control+x');
  await app.go(app.path('B'));
  await page.keyboard.press('Control+v');
  await expect(status).toContainText('300개 선택');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(app.row('B')).toBeVisible();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(status).toContainText('300개 선택');

  await app.go(app.path('A'));
  await expect(status).toContainText('항목 0개');
  await page.keyboard.press('Control+z');
  await expect(status).toContainText('300개 선택');
  // 껐다 켜면 고른 것은 풀려 있다. 일부만 골라져 있으면 모두 고른 줄 알기 쉽다.
  await app.settled();
  await app.restart();
  await expect(app.page.locator('footer.status')).toContainText('항목 300개');
  expect(await app.page.locator('footer.status').textContent()).not.toContain('선택');
});

test('이름을 바꾸면 옛 이름이 도로 보이지 않고, 답이 늦어도 다른 일을 할 수 있다', async ({ app }) => {
  app.files({ 'A/가.txt': '', 'A/나.txt': '', 'A/다.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  // 큰 폴더처럼 목록은 늦게 다시 읽히고, 꺼진 컴퓨터처럼 이름은 시킬 때까지 바뀌지 않게 한다.
  await page.evaluate(() => {
    const held = window as unknown as { __core: (cmd: string, args: unknown) => Promise<unknown>; __let: () => void };
    const core = held.__core;
    const answered = new Promise<void>((done) => (held.__let = done));
    held.__core = async (cmd, args) => {
      if (cmd === 'list_dir') await new Promise((done) => setTimeout(done, 500));
      if (cmd === 'rename' && (args as { name: string }).name.startsWith('늦게')) await answered;
      return core(cmd, args);
    };
  });
  const field = page.getByLabel('새 이름');
  await app.row('가.txt').click();
  await page.keyboard.press('F2');
  await field.fill('바로 바뀐 것.txt');
  const seen = page.evaluate(() => new Promise<string[]>((done) => {
    const names: string[] = [];
    const until = performance.now() + 900;
    const look = () => {
      names.push(...[...document.querySelectorAll('.row')].flatMap((row) => row.querySelector<HTMLElement>('.grip [data-tip]')?.dataset.tip ?? []));
      if (performance.now() < until) requestAnimationFrame(look);
      else done([...new Set(names)]);
    };
    requestAnimationFrame(look);
  }));
  await field.press('Enter');
  expect((await seen).sort()).toEqual(['나.txt', '다.txt', '바로 바뀐 것.txt']);
  expect(await app.selected()).toEqual(['바로 바뀐 것.txt']);

  await app.row('나.txt').click();
  await page.keyboard.press('F2');
  await field.fill('늦게 바뀐 것.txt');
  await field.press('Enter');
  await expect(field).toHaveAttribute('aria-busy', 'true');
  await expect(field).not.toBeFocused();
  await page.keyboard.press('End');
  await expect.poll(() => app.selected()).toEqual(['바로 바뀐 것.txt']);
  await page.evaluate(() => (window as unknown as { __let: () => void }).__let());
  await expect(app.row('늦게 바뀐 것.txt')).toBeVisible();
  await expect(field).toHaveCount(0);
  expect(await app.selected()).toEqual(['바로 바뀐 것.txt']);
});

test('이름을 고치다가 단축키를 누르면 고친 데까지 쓰고 그 일을 한다', async ({ app }) => {
  app.files({ 'A/가.txt': '', 'A/나.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('가.txt').click();
  await page.keyboard.press('F2');
  await page.keyboard.type('고친 이름');
  await page.keyboard.press('Control+t');
  await expect(page.locator('.tab')).toHaveText(['A', '홈']);
  await page.keyboard.press('Control+1');
  await expect(app.row('고친 이름.txt')).toBeVisible();
  await expect(page.getByLabel('새 이름')).toHaveCount(0);
});

test('지우자마자 되돌리면 그 앞에 한 일이 아니라 지운 것이 돌아온다', async ({ app }) => {
  app.files({ 'A/가.txt': '', 'A/나.txt': '', 'A/다.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('가.txt').click();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('바꿈.txt');
  await page.keyboard.press('Enter');
  await expect(app.row('바꿈.txt')).toBeVisible();
  for (const name of ['나.txt', '다.txt']) {
    await app.row(name).click();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Control+z');
    await expect(page.locator('.status')).toContainText('항목 3개');
    await expect.poll(() => app.has(`A/${name}`)).toBe(true);
    expect(app.has('A/바꿈.txt')).toBe(true);
  }
  // 이어서 누르면 그다음 것이 되돌아온다.
  await page.keyboard.press('Control+z');
  await expect(app.row('가.txt')).toBeVisible();
});

test('새 폴더를 만들면 바로 이름을 적고, 지운 것은 휴지통에서 복원한다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await page.keyboard.press('Control+Shift+n');
  const field = page.getByLabel('새 이름');
  await expect(field).toHaveValue('새 폴더');
  await field.fill('자료');
  await field.press('Enter');
  await expect(app.row('자료')).toBeVisible();
  expect(app.has('A/자료')).toBe(true);

  await app.row('가.txt').click();
  await page.keyboard.press('Delete');
  await expect(app.toast()).toContainText('‘가.txt’ 항목을 휴지통으로 옮겼습니다');
  await expect(app.row('가.txt')).toHaveCount(0);
  await app.side('휴지통').click();
  await expect(app.row('가.txt')).toBeVisible();
  await app.row('가.txt').click({ button: 'right' });
  await app.menu('복원').click();
  await expect.poll(() => app.has('A/가.txt')).toBe(true);
  await expect(app.row('가.txt')).toHaveCount(0);

  await app.go(app.path('A'));
  await app.row('나.txt').click();
  await page.keyboard.press('Shift+Delete');
  await expect(page.getByRole('dialog')).toContainText('‘나.txt’ 항목을 완전히 삭제합니다');
  await expect(page.getByRole('dialog')).toContainText('되돌릴 수 없습니다');
  await page.getByRole('button', { name: '취소' }).click();
  expect(app.has('A/나.txt')).toBe(true);
  await page.keyboard.press('Shift+Delete');
  await page.getByRole('dialog').getByRole('button', { name: '삭제' }).click();
  await expect.poll(() => app.has('A/나.txt')).toBe(false);
});

test('여러 개를 고르면 아래 도구막대가 나오고, 다른 폴더로 옮긴다', async ({ app }) => {
  app.files({ 'A/1.txt': '', 'A/2.txt': '', 'A/3.txt': '', 'A/4.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('1.txt').click();
  await expect(page.locator('.pill')).toHaveCount(0);
  await app.row('3.txt').click({ modifiers: ['Shift'] });
  await expect.poll(() => app.selected()).toEqual(['1.txt', '2.txt', '3.txt']);
  await app.row('2.txt').click({ modifiers: ['Control'] });
  await expect.poll(() => app.selected()).toEqual(['1.txt', '3.txt']);
  await expect(page.locator('.status')).toContainText('2개 선택');

  // Ctrl+화살표와 스페이스바
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Space');
  await expect.poll(() => app.selected()).toEqual(['1.txt', '3.txt', '4.txt']);
  await page.keyboard.press('Control+Space');
  await expect.poll(() => app.selected()).toEqual(['1.txt', '3.txt']);

  await page.locator('.pill').getByRole('button', { name: '다른 폴더로' }).click();
  await app.menu('이동').hover();
  await app.menu('다운로드').click();
  await expect.poll(() => app.has('Downloads/1.txt') && app.has('Downloads/3.txt')).toBe(true);
  await expect.poll(() => app.names()).toEqual(['2.txt', '4.txt']);
});

test('지우거나 옮겨서 없어진 것은 고른 것에서도 빠지고, 화살표는 그 자리에서 이어 간다', async ({ app }) => {
  app.files({ ...Object.fromEntries([...'123456789'].map((name) => [`A/${name}.txt`, name])), 'A/끝/': '' });
  await app.start();
  const { page } = app;
  const pill = page.locator('.pill');
  await app.go(app.path('A'));
  await app.row('3.txt').click();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(pill).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(app.row('4.txt')).toHaveCount(0);
  await expect(pill).toHaveCount(0);
  await expect(page.locator('.status')).not.toContainText('선택');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app.selected()).toEqual(['5.txt']);
  await page.keyboard.press('Delete');
  await expect(app.row('5.txt')).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => app.selected()).toEqual(['2.txt']);

  // 맨 끝의 것을 지웠으면 남은 것 가운데 맨 끝이다.
  await app.row('9.txt').click();
  await page.keyboard.press('Delete');
  await expect(app.row('9.txt')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app.selected()).toEqual(['8.txt']);

  // 다른 프로그램이 지운 것만 빠진다.
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(() => app.selected()).toEqual(['6.txt', '7.txt', '8.txt']);
  rmSync(app.path('A/7.txt'));
  await expect(page.locator('.status')).toContainText('2개 선택');
  await expect.poll(() => app.selected()).toEqual(['6.txt', '8.txt']);

  // 끌어서 다른 폴더로 옮긴 것도 빠진다.
  await app.drag(app.row('8.txt'), app.row('끝'));
  await expect.poll(() => app.has('A/끝/6.txt') && app.has('A/끝/8.txt')).toBe(true);
  await expect(app.row('8.txt')).toHaveCount(0);
  await expect(pill).toHaveCount(0);
});

test('이름이 서로 겹치게 한꺼번에 바꿔도, 고른 것과 그 안을 보던 탭이 따라간다', async ({ app }) => {
  app.files({ 'A/묶음 (1)/첫째.txt': '1', 'A/묶음 (2)/둘째.txt': '2', 'A/가/셋째.txt': '3' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A/묶음 (1)'));
  await page.keyboard.press('Control+t');
  await app.go(app.path('A'));
  await app.all();
  await page.keyboard.press('F2');
  await page.getByLabel('새 이름').fill('묶음');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.names()).toEqual(['묶음 (1)', '묶음 (2)', '묶음 (3)']);
  await expect.poll(() => app.selected()).toEqual(['묶음 (1)', '묶음 (2)', '묶음 (3)']);
  expect(app.read('A/묶음 (2)/첫째.txt')).toBe('1');
  await page.getByRole('tab').first().click();
  await expect(app.row('첫째.txt')).toBeVisible();
  await expect(page.getByRole('tab').first()).toContainText('묶음 (2)');
});

test('영역을 끌어 고르고, 선택을 반전하고, 글자로 찾아간다', async ({ app }) => {
  app.files({ 'A/감자.txt': '', 'A/나무.txt': '', 'A/다리.txt': '', 'A/apple.txt': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const first = (await app.row('apple.txt').boundingBox())!;
  const second = (await app.row('감자.txt').boundingBox())!;
  await page.mouse.move(first.x + 330, first.y + 6);
  await page.mouse.down();
  await page.mouse.move(second.x + 20, second.y + 20, { steps: 5 });
  await expect(page.locator('.marquee')).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => app.selected()).toEqual(['apple.txt', '감자.txt']);
  await page.getByRole('button', { name: '더보기' }).click();
  await app.menu('선택 반전').click();
  await expect.poll(() => app.selected()).toEqual(['나무.txt', '다리.txt']);

  await page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 500 } });
  await expect(app.menu('새로 만들기')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);

  await page.keyboard.insertText('ㄷ');
  await expect.poll(() => app.selected()).toEqual(['다리.txt']);
  await page.waitForTimeout(1100);
  await page.keyboard.press('a');
  await expect.poll(() => app.selected()).toEqual(['apple.txt']);
});

test('끌어서 폴더에 넣고, Ctrl을 누르면 복사하고, 다른 디스크로도 옮긴다', async ({ app }) => {
  const long = `${'긴 이름 '.repeat(12)}.txt`;
  app.files({ 'A/폴더/': '', 'A/가.txt': '가', 'A/나.txt': '나', 'A/다.txt': '다', [`A/${long}`]: '' });
  const other = mkdtempSync('/dev/shm/explorer-');
  try {
    await app.start();
    await app.go(app.path('A'));
    const { page } = app;
    const label = page.locator('.drag-label');
    await app.drag(app.row('가.txt'), app.row('폴더'), { before: () => expect(label).toHaveText('1개 이동 · 폴더') });
    await expect.poll(() => app.has('A/폴더/가.txt') && !app.has('A/가.txt')).toBe(true);
    await expect(app.row('가.txt')).toHaveCount(0);

    // 표시의 글자가 짧아져도 포인터 바로 옆에 남고, 창의 오른쪽 끝에서는 밖으로 나가지 않는다.
    await app.drag(app.row(long), { x: 900, y: 20 }, { before: async () => {
      expect((await label.boundingBox())!.x).toBeCloseTo(914, 0);
      await page.mouse.move(page.viewportSize()!.width - 6, 400);
      const box = (await label.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.keyboard.press('Escape');
    } });
    await app.drag(app.row('나.txt'), app.row('폴더'), { keys: ['Control'], before: () => expect(label).toHaveText('1개 복사 · 폴더') });
    await expect.poll(() => app.has('A/폴더/나.txt') && app.has('A/나.txt')).toBe(true);

    await app.invoke('add_favorite', { path: other, label: '외장' });
    // 표시 이름으로 알려 준다. 다른 디스크라도 Shift를 누르면 옮긴다.
    await app.drag(app.row('다.txt'), app.side('외장'), { keys: ['Shift'], before: () => expect(label).toHaveText('1개 이동 · 외장') });
    await expect.poll(() => app.has('A/다.txt')).toBe(false);
    expect(readFileSync(`${other}/다.txt`, 'utf8')).toBe('다');
    await page.keyboard.press('Control+z');
    await expect.poll(() => app.has('A/다.txt')).toBe(true);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('오른쪽 버튼으로 끌면 메뉴가 나오고, Esc를 누르면 그만둔다', async ({ app }) => {
  app.files({ 'A/폴더/': '', 'A/가.txt': '가' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.drag(app.row('가.txt'), app.row('폴더'), { button: 'right' });
  await app.menu('여기에 복사').click();
  await expect.poll(() => app.has('A/폴더/가.txt')).toBe(true);
  expect(app.has('A/가.txt')).toBe(true);

  await app.drag(app.row('가.txt'), app.row('폴더'), { before: () => page.keyboard.press('Escape') });
  await page.waitForTimeout(200);
  expect(app.has('A/가.txt')).toBe(true);
  await expect(page.locator('.drag-label')).toHaveCount(0);
});

test('파일을 끈 채 폴더 위에 머물면 그 폴더가 열린다', async ({ app }) => {
  app.files({ 'A/폴더/안쪽/': '', 'A/가.txt': '가' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.drag(app.row('가.txt'), app.row('폴더'), {
    hold: 900,
    before: async () => {
      await expect(app.row('안쪽')).toBeVisible();
      const box = (await app.row('안쪽').boundingBox())!;
      await page.mouse.move(box.x + 80, box.y + 16, { steps: 3 });
    },
  });
  await expect.poll(() => app.has('A/폴더/안쪽/가.txt')).toBe(true);
});

test('큰 파일을 옮기는 동안 진행률이 나오고 멈추고 취소할 수 있다', async ({ app }) => {
  app.files({ 'A/': '' });
  for (let i = 0; i < 6; i++) writeFileSync(app.path(`A/영상 ${i}.bin`), Buffer.alloc(180 << 20, i));
  const other = mkdtempSync('/dev/shm/explorer-');
  try {
    await app.start();
    const { page } = app;
    await app.go(app.path('A'));
    await app.all();
    await page.keyboard.press('Control+x');
    await app.go(other);
    await page.keyboard.press('Control+v');
    const pill = page.locator('.jobs');
    await expect(pill).toContainText('6개 이동 중');
    await pill.getByRole('button', { name: '일시 정지' }).click();
    await expect(pill).toContainText('6개 일시 정지');
    const before = await pill.locator('small').textContent();
    await page.waitForTimeout(300);
    expect(await pill.locator('small').textContent()).toBe(before);
    // 옮기는 동안에도 다른 폴더를 쓸 수 있다.
    await app.go(app.path('A'));
    await expect(app.row('영상 5.bin')).toBeVisible();
    await pill.getByRole('button', { name: '계속' }).click();
    await pill.getByRole('button', { name: '취소' }).click();
    await expect(pill).toHaveCount(0);
    // 확인이 끝난 것만 옮겨지고, 나머지 원본은 남는다. 어느 쪽에도 없는 파일은 없다.
    const { existsSync } = await import('node:fs');
    for (let i = 0; i < 6; i++) expect(app.has(`A/영상 ${i}.bin`) || existsSync(`${other}/영상 ${i}.bin`)).toBe(true);
    expect(app.has('A/영상 5.bin')).toBe(true);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test('권한이 없는 파일은 끝난 것과 나누어 알리고 다시 시도한다', async ({ app }) => {
  // 관리자로 돌면 권한이 막히지 않으므로, 지울 수 없는 파일 대신 이미 사라진 파일로 확인한다.
  app.files({ 'A/1.txt': '1', 'A/2.txt': '2', 'B/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.all();
  await page.keyboard.press('Control+c');
  rmSync(app.path('A/2.txt'));
  await app.go(app.path('B'));
  await page.keyboard.press('Control+v');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1개를 처리하지 못했습니다');
  await expect(dialog).toContainText('2.txt');
  expect(app.has('B/1.txt')).toBe(true);
  writeFileSync(app.path('A/2.txt'), '돌아옴');
  await dialog.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => app.has('B/2.txt')).toBe(true);
});

test('되돌리지 못한 것은 까닭을 알리고, 고친 다음 다시 시도하면 마저 되돌린다', async ({ app }) => {
  app.files({ 'A/가.txt': '가', 'A/나.txt': '나', 'B/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.all();
  await page.keyboard.press('Control+x');
  await app.go(app.path('B'));
  await page.keyboard.press('Control+v');
  await expect.poll(() => app.has('B/가.txt') && app.has('B/나.txt')).toBe(true);
  writeFileSync(app.path('A/가.txt'), '그사이에 생긴 것');
  await page.keyboard.press('Control+z');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1개를 처리하지 못했습니다');
  await expect(dialog).toContainText('1개는 끝났습니다');
  expect([app.read('A/가.txt'), app.read('A/나.txt')]).toEqual(['그사이에 생긴 것', '나']);
  rmSync(app.path('A/가.txt'));
  await dialog.getByRole('button', { name: '다시 시도' }).click();
  await expect.poll(() => app.read('A/가.txt')).toBe('가');
  expect(app.has('B/가.txt')).toBe(false);
  // 끝난 일도, 옮겨 간 파일을 두고 하는 버튼들도 아래에 남아 있지 않는다.
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.pill')).toHaveCount(0);
});
