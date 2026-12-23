/** 한글 이름을 찾는 방법. 쓰는 중인 글자(`ㅎ`, `호`, `홈`)도 앞에서부터 맞춰 본다. */

const LEAD = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const VOWEL = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const TAIL = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';

/** 겹친 모음과 받침은 치는 순서대로 푼다. */
const SPLIT: Record<string, string> = {
  ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ',
  ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
};

/** 자음과 모음으로 푼다. macOS에서 만든 풀린 이름도 같은 결과가 된다. */
export function jamo(text: string): string {
  let out = '';
  for (const char of text.normalize('NFC').toLowerCase()) {
    const code = char.charCodeAt(0) - 0xac00;
    if (code < 0 || code >= 11172) {
      out += SPLIT[char] ?? char;
      continue;
    }
    const vowel = VOWEL[Math.floor((code % 588) / 28)]!;
    const tail = TAIL[code % 28]!;
    out += LEAD[Math.floor(code / 588)]! + (SPLIT[vowel] ?? vowel);
    if (tail !== ' ') out += SPLIT[tail] ?? tail;
  }
  return out;
}

/** 이름을 풀어 둔 것을 기억한다. 큰 폴더에서 글자를 칠 때마다 다시 풀지 않는다. */
const known = new Map<string, string>();

function jamoOfName(name: string): string {
  let value = known.get(name);
  if (value === undefined) {
    if (known.size > 50_000) known.clear();
    known.set(name, (value = jamo(name)));
  }
  return value;
}

export const matches = (name: string, query: string) => jamoOfName(name).includes(jamo(query.trim()));

export const startsWith = (name: string, typed: string) => jamoOfName(name).startsWith(jamo(typed));
