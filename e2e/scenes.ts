/** 겹침 검사와 눈으로 보는 비교에 함께 쓰는 화면들. 이름은 아주 길게, 상태는 여러 가지로 둔다. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { AppError, Boot, BuildProgress, Conflict, Job } from '../src/bindings/core';
import {
  APP, cleanOf, CONNECTIONS, entriesOf, HOME, KINDS, LONG, LONG_APP, LONGS, NEWER, NOW, PHOTOS, PICTURES, planOf, projectAt, SETTINGS, SITE, surveyOf, untidyOf,
} from './sample';
import { item, pick } from './menus';
import { problem, row } from './windows';

/** 가장 새 버전의 바뀐 점. 진짜 적은 것이 한 줄씩 들어가는지 본다. */
const NEWEST = readFileSync(join(import.meta.dirname, '../CHANGELOG.md'), 'utf8').split(/^## /m)[1]!.split('\n').filter((line) => line.startsWith('- ')).join('\n');

const visit = (path: string | null, kind = 'folder', open: string[] = []) =>
  ({ visits: [{ place: path === null ? { kind } : { kind, path }, scroll: 0, selected: [], cursor: null }], at: 0, open });
const tab = (...panes: ReturnType<typeof visit>[]) => ({ panes, focus: 0, pinned: false });
export const job = (more: Partial<Job>): Job => ({
  id: 1, kind: 'copy', phase: 'running', window: 'w1', count: 4, firstName: '강의 1편.mp4', dest: 'D:\\', filesDone: 1, filesTotal: 4, progress: 0.62,
  etaSecs: 20, verifying: false, conflicts: [], failures: [], results: [], build: null, cleaned: null, links: 0, ...more,
});
/** 빌드. `made`는 만든 파일의 이름이고, `why`는 실패한 까닭이다. */
export const buildJob = (more: Partial<Job>, build: Partial<BuildProgress> = {}, made: string[] = [], why?: string): Job => job({
  kind: 'build', count: 1, firstName: 'budget-app', dest: null, filesDone: 0, filesTotal: 0, progress: 0, etaSecs: null,
  results: made.map((name) => `${APP}\\build\\app\\outputs\\flutter-apk\\${name}`),
  failures: why === undefined ? [] : [{ path: APP, name: 'budget-app', error: { code: 'other', message: why, path: null, program: null } }],
  build: { project: APP, goal: 'releaseApk', since: NOW - 83_000, line: '> Task :app:compileReleaseKotlin', trouble: null, caution: null, ...build }, ...more,
});
const brief = (path: string, name: string, size: number, modified: number) => ({ path: `${path}\\${name}`, name, size, modified, isDir: false });
const conflict = (id: number, name: string): Conflict => ({
  id, source: brief(`${HOME}\\Downloads`, name, 9_900_000, NOW), target: brief(`${HOME}\\Documents\\${LONG}`, name, 1_023_000, NOW - 9e9), canReplace: true,
});

/** 모아 둔 것. 보고 있는 폴더의 것과 다른 폴더의 것 */
const SHELF = [...entriesOf(`${HOME}\\Documents`).slice(0, 3), ...entriesOf(LONGS).slice(0, 14)];

export interface Scene {
  boot?: Partial<Boot>;
  /** 이 명령에는 이렇게 답한다. */
  answers?: Record<string, (args: never) => unknown>;
  act?: (page: Page) => Promise<void>;
}

const open = (path: string): Partial<Boot> => ({ tabs: { folder: path } });
/** 양옆 패널의 너비를 바꾸어 둔 것 */
const sized = (sideWidth: number, panelWidth: number): Partial<Boot> => ({ settings: { ...SETTINGS, sideWidth, panelWidth } });
/** 용량을 살펴보는 칸. `largest`면 큰 파일만 본다. */
const weighing = (root: string, largest = false) => {
  const pane = visit(root);
  return { ...pane, visits: [{ ...pane.visits[0]!, survey: { root, largest, order: { sort: 'size', descending: true, group: null } } }] };
};
const weigh = (...panes: ReturnType<typeof visit>[]): Partial<Boot> => ({ tabs: { tab: tab(...panes) } });
/** 아직 세는 중일 때의 답 */
const halfway = (paused: boolean) => ({
  survey_look: ({ dir }: { dir: string }) => surveyOf(dir, { done: false, paused, locked: 1284, counted: 130e9 }),
});
const setting = async (page: Page) => {
  await page.getByRole('button', { name: '더보기' }).first().click();
  await page.locator('.menu-item', { hasText: '설정' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
};
const OFFICE = '\\\\FILES\\공용';
const fail = (code: AppError['code'], path = OFFICE) => () => Promise.reject(problem(code, path));
/** 두 번째 것은 이름이 아주 길고 끊겨 있다. */
const wordy = CONNECTIONS.map((item) => (item.path === OFFICE ? { ...item, name: `${LONG} 공용 저장소`, broken: true } : item));
const fillConnect = async (page: Page) => {
  await page.getByRole('button', { name: '주소 연결' }).click();
  await page.getByLabel('주소', { exact: true }).fill('\\\\아주-긴-이름을-가진-사무실-공용-저장소-2026\\고객 만족도 조사');
  await expect(page.getByText('공유 폴더(SMB)로 연결합니다')).toBeVisible();
};
/** 이름으로 가기를 열고 적는다. 긴 이름의 파일을 골라 두어, 명령에도 그 이름이 나온다. */
const jump = (text: string, first?: string): Scene => ({
  boot: open(`${HOME}\\Documents`),
  act: async (page) => {
    await row(page, `${LONG}.xlsx`).click();
    await page.keyboard.press('Control+k');
    const box = page.getByRole('dialog', { name: '이름으로 가기' });
    await box.getByRole('combobox').fill(text);
    await expect(box.locator('[aria-selected="true"] > .cut').first()).toHaveText(first ?? /./);
  },
});
const view = (n: number) => async (page: Page) => page.keyboard.press(`Control+Shift+${n}`);
/** 이름이 긴 파일을 크게 미리 본다. */
const look = (ext: string, more?: (page: Page) => Promise<unknown>): Scene => ({
  boot: open(LONGS),
  act: async (page) => {
    await row(page, `${LONG}.${ext}`).click();
    await page.keyboard.press('Space');
    await expect(page.locator('.preview .take[data-on]:not([data-wait]), .preview [role="alert"]').first()).toBeVisible();
    await more?.(page);
  },
});
/** 위쪽 막대의 ‘프로젝트’에서 고른다. */
const inProject = (label: string) => async (page: Page) => {
  await page.getByRole('button', { name: '프로젝트', exact: true }).click();
  await page.locator('.menu-item', { hasText: label }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
};
const press = (name: string) => async (page: Page) => {
  await page.getByRole('button', { name }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
};
const seek = async (page: Page, text: string) => {
  await page.keyboard.press('Control+f');
  await page.keyboard.type(text);
  await expect(page.locator('.found small')).toBeVisible();
};
/** 오른쪽 패널에 작게 나오는 것 */
const small = (ext: string): Scene => ({
  boot: open(LONGS),
  act: async (page) => {
    await row(page, `${LONG}.${ext}`).click();
    // 글자가 크면 자리가 좁아서 패널이 저절로 나오지 않는다.
    const narrow = await page.evaluate(() => innerWidth < 1080 * (parseFloat(getComputedStyle(document.documentElement).fontSize) / 16));
    if (narrow) await page.getByRole('button', { name: '오른쪽 패널', exact: true }).click();
    await expect(page.locator('.small-take[data-look="ready"]')).toBeVisible();
  },
});

/** 이름이 긴 파일의 메뉴에서 압축하기를 고른다. */
const packing = async (page: Page) => {
  await row(page, `${LONG}.jpg`).click({ button: 'right' });
  await pick(page, '압축하기');
  await expect(page.getByRole('dialog')).toBeVisible();
};

/** 폴더를 정리하는 모습 */
const tidy = (act?: (page: Page) => Promise<unknown>, more: Scene = {}): Scene => ({
  boot: open(`${HOME}\\Downloads`), ...more,
  act: async (page) => {
    await page.getByRole('button', { name: '더보기' }).first().click();
    await pick(page, '정리와 용량', '폴더 정리');
    await act?.(page);
  },
});
const tidied = (page: Page) => expect(page.locator('.tidy-row').first()).toBeVisible();

/** 디스크를 정리하는 모습 */
const clean = (act?: (page: Page) => Promise<unknown>, more: Scene = {}): Scene => ({
  boot: open('C:\\'), ...more,
  act: async (page) => {
    await page.getByRole('button', { name: '더보기' }).first().click();
    await pick(page, '정리와 용량', '디스크 정리');
    await expect(page.getByRole('region', { name: '비울 자리' })).toBeVisible();
    await act?.(page);
  },
});
/** 갈래를 펼친다. 자리가 좁으면 아래로 내려가서 누른다. */
const unfold = (...titles: string[]) => async (page: Page) => {
  const list = page.locator('.list[data-mode="clean"] > .scroller');
  for (const title of titles) {
    const head = page.getByRole('treeitem', { name: title, exact: true });
    for (let i = 0; i < 40 && !(await head.isVisible()); i += 1) await list.evaluate((view) => view.scrollBy(0, 200));
    await head.click({ position: { x: 200, y: 20 } });
    await expect(head).toHaveAttribute('aria-expanded', 'true');
  }
};
const say = (text: string, sends = false) => async (page: Page) => {
  await tidied(page);
  await page.getByLabel('말로 고치기').fill(text);
  if (sends) await page.keyboard.press('Enter');
  await expect(page.locator(sends ? '.tidy-asks button' : '.tidy-heard button').first()).toBeVisible();
};

export const SCENES: Record<string, Scene> = {
  '홈': {},
  '폴더': { boot: open(SITE), act: (page) => page.locator('.row').nth(2).click() },
  '모든 종류': { boot: open(KINDS), act: (page) => page.locator('.row').nth(3).click() },
  '모든 종류의 큰 아이콘': { boot: open(KINDS), act: view(2) },
  '저장 공간': { boot: open(SITE), act: (page) => page.getByRole('button', { name: '오른쪽 패널', exact: true }).click() },
  '긴 이름': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row').nth(2).click();
    await page.locator('.row').nth(1).click({ modifiers: ['Shift'] });
  } },
  '가장 넓힌 패널': { boot: { ...open(`${HOME}\\Documents`), ...sized(480, 640) }, act: (page) => row(page, `${LONG}.xlsx`).click() },
  '가장 좁힌 패널': { boot: { ...open(`${HOME}\\Documents`), ...sized(160, 260) }, act: (page) => row(page, `${LONG}.xlsx`).click() },
  '가장 넓힌 패널과 홈': { boot: sized(480, 640), act: (page) => page.getByRole('button', { name: '오른쪽 패널', exact: true }).click() },
  '가장 좁힌 패널과 홈': { boot: sized(160, 260), act: (page) => page.getByRole('button', { name: '오른쪽 패널', exact: true }).click() },
  '긴 이름 하나': { boot: open(`${HOME}\\Documents`), act: (page) => page.locator('.row', { hasText: '고객' }).nth(1).click() },
  '아주 큰 아이콘': { boot: open(`${HOME}\\Documents`), act: view(1) },
  '큰 아이콘': { boot: open(`${HOME}\\Documents`), act: view(2) },
  '보통 아이콘': { boot: open(`${HOME}\\Documents`), act: view(3) },
  '작은 아이콘': { boot: open(`${HOME}\\Documents`), act: view(4) },
  '목록': { boot: open(`${HOME}\\Documents`), act: view(5) },
  '타일': { boot: open(`${HOME}\\Documents`), act: view(7) },
  '내용': { boot: open(`${HOME}\\Documents`), act: view(8) },
  '트리': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await view(9)(page);
    await page.locator('.twist').first().click();
    await row(page, `${LONG}.csv`).click();
  } },
  '모두 펼친 트리': { boot: open(HOME), act: async (page) => {
    await view(9)(page);
    await page.getByRole('button', { name: '모두 펼치기' }).click();
    await expect(row(page, '회의 메모.txt')).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.locator('.twist-note').first()).toBeVisible();
  } },
  '나란히 본 트리': {
    boot: {
      tabs: { active: 0, tabs: [tab(visit(HOME, 'folder', [`${HOME}\\Projects`, SITE, `${SITE}\\사진 원본`]), visit(`${HOME}\\Documents`, 'folder', [LONGS]))] },
      folderViews: Object.fromEntries([HOME, `${HOME}\\Documents`].map((path) => [path.toLowerCase(), { mode: 'tree' }])),
    },
    act: (page) => row(page, `${LONG}.md`).click(),
  },
  '단': { boot: open(SITE), act: async (page) => {
    await view(0)(page);
    await row(page, 'Documents').click();
    await row(page, LONG).click();
    await expect(page.locator('.step')).toHaveCount(3);
  } },
  '나란히 본 단': {
    boot: {
      tabs: { active: 0, tabs: [tab(visit(SITE), visit(HOME))] },
      folderViews: { [HOME.toLowerCase()]: { mode: 'columns' } },
    },
    act: async (page) => {
      await page.locator('.pane').nth(1).locator('.row').nth(1).click();
      await expect(page.locator('.pane').nth(1).locator('.step')).toHaveCount(2);
    },
  },
  '보기 설정': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await view(9)(page);
    await page.getByRole('button', { name: '보기 설정' }).click();
    await expect(page.getByRole('dialog', { name: '보기 설정' })).toBeVisible();
  } },
  '묶어 본 단': {
    boot: {
      ...open(KINDS), folderViews: { [KINDS.toLowerCase()]: { mode: 'columns', order: { sort: 'name', descending: false, group: 'kind' } } },
    },
    act: async (page) => {
      await page.locator('.group[data-group]').nth(1).click();
      await page.locator('.group[data-group]').nth(3).hover();
      await expect(page.locator('[data-group-all]').nth(2)).toHaveCSS('opacity', '1');
    },
  },
  '하위 폴더까지 한꺼번에': {
    boot: open(HOME),
    act: async (page) => {
      await page.keyboard.press('Control+Shift+H');
      await expect(page.locator('.status')).toContainText('하위 폴더까지');
      await expect(page.locator('.pane .row').first()).toBeVisible();
    },
  },
  '축소판': { boot: { ...open(PICTURES), folderViews: {} } },
  '큰 축소판': { boot: { ...open(PICTURES), folderViews: { [PICTURES.toLowerCase()]: { mode: 'extraLarge' } } } },
  '타일 축소판': { boot: { ...open(PICTURES), folderViews: { [PICTURES.toLowerCase()]: { mode: 'tiles' } } } },
  '나란히 보기와 여러 탭': {
    boot: {
      tabs: { active: 0, tabs: [tab(visit(`${HOME}\\Downloads`), visit(`${HOME}\\Documents`)), tab(visit(`${HOME}\\Documents\\${LONG}`)), ...Array.from({ length: 7 }, () => tab(visit(SITE)))] },
      jobs: [job({}), job({ id: 2, kind: 'move', count: 1, firstName: `${LONG}.xlsx`, phase: 'paused' })],
    },
    act: (page) => page.locator('.pane').first().locator('.row').nth(1).click(),
  },
  '진행 상황': {
    boot: { ...open(SITE), jobs: [job({ count: 1, firstName: `${LONG}.xlsx` })] },
    act: async (page) => {
      await page.locator('.row').nth(1).click();
      await page.locator('.row').nth(4).click({ modifiers: ['Shift'] });
    },
  },
  '여러 작업': {
    boot: { ...open(SITE), jobs: [job({ count: 1, firstName: `${LONG}.xlsx` }), job({ id: 2, phase: 'diskFull' }), job({ id: 3, phase: 'waiting', count: 12000 }), job({ id: 4, phase: 'disconnected' })] },
    act: (page) => page.getByRole('button', { name: '외 3건' }).click(),
  },
  '네트워크': { boot: open('\\\\'), act: (page) => page.locator('.row').first().click() },
  '펼친 네트워크와 Linux': { boot: open('\\\\NAS'), act: async (page) => {
    for (const name of ['민지의 S24', '네트워크', 'NAS', 'Linux', 'Ubuntu']) {
      await page.locator('.side-item').filter({ hasText: name }).first().focus();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.side-item').filter({ hasText: name }).first()).toHaveAttribute('aria-expanded', 'true');
    }
    await expect(page.locator('.side-item').filter({ hasText: 'etc' })).toBeVisible();
  } },
  '연결할 수 없는 컴퓨터': { boot: open('\\\\아주-긴-이름을-가진-사무실-공용-저장소-2026') },
  '휴지통': { boot: { tabs: { active: 0, tabs: [tab(visit(null, 'trash'))] } }, act: (page) => page.locator('.row').nth(1).click() },
  '찾기': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.keyboard.press('Control+f');
    await page.locator('.search input').fill('없는 이름');
  } },
  '경로 입력': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.keyboard.press('Control+l');
    await page.getByLabel('경로 입력').fill(`${HOME}\\D`);
    await expect(page.locator('.suggest')).toBeVisible();
  } },
  '사라진 폴더': { boot: open(`${HOME}\\Pictures\\제주 2026`) },
  '같은 이름 하나': { boot: { ...open(SITE), jobs: [job({ phase: 'needsDecision', conflicts: [conflict(1, `${LONG}.xlsx`)] })] } },
  '같은 이름 여럿': { boot: { ...open(SITE), jobs: [job({ phase: 'needsDecision', conflicts: [conflict(1, `${LONG}.xlsx`), conflict(2, '일정.xlsx'), { ...conflict(3, '발표.pptx'), canReplace: false }] })] } },
  '실패': {
    boot: { ...open(SITE), jobs: [job({ phase: 'done', filesDone: 12, failures: [
      { path: `${SITE}\\${LONG}.xlsx`, name: `${LONG}.xlsx`, error: { code: 'inUse', message: '', path: null, program: 'Microsoft Excel' } },
      { path: `${SITE}\\가.txt`, name: '가.txt', error: { code: 'accessDenied', message: '', path: null, program: null } },
    ] })] },
    act: (page) => page.getByRole('button', { name: '자세히' }).click(),
  },
  '폴더 등록': { boot: open(SITE), act: async (page) => {
    await page.getByRole('button', { name: '폴더 등록' }).click();
    await page.getByLabel('폴더', { exact: true }).fill(`${HOME}\\Documents`);
    await expect(page.locator('.picker-list')).toContainText('고객 만족도');
  } },
  '이름으로 가기': jump(''),
  '이름으로 찾은 곳': jump('2026', '2026 제주'),
  '이름으로 찾은 명령': jump('이름', '이름 변경'),
  '맞는 곳이 없는 이름': jump(LONG.replaceAll(' ', 'ㅋ')),
  '적는 중인 경로': jump(`${HOME}\\`, `${HOME}\\`),
  '용량 살펴보기': { boot: weigh(weighing('C:\\')) },
  '용량을 세는 중': { boot: weigh(weighing('C:\\')), answers: halfway(false) },
  '용량 세기를 멈춤': { boot: weigh(weighing(`${HOME}\\Documents`)), answers: halfway(true) },
  '큰 파일': { boot: weigh(weighing(LONGS, true)), act: (page) => page.keyboard.press('Control+a') },
  '큰 파일이 없음': { boot: weigh(weighing(`${SITE}\\사진 원본`, true)) },
  '나란히 본 용량': { boot: weigh(weighing('C:\\'), weighing(`${HOME}\\Documents`, true)), answers: halfway(false) },
  '폴더 정리': tidy(tidied),
  '폴더를 접어 둔 정리': tidy(async (page) => {
    await tidied(page);
    await page.getByRole('button', { name: '모두 접기' }).click();
    await expect(page.locator('.tidy-row')).toHaveCount(0);
  }),
  '정리할 것을 모두 고름': tidy(async (page) => {
    await tidied(page);
    await page.keyboard.press('Control+a');
  }),
  '정리할 이름을 고치는 중': tidy(async (page) => {
    await tidied(page);
    await page.locator('.tidy-row').nth(1).dblclick();
    await page.locator('.tidy-field input').fill(`${LONG}: 사본`);
    await page.keyboard.press('Enter');
    await expect(page.locator('.tidy-field [role="alert"]')).toBeVisible();
  }),
  '정리할 폴더의 이름을 고치는 중': tidy(async (page) => {
    await tidied(page);
    await page.locator('.tidy-title').nth(0).getByRole('button', { name: '폴더 바꾸기' }).click();
    await pick(page, '이름 바꾸기');
    await page.locator('.tidy-field input').fill('a/b');
    await page.keyboard.press('Enter');
    await expect(page.locator('.tidy-field [role="alert"]')).toBeVisible();
  }),
  '정리해 달라고 적는 중': tidy(say(`영수증은 따로 모으고 ${LONG}을 보고서로 바꿔 줘`)),
  '정리해 달라는 말을 모름': tidy(say(LONG)),
  '부탁한 대로 한 정리': tidy(say(`영수증은 ${LONG.slice(0, 40)} 폴더로 모으고 회의를 미팅으로 바꾸고 엑셀은 그대로 둬`, true)),
  '정리하는 이름 규칙': tidy(async (page) => {
    await tidied(page);
    await page.getByRole('button', { name: '이름 규칙' }).click();
    await expect(page.getByRole('dialog', { name: '이름 규칙' })).toBeVisible();
  }),
  '정리하지 않는 폴더': tidy((page) => expect(page.locator('.tidy').getByRole('alert')).toBeVisible(), { answers: { tidy_look: () => untidyOf({ folders: [], files: [], refused: 'home' }) } }),
  '정리할 것이 없음': tidy((page) => expect(page.locator('.tidy-foot')).toContainText('이미 가지런합니다'), { answers: { tidy_look: () => untidyOf({ files: [], folders: [{ path: '', kept: null, items: 0 }], cut: true }) } }),
  '정리하는 동안의 진행 상황과 모아 둔 것': tidy(tidied, {
    boot: { ...open(`${HOME}\\Downloads`), shelf: SHELF, jobs: [job({ count: 1, firstName: `${LONG}.xlsx` }), job({ id: 2, phase: 'diskFull' })] },
  }),
  '디스크 정리': clean(),
  '디스크 정리의 갈래를 펼침': clean(unfold('브라우저 캐시', '임시 파일')),
  '디스크 정리에서 내 파일을 고름': clean(async (page) => {
    await unfold('똑같은 파일')(page);
    await page.locator('.clean-line[aria-level="2"]').nth(0).locator('[data-check]').click();
    await page.locator('.clean-line[aria-level="2"]').nth(0).locator('.clean-text').click();
  }),
  '디스크 정리의 끝': clean((page) => page.locator('.list[data-mode="clean"] > .scroller').evaluate((view) => view.scrollTo(0, 1e6))),
  '디스크에서 찾는 중': clean(undefined, { answers: { clean_look: ({ since }: { since: number }) => cleanOf(since, { items: since ? [] : cleanOf().items.slice(0, 3), searching: ['app', 'tool', 'copy', 'installer', 'archive', 'large', 'received', 'project'], seen: 128_400 }) } }),
  '디스크에서 찾은 것을 거름': clean(async (page) => {
    await page.keyboard.press('Control+f');
    await page.keyboard.type('계약');
    await expect(page.locator('.clean-line[aria-level="2"]').first()).toBeVisible();
  }),
  '디스크에 지울 것이 없음': clean(undefined, { answers: { clean_look: () => cleanOf(0, { items: [] }) } }),
  '디스크를 비우기 전에 물음': clean(async (page) => {
    await page.getByRole('button', { name: '비우기' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  }),
  '나란히 본 디스크 정리': clean(undefined, { boot: weigh(visit('C:\\'), visit(`${HOME}\\Documents`)) }),
  '나란히 본 정리': tidy(tidied, { boot: weigh(visit(`${HOME}\\Downloads`), visit(`${HOME}\\Documents`)) }),
  '모아 둔 것': { boot: { ...open(`${HOME}\\Documents`), shelf: SHELF, jobs: [job({})] }, act: (page) => expect(page.locator('.shelved').first()).toBeVisible() },
  '아이콘으로 본 모아 둔 것': { boot: { ...open(`${HOME}\\Documents`), shelf: SHELF }, act: view(3) },
  '타일로 본 모아 둔 것': { boot: { ...open(`${HOME}\\Documents`), shelf: SHELF }, act: view(7) },
  '모아 둔 것과 고른 것': { boot: { ...open(`${HOME}\\Documents`), shelf: SHELF, jobs: [job({})] }, act: (page) => page.keyboard.press('Control+a') },
  '펼친 모아 둔 것': { boot: { ...open(`${HOME}\\Documents`), shelf: SHELF }, act: async (page) => {
    await page.getByRole('button', { name: '모아 둔 것' }).click();
    await expect(page.getByRole('dialog', { name: '모아 둔 것' })).toBeVisible();
  } },
  '끌어서 모아 두기': { boot: { ...open(`${HOME}\\Documents`), shelf: SHELF, jobs: [job({})] }, act: async (page) => {
    const box = (await page.locator('.row').nth(3).locator('.name').boundingBox())!;
    await page.mouse.move(box.x + 8, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 40, box.y + 40, { steps: 4 });
    await expect(page.locator('.shelf-zone')).toBeVisible();
  } },
  '설정': { boot: open(SITE), act: setting },
  '오픈 소스 고지': { boot: open(SITE), act: async (page) => {
    await setting(page);
    await page.locator('.setting', { hasText: '오픈 소스 고지' }).getByRole('button').click();
    await expect(page.locator('.notices')).toContainText('MIT');
  } },
  '한꺼번에 이름 변경': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.keyboard.press('Control+a');
    await page.keyboard.press('F2');
    await page.getByLabel('새 이름').fill(LONG);
  } },
  '이름 변경': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row', { hasText: '고객' }).nth(1).click();
    await page.keyboard.press('F2');
  } },
  '파일 메뉴': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row', { hasText: '고객' }).nth(1).click({ button: 'right' });
    await expect(page.locator('.menu')).toBeVisible();
  } },
  '폴더의 하위 메뉴': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.locator('.row').first().click({ button: 'right' });
    await item(page, '다른 폴더로').hover();
    await item(page, '이동', 1).hover();
    await expect(page.locator('.menu')).toHaveCount(3);
  } },
  '빈 곳 메뉴': { boot: open(`${HOME}\\Projects`), act: async (page) => {
    const box = (await page.locator('.scroller').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 12, { button: 'right' });
    await expect(page.locator('.menu-cell')).toHaveCount(4);
    await item(page, '정리와 용량').hover();
    await expect(page.locator('.menu')).toHaveCount(2);
  } },
  '더보기': { boot: open(`${HOME}\\Documents`), act: async (page) => {
    await page.getByRole('button', { name: '더보기' }).first().click();
    await item(page, '고르기').hover();
    await expect(page.locator('.menu')).toHaveCount(2);
  } },
  '연결한 폴더': { boot: { ...open(PHOTOS), connections: wordy }, act: (page) => page.locator('.row').nth(4).click() },
  '끊긴 연결': {
    boot: { ...open(PHOTOS), connections: CONNECTIONS.map((item) => ({ ...item, name: `${LONG} 공용 저장소`, broken: item.id === 1 })) },
    act: (page) => expect(page.locator('.notice')).toBeVisible(),
  },
  '아직 연결하지 않은 곳': { boot: open(OFFICE), answers: { list_dir: fail('notConnected') } },
  '연결하지 못한 곳': { boot: { ...open(OFFICE), connections: wordy }, answers: { list_dir: fail('disconnected') } },
  '주소 연결': { act: fillConnect },
  '주소 연결 실패': { answers: { add_connection: fail('loginConflict') }, act: async (page) => {
    await fillConnect(page);
    await page.getByLabel('아이디').fill('minji');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
  } },
  '주소 편집': { act: async (page) => {
    await page.locator('.side-item', { hasText: '집 NAS' }).click({ button: 'right' });
    await page.locator('.menu-item', { hasText: '주소 편집' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  } },
  '로그인': { boot: { connections: wordy }, answers: { list_dir: fail('loginNeeded'), log_in: fail('wrongPassword') }, act: async (page) => {
    await page.locator('.side-item', { hasText: '공용 저장소' }).click();
    await page.getByLabel('비밀번호', { exact: true }).fill('1234567890'.repeat(8));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
  } },
  '수정 허용': { boot: { ...open(PHOTOS), connections: [{ ...CONNECTIONS[0]!, name: `${LONG} 공용 저장소` }] }, act: async (page) => {
    await page.getByRole('button', { name: '보기 전용' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  } },
  '연결 메뉴': { act: async (page) => {
    await page.locator('.side-item', { hasText: '집 NAS' }).click({ button: 'right' });
    await expect(page.locator('.menu')).toBeVisible();
  } },
  '새 버전': { boot: { update: NEWER } },
  '업데이트 내려받는 중': { boot: { update: { ...NEWER, phase: 'downloading', progress: 0.43 } } },
  '업데이트가 기다리는 중': { boot: { update: { ...NEWER, phase: 'waiting' } } },
  '업데이트 설치': { boot: { update: { ...NEWER, phase: 'installing' } } },
  '설정의 업데이트': {
    boot: { update: { ...NEWER, found: { version: '0.3.0', notes: `${NEWEST}\n- ${'https://'.repeat(20)}` } } },
    act: async (page) => {
      await setting(page);
      await page.getByText('새 버전 자동으로 확인').scrollIntoViewIfNeeded();
    },
  },
  '프로젝트 메뉴': { boot: open(APP), act: async (page) => {
    await page.getByRole('button', { name: '프로젝트', exact: true }).click();
    await expect(page.locator('.menu')).toBeVisible();
  } },
  '프로젝트의 우클릭 메뉴': { boot: open('C:\\dev'), act: async (page) => {
    await row(page, 'budget-app').click({ button: 'right' });
    await page.locator('.menu-item', { hasText: '프로젝트' }).hover();
    await expect(page.locator('.menu')).toHaveCount(2);
  } },
  '빌드를 묻는 창': {
    boot: open(LONG_APP), act: inProject('APK 만들기'),
    answers: { plan_build: () => planOf(LONG_APP, 'releaseApk', { downloaded: true, command: `"${LONG_APP}\\flutter\\bin\\flutter.bat" build apk --release` }) },
  },
  '빌드에 필요한 JDK': {
    boot: open(APP), act: inProject('APK 만들기'),
    answers: { plan_build: () => planOf(APP, 'releaseApk', { needs: { kind: 'java', gradle: '8.11.1', from: 17, to: 23, found: [8, 11] } }) },
  },
  '빌드에 필요한 라이브러리': {
    boot: open(APP), act: async (page) => {
      await inProject('APK 만들기')(page);
      await page.getByRole('button', { name: '다시 확인' }).click();
      await expect(page.getByRole('alert')).toBeVisible();
    },
    answers: { plan_build: () => planOf(APP, 'releaseApk', { needs: { kind: 'libraries', command: 'npm install' } }) },
  },
  '옮겨야 만들 수 있는 프로젝트': {
    boot: open(LONG_APP), act: inProject('APK 만들기'), answers: { plan_build: () => planOf(LONG_APP, 'releaseApk', { needs: { kind: 'plainPath' } }) },
  },
  '만들 수 없는 프로젝트': {
    boot: open(APP), act: inProject('APK 만들기'), answers: { project_at: () => ({ ...projectAt(APP), goals: [], unbuildable: 'noAndroid' }) },
  },
  '빌드 중': {
    boot: { ...open(APP), jobs: [buildJob({ firstName: LONG }, { line: `> ${LONG} `.repeat(4) }), buildJob({ id: 2, phase: 'waiting' }), job({ id: 3 }), buildJob({ id: 4 }, { caution: 'unsigned' }, [], undefined), buildJob({ id: 5, phase: 'done' }, { caution: 'devServer' }, [`${LONG}.apk`, '둘.apk'])] },
    act: (page) => page.getByRole('button', { name: '외 4건' }).click(),
  },
  '빌드 기록': { boot: { ...open(APP), jobs: [buildJob({ firstName: LONG })] }, act: async (page) => {
    await press('기록 보기')(page);
    await expect(page.locator('.log')).toContainText('Built');
  } },
  '실패한 빌드': {
    boot: { ...open(APP), jobs: [buildJob({ phase: 'done' }, { trouble: 'code' }, [], `e: file:///${LONG_APP}/lib/main.dart:12:5 Unresolved reference 'foo'.\n${'Compilation error. '.repeat(30)}`)] },
    act: async (page) => {
      await press('자세히')(page);
      await page.getByRole('button', { name: '기록 전체 보기' }).click();
      await expect(page.locator('.log')).toContainText('Built');
    },
  },
  '만든 앱': { boot: { ...open(APP), jobs: [buildJob({ phase: 'done' }, { caution: 'unsigned' }, [`${LONG}.apk`, 'app-release-unsigned.apk'])] }, act: press('자세히') },
  '프로젝트 묶기': { boot: open(LONG_APP), act: async (page) => {
    await inProject('보내기용으로 묶기')(page);
    await page.getByRole('checkbox', { name: 'Git 기록' }).click();
    await expect(page.locator('.dialog')).toContainText('파일 2,107개');
  } },
  '압축하기': { boot: open(LONGS), act: async (page) => {
    await packing(page);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: '같은 이름이 이미 있습니다' })).toBeVisible();
  } },
  '비밀번호를 걸어 압축하기': { boot: open(LONGS), act: async (page) => {
    await packing(page);
    await page.getByRole('checkbox', { name: '비밀번호 걸기' }).click();
    await page.getByLabel('비밀번호', { exact: true }).fill('한글 비밀번호');
    await expect(page.getByRole('alert')).toBeVisible();
  } },
  '잠긴 zip': { boot: open(LONGS), act: async (page) => {
    await row(page, `${LONG}.zip`).click({ button: 'right' });
    await pick(page, '압축 풀기');
    await page.getByLabel('비밀번호', { exact: true }).fill('틀린 것');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toContainText('맞지 않습니다');
  } },
  '일부를 풀지 못한 zip': {
    boot: { ...open(LONGS), jobs: [job({ kind: 'unpack', phase: 'done', count: 1, firstName: `${LONG}.zip`, dest: LONGS, filesDone: 1280, links: 3, failures: [
      { path: `${LONGS}\\${LONG}\\${LONG}.jpg`, name: `${LONG}.jpg`, error: { code: 'other', message: '압축 파일이 손상되어 읽을 수 없습니다', path: null, program: null } },
    ] })] },
    act: press('자세히'),
  },
  '비어 있음': { boot: { ...open(`${SITE}\\사진 원본`), favorites: [], disks: [] } },
  '미리보기 · 그림': look('jpg'),
  '미리보기 · 글': look('txt', (page) => seek(page, '고객')),
  '미리보기 · 코드': look('js'),
  '미리보기 · 표': look('csv', async (page) => {
    await seek(page, '고객');
    await page.getByLabel('모두 고르기').click();
    await expect(page.locator('.pill')).toContainText('평균');
  }),
  '미리보기 · 마크다운': look('md'),
  '미리보기 · PDF': look('pdf', async (page) => {
    await page.getByRole('button', { name: '축소판 펴기' }).click();
    await expect(page.locator('.thumb canvas').first()).toBeVisible();
    await seek(page, '제주');
  }),
  '미리보기 · 목차': look('pdf', async (page) => {
    await page.getByRole('button', { name: '축소판 펴기' }).click();
    await page.getByRole('button', { name: '목차' }).click();
  }),
  '미리보기 · 한글': look('hwp', async (page) => {
    await page.getByRole('button', { name: '축소판 펴기' }).click();
    await expect(page.locator('.thumb canvas').first()).toBeVisible();
    await seek(page, '고객');
  }),
  '미리보기 · 워드': look('docx', (page) => seek(page, '고객')),
  '미리보기 · PPT': look('pptx', async (page) => {
    await page.getByRole('button', { name: '발표자 노트 펴기' }).click();
    await expect(page.locator('.notes')).toBeVisible();
    await expect(page.locator('.thumb canvas').first()).toBeVisible();
  }),
  '미리보기 · 엑셀': look('xlsx', async (page) => {
    // 컴퓨터가 바쁘면 표가 자판을 받기 전에 누르게 된다.
    await expect(async () => {
      await page.keyboard.press('Control+a');
      await expect(page.locator('.pill')).toContainText('평균', { timeout: 1_000 });
    }).toPass();
    await seek(page, '고객');
  }),
  '미리보기 · 칸이 많은 시트': look('xlsx', async (page) => {
    await page.getByRole('tablist', { name: '시트' }).getByRole('tab').nth(1).click();
    await expect(page.locator('.preview')).toContainText('서식 없이 값만 보입니다');
  }),
  '미리보기 · 글만 보이는 문서': look('doc', (page) => seek(page, '고객')),
  '미리보기 · 압축 파일': look('zip'),
  '미리보기 · 영상': look('mov'),
  '미리보기 · 열 수 없는 파일': look('7z'),
  '미리보기 · 큰 파일': { boot: open(LONGS), act: async (page) => {
    // 글자가 크면 아래쪽에 있어 바로 보이지 않는다.
    await row(page, `${LONG}.jpg`).click();
    await page.keyboard.press('End');
    await expect(row(page, '큰 그림.png')).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: '미리보기 불러오기' }).last()).toBeVisible();
  } },
  '미리보기 · 메뉴': look('pdf', async (page) => {
    await page.locator('.preview').getByRole('button', { name: '더보기' }).click();
    await expect(page.locator('.menu')).toBeVisible();
  }),
  '작은 미리보기 · 표': small('csv'),
  '작은 미리보기 · 마크다운': small('md'),
  '작은 미리보기 · 압축 파일': small('zip'),
  '작은 미리보기 · 엑셀': small('xlsx'),
  '작은 미리보기 · 글만 보이는 문서': small('doc'),
};
