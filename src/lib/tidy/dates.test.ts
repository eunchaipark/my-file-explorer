import { expect, test } from 'vitest';
import { dayIn, findDay, writeDay, type Found } from './dates';

const near = new Date(2026, 11, 20, 9, 30).getTime();
const read = (name: string, at = near) => {
  const found = findDay(name, at);
  if (!found || found === 'many') return found;
  const { year, month, day, time, turn, from, to } = found;
  const rest = `${name.slice(0, from)}|${name.slice(to)}`;
  return `${writeDay({ year, month, day }, 'dash')}${time ? ` ${time}` : ''}${turn ? `-${turn}` : ''} ${rest}`;
};

test('사람마다 다르게 적은 날짜를 모두 알아듣는다', () => {
  const same = [
    '2026-12-03', '20261203', '2026.12.03', '2026_12_03', '2026.12.3', '2026. 12. 3.', '2026년 12월 3일', '2026년12월3일',
    '26년 12월 3일', '26.12.03', '26-12-03', '261203', 'Dec 3, 2026', '3 Dec 2026', '03Dec2026', 'December 3rd 2026',
  ];
  for (const text of same) {
    expect(read(`${text} 회의록`), text).toBe('2026-12-03 | 회의록');
    expect(read(`회의록_${text}`), text).toBe('2026-12-03 회의록_|');
  }
  expect(read('2026년 12월 3일(목) 회의')).toBe('2026-12-03 | 회의');
  expect(read('2026년 12월 3일자 공문')).toBe('2026-12-03 | 공문');
  expect(read('회의록20261203')).toBe('2026-12-03 회의록|');
});

test('달까지만 적은 것과 연도가 빠진 것은 고친 때를 보고 채운다', () => {
  expect(read('2026년 12월 급여명세서')).toBe('2026-12 | 급여명세서');
  expect(read('2026년 12월분 급여명세서')).toBe('2026-12 | 급여명세서');
  expect(read('가계부 2026-11')).toBe('2026-11 가계부 |');
  expect(read('가계부202611')).toBe('2026-11 가계부|');
  expect(read('2026-11-가계부')).toBe('2026-11 |-가계부');
  // 뒤의 숫자는 날이 아니다.
  expect(read('2026-11_3학년 명단')).toBe('2026-11 |_3학년 명단');
  expect(read('2026-11-3학년 명단')).toBe('2026-11 |-3학년 명단');
  expect(read('12월 3일 회의')).toBe('2026-12-03 | 회의');
  expect(read('12월 회의')).toBe('2026-12 | 회의');
  expect(read('1월 계획')).toBe('2027-01 | 계획');
  expect(read('12월 결산', new Date(2027, 0, 4).getTime())).toBe('2026-12 | 결산');
  expect(read('3월 3일 회의')).toBe('2026-03-03 | 회의');
  expect(read('회의록_1203')).toBe('2026-12-03 회의록_|');
  expect(read('회의록 12.03')).toBe(null);
  expect(read('회의록 12.18')).toBe('2026-12-18 회의록 |');
});

test('날짜가 아닌 숫자는 날짜로 읽지 않는다', () => {
  const names = [
    'IMG_1234', 'DSC01234', '010-1234-5678', '견적 1,200,000원', 'v1.2.3', 'COVID-19', '101동 1203호', '회의록_0402', '2026', '2026학년도 1학기',
    '3일차 자료', '주민 990101-1234567', '1억 2천', '잡지 2026년 12월호', '20261399', '계좌 110123456789', '99-88-77', '보고서 3.5',
  ];
  for (const name of names) expect(read(name), name).toBe(null);
  // 고친 때에서 스무 해 넘게 떨어진 여섯 글자는 번호로 본다.
  expect(read('문서 991203')).toBe(null);
});

test('기간처럼 날짜가 둘이면 어느 것인지 고르지 않는다', () => {
  for (const name of ['2026-12-01~2026-12-05 출장', '12월 1일~5일 일정', '20261201_20261205 정산', '2026년 1월~3월 매출']) {
    expect(read(name), name).toBe('many');
  }
});

test('날짜에 이어 적힌 시각까지 읽는다', () => {
  const same = [
    '20261203_142233', '2026-12-03 142233', '2026-12-03 14-22-33', '2026-12-03_14.22.33', '2026-12-03-14-22-33', '20261203142233',
    '2026-12-03 at 14.22.33', '20261203_142233512', '2026-12-03 오후 2.22.33', '2026-12-03 2.22.33',
  ];
  for (const text of same.slice(0, 9)) expect(read(text), text).toBe('2026-12-03 142233 |');
  expect(read(same[9]!)).toBe('2026-12-03 | 2.22.33');
  expect(read('2026-12-03 142233-2 카톡')).toBe('2026-12-03 142233-2 | 카톡');
  expect(read('2026-12-03 오전 12.05.09')).toBe('2026-12-03 000509 |');
  expect(read('음성 261203_142233')).toBe('2026-12-03 142233 음성 |');
  expect(read('20261203_1430 회의')).toBe('2026-12-03 |_1430 회의');
});

test('고른 모양으로 적고, 적은 것은 다시 그대로 읽힌다', () => {
  const day = { year: 2026, month: 12, day: 3 };
  expect((['dash', 'plain', 'short', 'dot', 'korean'] as const).map((shape) => writeDay(day, shape)))
    .toEqual(['2026-12-03', '20261203', '261203', '2026.12.03', '2026년 12월 3일']);
  expect((['dash', 'plain', 'short', 'dot', 'korean'] as const).map((shape) => writeDay({ year: 2026, month: 12 }, shape)))
    .toEqual(['2026-12', '202612', '2026-12', '2026.12', '2026년 12월']);
  for (const shape of ['dash', 'plain', 'short', 'dot', 'korean'] as const) {
    const found = findDay(`${writeDay(day, shape)} 회의록`, near) as Found;
    expect([found.year, found.month, found.day, found.shape]).toEqual([2026, 12, 3, shape]);
  }
  expect(dayIn('2024-05-03T14:13:20')).toEqual({ year: 2024, month: 5, day: 3, time: '141320' });
  expect(dayIn('')).toBe(null);
});
