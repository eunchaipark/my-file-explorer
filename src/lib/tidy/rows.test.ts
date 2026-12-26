import { expect, test } from 'vitest';
import { factsOf, tree, type Tree } from './made';
import { FIRST_WISH, NO_HAND, plan, type Wish } from './plan';
import { isIdle, rowsOf, sayPlan, sift, treeOf } from './rows';

const PHOTOS = ['IMG_20251203_141530.jpg', 'IMG_20251203_141822.jpg', 'IMG_20251204_090011.jpg', 'IMG_20251205_120000.jpg'];
const PAPERS = ['견적서_최종.docx', '견적서_최종2.docx', '회의록 1203.docx', '계약서.pdf', '제안서.pdf'];

const show = (all: Tree, wish: Partial<Wish> = {}) => {
  const facts = factsOf(all, '다운로드');
  const made = plan(facts, { ...FIRST_WISH, ...wish });
  return { facts, made, sections: rowsOf(facts, made, wish.hand?.out ?? []) };
};

test('갈 폴더마다 모으고, 지금 이름과 바뀔 이름과 까닭을 함께 적는다', () => {
  const { sections } = show(tree([...PHOTOS, ...PAPERS]), { split: 'kind' });
  expect(sections.map(({ title }) => title)).toEqual(['문서', '사진']);
  const photo = sections[1]!.rows[0]!;
  expect(photo).toMatchObject({ path: 'IMG_20251203_141530.jpg', was: 'IMG_20251203_141530.jpg', note: '찍은 때로', isDir: false });
  expect(photo.name).toMatch(/^2025-12-03/);
  // 자리만 바뀌는 것도 두 이름을 모두 적는다.
  expect(sections[0]!.rows).toContainEqual(expect.objectContaining({ was: '계약서.pdf', name: '계약서.pdf', from: '', note: '' }));
});

test('하위 폴더에서 나오는 것은 어느 폴더에 있었는지 적고, 이름이 바뀌는 폴더는 지금 이름을 적는다', () => {
  const { sections } = show(tree(['여행 사진/2025/a.jpg', '여행 사진/b.jpg', '보고서.pdf']), { split: 'kind', scope: 'all' });
  const rows = sections.flatMap((section) => section.rows);
  expect(rows.find(({ path }) => path === '여행 사진/2025/a.jpg')).toMatchObject({ was: 'a.jpg', from: '여행 사진 › 2025' });
  const renamed = show(tree(['회의 자료/IMG_20251203_141530.jpg']), { scope: 'names', asks: [{ kind: 'folder', from: '회의 자료', to: '주간 회의' }] }).sections;
  expect(renamed.map(({ was, title }) => [was, title])).toEqual([['회의 자료', '주간 회의'], [null, '바뀌는 폴더']]);
  expect(renamed[1]!.rows).toMatchObject([{ path: '회의 자료', was: '회의 자료', name: '주간 회의', isDir: true }]);
});

test('모든 파일이 어느 줄엔가 나온다', () => {
  const all = tree([...PHOTOS, ...PAPERS, 'main.py', '바로 가기.lnk', ['사본.pdf', { size: 777 }], ['원본.pdf', { size: 777 }], '여행/a.jpg', ['앱/', 'program']]);
  const { facts, sections } = show(all);
  const shown = new Set(sections.flatMap(({ rows }) => rows.map(({ path }) => path)));
  for (const path of facts.paths) if (!path.includes('/')) expect(shown, path).toContain(path);
  const [bin, left] = [sections.find(({ key }) => key === '#bin')!, sections.find(({ key }) => key === '#left')!];
  expect(bin.rows).toHaveLength(1);
  expect(bin.rows[0]!.note).toMatch(/^‘.+\.pdf’(와|과) 똑같음$/);
  expect(left.rows.find(({ path }) => path === '앱')).toMatchObject({ isDir: true, note: '프로그램이 쓰는 폴더', out: false });
});

test('빼 둔 것은 그대로 두는 것의 맨 앞에 나오고, 다시 넣을 수 있다고 적는다', () => {
  const { sections } = show(tree([...PHOTOS, ...PAPERS]), { hand: { ...NO_HAND, out: ['계약서.pdf'] } });
  const left = sections.at(-1)!;
  expect(left.key).toBe('#left');
  expect(left.rows[0]).toMatchObject({ path: '계약서.pdf', note: '빼 둠', out: true });
});

test('찾기 칸에 적은 말로 옛 이름과 새 이름을 모두 찾는다', () => {
  const { sections } = show(tree([...PHOTOS, ...PAPERS]), { split: 'kind' });
  expect(sift(sections, 'IMG_20251204').flatMap(({ rows }) => rows)).toHaveLength(1);
  expect(sift(sections, '2025-12-04').flatMap(({ rows }) => rows)).toHaveLength(1);
  expect(sift(sections, '계약').flatMap(({ rows }) => rows.map(({ path }) => path))).toEqual(['계약서.pdf']);
  expect(sift(sections, ' ')).toBe(sections);
});

test('무엇이 얼마나 바뀌는지 가장 큰 것만 한 줄로 말한다', () => {
  const say = (all: Tree, wish: Partial<Wish> = {}) => sayPlan(show(all, wish).made).join(' · ');
  expect(say(tree([...PHOTOS, ...PAPERS]), { split: 'kind' })).toMatch(/^파일 9개 이동 · 이름 \d+개 변경$/);
  expect(say(tree(['계약서.pdf', '제안서.pdf', 'a.mp3', 'b.mp3']), { split: 'kind' })).toMatch(/^파일 \d개 이동$/);
  expect(say(tree(PHOTOS), { split: 'keep' })).toBe('이름 4개 변경');
  expect(say(tree(['계약서.pdf', '사진/a.jpg', '새 폴더/', '새 폴더 (2)/']), { scope: 'names' })).toBe('빈 폴더 2개 삭제');
  expect(say(tree(['계약서.pdf', '제안서.pdf']))).toBe('');
  expect(isIdle(show(tree(['계약서.pdf', '제안서.pdf'])).made)).toBe(true);
});

test('폴더 바로 다음에 그 안의 폴더가 온다', () => {
  const { made } = show(tree(['나/다/a.jpg', '가/b.jpg', '나/라/c.jpg', 'd.pdf']));
  expect(treeOf(made).filter(({ was }) => was !== null).map(({ key }) => key)).toEqual(['', '가', '나', '나/다', '나/라']);
});
