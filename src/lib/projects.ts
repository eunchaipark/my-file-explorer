/** 프로젝트에 대해 화면에 적는 말. 핵심은 무엇인지만 알려 주고, 말은 모두 여기서 고른다. */

import type { BuildCaution, BuildGoal, BuildNeeds, BuildTrouble, Job, Project, ProjectKind, Unbuildable } from '../bindings/core';
import { subject } from './format';
import { nameOf } from './paths';

export const KINDS: Record<ProjectKind, string> = {
  flutter: 'Flutter 프로젝트', reactNative: 'React Native 프로젝트', android: 'Android 프로젝트', unity: 'Unity 프로젝트',
  rust: 'Rust 프로젝트', dotnet: '.NET 프로젝트', java: 'Java 프로젝트', go: 'Go 프로젝트', php: 'PHP 프로젝트', ruby: 'Ruby 프로젝트',
  python: 'Python 프로젝트', web: 'JavaScript 프로젝트', cpp: 'C++ 프로젝트', git: 'Git으로 관리하는 폴더',
};

/** 만들 수 있는 것의 이름과, 메뉴에서 오른쪽에 적는 갈래 */
export const GOALS: Record<BuildGoal, { name: string; tag: string }> = {
  testApk: { name: '시험용 APK', tag: '시험용' },
  releaseApk: { name: '배포용 APK', tag: '배포용' },
  storeBundle: { name: '스토어용 묶음', tag: 'AAB' },
};

// ── 빌드하기 전에 갖춰야 하는 것 ──────────────────────────────

/** 빌드를 막는 것. 앞의 것은 이 컴퓨터에서 갖추고, 뒤의 것은 프로젝트에서 고친다. */
export type Obstacle = BuildNeeds | { kind: Unbuildable };

export interface Remedy {
  title: string;
  body: string;
  /** 터미널에서 실행할 명령 */
  command?: string;
  /** 받거나 안내를 읽는 곳. 브라우저로 연다 */
  site?: { label: string; url: string };
  /** 프로젝트를 다른 곳으로 옮기거나 복사해야 하는 것 */
  carry?: 'move' | 'copy';
}

const STUDIO = { label: 'Android 스튜디오 받기', url: 'https://developer.android.com/studio' };
/** 오래 쓰라고 나온 자바. 받을 것을 권할 때는 이 가운데 고른다 */
const LASTING = [25, 21, 17, 11, 8];
/** Android 스튜디오에 함께 든 자바 */
const IN_STUDIO = 21;

function javaRemedy({ from, to, found }: BuildNeeds & { kind: 'java' }): Remedy {
  const range = to === null ? `JDK ${from} 이상` : from === to ? `JDK ${from}` : `JDK ${from}~${to}`;
  const has = found.length ? `이 컴퓨터에는 JDK ${found.join(', ')}만 있습니다` : '이 컴퓨터에서 찾지 못했습니다';
  const title = `${subject(range)} 필요합니다`;
  const fits = (version: number) => version >= from && (to === null || version <= to);
  if (fits(IN_STUDIO) && !found.includes(IN_STUDIO)) {
    return { title, body: 'Android 스튜디오를 설치하면 함께 깔립니다', site: STUDIO };
  }
  const version = LASTING.find((version) => version <= 21 && fits(version)) ?? LASTING.find(fits) ?? from;
  return { title, body: has, site: { label: `JDK ${version} 받기`, url: `https://adoptium.net/temurin/releases/?version=${version}` } };
}

/** 무엇이 막는지와 어떻게 하면 되는지 */
export function remedyFor(obstacle: Obstacle, project: Project): Remedy {
  switch (obstacle.kind) {
    case 'java':
      return javaRemedy(obstacle);
    case 'androidSdk':
      return { title: 'Android SDK가 필요합니다', body: 'Android 스튜디오를 설치하고 한 번 켜면 함께 깔립니다', site: STUDIO };
    case 'flutter':
      return {
        title: 'Flutter가 필요합니다', body: '설치하고 PATH에 넣은 다음 다시 확인해 주세요',
        site: { label: 'Flutter 설치 안내', url: 'https://docs.flutter.dev/get-started/install' },
      };
    case 'libraries':
      return { title: '라이브러리를 먼저 내려받아야 합니다', body: '터미널에서 이 명령을 실행하면 내려받습니다', command: obstacle.command };
    case 'plainPath':
      return { title: '경로에 한글이 있으면 만들 수 없습니다', body: 'C:\\dev처럼 영어로 된 폴더로 옮겨 주세요', carry: 'move' };
    case 'far':
      return { title: '내 컴퓨터에 있는 프로젝트만 만들 수 있습니다', body: '내 컴퓨터로 복사한 다음 거기서 만들어 주세요', carry: 'copy' };
    case 'noAndroid':
      return project.kind === 'flutter'
        ? { title: '이 프로젝트에는 Android 폴더가 없습니다', body: '터미널에서 이 명령을 실행하면 생깁니다', command: 'flutter create --platforms=android .' }
        : { title: '이 프로젝트에는 Android 폴더가 없습니다', body: 'Expo로 만들었다면 이 명령을 실행하면 생깁니다', command: 'npx expo prebuild --platform android' };
    case 'noWrapper':
      return { title: '프로젝트에 gradlew.bat이 없습니다', body: 'Android 스튜디오에서 프로젝트를 한 번 열면 생깁니다' };
  }
}

// ── 만드는 동안과 그다음 ──────────────────────────────────────

/** 만든 파일. ‘app-debug.apk’, ‘app-arm64-v8a-release.apk 외 2개’ */
export const madeName = ({ results }: Pick<Job, 'results'>): [name: string, more: string] =>
  [nameOf(results[0] ?? '').normalize('NFC'), results.length > 1 ? ` 외 ${results.length - 1}개` : ''];

/** 만든 파일을 쓰기 전에 알아야 하는 것 */
export function warningFor(caution: BuildCaution, goal: BuildGoal): string {
  switch (caution) {
    case 'unsigned':
      return goal === 'storeBundle' ? '서명이 없어 스토어에 올릴 수 없습니다' : '서명이 없어 설치할 수 없습니다';
    case 'testKey':
      return '시험용 열쇠로 서명해 스토어에 올릴 수 없습니다';
    case 'devServer':
      return '컴퓨터에서 개발 서버를 켜 두어야 열립니다';
  }
}

/** 서명 열쇠를 만들고 넣는 방법. 스튜디오를 만든 곳의 안내다. */
export const SIGNING = 'https://developer.android.com/studio/publish/app-signing';

/** 빌드가 실패한 까닭이나 할 일. 자세한 것은 빌드 도구가 적은 것을 그대로 보여 준다. */
export function explainTrouble(trouble: BuildTrouble): string | null {
  switch (trouble) {
    case 'code':
      return '코드에 고칠 곳이 있습니다';
    case 'network':
      return '인터넷 연결을 확인하고 다시 시도해 주세요';
    case 'license':
      return 'Android 스튜디오에서 사용 조건에 동의해 주세요';
    case 'androidSdk':
      return 'Android 스튜디오에서 이 프로젝트를 한 번 열어 주세요';
    case 'java':
      return '프로젝트에 맞는 JDK가 아닙니다';
    case 'signing':
      return '서명 열쇠가 있는 자리와 비밀번호를 확인해 주세요';
    case 'diskFull':
      return '디스크에 공간이 부족합니다';
    case 'unknown':
      return null;
  }
}
