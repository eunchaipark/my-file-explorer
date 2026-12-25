import { describe, expect, it } from 'vitest';
import { findNamed, fitness, isPath, type Findable } from './jump';

const item = (name: string, more: Partial<Findable> = {}): Findable => ({ name, also: [], over: [], count: 0, ...more });
const names = (items: Findable[], text: string) => findNamed(items, text).map(({ name }) => name);
const fits = (name: string, text: string) => fitness(name, text) !== null;

describe('이름에 맞는지', () => {
  it('초성만 쳐도, 글자와 섞어 쳐도, 덜 친 글자로도 찾는다', () => {
    for (const typed of ['ㄷㅇㄹㄷ', 'ㄷㅇ', '다운', '다우', '당', '다ㅇㄹㄷ', '다운ㄹㄷ', '다운로ㄷ', 'ㄷ운로드', '다운로드']) {
      expect(fits('다운로드', typed), typed).toBe(true);
    }
    for (const typed of ['ㄷㄹ', 'ㄷㅇㄷ', '다로', '디운', 'ㅏ', '다운로드를']) expect(fits('다운로드', typed), typed).toBe(false);
  });

  it('겹받침으로 묶여 들어온 초성과, 받침으로 붙은 다음 글자의 초성을 푼다', () => {
    // ㄱ과 ㅅ을 이어서 치면 입력기가 ㄳ 하나로 묶고, ‘사’에 이어 ㅈ을 치면 ‘샂’이 된다.
    expect(fits('감사 인사', 'ㄳ')).toBe(true);
    expect(fits('사진 원본', '샂ㅇㅂ')).toBe(true);
    expect(fits('가위', '강')).toBe(true);
  });

  it('띄어쓰기와 줄표를 빼거나 다르게 쳐도 똑같이 맞는다', () => {
    expect(fitness('홈페이지 리뉴얼', '홈페이지리뉴얼')).toBe(fitness('홈페이지 리뉴얼', '홈페이지 리뉴얼'));
    expect(fitness('my-file-explorer', 'my file')).toBe(fitness('my-file-explorer', 'my-file'));
    expect(fitness('보기: 트리', '보기 트리')).toBe(fitness('보기', '보기'));
    expect(fits('홈페이지 리뉴얼', 'ㅎㅍㅇㅈㄹㄴㅇ')).toBe(true);
    expect(fits('홈페이지 리뉴얼', '홈페이지리')).toBe(true);
    expect(fits('사진 원본', 'ㅅㅈ ㅇㅂ')).toBe(true);
    // 다른 기호는 이름의 일부다.
    expect([fits('C++ 강의', 'c+'), fits('C# 강의', 'c+'), fits('C# 강의', 'c#')]).toEqual([true, false, true]);
    expect(fits('사진', '- .')).toBe(false);
  });

  it('영어는 낱말의 첫 글자로도 찾고, 낱말 가운데부터 건너뛰지는 않는다', () => {
    for (const typed of ['mfe', 'me', 'my', 'fileex', 'myex', 'MFE', 'explorer', 'plor']) expect(fits('my-file-explorer', typed), typed).toBe(true);
    for (const typed of ['mle', 'yfe', 'mfx', 'ief', 'mef']) expect(fits('my-file-explorer', typed), typed).toBe(false);
    expect(fits('budgetApp2026', 'ba2')).toBe(true);
    expect(fits('VSCode 설정', 'vsㅅㅈ')).toBe(true);
  });

  it('macOS에서 온 풀린 이름도 같은 이름이다', () => {
    expect(fitness('사진'.normalize('NFD'), '사진')).toBe(fitness('사진', '사진'));
    expect(fits('사진'.normalize('NFD'), 'ㅅㅈ')).toBe(true);
  });

  it('한 글자는 낱말의 처음에서만 찾는다', () => {
    expect(fits('사진 원본', 'ㅇ')).toBe(true);
    expect(fits('사진 원본', 'ㅈ')).toBe(false);
    expect(fits('Downloads', 'o')).toBe(false);
  });

  it('같은 글자가 끝없이 되풀이되는 이름도 바로 판단한다', () => {
    const start = performance.now();
    expect(fits('aaaa '.repeat(50), `${'a'.repeat(60)}b`)).toBe(false);
    expect(fits('가'.repeat(250), `${'ㄱ'.repeat(60)}ㄴ`)).toBe(false);
    // 모든 짝을 하나씩 맞춰 보면 끝나지 않는다. 다른 일로 바쁜 컴퓨터에서도 실패하지 않게 넉넉히 잡는다.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('차례', () => {
  it('똑같은 이름, 앞에서부터 맞는 것, 낱말의 처음, 가운데 순서로 놓는다', () => {
    const items = ['내 새자료', '이번 자료', 'ㅈㄹ', '자료', '자료실', '자리'].map((name) => item(name));
    expect(names(items, '자료')).toEqual(['자료', '자료실', '이번 자료', '내 새자료']);
    expect(names(items, 'ㅈㄹ')).toEqual(['ㅈㄹ', '자료', '자료실', '자리', '이번 자료', '내 새자료']);
  });

  it('비슷하게 맞으면 자주 여는 것이 먼저지만, 이름을 다 치면 그것이 맨 위다', () => {
    const items = [item('설문'), item('설계', { count: 40 }), item('설정'), item('설정 파일', { count: 500 })];
    expect(names(items, '설')).toEqual(['설계', '설정 파일', '설문', '설정']);
    expect(names(items, '설정')).toEqual(['설정', '설정 파일']);
  });

  it('진짜 폴더 이름으로도 찾고, 보이는 이름이 맞는 것을 먼저 놓는다', () => {
    const items = [item('문서', { also: ['Documents'] }), item('docs')];
    expect(names(items, 'doc')).toEqual(['docs', '문서']);
  });

  it('띄어 적은 낱말은 모두 맞아야 하고, 들어 있는 곳의 이름으로도 고른다', () => {
    const items = [
      item('원본', { over: ['사진'] }), item('원본', { over: ['영상'] }), item('사진 원본'), item('사진'), item('제주', { over: ['사진', '원본'] }),
    ];
    // 들어 있는 곳의 이름만 맞는 ‘제주’는 고르지 않는다.
    expect(findNamed(items, '사진 원본')).toEqual([items[2], items[0]]);
    expect(findNamed(items, 'ㅅㅈ ㅇㅂ')).toEqual([items[2], items[0]]);
    expect(findNamed(items, '원본 사진')).toEqual([items[2], items[0]]);
  });
});

it('옮길 폴더는 옮긴다는 말까지 쳐야 나온다', () => {
  const items = [item('사진'), item('이동: 사진', { verb: '이동' }), item('이동: 동영상', { verb: '이동' }), item('정렬: 이름')];
  expect(names(items, '사진')).toEqual(['사진']);
  expect(names(items, '이름')).toEqual(['정렬: 이름']);
  for (const typed of ['이동 사진', '사진 이동', 'ㅇㄷ ㅅㅈ', 'ㅇㄷㅅㅈ']) expect(names(items, typed), typed).toEqual(['이동: 사진']);
  expect(names(items, '이동')).toEqual(['이동: 사진', '이동: 동영상']);
});

it('경로를 적는 중인지 알아본다', () => {
  for (const text of ['C:', 'c:\\Users', '\\\\NAS\\사진', '/home', '~', '%APPDATA%', 'Projects\\블로그', 'https://example.com']) expect(isPath(text), text).toBe(true);
  for (const text of ['다운로드', 'a/b 비교', '사진 원본', '50% 할인']) expect(isPath(text), text).toBe(false);
});
