import { expect, test } from 'vitest';
import { factsOf, START, tree, type Made, type Tree } from './made';
import { FIRST_WISH, plan, type Wish } from './plan';
import { BIN, iconAt, REST, ROOT, sceneAfter, sceneNow, type Scene, type Sizes } from './scene';

const SIZES: Sizes = { width: 400, head: 36, icon: 16, pitch: 20, pad: 12, gap: 8, indent: 20, digit: 7 };
const PHOTOS = Array.from({ length: 30 }, (_, i) => `IMG_202512${String(i + 1).padStart(2, '0')}_1415${String(i).padStart(2, '0')}.jpg`);
const PAPERS = ['견적서_최종.docx', '견적서_최종2.docx', '회의록 1203.docx', '계약서.pdf', '제안서.pdf'];

function both(all: Tree, wish: Partial<Wish> = {}): { now: Scene; after: Scene; paths: string[] } {
  const facts = factsOf(all, '다운로드');
  const made = plan(facts, { ...FIRST_WISH, ...wish });
  return { now: sceneNow(facts, made, SIZES), after: sceneAfter(facts, made, SIZES), paths: facts.paths };
}

/** 보이는 아이콘이 어느 상자 안에 있는지 */
const cardOf = ({ cards, x, y }: Scene, at: number) => cards.find((card) => x[at]! >= card.x && x[at]! + 16 <= card.x + card.w && y[at]! >= card.y && y[at]! + 16 <= card.y + card.h)?.id;

test('지금은 흩어져 있고, 정리한 뒤에는 폴더마다 나뉜다', () => {
  const { now, after, paths } = both(tree([...PHOTOS, ...PAPERS]), { split: 'kind' });
  expect(now.cards.map(({ id }) => id)).toEqual([ROOT]);
  expect(after.cards.map(({ name, fresh, depth }) => [name, fresh, depth])).toEqual([['다운로드', false, 0], ['문서', true, 1], ['사진', true, 1]]);
  const [photo, paper] = [paths.indexOf(PHOTOS[3]!), paths.indexOf('계약서.pdf')];
  expect([cardOf(now, photo), cardOf(now, paper)]).toEqual([ROOT, ROOT]);
  expect(after.cards.find(({ id }) => id === cardOf(after, photo))!.name).toBe('사진');
  expect(after.cards.find(({ id }) => id === cardOf(after, paper))!.name).toBe('문서');
});

test('상자는 서로 겹치지 않고, 아이콘도 서로 겹치지 않는다', () => {
  const { now, after } = both(tree([...PHOTOS, ...PAPERS, '여행/제주/a.jpg', '여행/b.jpg', ['사본.zip', { size: 5 }], ['원본.zip', { size: 5 }]]), { split: 'date' });
  for (const scene of [now, after]) {
    scene.cards.forEach((card, i) => i && expect(card.y).toBeGreaterThan(scene.cards[i - 1]!.y + scene.cards[i - 1]!.h));
    const spots = [...scene.shown].flatMap((shown, at) => (shown ? [`${scene.x[at]} ${scene.y[at]}`] : []));
    expect(new Set(spots).size).toBe(spots.length);
    for (const at of scene.shown.keys()) if (scene.shown[at]) expect(cardOf(scene, at)).toBeDefined();
    expect(scene.height).toBe(scene.cards.at(-1)!.y + scene.cards.at(-1)!.h);
  }
});

test('자리가 모자라면 남은 수를 적고, 나머지 아이콘은 그 자리에 숨는다', () => {
  const many = Array.from({ length: 400 }, (_, i) => [`사진 ${i}.jpg`, { modified: START }] as [string, Made]);
  const { now, after } = both(tree([...many, ...PAPERS]), { split: 'kind' });
  const [root, folder] = [now.cards[0]!, after.cards.find(({ name }) => name === '사진')!];
  const shown = (scene: Scene) => [...scene.shown].filter(Boolean).length;
  expect(root.more).toBe(405 - shown(now));
  expect(folder.more).toBe(405 - shown(after));
  expect(shown(now)).toBeGreaterThan(shown(after));
});

test('바뀌지 않는 폴더는 한 줄로 모은다', () => {
  const { now, after } = both(tree([...PHOTOS, '가계부/a.xlsx', '노래/b.mp3', '노래/옛날/c.mp3']), { split: 'kind' });
  for (const scene of [now, after]) {
    expect(scene.cards.find(({ id }) => id === REST)!.name).toBe('그대로 두는 폴더 2개');
    expect(scene.cards.map(({ name }) => name)).not.toContain('노래');
  }
});

test('똑같은 파일은 휴지통으로 날아가고, 있던 폴더는 두 그림에서 이름표가 같다', () => {
  const all = tree([['바다.jpg', { size: 9 }], ['바다 (1).jpg', { size: 9 }], '새 폴더/', '보고서/보고서/월간.docx', ...PAPERS]);
  const { now, after, paths } = both(all);
  expect(cardOf(after, paths.indexOf('바다 (1).jpg'))).toBe(BIN);
  expect(after.cards.at(-1)).toMatchObject({ id: BIN, count: 1 });
  // 빈 폴더와 겹친 폴더의 안쪽은 지금에만 있고, 들어갈 상자가 정리한 뒤에도 있다.
  const gone = now.cards.filter(({ id }) => !after.cards.some((card) => card.id === id));
  expect(gone.map(({ name }) => name)).toEqual(['보고서', '새 폴더']);
  for (const { into } of gone) expect(after.cards.map(({ id }) => id)).toContain(into);
});

test('가리킨 자리의 아이콘을 찾는다', () => {
  const { after } = both(tree([...PHOTOS, ...PAPERS]), { split: 'kind' });
  expect(iconAt(after, SIZES, after.x[4]! + 8, after.y[4]! + 8)).toBe(4);
  expect(iconAt(after, SIZES, 399, 1)).toBeNull();
});
