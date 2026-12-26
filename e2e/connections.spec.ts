/** 등록한 주소. 앞의 것들은 진짜 핵심으로, 뒤의 것들은 본보기 자료로 본다. */

import { readdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type App } from './app';
import { expectMenu, OPENS, SENDS, SHIFTS } from './menus';
import { CONNECTIONS, HOME, NAS, PHOTOS, SITE } from './sample';
import { at, calls, open, problem, row, side } from './windows';

/** 가짜 네트워크의 공유 폴더. `.login`에 적은 아이디와 비밀번호로만 들어간다. */
const SHARE = 'shares/nas/자료';
const LOGIN = { [`${SHARE}/.login`]: 'minji 바른-s3cret\n' };

const field = (app: App, name: string) => app.page.getByLabel(name, { exact: true });
const button = (app: App, name: string) => app.page.getByRole('button', { name, exact: true });
/** 접속하고 끊은 일을 적어 둔 것 */
const network = (app: App) => (app.read('shares/.log') ?? '').split('\n').filter(Boolean);

/** 사이드바의 더하기로 등록한다. */
async function register(app: App, { share = SHARE, name = '집 NAS', user = '', password = '', readOnly = true, save = true } = {}) {
  await button(app, '주소 연결').click();
  await field(app, '주소').fill(app.path(share));
  await field(app, '아이디').fill(user);
  await field(app, '비밀번호').fill(password);
  await field(app, '표시 이름').fill(name);
  if (!save) await app.page.getByText('비밀번호 저장').click();
  if (!readOnly) await app.page.getByText('보기 전용', { exact: true }).last().click();
  await app.page.keyboard.press('Enter');
  await expect(app.page.getByRole('dialog')).toHaveCount(0);
  await expect(app.side(name)).toHaveAttribute('aria-current', 'page');
}

test('주소를 넣어 열고, 다시 켜도 사이드바에서 한 번에 다시 연다', async ({ app }) => {
  app.files({ ...LOGIN, [`${SHARE}/가족 사진/할머니 생신.jpg`]: 10 });
  await app.start();
  const { page } = app;
  await button(app, '주소 연결').click();
  await expect(field(app, '주소')).toBeFocused();
  // 주소를 알아보기 전에는 주소 칸만 보인다.
  await expect(field(app, '아이디')).toHaveCount(0);
  await field(app, '주소').fill(app.path(SHARE));
  await expect(page.getByText('공유 폴더(SMB)로 연결합니다')).toBeVisible();
  await field(app, '아이디').fill('minji');
  await field(app, '비밀번호').fill('틀린-것');
  await field(app, '표시 이름').fill('집 NAS');
  await page.keyboard.press('Enter');

  // 틀리면 창을 닫지 않고 까닭을 적는다. 비밀번호가 골라져 있어 바로 다시 적으면 된다.
  await expect(page.getByRole('alert')).toHaveText('아이디나 비밀번호가 맞지 않습니다');
  await expect(app.side('집 NAS')).toHaveCount(0);
  await expect(field(app, '비밀번호')).toBeFocused();
  await page.keyboard.type('바른-s3cret');
  await page.keyboard.press('Enter');
  await expect(app.row('가족 사진')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(app.side('집 NAS')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.crumbs button')).toHaveText(['집 NAS']);
  await expect(page.locator('.status')).toContainText('보기 전용');
  // 목록에 포커스가 있어 키보드로 이어서 쓸 수 있다.
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => app.selected()).toEqual(['가족 사진']);

  await app.restart();
  const before = network(app).length;
  await expect(app.page.locator('.empty')).toContainText('아직 연결하지 않았습니다');
  await app.page.waitForTimeout(300);
  expect(network(app).length, '켤 때는 접속하지 않는다').toBe(before);
  await app.side('바탕화면').click();
  await app.side('집 NAS').click();
  await expect(app.row('가족 사진')).toBeVisible();
  await app.row('가족 사진').dblclick();
  await expect(app.row('할머니 생신.jpg')).toBeVisible();
  await expect(app.page.locator('.crumbs button')).toHaveText(['집 NAS', '가족 사진']);

  // 비밀번호는 맡겨 두는 곳에만 있고, 앱의 데이터에는 어떤 모양으로도 없다.
  const files = readdirSync(app.path('.app'), { recursive: true, withFileTypes: true }).filter((file) => file.isFile());
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const bytes = readFileSync(join(file.parentPath, file.name));
    for (const password of ['바른-s3cret', '틀린-것']) {
      expect(bytes.includes(password) || bytes.includes(Buffer.from(password, 'utf16le')), file.name).toBe(false);
    }
  }
  expect(readdirSync(app.path('shares/.vault'))).toHaveLength(1);
});

test('비밀번호를 틀린 뒤 고쳐 넣으면 열려던 폴더가 바로 열린다', async ({ app }) => {
  app.files({ ...LOGIN, [`${SHARE}/가족 사진/2026 제주/바다.jpg`]: 10 });
  await app.start();
  await register(app, { user: 'minji', password: '바른-s3cret', save: false });
  await app.go(app.path(`${SHARE}/가족 사진/2026 제주`));
  await app.page.getByRole('button', { name: '즐겨찾기 등록' }).click();
  await expect(app.side('2026 제주')).toBeVisible();
  await app.side('바탕화면').click();

  // 저장하지 않았으니 다시 켜면 묻는다. 연결한 곳 안의 폴더도 마찬가지다.
  await app.restart();
  const { page } = app;
  await app.side('2026 제주').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('집 NAS에 로그인');
  await expect(field(app, '아이디')).toHaveValue('minji');
  await expect(field(app, '비밀번호')).toBeFocused();
  await page.keyboard.type('틀린-것');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toHaveText('아이디나 비밀번호가 맞지 않습니다');
  await page.keyboard.type('바른-s3cret');
  await page.keyboard.press('Enter');
  await expect(app.row('바다.jpg')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.crumbs button')).toHaveText(['집 NAS', '가족 사진', '2026 제주']);

  // 그만두면 까닭과 할 수 있는 일이 남고, 거기서 다시 로그인할 수 있다.
  await app.side('바탕화면').click();
  await app.restart();
  await app.side('집 NAS').click();
  await expect(field(app, '비밀번호')).toBeFocused();
  await app.page.keyboard.press('Escape');
  await expect(app.page.locator('.empty')).toContainText('집 NAS와 연결하려면 로그인해야 합니다');
  await app.page.locator('.empty').getByRole('button', { name: '로그인' }).click();
  await field(app, '비밀번호').fill('바른-s3cret');
  await app.page.keyboard.press('Enter');
  await expect(app.row('가족 사진')).toBeVisible();
});

test('보기 전용으로 연결한 곳은 허락해야 바뀐다', async ({ app }) => {
  app.files({ [`${SHARE}/가.txt`]: '가', [`${SHARE}/나.txt`]: '나', 'Work/올릴 것.txt': '내용' });
  await app.start();
  const { page } = app;
  await register(app);
  const dialog = page.getByRole('dialog');
  const refuse = async (act: () => Promise<unknown>) => {
    await act();
    await expect(dialog).toContainText('보기 전용으로 연결되어 있습니다');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  };
  // 정리는 통째로 바꾸는 일이라, 허락하기 전에는 메뉴에도 없다.
  const more = page.getByRole('button', { name: '더보기' }).first();
  await more.click();
  await expect(page.getByRole('menuitem', { name: '용량 살펴보기' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '정리와 용량' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '폴더 정리' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await app.row('가.txt').click();
  for (const key of ['F2', 'Delete', 'Shift+Delete', 'Control+Shift+n']) await refuse(() => page.keyboard.press(key));
  await app.go(app.path('Work'));
  await app.row('올릴 것.txt').click();
  await page.keyboard.press('Control+c');
  await app.side('집 NAS').click();
  await expect(app.row('가.txt')).toBeVisible();
  await refuse(() => page.keyboard.press('Control+v'));
  // 끌어다 놓아도, 다른 곳으로 옮기려 해도 묻는다.
  await refuse(() => app.drag(app.row('가.txt'), app.side('바탕화면'), { keys: ['Shift'] }));
  await refuse(() => page.keyboard.press('Control+x'));
  expect(readdirSync(app.path(SHARE)).sort()).toEqual(['가.txt', '나.txt']);

  // 허락하면 하려던 일이 그대로 이어진다.
  await app.side('집 NAS').click();
  await app.row('가.txt').click();
  await page.keyboard.press('F2');
  await button(app, '수정 허용').click();
  await expect(page.locator('.row input')).toBeFocused();
  await page.keyboard.type('다');
  await page.keyboard.press('Enter');
  await expect(app.row('다.txt')).toBeVisible();
  await expect(page.locator('.status')).not.toContainText('보기 전용');

  await app.go(app.path('Work'));
  await app.row('올릴 것.txt').click();
  await page.keyboard.press('Control+c');
  await app.side('집 NAS').click();
  await expect(app.row('다.txt')).toBeVisible();
  await page.keyboard.press('Control+v');
  await expect(app.row('올릴 것.txt')).toBeVisible();
  // 다른 컴퓨터에는 휴지통이 없을 수 있어 되돌릴 수 없다고 알린다.
  await app.row('나.txt').click();
  await page.keyboard.press('Delete');
  await expect(dialog).toContainText('‘나.txt’ 항목을 완전히 삭제합니다');
  await button(app, '삭제').click();
  await expect(app.row('나.txt')).toHaveCount(0);
  await expect.poll(() => readdirSync(app.path(SHARE)).sort()).toEqual(['다.txt', '올릴 것.txt']);
});

test('보던 중에 끊기면 목록은 두고 알리며, 다시 연결하면 새로 읽는다', async ({ app }) => {
  app.files({ [`${SHARE}/문서/가.txt`]: '가' });
  await app.start();
  const { page } = app;
  await register(app);
  await app.row('문서').dblclick();
  await expect(app.row('가.txt')).toBeVisible();

  renameSync(app.path('shares/nas'), app.path('shares/꺼진 것'));
  await page.keyboard.press('F5');
  const notice = page.locator('.notice');
  await expect(notice).toContainText('집 NAS와 연결이 끊겼습니다');
  await expect(app.row('가.txt')).toBeVisible();
  await expect(app.side('집 NAS')).toContainText('끊김');
  await notice.getByRole('button').click();
  await expect(app.toast()).toContainText('연결할 수 없습니다. 주소와 네트워크를 확인해 주세요');

  renameSync(app.path('shares/꺼진 것'), app.path('shares/nas'));
  app.files({ [`${SHARE}/문서/나.txt`]: '나' });
  await notice.getByRole('button', { name: '다시 연결' }).click();
  await expect(app.row('나.txt')).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(app.side('집 NAS')).not.toContainText('끊김');

  // 직접 끊어도 같다.
  await app.side('집 NAS').click({ button: 'right' });
  await app.menu('연결 끊기').click();
  await expect(notice).toContainText('집 NAS와 연결이 끊겼습니다');
  expect(network(app).at(-1)).toBe('disconnect 자료');
  await app.side('집 NAS').click({ button: 'right' });
  await app.menu('다시 연결').click();
  await expect(notice).toHaveCount(0);
});

test('경로 칸에 처음 보는 주소를 넣으면 연결하는 창이 나온다', async ({ app }) => {
  app.files({ [`${SHARE}/문서/가.txt`]: '가' });
  await app.start();
  const { page } = app;
  await page.keyboard.press('Control+l');
  await page.getByLabel('경로 입력').fill(app.path(`${SHARE}/문서`));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toContainText('주소 연결');
  await expect(field(app, '주소')).toHaveValue(app.path(`${SHARE}/문서`));
  await field(app, '표시 이름').fill('집 NAS');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(app.side('집 NAS')).toBeVisible();

  // 등록한 다음에는 묻지 않고 바로 연다.
  await app.side('바탕화면').click();
  await app.go(app.path(`${SHARE}/문서`));
  await expect(app.row('가.txt')).toBeVisible();
});

test('연결의 이름, 차례, 주소를 바꾸고 목록에서 뺀다', async ({ app }) => {
  app.files({ [`${SHARE}/가.txt`]: '가', 'shares/files/공용/나.txt': '나', 'shares/files/새 공용/다.txt': '다' });
  await app.start();
  const { page } = app;
  await register(app);
  await register(app, { share: 'shares/files/공용', name: '회사 자료' });
  const names = async () => (await app.sides()).filter((name) => ['집 NAS', '회사 자료', '사무실'].includes(name));
  expect(await names()).toEqual(['집 NAS', '회사 자료']);
  await app.settled();
  await app.drag(app.side('회사 자료'), app.side('집 NAS'), {
    before: async () => {
      const box = (await app.side('집 NAS').boundingBox())!;
      await page.mouse.move(box.x + 60, box.y + 3);
      await expect(page.locator('.side-line')).toHaveCount(1);
    },
  });
  await expect.poll(names).toEqual(['회사 자료', '집 NAS']);
  await app.side('회사 자료').click({ button: 'right' });
  await app.pick('자리 옮기기', '아래로 이동');
  await expect.poll(names).toEqual(['집 NAS', '회사 자료']);

  await app.side('회사 자료').click({ button: 'right' });
  await app.menu('표시 이름 변경').click();
  await field(app, '표시 이름').fill('사무실');
  await page.keyboard.press('Enter');
  await expect.poll(names).toEqual(['집 NAS', '사무실']);
  await expect(page.locator('.crumbs button')).toHaveText(['사무실']);

  // 주소를 바꾸면 보고 있던 탭도 새 주소를 따라간다. 안 되는 주소면 그대로 남는다.
  await app.side('사무실').click({ button: 'right' });
  await app.menu('주소 편집').click();
  await expect(field(app, '표시 이름')).toHaveValue('사무실');
  await field(app, '주소').fill(app.path('shares/files/없는 폴더'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('공유 폴더를 찾을 수 없습니다');
  await field(app, '주소').fill(app.path('shares/files/새 공용'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(app.row('다.txt')).toBeVisible();

  await app.restart();
  await expect.poll(names).toEqual(['집 NAS', '사무실']);
  await app.side('사무실').click({ button: 'right' });
  await app.menu('목록에서 빼기').click();
  await expect(app.page.getByRole('dialog')).toContainText('그곳에 있는 파일은 그대로입니다');
  await button(app, '빼기').click();
  await expect.poll(names).toEqual(['집 NAS']);
  expect(app.has('shares/files/새 공용/다.txt')).toBe(true);
});

test('연결한 곳의 파일을 내려받고, 옮긴 파일의 이름도 이어서 바꾼다', async ({ app }) => {
  app.files({ [`${SHARE}/가.txt`]: '가', [`${SHARE}/나.txt`]: '나' });
  await app.start();
  const { page } = app;
  await register(app, { readOnly: false });
  await app.row('가.txt').click({ button: 'right' });
  await app.menu('내려받기').click();
  await expect.poll(() => app.read('Downloads/가.txt')).toBe('가');
  expect(app.has(`${SHARE}/가.txt`)).toBe(true);

  // 메뉴에서 골라도 적는 칸에 포커스가 간다.
  await app.row('나.txt').click({ button: 'right' });
  await app.menu('이름 변경').click();
  await expect(page.locator('.row input')).toBeFocused();
  await page.keyboard.type('라');
  await page.keyboard.press('Enter');
  await expect(app.row('라.txt')).toBeVisible();
  await app.drag(app.row('라.txt'), app.side('바탕화면'), {
    keys: ['Control'], before: () => expect(page.locator('.drag-label')).toHaveText('1개 복사 · 바탕화면'),
  });
  await expect.poll(() => app.read('Desktop/라.txt')).toBe('나');
  expect(app.has(`${SHARE}/라.txt`)).toBe(true);
});

// ── 본보기 자료로 보는 것 ─────────────────────────────────────

const never = () => new Promise(() => {});

test('연결한 곳에서는 할 수 있는 일만 메뉴에 나온다', async ({ page }) => {
  const { core } = await open(page, at(PHOTOS));
  await side(page, '집 NAS').click({ button: 'right' });
  await expectMenu(page, [
    '열기', '새 탭에서 열기', OPENS, '다시 연결', '연결 끊기', '주소 복사', '표시 이름 변경', '주소 편집',
    SHIFTS, '목록에서 빼기',
  ]);
  await row(page, '할머니 생신.jpg').click({ button: 'right' });
  await expectMenu(page, ['열기', '미리보기', '다른 프로그램', '내려받기', '복사', '모아 두기', '압축하기', '주소 복사', '속성']);
  await row(page, '2024 여름').click({ button: 'right' });
  await expectMenu(page, [
    '열기', '새 탭에서 열기', OPENS, '내려받기', '복사', '모아 두기', '압축하기', ['정리와 용량', ['용량 살펴보기', '크기 계산']], '즐겨찾기 등록',
    '주소 복사', '속성',
  ]);
  await page.locator('.scroller').click({ button: 'right', position: { x: 300, y: 520 } });
  await expectMenu(page, ['실행 취소', '새로 고침', '보기', '정렬', '묶어 보기', '용량 살펴보기', '속성']);

  // 다른 컴퓨터에 있으니 끌어다 놓으면 복사한다.
  const [from, to] = [(await row(page, '할머니 생신.jpg').boundingBox())!, (await side(page, '바탕화면').boundingBox())!];
  await page.mouse.move(from.x + 40, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + to.height / 2, { steps: 5 });
  await expect(page.locator('.drag-label')).toHaveText('1개 복사 · 바탕화면');
  await page.mouse.up();
  await expect.poll(() => calls(page, 'transfer')).toEqual([{ mode: 'copy', paths: [`${PHOTOS}\\할머니 생신.jpg`], dir: `${HOME}\\Desktop` }]);

  // 수정을 허용하면 나머지가 더해진다.
  core.emit({ type: 'connections', data: CONNECTIONS.map((item) => ({ ...item, readOnly: false })) });
  await expect(page.locator('.status-lock')).toHaveCount(0);
  await row(page, '할머니 생신.jpg').click({ button: 'right' });
  await expectMenu(page, ['열기', '미리보기', '다른 프로그램', '내려받기', SENDS, '압축하기', '주소 복사', '속성', 'Windows 메뉴'], ['잘라내기', '복사', '이름 변경', '삭제']);
});

test('연결하는 데 오래 걸리면 알리고, 그만둘 수 있다', async ({ page }) => {
  await open(page, at(SITE), { add_connection: never, list_dir: ({ path }: { path: string }) => (path.startsWith('\\\\') ? never() : []) });
  await side(page, '회사 자료').click();
  const empty = page.locator('.empty');
  await expect(empty).toContainText('여는 중');
  // 그동안 다른 탭은 그대로 쓸 수 있다.
  await page.keyboard.press('Control+t');
  await expect(page.locator('.home')).toBeVisible();
  await page.keyboard.press('Control+w');
  await empty.getByRole('button', { name: '취소' }).click();
  await expect(page.locator('.crumbs button').last()).toHaveText('홈페이지 리뉴얼');
  const read = (await calls(page, 'list_dir') as { id: number; path: string }[]).filter(({ path }) => path === '\\\\FILES\\공용');
  expect(await calls(page, 'cancel')).toContainEqual({ id: read.at(-1)!.id });

  await page.getByRole('button', { name: '주소 연결' }).click();
  await page.getByLabel('주소', { exact: true }).fill('\\\\192.168.0.10\\사진');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '연결하는 중' })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const [asked] = await calls(page, 'add_connection') as { task: number }[];
  expect(await calls(page, 'cancel')).toContainEqual({ id: asked!.task });
});

test('아직 연결할 수 없는 주소와 웹 주소는 까닭을 알려 준다', async ({ page }) => {
  await open(page, at(SITE), { resolve: ({ text }: { text: string }) => ({ kind: 'website', url: text }) });
  await page.getByRole('button', { name: '주소 연결' }).click();
  const address = page.getByLabel('주소', { exact: true });
  await address.fill('sftp://192.168.0.10');
  await expect(page.getByText('SFTP 주소는 아직 연결할 수 없습니다')).toBeVisible();
  await expect(page.getByRole('button', { name: '연결', exact: true }).last()).toBeDisabled();
  await address.fill('https://example.com');
  await expect(page.getByText('이 주소는 파일 목록을 제공하지 않습니다')).toBeVisible();
  await page.getByRole('button', { name: '브라우저에서 열기' }).click();
  await expect.poll(() => calls(page, 'open_website')).toEqual([{ url: 'https://example.com' }]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '주소 연결' }).click();
  await address.fill('아무 글자');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('192.168.0.10\\자료처럼 적어 주세요');
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+l');
  await page.getByLabel('경로 입력').fill('https://example.com');
  await page.keyboard.press('Enter');
  await expect(page.locator('.suggest-note')).toContainText('이 주소는 파일 목록을 제공하지 않습니다');
});

test('로그인이 여럿 필요하면 차례로 묻고, 다른 창에서 로그인하면 더 묻지 않는다', async ({ page }) => {
  const two = CONNECTIONS.slice(0, 2).map((item) => ({ ...item, live: false }));
  const visit = (path: string) => ({ visits: [{ place: { kind: 'folder', path }, scroll: 0, selected: [], cursor: null }], at: 0 });
  let logged: string[] = [];
  const { core } = await open(page, { connections: two, tabs: { active: 0, tabs: [{ panes: [visit(SITE), visit(SITE)], focus: 0, pinned: false }] } }, {
    list_dir: ({ path }: { path: string }) => {
      const connection = two.find((item) => path.startsWith(item.path));
      if (connection && !logged.includes(connection.path)) throw problem('loginNeeded', connection.path);
      return [];
    },
    log_in: ({ path }: { path: string }) => void logged.push(path),
  });
  const dialog = page.getByRole('dialog');
  await side(page, '집 NAS').click();
  await expect(dialog).toContainText('집 NAS에 로그인');
  // 다른 창에서 로그인했다.
  core.emit({ type: 'connections', data: two.map((item) => ({ ...item, live: item.path === NAS })) });
  logged = [NAS];
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.empty').first()).toContainText('비어 있는 폴더입니다');
  await side(page, '회사 자료').click();
  await expect(dialog).toContainText('회사 자료에 로그인');
  await page.keyboard.type('1234');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await calls(page, 'log_in')).toMatchObject([{ path: '\\\\FILES\\공용', draft: { user: 'minji', password: '1234', guest: false, save: true } }]);
});

test('고치는 창에서는 저장한 비밀번호를 그대로 쓰고, 손님은 틀린 다음에 권한다', async ({ page }) => {
  await open(page, at(HOME), { edit_connection: () => CONNECTIONS[0], add_connection: () => Promise.reject(problem('wrongPassword', NAS)) });
  await side(page, '집 NAS').click({ button: 'right' });
  await page.locator('.menu-item', { hasText: '주소 편집' }).click();
  await expect(page.getByLabel('비밀번호', { exact: true })).toHaveAttribute('placeholder', '저장한 비밀번호');
  await page.getByText('보기 전용', { exact: true }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const [edited] = await calls(page, 'edit_connection') as { draft: { login: { password: string | null }; readOnly: boolean } }[];
  expect(edited!.draft).toMatchObject({ login: { user: 'minji', password: null, guest: false }, readOnly: false });

  await page.getByRole('button', { name: '주소 연결' }).click();
  await page.getByLabel('주소', { exact: true }).fill('\\\\192.168.0.10\\사진');
  await expect(page.getByText('공유 폴더(SMB)로 연결합니다')).toBeVisible();
  await expect(page.getByRole('button', { name: '손님으로 접속' })).toHaveCount(0);
  await page.getByLabel('아이디').fill('minji');
  await page.getByLabel('비밀번호', { exact: true }).fill('1234');
  await page.getByRole('button', { name: '비밀번호 보기' }).click();
  await expect(page.getByLabel('비밀번호', { exact: true })).toHaveAttribute('type', 'text');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '손님으로 접속' }).click();
  await expect.poll(async () => (await calls(page, 'add_connection') as { draft: { login: object } }[]).at(-1)!.draft.login)
    .toEqual({ guest: true, user: '', password: null, save: true });
});
