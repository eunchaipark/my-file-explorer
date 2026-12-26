import { describe, expect, it } from 'vitest';
import type { BuildNeeds, Project, ProjectKind, Unbuildable } from '../bindings/core';
import { quoted, spent, subject, toward } from './format';
import { explainTrouble, madeName, remedyFor, warningFor, type Obstacle } from './projects';

const project = (kind: ProjectKind): Project => ({ path: 'C:\\dev\\budget-app', name: 'budget-app', kind, goals: [], unbuildable: null });
const java = (from: number, to: number | null, found: number[] = []): BuildNeeds => ({ kind: 'java', gradle: '8.5', from, to, found });

describe('빌드를 막는 것', () => {
  it('Android 스튜디오에 든 자바로 되면 그것을 권한다', () => {
    const { title, body, site } = remedyFor(java(17, 21, [8, 11]), project('android'));
    expect([title, body]).toEqual(['JDK 17~21이 필요합니다', 'Android 스튜디오를 설치하면 함께 깔립니다']);
    expect(site?.url).toBe('https://developer.android.com/studio');
  });

  it('스튜디오의 자바로는 안 되면 맞는 버전을 바로 받게 한다', () => {
    const old = remedyFor(java(8, 11, [21]), project('android'));
    expect([old.title, old.body]).toEqual(['JDK 8~11이 필요합니다', '이 컴퓨터에는 JDK 21만 있습니다']);
    expect(old.site).toEqual({ label: 'JDK 11 받기', url: 'https://adoptium.net/temurin/releases/?version=11' });
    expect(remedyFor(java(25, null), project('android')).site?.label).toBe('JDK 25 받기');
    expect(remedyFor(java(17, 17, [21]), project('android'))).toMatchObject({ title: 'JDK 17이 필요합니다', site: { label: 'JDK 17 받기' } });
  });

  it('프로젝트에서 고칠 것은 할 일이나 실행할 명령을 알려 준다', () => {
    const kinds: Unbuildable[] = ['far', 'noAndroid', 'noWrapper'];
    const others: Obstacle[] = [{ kind: 'androidSdk' }, { kind: 'flutter' }, { kind: 'plainPath' }, { kind: 'libraries', command: 'npm install' }];
    for (const kind of ['flutter', 'reactNative', 'android'] as const) {
      for (const obstacle of [...kinds.map((kind) => ({ kind })), ...others]) {
        const { title, body, command, site, carry } = remedyFor(obstacle, project(kind));
        expect(title && body).toBeTruthy();
        expect(command ?? site ?? carry ?? obstacle.kind).toBeTruthy();
      }
    }
    expect(remedyFor({ kind: 'libraries', command: 'pnpm install' }, project('reactNative')).command).toBe('pnpm install');
    expect(remedyFor({ kind: 'noAndroid' }, project('flutter')).command).toContain('flutter create');
    expect(remedyFor({ kind: 'noAndroid' }, project('reactNative')).command).toContain('expo prebuild');
    expect(remedyFor({ kind: 'plainPath' }, project('android')).carry).toBe('move');
    expect(remedyFor({ kind: 'far' }, project('android')).carry).toBe('copy');
  });
});

describe('만든 앱', () => {
  it('쓰기 전에 알아야 하는 것은 만든 것에 맞게 적는다', () => {
    expect(warningFor('unsigned', 'releaseApk')).toBe('서명이 없어 설치할 수 없습니다');
    expect(warningFor('unsigned', 'storeBundle')).toBe('서명이 없어 스토어에 올릴 수 없습니다');
    expect(warningFor('testKey', 'storeBundle')).toContain('스토어에 올릴 수 없습니다');
    expect(warningFor('devServer', 'testApk')).toContain('개발 서버');
  });

  it('여러 개를 만들었으면 몇 개인지 적는다', () => {
    const at = (name: string) => `C:\\dev\\app\\build\\${name}`;
    expect(madeName({ results: [at('app-debug.apk')] })).toEqual(['app-debug.apk', '']);
    expect(madeName({ results: [at('app-arm64-v8a-release.apk'), at('둘.apk'), at('셋.apk')] })).toEqual(['app-arm64-v8a-release.apk', ' 외 2개']);
    // 맥에서 만든 이름도 모인 글자로 보여 준다.
    expect(madeName({ results: [at('가계부.apk'.normalize('NFD'))] })[0]).toBe('가계부.apk');
  });

  it('까닭을 모르면 빌드 도구가 적은 것만 보여 준다', () => {
    expect([explainTrouble('network'), explainTrouble('unknown')]).toEqual(['인터넷 연결을 확인하고 다시 시도해 주세요', null]);
  });
});

it('지난 시간은 큰 단위 두 개까지 적는다', () => {
  expect([0, 45.9, 60, 80, 3600, 3725].map(spent)).toEqual(['0초', '45초', '1분 0초', '1분 20초', '1시간 0분', '1시간 2분']);
});

it('이름에 맞는 조사를 붙인다', () => {
  expect([subject('자바'), subject('버전'), subject('JDK 17'), subject('JDK 25')]).toEqual(['자바가', '버전이', 'JDK 17이', 'JDK 25가']);
  expect(quoted('사진.zip', toward)).toBe('‘사진.zip’으로');
  expect(quoted('가계부', subject)).toBe('‘가계부’가');
});
