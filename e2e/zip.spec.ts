/** 압축 풀기와 압축하기. 파일은 모두 진짜로 만들고 푼다. */

import { chmodSync, readFileSync, truncateSync } from 'node:fs';
import { expect, look, test, type App } from './app';
import { png, zip } from './made';
import { expectMenu, SENDS } from './menus';
import { KINDS } from './sample';
import { at, calls, open, row } from './windows';

const dialog = (app: App) => app.page.getByRole('dialog');
const field = (app: App, name: string) => dialog(app).getByLabel(name, { exact: true });

/** 목록에서 이름들을 골라 우클릭하고, 메뉴에서 고른다. */
async function choose(app: App, names: string[], ...labels: string[]) {
  const spot = { position: { x: 60, y: 12 } };
  await app.row(names[0]!).click(spot);
  for (const name of names.slice(1)) await app.row(name).click({ ...spot, modifiers: ['ControlOrMeta'] });
  await app.row(names.at(-1)!).click({ ...spot, button: 'right' });
  await app.pick(...labels);
}

/** 고른 것을 비밀번호로 잠가 zip으로 만든다. */
async function lock(app: App, names: string[], zipName: string, password: string) {
  await choose(app, names, '압축하기');
  await field(app, '이름').fill(zipName);
  await dialog(app).getByRole('checkbox', { name: '비밀번호 걸기' }).click();
  await field(app, '비밀번호').fill(password);
  await app.page.keyboard.press('Enter');
  await expect(app.toast()).toContainText(`‘${zipName}’으로 압축했습니다`);
  await expect.poll(() => app.selected()).toEqual([zipName]);
}

test('묻지 않고 zip 옆에 풀고, 여러 개면 새 폴더에 담는다', async ({ app }) => {
  app.files({
    'A/견적서.zip': zip({ '견적/견적서.txt': '3,000원', '견적/안/설명.txt': '설명' }),
    'A/여러 개.zip': zip({ '하나.txt': '1', '둘/셋.txt': '3', '__MACOSX/._하나.txt': '맥' }), 'A/한 장.zip': zip({ '바다.png': png(4, 4) }),
  });
  await app.start();
  await app.go(app.path('A'));
  await choose(app, ['견적서.zip'], '압축 풀기');
  await expect(app.toast()).toContainText('‘견적서.zip’의 압축을 풀었습니다');
  await expect.poll(() => app.selected()).toEqual(['견적']);
  expect([app.read('A/견적/견적서.txt'), app.read('A/견적/안/설명.txt')]).toEqual(['3,000원', '설명']);

  await choose(app, ['여러 개.zip'], '압축 풀기');
  await expect.poll(() => app.selected()).toEqual(['여러 개']);
  expect([app.read('A/여러 개/하나.txt'), app.read('A/여러 개/둘/셋.txt'), app.has('A/여러 개/__MACOSX')]).toEqual(['1', '3', false]);

  // 이미 있으면 번호를 붙이고, 있던 것과 zip은 그대로 둔다.
  await choose(app, ['한 장.zip', '여러 개.zip', '견적서.zip'], '압축 풀기');
  await expect(app.toast()).toContainText('3개의 압축을 풀었습니다');
  await expect.poll(() => app.selected()).toEqual(['견적 (2)', '여러 개 (2)', '바다.png']);
  expect(await app.names()).toEqual(['견적', '견적 (2)', '여러 개', '여러 개 (2)', '견적서.zip', '바다.png', '여러 개.zip', '한 장.zip']);

  await app.toast().getByRole('button', { name: '실행 취소' }).click();
  await expect.poll(() => app.names()).toEqual(['견적', '여러 개', '견적서.zip', '여러 개.zip', '한 장.zip']);
  await app.side('휴지통').click();
  await expect.poll(async () => (await app.names()).sort()).toEqual(['견적 (2)', '바다.png', '여러 개 (2)'].sort());
});

test('zip과 그 밖의 것은 메뉴가 다르다', async ({ app }) => {
  app.files({ 'A/자료/글.txt': '1', 'A/메모.txt': '2', 'A/묶음.zip': zip({ '글.txt': '1' }), 'A/사진.zip': zip({ '글.txt': '1' }) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  const spot = { position: { x: 60, y: 12 } };
  const open = async (...names: string[]) => {
    await app.row(names[0]!).click(spot);
    for (const name of names.slice(1)) await app.row(name).click({ ...spot, modifiers: ['ControlOrMeta'] });
    await app.row(names[0]!).click({ ...spot, button: 'right' });
  };
  // Linux에는 정해 둔 압축 프로그램이 없어, 여는 것이 곧 미리보기다.
  await open('묶음.zip');
  const top = ['잘라내기', '복사', '이름 변경', '휴지통으로 이동'];
  await expectMenu(page, ['열기', '압축 풀기', ['다른 폴더로', ['이동', '복사', '압축 풀기', '모아 두기', '고른 것으로 새 폴더']], '경로 복사'], top);
  await open('메모.txt');
  await expectMenu(page, ['열기', '미리보기', SENDS, '압축하기', '경로 복사'], top);
  await open('묶음.zip', '사진.zip');
  const many = ['잘라내기', '복사', '이름 한꺼번에 변경', '휴지통으로 이동'];
  await expectMenu(page, ['모두 열기', '압축 풀기', '고른 것으로 새 폴더', ['다른 폴더로', ['이동', '복사', '압축 풀기', '모아 두기']], '압축하기', '경로 복사'], many);
  await open('묶음.zip', '메모.txt');
  await expectMenu(page, ['모두 열기', '고른 것으로 새 폴더', ['다른 폴더로', ['이동', '복사', '모아 두기']], '압축하기', '경로 복사'], many);
});

test('다른 폴더를 골라 풀고, 거기로 데려다준다', async ({ app }) => {
  app.files({ 'A/견적서.zip': zip({ '견적/견적서.txt': '3,000원' }), 'A/메모.txt': '', 'B/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['견적서.zip'], '다른 폴더로', '압축 풀기', '문서');
  await expect(app.toast()).toContainText('‘견적서.zip’의 압축을 풀었습니다');
  expect(app.read('Documents/견적/견적서.txt')).toBe('3,000원');
  // 보던 폴더에는 달라진 것이 없으므로 고른 것도 그대로다.
  expect(await app.selected()).toEqual(['견적서.zip']);
  await app.toast().getByRole('button', { name: '폴더에서 보기' }).click();
  await expect.poll(() => app.selected()).toEqual(['견적']);
  await expect(app.side('문서')).toHaveAttribute('aria-current', 'page');

  await page.keyboard.press('Alt+ArrowLeft');
  await choose(app, ['견적서.zip'], '다른 폴더로', '압축 풀기', '다른 폴더 고르기');
  await expect(dialog(app)).toContainText('어디에 풀까요?');
  await dialog(app).getByLabel('폴더', { exact: true }).fill(app.path('B'));
  await dialog(app).getByRole('button', { name: '압축 풀기' }).click();
  await expect.poll(() => app.has('B/견적/견적서.txt')).toBe(true);
  // 다음에는 방금 고른 폴더가 메뉴에 바로 나온다.
  await choose(app, ['견적서.zip'], '다른 폴더로', '압축 풀기', 'B');
  await expect.poll(() => app.has('B/견적 (2)/견적서.txt')).toBe(true);
});

test('비밀번호를 걸어 만들고, 풀 때는 맞을 때까지 그 자리에서 묻는다', async ({ app }) => {
  app.files({ 'A/견적/견적서.txt': '3,000원', 'A/견적/빈 폴더/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['견적'], '압축하기');
  await dialog(app).getByRole('checkbox', { name: '비밀번호 걸기' }).click();
  await expect(field(app, '비밀번호')).toBeFocused();
  await expect(dialog(app)).toContainText('잊으면 풀 방법이 없습니다');
  await page.keyboard.press('Enter');
  await expect(dialog(app).getByRole('alert')).toHaveText('비밀번호를 적어 주세요');
  await field(app, '비밀번호').fill('비밀 1!');
  await expect(dialog(app).getByRole('alert')).toContainText('영문, 숫자, 기호로 적어 주세요');
  await page.keyboard.press('Enter');
  await expect(dialog(app)).toBeVisible();
  await field(app, '비밀번호').fill('p@ss 1!');
  await expect(dialog(app).getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(app.toast()).toContainText('‘견적.zip’으로 압축했습니다');
  await expect.poll(() => app.selected()).toEqual(['견적.zip']);
  const bytes = readFileSync(app.path('A/견적.zip')).toString('latin1');
  expect(bytes.includes(Buffer.from('3,000원').toString('latin1'))).toBe(false);

  await choose(app, ['견적.zip'], '압축 풀기');
  await expect(dialog(app)).toContainText('‘견적.zip’을 풀 비밀번호를 적어 주세요');
  await expect(field(app, '비밀번호')).toBeFocused();
  await page.keyboard.type('p@ss');
  await page.keyboard.press('Enter');
  await expect(dialog(app).getByRole('alert')).toHaveText('비밀번호가 맞지 않습니다');
  expect(await app.names()).toEqual(['견적', '견적.zip']);
  // 틀린 것이 골라져 있어 그대로 다시 적으면 된다.
  await page.keyboard.type('p@ss 1!');
  await expect(dialog(app).getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(dialog(app)).toHaveCount(0);
  await expect.poll(() => app.selected()).toEqual(['견적 (2)']);
  expect([app.read('A/견적 (2)/견적서.txt'), app.has('A/견적 (2)/빈 폴더')]).toEqual(['3,000원', true]);

  // 아무것도 적지 않았으면 밖을 눌러 닫을 수 있고, 아무것도 풀지 않는다.
  await choose(app, ['견적.zip'], '압축 풀기');
  await expect(dialog(app)).toBeVisible();
  await app.settled();
  await page.mouse.click(8, 400);
  await expect(dialog(app)).toHaveCount(0);
  expect(await app.names()).toEqual(['견적', '견적 (2)', '견적.zip']);
});

test('잠긴 zip을 여러 개 풀면 맞은 비밀번호를 다음 것에도 쓴다', async ({ app }) => {
  app.files({ 'A/1.txt': '하나', 'A/2.txt': '둘', 'A/3.txt': '셋', 'A/4.zip': zip({ '4.txt': '넷' }) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  for (const [name, password] of [['1', 'same'], ['2', 'same'], ['3', 'other']] as const) await lock(app, [`${name}.txt`], `${name}.zip`, password);
  await choose(app, ['1.zip', '2.zip', '3.zip', '4.zip'], '다른 폴더로', '압축 풀기', '문서');
  await expect(dialog(app)).toContainText('‘1.zip’을 풀');
  await page.keyboard.type('same');
  await page.keyboard.press('Enter');
  await expect(dialog(app)).toContainText('‘3.zip’을 풀');
  await expect(field(app, '비밀번호')).toHaveValue('');
  await expect(field(app, '비밀번호')).toBeFocused();
  await page.keyboard.type('other');
  await page.keyboard.press('Enter');
  await expect(app.toast()).toContainText('4개의 압축을 풀었습니다');
  expect([1, 2, 3, 4].map((n) => app.read(`Documents/${n}.txt`))).toEqual(['하나', '둘', '셋', '넷']);
});

test('이름과 만들 곳이 적혀 있어 Enter만 눌러도 되고, 바로 고칠 수도 있다', async ({ app }) => {
  app.files({ 'A/여행 사진/바다.jpg': 5000, 'A/보고서.txt': '안녕', 'A/메모.txt': '메모', 'B/': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['보고서.txt'], '압축하기');
  await expect(field(app, '이름')).toHaveValue('보고서.zip');
  await page.keyboard.press('Enter');
  await expect(app.toast()).toContainText('‘보고서.zip’으로 압축했습니다');
  await expect.poll(() => app.selected()).toEqual(['보고서.zip']);

  // 확장자는 두고 이름만 골라져 있다. 이미 있는 이름이면 만들지 않고 알린다.
  await choose(app, ['여행 사진', '메모.txt'], '압축하기');
  await expect(field(app, '이름')).toHaveValue('A.zip');
  await page.keyboard.type('보고서');
  await expect(field(app, '이름')).toHaveValue('보고서.zip');
  await page.keyboard.press('Enter');
  await expect(dialog(app).getByRole('alert')).toHaveText('같은 이름이 이미 있습니다');
  await expect(field(app, '이름')).toBeFocused();
  await dialog(app).getByRole('button', { name: '바꾸기' }).click();
  await dialog(app).getByLabel('폴더', { exact: true }).fill(app.path('B'));
  await dialog(app).getByRole('button', { name: '선택' }).click();
  await expect(field(app, '이름')).toHaveValue('보고서.zip');
  await expect(dialog(app)).toContainText(app.path('B'));
  await dialog(app).getByRole('button', { name: '압축하기' }).click();
  await expect(app.toast()).toContainText('‘보고서.zip’으로 압축했습니다');
  expect(app.has('A/메모.txt')).toBe(true);
  await app.toast().getByRole('button', { name: '폴더에서 보기' }).click();
  await expect.poll(() => app.selected()).toEqual(['보고서.zip']);
  await choose(app, ['보고서.zip'], '압축 풀기');
  await expect.poll(() => app.selected()).toEqual(['보고서']);
  expect([app.read('B/보고서/메모.txt'), app.read('B/보고서/여행 사진/바다.jpg')?.length]).toEqual(['메모', 5000]);
});

test('만들 곳을 고르다 그만두면 적던 창으로 돌아온다', async ({ app }) => {
  app.files({ 'A/메모.txt': '메모', 'B/메모.zip': '' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['메모.txt'], '압축하기');
  await dialog(app).getByRole('checkbox', { name: '비밀번호 걸기' }).click();
  await field(app, '비밀번호').fill('abc');
  await dialog(app).getByRole('button', { name: '바꾸기' }).click();
  await expect(dialog(app)).toContainText('어디에 만들까요?');
  await dialog(app).getByRole('button', { name: '취소' }).click();
  await expect(field(app, '비밀번호')).toHaveValue('abc');
  // 고치지 않은 이름은 고른 폴더에 맞춰 바뀐다.
  await dialog(app).getByRole('button', { name: '바꾸기' }).click();
  await dialog(app).getByLabel('폴더', { exact: true }).fill(app.path('B'));
  await dialog(app).getByRole('button', { name: '선택' }).click();
  await expect(field(app, '이름')).toHaveValue('메모 (2).zip');
  await expect(field(app, '비밀번호')).toHaveValue('abc');
  await page.keyboard.press('Escape');
  await expect(dialog(app)).toHaveCount(0);
  expect(app.has('B/메모 (2).zip')).toBe(false);
});

test('zip을 두 번 누르면 안에 든 것을 보고, 거기서 바로 푼다', async ({ app }) => {
  app.files({ 'A/견적서.zip': zip({ '견적/견적서.txt': '3,000원' }), 'A/다른 것.zip': zip({ '글.txt': '글' }), 'A/메모.txt': '메모' });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('견적서.zip').dblclick({ position: { x: 60, y: 12 } });
  await expect(page.locator('.preview .crumbs h1')).toHaveText('견적서.zip');
  await expect(page.locator('.zip-row')).toHaveCount(2);
  await page.locator('.facts').getByRole('button', { name: '압축 풀기' }).click();
  // 풀 때까지 그대로 있었으면 목록으로 돌아가 푼 것을 보여 준다.
  await expect(page.locator('.preview')).toHaveCount(0);
  await expect.poll(() => app.selected()).toEqual(['견적']);

  // 그사이에 다른 것을 보고 있으면 그대로 두고 알리기만 한다.
  await look(app, '다른 것.zip');
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.facts .button')!.click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true }));
  });
  await expect(app.toast()).toContainText('‘다른 것.zip’의 압축을 풀었습니다');
  await expect(page.locator('.preview .crumbs h1')).toHaveText('메모.txt');
  await app.toast().getByRole('button', { name: '폴더에서 보기' }).click();
  await expect(page.locator('.preview')).toHaveCount(0);
  await expect.poll(() => app.selected()).toEqual(['글.txt']);
});

test('손상된 zip은 읽을 수 있는 것을 모두 풀고, 나머지를 까닭과 함께 알린다', async ({ app }) => {
  const broken = zip({ '하나.txt': '첫 번째 글', '둘.txt': '두 번째 글', '셋.txt': '세 번째 글' });
  broken[broken.indexOf(Buffer.from('두 번째 글')) + 1]! ^= 0xff;
  app.files({ 'A/자료.zip': broken, 'A/가짜.zip': 'PK가 아니다', 'A/빈 것.zip': zip({}) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['자료.zip'], '압축 풀기');
  await expect(dialog(app)).toContainText('1개를 풀지 못했습니다');
  await expect(dialog(app)).toContainText('파일 2개는 풀었습니다');
  await expect(dialog(app).locator('.failure')).toHaveText('둘.txt압축 파일이 손상되어 읽을 수 없습니다');
  await dialog(app).getByRole('button', { name: '닫기' }).click();
  expect([app.read('A/자료/하나.txt'), app.has('A/자료/둘.txt'), app.read('A/자료/셋.txt')]).toEqual(['첫 번째 글', false, '세 번째 글']);
  await expect(page.locator('.pill.jobs')).toHaveCount(0);

  await choose(app, ['가짜.zip', '빈 것.zip'], '압축 풀기');
  await expect(dialog(app)).toContainText('2개를 풀지 못했습니다');
  await expect(dialog(app).locator('.failure')).toHaveText([
    '가짜.zip압축 파일이 손상되었거나 zip이 아니어서 열 수 없습니다', '빈 것.zip비어 있는 압축 파일입니다',
  ]);
  await page.keyboard.press('Escape');
  expect((await app.names()).sort()).toEqual(['가짜.zip', '빈 것.zip', '자료', '자료.zip']);
});

test('보기 전용으로 연결한 곳의 zip은 풀 폴더를 묻는다', async ({ app }) => {
  app.files({ 'shares/nas/자료/견적서.zip': zip({ '견적/견적서.txt': '3,000원' }), 'shares/nas/자료/메모.txt': '메모' });
  await app.start();
  const { page } = app;
  await page.getByRole('button', { name: '주소 연결', exact: true }).click();
  await page.getByLabel('주소', { exact: true }).fill(app.path('shares/nas/자료'));
  await page.keyboard.press('Enter');
  await expect(app.row('견적서.zip')).toBeVisible();
  await choose(app, ['견적서.zip'], '압축 풀기');
  await expect(dialog(app)).toContainText('이 폴더에는 쓸 수 없습니다');
  await dialog(app).getByLabel('폴더', { exact: true }).fill(app.path('Documents'));
  await dialog(app).getByRole('button', { name: '압축 풀기' }).click();
  await expect(app.toast()).toContainText('압축을 풀었습니다');
  expect(app.read('Documents/견적/견적서.txt')).toBe('3,000원');
  // 거기 있는 것을 압축하면 zip은 내 컴퓨터에 만든다.
  await choose(app, ['메모.txt'], '압축하기');
  await expect(dialog(app)).toContainText(app.path('Downloads'));
  await page.keyboard.press('Enter');
  await expect(app.toast()).toContainText('‘메모.zip’으로 압축했습니다');
  expect(app.has('Downloads/메모.zip')).toBe(true);
  expect(app.has('shares/nas/자료/메모.zip')).toBe(false);
});

test('그만두면 만들던 것을 치우고, 실행 취소하면 만든 zip이 휴지통으로 간다', async ({ app }) => {
  app.files({ 'A/메모.txt': '메모', 'A/강의.dat': '' });
  truncateSync(app.path('A/강의.dat'), 6 * 1024 ** 3);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['강의.dat'], '압축하기');
  await page.keyboard.press('Enter');
  const bar = page.locator('.pill.jobs');
  await expect(bar).toContainText('압축하는 중');
  await bar.getByRole('button', { name: '취소' }).click();
  await expect(app.toast()).toContainText('작업을 그만두었습니다');
  await expect.poll(() => app.names()).toEqual(['강의.dat', '메모.txt']);

  await choose(app, ['메모.txt'], '압축하기');
  await page.keyboard.press('Enter');
  await app.toast().getByRole('button', { name: '실행 취소' }).click();
  await expect.poll(() => app.has('A/메모.zip')).toBe(false);
  await app.side('휴지통').click();
  await expect(app.row('메모.zip')).toBeVisible();
});

test('읽을 수 없는 파일이 있으면 만들지 않고, 고친 다음 다시 시도하게 한다', async ({ app }) => {
  test.skip(process.getuid?.() === 0, '관리자는 무엇이든 읽는다');
  app.files({ 'A/자료/보고서.txt': '안녕', 'A/자료/비밀.txt': '비밀' });
  chmodSync(app.path('A/자료/비밀.txt'), 0);
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await choose(app, ['자료'], '압축하기');
  await page.keyboard.press('Enter');
  await expect(dialog(app)).toContainText('압축하지 못했습니다');
  await expect(dialog(app)).toContainText('읽을 수 없는 파일이 있어 zip을 만들지 않았습니다');
  await expect(dialog(app).locator('.failure')).toHaveText('비밀.txt이 파일을 열 권한이 없습니다');
  expect(app.has('A/자료.zip')).toBe(false);
  chmodSync(app.path('A/자료/비밀.txt'), 0o600);
  await dialog(app).getByRole('button', { name: '다시 시도' }).click();
  await expect(app.toast()).toContainText('‘자료.zip’으로 압축했습니다');
  await expect.poll(() => app.has('A/자료.zip')).toBe(true);
});

test('오른쪽 패널과 최근 파일, 이름으로 가기에서도 푼다', async ({ app }) => {
  app.files({ 'A/견적서.zip': zip({ '견적/견적서.txt': '3,000원' }) });
  await app.start();
  const { page } = app;
  await app.go(app.path('A'));
  await app.row('견적서.zip').click();
  await page.locator('.info').getByRole('button', { name: '압축 풀기' }).click();
  await expect.poll(() => app.selected()).toEqual(['견적']);
  await app.row('견적서.zip').click();
  await page.keyboard.press('Control+k');
  await page.keyboard.type('압축 풀기');
  await expect(page.getByRole('dialog', { name: '이름으로 가기' }).locator('[aria-selected="true"]')).toContainText('압축 풀기');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.selected()).toEqual(['견적 (2)']);
});

/** zip을 여는 프로그램이 정해진 Windows */
const opensWith = (id: string, name: string) => ({
  programs: () => ({ default: { id, name }, others: [{ id: 'C:\\Program Files\\7-Zip\\7zFM.exe', name: '7-Zip' }] }),
});
const ZIP = `${KINDS}\\자료 모음.zip`;

test('Windows에서 zip을 원래 탐색기가 여는 컴퓨터면, 두 번 눌러 이 앱에서 안을 본다', async ({ page }) => {
  const often = ['잘라내기', '복사', '이름 변경', '휴지통으로 이동'];
  const sends: [string, string[]] = ['다른 폴더로', ['이동', '복사', '압축 풀기', '모아 두기', '고른 것으로 새 폴더']];
  const target = row(page, '자료 모음.zip');
  await open(page, at(KINDS), opensWith('C:\\WINDOWS\\Explorer.EXE', 'Windows 탐색기'));
  await target.click({ button: 'right' });
  await expectMenu(page, ['열기', '압축 풀기', ['다른 프로그램', ['Windows 탐색기로 열기', '7-Zip으로 열기', '다른 프로그램 고르기', '기본 프로그램 바꾸기']], sends, '경로 복사', '속성', 'Windows 메뉴'], often);
  await target.click();
  await expect(page.locator('.info').getByRole('button', { name: '열기', exact: true })).toBeVisible();
  await target.dblclick();
  await expect(page.locator('.preview .crumbs h1')).toHaveText('자료 모음.zip');
  expect(await calls(page, 'open')).toEqual([]);
  // 안을 보는 중에 누르는 ‘열기’는 정말로 그 프로그램으로 여는 것이다.
  await page.getByRole('button', { name: 'Windows 탐색기로 열기' }).click();
  await expect.poll(() => calls(page, 'open')).toEqual([{ path: ZIP }]);
});

test('Windows에서 정해 둔 압축 프로그램이 있으면 두 번 눌러 그것으로 연다', async ({ page }) => {
  const target = row(page, '자료 모음.zip');
  await open(page, at(KINDS), opensWith('C:\\Program Files\\Bandizip\\Bandizip.exe', '반디집'));
  await target.click({ button: 'right' });
  await expect(page.locator('.menu')).toContainText('반디집으로 열기');
  await expect(page.locator('.menu')).toContainText('미리보기');
  await page.keyboard.press('Escape');
  await target.dblclick();
  await expect.poll(() => calls(page, 'open')).toEqual([{ path: ZIP }]);
  await expect(page.locator('.preview')).toHaveCount(0);
});
