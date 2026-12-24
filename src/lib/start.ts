/** 작은 미리보기에 쓸 파일의 앞부분. 모양만 보이면 되므로 조금만 읽는다. */

import { extOf } from './paths';

/** 글자가 아니면 null */
export function decodeStart(bytes: Uint8Array): string | null {
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.includes(0)) return null;
  try {
    // 글자 가운데에서 잘렸을 수 있어, 뒤가 더 있는 것으로 읽는다.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
  } catch {
    return new TextDecoder('euc-kr').decode(bytes);
  }
}

/** CSV와 TSV의 처음 몇 줄 */
export function firstRows(text: string, name: string, rows = 14, columns = 8): string[][] {
  const [head = ''] = text.split('\n', 1);
  const mark = extOf(name) === 'tsv' ? '\t' : [',', ';', '\t', '|'].reduce((best, one) => (head.split(one).length > head.split(best).length ? one : best));
  const table: string[][] = [['']];
  let quoted = false;
  for (let i = 0; i < text.length && table.length <= rows; i++) {
    const letter = text[i]!;
    const row = table.at(-1)!;
    const cell = row.at(-1)!;
    if (letter === '"' && quoted && text[i + 1] === '"') {
      row[row.length - 1] = `${cell}"`;
      i++;
    } else if (letter === '"' && (quoted || cell === '')) quoted = !quoted;
    else if (!quoted && letter === mark) row.push('');
    else if (!quoted && letter === '\n') table.push(['']);
    else if (letter !== '\r') row[row.length - 1] = cell + letter;
  }
  return table.slice(0, rows).filter((row) => row.some(Boolean)).map((row) => row.slice(0, columns));
}
