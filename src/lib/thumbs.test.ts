import { describe, expect, it } from 'vitest';
import { fitIn, inline, sideOf, ThumbShelf, type Thumb } from './thumbs';

const thumb = (url: string, bytes = 10): Thumb => ({ url, width: 100, height: 50, clear: false, bytes });
const rest = () => new Promise((done) => setTimeout(done));

/** 부탁한 차례와, 하나씩 끝내는 손잡이 */
function shelf(atOnce = 2, room = 1000) {
  const begun: string[] = [];
  const finish = new Map<string, (thumb: Thumb | null) => void>();
  const fail = new Map<string, () => void>();
  const it = new ThumbShelf(atOnce, room);
  const told: string[] = [];
  const want = (name: string, key = name) =>
    it.want(name, key, () => {
      begun.push(key);
      return new Promise((done, failed) => {
        finish.set(key, done);
        fail.set(key, () => failed(new Error()));
      });
    }, () => told.push(key));
  const end = async (key: string, made: Thumb | null = thumb(key)) => {
    finish.get(key)!(made);
    await rest();
  };
  return { it, begun, told, want, end, fail };
}

describe('축소판을 만드는 차례', () => {
  it('화면에 나온 차례대로, 정해 둔 수만큼만 함께 만든다', async () => {
    const { begun, told, want, end, it: made } = shelf();
    ['가', '나', '다'].forEach((name) => want(name));
    expect(begun).toEqual([]);
    await rest();
    expect(begun).toEqual(['가', '나']);
    await end('나');
    expect(begun).toEqual(['가', '나', '다']);
    expect(told).toEqual(['나']);
    expect(made.peek('나')?.url).toBe('나');
    expect(made.peek('가')).toBeUndefined();
  });

  it('스크롤해서 나중에 나온 것을 먼저 만들고, 지나간 것은 만들지 않는다', async () => {
    const { begun, want, end } = shelf(1);
    const gone = ['가', '나', '다'].map((name) => want(name));
    await rest();
    ['라', '마'].forEach((name) => want(name));
    await rest();
    gone[1]!();
    await end('가');
    await end('라');
    await end('마');
    await end('다');
    expect(begun).toEqual(['가', '라', '마', '다']);
  });

  it('같은 파일을 두 곳에서 보면 한 번만 만든다', async () => {
    const { begun, told, want, end } = shelf();
    want('가')();
    want('가');
    want('가');
    await rest();
    await end('가');
    expect(begun).toEqual(['가']);
    expect(told).toEqual(['가', '가']);
  });

  it('만들 수 없는 것은 적어 두고, 지금만 안 되는 것은 적지 않는다', async () => {
    const { it: made, want, end, fail } = shelf();
    want('없음');
    want('쓰는 중');
    await rest();
    await end('없음', null);
    fail.get('쓰는 중')!();
    await rest();
    expect(made.peek('없음')).toBeNull();
    expect(made.peek('쓰는 중')).toBeUndefined();
  });

  it('파일이 바뀌면 새것이 나올 때까지 앞의 것을 준다', async () => {
    const { it: made, want, end } = shelf();
    want('사진', '사진 1');
    await rest();
    await end('사진 1');
    want('사진', '사진 2');
    expect(made.last('사진')?.url).toBe('사진 1');
    await rest();
    await end('사진 2');
    expect(made.last('사진')?.url).toBe('사진 2');
    expect(made.last('다른 것')).toBeUndefined();
  });

  it('많아지면 오래 보지 않은 것부터 버린다', async () => {
    const { it: made, want, end } = shelf(9, 25);
    for (const name of ['가', '나']) {
      want(name);
      await rest();
      await end(name);
    }
    made.peek('가');
    want('다');
    await rest();
    await end('다');
    expect([made.peek('가')?.url, made.peek('나'), made.peek('다')?.url]).toEqual(['가', undefined, '다']);
  });
});

it('그림을 통째로 주소에 적는다', () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 251);
  const url = inline(bytes.buffer, 'image/png');
  expect(url.startsWith('data:image/png;base64,AAECAw')).toBe(true);
  expect(Uint8Array.from(atob(url.split(',')[1]!), (letter) => letter.charCodeAt(0))).toEqual(bytes);
});

it('크기는 몇 단계로만 부탁하고, 자리에 맞게 줄이되 늘리지 않는다', () => {
  expect([sideOf(40, 1), sideOf(48, 1), sideOf(96, 1.5), sideOf(192, 2), sideOf(900, 2)]).toEqual([48, 48, 160, 384, 512]);
  expect(fitIn(96, { width: 160, height: 80 })).toEqual({ width: 96, height: 48 });
  expect(fitIn(96, { width: 24, height: 16 })).toEqual({ width: 24, height: 16 });
  expect(fitIn(96, { width: 4000, height: 2 })).toEqual({ width: 96, height: 1 });
});
