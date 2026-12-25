import { expect, test } from 'vitest';
import type { TidyLook } from '../../bindings/core';
import { alikeIn, dimIn, pathsOf } from './read';

function lookOf(files: [path: string, size?: number][]): TidyLook {
  const dirs = [...new Set(['', ...files.map(([path]) => path.slice(0, Math.max(0, path.lastIndexOf('/'))))])];
  return {
    refused: null, cut: false,
    folders: dirs.map((path) => ({ path, kept: null, items: files.length })),
    files: files.map(([path, size = 1]) => ({
      folder: dirs.indexOf(path.slice(0, Math.max(0, path.lastIndexOf('/')))), name: path.slice(path.lastIndexOf('/') + 1), size,
      modified: new Date(2026, 10, 2).getTime(), hidden: false,
    })),
  };
}

const named = (look: TidyLook, list: number[]) => list.map((at) => pathsOf(look)[at]);

test('이름만으로 알 수 있는 파일은 열지 않는다', () => {
  const look = lookOf([
    ['IMG_1234.jpg'], ['20261203_141530.jpg'], ['가족 사진.jpg'], ['2026-12-03 가족 사진.jpg'], ['MVI_0021.mp4'],
    ['문서1.hwp'], ['견적서.hwp'], ['제목 없음.txt'], ['asdf.pdf'], ['main.py'], ['문서2.hwp.crdownload'],
  ]);
  expect(named(look, dimIn(look, 'here'))).toEqual(['IMG_1234.jpg', '가족 사진.jpg', 'MVI_0021.mp4', '문서1.hwp', '제목 없음.txt']);
});

test('하위 폴더에 든 것은 그 이름을 맞추거나, 뜻 없는 이름의 폴더에 들었을 때만 연다', () => {
  const look = lookOf([['여행/IMG_1.jpg'], ['새 폴더 (2)/IMG_2.jpg'], ['새 폴더 (2)/원본/IMG_3.jpg'], ['IMG_4.jpg']]);
  expect(named(look, dimIn(look, 'here'))).toEqual(['새 폴더 (2)/IMG_2.jpg', '새 폴더 (2)/원본/IMG_3.jpg', 'IMG_4.jpg']);
  expect(dimIn(look, 'names')).toHaveLength(4);
});

test('크기와 확장자가 같은 것끼리만 비교하고, 정리할 파일이 끼어 있어야 한다', () => {
  const look = lookOf([
    ['a.pdf', 500], ['b.pdf', 500], ['c.docx', 500], ['빈 것.txt', 0], ['빈 것 2.txt', 0], ['큰 것.mp4', 9000], ['영상/큰 것.mp4', 9000],
    ['보관/x.zip', 70], ['보관/y.zip', 70],
  ]);
  expect(alikeIn(look, 'here').map((group) => named(look, group))).toEqual([['a.pdf', 'b.pdf'], ['큰 것.mp4', '영상/큰 것.mp4']]);
  expect(alikeIn(look, 'names').map((group) => named(look, group))[0]).toEqual(['보관/x.zip', '보관/y.zip']);
});
