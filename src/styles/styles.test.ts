import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** 이름 하나만으로 모양을 정한 곳. `.a .b`처럼 어디 안에 있을 때만 정한 것은 빼고 센다. */
function ownNames(css: string): Set<string> {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const names = [...plain.matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)].flatMap(([, selectors]) =>
    selectors!.replace(/\([^()]*(\([^()]*\)[^()]*)*\)/g, '').split(',').map((one) => /^\s*\.([\w-]+)\s*$/.exec(one)?.[1]).filter((name) => name !== undefined));
  return new Set(names);
}

const sheets = readdirSync(import.meta.dirname).filter((name) => name.endsWith('.css')).map((name) => [name, readFileSync(`${import.meta.dirname}/${name}`, 'utf8')] as const);

it('서로 다른 화면이 같은 이름을 쓰지 않는다', () => {
  const owners = new Map<string, string[]>();
  for (const [file, css] of sheets) {
    for (const name of ownNames(css)) owners.set(name, [...(owners.get(name) ?? []), file]);
  }
  expect(owners.size).toBeGreaterThan(100);
  expect([...owners].filter(([, files]) => files.length > 1)).toEqual([]);
});

it('뒤를 흐리게 비추지 않는다', () => {
  // 원격으로 쓰는 컴퓨터는 화면을 CPU로 그린다. 거기에서는 이것 하나로 움직임이 모두 끊긴다.
  expect(sheets.filter(([, css]) => /backdrop-filter/.test(css)).map(([name]) => name)).toEqual([]);
});
