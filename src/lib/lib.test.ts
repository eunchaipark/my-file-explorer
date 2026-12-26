import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../bindings/core';
import { diskSize, fileSize, object, remaining, toward, when } from './format';
import { matches, startsWith } from './hangul';
import { kindOf } from './kinds';
import { crumbs, extOf, follower, isInside, join, nameOf, parentOf, pathKey, serverOf, setWindowsPaths, splitName, volumeOf } from './paths';
import { groupEntries, sortEntries } from './sort';

const entry = (name: string, more: Partial<Entry> = {}): Entry => ({
  name, path: `C:\\${name}`, isDir: false, size: 0, modified: 0, created: 0,
  hidden: false, system: false, readOnly: false, isLink: false, ...more,
});
const names = (list: Entry[]) => list.map((item) => item.name);

describe('경로', () => {
  afterEach(() => setWindowsPaths(true));

  it('드라이브부터 폴더까지 나눈다', () => {
    expect(crumbs('C:\\Users\\민지\\문서').map((c) => c.path)).toEqual(['C:\\', 'C:\\Users', 'C:\\Users\\민지', 'C:\\Users\\민지\\문서']);
    expect(crumbs('C:\\')).toEqual([{ name: 'C:', path: 'C:\\' }]);
    expect(parentOf('C:\\')).toBeNull();
    expect(parentOf('C:\\Users')).toBe('C:\\');
  });

  it('공유 폴더는 네트워크와 컴퓨터를 거쳐 들어간다', () => {
    expect(crumbs('\\\\nas\\자료\\가족 사진')).toEqual([
      { name: '네트워크', path: '\\\\' }, { name: 'nas', path: '\\\\nas' },
      { name: '자료', path: '\\\\nas\\자료' }, { name: '가족 사진', path: '\\\\nas\\자료\\가족 사진' },
    ]);
    expect(crumbs('\\\\')).toEqual([{ name: '네트워크', path: '\\\\' }]);
    expect(['\\\\nas\\자료', '\\\\nas', '\\\\'].map(parentOf)).toEqual(['\\\\nas', '\\\\', null]);
    expect(['\\\\nas\\자료\\사진', '\\\\nas\\자료', 'C:\\Users'].map(volumeOf)).toEqual(['\\\\nas\\자료', '\\\\nas\\자료', 'C:\\']);
  });

  it('Linux의 폴더는 Linux에서 시작한다', () => {
    expect(crumbs('\\\\wsl.localhost\\Ubuntu\\home').map((c) => c.name)).toEqual(['Linux', 'Ubuntu', 'home']);
    expect(parentOf('\\\\wsl.localhost')).toBeNull();
  });

  it('옮긴 것을 옮긴 차례대로 따라간다', () => {
    const follow = follower([
      ['C:\\가', 'D:\\가'], ['C:\\1.txt', 'C:\\.임시'], ['C:\\2.txt', 'C:\\1.txt'], ['C:\\.임시', 'C:\\2.txt'], ['D:\\가\\안', 'E:\\밖'],
    ]);
    expect(['c:\\가\\사진.jpg', 'C:\\가', 'C:\\가나', 'C:\\가\\안\\3.txt'].map(follow)).toEqual(['D:\\가\\사진.jpg', 'D:\\가', 'C:\\가나', 'E:\\밖\\3.txt']);
    // 이름을 서로 바꾼 것은 임시 이름을 거친다.
    expect(['C:\\1.txt', 'C:\\2.txt', 'C:\\3.txt'].map(follow)).toEqual(['C:\\2.txt', 'C:\\1.txt', 'C:\\3.txt']);
  });

  it('컴퓨터와 공유 폴더를 가린다', () => {
    expect(['\\\\', '\\\\nas', '\\\\nas\\', '\\\\nas\\자료', 'C:\\', '\\\\?', '\\\\.'].map(serverOf)).toEqual(['', 'nas', 'nas', null, null, null, null]);
    const label = (path: string) => kindOf({ name: '', path, isDir: true }).label;
    expect(['\\\\', '\\\\nas', '\\\\nas\\자료', '\\\\nas\\자료\\사진', '\\\\wsl.localhost', '\\\\wsl.localhost\\Ubuntu', '\\\\wsl.localhost\\Ubuntu\\home', 'C:\\사진'].map(label))
      .toEqual(['네트워크', '컴퓨터', '공유 폴더', '폴더', 'Linux', 'Linux', '폴더', '폴더']);
  });

  it('다른 운영체제에서는 빗금으로 나눈다', () => {
    setWindowsPaths(false);
    expect(crumbs('/home/민지').map((c) => c.path)).toEqual(['/', '/home', '/home/민지']);
    expect(join('/', 'home')).toBe('/home');
    expect(pathKey('/Home/')).toBe('/Home');
    expect(isInside('/home/a', '/')).toBe(true);
  });

  it('대소문자가 달라도 같은 경로다', () => {
    expect(pathKey('C:\\Users\\')).toBe(pathKey('c:/users'));
    expect(isInside('C:\\사진\\2026', 'c:\\사진')).toBe(true);
    expect(isInside('C:\\사진 원본', 'C:\\사진')).toBe(false);
  });

  it('이름과 확장자를 나눈다', () => {
    expect(splitName('보고서.최종.docx', false)).toEqual(['보고서.최종', '.docx']);
    expect(splitName('.gitignore', false)).toEqual(['.gitignore', '']);
    expect(splitName('v1.2', true)).toEqual(['v1.2', '']);
    expect(extOf('사진.JPG')).toBe('jpg');
    expect(nameOf('C:\\a\\b.txt')).toBe('b.txt');
  });
});

describe('적는 방법', () => {
  const now = new Date(2026, 11, 22, 16, 30).getTime();
  const at = (...date: [number, number, number, number?, number?]) => new Date(...date).getTime();

  it('파일 크기', () => {
    expect([0, 1, 211_968, 3_565_158, 1.2 * 1024 ** 3].map(fileSize)).toEqual(['0KB', '1KB', '207KB', '3.4MB', '1.2GB']);
  });

  it('디스크 크기는 탐색기처럼 세 자리까지 버림한다', () => {
    const gb = 1024 ** 3;
    expect([187.94 * gb, 82.49 * gb, 1024 * gb, 1.819 * 1024 * gb, 1000 * gb, 5.5 * gb].map(diskSize)).toEqual([
      '187GB', '82.4GB', '1TB', '1.81TB', '0.97TB', '5.5GB',
    ]);
  });

  it('날짜', () => {
    expect(when(now - 20_000, now)).toBe('방금');
    expect(when(now - 12 * 60_000, now)).toBe('12분 전');
    expect(when(at(2026, 11, 22, 12, 20), now)).toBe('오늘 12:20');
    expect(when(at(2026, 11, 21, 17, 8), now)).toBe('어제 17:08');
    expect(when(at(2026, 11, 19), now)).toBe('12월 19일');
    expect(when(at(2025, 6, 20), now)).toBe('2025년 7월 20일');
    // 자정을 막 넘겨도 몇 분 전이면 그렇게 적는다.
    expect(when(at(2026, 11, 21, 23, 50), at(2026, 11, 22, 0, 10))).toBe('20분 전');
    expect(remaining(20)).toBe('20초 남음');
  });

  it('조사', () => {
    expect(['엑셀', '워드', '한글', '메모장', '그림판', 'PowerPoint', 'Chrome', 'Edge', 'Visual Studio Code'].map(toward)).toEqual([
      '엑셀로', '워드로', '한글로', '메모장으로', '그림판으로', 'PowerPoint로', 'Chrome으로', 'Edge로', 'Visual Studio Code로',
    ]);
    expect([object('파일'), object('폴더')]).toEqual(['파일을', '폴더를']);
    const closed = ['노래.mp3', '자료.zip', '자료.ZIP', 'page.html', '사진.jpeg', '계약서.doc', 'KakaoTalk', 'Facebook', 'Slack', 'Internet', 'Photoshop', 'backup', 'app', 'web', 'Music', 'Setting', 'Google', 'type', 'M', '사진 (1)'];
    const open = [
      '바다.jpg', '로고.png', '계약서.hwp', '보고서.pdf', '메모.txt', '영상.mp4', '일정.xlsx', '설치.exe', '표.csv', '앱.apk', 'Downloads', 'OneDrive', 'GitHub', 'YouTube', 'Sheet', 'Word', 'log', 'PC', 'IP', 'USB', 'v2', 'A', '새 폴더 (2)', '회의'.normalize('NFD'),
    ];
    expect(closed.filter((word) => object(word) !== `${word}을`)).toEqual([]);
    expect(open.filter((word) => object(word) !== `${word}를`)).toEqual([]);
    expect(['HR', '사진 (1)', '사진.jpeg', '문서'].map(toward)).toEqual(['HR로', '사진 (1)로', '사진.jpeg으로', '문서로']);
  });
});

describe('한글 찾기', () => {
  it('쓰는 중인 글자로도 찾는다', () => {
    for (const typed of ['ㅎ', '호', '홈', '홈ㅍ', '홈페']) expect(startsWith('홈페이지 리뉴얼', typed)).toBe(true);
    expect(startsWith('과일', '고')).toBe(true);
    expect(startsWith('홈페이지', '하')).toBe(false);
    expect(matches('Q4 고객 설문.csv', 'q4')).toBe(true);
    expect(matches('일정.xlsx', '정')).toBe(true);
  });

  it('자음과 모음이 풀린 이름도 찾는다', () => {
    expect(matches('가족 사진.jpg'.normalize('NFD'), '사진')).toBe(true);
  });
});

describe('정렬과 묶기', () => {
  it('폴더가 먼저고 숫자, 영어, 한글 순이다', () => {
    const list = ['나.txt', '파일 10.txt', 'b.txt', '파일 2.txt', 'A.txt', '1.txt'].map((name) => entry(name));
    list.push(entry('하위', { isDir: true }));
    expect(names(sortEntries(list, 'name', false))).toEqual(['하위', '1.txt', 'A.txt', 'b.txt', '나.txt', '파일 2.txt', '파일 10.txt']);
    expect(names(sortEntries(list, 'name', true)).slice(0, 2)).toEqual(['하위', '파일 10.txt']);
  });

  it('크기가 같으면 이름순이다', () => {
    const list = [entry('나', { size: 1 }), entry('가', { size: 1 }), entry('다', { size: 9 })];
    expect(names(sortEntries(list, 'size', true))).toEqual(['다', '가', '나']);
  });

  it('용량을 볼 때는 폴더도 파일과 섞어 큰 것부터 놓는다', () => {
    const list = [entry('작은 폴더', { isDir: true, size: 1 }), entry('파일', { size: 5 }), entry('큰 폴더', { isDir: true, size: 9 })];
    expect(names(sortEntries(list, 'size', true, true))).toEqual(['큰 폴더', '파일', '작은 폴더']);
    expect(names(sortEntries(list, 'size', true))).toEqual(['큰 폴더', '작은 폴더', '파일']);
    expect(names(sortEntries(list, 'name', false, true))).toEqual(['작은 폴더', '큰 폴더', '파일']);
  });

  it('조금 바뀐 목록도 처음부터 정렬한 것과 같다', () => {
    const letters = ['가', '나', 'b', 'A', '10', '9', '파일 '];
    const make = (i: number) => entry(`${letters[(i * 5) % 7]}${(i * 37) % 101}.${['txt', 'png', 'pdf'][i % 3]}`, { isDir: i % 11 === 0, size: (i * 13) % 17, modified: (i * 7) % 23 });
    const list = Array.from({ length: 200 }, (_, i) => make(i));
    sortEntries(list, 'name', false);
    const changed = [...list.slice(0, 60), ...list.slice(75), ...Array.from({ length: 9 }, (_, i) => make(300 + i))].map((one, i) => (i % 50 === 3 ? { ...one, name: `바뀐 ${i}.txt`, path: `C:\\바뀐 ${i}.txt` } : one));
    for (const key of ['name', 'kind', 'size', 'modified'] as const) {
      for (const descending of [false, true]) expect(names(sortEntries(changed, key, descending))).toEqual(names(sortEntries(structuredClone(changed), key, descending)));
    }
  });

  it('첫 글자로 묶는다', () => {
    const view = { mode: 'details', sort: 'name', descending: false, group: 'name', columns: [] } as const;
    const groups = groupEntries(['까치', '가방', 'zip', '7월', '하늘'].map((name) => entry(name)), { ...view, columns: [] });
    expect(groups.map((group) => group.label)).toEqual(['0–9', 'Z', 'ㄱ', 'ㅎ']);
  });
});
