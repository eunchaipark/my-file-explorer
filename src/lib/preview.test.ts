import { afterEach, describe, expect, it } from 'vitest';
import { flatten } from './archive';
import { duration } from './format';
import { resolveRelative, setWindowsPaths } from './paths';
import { findLabel, hasPreview, isTooBig, nextZoom, viewerOf } from './preview';

const MB = 1024 * 1024;

describe('미리보기', () => {
  it('확장자로 보여 줄 모습을 고르고, 처음 보는 것은 글자로 읽어 본다', () => {
    expect(['보고서.PDF', '사진.HEIC', '산책.mov', '연주.flac', '설문.tsv', '읽어보기.md', '묶음.zip'].map(viewerOf))
      .toEqual(['pdf', 'picture', 'video', 'audio', 'table', 'markdown', 'archive']);
    expect(['메모.txt', 'main.rs', 'Dockerfile', '.gitignore', '기록.처음보는것'].map(viewerOf)).toEqual(Array(5).fill('text'));
    expect(['계획.hwp', '계획.HWPX', '기획안.docx', '기획안.doc', '발표.pptx', '발표.ppt', '매출.xlsx', '매출.xls', '매출.xlsb'].map(viewerOf))
      .toEqual(['hwp', 'hwp', 'word', 'word', 'slides', 'slides', 'sheets', 'sheets', 'sheets']);
    expect(['편지.rtf', '묶음.7z', '설치.exe'].map(viewerOf)).toEqual(Array(3).fill('none'));
    expect(hasPreview({ name: '자료.pdf', isDir: true })).toBe(false);
    expect(hasPreview({ name: '계산기.lnk', isDir: false })).toBe(false);
    expect(hasPreview({ name: '메모.txt', isDir: false })).toBe(true);
    expect(['설문.csv', '사진.png', '계획.hwp', '발표.pptx', '매출.xlsx'].map(findLabel)).toEqual(['표에서 찾기', undefined, '문서에서 찾기', '슬라이드에서 찾기', '시트에서 찾기']);
  });

  it('크면 묻는다. 다른 컴퓨터에 있는 것은 더 작아도 묻는다', () => {
    for (const kind of ['pdf', 'hwp', 'word', 'slides', 'sheets'] as const) {
      expect([isTooBig(kind, 100 * MB, false), isTooBig(kind, 100 * MB + 1, false), isTooBig(kind, 21 * MB, true)], kind).toEqual([false, true, true]);
    }
    expect([isTooBig('picture', 51 * MB, false), isTooBig('text', 6 * MB, false), isTooBig('table', 90 * MB, false)]).toEqual([true, true, false]);
    expect([isTooBig('video', 4000 * MB, false), isTooBig('video', 21 * MB, true), isTooBig('picture', 19 * MB, true)]).toEqual([false, true, false]);
    // 끝에 있는 목록만 읽거나, 아예 읽지 않는다.
    expect([isTooBig('archive', 4000 * MB, true), isTooBig('none', 4000 * MB, true)]).toEqual([false, false]);
  });

  it('배율은 정해 둔 단계로 움직이고 끝에서 멈춘다', () => {
    expect([nextZoom(1, 1), nextZoom(1, -1), nextZoom(0.83, 1), nextZoom(0.83, -1)]).toEqual([1.1, 0.9, 0.9, 0.75]);
    expect([nextZoom(5, 1), nextZoom(0.25, -1)]).toEqual([5, 0.25]);
    // 화면에 맞춘 배율이 끝을 벗어나 있으면 그대로 둔다.
    expect([nextZoom(6, 1), nextZoom(0.1, -1)]).toEqual([6, 0.1]);
    expect(nextZoom(5, 1, 16)).toBe(8);
  });

  it('길이를 읽기 쉽게 적는다', () => {
    expect([0, 9.9, 75, 3723].map(duration)).toEqual(['0:00', '0:09', '1:15', '1:02:03']);
  });
});

describe('문서에 적힌 그림의 자리', () => {
  afterEach(() => setWindowsPaths(true));

  it('문서가 있는 폴더에서 찾는다', () => {
    const at = (link: string) => resolveRelative('C:\\글\\여행', link);
    expect(at('바다.png')).toBe('C:\\글\\여행\\바다.png');
    expect(at('./그림/%EB%B0%94%EB%8B%A4.png?x=1#y')).toBe('C:\\글\\여행\\그림\\바다.png');
    expect(at('../표지.png')).toBe('C:\\글\\표지.png');
    expect(at('100%.png')).toBe('C:\\글\\여행\\100%.png');
    expect(at('../../../../../밖.png')).toBe('C:\\밖.png');
    setWindowsPaths(false);
    expect(resolveRelative('/글/여행', '../표지.png')).toBe('/글/표지.png');
  });

  it('인터넷이나 다른 컴퓨터로 나가지 않는다', () => {
    for (const link of ['https://example.com/a.png', '//example.com/a.png', '\\\\nas\\a.png', '%5C%5Cnas%5Ca.png', '%2F%2Fnas/a.png', '/a.png', 'D:\\a.png', 'file:///c:/a.png', '', '#위']) {
      expect(resolveRelative('C:\\글', link), link).toBeNull();
    }
    // 공유 폴더에 있는 문서는 그 공유 폴더 안까지만이다.
    expect(resolveRelative('\\\\nas\\자료\\글', '../../../../다른 것/a.png')).toBe('\\\\nas\\자료\\다른 것\\a.png');
  });
});

describe('압축 파일의 목록', () => {
  const file = (path: string, size = 1, locked = false) => ({ path, isDir: false, size, modified: null, locked });

  it('경로를 폴더 모양으로 늘어놓고, 폴더를 먼저 둔다', () => {
    const list = flatten([file('b.txt'), file('글/2.txt'), file('글/10.txt', 7), { path: '빈 폴더/', isDir: true, size: 0, modified: null, locked: false }, file('글/안/속.txt', 1, true)]);
    expect(list.map(({ name, isDir, depth }) => `${'  '.repeat(depth)}${name}${isDir ? '/' : ''}`)).toEqual(['글/', '  안/', '    속.txt', '  2.txt', '  10.txt', '빈 폴더/', 'b.txt']);
    expect(list.find((leaf) => leaf.name === '10.txt')!.size).toBe(7);
    expect(list.filter((leaf) => leaf.locked).map((leaf) => leaf.name)).toEqual(['속.txt']);
  });

  it('이름이 같은 파일과 폴더가 함께 있어도 둘 다 나온다', () => {
    expect(flatten([file('a'), file('a/b')]).map((leaf) => leaf.name)).toEqual(['a', 'b', 'a']);
    expect(flatten([])).toEqual([]);
  });
});
