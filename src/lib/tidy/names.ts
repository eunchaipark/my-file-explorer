/** 파일 이름을 뜻이 있는 조각으로 나누고, 고른 모양으로 다시 짓는다. */

import { splitName } from '../paths';
import { findDay, writeDay, type DateShape, type Day, type Found } from './dates';

export interface Style {
  shape: DateShape;
  place: 'front' | 'back';
  gap: ' ' | '_' | '-';
}

export const PLAIN: Style = { shape: 'dash', place: 'front', gap: ' ' };

interface Span {
  from: number;
  to: number;
}

/** 사람이 아니라 기계가 지은 이름. 무엇이 지었는지에 따라 새 이름의 뒤에 붙일 말이 다르다. */
export type Maker = 'photo' | 'chat' | 'capture' | 'record' | 'scan';

export interface Name {
  /** 깨진 글자를 바로잡은 이름. 확장자는 `ext`에 있다. */
  text: string;
  ext: string;
  /** 바로잡은 데가 있는지 */
  mended: boolean;
  day: Found | null;
  /** `v3`. `v1.2`처럼 잘게 나눈 것은 차례를 새로 매기지 않는다. */
  version: (Span & { number: number; fine: boolean }) | null;
  /** ‘최종’, ‘수정본’처럼 판을 뜻하는 말. `rank`가 클수록 나중 것이다. */
  marks: (Span & { rank: number })[];
  /** `(1)`, ‘ - 복사본’. 겹친 이름을 피하려고 붙은 것 */
  tail: (Span & { number: number }) | null;
  made: { by: Maker; label: string } | null;
  /** ‘문서1’, ‘제목 없음’처럼 아무 뜻이 없는 이름인지 */
  blank: boolean;
  /** 날짜, 판, 복사본 표시를 뺀 낱말들 */
  words: string[];
}

// ── 깨진 글자 ─────────────────────────────────────────────────

/** 옛 한글 프로그램이 적은 이름을 서유럽 글자로 읽으면 이렇게 보인다. 0x80부터 0x9F까지의 글자 */
const WEST = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';

/** 바이트를 하나씩 서유럽 글자로 읽은 것이면 그 바이트들 */
function bytesOf(text: string): Uint8Array | null {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const west = WEST.indexOf(char);
    if (code > 0xff && west < 0) return null;
    bytes.push(west < 0 ? code : 0x80 + west);
  }
  return bytes.some((byte) => byte >= 0x80) ? new Uint8Array(bytes) : null;
}

function decode(bytes: Uint8Array): string | null {
  for (const encoding of ['utf-8', 'euc-kr']) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      // 우연히 맞은 것이 아니라 정말 한글인지 본다.
      if (/[가-힣]/.test(text) && !/[^\x20-\x7e가-힣ㄱ-ㅣ·…‘’“”]/.test(text)) return text;
    } catch {
      // 이 방식으로 적은 것이 아니다.
    }
  }
  return null;
}

/** `%EC%98%81`처럼 인터넷 주소에 쓰는 글자를 되돌린다. */
function unescaped(text: string): string {
  if (!/%[\da-f]{2}/i.test(text)) return text;
  const spaced = text.includes('%20') ? text : text.replaceAll('+', ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    const bytes = [...spaced.matchAll(/%([\da-f]{2})|([\x20-\x7e])/gi)].map((m) => (m[1] ? parseInt(m[1], 16) : m[2]!.charCodeAt(0)));
    return decode(new Uint8Array(bytes)) ?? text;
  }
}

/** 이름에 쓸 수 없는 글자 */
export const FORBIDDEN = /[<>:"/\\|?*\x00-\x1f]/g;

/** 맥에서 온 풀린 글자, 주소에 쓰는 글자, 잘못 읽은 옛 한글을 바로잡고 보이지 않는 글자를 뺀다. */
export function mend(text: string): string {
  const read = unescaped(text);
  const bytes = bytesOf(read);
  return ((bytes && decode(bytes)) ?? read)
    .normalize('NFC').replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(FORBIDDEN, ' ');
}

// ── 조각 ──────────────────────────────────────────────────────

/** 이름의 끝에 붙은 복사본 표시. 여러 번 붙기도 한다. */
const TAILS = [
  /\s*\((\d{1,3})\)$/, /\s*-\s*복사본(?:\s*\((\d+)\))?$/, /\s*의 사본(?:\s*\((\d+)\)|\s\d+)?$/, /[\s_-]+복사본\s?(\d*)$/, /[\s_-]+사본\s?(\d*)$/,
  /\s*-\s*Copy(?:\s*\((\d+)\))?$/i, /[\s_]copy(?:\s?(\d+))?$/i,
];
const COPY_OF = /^(?:copy of|복사본)\s+/i;

function tailOf(text: string): Name['tail'] {
  let [from, number] = [text.length, 0];
  for (let found = true; found;) {
    found = TAILS.some((re) => {
      const match = re.exec(text.slice(0, from));
      // 이름이 통째로 복사본 표시인 것은 그대로 둔다.
      if (!match || match.index === 0) return false;
      from = match.index;
      number = Math.max(number, Number(match[1] ?? 0) || 1);
      return true;
    });
  }
  return number ? { from, to: text.length, number } : null;
}

const VERSION = /(?<![a-z\d])(?:version|ver|rev|v|버전)[ ._]?(\d{1,3})((?:\.\d{1,3})+)?(?![a-z\d]|\.\d)/i;

const STRONG = '(?:진짜|찐|진|최|정말|완전|really|real|true|very)';
const MARK = new RegExp(
  `^(?:(${STRONG}*(?:최종|final)*?)(?:(최종|마지막|final|fin|last|latest)[ _-]?(수정|편집|보완|rev|edit)?|(재|초|\\d차)?(수정|편집|보완|revised|edited|modified)[ _-]?(최종|final)?|(완성|완료|확정|마감))(?:본|안|판)?|(초안|draft|초본(?=\\d)))[ _-]?(\\d{0,2})$`, 'i');

/** 판을 뜻하는 말이면 얼마나 나중 것인지. 아무 표시도 없는 것은 1이다. */
function rankOf(word: string): number | null {
  const [all, strong, last, lastEdited, , edited, editedLast, done, draft, number] = MARK.exec(word) ?? [];
  if (all === undefined) return null;
  const more = Number(number || 0) / 100;
  if (draft) return 0 + more;
  if (done) return 4 + more;
  // ‘최종최종’처럼 거듭 적기도 한다.
  const times = (strong ?? '').match(new RegExp(`${STRONG}|최종|final`, 'gi'))?.length ?? 0;
  if (last) return 5 + (lastEdited ? 1 : 0) + times * 2 + more;
  return edited ? (editedLast ? 6 : 2) + times * 2 + more : null;
}

/** ‘보고서최종’처럼 붙여 쓴 것 */
const JOINED = new RegExp(`^(.*?[가-힣]{2})(${STRONG}*(?:최종)*?(?:최종|수정|완성|확정)(?:수정|최종)?(?:본|안|판)?\\d{0,2})$`, 'i');

const WORD = /[^\s_\-.,()[\]{}（）【】「」『』~+&]+/g;

/** 낱말과 자리. 날짜와 복사본 표시처럼 따로 읽은 자리는 건너뛴다. */
function wordsIn(text: string, taken: Span[]): (Span & { word: string })[] {
  return [...text.matchAll(WORD)].map((match) => ({ word: match[0], from: match.index, to: match.index + match[0].length }))
    .filter(({ from, to }) => !taken.some((span) => from < span.to && to > span.from));
}

// ── 기계가 지은 이름 ──────────────────────────────────────────

const MAKERS: [RegExp, Maker, string][] = [
  [/^(?:kakaotalk|카카오톡|카톡)(?: ?(?:photo|video|사진|동영상|파일))?$/, 'chat', '카톡'],
  [/^(?:whatsapp|왓츠앱)(?: ?(?:image|video|audio|ptt))?$|^(?:img|vid|aud|ptt) wa$/, 'chat', '왓츠앱'],
  [/^(?:telegram|텔레그램)(?: ?(?:photo|video|image))?$/, 'chat', '텔레그램'],
  [/^(?:fb img|received|messenger)$/, 'chat', '페이스북'],
  [/^(?:instagram|인스타그램|insta)$/, 'chat', '인스타그램'],
  [/^(?:snapchat|snow|line|라인)$/, 'chat', '메신저'],
  [/^(?:screen ?shot|스크린 ?샷|화면 ?캡[처쳐]|캡[처쳐](?: ?화면)?|스크린 ?캡[처쳐]|snipaste|capture)(?<app> .+)?$/, 'capture', '화면 캡처'],
  [/^(?:screen ?record(?:ing|er)?|화면 ?(?:녹화|기록)|xrecorder)(?<app> .+)?$/, 'record', '화면 녹화'],
  [/^(?:scan(?:ned)?(?: ?(?:document|image|doc))?|스캔(?: ?(?:문서|이미지))?|camscanner|adobe scan|vflat)$/, 'scan', '스캔'],
  [/^(?:img|dsc[fn]?|pxl|mvimg|cimg|vid|mov|mvi|gopr|g[hxp]|dji|mah|mg|p|c|capture \d+)$/, 'photo', ''],
];
/** 무엇인지만 말하는 이름. 때가 함께 적혀 있으면 앱이 지은 것이고, 아니면 아무 뜻이 없는 이름이다. */
const PLAIN_MEDIA = /^(?:image|photo|picture|pic|video|(?<own>사진|이미지|그림|동영상|영상|녹음|음성))$/;
/** 사진 이름의 뒤에 카메라가 덧붙이는 말 */
const EXTRAS = /(?:^| )(?:ios|hdr|portrait|night|burst|cover|mp|top|edit(?:ed)?|e|\d{1,3})(?= |$)/g;

/** `rest`는 날짜와 복사본 표시를 뺀 나머지다. */
function madeBy(rest: string, dated: boolean): Name['made'] {
  const plain = rest.toLowerCase().replace(/[\s_-]+/g, ' ').trim();
  // 이름이 날짜와 시각뿐이면 카메라가 지은 것이다.
  const bare = plain.replace(EXTRAS, ' ').replace(/\s+/g, ' ').trim();
  if (!bare) return dated ? { by: 'photo', label: '' } : null;
  // 아이폰에서 고친 사진은 번호 앞에 E가 붙는다.
  const words = bare.replace(/(?<=[a-z가-힣])\d{1,8}$| e?\d+(?= |$)/g, '').trim();
  const media = PLAIN_MEDIA.exec(words);
  if (media) return dated || /\d{4}/.test(bare) ? { by: 'photo', label: media.groups!.own ?? '' } : null;
  for (const [re, by, label] of MAKERS) {
    const match = re.exec(words);
    if (!match) continue;
    // 어느 앱을 찍은 것인지 적혀 있으면 적힌 그대로 남긴다.
    const app = match.groups?.app?.trim();
    const kept = app && rest.slice(rest.toLowerCase().lastIndexOf(app.split(' ')[0]!)).replaceAll('_', ' ').trim();
    return { by, label: [label, kept].filter(Boolean).join(' ') };
  }
  return null;
}

const BLANK = new Set(`
  문서 새문서 빈문서 새텍스트문서 새워드문서 새엑셀문서 새한글문서 새한컴오피스한글문서 새microsoftword문서 새microsoftexcel워크시트
  새microsoftpowerpoint프레젠테이션 새microsoftpowerpoint프리젠테이션 새한컴오피스한셀통합문서 새한컴오피스한쇼프레젠테이션 새서식있는텍스트
  새비트맵이미지 새압축zip폴더 통합문서 새통합문서 새워크시트 프레젠테이션 새프레젠테이션 프리젠테이션 제목없음 제목없는문서 제목없는프레젠테이션
  제목없는스프레드시트 무제 이름없음 파일 새파일 첨부 첨부파일 다운로드 임시 임시파일 테스트 연습 스캔 그림 이미지 사진 녹음 새로운녹음 음성 동영상 비디오
  document newdocument newtextdocument newworddocument newmicrosoftworddocument newmicrosoftexcelworksheet newmicrosoftpowerpointpresentation
  doc book workbook sheet spreadsheet presentation slides untitled untitleddocument untitledpresentation untitledspreadsheet noname unnamed unknown
  file download downloadfile attachment image img photo picture print output export temp tmp test new asdf asdfasdf qwer qwerty zxcv abc aaa pdf
  scan scanneddocument voice recording audio video clip clipboard
`.trim().split(/\s+/));

/** 뜻 없는 이름인지. 아무렇게나 친 것과, 서버가 붙인 긴 번호도 들어간다. */
function isBlank(rest: string): boolean {
  const plain = rest.toLowerCase().replace(/[\s_\-.,()[\]]+/g, '');
  const letters = plain.replace(/\d+$/, '');
  if (!plain) return false;
  return BLANK.has(letters) || BLANK.has(plain)
    || /^[ㄱ-ㅎㅏ-ㅣ]+\d*$/.test(plain) || /^(.)\1{1,}$/.test(plain) && !/^\d+$/.test(plain)
    || /^\d{9,}$/.test(plain) || (/^[\da-f]{12,}$/.test(plain) && /\d/.test(plain) && /[a-f]/.test(plain))
    || (/^[\da-z]{20,}$/.test(plain) && /\d.*[a-z].*\d|[a-z].*\d.*[a-z].*\d/.test(plain));
}

/** 밀리초나 초로 적은 때. 인터넷에서 받은 사진의 이름에 흔하다. */
function sinceEpoch(rest: string): number | null {
  const digits = /(?<!\d)(1[2-9]\d{8}|1[2-9]\d{11})(?!\d)/.exec(rest)?.[1];
  return digits ? Number(digits) * (digits.length === 10 ? 1000 : 1) : null;
}

/** `near`는 파일을 고친 때다. 연도가 빠진 날짜를 읽을 때 쓴다. */
export function readName(name: string, near: number): Name & { epoch: number | null } {
  const [stem, ext] = splitName(name, false);
  const mended = mend(stem);
  const text = mended.trim() || stem;
  const tail = tailOf(text);
  const body = tail ? text.slice(0, tail.from) : text;
  const front = COPY_OF.exec(body)?.[0].length ?? 0;
  const found = findDay(body, near);
  const day = found === 'many' ? null : found;
  const taken: Span[] = [...(tail ? [tail] : []), ...(front ? [{ from: 0, to: front }] : []), ...(day ? [day] : [])];

  const v = VERSION.exec(body);
  const version = v && !taken.some((span) => v.index < span.to && v.index + v[0].length > span.from)
    ? { from: v.index, to: v.index + v[0].length, number: Number(v[1]), fine: v[2] !== undefined } : null;
  if (version) taken.push(version);

  const marks: Name['marks'] = [];
  const words: string[] = [];
  for (const { word, from, to } of wordsIn(text, taken)) {
    const rank = rankOf(word);
    const [, head, end] = rank === null ? (JOINED.exec(word) ?? []) : [];
    if (rank !== null) marks.push({ from, to, rank });
    else if (head !== undefined && rankOf(end!) !== null) {
      marks.push({ from: from + head.length, to, rank: rankOf(end!)! });
      words.push(head);
    } else words.push(word);
  }
  const rest = without(body, day ? [day] : [], ' ');
  const made = madeBy(rest, day?.time !== undefined);
  return {
    text, ext, day, version, marks, tail: tail ?? (front ? { from: 0, to: front, number: 1 } : null), made, words,
    mended: text !== stem.normalize('NFC') || stem !== stem.normalize('NFC'),
    blank: !made && !version && isBlank(rest), epoch: made || isBlank(rest) ? sinceEpoch(rest) : null,
  };
}

// ── 다시 짓기 ─────────────────────────────────────────────────

/** 이 자리들을 빼고, 빠진 자리에 남은 괄호와 줄표를 치운다. */
export function without(text: string, spans: Span[], gap: string): string {
  if (!spans.length) return text;
  let [out, at] = ['', 0];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    out += `${text.slice(at, Math.max(from, at))}\0`;
    at = Math.max(at, to);
  }
  return (out + text.slice(at))
    .replace(/[([{（【]\s*(?:\0[\s\0.,_-]*)+[)\]}）】]/g, '\0')
    .replace(/[\s_.,~+-]*(?:\0[\s_.,~+-]*)+/g, '\0')
    .replace(/^\0|\0$|(?<=[([{（【])\0|\0(?=[)\]}）】])/g, '').replaceAll('\0', gap);
}

/** 낱말 사이를 고른 것으로 맞춘다. 낱말 안의 붙임표(`e-ticket`)는 그대로 둔다. */
export function spaced(text: string, gap: Style['gap']): string {
  const trimmed = text.replace(/^[\s_]+|[\s_]+$/g, '');
  return gap === ' ' ? trimmed.replace(/[\s_]+/g, ' ') : trimmed.replace(/\s+-\s+|[\s_]+/g, gap);
}

export interface Making {
  title: string;
  day?: Day & { time?: string; turn?: number };
  version?: string;
}

const ONLY_NUMBER = /^\d+$/;

/** 고른 모양대로 잇는다. */
export function writeName({ title, day, version }: Making, { shape, place, gap }: Style): string {
  const time = day?.time && `${gap}${day.time}${day.turn ? `-${day.turn}` : ''}`;
  const date = day && `${writeDay(day, shape)}${time ?? ''}`;
  // 번호만 남은 이름은 날짜를 뒤에 두면 ‘2 20260206’처럼 알아보기 어렵다.
  const parts = place === 'front' || ONLY_NUMBER.test(title) ? [date, title, version] : [title, date, version];
  return parts.filter(Boolean).join(gap);
}

/** 이 이름의 날짜가 이미 고른 모양과 자리에 있는지 */
export const fits = ({ text, day, tail, version, marks }: Name, { shape, place }: Style): boolean => {
  if (!day) return true;
  const written = text.slice(day.from, day.to);
  const right = written === writeDay(day, shape) || (day.time !== undefined && day.shape === shape);
  // 판과 복사본 표시는 날짜보다 뒤에 온다.
  const ends = [tail?.from ?? text.length, version?.from, ...marks.map((mark) => mark.from)].filter((at) => at !== undefined);
  return right && (place === 'front' ? day.from === 0 : ends.some((end) => /^[\s_()[\]-]*$/.test(text.slice(day.to, end)) && day.to <= end));
};

// ── 가장 많이 쓴 모양 ─────────────────────────────────────────

/** 모두 같거나, 세 개가 넘고 열에 여섯이 넘어야 그 폴더의 모양으로 본다. 섞어 쓰고 있었으면 권하는 모양이 낫다. */
function winner<T extends string>(votes: T[], plain: T): T {
  const counts = new Map<T, number>();
  for (const vote of votes) counts.set(vote, (counts.get(vote) ?? 0) + 1);
  const [best, most] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [plain, 0]);
  return most === votes.length || (most >= 3 && most / votes.length >= 0.6) ? best : plain;
}

/** 이 이름에서 낱말 사이에 쓴 것. 날짜 옆을 먼저 보고, 섞어 썼으면 없다. */
function gapOf({ text, tail, day }: Name): Style['gap'] | null {
  const body = tail ? text.slice(0, tail.from) : text;
  const used = new Set<Style['gap']>();
  if (/[^\s_]\s+[^\s_-]/.test(body)) used.add(' ');
  if (/[^\s_]_[^\s_]/.test(body)) used.add('_');
  const beside = day && (day.from === 0 ? body[day.to] : body[day.from - 1]);
  if (beside === '-' || (!used.size && /[^\s_\d-]-[^\s_\d-]/.test(body))) used.add('-');
  return used.size === 1 ? [...used][0]! : null;
}

/** 이름들에서 가장 많이 쓴 모양. 쓰던 모양이 없으면 권하는 모양(`PLAIN`)이다. */
export function styleOf(names: Name[]): Style {
  const dated = names.filter(({ day, made }) => day && (!made || day.from === 0));
  const shapes = dated.flatMap(({ day }) => day!.shape ?? []);
  const own = names.filter(({ made, blank }) => !made && !blank);
  const places = dated.filter(({ made }) => !made).map(({ day }) => (day!.from === 0 ? 'front' as const : 'back' as const));
  const gaps = (own.length ? own : dated).map(gapOf).filter((gap) => gap !== null);
  return { shape: winner(shapes, PLAIN.shape), place: winner(places, PLAIN.place), gap: winner(gaps, PLAIN.gap) };
}
