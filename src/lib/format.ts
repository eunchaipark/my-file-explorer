/** 크기, 날짜, 개수를 적는 방법 */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

function scale(bytes: number): [number, string] {
  let unit = 0;
  while (bytes >= 1024 && unit < UNITS.length - 1) {
    bytes /= 1024;
    unit += 1;
  }
  return [bytes, UNITS[unit]!];
}

/** 파일 크기. 탐색기처럼 KB는 올림한 정수로, 그 위로는 소수 한 자리까지 적는다. */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024).toLocaleString('ko')}KB`;
  const [value, unit] = scale(bytes);
  return `${Number(value.toFixed(1))}${unit}`;
}

/** 디스크 크기. 탐색기와 같은 숫자가 나오도록 세 자리까지만 두고 나머지는 버린다. */
export function diskSize(bytes: number): string {
  let [value, unit] = scale(bytes);
  // 탐색기는 1,000GB부터 0.97TB처럼 다음 단위로 적는다.
  if (value >= 1000 && unit !== 'PB') [value, unit] = [value / 1024, UNITS[UNITS.indexOf(unit) + 1]!];
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  const cut = Math.floor(value * 10 ** digits + 1e-9) / 10 ** digits;
  return `${cut}${unit}`;
}

const two = (n: number) => String(n).padStart(2, '0');
const clock = (date: Date) => `${two(date.getHours())}:${two(date.getMinutes())}`;
const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** 오늘에서 며칠 전인지. 시계가 바뀌는 날이 있어도 날짜로만 센다. */
export const daysAgo = (time: number, now = Date.now()) =>
  Math.round((midnight(new Date(now)) - midnight(new Date(time))) / 86_400_000);

/** 12분 전, 오늘 12:20, 어제 17:08, 12월 19일, 2025년 7월 20일 */
export function when(time: number, now = Date.now()): string {
  if (time <= 0) return '–';
  const date = new Date(time);
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes >= 0 && minutes < 1) return '방금';
  if (minutes >= 0 && minutes < 60) return `${minutes}분 전`;
  const days = daysAgo(time, now);
  if (days === 0) return `오늘 ${clock(date)}`;
  if (days === 1) return `어제 ${clock(date)}`;
  const day = `${date.getMonth() + 1}월 ${date.getDate()}일`;
  return date.getFullYear() === new Date(now).getFullYear() ? day : `${date.getFullYear()}년 ${day}`;
}

/** 이미 날짜로 묶어 둔 목록에서는 시각만 적는다. */
export function whenInGroup(time: number, now = Date.now()): string {
  const days = daysAgo(time, now);
  return days === 0 || days === 1 ? when(time, now).replace(/^(오늘|어제) /, '') : when(time, now);
}

/** 마우스를 올리면 나오는 정확한 시각 */
export function fullDate(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일 ${clock(date)}`;
}

export function remaining(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}초 남음`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}분 남음`;
  return `${Math.floor(seconds / 3600)}시간 ${Math.round((seconds % 3600) / 60)}분 남음`;
}

/** 일을 시작하고 지난 시간. 45초, 1분 20초, 1시간 2분 */
export function spent(seconds: number): string {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60];
  return (h ? [[h, '시간'], [m, '분']] : [[m, '분'], [s, '초']]).filter(([n], i) => n || i).map(([n, unit]) => `${n}${unit}`).join(' ');
}

/** 영상과 음악의 길이. 1:02:03 */
export function duration(seconds: number): string {
  const whole = Math.floor(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export const count = (n: number) => n.toLocaleString('ko');

/** 우리말로 읽을 때 받침이 남는 영어의 끝. ‘Internet’은 ‘인터넷’이고, ‘Sheet’는 ‘시트’다. */
const CLOSED = /(?:[lmn]e?|[aeiou]ng|(?:^|[^aeiou])[aeiou](?:pp?|(?<!hu)b|c|tt?)|(?:oo|[aeiou]c|o|tal)k|peg|type)$/;

/** 받침이 있는지. 영어는 소리로 어림하고, `png`나 `PC`처럼 줄여 쓴 것은 한 글자씩 읽는다. 괄호로 끝나면 그 안의 글자를 본다. */
export function finalSound(word: string): { any: boolean; rieul: boolean } {
  const text = word.normalize('NFC').replace(/[^\p{L}\p{N}]+$/u, '');
  const last = text.at(-1) ?? '';
  const code = last.charCodeAt(0) - 0xac00;
  if (code >= 0 && code < 11172) return { any: code % 28 !== 0, rieul: code % 28 === 8 };
  if (/[0-9]/.test(last)) return { any: '013678'.includes(last), rieul: '178'.includes(last) };
  const run = /[a-z]*$/i.exec(text)![0];
  const heard = run.toLowerCase();
  if (!/[aeiouy]/.test(heard) || (run.length < 4 && run === run.toUpperCase() && heard !== 'zip')) return { any: /[lmnr]$/.test(heard), rieul: /[lr]$/.test(heard) };
  const any = CLOSED.test(heard);
  return { any, rieul: any && /le?$/.test(heard) };
}

/** `엑셀로`, `메모장으로` */
export function toward(word: string): string {
  const { any, rieul } = finalSound(word);
  return `${word}${any && !rieul ? '으로' : '로'}`;
}

/** `집 NAS와`, `자료실과` */
export const withAnd = (word: string) => `${word}${finalSound(word).any ? '과' : '와'}`;

/** `자바가`, `Android 스튜디오가`, `버전이` */
export const subject = (word: string) => `${word}${finalSound(word).any ? '이' : '가'}`;

/** `영수증은`, `사진첩은`, `회의는` */
export const topic = (word: string) => `${word}${finalSound(word).any ? '은' : '는'}`;

/** `파일을`, `폴더를` */
export const object = (word: string) => `${word}${finalSound(word).any ? '을' : '를'}`;

/** 따옴표로 묶은 이름에 조사를 붙인다. `quoted('사진.zip', toward)`는 `‘사진.zip’으로` */
export const quoted = (word: string, attach: (word: string) => string) => `‘${word}’${attach(word).slice(word.length)}`;

/** 줄일 때 남길 끝부분. 이름의 마지막 세 글자와 확장자 */
export function splitMiddle(text: string): [string, string] {
  const chars = [...text];
  const dot = text.lastIndexOf('.');
  const ext = dot > 0 ? [...text.slice(dot)].length : 0;
  const keep = Math.min((ext <= 9 ? ext : 0) + 3, chars.length);
  return [chars.slice(0, -keep).join(''), chars.slice(-keep).join('')];
}

/** 한글 한 자를 1로 친 너비 */
export const spanOf = (text: string) => [...text].reduce((sum, letter) => sum + (letter >= '\u1100' ? 1 : 0.55), 0);

/** 문장에 넣는 이름. 길면 가운데를 줄여, 문장이 한 줄에 들어가고 번호와 확장자도 보인다. */
export function brief(name: string, room = 18): string {
  const text = name.normalize('NFC');
  if (spanOf(text) <= room) return text;
  const [head, tail] = splitMiddle(text);
  const chars = [...head];
  const left = room - spanOf(tail) - 1;
  while (chars.length && spanOf(chars.join('')) > left) chars.pop();
  return `${chars.join('').trimEnd()}…${tail.trimStart()}`;
}
