/** 이름에 적힌 날짜. 사람마다 다르게 적은 것을 알아듣고, 고른 모양 하나로 다시 적는다. */

export interface Day {
  year: number;
  month: number;
  /** 달까지만 적혀 있으면 없다. */
  day?: number;
}

/** 이름에서 찾은 날짜 */
export interface Found extends Day {
  /** 이름에서 차지하는 자리. 이어서 적힌 시각과 요일까지 들어간다. */
  from: number;
  to: number;
  /** `142233`. 날짜에 이어서 초까지 적혀 있을 때만 있다. */
  time?: string;
  /** 같은 때에 여러 장이면 몇 번째인지. `142233-2`의 2 */
  turn?: number;
  /** 고를 수 있는 모양 가운데 하나로 적혀 있으면 그것 */
  shape?: DateShape;
}

export type DateShape = 'dash' | 'plain' | 'short' | 'dot' | 'korean';

const two = (n: number) => String(n).padStart(2, '0');

/** `2026-12-03`, `20261203`, `261203`, `2026.12.03`, `2026년 12월 3일` */
export function writeDay({ year, month, day }: Day, shape: DateShape): string {
  switch (shape) {
    case 'dash': return [year, two(month), ...(day ? [two(day)] : [])].join('-');
    case 'dot': return [year, two(month), ...(day ? [two(day)] : [])].join('.');
    case 'plain': return `${year}${two(month)}${day ? two(day) : ''}`;
    // 여섯 글자로 줄이면 연도와 달만 적은 것인지 알 수 없다. 달까지만 있으면 연도를 네 글자로 둔다.
    case 'short': return day ? `${two(year % 100)}${two(month)}${two(day)}` : `${year}-${two(month)}`;
    case 'korean': return `${year}년 ${month}월${day ? ` ${day}일` : ''}`;
  }
}

/** 시각(ms)이 가리키는 날과 `142233` */
export function dayOf(time: number): Required<Day> & { time: string } {
  const at = new Date(time);
  return {
    year: at.getFullYear(), month: at.getMonth() + 1, day: at.getDate(),
    time: two(at.getHours()) + two(at.getMinutes()) + two(at.getSeconds()),
  };
}

/** `2026-12-03T14:22:33`에서 날과 시각 */
export function dayIn(text: string): (Required<Day> & { time: string }) | null {
  const [, year, month, day, h, m, s] = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)/.exec(text) ?? [];
  return year ? { year: +year, month: +month!, day: +day!, time: h! + m! + s! } : null;
}

const stamp = ({ year, month, day = 15 }: Day) => new Date(year, month - 1, day).getTime();
const DAY = 86_400_000;

const lastDay = (year: number, month: number) => new Date(year, month, 0).getDate();
const isDay = ({ year, month, day }: Day) =>
  month >= 1 && month <= 12 && (day === undefined || (day >= 1 && day <= lastDay(year, month)));

/** 연도 없이 적힌 날. 대개 지난 일이지만, 새해 계획처럼 두 달 안의 앞날도 적는다. */
function nearest(month: number, day: number | undefined, near: number): Day {
  const year = new Date(near).getFullYear();
  const days = [year + 1, year, year - 1].map((y): Day => ({ year: y, month, ...(day && { day }) }));
  return days.find((one) => stamp(one) - near <= 60 * DAY)!;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';

interface Rule {
  re: RegExp;
  /** 맞는 날이 아니면 null. `near`는 파일을 고친 때다. */
  read: (match: string[], near: number) => Day | null;
  shape?: DateShape;
}

const far = (day: Day, near: number) => Math.abs(stamp(day) - near) / DAY;
/** 여섯 글자는 날짜가 아닌 번호일 때도 많다. 파일을 고친 때에서 스무 해 안의 날만 날짜로 본다. */
const plausible = (day: Day, near: number) => (isDay(day) && far(day, near) < 366 * 20 ? day : null);
/** 연도가 없거나 달과 날의 차례를 모르는 숫자는, 파일을 고친 때와 가까울 때만 날짜로 본다. */
const close = (day: Day, near: number, days: number) => (isDay(day) && far(day, near) <= days ? day : null);
const full = (match: string[]): Day => ({ year: +match[1]!, month: +match[2]!, day: +match[3]! });
const century = (year: string) => 2000 + Number(year);

/** 뒤에 세는 말이 오면 날짜가 아니다. ‘1203호’는 방 번호이고, ‘1203회의록’은 날짜다. */
const NOT_COUNT = '(?!\\d|\\s?(?:학년|학기|분기|주차|단계|(?:호|동|번|원|개|명|층|점|권|쪽|차|회)(?=$|[\\s_)\\].,-])))';
/** 달 뒤에 이어지는 숫자가 있으면 다른 번호다. ‘2026-11-3학년’의 3처럼 세는 말이 붙은 것은 괜찮다. */
const LAST = (gap: string) => `(?!${gap}?\\d+${NOT_COUNT})(?!\\d)`;

/** 카메라와 스캐너는 이름 뒤에 차례를 네 글자로 적는다. `DSC_0123`은 1월 23일이 아니다. */
const NOT_SERIAL = '(?<!\\d|(?:dsc[fn]?|img|_mg|dji|gopr|g[hx]|mvi|cimg|sam|pict|scan|image|photo|no\\.?|#)[ _-]?)';

/** 앞에 있는 것부터 맞춰 본다. 앞뒤에 다른 숫자가 이어지면 날짜가 아니다. */
const RULES: Rule[] = [
  { re: /(?<!\d)((?:19|20)\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/, read: full, shape: 'dash' },
  { re: /(?<!\d)((?:19|20)\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)/, read: full, shape: 'plain' },
  { re: /(?<!\d)(20\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=(?:[01]\d|2[0-3])[0-5]\d[0-5]\d(?:\d{3})?(?!\d))/, read: full },
  { re: /(?<!\d)((?:19|20)\d\d)\.(0[1-9]|1[0-2])\.(0[1-9]|[12]\d|3[01])(?!\d)/, read: full, shape: 'dot' },
  { re: /(?<!\d)((?:19|20)\d\d)년 (\d{1,2})월 (\d{1,2})일(?!차)/, read: full, shape: 'korean' },
  { re: /(?<!\d)((?:19|20)\d\d)년\s*(\d{1,2})월\s*(\d{1,2})일(?!차)/, read: full },
  // 사이에 쓴 것이 서로 다르면 하나의 날짜가 아니다. `2026-09_3학년`은 9월 3일이 아니다.
  { re: new RegExp(`(?<!\\d)((?:19|20)\\d\\d)(?<gap>\\s?[-._]\\s?)(\\d{1,2})\\k<gap>(\\d{1,2})${NOT_COUNT}\\.?(?!\\d)`),
    read: ([, year, , month, day]) => ({ year: +year!, month: +month!, day: +day! }) },
  { re: /(?<!\d)(\d\d)년\s*(\d{1,2})월\s*(\d{1,2})일(?!차)/, read: (m, near) => plausible({ year: century(m[1]!), month: +m[2]!, day: +m[3]! }, near) },
  { re: new RegExp(`(?<![a-z\\d])${MONTH_NAMES}[ ._-]?(\\d{1,2})(?:st|nd|rd|th)?,?[ ._-]?(20\\d\\d)(?!\\d)`, 'i'),
    read: (m) => ({ year: +m[3]!, month: MONTHS.indexOf(m[1]!.toLowerCase()) + 1, day: +m[2]! }) },
  { re: new RegExp(`(?<!\\d)(\\d{1,2})[ ._-]?${MONTH_NAMES}[ ._-]?(20\\d\\d)(?!\\d)`, 'i'),
    read: (m) => ({ year: +m[3]!, month: MONTHS.indexOf(m[2]!.toLowerCase()) + 1, day: +m[1]! }) },
  // 미국은 달, 유럽은 날을 먼저 적는다. 하나로만 읽히거나 고친 때와 가까운 쪽으로 읽는다.
  { re: /(?<!\d)(\d\d)[-./](\d\d)[-./](20\d\d)(?!\d)/, read: (m, near) => {
    const days = [[+m[1]!, +m[2]!], [+m[2]!, +m[1]!]].map(([month, day]) => ({ year: +m[3]!, month: month!, day: day! })).filter(isDay);
    return days.length < 2 ? (days[0] ?? null) : (days.find((day) => close(day, near, 10)) ?? null);
  } },
  { re: /(?<!\d)(\d\d)([-._])(\d{1,2})\2(\d{1,2})(?!\d)/, read: (m, near) => plausible({ year: century(m[1]!), month: +m[3]!, day: +m[4]! }, near) },
  { re: new RegExp(`(?<!\\d)(\\d\\d)(0[1-9]|1[0-2])(0[1-9]|[12]\\d|3[01])${NOT_COUNT}`), shape: 'short',
    read: (m, near) => plausible({ year: century(m[1]!), month: +m[2]!, day: +m[3]! }, near) },
  // 여기부터는 달까지만 적은 것
  { re: /(?<!\d)((?:19|20)\d\d)년\s*(\d{1,2})월(?!호)/, read: (m) => ({ year: +m[1]!, month: +m[2]! }), shape: 'korean' },
  { re: new RegExp(`(?<!\\d)((?:19|20)\\d\\d)-(0[1-9]|1[0-2])${LAST('-')}`), read: (m) => ({ year: +m[1]!, month: +m[2]! }), shape: 'dash' },
  { re: new RegExp(`(?<!\\d)((?:19|20)\\d\\d)\\.(0[1-9]|1[0-2])${LAST('\\.')}`), read: (m) => ({ year: +m[1]!, month: +m[2]! }), shape: 'dot' },
  { re: /(?<!\d)(20\d\d)(0[1-9]|1[0-2])(?!\d)/, read: (m) => ({ year: +m[1]!, month: +m[2]! }), shape: 'plain' },
  { re: /(?<!\d)(\d\d)년\s*(\d{1,2})월(?!호)/, read: (m, near) => plausible({ year: century(m[1]!), month: +m[2]! }, near) },
  // 여기부터는 연도가 없는 것
  { re: /(?<!\d)(\d{1,2})월\s*(\d{1,2})일(?!차)/, read: (m, near) => nearest(+m[1]!, +m[2]!, near) },
  { re: /(?<![\d.])(\d{1,2})\.(\d{1,2})\.?(?![\d.])/, read: (m, near) => close(nearest(+m[1]!, +m[2]!, near), near, 10) },
  { re: new RegExp(`${NOT_SERIAL}(0[1-9]|1[0-2])(0[1-9]|[12]\\d|3[01])${NOT_COUNT}`, 'i'),
    read: (m, near) => close(nearest(+m[1]!, +m[2]!, near), near, 45) },
  { re: /(?<!\d)(0[1-9]|1[0-2])[-_](0[1-9]|[12]\d|3[01])(?!\d)/, read: (m, near) => close(nearest(+m[1]!, +m[2]!, near), near, 10) },
  { re: /(?<!\d)(\d{1,2})월(?!호|\s*[~-]?\s*\d)/, read: (m, near) => nearest(+m[1]!, undefined, near) },
];

/** 날짜 바로 뒤에 이어지는 시각. `_142233`, ` at 14.22.33`, ` 오후 2.22.33` */
const TIME = /^(?:[ _T-]| at |\s*-\s*)?([01]\d|2[0-3])[-._:]?([0-5]\d)[-._:]?([0-5]\d)(?:[-._]?\d{3})?(?:-(\d{1,2}))?(?!\d)/;
const HALF_DAY = /^[ _]?(오전|오후|AM|PM) ?(\d{1,2})[-.:_]([0-5]\d)[-.:_]([0-5]\d)(?!\d)/i;
/** 영어로는 시각 뒤에 적는다. ` at 2.22.33 PM` */
const HALF_DAY_AFTER = /^(?: at)?[ _](\d{1,2})[-.:_]([0-5]\d)[-.:_]([0-5]\d)[ _]?(AM|PM)(?![a-z])/i;
/** 날짜에 딸린 말. `(목)`, `목요일`, `자`, `분` */
const TAIL = /^\s?(?:\((?:월|화|수|목|금|토|일)(?:요일)?\)|(?:월|화|수|목|금|토|일)요일|자(?=[ _)\]-]|$)|분(?=[ _)\]-]|$))/;

function timeAfter(rest: string): { time: string; turn?: number; size: number } | null {
  const [after, h12, m12, s12, name12] = HALF_DAY_AFTER.exec(rest) ?? [];
  const [half, name, hour, minute, second] = after !== undefined ? [after, name12, h12, m12, s12] : (HALF_DAY.exec(rest) ?? []);
  if (half !== undefined && +hour! >= 1 && +hour! <= 12) {
    const late = /오후|pm/i.test(name!);
    return { time: two((+hour! % 12) + (late ? 12 : 0)) + minute! + second!, size: half.length };
  }
  const [all, h, m, s, turn] = TIME.exec(rest) ?? [];
  return all === undefined ? null : { time: h! + m! + s!, ...(turn && { turn: +turn }), size: all.length };
}

function first(text: string, near: number): Found | null {
  for (const { re, read, shape } of RULES) {
    const match = re.exec(text);
    const day = match && read(match, near);
    if (!match || !day || !isDay(day)) continue;
    let to = match.index + match[0].length;
    const time = day.day ? timeAfter(text.slice(to)) : null;
    if (time) to += time.size;
    const tail = time ? null : TAIL.exec(text.slice(to));
    if (tail) to += tail[0].length;
    return { ...day, from: match.index, to, shape, ...(time && { time: time.time, ...(time.turn && { turn: time.turn }) }) };
  }
  return null;
}

/**
 * 이름에 적힌 날짜 하나. 둘 넘게 적혀 있으면(기간이거나 다른 뜻이면) 어느 것이 이 파일의 날짜인지 알 수 없어 `many`다.
 * `near`는 파일을 고친 때로, 연도가 빠진 날짜를 읽을 때 쓴다.
 */
export function findDay(name: string, near: number): Found | 'many' | null {
  const found = first(name, near);
  if (!found) return null;
  const rest = `${name.slice(0, found.from)}${'\0'.repeat(found.to - found.from)}${name.slice(found.to)}`;
  // `12월 1일~5일`, `2026-12-01 ~ 03`처럼 뒤쪽을 줄여 적은 기간도 있다.
  if (/^\s*~/.test(name.slice(found.to)) || /~\s*$/.test(name.slice(0, found.from))) return 'many';
  return first(rest, near) ? 'many' : found;
}
