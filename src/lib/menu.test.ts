import { Folder } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { drawer, handy, menu, type MenuEntry, type MenuItem } from './menu';

const item = (label: string): MenuItem => ({ label });
/** 선은 `-`로, 나란히 놓인 줄은 `[가 나]`로, 서랍은 `이름(가 나)`로 적는다. */
const written = (entries: MenuEntry[]): string => entries.map((entry) => {
  if (entry === '-') return entry;
  if ('row' in entry) return `[${written(entry.row)}]`;
  if ('title' in entry) return entry.title;
  return entry.items ? `${entry.label}(${written(entry.items)})` : entry.label;
}).join(' ');

describe('메뉴 엮기', () => {
  it('빠진 항목 때문에 선이 겹치거나 처음과 끝에 남지 않는다', () => {
    expect(written(menu(false, '-', item('열기'), '-', null, '-', item('속성'), '-', undefined, '-'))).toBe('열기 - 속성');
    expect(written(menu(false, '-', null))).toBe('');
  });

  it('자주 쓰는 일이 셋은 되어야 맨 위에 한 줄로 놓고, 아니면 다른 항목 사이에 둔다', () => {
    const wide = handy(item('잘라내기'), item('복사'), false, item('삭제'));
    expect(written(menu(...wide.top, item('열기'), ...wide.rest))).toBe('[잘라내기 복사 삭제] - 열기');
    const narrow = handy(false, item('복사'), null, item('삭제'));
    expect(written(menu(...narrow.top, item('열기'), ...narrow.rest))).toBe('열기 복사 삭제');
  });

  it('서랍에 든 것이 하나뿐이면 서랍 없이 그대로 놓고, 없으면 서랍도 없다', () => {
    const [one, two] = [item('용량 살펴보기'), item('폴더 정리')];
    expect(written(menu(drawer('정리와 용량', Folder, two, false, one)))).toBe('정리와 용량(폴더 정리 용량 살펴보기)');
    expect(drawer('정리와 용량', Folder, false, '-', one, '-')).toBe(one);
    expect(drawer('정리와 용량', Folder, false, null)).toBe(false);
  });
});
