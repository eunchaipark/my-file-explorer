import { describe, expect, it } from 'vitest';
import type { CleanItem, CleanKind } from '../bindings/core';
import {
  absorb, blocksOf, busyNote, doneText, EMPTY, forgetItems, KINDS, lacking, ORDER, pickItems, pickKind, picksOf, question, rechoose, sumText, tally, titleOf,
  UNTOUCHED, type Choice, type Groups,
} from './clean';

const MB = 1 << 20;
let last = 0;
const make = (kind: CleanKind, name: string, more: Partial<CleanItem> = {}): CleanItem => ({
  id: ++last, kind, name, path: kind === 'trash' ? null : `C:\\어딘가\\${name}`, isDir: false, bytes: MB, files: 1, modified: 0, inUse: false,
  suggested: ['trash', 'temp', 'browser', 'app', 'report'].includes(kind), keep: null, ...more,
});
const found = (items: CleanItem[], choice: Choice = UNTOUCHED, groups: Groups = EMPTY) => absorb(groups, { items, gone: [] }, choice).groups;
const names = (groups: Groups, kind: CleanKind) => groups[kind].items.map(({ name }) => name);
const all = (kinds: CleanKind[]) => new Set(kinds);
const where = ({ path }: CleanItem) => (path ?? '').split('\\').slice(1, -1).join(' › ');

describe('찾은 것 모으기', () => {
  it('갈래마다 큰 것부터 놓고, 달라지지 않은 갈래는 그대로 둔다', () => {
    const first = found([make('temp', '작은 것'), make('temp', '큰 것', { bytes: 9 * MB }), make('large', '영상.mp4', { bytes: 500 * MB })]);
    expect(names(first, 'temp')).toEqual(['큰 것', '작은 것']);
    const next = found([make('temp', '중간', { bytes: 3 * MB })], UNTOUCHED, first);
    expect(names(next, 'temp')).toEqual(['큰 것', '중간', '작은 것']);
    expect(next.large).toBe(first.large);
    expect(next.browser).toBe(EMPTY.browser);
  });

  it('크기가 달라지면 고쳐 적고, 없어진 것은 빼면서 무엇이 없어졌는지 알려 준다', () => {
    const [chrome, edge] = [make('browser', 'Chrome', { bytes: 9 * MB }), make('browser', 'Edge', { bytes: 5 * MB })];
    const first = found([chrome, edge]);
    const { groups, gone } = absorb(first, { items: [{ ...chrome, bytes: MB }], gone: [edge.id, 999] }, UNTOUCHED);
    expect(groups.browser.items).toEqual([{ ...chrome, bytes: MB }]);
    expect(groups.browser.all).toEqual({ count: 1, bytes: MB });
    expect(gone).toEqual([edge]);
    // 되돌려서 다시 나타나면 같은 번호로 온다.
    expect(names(absorb(groups, { items: [edge], gone: [] }, UNTOUCHED).groups, 'browser')).toEqual(['Edge', 'Chrome']);
  });

  it('갈래마다 이름과 까닭이 있다', () => {
    expect(ORDER).toHaveLength(Object.keys(KINDS).length);
    expect(new Set(ORDER).size).toBe(ORDER.length);
    for (const { title, note } of Object.values(KINDS)) expect(title && note).toBeTruthy();
  });
});

describe('고르기', () => {
  it('처음에는 다시 생기는 것만 골라져 있고, 내 파일은 하나도 골라져 있지 않다', () => {
    const groups = found([make('temp', 'a'), make('tool', 'npm'), make('trash', '버린 지 30일이 지난 것', { files: 24 }), make('copy', 'b.pdf'), make('large', 'c.iso')]);
    expect(ORDER.filter((kind) => groups[kind].state !== false)).toEqual(['trash', 'temp']);
    expect(tally(groups)).toEqual({ junk: { count: 25, bytes: 2 * MB }, bin: { count: 24, bytes: MB }, own: { count: 0, bytes: 0 } });
  });

  it('갈래를 통째로 빼면 나중에 찾은 것도 골라지지 않는다', () => {
    const first = found([make('temp', 'a')]);
    const choice = pickKind(UNTOUCHED, first.temp, false);
    const next = found([make('temp', 'b')], choice, rechoose(first, all(['temp']), choice));
    expect(next.temp.state).toBe(false);
    expect(picksOf(next)).toEqual([]);
  });

  it('하나만 빼면 일부만 고른 것이고, 다시 통째로 고르면 모두 골라진다', () => {
    const [a, b] = [make('temp', 'a'), make('temp', 'b')];
    const first = found([a, b]);
    const some = pickItems(UNTOUCHED, [a], false);
    const less = rechoose(first, all(['temp']), some);
    expect([less.temp.state, picksOf(less)]).toEqual(['indeterminate', [b.id]]);
    expect(sumText(less.temp, false)).toEqual({ many: '2개 중 1개', size: '2MB' });
    const whole = rechoose(less, all(['temp']), pickKind(some, less.temp, true));
    expect([whole.temp.state, picksOf(whole)]).toEqual([true, [a.id, b.id]]);
    expect(whole.browser).toBe(first.browser);
  });

  it('내 파일은 통째로 골라도, 나중에 찾은 것은 골라지지 않는다', () => {
    const first = found([make('copy', 'a.pdf'), make('copy', 'b.pdf')]);
    const choice = pickKind(UNTOUCHED, first.copy, true);
    const picked = rechoose(first, all(['copy']), choice);
    expect(picked.copy.state).toBe(true);
    const next = found([make('copy', 'c.pdf')], choice, picked);
    expect([next.copy.state, next.copy.chosen.count]).toEqual(['indeterminate', 2]);
  });

  it('켜져 있는 프로그램의 것은 세지도 보내지도 않다가, 끄면 저절로 들어간다', () => {
    const [chrome, edge] = [make('browser', 'Chrome', { inUse: true }), make('browser', 'Edge')];
    const first = found([chrome, edge]);
    expect([first.browser.state, first.browser.chosen, picksOf(first)]).toEqual([true, { count: 1, bytes: MB }, [edge.id]]);
    // 모두 켜져 있으면 표시는 그대로 두고, 지금은 지울 수 없다고만 알린다.
    const busy = found([{ ...edge, inUse: true }], UNTOUCHED, first).browser;
    expect([busy.state, busy.off, busy.chosen.count, first.browser.off]).toEqual([true, true, 0, false]);
    expect(picksOf(found([{ ...chrome, inUse: false }], UNTOUCHED, first))).toEqual([chrome.id, edge.id]);
  });

  it('다시 찾아 번호가 달라져도 고른 것이 이어지고, 지웠던 것은 되돌려도 골라져 있지 않다', () => {
    const file = make('large', '영상.mp4');
    const choice = pickItems(UNTOUCHED, [file], true);
    expect(found([{ ...file, id: 999 }], choice).large.state).toBe(true);
    const after = forgetItems(choice, [file]);
    expect(found([file], after).large.state).toBe(false);
    expect(forgetItems(after, [file])).toEqual(after);
  });
});

describe('보일 줄', () => {
  const view = { choice: UNTOUCHED, open: [] as CleanKind[], searching: [] as CleanKind[], query: '', where };

  it('찾는 동안에는 갈래가 모두 제자리에 있고, 다 찾은 다음에 없는 것을 한 줄로 치운다', () => {
    const groups = found([make('temp', 'a'), make('trash', '최근에 버린 것')]);
    expect(blocksOf(groups, 'junk', view, false)).toHaveLength(6);
    const blocks = blocksOf(groups, 'junk', view, true);
    expect(blocks.map(({ group }) => group.kind)).toEqual(['trash', 'temp']);
    expect(lacking('junk', blocks)).toBe('지금은 없는 것: 브라우저 캐시, 앱 캐시, 오류 보고, 개발 도구가 받아 둔 것');
    expect(blocksOf(groups, 'junk', { ...view, searching: ['app'] }, true).map(({ group }) => group.kind)).toEqual(['trash', 'temp', 'app']);
    expect(lacking('own', blocksOf(groups, 'own', view, true))).toBe('살펴볼 것이 없습니다');
    expect(lacking('own', blocksOf(groups, 'own', view, false))).toBe('');
  });

  it('찾는 말에 맞는 것이 든 갈래만 펼친다. 이름, 자리, 갈래의 이름으로 찾는다', () => {
    const groups = found([
      make('copy', '계약서 (1).pdf'), make('copy', '사진.jpg'), make('large', '여행.mp4', { path: 'D:\\계약\\여행.mp4' }), make('temp', 'a'), make('temp', 'b'),
    ]);
    const rows = (query: string) => (['junk', 'own'] as const).flatMap((section) => blocksOf(groups, section, { ...view, query }, true))
      .map(({ group: { kind, items }, open }) => [kind, open, ...items.map(({ name }) => name)]);
    expect(rows('계약')).toEqual([['copy', true, '계약서 (1).pdf'], ['large', true, '여행.mp4']]);
    expect(rows('임시')).toEqual([['temp', true, 'a', 'b']]);
    expect(rows('없는 말')).toEqual([]);
  });

  it('찾는 동안에는 보이는 것만 세고 고른다', () => {
    const items = ['계약서 (1).pdf', '계약서 (2).pdf', '사진.jpg'].map((name) => make('copy', name));
    const choice = pickItems(UNTOUCHED, [items[0]!], true);
    const { group } = blocksOf(found(items, choice), 'own', { ...view, choice, query: '계약' }, true)[0]!;
    expect([group.all.count, group.chosen.count, group.state]).toEqual([2, 1, 'indeterminate']);
  });

  it('펼쳐 두었어도 든 것이 없으면 접혀 있다', () => {
    const groups = found([make('temp', 'a')]);
    const open = blocksOf(groups, 'junk', { ...view, open: ['temp', 'app'] }, false).filter((block) => block.open);
    expect(open.map(({ group }) => group.kind)).toEqual(['temp']);
  });
});

describe('적을 말', () => {
  it('프로젝트의 것은 어느 프로젝트의 것인지 함께 적는다', () => {
    expect(titleOf(make('project', 'node_modules', { path: 'C:\\일\\cafe-app\\node_modules', isDir: true }))).toBe('cafe-app › node_modules');
    expect(titleOf(make('large', '여행.mp4'))).toBe('여행.mp4');
  });

  it('켜져 있는 것을 닫으면 지울 수 있다고 알린다', () => {
    const on = (kind: CleanKind, ...list: string[]) => busyNote(kind, [...list.map((name) => make(kind, name, { inUse: true })), make(kind, '꺼진 것')]);
    expect(on('browser')).toBe('');
    expect(on('browser', 'Chrome')).toBe('Chrome을 닫으면 지울 수 있습니다');
    expect(on('app', 'VS Code', 'Discord')).toBe('VS Code, Discord를 닫으면 지울 수 있습니다');
    expect(on('app', 'VS Code', 'Discord', 'Slack', 'Teams')).toBe('VS Code, Discord 외 2개를 닫으면 지울 수 있습니다');
    expect(on('tool', 'Gradle')).toBe('Gradle이 일하는 중입니다. 끝나면 지울 수 있습니다');
  });

  it('찾는 중인지, 없는지, 몇 개인지 적는다', () => {
    expect([sumText(EMPTY.temp, true), sumText(EMPTY.temp, false)]).toEqual([{ many: '', size: '찾는 중' }, { many: '', size: '없음' }]);
    expect(sumText(found([make('trash', '최근에 버린 것', { files: 1234 })]).trash, true)).toEqual({ many: '1,234개', size: '1MB…' });
  });

  it('되돌릴 수 없는 것이 있을 때만 묻는다', () => {
    const [none, some] = [{ count: 0, bytes: 0 }, { count: 24, bytes: 3 * MB }];
    expect(question({ junk: none, bin: none, own: some })).toBeNull();
    expect(question({ junk: some, bin: none, own: none })).toMatchObject({ title: '3MB를 바로 비웁니다', danger: false, body: expect.stringContaining('내 파일은 그대로') });
    const both = question({ junk: some, bin: some, own: { count: 12, bytes: MB } })!;
    expect(both.danger).toBe(true);
    expect(both.body).toBe('휴지통에 있던 24개는 완전히 지워져 되돌릴 수 없습니다.\n내 파일 12개는 휴지통으로 옮깁니다. 휴지통을 비워야 그만큼 자리가 납니다.');
  });

  it('끝나면 비운 크기와 옮긴 수, 두고 온 것을 알린다', () => {
    const say = (freed: number, moved: number, left = 0) => doneText({ freed, moved, movedBytes: 0, left });
    expect(say(3 * MB, 12)).toBe('3MB를 비우고 내 파일 12개를 휴지통으로 옮겼습니다');
    expect(say(3 * MB, 0, 24)).toBe('3MB를 비웠습니다. 쓰고 있는 24개는 두었습니다');
    expect(say(0, 1)).toBe('내 파일 1개를 휴지통으로 옮겼습니다');
    expect(say(0, 0, 3)).toBe('쓰고 있는 파일이라 그대로 두었습니다');
    expect(say(0, 0)).toBe('이미 없어진 것이라 지울 것이 없었습니다');
  });
});
