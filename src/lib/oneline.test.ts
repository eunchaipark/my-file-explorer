/** 한 줄에 다 나오지 않을 설명이 다시 생기지 않게 지킨다. 화면마다 그려 보는 시험은 `e2e/layout.spec.ts`에 있다. */

import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { AppError, BuildCaution, BuildTrouble, ErrorCode, ProjectKind, Unbuildable } from '../bindings/core';
import { brief, spanOf } from './format';
import { explain, explainConnect, explainFolder, explainPreview } from './messages';
import { explainTrouble, remedyFor, warningFor, type Obstacle } from './projects';

/** 창 하나와 알림 하나에 들어가는 글의 너비. 한글 한 자가 1이다. */
const [WINDOW, TOAST] = [33, 48];
const fits = (room: number, ...texts: (string | null | undefined)[]) => {
  for (const text of texts) if (text) expect(spanOf(text), text).toBeLessThanOrEqual(room);
};

const LONG = '2026년 4분기 고객 만족도 설문 조사 결과 정리본과 부서별 의견 모음 (최종 검토 완료, 대표님 확인본)';

test('긴 이름은 가운데를 줄여 끝의 글자와 확장자를 남긴다', () => {
  expect(brief('견적서.hwp')).toBe('견적서.hwp');
  expect(brief('견적서.hwp'.normalize('NFD'))).toBe('견적서.hwp');
  const short = brief(`${LONG}.xlsx`);
  expect(short).toMatch(/^2026년 .*….*인본\)\.xlsx$/);
  expect(spanOf(short)).toBeLessThanOrEqual(18);
  expect(spanOf(brief(LONG, 10))).toBeLessThanOrEqual(10);
});

test('문제를 알리는 말은 이름이 길어도 한 줄이다', () => {
  const codes: ErrorCode[] = [
    'notFound', 'alreadyExists', 'invalidName', 'accessDenied', 'inUse', 'diskFull', 'disconnected', 'notConnected', 'loginNeeded', 'wrongPassword', 'readOnly',
  ];
  for (const code of codes) {
    for (const path of [null, `C:\\Users\\minji\\${LONG}.xlsx`, `\\\\${LONG.replaceAll(' ', '-')}\\자료`]) {
      const error: AppError = { code, message: '', path, program: null };
      const place = path ?? '\\\\nas\\자료';
      fits(TOAST, explain(error), explainPreview(error), explainConnect(error, place), explainFolder(error, place));
    }
  }
});

test('빌드를 막는 것과 할 일은 창에서 한 줄이다', () => {
  const kinds: ProjectKind[] = ['flutter', 'reactNative', 'android'];
  const unable: Unbuildable[] = ['far', 'noAndroid', 'noWrapper'];
  const obstacles: Obstacle[] = [
    { kind: 'java', gradle: '8.5', from: 17, to: 21, found: [8, 11] }, { kind: 'java', gradle: '8.5', from: 8, to: 11, found: [17, 21] }, { kind: 'androidSdk' }, { kind: 'flutter' },
    { kind: 'plainPath' }, { kind: 'libraries', command: 'npm install' }, ...unable.map((kind) => ({ kind })),
  ];
  for (const kind of kinds) {
    for (const obstacle of obstacles) {
      const { title, body } = remedyFor(obstacle, { path: 'C:\\dev\\app', name: 'app', kind, goals: [], unbuildable: null });
      fits(WINDOW, title, body);
    }
  }
  const [warnings, troubles]: [BuildCaution[], BuildTrouble[]] = [['unsigned', 'testKey', 'devServer'], ['code', 'network', 'license', 'androidSdk', 'java', 'signing', 'diskFull', 'unknown']];
  fits(WINDOW, ...warnings.flatMap((warning) => (['testApk', 'releaseApk', 'storeBundle'] as const).map((goal) => warningFor(warning, goal))), ...troubles.map(explainTrouble));
});

test('가장 새 버전의 바뀐 점은 설정 창에서 한 줄씩이다', () => {
  const lines = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m)[1]!.split('\n').filter((line) => line.startsWith('- '));
  expect(lines.length).toBeGreaterThan(0);
  fits(WINDOW, ...lines.map((line) => line.slice(2)));
});
