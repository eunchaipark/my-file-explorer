import { expect, test, type Page } from '@playwright/test';
import { pick } from './menus';
import { HOME, PICTURES, SITE } from './sample';
import { calls, open } from './windows';

const pane = (path: string) => ({ visits: [{ place: { kind: 'folder', path }, order: null, scroll: 0, selected: [], cursor: null }], at: 0 });
const tab = (...paths: string[]) => ({ panes: paths.map(pane), focus: 0, pinned: false });
const downloads = `${HOME}\\Downloads`;
const docs = `${HOME}\\Documents`;
const strips = (page: Page) => page.getByRole('tablist');
const selected = (page: Page) => page.locator('.tab[aria-selected="true"]');

test('예전 분할을 열어 한쪽에서만 탭을 바꾸고, 저장한 양쪽 선택을 복원', async ({ page }) => {
  const { core, errors } = await open(page, { tabs: { active: 0, tabs: [tab(downloads, docs), tab(SITE)] } });
  await expect(selected(page)).toHaveText(['다운로드', '문서']);
  await page.keyboard.press('Control+Tab');
  await expect(selected(page)).toHaveText(['홈페이지 리뉴얼', '문서']);
  await selected(page).last().click();
  await page.keyboard.press('Control+t');
  await expect(selected(page)).toHaveText(['홈페이지 리뉴얼', '홈']);
  await page.keyboard.press('Control+w');
  await expect(selected(page)).toHaveText(['홈페이지 리뉴얼', '문서']);
  await page.keyboard.press('Control+Shift+t');
  await expect(selected(page)).toHaveText(['홈페이지 리뉴얼', '홈']);
  const saved = async () => (await calls(page, 'save_tabs')).at(-1) as { tabs: { active: number; selected: number[] } };
  await expect.poll(saved).toMatchObject({ tabs: { active: 3, selected: [1, 3] } });
  core.boot.tabs = (await saved()).tabs;
  await page.reload();
  await expect(selected(page)).toHaveText(['홈페이지 리뉴얼', '홈']);
  await page.keyboard.press('Control+1');
  await expect(selected(page)).toHaveText(['홈페이지 리뉴얼', '문서']);
  await selected(page).last().click({ button: 'right' });
  await pick(page, '나란히 보기 끝내기');
  await expect(strips(page)).toHaveCount(1);
  await expect(page.locator('.tab')).toHaveText(['다운로드', '홈페이지 리뉴얼', '문서', '홈']);
  expect(errors).toEqual([]);
});

test('옆으로 분리하고 탭을 양쪽으로 옮기거나 복제한 뒤 마지막 탭 닫기', async ({ page }) => {
  const { errors } = await open(page, { tabs: { active: 0, tabs: [tab(downloads), tab(SITE), tab(PICTURES)] } });
  const left = strips(page).first().getByRole('tab');
  const right = strips(page).last().getByRole('tab');
  await left.last().click({ button: 'right' });
  await pick(page, '지금 탭과 나란히 보기');
  await expect(selected(page)).toHaveText(['다운로드', '사진']);
  await left.last().dragTo(right.first());
  await expect(left).toHaveCount(1);
  await expect(right).toHaveCount(2);
  await page.keyboard.down('Control');
  await left.first().dragTo(right.last());
  await page.keyboard.up('Control');
  await expect(right).toHaveCount(3);
  await left.first().click({ button: 'middle' });
  await expect(strips(page)).toHaveCount(1);
  await expect(left).toHaveCount(3);
  expect(errors).toEqual([]);
});
