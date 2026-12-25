/** 무엇끼리 모을지 정하는 말. 파일의 종류, 문서의 쓰임, 이름에 되풀이되는 말 */

import { kindOf } from '../kinds';
import { extOf } from '../paths';

/** 견줄 때 쓰는 글자. 띄어쓰기와 대소문자는 가리지 않는다. */
export const keyOf = (text: string) => text.normalize('NFC').toLowerCase().replace(/[\s_\-.,()[\]&+~]+/g, '');

// ── 종류 ──────────────────────────────────────────────────────

export type Group = 'image' | 'capture' | 'video' | 'music' | 'document' | 'archive' | 'setup' | 'font' | 'design';

const BY_KIND: Record<string, Group> = {
  이미지: 'image', 동영상: 'video', 음악: 'music', '압축 파일': 'archive', '실행 파일': 'setup', 'Android 앱': 'setup', '디스크 이미지': 'setup',
  글꼴: 'font', '디자인 파일': 'design',
};
/** 미리 볼 수는 없어도 무엇인지 아는 것 */
const MORE: [Group, string][] = [
  ['image', 'cr2 cr3 nef arw dng raf orf rw2 pef srw'], ['document', 'epub mobi azw3 eml msg hwt nxl xps djvu'], ['music', 'amr mid midi 3ga'], ['video', '3gp ts mts m2ts flv'],
  ['design', 'dwg dxf rvt skp 3dm stl step stp blend c4d max prproj aep clip procreate xd psb cdr'],
];
const BY_EXT = new Map(MORE.flatMap(([group, exts]) => exts.split(' ').map((ext) => [ext, group] as const)));

export function groupOf(name: string): Group | null {
  const kind = kindOf({ name, isDir: false });
  return BY_EXT.get(extOf(name)) ?? BY_KIND[kind.label] ?? (kind.group === 'document' ? 'document' : null);
}

/** 맨 앞이 새로 만들 때의 이름이다. 나머지는 이미 있는 폴더를 알아보는 데만 쓴다. */
const FOLDERS: Record<Group, string> = {
  image: '사진|이미지|그림|사진첩|앨범|사진들|카메라|갤러리|photo|photos|picture|pictures|image|images|img|pics|camera|gallery',
  capture: '화면 캡처|캡처|캡쳐|화면 캡쳐|스크린샷|캡처 이미지|screenshot|screenshots|capture|captures',
  video: '동영상|영상|비디오|영화|video|videos|movie|movies',
  music: '음악|노래|녹음|음성|소리|music|audio|sound|sounds|song|songs|recordings',
  document: '문서|서류|문서들|document|documents|doc|docs|office',
  archive: '압축 파일|압축|zip|archive|archives',
  setup: '설치 파일|프로그램|설치|설치 프로그램|앱|setup|install|installer|installers|program|programs|software|app|apps',
  font: '글꼴|폰트|font|fonts',
  design: '디자인|도면|design|designs',
};
const GROUPS = Object.keys(FOLDERS) as Group[];
const BY_FOLDER = new Map(GROUPS.flatMap((group) => FOLDERS[group].split('|').map((name) => [keyOf(name), group] as const)));

/** 이 이름의 폴더에 모으는 종류. ‘사진’과 ‘이미지’, ‘Photos’는 같은 뜻이다. */
export const groupOfFolder = (label: string): Group | null => BY_FOLDER.get(keyOf(label)) ?? null;

/** 새로 만들 폴더의 이름. 든 것을 보고 더 맞는 말을 고른다. */
export function groupName(group: Group, names: string[]): string {
  const most = (re: RegExp) => names.filter((name) => re.test(name)).length * 2 >= names.length;
  if (group === 'image' && !most(/\.(jpe?g|hei[cf]|cr[23]|nef|arw|dng|raf|orf|rw2|pef|srw)$|kakaotalk|카톡/i)) return '이미지';
  if (group === 'music' && most(/녹음|통화|음성|voice|record|memo|\.(amr|3ga)$/i)) return '녹음';
  if (group === 'design' && most(/\.(dwg|dxf|rvt)$/i)) return '도면';
  return FOLDERS[group].split('|')[0]!;
}

// ── 문서의 쓰임 ───────────────────────────────────────────────

/** `=`이 붙은 말은 낱말이 통째로 같고, `$`가 붙은 말은 낱말의 끝에 있어야 한다. */
const USES: [name: string, words: string][] = [
  ['급여와 세금', '급여명세서 급여대장 급여 월급 연말정산 원천징수'],
  ['영수증과 청구서', '영수증 세금계산서 계산서 거래명세서 거래명세표 매출전표 전표 청구서 고지서 납부서 이용내역 결제내역 사용내역 =invoice =receipt =bill'],
  ['계약과 견적', '계약서 견적서 계약 견적 발주서 약정서 협약서 합의서 =contract =agreement =quotation =quote =estimate =nda'],
  ['증명서', '증명서 증명원 등본 초본 자격증 수료증 확인서 인감 신분증 여권 통장사본 등록증 =certificate'],
  ['이력서', '이력서 자기소개서 자소서 경력기술서 포트폴리오 =resume =cv =portfolio'],
  ['회의', '회의록 회의 미팅 =minutes =meeting'],
  ['보고서', '보고서 리포트 보고$ =report'],
  ['기획과 발표', '기획서 기획안 제안서 제안$ 발표 =proposal =presentation =pitch'],
  ['수업과 과제', '강의 과제 수업 레포트 중간고사 기말고사 모의고사 기출 시험 =lecture =homework =assignment =exam =quiz'],
  ['여행', '여행 항공권 탑승권 호텔 숙소 =itinerary =eticket'],
  ['병원과 보험', '진료 처방전 진단서 보험 실비 병원'],
  ['설명서', '설명서 매뉴얼 메뉴얼 사용법 가이드 =manual =guide'],
  ['양식', '템플릿 양식$ 서식$ =template =form'],
];

export interface Use {
  /** 쓰임의 이름. 여러 말이 섞여 있을 때 쓴다. */
  name: string;
  /** 실제로 적힌 말. 영어로 적었으면 빈 글자다. */
  word: string;
}

const USE_BY_WORD = new Map(USES.flatMap(([name, words]) => words.split(' ').map((word) => [word.replace(/[=$]/, ''), name] as const)));
const USE_IN = new RegExp(USES.flatMap(([, words]) => words.split(' ')).filter((word) => !word.startsWith('=')).sort((a, b) => b.length - a.length).join('|'), 'g');

/** 우리말은 뒤에 오는 낱말이 무엇인지를 말해 준다. ‘여행 보험 계약서’는 계약서다. */
export function useOf(words: string[]): Use | null {
  for (const word of words.toReversed()) {
    const found = word.match(USE_IN)?.at(-1);
    if (found) return { name: USE_BY_WORD.get(found)!, word: found };
    const english = USE_BY_WORD.get(word) ?? USE_BY_WORD.get(word.replace(/s$/, ''));
    if (english && /^[a-z]+$/.test(word)) return { name: english, word: '' };
  }
  return null;
}

/** 열에 일곱이 같은 말을 쓰면 그 말로, 아니면 쓰임의 이름으로 부른다. */
export function useName(uses: Use[]): string {
  const counts = new Map<string, number>();
  for (const { word } of uses) counts.set(word, (counts.get(word) ?? 0) + 1);
  const [word, most] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
  return word && most / uses.length >= 0.7 ? word : uses[0]!.name;
}

/** 폴더 이름에서 뜻을 더하지 않는 말 */
const FILLER = new Set('모음 자료 파일 파일들 관련 서류 목록 및 과 와 보관 보관함 정리 폴더 files file and the of my 내 나의 우리'.split(' '));

/** 폴더의 이름이 문서의 쓰임만 말하고 있으면 그 쓰임. ‘카페 하루 계약서’처럼 다른 말이 있으면 null */
export function useOfFolder(words: string[]): string | null {
  const names = new Set<string>();
  for (const word of words) {
    const bare = word.replace(/(?<=[가-힣]{2})[과와들]$/, '');
    const use = useOf([bare]);
    if (use && (use.word === bare || !use.word)) names.add(use.name);
    else if (!FILLER.has(word) && !/^\d+년?$/.test(word)) return null;
  }
  return names.size === 1 ? [...names][0]! : null;
}

// ── 뜻 없는 폴더 이름 ─────────────────────────────────────────

const VAGUE = new Set(`새폴더 새로만든폴더 newfolder untitledfolder 제목없는폴더 이름없는폴더 기타 기타등등 잡동사니 임시 임시폴더 정리 정리전 미분류 분류전 옮길것 temp tmp test 테스트
  misc etc other others stuff unsorted 다운로드 download downloads 백업 backup 바탕화면 바탕화면정리 desktop`.trim().split(/\s+/));

/** 무엇이 들었는지 말해 주지 않는 이름. ‘새 폴더 (2)’, ‘ㅇㅇ’, ‘1’ */
export function isVague(name: string): boolean {
  const key = keyOf(name).replace(/(?<=\D)\d+$/, '');
  return VAGUE.has(key) || /^[ㄱ-ㅎㅏ-ㅣ]+$/.test(key) || /^([a-z])\1*$/.test(key) || /^\d{1,2}$/.test(key) || /^(asdf|qwer|zxcv)/.test(key);
}

/** 이름만으로 지어 준 폴더. 뜻 없는 이름이라도 사람이 정한 자리인 ‘백업’과 ‘기타’는 바꾸지 않는다. */
export const isUnnamed = (name: string) => isVague(name) && /^(새|new|untitled|제목|이름|[ㄱ-ㅎㅏ-ㅣ]|([a-z])\2*$|\d{1,2}$|asdf|qwer|zxcv)/.test(keyOf(name).replace(/(?<=\D)\d+$/, ''));

// ── 되풀이되는 말 ─────────────────────────────────────────────

/** 여러 이름에 흔히 들어가지만 무엇에 관한 것인지는 말해 주지 않는 말 */
const COMMON = new Set(`
  파일 문서 자료 자료집 목록 리스트 정리 정리본 내용 안내 안내문 공지 공지사항 모음 원본 사본 복사본 한글 영문 국문 버전 최신 전체 신규 기타 공유 공유용 제출 제출용 인쇄 인쇄용 출력 출력용
  배포 배포용 발송 발송용 첨부 첨부파일 첨부용 작성 작성중 작업 작업중 확인 확인용 완료 진행 진행중 오늘 어제 이번 다음 지난 우리 나의 내 제 새 첫 관련 관련자료 참고 참고용 참고자료 사용 신청 및 위한 대한 등
  상반기 하반기 주간 월간 연간 일정 일정표 계획 계획서 결과 현황 요약 요약본 이름 번호 날짜 사진 이미지 그림 동영상 영상 음악 노래 녹음 캡처 화면 스크린샷 스캔 압축 설치 프로그램
  the a an of for and to in on with by from my our new old copy file files doc docs document documents page pages image images img photo photos picture video videos audio music scan
  www http https com net org kr co html pdf hwp docx xlsx pptx jpg jpeg png gif zip mp mp3 mp4 setup install installer windows win win32 win64 mac macos linux x64 x86 amd64 arm64 kor eng ko en
  version ver final latest release beta update list data info test sample report export download`.trim().split(/\s+/));

export const isCommon = (word: string) => COMMON.has(word) || word.length < 2 || !/[a-z가-힣]{2}/.test(word) || /^\d+(년|월|일|시|분|차|회|강|주차|학년|학기|분기)/.test(word);

/** 모을 파일 하나. `words`는 소문자로 바꾼 낱말이다. */
export interface Named {
  words: string[];
  use: Use | null;
  /** 같은 문서의 여러 판이면 같다. */
  paper: string;
}

/** 이 말이 든 이름인지. 우리말은 붙여 쓰기도 하고(‘카페하루메뉴’) 뒤에 조사가 붙기도 한다. */
export function speaksOf({ words }: Pick<Named, 'words'>, parts: string[]): boolean {
  const has = (part: string) => words.some((word) => word === part || (/[가-힣]{2}/.test(part) && word.startsWith(part)) || (part.length > 2 && /[가-힣]/.test(part) && word.includes(part)));
  return parts.every(has) || (parts.length > 1 && has(parts.join(''))) || (parts.length === 1 && parts[0]!.length > 2 && words.join('').includes(parts[0]!) && /[가-힣]/.test(parts[0]!));
}

export interface Topic<T> {
  /** 다시 셈해도 같은 폴더인지 알아보는 열쇠 */
  key: string;
  /** 쓰임이 아니면 소문자다. 이름에 적힌 모양은 `spelledIn`으로 되돌린다. */
  name: string;
  members: T[];
  use: boolean;
}

/** 쓰임이면서, 앞말과 이어지면 무엇에 관한 것인지가 되는 말. ‘제주’보다 ‘제주 여행’이 또렷하다. */
const EVENTS = new Set(['여행']);

/** ‘하루카페견적서’에서 문서의 쓰임을 뗀 ‘하루카페’ */
function subjectOf(word: string): string {
  const use = useOf([word]);
  return use ? word.slice(0, use.word ? word.lastIndexOf(use.word) : 0) : word;
}

/** 이름 하나에서 폴더가 될 만한 말들. 값은 띄어 쓴 모양과 낱말의 수다. 낱말의 앞부분만 자른 것은 0이다. */
function phrases({ words }: Pick<Named, 'words'>, own: Set<string>): Map<string, [string, number]> {
  const found = new Map<string, [string, number]>();
  words.forEach((_, from) => {
    const span: string[] = [];
    for (const word of words.slice(from, from + 3)) {
      const subject = span.length && EVENTS.has(word) ? word : subjectOf(word);
      span.push(subject);
      // ‘새 학기’의 ‘새’처럼 홀로는 뜻이 없어도 뒤의 말과 이어지면 된다.
      const plain = !isCommon(subject);
      if (own.has(subject) || (!plain && !/^[가-힣a-z]{1,2}$/.test(subject))) break;
      if (plain) found.set(span.join(''), [span.join(' '), span.length]);
      if (subject !== word) break;
    }
    // ‘하루카페메뉴’와 ‘하루카페로고’에서 ‘하루카페’를 찾는다.
    const [first] = span;
    if (!/^[가-힣]{4,}$/.test(first!) || isCommon(first!) || own.has(first!)) return;
    for (let size = 2; size < first!.length; size += 1) {
      const start = first!.slice(0, size);
      if (!found.has(start)) found.set(start, [start, 0]);
    }
  });
  return found;
}

/** 이름들에 가장 많이 적힌 모양. `project alpha`를 ‘Project Alpha’로, `summer camp`를 ‘summer-camp’로 되돌린다. */
export function spelledIn(words: string, names: string[]): string {
  if (!/[a-z]/.test(words)) return words;
  const re = new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '[\\s_-]*'), 'i');
  const counts = new Map<string, number>();
  for (const name of names) {
    const found = re.exec(name)?.[0].replace(/[\s_]+/g, ' ');
    if (found) counts.set(found, (counts.get(found) ?? 0) + 1);
  }
  return [...counts].reduce((a, b) => (b[1] > a[1] ? b : a), [words, 0])[0];
}

/** 이름의 글을 받아, 띄어쓰기를 맞춘 글을 돌려준다. */
export type Spell = (text: string) => string;

const PART = /^[가-힣]{2,}$/;
const HANGUL = /[가-힣]+/g;
/** 앞말에 붙여 쓰는 것. ‘카페하루에서’는 ‘카페 하루에서’다. */
const CLINGS = /^(?:.$|에서|에게|으로|까지|부터|처럼|보다|마다|하고|이나|이랑|한테|들|님)/;

/** 띄어 쓴 말 하나. `joined`는 붙여 쓴 수이고, 뒤에 다른 말까지 붙인 것도 센다. */
interface Pair {
  a: string;
  b: string;
  apart: number;
  joined: number;
}

/** 띄어 쓰기도 하고 붙여 쓰기도 한 말들을 많이 쓴 쪽으로 맞추는 법. 섞어 쓴 말이 없으면 null. 숫자는 그 이름을 몇 번 쓴 것으로 칠지다. */
function mixedIn(names: readonly [name: string, weight: number][]): Spell | null {
  const pairs = new Map<string, Pair>();
  const words = new Map<string, number>();
  for (const [name, weight] of names) {
    let last = '';
    for (const word of name.split(' ')) {
      const part = PART.test(word) ? word : '';
      if (part) words.set(part, (words.get(part) ?? 0) + weight);
      if (part && last) {
        const pair = pairs.get(last + part);
        if (pair) pair.apart += weight;
        else pairs.set(last + part, { a: last, b: part, apart: weight, joined: 0 });
      }
      last = part;
    }
  }
  if (!pairs.size) return null;
  for (const [word, weight] of words) {
    for (let size = word.length; size > 3; size -= 1) {
      const pair = pairs.get(word.slice(0, size));
      if (pair) pair.joined += weight;
    }
  }
  // 이름마다 모든 법을 대 보면 파일이 많을 때 느리다. 이름에 든 말로 맞는 법을 찾아, 차례대로 그것만 쓴다.
  const [splits, joins] = [new Map<string, number>(), new Map<string, number>()];
  const rules = [...pairs].filter(([, { joined }]) => joined > 0).map(([key, { a, b, apart, joined }], at): Spell => {
    if (apart * 2 < joined) {
      joins.set(key, at);
      const re = new RegExp(`(?<![가-힣])${a}[\\s_-]+${b}(?![가-힣])`, 'g');
      return (text) => text.replace(re, key);
    }
    splits.set(key, at);
    const re = new RegExp(`(?<![가-힣])${key}([가-힣]*)`, 'g');
    return (text) => text.replace(re, (_, rest: string) => `${a} ${b}${rest && !CLINGS.test(rest) ? ' ' : ''}${rest}`);
  });
  if (!rules.length) return null;
  const nextIn = (text: string, after: number): number => {
    let next = rules.length;
    const see = (at: number | undefined) => at !== undefined && at > after && at < next && (next = at);
    let last = '';
    for (const word of text.match(HANGUL) ?? []) {
      for (let size = word.length; size > 3; size -= 1) see(splits.get(word.slice(0, size)));
      see(joins.get(last + word));
      last = word;
    }
    return next;
  };
  return (text) => {
    let out = text;
    for (let at = nextIn(out, -1); at < rules.length; at = nextIn(out, at)) out = rules[at]!(out);
    return out;
  };
}

/**
 * ‘카페 하루’와 ‘카페하루’가 섞여 있으면 많이 쓴 쪽으로 맞춘다. 띄어 쓴 이름이 알아보기 쉬워, 셋에 하나만 띄어 썼어도 그대로 따른다.
 * 사람이 지은 폴더 이름에 적혀 있으면 수와 상관없이 그대로 따른다.
 * ‘이 사진’과 ‘이사진’처럼 뜻이 달라지는 것이 있어, 두 글자가 넘는 말끼리만 본다. 이름들은 낱말 사이가 한 칸씩 띄어져 있어야 한다.
 */
export function spellOf(names: readonly string[], folders: readonly string[]): Spell {
  const rounds: Spell[] = [];
  let all: [string, number][] = [...names.map((name): [string, number] => [name, 1]), ...folders.map((name): [string, number] => [name, Infinity])];
  // 하나를 띄우고 나야 섞인 것이 보이기도 한다.
  for (let turn = 0; turn < 5; turn += 1) {
    const respell = mixedIn(all);
    if (!respell) break;
    rounds.push(respell);
    all = all.map(([name, weight]) => [respell(name), weight]);
  }
  if (!rounds.length) return (text) => text;
  const known = new Map<string, string>();
  return (text) => {
    let out = known.get(text);
    if (out === undefined) known.set(text, (out = rounds.reduce((now, respell) => respell(now), text)));
    return out;
  };
}

const SHARE = 0.7;

/** 거의 모두의 이름에 든 말. 뜻 없는 이름의 폴더에 이름을 지어 줄 때 쓴다. */
export function commonOf(items: Pick<Named, 'words'>[], own: Set<string>): string | null {
  const counts = new Map<string, [string, number]>();
  for (const item of items) for (const [key, [shape, parts]] of phrases(item, own)) if (parts) counts.set(key, [counts.get(key)?.[0] ?? shape, (counts.get(key)?.[1] ?? 0) + 1]);
  const most = [...counts.values()].filter(([, count]) => count >= 2 && count >= items.length * SHARE);
  return most.reduce<[string, number] | null>((best, one) => (!best || one[0].length > best[0].length ? one : best), null)?.[0] ?? null;
}

/** 같은 문서의 여러 판은 하나로 센다. 판이 셋이라고 폴더를 따로 만들지 않는다. */
interface Paper<T> {
  items: T[];
  found: Map<string, [string, number]>;
  use: Use | null;
}

function papersOf<T extends Named>(items: T[], own: Set<string>): Paper<T>[] {
  const papers = new Map<string, Paper<T>>();
  for (const item of items) {
    const paper = papers.get(item.paper);
    if (!paper) papers.set(item.paper, { items: [item], found: phrases(item, own), use: item.use });
    else {
      paper.items.push(item);
      // 띄어쓰기가 다르면 나뉘는 말도 다르다.
      for (const [key, value] of phrases(item, own)) if (!paper.found.get(key)?.[1]) paper.found.set(key, value);
    }
  }
  return [...papers.values()];
}

/**
 * 되풀이되는 말과 쓰임으로 모은다. 많이 되풀이되고 뜻이 또렷한 것부터 하나씩 고르고, 고른 파일은 빼고 다시 센다.
 * 거의 모두가 가진 말은 이 폴더 자체의 이야기라 나누는 데 쓰지 않는다. `others`는 함께 나누는 다른 파일의 수, `own`은 폴더 이름에 든 말이다.
 */
export function topicsOf<T extends Named>(items: T[], others: number, own: Set<string>, most: number): Topic<T>[] {
  const rest = new Set(papersOf(items, own));
  const all = rest.size + others;
  const counts = new Map<string, number>();
  const whole = new Set<string>();
  const uses = new Map<string, number>();
  const add = ({ found, use }: Paper<T>, by: 1 | -1) => {
    for (const [key, [, parts]] of found) {
      counts.set(key, (counts.get(key) ?? 0) + by);
      if (parts) whole.add(key);
    }
    if (use) uses.set(use.name, (uses.get(use.name) ?? 0) + by);
  };
  for (const paper of rest) add(paper, 1);

  const topics: Topic<T>[] = [];
  while (topics.length < most) {
    let [best, score, use] = ['', 0, false];
    for (const [key, count] of counts) {
      if (count < 3 || count > all * SHARE) continue;
      // 두 글자로 자른 앞부분은 우연히 같을 때가 많다. 어디선가 낱말로 쓰인 것만 믿는다.
      if (!whole.has(key) && key.length < 3) continue;
      // 같은 수면 문서의 쓰임보다 무엇에 관한 것인지로 모은다.
      const value = count * (whole.has(key) ? 1.1 : 1);
      if (value > score || (value === score && key.length > best.length)) [best, score, use] = [key, value, false];
    }
    for (const [name, count] of uses) if (count >= 2 && count <= all * SHARE && count > score) [best, score, use] = [name, count, true];
    if (!score) break;
    // 거의 늘 함께 나오는 말이 있으면 이어서 쓴다. ‘카페’보다 ‘카페 하루’가 또렷하다.
    for (let longer: string | null = use ? null : best; longer; longer && (best = longer)) {
      const [now, least] = [best, Math.max(3, counts.get(best)! * 0.6)];
      longer = null;
      for (const [key, count] of counts) {
        if (count < least || key.length <= now.length || !key.includes(now)) continue;
        if (!longer || count > counts.get(longer)! || (count === counts.get(longer) && key.length > longer.length)) longer = key;
      }
    }

    // 띄어 쓴 이름이 알아보기 쉽다. 셋에 하나만 띄어 썼어도 그대로 따른다.
    const shapes = new Map<string, number>();
    for (const { found } of rest) {
      const shape = use ? undefined : found.get(best)?.[0];
      if (shape) shapes.set(shape, (shapes.get(shape) ?? 0) + (shape.includes(' ') ? 2 : 1));
    }
    const shape = use ? best : [...shapes].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    const chosen = [...rest].filter((paper) => (use ? paper.use?.name === best : paper.found.has(best) || speaksOf(paper.items[0]!, shape.split(' '))));
    for (const paper of chosen) {
      add(paper, -1);
      rest.delete(paper);
    }
    const members = chosen.flatMap((paper) => paper.items);
    topics.push({ key: `${use ? 'use' : 'topic'}:${best}`, name: use ? useName(chosen.map((paper) => paper.use!)) : shape, members, use });
  }
  return topics;
}
