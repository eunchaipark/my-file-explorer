/**
 * 말로 고치기. ‘영수증은 따로 모아 줘’처럼 적은 말을 정해 둔 부탁으로 알아듣는다.
 * 짐작으로 엉뚱한 일을 하지 않도록, 문장에 모르는 말이 남으면 알아듣지 못한 것으로 친다.
 */

import { finalSound, object, quoted, topic, toward } from '../format';
import { isKnownKind } from './items';
import type { Style } from './names';
import type { Split } from './place';
import type { Scope, Wish } from './plan';
import type { Rule } from './rename';

/** 줄로 남아 하나씩 거둘 수 있는 부탁 */
export type Ask =
  /** ‘회의’를 ‘미팅’으로. `to`가 비었으면 그 말을 뺀다. */
  | { kind: 'swap'; from: string; to: string }
  /** `what`에 맞는 파일을 `folder`로 모은다. `by`가 있으면 그 안에서 달이나 해로 나눈다. */
  | { kind: 'collect'; what: string; folder: string; by?: 'month' | 'year' }
  | { kind: 'leave'; what: string }
  /** 폴더 이름을 바꾸거나 다른 폴더에 합친다. `to`가 비었으면 그 폴더를 만들지 않는다. */
  | { kind: 'folder'; from: string; to: string };

/** 화면에 있는 칸을 바꾸는 부탁 */
interface Setting {
  split?: Split;
  scope?: Scope;
  stamp?: boolean;
  style?: Partial<Style>;
  on?: Rule[];
  off?: Rule[];
}

/** 알아들은 것 */
export interface Heard {
  asks: Ask[];
  set: Setting;
  /** 모두 거두고 처음의 추천으로 */
  reset: boolean;
}

// ── 문장 ──────────────────────────────────────────────────────

/** 따옴표 안의 빈칸과, 따옴표가 끝난 자리. 따옴표 안의 글자는 조사로 읽지 않는다. */
const [HOLD, END] = ['\u0001', '\u0002'];
const QUOTED = /[‘'“"「『<]([^‘’'“”"「」『』<>]+)[’'”"」』>]/g;
const bare = (text: string) => text.replaceAll(HOLD, ' ').replaceAll(END, '').replace(/\s+/g, ' ').trim();

/** ‘해 줘’, ‘주세요’, ‘줄래?’를 떼고 띄어쓰기를 고르게 한다. */
function plainly(text: string): string {
  let out = text.normalize('NFC').replace(QUOTED, (_, inner: string) => inner.trim().replace(/\s+/g, HOLD) + END).replace(/\s+/g, ' ');
  for (let before = ''; before !== out;) {
    before = out;
    out = out.replace(/[\s.!?~…,]+$/, '').replace(/(?:^|\s)(?:좀|제발|부탁(?:해|드려|합니다|드립니다)?요?)$/, '').replace(/(?<=[가-힣])(?:요|용)$/, '')
      .replace(/(?<=[가-힣])\s?(?:줘|주세|줄래|주라|주십시오|달라고|다오|줄 ?수 ?있(?:어|나|니|을까)|줬으면 ?(?:좋겠어|해)|주면 ?(?:좋겠어|돼))$/, '');
  }
  return out.replace(/^(?:그리고|그럼|또|혹시|이거|이것)\s/, '').trim();
}

/** 조사가 앞말의 받침에 맞는지. ‘가을 사진’의 ‘을’은 조사가 아니다. */
function suits(word: string, particle: string): boolean {
  const last = word.at(-1)!;
  // 따옴표로 묶었으면 어디까지가 이름인지 분명하다.
  if (!/[가-힣]/.test(last)) return true;
  const { any, rieul } = finalSound(last);
  if (['을', '은', '과', '이랑', '이'].includes(particle)) return any;
  if (['를', '는', '와', '랑', '가'].includes(particle)) return !any;
  if (particle === '으로') return any && !rieul;
  if (particle === '로') return !any || rieul;
  return true;
}

function strip(word: string, particles: string[]): string | null {
  const found = particles.find((one) => word.length > one.length && word.endsWith(one) && suits(word.slice(0, -one.length), one));
  return found ? word.slice(0, -found.length) : null;
}

const OBJECT = ['을', '를', '은', '는', '만', '도'];
const TO = ['에다가', '에다', '으로', '로', '에'];

/** 이름에 쓰지 않고 문장을 잇는 데만 쓰는 말. 이런 말이 남았으면 잘못 나눈 것이다. */
const GRAMMAR = /(?:^| )(?:그|이|저|이런|그런|나머지|다|전부|모두|안|안에서?|그대로?|한|따로|같이|함께|있는|없는|큰|작은|새|빈|오래된|최근|똑같은|같은|중복된?|관련된?|[가-힣]*(?:두|빼|말|없애|만들|나누|모으|넣|옮기)고|[가-힣]+지)(?= |$)/;
/** 하나의 이름으로 읽히는지. 따옴표로 묶은 것은 무엇이든 이름이다. */
function isName(text: string): boolean {
  const words = text.split(' ').filter((word) => word && !word.endsWith(END));
  return bare(text) !== '' && !GRAMMAR.test(words.join(' ')) && (text.split(' ').length === 1 || !words.some((word) => strip(word, ['은', '는', '을', '를', '에서', '으로', '로', '까지'])));
}

/** 문장을 조사에서 둘로 나눈다. ‘가을 사진을 여행으로’는 ‘가을 사진’과 ‘여행으로’다. 뒤에 있는 조사부터 보고, 앞뒤가 모두 이름으로 읽히는 것을 고른다. */
function cut(text: string, particles: string[], read = (rest: string) => rest): [string, string] | null {
  const words = text.split(' ');
  const cuts: [string, string][] = [];
  for (let at = words.length - 2; at >= 0; at -= 1) {
    const word = strip(words[at]!, particles);
    if (word) cuts.push([[...words.slice(0, at), word].join(' '), words.slice(at + 1).join(' ')]);
  }
  // 모두 붙여 쓰기도 한다.
  if (words.length === 1) {
    for (let at = text.length - 2; at > 0; at -= 1) {
      const word = strip(text.slice(0, at + 1), particles);
      if (word) cuts.push([word, text.slice(at + 1)]);
    }
  }
  return cuts.find(([head, tail]) => isName(head) && isName(read(tail))) ?? null;
}

/** 문장 끝의 말을 뗀 나머지. 그 말로 끝나지 않으면 null */
const before = (text: string, ending: string) => new RegExp(`^(.*?)\\s*(?:${ending})$`).exec(text)?.[1] ?? null;

/** 뜻을 바꾸지 않는 말 */
const FILLER = /^(?:다|모두|전부|전체|모든|그냥|싹|좀|이|그|저|여기|이거|것|거|파일|파일들|폴더|폴더들|이름|폴더로|폴더에|깔끔하게|깨끗하게|보기|좋게|알맞게|새로|다시)(?:[을를은는도만의]|들을?)?$/;
const isFiller = (text: string) => text.split(' ').every((word) => !word || FILLER.test(word));

const SPLIT = '(?:나눠|묶어)서 ?(?:모아|정리(?:해)?|넣어|담아)|나눠|나누어|나누기|나누자|나눌래|분류(?:해|하기|하자)?|구분(?:해|하기)?|정리(?:해|하기|하자)?|묶어|묶기|모아|모으기|담아|넣어|해|만들어';
const GATHER = '모아|모으기|모으자|묶어|묶기|묶자|정리(?:해|하기|하자)?|분류(?:해|하기)?|분리(?:해|하기)?|담아|담기|나눠|두기|둬|빼|빼기|빼 ?둬|합쳐|해';
const PUT = '넣어|넣기|넣자|옮겨|옮기기|옮기자|이동(?:해|하기|시켜)?|보내|보내기|담아|담기|모아|모으기|묶어|정리(?:해|하기)?|합쳐|합치기|가게 ?해';
const DO = '정리(?:해|하기)?|고쳐|고치기|바꿔|바꾸기|맞춰|맞추기|통일(?:해|하기|시켜)?|합쳐|줄여|지어|처리(?:해)?|(?:다시 ?)?(?:켜|켜기)';
const CHANGE = '바꿔|바꾸어|바꾸기|바꾸자|변경(?:해|하기)?|고쳐|고치기|수정(?:해|하기)?|통일(?:해|하기|시켜)?|맞춰|맞추기|적어|적기|써|쓰기|표시(?:해|하기)?|표기(?:해|하기)?|해|하기';
const DROP = '빼|빼기|빼자|빼 ?버려|지워|지우기|없애|없애기|제거(?:해|하기)?|삭제(?:해|하기)?|떼|떼기|떼어';
const REST = '(?: ?(?:(?:다|전부|모두|나머지(?:만|는|를)?) ?)?(?:정리(?:해)?|나눠|해)?)?';
const LEAVE = `그대로(?: ?(?:둬|두기|놔 ?둬|해))?|(?:건드리|건들|바꾸|옮기|정리하|지우|없애|떼|고치|맞추|붙이|만들|나누|하)지 ?(?:마(?:라|세)?|말고${REST})|놔 ?둬|내버려 ?둬|냅둬|제외(?:해|하고|하기)?${REST}|(?:빼|말|빼놓|제외하)고${REST}`;

/** ‘영수증이랑 계약서’를 둘로 나누고, 뜻을 더하지 않는 말을 뗀다. */
function things(text: string): string[] {
  const list: string[] = [];
  let word = '';
  for (const part of text.replace(/[,·/]/g, ' , ').split(' ').filter(Boolean)) {
    if (['그리고', '및', '하고', ',', '또는'].includes(part)) {
      if (word) list.push(word);
      word = '';
      continue;
    }
    const joined = strip(part, ['이랑', '랑', '하고', '와', '과']);
    word = [word, joined ?? part].filter(Boolean).join(' ');
    if (joined) {
      list.push(word);
      word = '';
    }
  }
  return [...list, word].map((one) => bare(one.replace(/^(?:모든|전부|모두|다른)\s/, '')
    .replace(/(?:이|가)?\s?(?:들어 ?간|들어 ?있는|포함된|적힌|붙은|라고 ?된|이라고 ?된)(?= |$)/, '').replace(/\s?(?:파일들?|것들?|거|들)$/, '').trim() || one)).filter(Boolean);
}

/** ‘회의라는 말을’은 ‘회의’를 따옴표로 묶은 것과 같다. */
const quoting = (text: string) => text.replace(/^(.+?)(?:이라는|라는) ?(?:말|글자|낱말|단어)(?=[을를은는] )/, (_, word: string) => word.replaceAll(' ', HOLD) + END);

const found = (more: Partial<Heard>): Heard => ({ asks: [], set: {}, reset: false, ...more });
const asked = (asks: Ask[]) => (asks.length && asks.every((ask) => Object.values(ask).every((value) => value.length <= 40)) ? found({ asks }) : null);
const collected = (what: string, folder?: string) => (isName(what) ? asked(things(what).map((one) => ({ kind: 'collect', what: one, folder: folder ?? one }))) : null);

// ── 하나씩 ────────────────────────────────────────────────────

const RESET = /^(?:다|모두|전부)? ?(?:원래(?:대로|\s?상태로|\s?추천대로)|처음(?:부터|으로|처럼|\s?상태로)|초기화|리셋|되돌려|취소)(?: ?(?:돌려|되돌려|돌아가|다시|해|하기|시작(?:해)?|놔|놓기))*$/;

function scoped(text: string): Heard | null {
  if (!/폴더|꺼내|흩어진|여기/.test(text)) return null;
  if (/꺼내(?:서|고)?(?: ?(?:다시 ?)?(?:나눠|정리(?:해)?|분류(?:해)?))?$/.test(text)) return found({ set: { scope: 'all' } });
  if (/^(?:하위|안쪽|속) ?폴더(?:는|들은|는요)? ?(?:그대로(?: ?둬)?|빼(?:고(?: 정리(?:해)?)?)?|제외(?:해)?|건드리지 ?마|말고)$|^(?:흩어진|여기 ?있는|바깥에? ?있는) ?(?:것|거|파일들?)만(?: ?(?:정리(?:해)?|해))?$/.test(text)) return found({ set: { scope: 'here' } });
  return /^안에 ?있는 ?폴더(?:까지|도)(?: ?(?:맞춰|정리(?:해)?|바꿔|해))?$|^(?:하위|안쪽|속) ?폴더(?:에 ?(?:있는|든|들어 ?있는))? ?(?:것|거|파일들?|이름)?(?:들)?(?:까지|도|포함(?:해서?)?)(?: ?(?:다|모두|전부|같이|함께))?(?: ?(?:맞춰|정리(?:해)?|바꿔|고쳐|해|포함(?:해)?))?$|^폴더 ?안(?:에)? ?(?:있는|든)? ?(?:것|거|파일들?)?(?:까지|도)(?: ?(?:다|모두|전부))?(?: ?(?:맞춰|정리(?:해)?|바꿔|해))?$/
    .test(text) ? found({ set: { scope: 'names' } }) : null;
}

/** 이름을 고치는 규칙 모두 */
const NAMING: Rule[] = ['date', 'gap', 'version', 'copy', 'camera', 'title', 'mend'];
const CALLED: [string, Rule[]][] = [
  ['(?:똑같은|같은|중복된?|중복) ?(?:파일|것|거)?', ['same']], ['빈 ?폴더', ['empty']], ['겹친 ?폴더', ['nested']], ['(?:뜻|의미) ?없는 ?폴더(?: ?이름)?|(?:새 ?)?폴더 ?이름', ['vague']],
  ['복사본 ?표시', ['copy']], ['복사본', ['copy', 'same']], ['(?:판|버전)(?: ?(?:번호|표시|이름))?|고친 ?차례|(?:최종|수정)(?:본|판)?을 ?(?:v ?\\d*|번호|버전)(?:으)?로', ['version']], ['(?:사진|카메라) ?이름|찍은 ?(?:때|날짜)', ['camera']], ['깨진 ?(?:글자|이름)', ['mend']],
  ['문서 ?첫 ?줄|첫 ?줄', ['title']], ['날짜(?: ?(?:모양|형식))?', ['date']], ['띄어쓰기', ['gap']], ['(?:파일 ?)?이름', NAMING],
];

function ruled(text: string): Heard | null {
  for (const [names, rules] of CALLED) {
    const [, rest] = new RegExp(`^(?:${names})(?:[은는을를도]|들은)? ?(.+)$`).exec(text) ?? [];
    if (!rest) continue;
    // 날짜와 띄어쓰기를 없애 달라는 말은 할 수 없는 부탁이다.
    if (new RegExp(`^(?:${DO}${/date|gap/.test(rules[0]!) ? '' : `|${DROP}`})$`).test(rest)) return found({ set: { on: rules } });
    // ‘날짜 붙이지 마’는 날짜가 없는 이름을 두라는 말이다.
    if (rules[0] === 'date' && /^(?:붙이|넣|적)지 ?마(?:라|세)?$/.test(rest)) return found({ set: { stamp: false } });
    if (new RegExp(`^(?:${LEAVE}|꺼|끄기)$`).test(rest) && !/고(?: |$)/.test(rest)) return found({ set: { off: rules } });
  }
  return null;
}

/** 고른 모양으로 적은 본보기 */
const SAMPLES: [RegExp, Style['shape']][] = [
  [/(?:19|20)\d\d-\d\d-\d\d|yyyy-mm-dd/i, 'dash'], [/(?:19|20)\d\d\.\d\d\.\d\d|yyyy\.mm\.dd/i, 'dot'], [/(?<!\d)(?:19|20)\d{6}(?!\d)|yyyymmdd|(?:여덟|8) ?(?:자리|글자)|숫자만/i, 'plain'],
  [/(?<!\d)\d{6}(?!\d)|yymmdd|(?:여섯|6) ?(?:자리|글자)|짧게/i, 'short'], [/\d{2,4}년 ?\d{1,2}월(?: ?\d{1,2}일)?|년 ?월 ?일|한글로/, 'korean'], [/점으로|점 ?찍어/, 'dot'], [/(?:붙임표|하이픈)으로/, 'dash'],
];

function dated(text: string): Heard | null {
  if (!/날짜/.test(text) && !SAMPLES.some(([re]) => new RegExp(`^(?:${re.source}) ?(?:으로|로|처럼|형식으로|모양으로)`, 'i').test(text))) return null;
  const style: Partial<Style> = {};
  let rest = text;
  for (const [re, shape] of SAMPLES) {
    if (!style.shape && re.test(rest)) {
      style.shape = shape;
      rest = rest.replace(re, ' ');
    }
  }
  const place = /(?:맨 ?)?(앞|처음|뒤|끝)(?:쪽)?(?:에다?가?|으로|로)?/.exec(rest);
  if (place) {
    style.place = /[앞처]/.test(place[1]!) ? 'front' : 'back';
    rest = rest.replace(place[0], ' ');
  }
  // ‘날짜 붙여 줘’는 날짜가 없는 이름에 고친 날짜를 붙이라는 말이다.
  const adds = /붙여|붙이기|넣어|넣기|추가(?:해|하기)?|달아/.test(rest);
  rest = rest.replace(new RegExp(`(?:이름(?:에|의)?|파일(?:에|들에)?)(?= |$)|(?:없는|안 ?적힌) ?(?:것|거|이름|파일)?(?:에도?|에다|도)?|날짜(?:들)?[을를은는도]?|형식|모양|표기|(?:으로|로|처럼|에|을|를|은|는)(?= |$)|붙여|붙이기|넣어|넣기|추가(?:해|하기)?|달아|옮겨|오게|두기|둬|${CHANGE}`, 'g'), ' ');
  if (!isFiller(rest.replace(/\s+/g, ' ').trim())) return null;
  const stamp = adds && (!style.shape || !!place);
  if (!style.shape && !style.place && !stamp) return null;
  return found({ set: { ...(Object.keys(style).length ? { style } : {}), ...(stamp ? { stamp } : {}) } });
}

const GAPS: [RegExp, Style['gap']][] = [[/밑줄|언더 ?바|언더 ?스코어|_/g, '_'], [/붙임표|하이픈|대시|줄표|(?<= |^)-(?=$| |으로|로)/g, '-'], [/띄어 ?쓰기|빈 ?칸|공백|스페이스|띄어서?/g, ' ']];

function gapped(text: string): Heard | null {
  const at = GAPS.flatMap(([re, gap]) => [...text.matchAll(re)].map((match) => ({ gap, from: match.index, to: match.index + match[0].length }))).sort((a, b) => a.from - b.from);
  if (!at.length) return null;
  let rest = text;
  for (const { from, to } of at.toReversed()) rest = `${rest.slice(0, from)} ${rest.slice(to)}`;
  rest = rest.replace(new RegExp(`(?:낱말|단어|글자) ?사이(?:는|를|에|마다)?|말고|대신(?:에)?|(?:^| )(?:으로|로|에|을|를|은|는)(?= |$)|${CHANGE}|${DROP}|넣어`, 'g'), ' ');
  if (!isFiller(rest.replace(/\s+/g, ' ').trim())) return null;
  const after = ({ to }: (typeof at)[number]) => text.slice(to);
  // ‘밑줄 없애 줘’는 밑줄을 칸으로 바꾸라는 말이다.
  if (at.length === 1 && new RegExp(`^(?:[을를은는]|들을?)? ?(?:${DROP})$`).test(after(at[0]!))) return found({ set: { style: { gap: at[0]!.gap === ' ' ? '_' : ' ' } } });
  const wanted = at.findLast((one) => /^(?:으로|로)/.test(after(one))) ?? at.findLast((one) => !/^ ?(?:말고|대신|[을를])/.test(after(one)));
  return wanted ? found({ set: { style: { gap: wanted.gap } } }) : null;
}

const SPLITS: [RegExp, Split][] = [
  [/(?:파일 ?)?(?:종류|확장자|형식|유형|타입)(?:별|대로|마다|끼리|에 ?따라)(?:로|으로)?/, 'kind'], [/(?:월|달|개월)(?:별|마다)(?:로)?|매월|매달/, 'month'], [/(?:연도|년도|년|해|연)(?:별|마다)(?:로)?|매년/, 'year'],
  [/(?:날짜|일자|시기|시간)(?:별|순|대로|마다|에 ?따라)(?:로|으로)?/, 'date'], [/알아서|추천(?:대로|해)?|(?:주제|내용|프로젝트|일|이름)별(?:로)?|비슷한 ?것끼리/, 'auto'],
];

function divided(text: string): Heard | null {
  if (/^(?:새 ?)?폴더(?:는|를|은|로)? ?(?:(?:나누|만들|옮기|바꾸)지 ?마(?:라|세)?|그대로(?: ?둬)?)$|^(?:나누|옮기)지 ?마(?:라|세)?$|^이름만(?: ?(?:바꿔|고쳐|정리(?:해)?|맞춰|해))?$|^나머지는? ?그대로(?: ?둬)?$/.test(text)) return found({ set: { split: 'keep' } });
  if (/^폴더만(?: ?(?:나눠|만들어|정리(?:해)?|해))?$/.test(text)) return found({ set: { off: NAMING } });
  for (const [re, split] of SPLITS) {
    const match = re.exec(text);
    if (!match) continue;
    const [head, tail] = [text.slice(0, match.index).trim(), text.slice(match.index + match[0].length).trim()];
    if (!isFiller(tail.replace(new RegExp(`(?:${SPLIT})$`), '').trim())) return null;
    if (isFiller(head)) return found({ set: { split } });
    // ‘사진은 월별로 나눠 줘’
    const what = strip(head, OBJECT) ?? head;
    return isName(what) && (split === 'month' || split === 'year') ? asked(things(what).map((one) => ({ kind: 'collect', what: one, folder: one, by: split }))) : null;
  }
  return null;
}

/** ‘보관’, ‘보관 폴더’, ‘보관 폴더 안’ */
const folderIn = (text: string) => bare(text.replace(/\s?폴더(?: ?안)?$/, ''));

function foldered(text: string): Heard | null {
  const at = /^(.+?)\s?폴더(?:들)?(?:의)?(?: ?이름)?(이랑|랑|하고|와|을|를|은|는|에|로)?(?: (.*))?$/.exec(text);
  if (!at || !isName(at[1]!)) return null;
  const [from, rest] = [bare(at[1]!), at[3] ?? ''];
  // ‘영수증 폴더로’, ‘영수증 폴더 만들어 줘’
  if (/^(?:만들어|만들기|만들자|새로 ?만들어|추가(?:해)?)$/.test(rest) || (/^[에로]$/.test(at[2] ?? '') && new RegExp(`^(?:${GATHER}|${PUT})?$`).test(rest))) return collected(at[1]!);
  if (new RegExp(`^(?:만들지 ?마(?:라|세)?|필요 ?없어|${DROP})$`).test(rest)) return asked([{ kind: 'folder', from, to: '' }]);
  const joined = before(rest, '합쳐|합치기|합치자');
  const to = joined ?? before(rest, CHANGE);
  if (!to) return null;
  const name = strip(to, [...TO, '이랑', '랑', '와', '과', '하고']) ?? (joined === null ? null : to);
  return name && isName(name.replace(/\s?폴더$/, '')) ? asked([{ kind: 'folder', from, to: folderIn(name) }]) : null;
}

function moved(text: string): Heard | null {
  const verb = before(text, PUT);
  const rest = verb ?? text;
  // ‘따로’와 ‘그대로’의 ‘로’는 조사가 아니다.
  const target = /(?:따로|그대로)$/.test(rest) ? null : (strip(rest, TO) ?? (/ 폴더$/.test(rest) ? rest : null));
  if (target) {
    // ‘지도는 지도 폴더로’의 ‘도’처럼 이름의 끝일 수도 있는 것은 나중에 본다.
    const parts = cut(target, OBJECT.slice(0, 4), folderIn) ?? cut(target, OBJECT.slice(4), folderIn);
    const topical = parts && /[은는]$/.test(target.slice(0, target.length - parts[1].length).trim());
    if (!parts || (verb === null && !/폴더$/.test(target) && !topical) || /^(?:한 ?곳|앞|뒤)$/.test(folderIn(parts[1]))) return null;
    // ‘이름에 회의가 든 것은’의 ‘이름에’는 뜻을 더하지 않는다.
    return collected(parts[0].replace(/^이름에 /, ''), folderIn(parts[1]));
  }
  // ‘지출 폴더에 영수증도 넣어 줘’
  const turned = verb === null ? null : cut(rest, TO, (tail) => strip(tail, OBJECT) ?? tail);
  return turned && /폴더$/.test(turned[0]) ? collected(strip(turned[1], OBJECT) ?? turned[1], folderIn(turned[0])) : null;
}

function swapped(text: string): Heard | null {
  const verb = before(text, CHANGE);
  const rest = quoting((verb ?? text).replace(/^이름(?:에서|의|에 ?있는) /, ''));
  const [, from, to] = /^(.+?) ?(?:말고 |대신에? |→ ?|-> ?)(.+)$/.exec(rest) ?? [];
  if (from) {
    const [old, next] = [strip(from, ['은', '는', '을', '를']) ?? from, strip(to!, ['으로', '로', '을', '를']) ?? to!];
    return isName(old) && isName(next) ? asked([{ kind: 'swap', from: bare(old), to: bare(next) }]) : null;
  }
  const target = /그대로$/.test(rest) ? null : strip(rest, ['으로', '로']);
  const parts = target && cut(target, OBJECT.slice(0, 4));
  return parts ? asked([{ kind: 'swap', from: bare(parts[0]), to: bare(parts[1]) }]) : null;
}

/** 이름에서 골라 뺄 줄 모르는 것 */
const UNABLE = /^(?:날짜|시각|시간|연도|숫자|번호|괄호|영어|영문|한글|특수 ?문자|기호|이모지|이모티콘|확장자|공백|글자)$/;

function dropped(text: string): Heard | null {
  const rest = before(text, DROP);
  if (!rest || isFiller(rest)) return null;
  const inName = /^이름(?:에서|에 ?있는) /.test(rest);
  const word = rest.replace(/^이름(?:에서|에 ?있는) /, '').replace(/ ?(?:이라는|라는)? ?(?:말|글자|낱말|단어|표시|문구|부분)(?:들)?[을를은는]?$/, '');
  const what = strip(word, OBJECT) ?? word;
  if (!isName(what) || UNABLE.test(what)) return null;
  if (word !== rest) return asked(things(what).map((from) => ({ kind: 'swap', from, to: '' })));
  const topical = strip(rest, ['은', '는']);
  const list = things(what);
  // ‘사진은 빼 줘’는 사진을 그대로 두라는 말이고, ‘최종을 빼 줘’는 이름에서 그 말을 빼라는 말이다.
  return asked(list.map((one) => (!inName && (topical || isKnownKind(one)) ? { kind: 'leave', what: one } : { kind: 'swap', from: one, to: '' })));
}

function left(text: string): Heard | null {
  const rest = before(text, LEAVE);
  const what = rest && (strip(rest, OBJECT) ?? rest);
  return what && !isFiller(what) && isName(what) ? asked(things(what).map((one) => ({ kind: 'leave', what: one }))) : null;
}

function gathered(text: string): Heard | null {
  const rest = before(text, GATHER) ?? text;
  const apart = /^(.*?) ?(따로따로|따로|한 ?곳에|한 ?데|한 ?폴더(?:에|로)|같이|함께|끼리(?:만)?)$/.exec(rest);
  // ‘빼’와 ‘해’는 ‘따로’가 있을 때만 모으라는 말이다.
  if (!apart && (rest === text || (/(?:빼|빼기|해|둬|두기)$/.test(text) && !/정리해$|분류해$|분리해$/.test(text)))) return null;
  const what = apart ? apart[1]! : rest;
  const all = strip(what, OBJECT) ?? what;
  if (isFiller(all) || !isName(all)) return null;
  const list = things(all);
  const isOne = list.length > 1 && (apart ? /같이|함께|한/.test(apart[2]!) : /합쳐$/.test(text));
  return collected(all, isOne ? list.join(', ') : undefined);
}

const HEAR = [scoped, ruled, dated, gapped, divided, foldered, moved, left, gathered, swapped, dropped];

function clause(text: string): Heard | null {
  const plain = plainly(text);
  if (!plain) return null;
  if (RESET.test(plain)) return found({ reset: true });
  for (const one of HEAR) {
    const heard = one(plain);
    if (heard) return heard;
    // ‘영수증을 종류별로’처럼 나누는 말은 알아도 할 수 없는 부탁이면 다른 뜻으로 넘겨짚지 않는다.
    if (one === divided && SPLITS.some(([re]) => re.test(plain))) return null;
  }
  return null;
}

/** 이어서 부탁한 말. ‘영수증은 따로 모으고 사진은 월별로 나눠 줘’ */
const JOINTS: [RegExp, string][] = [[/모으고|모아 ?주고/, '모아'], [/나누고|나눠 ?주고/, '나눠'], [/바꾸고|바꿔 ?주고/, '바꿔'], [/넣고|넣어 ?주고/, '넣어'], [/옮기고|옮겨 ?주고/, '옮겨'], [/그대로 두고/, '그대로 둬'], [/붙이고|붙여 ?주고/, '붙여'], [/하고(?= )/, '해']];

/** 적은 말에서 부탁을 알아듣는다. 하나라도 모르는 말이 있으면 null */
export function hear(text: string, now = new Date()): Heard | null {
  const year = now.getFullYear();
  // 언제 다시 셈해도 같은 뜻이도록 ‘작년’은 그해로 적어 둔다.
  const said = text.replace(/작년|지난해/g, `${year - 1}년`).replace(/올해|금년/g, `${year}년`)
    .replace(/(?:지난|저번) ?달/g, () => {
      const month = new Date(year, now.getMonth() - 1, 1);
      return `${month.getFullYear()}년 ${month.getMonth() + 1}월`;
    }).replace(/이번 ?달/g, `${year}년 ${now.getMonth() + 1}월`);
  let parts = said;
  for (const [re, to] of JOINTS) parts = parts.replace(new RegExp(`(?:${re.source}),?(?=\\s*\\S)`, 'g'), `${to}\n`);
  // 쉼표는 ‘영수증, 계약서’처럼 이름을 잇기도 한다. 나눈 것이 모두 부탁일 때만 나눈다.
  for (const mark of [/\n|;|,/, /\n|;/]) {
    const list = parts.split(mark).map((part) => part.trim()).filter(Boolean);
    const all = list.length > 1 ? list.map(clause) : [];
    if (all.length && all.every((one) => one !== null)) {
      return found({
        asks: all.flatMap(({ asks }) => asks), reset: all.some(({ reset }) => reset),
        set: all.reduce<Setting>((sum, { set }) => ({
          ...sum, ...set, ...(sum.style || set.style ? { style: { ...sum.style, ...set.style } } : {}), ...(sum.off || set.off ? { off: [...new Set([...(sum.off ?? []), ...(set.off ?? [])])] } : {}),
          ...(sum.on || set.on ? { on: [...new Set([...(sum.on ?? []), ...(set.on ?? [])])] } : {}),
        }), {}),
      });
    }
  }
  return clause(said);
}

// ── 알아들은 뜻을 적기 ────────────────────────────────────────

/** 부탁 하나를 짧게. 줄로 남을 때도 이렇게 적는다. */
export function sayAsk(ask: Ask): string {
  switch (ask.kind) {
    case 'swap': return ask.to ? `${quoted(ask.from, object)} ${quoted(ask.to, toward)}` : `이름에서 ‘${ask.from}’ 빼기`;
    case 'collect': return `${quoted(ask.what, topic)} ‘${ask.folder}’ 폴더로${ask.by ? `, ${ask.by === 'month' ? '달' : '해'}마다 나눠` : ''}`;
    case 'leave': return `${quoted(ask.what, topic)} 그대로`;
    case 'folder': return ask.to ? `‘${ask.from}’ 폴더를 ${quoted(ask.to, toward)}` : `‘${ask.from}’ 폴더는 만들지 않기`;
  }
}

export const SPLIT_SAYS: Record<Split, string> = { auto: '추천대로 나누기', kind: '종류별로 나누기', date: '날짜별로 나누기', month: '달마다 나누기', year: '해마다 나누기', keep: '폴더로 나누지 않기' };
export const SCOPE_SAYS: Record<Scope, string> = { here: '흩어진 파일만', names: '하위 폴더에 든 파일의 이름까지', all: '하위 폴더에 든 것도 꺼내서 다시 나누기' };
export const SHAPE_SAYS: Record<Style['shape'], string> = { dash: '2026-12-03', plain: '20261203', short: '261203', dot: '2026.12.03', korean: '2026년 12월 3일' };
const GAP_SAYS: Record<Style['gap'], string> = { ' ': '띄어쓰기로', _: '밑줄(_)로', '-': '붙임표(-)로' };
/** 규칙마다 무엇을 고치는지. 하나씩 끄는 곳에 적는다. */
export const RULE_SAYS: Record<Rule, string> = {
  date: '날짜 모양', gap: '띄어쓰기', version: '최종과 수정본', copy: '복사본 표시', camera: '사진과 캡처 이름', title: '뜻 없는 이름', mend: '깨진 글자', same: '똑같은 파일', empty: '빈 폴더', nested: '겹친 폴더', vague: '뜻 없는 폴더 이름',
};

/** 알아들은 뜻. 치는 동안 보여 준다. */
export function sayHeard({ asks, set, reset }: Heard): string[] {
  const rules = (list: Rule[], what: string) => `${list.length === NAMING.length ? '파일 이름' : list.map((rule) => `‘${RULE_SAYS[rule]}’`).join(', ')} ${what}`;
  return [
    ...(reset ? ['고친 것을 모두 거두고 처음 추천으로'] : []), ...asks.map(sayAsk),
    ...(set.split ? [SPLIT_SAYS[set.split]] : []), ...(set.scope ? [SCOPE_SAYS[set.scope]] : []),
    ...(set.style?.shape ? [`날짜는 ${quoted(SHAPE_SAYS[set.style.shape], toward)}`] : []), ...(set.style?.place ? [`날짜는 이름 ${set.style.place === 'front' ? '앞' : '뒤'}에`] : []),
    ...(set.style?.gap ? [`낱말 사이는 ${GAP_SAYS[set.style.gap]}`] : []), ...(set.stamp === undefined ? [] : [set.stamp ? '날짜가 없는 이름에도 날짜 붙이기' : '날짜가 없는 이름은 그대로']),
    ...(set.off ? [rules(set.off, '그대로 두기')] : []), ...(set.on ? [rules(set.on, '고치기')] : []),
  ];
}

const same = (a: Ask, b: Ask) => JSON.stringify(a) === JSON.stringify(b);

/** 알아들은 것을 바라는 것에 더한다. 같은 것을 두고 다르게 부탁하면 나중 것을 따른다. */
export function grant(wish: Wish, { asks, set, reset }: Heard, first: Wish): Wish {
  const from = reset ? first : wish;
  const subjectOf = (ask: Ask) => (ask.kind === 'swap' || ask.kind === 'folder' ? `${ask.kind} ${ask.from}` : ask.what);
  const kept = from.asks.filter((old) => !asks.some((ask) => same(ask, old) || subjectOf(ask) === subjectOf(old)));
  const off = new Set([...from.off, ...(set.off ?? [])]);
  for (const rule of set.on ?? []) off.delete(rule);
  return {
    ...from, asks: [...kept, ...asks], off: [...off], split: set.split ?? from.split, scope: set.scope ?? from.scope, stamp: set.stamp ?? from.stamp, style: { ...from.style, ...set.style },
  };
}

/** 할 수 있는 말의 본보기 */
export const EXAMPLES = ['영수증은 따로 모아 줘', '월별로 나눠 줘', '회의를 미팅으로 바꿔 줘', '엑셀은 그대로 둬', '날짜는 뒤에 붙여 줘', '밑줄 말고 띄어쓰기로', '하위 폴더까지 맞춰 줘'];
