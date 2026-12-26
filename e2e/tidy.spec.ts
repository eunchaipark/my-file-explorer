import { readdirSync, rmSync, utimesSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, search, test, type App } from './app';
import { docx } from './documents';

// 바뀌는 이름이 스크롤하지 않고도 다 보이게 한다.
test.use({ viewport: { width: 1280, height: 1100 } });

/** 어질러진 폴더. 이름은 모두 지어낸 것이다. */
const MESS: Record<string, string | number | Uint8Array> = {
  '카페 하루 메뉴판.hwp': 3100, '카페하루_견적서 20261103.xlsx': 3200, '카페 하루 계약서 - 복사본.pdf': 3300, '카페 하루 로고.png': 'logo', '카페 하루 로고 (1).png': 'logo',
  '회의록 최종.docx': 3400, '회의록 진짜최종.docx': 3500, '2026.11.10 회의록.docx': 3600,
  'IMG_20261018_142233.jpg': 3700, 'KakaoTalk_20261120_093312345.jpg': 3800, 'ChromeSetup.exe': 3900,
  '문서1.docx': docx([{ heading: '신메뉴 시장 조사' }, '3분기 자료']),
  '새 폴더 (2)/': '', '제주도/항공권.pdf': 4000, '제주도/숙소 예약.pdf': 4100, '바로 가기.lnk': 10,
};

/** 고친 날은 적은 차례대로 이틀씩 늦다. */
function mess(app: App, dir = '다운로드', files = MESS) {
  app.files(Object.fromEntries(Object.entries(files).map(([name, content]) => [`${dir}/${name}`, content])));
  Object.keys(files).filter((name) => !name.endsWith('/')).forEach((name, i) => {
    const at = new Date(2026, 9, 1 + i * 2, 10, 0).getTime() / 1000;
    utimesSync(app.path(dir, name), at, at);
  });
}

/** 폴더 안의 모든 것 */
const inside = (app: App, dir = '다운로드') => (readdirSync(app.path(dir), { recursive: true }) as string[]).sort();

/** 폴더를 열고 메뉴에서 정리를 고른다. */
async function choose(app: App, dir: string) {
  await app.go(app.path(dir));
  await app.page.getByRole('button', { name: '더보기' }).click();
  await app.pick('정리와 용량', '폴더 정리');
}

/** 정리를 고르고, 파일을 다 읽을 때까지 기다린다. */
async function tidy(app: App, dir = '다운로드') {
  await choose(app, dir);
  await expect(app.page.locator('.tidy-foot button')).toBeEnabled();
}

/** 정리한 뒤의 이름이 `name`인 줄 */
const row = (page: Page, name: string) => page.locator('.tidy-row').filter({ has: page.locator(`.tidy-to > .name[data-tip="${name}"]`) });
/** 지금 이름이 `name`인 줄 */
const rowNow = (page: Page, name: string) => page.locator('.tidy-row').filter({ has: page.locator(`.tidy-from > .name[data-tip="${name}"]`) });
/** 한 폴더에 들어갈 것들 */
const section = (page: Page, title: string) => page.locator('.tidy-list section').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
/** 묶음마다, 지금 이름과 정리한 뒤의 이름. 접혀 있으면 비어 있다. */
const shown = (page: Page) => page.locator('.tidy-list section').evaluateAll((sections) => Object.fromEntries(sections.map((one) => [
  one.querySelector('h4')!.textContent, [...one.querySelectorAll('.tidy-row')].map((line) => {
    const name = (side: string) => line.querySelector(`${side} > :is(.name, .cut:not(small))`)!.getAttribute('data-tip');
    return `${name('.tidy-from')} → ${name('.tidy-to')}`;
  }),
])));
/** 한 폴더에 들어갈 것들의 새 이름 */
const names = (page: Page, title: string) => section(page, title).locator('.tidy-to > .name').evaluateAll((all) => all.map((one) => one.getAttribute('data-tip')));

const PLAN = {
  사진: ['IMG_20261018_142233.jpg → 2026-10-18 142233.jpg', 'KakaoTalk_20261120_093312345.jpg → 2026-11-20 093312 카톡.jpg'],
  '카페 하루': [
    '카페하루_견적서 20261103.xlsx → 2026-11-03 카페 하루 견적서.xlsx', '카페 하루 계약서 - 복사본.pdf → 카페 하루 계약서.pdf', '카페 하루 로고.png → 카페 하루 로고.png',
    '카페 하루 메뉴판.hwp → 카페 하루 메뉴판.hwp',
  ],
  회의록: ['2026.11.10 회의록.docx → 2026-11-10 회의록.docx', '회의록 최종.docx → 회의록 v1.docx', '회의록 진짜최종.docx → 회의록 v2.docx'],
  다운로드: ['문서1.docx → 신메뉴 시장 조사.docx'],
  '바뀌는 폴더': ['새 폴더 (2) → 비어 있어서 없앰'], 휴지통으로: ['카페 하루 로고 (1).png → ‘카페 하루 로고.png’와 똑같음'], '그대로 두는 것': [],
};
/** `PLAN`대로 정리한 뒤의 폴더 */
const TIDIED = [
  'ChromeSetup.exe', '바로 가기.lnk', '사진', '사진/2026-10-18 142233.jpg', '사진/2026-11-20 093312 카톡.jpg', '신메뉴 시장 조사.docx',
  '제주도', '제주도/숙소 예약.pdf', '제주도/항공권.pdf',
  '카페 하루', '카페 하루/2026-11-03 카페 하루 견적서.xlsx', '카페 하루/카페 하루 계약서.pdf', '카페 하루/카페 하루 로고.png', '카페 하루/카페 하루 메뉴판.hwp',
  '회의록', '회의록/2026-11-10 회의록.docx', '회의록/회의록 v1.docx', '회의록/회의록 v2.docx',
].sort();

test('어떤 파일이 어느 폴더로 가서 무슨 이름이 되는지 보여 주고, 누르면 그대로 바꾸고, 되돌리면 처음과 똑같다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  const before = inside(app);
  await tidy(app);

  // 새로 생길 폴더부터 나오고, 폴더마다 까닭과 개수가 적혀 있다.
  const plan = await shown(page);
  expect(plan).toEqual(PLAN);
  expect(Object.keys(plan)).toEqual(Object.keys(PLAN));
  await expect(section(page, '카페 하루').locator('.tidy-title')).toHaveText('이름에 ‘카페 하루’카페 하루새 폴더4개');
  await expect(section(page, '사진').locator('.tidy-title')).toHaveText('사진과 그림사진새 폴더2개');
  await expect(section(page, '다운로드').locator('.tidy-title')).toHaveText('이름만 맞춤다운로드1개');
  await expect(row(page, '회의록 v2.docx').locator('small')).toHaveText('판 번호로');
  await expect(page.locator('.tidy-foot p')).toHaveText('파일 9개 이동 · 이름 8개 변경');
  await page.getByRole('button', { name: '그대로 두는 것', exact: true }).click();
  await expect(rowNow(page, 'ChromeSetup.exe').locator('.tidy-to')).toHaveText('이미 가지런함');
  expect((await shown(page))['그대로 두는 것']).toEqual(['바로 가기.lnk → 바로 가기', 'ChromeSetup.exe → 이미 가지런함', '제주도 → 이미 가지런함'].slice(0, 2));
  // 보는 동안에는 아무것도 바뀌지 않는다.
  expect(inside(app)).toEqual(before);

  await page.getByRole('button', { name: '이대로 정리하기' }).click();
  await expect(app.toast()).toContainText('‘다운로드’ 폴더를 정리했습니다');
  await expect(app.row('카페 하루')).toBeVisible();
  expect(inside(app)).toEqual(TIDIED);

  // 다시 열면 할 일이 없다.
  await tidy(app);
  await expect(page.locator('.tidy-foot p')).toHaveText('이미 가지런합니다');
  await page.locator('.tidy-foot').getByRole('button', { name: '목록으로' }).click();
  await expect(app.row('카페 하루')).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect(app.row('회의록 최종.docx')).toBeVisible();
  await expect.poll(() => inside(app)).toEqual(before);
  expect(app.read('다운로드/카페 하루 로고 (1).png')).toBe('logo');
  expect(await app.selected()).toEqual([]);
  await page.keyboard.press('Control+y');
  await expect.poll(() => inside(app)).toEqual(TIDIED);
});

test('말로 적으면 알아들은 뜻을 보여 주고, Enter를 누르면 바뀌고, 하나씩 거두거나 되돌린다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  const say = page.getByLabel('말로 고치기');
  const heard = page.locator('.tidy-heard');
  const [undo, redo] = [page.getByRole('button', { name: '고친 것 되돌리기' }), page.getByRole('button', { name: '되돌린 것 다시 하기' })];
  await expect(undo).toBeDisabled();

  // 무엇을 적을지 모르면 예를 고른다.
  await say.click();
  await expect(heard).toContainText('이렇게 적어 보세요');
  await heard.getByRole('button', { name: '월별로 나눠 줘' }).click();
  await expect(say).toHaveValue('월별로 나눠 줘');
  await expect(heard).toHaveText('달마다 나누기');
  await say.press('Enter');
  await expect(say).toHaveValue('');
  await expect(page.getByRole('button', { name: '폴더 나누는 방법, 달마다 나누기' })).toBeVisible();
  await expect(section(page, '2026-10')).toBeVisible();

  // 알아듣지 못하면 바꾸지 않고, 적은 것도 지우지 않는다.
  await say.fill('오늘 날씨 어때');
  await expect(heard).toContainText('알아듣지 못했습니다');
  await say.press('Enter');
  await expect(say).toHaveValue('오늘 날씨 어때');
  await say.fill('계약서는 장부 폴더로 모으고 회의를 미팅으로 바꿔 줘');
  await expect(heard.getByRole('status').locator('> span')).toHaveText(['‘계약서’는 ‘장부’ 폴더로 파일 1개', '‘회의’를 ‘미팅’으로 파일 3개']);
  await heard.getByRole('button').click();
  await expect(heard).toHaveCount(0);
  await expect.poll(() => names(page, '장부')).toEqual(['카페 하루 계약서.pdf']);
  await expect(row(page, '미팅록 v2.docx')).toBeVisible();

  // 부탁한 것은 줄로 남아 하나씩 거둘 수 있고, 고친 것은 차례로 되돌아간다.
  const asks = page.getByRole('group', { name: '부탁한 것' }).getByRole('button');
  await expect(asks).toHaveText(['‘계약서’는 ‘장부’ 폴더로', '‘회의’를 ‘미팅’으로']);
  await page.getByRole('button', { name: /‘미팅’으로.*거두기$/ }).click();
  await expect(asks).toHaveText(['‘계약서’는 ‘장부’ 폴더로']);
  await expect(row(page, '회의록 v2.docx')).toBeVisible();
  await page.locator('.tidy-list').click({ position: { x: 200, y: 4 } });
  await page.keyboard.press('Control+z');
  await expect(row(page, '미팅록 v2.docx')).toBeVisible();
  await undo.click();
  await undo.click();
  await expect(page.getByRole('button', { name: '폴더 나누는 방법, 추천대로 나누기' })).toBeVisible();
  await expect(undo).toBeDisabled();
  expect(await shown(page)).toEqual(PLAN);
  await redo.click();
  await page.keyboard.press('Control+y');
  await expect(row(page, '미팅록 v2.docx')).toBeVisible();
});

test('펼친 이름 규칙과 말로 고치는 칸의 보기는 다른 곳을 누르면 닫힌다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  const rules = page.getByRole('dialog', { name: '이름 규칙' });
  const heard = page.locator('.tidy-heard');
  const edge = (await page.locator('.edge[data-side="left"]').boundingBox())!;
  // 경계선은 누름을 혼자 쓰고, 상자는 끌려고 듣고, 탭 줄은 아무것도 하지 않는다.
  const spots = [{ x: edge.x + 4, y: edge.y + 700 }, { x: 1100, y: 640 }, { x: 700, y: 20 }];
  for (const spot of spots) {
    await page.getByRole('button', { name: '이름 규칙' }).click();
    await expect(rules).toBeVisible();
    await page.mouse.click(spot.x, spot.y);
    await expect(rules).toHaveCount(0);
    await page.getByLabel('말로 고치기').click();
    await expect(heard).toBeVisible();
    await page.mouse.click(spot.x, spot.y);
    await expect(heard).toHaveCount(0);
  }
});

test('이름 규칙과 나누는 방법을 고르면 닫지 않아도 뒤에서 바로 바뀐다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  await page.getByRole('button', { name: '이름 규칙' }).click();
  const rules = page.getByRole('dialog', { name: '이름 규칙' });
  await rules.getByRole('radio', { name: '20261203' }).click();
  await rules.getByRole('button', { name: '밑줄 _' }).click();
  await rules.getByRole('button', { name: '날짜는 뒤에' }).click();
  await expect(rules.locator('.tidy-sample')).toHaveText('회의_기록_20261203_v2');
  await expect.poll(() => names(page, '카페 하루')).toEqual(['카페_하루_견적서_20261103.xlsx', '카페_하루_계약서.pdf', '카페_하루_로고.png', '카페_하루_메뉴판.hwp']);
  // 끈 규칙은 다시 켤 수 있게 남는다.
  await rules.getByRole('checkbox', { name: /최종과 수정본/ }).click();
  await expect(rules).toContainText('그대로 둡니다');
  await expect(row(page, '회의록_진짜최종.docx')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rules).toHaveCount(0);

  await page.getByRole('button', { name: /^폴더 나누는 방법/ }).click();
  await app.menu('종류별로 나누기').click();
  await expect(section(page, '문서')).toBeVisible();
  await expect(section(page, '카페 하루')).toHaveCount(0);
  await page.getByRole('button', { name: /^폴더 나누는 방법/ }).click();
  await app.menu('폴더로 나누지 않기').click();
  await expect(section(page, '문서')).toHaveCount(0);
  // 하위 폴더에 든 것까지 꺼내서 나눈다.
  await page.getByRole('button', { name: /^폴더 나누는 방법/ }).click();
  await app.menu('종류별로 나누기').click();
  await page.getByRole('button', { name: /^어디까지 정리할지/ }).click();
  await app.menu('하위 폴더에 든 것도 꺼내서 다시 나누기').click();
  await expect.poll(() => names(page, '문서')).toContain('항공권.pdf');
  await page.keyboard.press('Control+Enter');
  await expect(app.row('문서')).toBeVisible();
  await expect.poll(() => inside(app)).toContain('문서/항공권.pdf');
  expect(inside(app)).toContain('문서/카페_하루_견적서_20261103.xlsx');
});

test('바뀔 이름을 손으로 고치고, 뺄 것은 빼고, 마음이 바뀌면 처음 제안으로 돌아간다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  const field = page.getByLabel('바뀔 이름', { exact: true }).and(page.locator('input'));

  // F2로 고치고, Tab으로 다음 이름으로 넘어간다. 확장자를 빼고 적어도 남는다.
  await row(page, '2026-11-10 회의록.docx').click();
  await page.keyboard.press('F2');
  await expect(field).toHaveValue('2026-11-10 회의록.docx');
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('2026-11-10 회의록');
  await page.keyboard.type('첫 회의');
  await page.keyboard.press('Tab');
  await expect(row(page, '첫 회의.docx').locator('small')).toHaveText('직접 고침');
  await expect(row(page, '첫 회의.docx')).toHaveCount(1);
  await expect(rowNow(page, '2026.11.10 회의록.docx').locator('.tidy-to > .name')).toHaveText('첫 회의.docx');
  await expect(field).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);

  // 쓸 수 없는 이름은 까닭을 알려 주고, 고치기 시작하면 그 글은 사라진다.
  await row(page, '회의록 v2.docx').dblclick();
  await field.fill('회의: 결론.docx');
  await page.keyboard.press('Enter');
  await expect(page.locator('.tidy-field').getByRole('alert')).toContainText('문자는 쓸 수 없습니다');
  // 안내는 아랫줄에 가리지 않는다.
  await field.dblclick();
  const says = (await page.locator('.tidy-field').getByRole('alert').boundingBox())!;
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.getAttribute('role'), [says.x + says.width / 2, says.y + says.height / 2])).toBe('alert');
  await field.fill('CON');
  await expect(page.locator('.tidy-field').getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('.tidy-field').getByRole('alert')).toContainText('Windows가 쓰는 이름');
  await page.keyboard.press('Escape');
  await expect(row(page, '회의록 v2.docx')).toBeVisible();

  // 겹치면 번호가 붙고, 지우고 Enter를 누르면 처음 제안으로 돌아간다.
  await row(page, '회의록 v2.docx').dblclick();
  await field.fill('첫 회의');
  await page.keyboard.press('Enter');
  await expect(row(page, '첫 회의 2.docx')).toBeVisible();
  await page.keyboard.press('F2');
  await field.fill('');
  await page.keyboard.press('Enter');
  await expect(row(page, '회의록 v2.docx')).toBeVisible();
  await row(page, '첫 회의.docx').click({ button: 'right' });
  await app.menu('처음 제안으로').click();
  await expect(row(page, '2026-11-10 회의록.docx')).toBeVisible();

  // 여러 개를 골라 원래 이름으로 두거나 정리에서 뺀다. 뺀 것은 ‘그대로 두는 것’에서 다시 넣는다.
  await row(page, '회의록 v1.docx').click();
  await row(page, '회의록 v2.docx').click({ modifiers: ['Control'] });
  await row(page, '회의록 v2.docx').click({ button: 'right' });
  await app.menu('원래 이름 그대로').click();
  await expect.poll(() => names(page, '회의록')).toEqual(['2026-11-10 회의록.docx', '회의록 진짜최종.docx', '회의록 최종.docx']);
  await page.keyboard.press('Delete');
  await expect.poll(() => shown(page).then((all) => all['회의록'])).toBeUndefined();
  await page.getByRole('button', { name: '그대로 두는 것', exact: true }).click();
  const last = rowNow(page, '회의록 진짜최종.docx');
  await expect(last.locator('.tidy-to')).toHaveText('빼 둠');
  await last.hover();
  await last.getByRole('button', { name: '다시 정리에 넣기' }).click();
  await expect(last.locator('.tidy-to')).not.toHaveText('빼 둠');

  await page.getByRole('button', { name: '이대로 정리하기' }).click();
  await expect(app.toast()).toContainText('정리했습니다');
  expect(app.has('다운로드/회의록 최종.docx')).toBe(true);
});

test('끌거나 메뉴로 다른 폴더에 보내고, 새 폴더의 이름을 짓고, 합치고, 만들지 않는다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  await expect(section(page, '회의록')).toBeVisible();
  await app.settled();

  // 폴더 상자의 어디에 놓아도 된다.
  await app.drag(row(page, '신메뉴 시장 조사.docx'), row(page, '회의록 v1.docx'), { before: () => expect(section(page, '회의록')).toHaveAttribute('data-over', '') });
  await expect.poll(() => names(page, '회의록')).toContain('신메뉴 시장 조사.docx');
  await app.settled();
  await app.drag(row(page, '카페 하루 메뉴판.hwp'), section(page, '사진').locator('.tidy-title'));
  await expect.poll(() => names(page, '사진')).toContain('카페 하루 메뉴판.hwp');
  await page.keyboard.press('Control+z');
  await expect.poll(() => names(page, '카페 하루')).toContain('카페 하루 메뉴판.hwp');

  // 새 폴더로 보내면 바로 이름을 짓는다.
  const field = page.getByRole('textbox', { name: '폴더 이름' });
  await row(page, '카페 하루 계약서.pdf').click();
  await row(page, '2026-11-03 카페 하루 견적서.xlsx').click({ modifiers: ['Shift'] });
  await row(page, '카페 하루 계약서.pdf').click({ button: 'right' });
  await app.menu('다른 폴더로').hover();
  await app.menu('새 폴더').click();
  await expect(field).toHaveValue('새 폴더');
  await page.keyboard.type('돈 관계');
  await page.keyboard.press('Enter');
  await expect.poll(() => names(page, '돈 관계')).toEqual(['2026-11-03 카페 하루 견적서.xlsx', '카페 하루 계약서.pdf']);
  await expect(section(page, '돈 관계').locator('.tidy-place')).toHaveText('돈 관계새 폴더2개');

  // 폴더 상자의 메뉴
  const more = async (name: string) => {
    await app.settled();
    await section(page, name).locator('.tidy-title').hover();
    await section(page, name).getByRole('button', { name: '폴더 바꾸기' }).click();
  };
  await more('사진');
  await app.menu('이름 바꾸기').click();
  await page.keyboard.type('우리 사진');
  await page.keyboard.press('Enter');
  await expect(section(page, '우리 사진')).toBeVisible();
  await more('회의록');
  await app.menu('다른 폴더에 합치기').hover();
  await app.menu('카페 하루').click();
  await expect(section(page, '회의록')).toHaveCount(0);
  await expect.poll(() => names(page, '카페 하루')).toContain('회의록 v2.docx');
  await more('돈 관계');
  await app.menu('이 폴더 만들지 않기').click();
  await expect(section(page, '돈 관계')).toHaveCount(0);

  // 있던 폴더끼리는 이름이 같을 수 없다. 이름을 바꿀 수 있는 것은 그대로 바뀐다.
  await page.getByRole('button', { name: '이대로 정리하기' }).click();
  await expect(app.toast()).toContainText('정리했습니다');
  expect(inside(app)).toEqual(expect.arrayContaining(['우리 사진/2026-10-18 142233.jpg', '카페 하루/회의록 v2.docx', '카페 하루/신메뉴 시장 조사.docx', '카페 하루 계약서.pdf']));
});

test('프로그램과 Windows가 쓰는 폴더는 까닭을 알려 주고 정리하지 않는다', async ({ app }) => {
  app.files({ '앱/package.json': '{ "name": "app" }', '앱/src/main.ts': 'x', '앱/src/사진 1.png': 'x' });
  await app.start();
  const { page } = app;
  const alert = page.locator('.tidy').getByRole('alert');
  for (const dir of ['앱', '앱/src']) {
    await choose(app, dir);
    await expect(alert).toContainText('프로젝트에 든 폴더라 정리하지 않습니다');
  }
  await choose(app, '');
  await expect(alert).toContainText('Windows의 폴더가 모인 곳이라 정리하지 않습니다');
  await expect(page.locator('.tidy-ask, .tidy-foot')).toHaveCount(0);
  await alert.getByRole('button', { name: '목록으로' }).click();
  await expect(app.row('앱')).toBeVisible();
  // 정리하는 사이에 사라진 폴더
  await tidy(app, 'Documents').catch(() => {});
  rmSync(app.path('Documents'), { recursive: true });
  await expect(page.locator('.tidy')).toContainText('폴더');
});

test('보는 사이에 폴더가 바뀌면 다시 읽고, 손으로 고친 것은 남는다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  await row(page, '회의록 v2.docx').dblclick();
  await page.locator('.tidy-field input').fill('결론');
  await page.keyboard.press('Enter');
  await expect(row(page, '결론.docx')).toBeVisible();
  app.files({ '다운로드/회의록 12월.docx': 3700 });
  await expect.poll(() => names(page, '회의록')).toEqual(['2026-11-10 회의록.docx', '2026-12 회의록.docx', '결론.docx', '회의록 최종.docx']);
  rmSync(app.path('다운로드/회의록 최종.docx'));
  await expect.poll(() => names(page, '회의록')).toEqual(['2026-11-10 회의록.docx', '2026-12 회의록.docx', '결론.docx']);
  await page.getByRole('button', { name: '이대로 정리하기' }).click();
  await expect(app.toast()).toContainText('정리했습니다');
  expect(readdirSync(app.path('다운로드/회의록')).sort()).toEqual(['2026-11-10 회의록.docx', '2026-12 회의록.docx', '결론.docx']);
});

test('다른 곳에 다녀와도 고치던 것이 남고, 그만두면 목록으로 돌아간다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  await page.getByLabel('말로 고치기').fill('월별로 나눠 줘');
  await page.keyboard.press('Enter');
  const monthly = page.getByRole('button', { name: '폴더 나누는 방법, 달마다 나누기' });
  await expect(monthly).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(app.row('회의록 최종.docx')).toBeVisible();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(monthly).toBeVisible();
  await expect(section(page, '2026-10')).toBeVisible();
  await page.getByRole('button', { name: '폴더 정리 그만두기' }).click();
  await expect(app.row('회의록 최종.docx')).toBeVisible();
  await expect(page.locator('.tidy')).toHaveCount(0);
});

test('찾고, 키보드로 고르고, 크게 미리 보고, 폴더에 든 것을 한꺼번에 고른다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  const chosen = () => page.locator('.tidy-row[aria-selected="true"] .tidy-from > :is(.name, .cut:not(small))').evaluateAll((all) => all.map((one) => one.getAttribute('data-tip')));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(chosen).toEqual(['KakaoTalk_20261120_093312345.jpg', '카페하루_견적서 20261103.xlsx']);
  await page.keyboard.press('Escape');
  await expect.poll(chosen).toEqual([]);

  // 옛 이름으로도, 새 이름으로도 찾는다.
  await search(page, 'kakao');
  await expect.poll(() => page.locator('.tidy-row').count()).toBe(1);
  await search(page, '카톡');
  await expect(row(page, '2026-11-20 093312 카톡.jpg')).toBeVisible();
  await search(page, '없는 이름');
  await expect(page.locator('.tidy')).toContainText('일치하는 항목이 없습니다');
  await page.locator('.tidy').getByRole('button', { name: '검색 지우기' }).click();
  await expect.poll(() => shown(page)).toEqual(PLAN);

  // 폴더의 메뉴에서 든 것을 모두 고른다.
  await section(page, '회의록').locator('.tidy-title').click({ button: 'right', position: { x: 500, y: 12 } });
  await app.menu('바뀌는 3개 모두 고르기').click();
  await expect.poll(chosen).toEqual(['2026.11.10 회의록.docx', '회의록 최종.docx', '회의록 진짜최종.docx']);
  await rowNow(page, 'IMG_20261018_142233.jpg').click();
  await expect.poll(chosen).toEqual(['IMG_20261018_142233.jpg']);
  await page.keyboard.press('Space');
  await expect(page.locator('.preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview')).toHaveCount(0);
  await page.keyboard.press('Control+a');
  await expect.poll(async () => (await chosen()).length).toBe(12);
});

test('폴더를 접어 두면 나뉘는 폴더만 한눈에 보이고, 찾는 동안에는 모두 펼친다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  const turn = (name: string) => section(page, name).locator('.tidy-place > button').first();
  await turn('사진').click();
  await expect(turn('사진')).toHaveAttribute('aria-expanded', 'false');
  await expect(section(page, '사진').locator('.tidy-row')).toHaveCount(0);
  await expect(section(page, '카페 하루').locator('.tidy-row')).toHaveCount(4);
  await turn('사진').click();
  await expect(section(page, '사진').locator('.tidy-row')).toHaveCount(2);

  await page.getByRole('button', { name: '모두 접기' }).click();
  await expect(page.locator('.tidy-row')).toHaveCount(0);
  expect(Object.keys(await shown(page))).toEqual(Object.keys(PLAN));
  await search(page, '회의');
  await expect(page.locator('.tidy-row')).toHaveCount(3);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(page.locator('.tidy-row')).toHaveCount(0);
  await page.getByRole('button', { name: '모두 펼치기' }).click();
  await expect.poll(() => shown(page)).toEqual(PLAN);
});

test('나누는 방법을 바꾸면 파일이 있던 자리에서 새 자리로 흘러간다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await tidy(app);
  await app.settled();
  const top = () => rowNow(page, '문서1.docx').evaluate((line) => line.getBoundingClientRect().top);
  const before = await top();
  await page.getByRole('button', { name: /^폴더 나누는 방법/ }).click();
  await app.menu('해마다 나누기').hover();
  // 바뀐 바로 그 장면에서는 아직 있던 자리에 있다.
  const first = await page.evaluate(() => new Promise<number>((done) => {
    const line = () => [...document.querySelectorAll('.tidy-row')].find((one) => one.querySelector('.tidy-from [data-tip="문서1.docx"]'))!;
    new MutationObserver((_, watcher) => {
      if (!document.querySelector('.tidy-title [data-tip="2026"]')) return;
      watcher.disconnect();
      requestAnimationFrame(() => done(line().getBoundingClientRect().top));
    }).observe(document.querySelector('.tidy')!, { subtree: true, childList: true });
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')].find((one) => one.textContent!.includes('해마다'))!.click();
  }));
  await app.settled();
  const far = Math.abs((await top()) - before);
  expect(far).toBeGreaterThan(80);
  expect(Math.abs(first - before)).toBeLessThan(far / 2);
  await expect(page.locator('.tidy-ghosts')).toHaveCount(0);
});

test('좁으면 지금 이름의 아랫줄에 새 이름을 적고, 넓어지면 나란히 놓는다', async ({ app }) => {
  mess(app);
  await app.start();
  const { page } = app;
  await page.setViewportSize({ width: 720, height: 760 });
  await tidy(app);
  await app.settled();
  const line = row(page, '2026-10-18 142233.jpg');
  const spots = async () => [(await line.locator('.tidy-from > .name').boundingBox())!, (await line.locator('.tidy-to > .name').boundingBox())!] as const;
  await expect(page.locator('.tidy-heads')).toHaveCount(0);
  let [now, after] = await spots();
  expect(after.y).toBeGreaterThanOrEqual(now.y + now.height);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.tidy-heads')).toHaveText('지금정리한 뒤');
  [now, after] = await spots();
  expect(after.y).toBe(now.y);
  expect(after.x).toBeGreaterThan(now.x + now.width);
});
