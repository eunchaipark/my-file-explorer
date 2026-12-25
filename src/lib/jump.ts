/** 이름으로 가기에서 맞는 것을 고르고, 잘 맞는 것부터 세우는 규칙 */

import { jamo } from './hangul';

/** 이름의 한 글자 */
interface Letter {
  /** 한글이면 첫소리부터 받침까지 푼 것 */
  jamo: string;
  hangul: boolean;
  /** 낱말의 첫 글자. `myFile2`는 my, File, 2이다. */
  first: boolean;
}

/** 낱말 사이에 넣는 것. 쳐도 되고 치지 않아도 되므로, 맞춰 볼 때는 양쪽에서 뺀다. */
const GAPS = /[\s\-_.,:·‘’“”()[\]]+/g;
const isGap = (char: string) => char.replace(GAPS, '') === '';
const kindOf = (char: string) => (/[가-힣]/.test(char) ? 'hangul' : /\p{N}/u.test(char) ? 'number' : /\p{L}/u.test(char) ? 'letter' : 'sign');
const isBig = (char: string) => char !== char.toLowerCase();

/** 맞는 정도. 작을수록 잘 맞는다. 줄여 친 것은 다 친 것보다 뒤고, 이름을 다 치면 자주 여는 다른 것에도 밀리지 않는다. */
const FIT = { whole: -2, start: 1, word: 2, shortStart: 3, shortWord: 4, inside: 5, shortInside: 6 };
/** 이름이 아니라 들어 있는 곳의 이름에서 맞으면 그만큼 뒤로 간다. */
const OVER = 6;
/** 다르게 부르는 이름에서 맞은 것 */
const ALSO = 0.5;

const spelled = new Map<string, Letter[]>();

function spell(name: string): Letter[] {
  let letters = spelled.get(name);
  if (letters) return letters;
  if (spelled.size > 5000) spelled.clear();
  let before = '';
  letters = [...name.normalize('NFC')].flatMap((char) => {
    const last = before;
    before = isGap(char) ? '' : char;
    if (!before) return [];
    const kind = kindOf(char);
    return [{ jamo: jamo(char), hangul: kind === 'hangul', first: !last || kindOf(last) !== kind || (isBig(char) && !isBig(last)) }];
  });
  spelled.set(name, letters);
  return letters;
}

/** `at`번째 글자부터 친 그대로 이어지는지. 마지막 글자는 덜 쳐도 된다. */
function goesOn(letters: Letter[], at: number, typed: string): boolean {
  let from = 0;
  for (let i = at; i < letters.length; i++) {
    const { jamo } = letters[i]!;
    if (jamo.startsWith(typed.slice(from))) return true;
    if (!typed.startsWith(jamo, from)) return false;
    from += jamo.length;
  }
  return from >= typed.length;
}

/** 한글은 첫소리만, 영어는 낱말의 첫 글자만 쳐도 맞는 것으로 본다. 다 친 글자와 섞여 있어도 된다. */
function abbreviates(letters: Letter[], start: number, typed: string): boolean {
  const dead = new Set<number>();
  const from = (at: number, done: number): boolean => {
    if (done >= typed.length) return true;
    const letter = letters[at];
    if (!letter) return false;
    const mark = at * (typed.length + 1) + done;
    if (dead.has(mark)) return false;
    if (letter.jamo.startsWith(typed.slice(done))) return true;
    if (typed.startsWith(letter.jamo, done) && from(at + 1, done + letter.jamo.length)) return true;
    if (letter.hangul && typed[done] === letter.jamo[0] && from(at + 1, done + 1)) return true;
    // 하나라도 맞춘 다음이면 뒤의 낱말로 건너뛴다. 한글은 한 글자씩 이어져야 한다.
    if (at > start && !letter.hangul) {
      const next = letters.findIndex(({ first }, i) => i > at && first);
      if (next > 0 && from(next, done)) return true;
    }
    dead.add(mark);
    return false;
  };
  return from(start, 0);
}

/** 친 것이 이름에 얼마나 잘 맞는지. 맞지 않으면 null이다. */
export function fitness(name: string, text: string): number | null {
  const letters = spell(name);
  const wanted = text.normalize('NFC').replace(GAPS, '');
  const typed = jamo(wanted);
  if (!typed) return null;
  if (goesOn(letters, 0, typed)) return letters.reduce((sum, letter) => sum + letter.jamo.length, 0) === typed.length ? FIT.whole : FIT.start;
  const firsts = letters.flatMap(({ first }, i) => (first ? [i] : []));
  if (firsts.some((at) => goesOn(letters, at, typed))) return FIT.word;
  if (abbreviates(letters, 0, typed)) return FIT.shortStart;
  if (firsts.some((at) => abbreviates(letters, at, typed))) return FIT.shortWord;
  // 한 글자만 치면 어디에나 들어 있어서, 낱말이 그 글자로 시작하는 것만 고른다.
  if ([...wanted].length < 2) return null;
  if (letters.some((_, at) => goesOn(letters, at, typed))) return FIT.inside;
  if (letters.some(({ hangul }, at) => hangul && abbreviates(letters, at, typed))) return FIT.shortInside;
  return null;
}

export interface Findable {
  name: string;
  /** 이름 앞에 붙은, 이것까지 쳐야 나오는 말. ‘이동: 사진’이 ‘사진’만으로 나오면 그 폴더로 가려는 것과 섞인다. */
  verb?: string;
  /** 다르게 부르는 이름. 다운로드 폴더의 진짜 이름이 Downloads인 것과 같다. */
  also: string[];
  /** 들어 있는 곳들의 이름 */
  over: string[];
  /** 요즘 연 횟수 */
  count: number;
}

const best = (names: string[], text: string) => names.reduce<number | null>((least, name) => {
  const now = fitness(name, text);
  return now === null || (least !== null && least <= now) ? least : now;
}, null);

/** 이름의 맨 앞부터 맞는지 */
function opens(name: string, text: string): boolean {
  const typed = jamo(text.normalize('NFC').replace(GAPS, ''));
  return typed !== '' && (goesOn(spell(name), 0, typed) || abbreviates(spell(name), 0, typed));
}

/** 이름이 맞거나, 띄어 적은 낱말이 모두 이름과 들어 있는 곳에서 맞으면 그 정도 */
function fit(item: Findable, text: string, words: string[]): number | null {
  const own = (typed: string) => {
    const [name, also] = [fitness(item.name, typed), best(item.also, typed)];
    return name === null ? (also === null ? null : also + ALSO) : also === null ? name : Math.min(name, also + ALSO);
  };
  const whole = own(text);
  if (words.length < 2) return whole;
  let named = false;
  let sum = 0;
  for (const word of words) {
    const mine = own(word);
    named ||= mine !== null;
    const now = mine ?? (best(item.over, word) ?? Infinity) + OVER;
    if (now === Infinity) return whole;
    sum += Math.max(now, 0);
  }
  // 적은 그대로 이어지는 이름이 먼저다.
  return named ? Math.min(whole ?? Infinity, sum / words.length + ALSO) : whole;
}

/** 맞는 것만 남기고 잘 맞는 것부터 세운다. 비슷하게 맞으면 자주 여는 것이 먼저고, 그마저 같으면 원래 차례다. */
export function findNamed<T extends Findable>(items: T[], text: string): T[] {
  const wanted = text.trim();
  const words = wanted.split(/\s+/);
  return items
    .flatMap((item) => {
      if (item.verb !== undefined && !opens(item.name, wanted) && !words.some((word) => opens(item.verb!, word))) return [];
      const found = fit(item, wanted, words);
      return found === null ? [] : [{ item, rank: found - Math.min(Math.log2(1 + item.count) * 0.3, 1.5) }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}

/** 이름이 아니라 경로를 적고 있는지 */
export const isPath = (text: string) => /^(?:[a-z]:|\\\\|\/|~|%|[a-z]+:\/\/)|\\/i.test(text.trimStart());
