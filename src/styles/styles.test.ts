import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** 이름 하나만으로 모양을 정한 곳. `.a .b`처럼 어디 안에 있을 때만 정한 것은 빼고 센다. */
function ownNames(css: string): Set<string> {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const names = [...plain.matchAll(/(?:^|[{};])\s*([^{};@]+)\{/g)].flatMap(([, selectors]) =>
    selectors!.replace(/\([^()]*(\([^()]*\)[^()]*)*\)/g, '').split(',').map((one) => /^\s*\.([\w-]+)\s*$/.exec(one)?.[1]).filter((name) => name !== undefined));
  return new Set(names);
}

it('서로 다른 화면이 같은 이름을 쓰지 않는다', () => {
  const owners = new Map<string, string[]>();
  for (const file of readdirSync(import.meta.dirname).filter((name) => name.endsWith('.css'))) {
    for (const name of ownNames(readFileSync(`${import.meta.dirname}/${file}`, 'utf8'))) owners.set(name, [...(owners.get(name) ?? []), file]);
  }
  expect(owners.size).toBeGreaterThan(100);
  expect([...owners].filter(([, files]) => files.length > 1)).toEqual([]);
});
