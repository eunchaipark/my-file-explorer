import { expect, test } from 'vitest';
import { writeDay } from './dates';
import { mend, readName, spaced, styleOf, without, writeName, PLAIN, fits } from './names';

const near = new Date(2026, 11, 20, 9, 30).getTime();
const read = (name: string) => readName(name, near);

test('깨진 이름을 바로잡는다', () => {
  expect(mend('영수증'.normalize('NFD'))).toBe('영수증');
  expect(mend('%EC%98%81%EC%88%98%EC%A6%9D')).toBe('영수증');
  expect(mend('%EC%98%81+%EC%88%98%EC%A6%9D')).toBe('영 수증');
  expect(mend('%BF%B5%BC%F6%C1%F5')).toBe('영수증');
  expect(mend('¿µ¼öÁõ')).toBe('영수증');
  expect(mend('ì˜\x81ìˆ˜ì¦\x9d')).toBe('영수증');
  expect(mend('견적\u00a0서\u200b')).toBe('견적 서');
  // 원래 그런 이름은 건드리지 않는다.
  for (const name of ['café', '100% 달성', 'Ü ber', '50%할인', '영수증']) expect(mend(name)).toBe(name);
  expect(read('%EC%98%81%EC%88%98%EC%A6%9D.pdf')).toMatchObject({ text: '영수증', ext: '.pdf', mended: true });
  expect(read('영수증.pdf').mended).toBe(false);
});

test('복사본 표시를 알아본다', () => {
  const tails = ['영수증 (1)', '영수증(12)', '영수증 - 복사본', '영수증 - 복사본 (2)', '영수증_복사본', '영수증의 사본', '영수증 - Copy (3)', '영수증 copy 2', '영수증 (1) (1)', '영수증 - 복사본 - 복사본'];
  for (const text of tails) {
    const { tail } = read(`${text}.pdf`);
    expect(text.slice(0, tail!.from), text).toBe('영수증');
  }
  expect(read('Copy of 영수증.pdf').tail).toMatchObject({ from: 0, to: 8 });
  for (const text of ['영수증 (2026)', '(1)', '시간표 (수정)', '복사본']) expect(read(`${text}.pdf`).tail, text).toBe(null);
});

test('판을 뜻하는 말을 차례대로 알아본다', () => {
  const ranks = (text: string) => read(`${text}.hwp`).marks.map(({ from, to, rank }) => [text.slice(from, to), rank] as const);
  const order = ['초안', '수정', '수정2', '완성본', '최종', '최종2', '최종수정', '진짜최종', '진짜진짜최종'].map((mark) => ranks(`보고서_${mark}`)[0]![1]);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(new Set(order).size).toBe(order.length);
  for (const text of ['보고서 최종', '보고서(최종)', '보고서최종', '보고서_final', '보고서-FINAL2', '최종 보고서', '보고서 수정본', '보고서 1차수정', '보고서 최종최종', '보고서최종최종', '보고서진짜최종']) {
    expect(ranks(text), text).toHaveLength(1);
    expect(read(`${text}.hwp`).words, text).toEqual(['보고서']);
  }
  // 낱말의 일부이면 판이 아니다.
  for (const text of ['최종보고서', '수정과 만들기', '완료보고', '재수정원', '일정']) expect(ranks(text), text).toEqual([]);
  expect(read('보고서 v3.hwp').version).toMatchObject({ number: 3, fine: false });
  expect(read('보고서_ver.12.hwp').version).toMatchObject({ number: 12 });
  expect(read('설계 v1.2.hwp').version).toMatchObject({ number: 1, fine: true });
  for (const text of ['dev3', 'v3x', 'TV 3대', 'level4']) expect(read(`${text}.hwp`).version, text).toBe(null);
});

test('카메라와 메신저, 화면 캡처가 지은 이름을 알아본다', () => {
  const made = (name: string) => {
    const { made: by, day } = read(name);
    return by && `${by.by}${by.label && ` ${by.label}`}${day ? ` ${writeDay(day, 'dash')} ${day.time ?? ''}` : ''}`.trim();
  };
  const at = '2026-12-03 142233';
  const cases: Record<string, string> = {
    'KakaoTalk_20261203_142233512.jpg': `chat 카톡 ${at}`,
    'KakaoTalk_20261203_142233512_01.jpg': `chat 카톡 ${at}`,
    'KakaoTalk_Photo_2026-12-03-14-22-33 001.jpeg': `chat 카톡 ${at}`,
    'KakaoTalk_Video_2026-12-03-14-22-33.mp4': `chat 카톡 ${at}`,
    'WhatsApp Image 2026-12-03 at 14.22.33.jpeg': `chat 왓츠앱 ${at}`,
    'IMG-20261203-WA0001.jpg': 'chat 왓츠앱 2026-12-03',
    'photo_2026-12-03_14-22-33.jpg': `photo ${at}`,
    'IMG_20261203_142233.jpg': `photo ${at}`,
    'IMG_20261203_142233_1.jpg': `photo ${at}`,
    '20261203_142233.jpg': `photo ${at}`,
    '20261203_142233000_iOS.heic': `photo ${at}`,
    '20261203_142233_HDR.jpg': `photo ${at}`,
    'PXL_20261203_142233123.MP.jpg': `photo ${at}`,
    'VID_20261203_142233.mp4': `photo ${at}`,
    'IMG_1234.HEIC': 'photo', 'IMG_E1234.JPG': 'photo', '_MG_1234.JPG': 'photo', 'DSC01234.JPG': 'photo', 'DSC_0123.NEF': 'photo', 'P1010001.JPG': 'photo',
    'GOPR1234.MP4': 'photo', 'GX010123.MP4': 'photo', 'DJI_0123.JPG': 'photo',
    'Screenshot_20261203_142233_KakaoTalk.jpg': `capture 화면 캡처 KakaoTalk ${at}`,
    'Screenshot_20261203-142233.png': `capture 화면 캡처 ${at}`,
    '스크린샷 2026-12-03 142233.png': `capture 화면 캡처 ${at}`,
    '스크린샷 2026-12-03 오후 2.22.33.png': `capture 화면 캡처 ${at}`,
    'Screenshot 2026-12-03 at 2.22.33 PM.png': `capture 화면 캡처 ${at}`,
    '화면 캡처 2026-12-03 142233.png': `capture 화면 캡처 ${at}`,
    '캡처.PNG': 'capture 화면 캡처', '캡쳐2.PNG': 'capture 화면 캡처',
    '화면 녹화 2026-12-03 142233.mp4': `record 화면 녹화 ${at}`,
    '스캔_20261203_142233.pdf': `scan 스캔 ${at}`, 'Scan0001.pdf': 'scan 스캔',
    '그림 2026-12-03 142233.png': `photo 그림 ${at}`,
  };
  for (const [name, wanted] of Object.entries(cases)) expect(made(name), name).toBe(wanted);
  for (const name of ['사진 대회 안내.hwp', '캡처하는 방법.pdf', '카카오톡 이용약관.pdf', '회의록 20261203_142233.hwp', 'P사 견적.xlsx', '이미지 1안.png', '여름 사진.jpg']) {
    expect(made(name), name).toBe(null);
  }
});

test('뜻 없는 이름을 알아본다', () => {
  const blank = ['문서1.docx', '새 텍스트 문서 (2).txt', '새 Microsoft Word 문서.docx', '제목 없음.hwp', '통합 문서1.xlsx', '프레젠테이션1.pptx', 'Untitled-1.psd',
    'Document1.docx', 'download.pdf', 'ㅁㄴㅇㄹ.txt', 'ㅇㅇ.hwp', 'asdf.txt', 'd41d8cd98f00b204e9800998ecf8427e.jpg', '3f2504e0-4f89-11d3-9a0c-0305e82c3301.pdf',
    '1701585753123.jpg', 'unnamed.jpg', 'ㅋㅋㅋ.png', '첨부파일1.pdf'];
  for (const name of blank) expect(read(name).blank, name).toBe(true);
  const kept = ['문서 보관 목록.xlsx', '파일럿 결과.pdf', '1.jpg', '11.jpg', '새 학기 준비물.txt', 'Untitled Goose.txt', 'a.txt', '12월 회의록.hwp', 'KakaoTalk_Setup.exe', '하하.txt'];
  for (const name of kept.slice(0, 9)) expect(read(name).blank, name).toBe(false);
  expect(read('FB_IMG_1701585753123.jpg').epoch).toBe(1_701_585_753_123);
  expect(read('1701585753.jpg').epoch).toBe(1_701_585_753_000);
  expect(read('계좌 1701585753.jpg').epoch).toBe(null);
});

test('뺀 자리에 괄호나 줄표가 남지 않는다', () => {
  const cut = (text: string, ...parts: string[]) =>
    without(text, parts.map((part) => ({ from: text.indexOf(part), to: text.indexOf(part) + part.length })), ' ');
  expect(cut('회의록 (2026.12.03)', '2026.12.03')).toBe('회의록');
  expect(cut('[20261203] 회의록', '20261203')).toBe('회의록');
  expect(cut('회의록_20261203_카페', '20261203')).toBe('회의록 카페');
  expect(cut('보고서-최종-20261203', '최종', '20261203')).toBe('보고서');
  expect(cut('(주)하루 20261203', '20261203')).toBe('(주)하루');
  expect(cut('설문 결과 (최종 검토 완료, 대표님 확인본)', '최종', '완료')).toBe('설문 결과 (검토 대표님 확인본)');
  expect(cut('설문 결과 [검토 최종]', '최종')).toBe('설문 결과 [검토]');
  expect([spaced('회의록__카페  하루_', ' '), spaced('회의록 - 카페 하루', '_'), spaced('e-ticket_서울', ' '), spaced('회의록 카페', '-')])
    .toEqual(['회의록 카페 하루', '회의록_카페_하루', 'e-ticket 서울', '회의록-카페']);
});

test('고른 모양대로 짓고, 지은 것은 이미 맞는 이름이다', () => {
  const making = { title: '회의록', day: { year: 2026, month: 12, day: 3 }, version: 'v2' };
  expect(writeName(making, PLAIN)).toBe('2026-12-03 회의록 v2');
  expect(writeName(making, { shape: 'plain', place: 'back', gap: '_' })).toBe('회의록_20261203_v2');
  expect(writeName({ title: '카톡', day: { ...making.day, time: '142233', turn: 2 } }, PLAIN)).toBe('2026-12-03 142233-2 카톡');
  for (const shape of ['dash', 'plain', 'short', 'dot', 'korean'] as const) {
    for (const place of ['front', 'back'] as const) {
      for (const gap of [' ', '_', '-'] as const) {
        const style = { shape, place, gap };
        expect(fits(read(`${writeName(making, style)}.hwp`), style), writeName(making, style)).toBe(true);
        expect(fits(read(`${writeName({ ...making, day: { ...making.day, time: '142233' } }, style)}.hwp`), style)).toBe(true);
        expect(fits(read(`${writeName(making, { ...style, place: place === 'front' ? 'back' : 'front' })}.hwp`), style)).toBe(false);
      }
    }
  }
});

test('폴더에서 가장 많이 쓴 모양을 따른다', () => {
  const style = (...names: string[]) => styleOf(names.map(read));
  expect(style()).toEqual(PLAIN);
  expect(style('20261201_회의록.hwp', '20261202_회의록.hwp', '20261203_견적서.xlsx', '12월 메뉴.pdf')).toEqual({ shape: 'plain', place: 'front', gap: '_' });
  expect(style('회의록_261201.hwp', '회의록_261202.hwp', '회의록_261203.hwp')).toEqual({ shape: 'short', place: 'back', gap: '_' });
  expect(style('2026년 12월 1일 회의록.hwp', '2026년 12월 2일 회의록.hwp', '12.03 회의록.hwp')).toEqual({ ...PLAIN, shape: 'korean' });
  // 하나뿐이라도 이미 쓴 모양이 있으면 그것을 따른다. 저마다 다르면 권하는 모양이다.
  expect(style('2026.12.03 회의록.hwp', '메뉴판.pdf')).toEqual({ ...PLAIN, shape: 'dot' });
  expect(style('2026.12.03 회의록.hwp', '20261204 회의록.hwp')).toEqual(PLAIN);
  expect(style('2026-12-03-회의록.hwp', '2026-12-04-메뉴.hwp')).toEqual({ ...PLAIN, gap: '-' });
  // 기계가 지은 이름은 세지 않는다. 날짜로 시작하는 사진이 대부분이면 그 모양을 따른다.
  expect(style('KakaoTalk_20261203_142233512.jpg', 'KakaoTalk_20261203_142233513.jpg', 'KakaoTalk_20261203_142233514.jpg')).toEqual(PLAIN);
  expect(style('20261203_142233.jpg', '20261203_142234.jpg', '20261203_142235.jpg')).toEqual({ shape: 'plain', place: 'front', gap: '_' });
  expect(style('하루-메뉴판.pdf', '하루-로고.png', '하루-견적.xlsx')).toMatchObject({ gap: '-' });
});
