/** Windows에서만 되는 것. 여기서는 본보기 자료로 화면이 올바른 일을 시키는지까지 본다. */

import { expect, test, type Page } from '@playwright/test';
import type { BuildGoal } from '../src/bindings/core';
import { APP, bundleOf, HOME, LONG, LONGS, planOf, sample, SITE } from './sample';
import { buildJob, job } from './scenes';
import { expectMenu, OPENS, SENDS, SHIFTS } from './menus';
import { connect, settled } from './shim';
import { at, calls, open, problem, row, side } from './windows';

const DOCS = `${HOME}\\Documents`;

test('누른 곳에 맞는 우클릭 메뉴가 나온다', async ({ page }) => {
  await open(page, at(SITE));
  await row(page, '일정.xlsx').click({ button: 'right' });
  const often = ['잘라내기', '복사', '이름 변경', '휴지통으로 이동'];
  await expectMenu(page, ['엑셀로 열기', '미리보기', '다른 프로그램', SENDS, '압축하기', '경로 복사', '속성', 'Windows 메뉴'], often);
  await row(page, '코드').click({ button: 'right' });
  await expectMenu(page, [
    '열기', '새 탭에서 열기', ['다른 방법으로 열기', ['새 창에서 열기', '나란히 열기', '터미널에서 열기']],
    SENDS, '압축하기', ['정리와 용량', ['폴더 정리', '용량 살펴보기', '크기 계산']], '즐겨찾기 등록',
    '경로 복사', '속성', 'Windows 메뉴',
  ], often);
  await row(page, '기획안.docx').click();
  await row(page, '일정.xlsx').click({ modifiers: ['Control'] });
  await row(page, '일정.xlsx').click({ button: 'right' });
  await expectMenu(page, [
    '모두 열기', '고른 것으로 새 폴더', ['다른 폴더로', ['이동', '복사', '모아 두기']], '압축하기', '경로 복사', '속성', 'Windows 메뉴',
  ], ['잘라내기', '복사', '이름 한꺼번에 변경', '휴지통으로 이동']);
  await page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 520 } });
  const here = ['새 폴더', '붙여넣기', '실행 취소', '새로 고침'];
  const tidy: [string, string[]] = ['정리와 용량', ['폴더 정리', '용량 살펴보기']];
  await expectMenu(page, ['새로 만들기', '보기', '정렬', '묶어 보기', tidy, '터미널에서 열기', '속성', 'Windows 메뉴'], here);
  await page.getByRole('button', { name: '더보기' }).click();
  await expectMenu(page, [
    '새로 만들기', ['고르기', ['모두 선택', '선택 반전']], tidy, ['다른 방법으로 열기', ['터미널에서 열기', '기본 탐색기로 열기']],
    '이름으로 가기', '나란히 보기', ['창', ['새 창', '모든 창 닫기']], '설정',
  ], here);
  await side(page, '작업 SSD').click({ button: 'right' });
  await expectMenu(page, ['열기', '새 탭에서 열기', OPENS, '용량 살펴보기', '디스크 정리', '즐겨찾기 등록', '속성', 'Windows 메뉴']);
  await side(page, '다운로드').click({ button: 'right' });
  await expectMenu(page, ['열기', '새 탭에서 열기', OPENS, '표시 이름 변경', SHIFTS, '즐겨찾기 해제']);
  await page.locator('.tab').first().click({ button: 'right' });
  await expectMenu(page, ['새 탭', '복제', '고정', '나란히 보기', '새 창으로 떼기', '닫기', '다른 탭 모두 닫기', '방금 닫은 탭 열기']);
  await side(page, '휴지통').click();
  await row(page, '지난 시안.png').click({ button: 'right' });
  await expectMenu(page, ['복원', '완전 삭제', '속성', '휴지통 비우기']);
});

test('설정에서 기본 탐색기로 지정하고, 바꾸지 못하면 스위치가 돌아온다', async ({ page }) => {
  let on = false;
  let broken = false;
  await open(page, at(SITE), {
    default_explorer: () => on,
    set_default_explorer: (args: { on: boolean }) => {
      if (broken) throw problem('accessDenied');
      on = args.on;
    },
  });
  await page.getByRole('button', { name: '더보기' }).click();
  await page.locator('.menu-item', { hasText: '설정' }).click();
  const toggle = page.getByRole('checkbox', { name: '기본 탐색기로 지정' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(on).toBe(true);
  broken = true;
  await toggle.click();
  await expect(page.locator('.toast')).toBeVisible();
  await expect(toggle).toBeChecked();
  expect(on).toBe(true);
});

test('미리 볼 수 있는 파일은 메뉴에서도 크게 연다', async ({ page }) => {
  await open(page, at(SITE));
  const title = page.locator('.preview .crumbs h1');
  await row(page, '기획안.docx').click();
  await row(page, '소개 문구.md').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: '미리보기' }).click();
  await expect(title).toHaveText('소개 문구.md');
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);
  // 최근 파일에서 열면, 닫았을 때 홈으로 돌아온다.
  await side(page, '홈').click();
  await page.locator('.recent', { hasText: '첫 화면 시안.png' }).click({ button: 'right' });
  await page.locator('.menu-item', { hasText: '미리보기' }).click();
  await expect(title).toHaveText('첫 화면 시안.png');
  await expect(page.locator('.preview .picture img')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);
  await expect(page.locator('.recent[aria-selected="true"]')).toContainText('첫 화면 시안.png');
});

test('실행 파일과 바로 가기에는 맞는 항목이 더해진다', async ({ page }) => {
  await open(page, at('D:\\백업'), {
    shortcut_target: () => ({ path: 'C:\\Windows\\System32\\calc.exe', exists: true, isDir: false }),
  });
  await row(page, '설치.exe').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: '관리자 권한으로 실행' }).click();
  await expect.poll(() => calls(page, 'run_as_admin')).toEqual([{ path: 'D:\\백업\\설치.exe' }]);
  // 바로 가기의 이름에는 .lnk를 적지 않는다.
  await row(page, '계산기').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: '대상이 있는 폴더 열기' }).click();
  await expect(page.locator('.crumbs')).toContainText('System32');
});

test('Shift를 누르고 우클릭하면 Windows 메뉴가 바로 나온다', async ({ page }) => {
  await open(page, at(SITE));
  const target = (await row(page, '일정.xlsx').boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.click(target.x + 60, target.y + 16, { button: 'right' });
  await expect.poll(() => calls(page, 'windows_menu')).toEqual([{ paths: [`${SITE}\\일정.xlsx`], background: false, x: target.x + 60, y: target.y + 16 }]);
  await expect(page.locator('.menu')).toHaveCount(0);
  await page.mouse.click(target.x + 60, target.y + 300, { button: 'right' });
  await expect.poll(async () => (await calls(page, 'windows_menu')).at(-1)).toMatchObject({ paths: [SITE], background: true });
  await page.keyboard.up('Shift');

  await row(page, '일정.xlsx').click();
  await page.keyboard.press('Alt+Enter');
  await expect.poll(() => calls(page, 'show_properties')).toEqual([{ paths: [`${SITE}\\일정.xlsx`] }]);
});

test('같은 디스크로는 이동, 다른 디스크로는 복사하고 키로 바꾼다', async ({ page }) => {
  await open(page, at(SITE));
  const label = page.locator('.drag-label');
  const from = (await row(page, '일정.xlsx').boundingBox())!;
  const disk = (await side(page, '작업 SSD').boundingBox())!;
  const folder = (await row(page, '코드').boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 3 });
  await page.mouse.move(folder.x + 60, folder.y + 16, { steps: 3 });
  await expect(label).toHaveText('1개 이동 · 코드');
  await page.mouse.move(disk.x + 60, disk.y + 16, { steps: 3 });
  await expect(label).toHaveText('1개 복사 · 작업 SSD (D:)');
  await page.keyboard.down('Shift');
  await expect(label).toHaveText('1개 이동 · 작업 SSD (D:)');
  await page.keyboard.up('Shift');
  await page.keyboard.down('Alt');
  await expect(label).toHaveText('1개 바로 가기 · 작업 SSD (D:)');
  await page.keyboard.up('Alt');
  await page.mouse.up();
  await expect.poll(() => calls(page, 'transfer')).toEqual([{ mode: 'copy', paths: [`${SITE}\\일정.xlsx`], dir: 'D:\\' }]);
});

test('파일을 창 밖으로 끌면 Windows의 끌어 놓기로 넘긴다', async ({ page }) => {
  await open(page, at(SITE));
  const from = (await row(page, '일정.xlsx').boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 3 });
  await page.mouse.move(-20, from.y + 30, { steps: 4 });
  await expect.poll(() => calls(page, 'drag_out')).toEqual([{ paths: [`${SITE}\\일정.xlsx`] }]);
  await page.mouse.up();
});

test('탭과 즐겨찾기를 창 밖에 놓으면 새 창으로 넘긴다', async ({ page }) => {
  await open(page, at(SITE));
  await page.keyboard.press('Control+t');
  const out = async (x: number, y: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 10, y + 10, { steps: 3 });
    await page.mouse.move(x + 10, -30, { steps: 4 });
    // 안에 있는 동안에는 작은 창을 준비만 하고, 나가면 보여 준다. 창 안의 표시는 사라진다.
    await expect.poll(async () => (await calls(page, 'drag_tab')).at(-1)).toMatchObject({ outside: true });
    // 멈추지 않고 포인터를 계속 따라간다.
    const before = (await calls(page, 'drag_tab')).length;
    await page.mouse.move(x + 40, -60);
    await expect.poll(async () => (await calls(page, 'drag_tab')).length).toBeGreaterThan(before);
    await expect(page.locator('.drag-label')).toHaveCount(0);
    await page.mouse.up();
  };
  const tab = (await page.locator('.tab').first().boundingBox())!;
  await out(tab.x + 40, tab.y + 16);
  await expect.poll(() => calls(page, 'drop_tab')).toMatchObject([{ only: false, tab: { panes: [{ at: 0, visits: [{ place: { path: SITE } }] }] } }]);
  // 넘긴 탭은 이 창에서 사라진다.
  await expect(page.locator('.tab')).toHaveCount(1);
  const favorite = (await side(page, '다운로드').boundingBox())!;
  await out(favorite.x + 60, favorite.y + 16);
  await expect.poll(async () => (await calls(page, 'drop_tab')).at(-1)).toMatchObject({ tab: { panes: [{ visits: [{ place: { path: `${HOME}\\Downloads` } }] }] } });

  // Ctrl을 누르고 놓으면 같은 곳이 새 창에 하나 더 열리고, 원래 탭은 남는다. 탭이 하나뿐이어도 창을 옮기지 않는다.
  await expect(page.locator('.tab')).toHaveCount(1);
  await page.keyboard.down('Control');
  const last = (await page.locator('.tab').first().boundingBox())!;
  await out(last.x + 40, last.y + 16);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await calls(page, 'drop_tab')).length).toBe(3);
  expect((await calls(page, 'drop_tab')).at(-1)).toMatchObject({ only: false });
  await page.waitForTimeout(300);
  await expect(page.locator('.tab')).toHaveCount(1);
});

test('탭을 여는 동안 앞의 탭은 제자리에 있다', async ({ page }) => {
  await open(page, at(SITE));
  const seen = page.evaluate(() => new Promise<number[]>((done) => {
    const places = new Set<number>();
    const start = performance.now();
    const look = () => {
      places.add(Math.round(document.querySelector('.tab')!.getBoundingClientRect().left));
      if (performance.now() - start < 900) requestAnimationFrame(look);
      else done([...places]);
    };
    look();
  }));
  await page.keyboard.press('Control+t');
  await page.waitForTimeout(80);
  await page.keyboard.press('Control+t');
  await expect(page.locator('.tab')).toHaveCount(3);
  expect(await seen).toHaveLength(1);
});

test('다른 창에서 끌고 온 탭을 끼워 넣는다', async ({ page }) => {
  const { core } = await open(page, at(SITE));
  await page.keyboard.press('Control+t');
  const [first, second] = [(await page.locator('.tab').first().boundingBox())!, (await page.locator('.tab').nth(1).boundingBox())!];
  const x = second.x + 20;
  core.emit({ type: 'tabOver', data: x });
  await expect(page.locator('.tab-gap')).toBeVisible();
  core.emit({ type: 'tabOver', data: null });
  await expect(page.locator('.tab-gap')).toHaveCount(0);
  const visit = { place: { kind: 'folder', path: DOCS }, order: null, scroll: 0, selected: [`${DOCS}\\회의록 2.docx`], cursor: null };
  core.emit({ type: 'tabDrop', data: { x, tab: { panes: [{ visits: [{ ...visit, place: { kind: 'home' }, selected: [] }, visit], at: 1 }], focus: 0, pinned: false } } });
  await expect(page.locator('.tab')).toHaveCount(3);
  await expect(page.locator('.tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  // 고른 파일과 뒤로 가기 기록도 함께 온다.
  await expect(row(page, '회의록 2.docx')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('.home')).toBeVisible();
  expect(first.x).toBeLessThan(second.x);
});

test('닫을지 묻는 동안 작업이 끝나면 그대로 닫는다', async ({ page }) => {
  const { core } = await open(page, { ...at(SITE), jobs: [job({})] });
  const dialog = page.getByRole('dialog');
  core.emit({ type: 'closing' });
  await expect(dialog).toContainText('작업 1개가 아직 끝나지 않았습니다');
  await dialog.getByRole('button', { name: '취소' }).click();
  await expect(dialog).toHaveCount(0);
  core.emit({ type: 'closing' });
  await expect(dialog).toBeVisible();
  // 옮기지 못한 파일이 있으면 닫지 않고 보여 준다.
  const failure = { path: `${SITE}\\일정.xlsx`, name: '일정.xlsx', error: { code: 'inUse', message: '', path: null, program: '엑셀' } };
  core.emit({ type: 'jobs', data: [job({ phase: 'done', failures: [failure] as never })] });
  await expect(dialog).toHaveCount(0);
  expect(await calls(page, 'leave')).toEqual([]);

  core.emit({ type: 'jobs', data: [job({})] });
  core.emit({ type: 'closing' });
  await expect(dialog).toBeVisible();
  core.emit({ type: 'jobs', data: [] });
  await expect.poll(() => calls(page, 'leave')).toEqual([{ finish: true }]);
});

const inProject = async (page: Page, item: string) => {
  await page.getByRole('button', { name: '프로젝트', exact: true }).click();
  await page.locator('.menu-item', { hasText: item }).first().click();
};

test('인터넷에서 받은 프로젝트는 실수로 Enter를 눌러도 빌드하지 않는다', async ({ page }) => {
  let downloaded = true;
  await open(page, at(APP), { plan_build: ({ path, goal }: { path: string; goal: BuildGoal }) => planOf(path, goal, { downloaded }) });
  const dialog = page.getByRole('dialog');
  await inProject(page, 'APK 만들기');
  await expect(dialog).toContainText('인터넷에서 받은 프로젝트입니다');
  await expect(dialog.locator('code')).toHaveText(planOf(APP, 'releaseApk').command);
  await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await calls(page, 'build')).toEqual([]);

  // 읽고 직접 눌러야 실행한다. 보여 준 명령을 그대로 넘겨, 그사이 달라졌으면 핵심이 거절한다.
  await inProject(page, 'APK 만들기');
  await dialog.getByRole('button', { name: '빌드 실행' }).click();
  await expect.poll(() => calls(page, 'build')).toEqual([{ path: APP, goal: 'releaseApk', agreed: planOf(APP, 'releaseApk').command }]);

  downloaded = false;
  await inProject(page, 'APK 만들기');
  await expect(dialog.getByRole('button', { name: '빌드 실행' })).toBeFocused();
  await expect(dialog).not.toContainText('인터넷에서 받은');
});

test('큰 프로젝트를 묶을 때는 살펴보는 동안 알리고, 다 보면 Enter로 묶는다', async ({ page }) => {
  let show = () => {};
  const seen = new Promise<void>((done) => (show = done));
  await open(page, at(APP), { plan_bundle: async () => { await seen; return bundleOf(APP); }, bundle: () => null });
  const dialog = page.getByRole('dialog');
  await inProject(page, '보내기용으로 묶기');
  await expect(dialog).toContainText('들어갈 파일을 살펴보는 중입니다');
  await expect(dialog.getByRole('button', { name: '묶기' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
  show();
  await expect(dialog).toContainText('빼는 것');
  await expect(dialog.getByRole('button', { name: '묶기' })).toBeFocused();
  // 비밀 파일과 Git 기록은 고르지 않으면 들어가지 않는다.
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page, 'bundle')).toMatchObject([{ path: APP, dest: 'C:\\dev', extras: { git: false, secrets: false } }]);
  await expect(dialog).toHaveCount(0);
});

test('살펴보는 동안 그만두면 핵심도 멈춘다', async ({ page }) => {
  await open(page, at(APP), { plan_bundle: () => new Promise(() => {}) });
  await inProject(page, '보내기용으로 묶기');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const [{ id }] = await calls(page, 'plan_bundle') as [{ id: number }];
  await expect.poll(() => calls(page, 'cancel')).toEqual([{ id }]);
});

test('빌드하는 동안 앱을 닫으면 무엇이 멈추는지 알려 준다', async ({ page }) => {
  const { core } = await open(page, { ...at(APP), jobs: [buildJob({})] });
  const dialog = page.getByRole('dialog');
  core.emit({ type: 'closing' });
  await expect(dialog).toContainText('그만두면 앱이 만들어지지 않습니다');
  await dialog.getByRole('button', { name: '그만두고 닫기' }).click();
  await expect.poll(() => calls(page, 'leave')).toEqual([{ finish: false }]);
});

test('서명이 없는 앱을 만들면 서명하는 방법을 바로 볼 수 있다', async ({ page }) => {
  await open(page, { ...at(APP), jobs: [buildJob({ phase: 'done' }, { caution: 'unsigned' }, ['app-release-unsigned.apk'])] }, { open_website: () => null });
  await page.getByRole('button', { name: '자세히' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('서명이 없어 설치할 수 없습니다');
  await dialog.getByRole('button', { name: '서명하는 방법 보기' }).click();
  await expect.poll(() => calls(page, 'open_website')).toEqual([{ url: 'https://developer.android.com/studio/publish/app-signing' }]);
});

test('묻지 않기로 한 빌드는 설정에서 모두 되돌린다', async ({ page }) => {
  let allowed = [APP, SITE];
  await open(page, at(APP), { allowed_builds: () => allowed, forget_builds: () => { allowed = []; return null; } });
  await page.getByRole('button', { name: '더보기' }).first().click();
  await page.locator('.menu-item', { hasText: '설정' }).last().click();
  const line = page.locator('.setting', { hasText: '모두 다시 묻기' });
  await expect(line).toContainText('프로젝트 2개는 묻지 않고 빌드합니다');
  await line.getByRole('button', { name: '모두 다시 묻기' }).click();
  await expect(line).toContainText('프로젝트마다 처음 한 번 묻습니다');
  await expect(line.getByRole('button', { name: '모두 다시 묻기' })).toBeDisabled();
});

test('컴퓨터가 바빠도 작은 미리보기가 아이콘에 멈추지 않는다', async ({ page }) => {
  await open(page, at(LONGS));
  // 화면이 밀리면 다 그린 바로 다음에 기다리던 타이머가 울리기도 한다. 늘 그 차례로 울리게 한다.
  await page.evaluate(() => {
    const { setTimeout: start, clearTimeout: stop } = window;
    const waiting = new Map<number, () => void>();
    window.setTimeout = ((run: (...args: unknown[]) => void, delay = 0, ...args: unknown[]) => {
      const ring = () => {
        waiting.delete(id);
        run(...args);
      };
      const id = start(ring, delay);
      if (delay > 100) waiting.set(id, ring);
      return id;
    }) as typeof setTimeout;
    window.clearTimeout = (id) => {
      waiting.delete(id as number);
      stop(id);
    };
    new MutationObserver((changes) => {
      if (!changes.some(({ target }) => (target as Element).getAttribute('data-look') === 'ready')) return;
      for (const [id, ring] of [...waiting]) {
        stop(id);
        ring();
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-look'] });
  });
  const take = page.locator('.small-take');
  for (const ext of ['md', 'csv', 'zip', 'txt']) {
    await row(page, `${LONG}.${ext}`).click();
    await expect(take.locator('.shot').last()).toBeVisible();
    await expect(take).toHaveCount(1);
    await expect(take).toHaveAttribute('data-look', 'ready');
    await page.waitForTimeout(400);
    await expect(take, `${ext}: 나온 다음에도 그대로 있다`).toHaveAttribute('data-look', 'ready');
  }
});

test('키보드만으로 영역을 오가고 메뉴를 연다', async ({ page }) => {
  await open(page, at(SITE));
  const area = () => page.evaluate(() => {
    const now = document.activeElement;
    return ['sidebar', 'toolbar', 'panel', 'pane-body'].find((name) => now?.closest(`.${name}`)) ?? now?.tagName;
  });
  await row(page, '일정.xlsx').click();
  expect(await area()).toBe('pane-body');
  // 오른쪽 패널이 다 나와야 거기로도 간다.
  await expect(page.locator('.panel button').first()).toBeVisible();
  const seen: unknown[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('F6');
    seen.push(await area());
  }
  expect(seen).toEqual(['panel', 'sidebar', 'toolbar', 'pane-body']);
  await page.keyboard.press('Shift+F10');
  await expect(page.locator('.menu')).toBeFocused();
  // 맨 윗줄은 옆으로 오가고, 위아래로는 줄 하나로 친다.
  const cells = page.locator('.menu-cell');
  for (const [key, at] of [['ArrowDown', 0], ['ArrowRight', 1], ['ArrowLeft', 0], ['ArrowLeft', 3], ['ArrowUp', 3], ['ArrowRight', 0], ['ArrowRight', 1]] as const) {
    await page.keyboard.press(key);
    await expect(cells.nth(at)).toBeFocused();
  }
  await expect(page.locator('.menu-item').first()).toHaveText(/엑셀로 열기/);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.menu-item').first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(cells.first()).toBeFocused();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('.menu-item').nth(i)).toBeFocused();
  }
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.menu')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.row[aria-selected="true"]')).toContainText('소개 문구.md');

  await page.keyboard.press('Control+Shift+e');
  await expect(side(page, 'Projects')).toBeVisible();
  await page.keyboard.press('F11');
  await expect.poll(async () => (await calls(page, 'plugin:window|set_fullscreen')).length).toBe(1);
});

test('글자가 200%여도 아래쪽에서 연 메뉴가 모두 보인다', async ({ page }) => {
  await open(page, { ...at(DOCS), textScale: 2 });
  await row(page, '제주 일정.hwp').click({ button: 'right' });
  const box = (await page.locator('.menu').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(8);
  expect(box.y + box.height).toBeLessThanOrEqual(792);
  expect(await page.locator('.menu').evaluate((menu) => menu.scrollHeight - menu.clientHeight)).toBeLessThanOrEqual(1);
});

test('열 수 없는 폴더는 까닭과 할 수 있는 일을 알려 준다', async ({ page }) => {
  const codes: Record<string, string> = { 'C:\\잠김': 'accessDenied', 'E:\\': 'disconnected' };
  await open(page, { tabs: { tabs: Object.keys(codes).map((path) => ({ panes: [{ visits: [{ place: { kind: 'folder', path }, order: null, scroll: 0, selected: [], cursor: null }], at: 0 }], focus: 0, pinned: false })), active: 0 } }, {
    list_dir: ({ path }: { path: string }) => { throw { code: codes[path], message: '', path, program: null }; },
  });
  const empty = page.locator('.empty');
  await expect(empty).toContainText('이 폴더를 열 권한이 없습니다');
  await empty.getByRole('button', { name: '기본 탐색기로 열기' }).click();
  await expect.poll(() => calls(page, 'open_in_explorer')).toEqual([{ path: 'C:\\잠김' }]);
  await page.keyboard.press('Control+2');
  await expect(empty).toContainText('연결이 끊긴 디스크입니다');
  await empty.getByRole('button', { name: '홈으로' }).click();
  await expect(page.locator('.home')).toBeVisible();
});

// ── 디스크 말고 탐색기에 있던 곳 ──────────────────────────────

const NETWORK = '\\\\';
const NAS = '\\\\NAS';

test('원래 탐색기의 왼쪽 목록에 있던 것이 모두 있다', async ({ page }) => {
  const { core } = await open(page, {});
  const names = () => page.locator('.side-item .cut').allTextContents();
  expect(await names()).toEqual([
    '홈', '이름으로 가기', '바탕화면', '다운로드', '문서', '사진', '음악', '동영상', '홈페이지 리뉴얼', '영상 원본', '제주 2026',
    '집 NAS', '회사 자료', '작업실 PC',
    '로컬 디스크 (C:)', '작업 SSD (D:)', '민지의 S24', '네트워크', 'Linux', '휴지통',
  ]);
  // 홈은 탭과 같은 줄에 있어서 그 위에 빈칸이 없다.
  const [home, tab] = [(await side(page, '홈').boundingBox())!, (await page.locator('.tab').first().boundingBox())!];
  expect(home.y + home.height / 2).toBeCloseTo(tab.y + tab.height / 2, 0);

  await side(page, '민지의 S24').click();
  await expect(row(page, 'DCIM')).toBeVisible();
  await expect(page.locator('.tab').first()).toContainText('민지의 S24');
  await expect(page.locator('.side-item[aria-current]')).toHaveText(['민지의 S24']);

  // 휴대폰을 끊거나 클라우드를 설치하면 바로 바뀐다.
  core.emit({ type: 'locations', data: [{ kind: 'cloud', name: 'OneDrive - 개인', path: `${HOME}\\OneDrive` }, { kind: 'network', name: '네트워크', path: NETWORK }] });
  await expect.poll(async () => (await names()).slice(-4)).toEqual(['작업 SSD (D:)', 'OneDrive - 개인', '네트워크', '휴지통']);
});

test('켜는 동안 알아낸 디스크와 위치도 빠뜨리지 않는다', async ({ page }) => {
  const core: ReturnType<typeof sample> = sample({}, {
    // 첫 상태를 읽은 다음, 그 답이 화면에 닿기 전에 바뀌었다.
    boot: async () => {
      core.emit({ type: 'disks', data: core.boot.disks });
      core.emit({ type: 'locations', data: core.boot.locations });
      await new Promise((done) => setTimeout(done, 200));
      return { ...core.boot, disks: [], locations: [] };
    },
  });
  await connect(page, core);
  await page.goto('/');
  await expect(side(page, '로컬 디스크')).toBeVisible();
  await expect(side(page, '네트워크')).toBeVisible();
});

test('네트워크에서 컴퓨터와 공유 폴더를 거쳐 들어간다', async ({ page }) => {
  await open(page, {});
  const crumbs = page.locator('.crumbs button');
  await side(page, '네트워크').click();
  await expect(row(page, 'NAS')).toBeVisible();
  await expect(crumbs).toHaveText(['네트워크']);
  await expect(page.locator('.star')).toHaveCount(0);

  // 컴퓨터는 파일이 아니라서 옮기거나 지우는 일이 없다.
  await row(page, 'NAS').click();
  for (const key of ['Control+c', 'Control+x', 'Control+v', 'F2', 'Delete', 'Shift+Delete', 'Alt+Enter', 'Control+Shift+n']) await page.keyboard.press(key);
  await row(page, 'NAS').click({ button: 'right' });
  await expectMenu(page, ['열기', '새 탭에서 열기', OPENS, '주소 연결', '주소 복사', '기본 탐색기로 열기']);
  await page.keyboard.press('Control+a');
  await expect(page.locator('.status')).toContainText('2개 선택');
  await expect(page.locator('[data-tools]')).toHaveCount(0);
  await row(page, 'NAS').click();
  await page.keyboard.press('Enter');

  await expect(crumbs).toHaveText(['네트워크', 'NAS']);
  await row(page, '가족 사진').click({ button: 'right' });
  await expectMenu(page, ['열기', '새 탭에서 열기', OPENS, '주소 연결', '즐겨찾기 등록', '주소 복사', '기본 탐색기로 열기']);
  await row(page, '가족 사진').dblclick();
  await expect(row(page, '제주 바다.jpg')).toBeVisible();
  await expect(crumbs).toHaveText(['네트워크', 'NAS', '가족 사진']);
  await expect(page.locator('.star')).toBeVisible();

  // 위로 올라가면 방금 나온 것이 골라져 있다.
  await page.keyboard.press('Alt+ArrowUp');
  await expect(row(page, '가족 사진')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+ArrowUp');
  await expect(row(page, 'NAS')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: '상위 폴더' })).toBeDisabled();

  for (const cmd of ['copy', 'paste', 'trash', 'delete', 'rename', 'show_properties', 'new_folder', 'windows_menu']) expect(await calls(page, cmd), cmd).toEqual([]);
  // 바뀌는지 지켜보는 것은 폴더뿐이다.
  const watched = (await calls(page, 'watch') as { dirs: string[] }[]).flatMap(({ dirs }) => dirs);
  expect(watched).toContain(`${NAS}\\가족 사진`);
  expect(watched).not.toContain(NAS);
  expect(watched).not.toContain(NETWORK);
});

test('네트워크를 찾는 동안 찾은 것부터 보여 주고, 떠나면 그만 찾는다', async ({ page }) => {
  const { core } = await open(page, {}, { list_dir: () => new Promise(() => {}) });
  await side(page, '네트워크').click();
  await expect(page.locator('.empty')).toContainText('찾는 중');
  const { id } = (await calls(page, 'list_dir') as { id: number; path: string }[]).find(({ path }) => path === NETWORK)!;
  const nas = { name: 'NAS', path: NAS, isDir: true, size: 0, modified: 0, created: 0, hidden: false, system: false, readOnly: false, isLink: false };
  core.emit({ type: 'listing', data: { id, entries: [nas] } });
  await expect(row(page, 'NAS')).toBeVisible();
  await expect(page.locator('.status')).toHaveText('항목 1개 · 찾는 중');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(page.locator('.home')).toBeVisible();
  expect(await calls(page, 'cancel')).toEqual([{ id }]);

  await side(page, '네트워크').click();
  await page.locator('.empty').getByRole('button', { name: '취소' }).click();
  await expect(page.locator('.home')).toBeVisible();
});

test('다른 컴퓨터에 연결하지 못하면 까닭과 할 수 있는 일을 알려 준다', async ({ page }) => {
  let code: string | null = 'disconnected';
  await open(page, at(NAS), {
    list_dir: ({ path }: { path: string }) => {
      if (code) throw { code, message: '', path, program: null };
      return [];
    },
  });
  const empty = page.locator('.empty');
  await expect(empty).toContainText('‘NAS’에 연결할 수 없습니다');
  await empty.getByRole('button', { name: '주소 편집' }).click();
  await expect(page.getByLabel('경로 입력')).toHaveValue(NAS);
  await page.keyboard.press('Escape');

  code = 'accessDenied';
  await empty.getByRole('button', { name: '다시 연결' }).click();
  await expect(empty).toContainText('‘NAS’에 로그인해야 볼 수 있습니다');
  await empty.getByRole('button', { name: '주소 연결' }).click();
  await expect(page.getByLabel('주소', { exact: true })).toHaveValue(NAS);
  await expect(page.getByLabel('아이디')).toBeFocused();
  await page.keyboard.press('Escape');
  await empty.getByRole('button', { name: '기본 탐색기로 열기' }).click();
  await expect.poll(() => calls(page, 'open_in_explorer')).toEqual([{ path: NAS }]);

  // 거기서 로그인하고 이 창으로 돌아오면 바로 열린다.
  code = null;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(empty).toContainText('공유한 폴더가 없습니다');
  await side(page, '네트워크').click();
  await expect(empty).toContainText('찾은 컴퓨터가 없습니다');
  await empty.getByRole('button', { name: '주소 입력' }).click();
  await expect(page.getByLabel('경로 입력')).toBeFocused();
  await page.keyboard.press('Escape');

  code = 'disconnected';
  await side(page, '민지의 S24').click();
  await expect(empty).toContainText('휴대폰에 연결할 수 없습니다');
  await expect(empty.getByRole('button')).toHaveText(['다시 연결']);
});

test('사이드바에서 네트워크와 Linux를 펼친다', async ({ page }) => {
  await open(page, at(`${NAS}\\가족 사진`));
  await expect(row(page, '제주 바다.jpg')).toBeVisible();
  // 지금 폴더까지 한 번에 펼친다.
  await page.keyboard.press('Control+Shift+e');
  await expect(page.locator('.side-item[aria-current]')).toHaveText(['가족 사진']);
  await expect(side(page, 'LIVINGROOM-PC')).toBeVisible();
  await side(page, 'LIVINGROOM-PC').click({ button: 'right' });
  await expectMenu(page, ['열기', '새 탭에서 열기', OPENS, '주소 연결', '주소 복사', '기본 탐색기로 열기']);
  await side(page, 'Linux').focus();
  await page.keyboard.press('ArrowRight');
  await side(page, 'Ubuntu').click();
  await expect(row(page, 'home')).toBeVisible();
  await expect(page.locator('.crumbs button')).toHaveText(['Linux', 'Ubuntu']);
});

test('공유 폴더는 끌어서 등록하고, 휴대폰으로 끌면 복사한다', async ({ page }) => {
  await open(page, at(NETWORK));
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x + 60, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 80, from.y + 30, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
  };
  const first = (await side(page, '바탕화면').boundingBox())!;
  const top = { x: first.x + 60, y: first.y + 2 };
  await drag((await row(page, 'NAS').boundingBox())!, top);
  await expect(page.locator('.drag-label')).toContainText('NAS');
  await expect(page.locator('.side-line')).toHaveCount(0);
  await page.mouse.up();
  expect(await calls(page, 'add_favorite')).toEqual([]);

  await row(page, 'NAS').dblclick();
  await drag((await row(page, '가족 사진').boundingBox())!, top);
  await expect(page.locator('.side-line')).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(() => calls(page, 'add_favorite')).toMatchObject([{ path: `${NAS}\\가족 사진`, at: 0 }]);

  await side(page, '홈페이지 리뉴얼').click();
  const phone = (await side(page, '민지의 S24').boundingBox())!;
  await drag((await row(page, '일정.xlsx').boundingBox())!, { x: phone.x + 60, y: phone.y + 16 });
  await expect(page.locator('.drag-label')).toHaveText('1개 복사 · 민지의 S24');
  // 컴퓨터를 고르기 전에는 놓을 자리가 아니다.
  const network = (await side(page, '네트워크').boundingBox())!;
  await page.mouse.move(network.x + 60, network.y + 16, { steps: 3 });
  await expect(page.locator('.drag-label')).not.toContainText('네트워크');
  await page.mouse.up();
  expect(await calls(page, 'transfer')).toEqual([]);
});

test('폴더를 고르는 창에서도 휴대폰과 네트워크로 들어간다', async ({ page }) => {
  await open(page, at(SITE));
  await page.getByRole('button', { name: '폴더 등록' }).click();
  const dialog = page.getByRole('dialog');
  const item = (name: string) => dialog.getByRole('option', { name, exact: true });
  await expect(item('민지의 S24')).toBeVisible();
  await item('네트워크').dblclick();
  await item('NAS').dblclick();
  await expect(item('가족 사진')).toBeVisible();
  // 컴퓨터 자체는 폴더가 아니다.
  await dialog.getByRole('button', { name: '등록', exact: true }).click();
  await expect(dialog.getByRole('alert')).toHaveText('그 안에 있는 폴더를 골라 주세요');
  await item('가족 사진').click();
  await dialog.getByRole('button', { name: '등록', exact: true }).click();
  await expect.poll(() => calls(page, 'add_favorite')).toMatchObject([{ path: `${NAS}\\가족 사진` }]);
});

test('휴지통에 있는 것은 끌어서 꺼내지 않는다', async ({ page }) => {
  await open(page, { tabs: { tabs: [{ panes: [{ visits: [{ place: { kind: 'trash' }, order: null, scroll: 0, selected: [], cursor: null }], at: 0 }], focus: 0, pinned: false }], active: 0 } });
  const from = (await row(page, '지난 시안.png').boundingBox())!;
  const to = (await side(page, '다운로드').boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 24, { steps: 3 });
  await page.mouse.move(to.x + 60, to.y + 16, { steps: 4 });
  await expect(page.locator('.drag-label')).toHaveCount(0);
  await page.mouse.up();
  expect(await calls(page, 'transfer')).toEqual([]);
});

test('완전 삭제는 몇 개인지 알리고 확인한 뒤에 한다', async ({ page }) => {
  await open(page, at(DOCS));
  await row(page, '회의록 1.docx').click();
  await row(page, '회의록 3.docx').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Shift+Delete');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('3개를 완전히 삭제합니다');
  await expect(dialog).toContainText('되돌릴 수 없습니다');
  await dialog.getByRole('button', { name: '취소' }).click();
  expect(await calls(page, 'delete')).toEqual([]);
  await page.keyboard.press('Shift+Delete');
  await dialog.getByRole('button', { name: '삭제' }).click();
  await expect.poll(async () => (await calls(page, 'delete')).length).toBe(1);
});

test('사라지는 모습은 잠깐만 남고, 누를 수도 읽을 수도 없다', async ({ page }) => {
  await open(page, at(SITE));
  await row(page, '일정.xlsx').click({ button: 'right' });
  await expect(page.locator('.menu')).toBeVisible();
  await settled(page);
  await page.keyboard.press('Escape');
  // 메뉴는 곧바로 없어지고, 보이는 것은 그림자뿐이다.
  await expect(page.locator('.menu')).toHaveCount(0);
  await expect(page.locator('.stage')).toHaveAttribute('inert', '');
  await expect(page.locator('.stage')).toHaveCSS('pointer-events', 'none');
});
