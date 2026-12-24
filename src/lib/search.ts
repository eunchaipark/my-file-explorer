/** 글에서 찾기. 대소문자를 가리지 않고, 찾은 자리는 원래 글에 그대로 쓸 수 있다. */

/** 글자 수를 바꾸지 않고 소문자로 바꾼다. */
export function fold(text: string): string {
  const low = text.toLowerCase();
  if (low.length === text.length) return low;
  // 터키어의 İ처럼 소문자가 두 글자가 되는 것은 그대로 둔다.
  return Array.from(text, (letter) => (letter.toLowerCase().length === letter.length ? letter.toLowerCase() : letter)).join('');
}

/** 찾을 말. 맥에서 만든 글은 한글이 자음과 모음으로 풀려 있을 수 있어 두 가지로 찾는다. */
export const forms = (query: string): string[] => [...new Set([query.normalize('NFC'), query.normalize('NFD')].map(fold))];

/** `query`가 나오는 자리를 앞에서부터 모두. `text`는 `fold`를 거친 것이다. */
export function occurrences(text: string, query: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) found.push(at);
  return found;
}

/** 차례대로 놓인 것 가운데 `at` 이상인 첫 번째의 차례. 없으면 길이와 같다. */
export function firstFrom(length: number, at: number, valueOf: (index: number) => number): number {
  let [low, high] = [0, length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (valueOf(middle) < at) low = middle + 1;
    else high = middle;
  }
  return low;
}
