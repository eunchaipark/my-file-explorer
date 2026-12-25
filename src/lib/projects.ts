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

/** 무엇에 쓰는 것인지. 같은 시험용이라도 무엇으로 만든 앱인지에 따라 다르다. */
export function useOf(goal: BuildGoal, kind: ProjectKind): string {
  if (goal === 'storeBundle') return 'Play 스토어에 올리는 파일입니다';
  if (kind === 'android') return goal === 'testApk' ? '휴대폰에 바로 설치해 볼 수 있습니다' : '프로젝트에 서명 열쇠를 넣어 두어야 설치됩니다';
  if (goal === 'releaseApk') return '휴대폰에 바로 설치할 수 있습니다';
  return kind === 'flutter' ? '문제를 찾을 때 씁니다. 배포용보다 느립니다' : '컴퓨터에서 개발 서버를 켜 두어야 열립니다';
}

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

function javaRemedy({ gradle, from, to, found }: BuildNeeds & { kind: 'java' }): Remedy {
  const range = to === null ? `JDK ${from} 이상` : from === to ? `JDK ${from}` : `JDK ${from}~${to}`;
  const has = found.length ? `이 컴퓨터에는 JDK ${found.join(', ')}만 있습니다.` : '이 컴퓨터에서는 찾지 못했습니다.';
  const title = `${subject(range)} 필요합니다`;
  const why = `앱을 만드는 도구${gradle && `(Gradle ${gradle})`}가 쓰는 자바입니다. ${has}`;
  const fits = (version: number) => version >= from && (to === null || version <= to);
  if (fits(IN_STUDIO) && !found.includes(IN_STUDIO)) {
    return { title, body: `${why} Android 스튜디오를 설치하면 함께 깔립니다.`, site: STUDIO };
  }
  const version = LASTING.find((version) => version <= 21 && fits(version)) ?? LASTING.find(fits) ?? from;
  return { title, body: why, site: { label: `JDK ${version} 받기`, url: `https://adoptium.net/temurin/releases/?version=${version}` } };
}

/** 무엇이 막는지와 어떻게 하면 되는지 */
export function remedyFor(obstacle: Obstacle, project: Project): Remedy {
  switch (obstacle.kind) {
    case 'java':
      return javaRemedy(obstacle);
    case 'androidSdk':
      return { title: 'Android SDK가 필요합니다', body: '이 컴퓨터에서는 찾지 못했습니다. Android 스튜디오를 설치하고 한 번 켜면 함께 깔립니다.', site: STUDIO };
    case 'flutter':
      return {
        title: 'Flutter가 필요합니다', body: '이 컴퓨터에서는 찾지 못했습니다. 설치하고 PATH에 넣은 다음 다시 확인해 주세요.',
        site: { label: 'Flutter 설치 안내', url: 'https://docs.flutter.dev/get-started/install' },
      };
    case 'libraries':
      return {
        title: '라이브러리를 먼저 내려받아야 합니다', body: '이 프로젝트가 쓰는 라이브러리가 아직 없습니다. 터미널에서 이 명령을 실행하면 내려받습니다.',
        command: obstacle.command,
      };
    case 'plainPath':
      return {
        title: '경로에 한글이 있으면 만들 수 없습니다',
        body: 'Windows의 Android 도구는 영어와 숫자로만 된 경로에서 돌아갑니다. C:\\dev처럼 영어 이름으로 된 폴더로 프로젝트를 옮겨 주세요.', carry: 'move',
      };
    case 'far':
      return { title: '내 컴퓨터에 있는 프로젝트만 만들 수 있습니다', body: '내 컴퓨터로 복사한 다음 거기서 만들어 주세요.', carry: 'copy' };
    case 'noAndroid':
      return project.kind === 'flutter' ? {
        title: '이 프로젝트에는 Android 폴더가 없습니다', body: '터미널에서 이 명령을 실행하면 생깁니다.', command: 'flutter create --platforms=android .',
      } : {
        title: '이 프로젝트에는 Android 폴더가 없습니다', body: 'Expo로 만든 프로젝트라면 터미널에서 이 명령을 실행해 만들 수 있습니다.',
        command: 'npx expo prebuild --platform android',
      };
    case 'noWrapper':
      return {
        title: '빌드를 시작하는 파일이 없습니다',
        body: '프로젝트에 gradlew.bat이 있어야 합니다. 받은 프로젝트라면 빠진 파일이 없는지 확인해 주세요. Android 스튜디오에서 프로젝트를 한 번 열어도 생깁니다.',
      };
  }
}

// ── 만드는 동안과 그다음 ──────────────────────────────────────

/** 만든 파일. ‘app-debug.apk’, ‘app-arm64-v8a-release.apk 외 2개’ */
export const madeName = ({ results }: Pick<Job, 'results'>): [name: string, more: string] =>
  [nameOf(results[0] ?? '').normalize('NFC'), results.length > 1 ? ` 외 ${results.length - 1}개` : ''];

/** 만든 파일을 쓰기 전에 알아야 하는 것. 짧게 적은 것과 어떻게 하면 되는지 */
export function warningFor(caution: BuildCaution, goal: BuildGoal): [short: string, help: string] {
  switch (caution) {
    case 'unsigned':
      return [
        goal === 'storeBundle' ? '서명이 없어 스토어에 올릴 수 없습니다' : '서명이 없어 설치할 수 없습니다',
        `프로젝트에 서명 열쇠를 정해 두지 않았습니다. Android 스튜디오의 Build 메뉴에 있는 Generate Signed App Bundle or APK에서 열쇠를 만들 수 있습니다.${
          goal === 'storeBundle' ? '' : ' 휴대폰에서 시험해 보는 것이라면 시험용 APK로 충분합니다.'}`,
      ];
    case 'testKey':
      return [
        '시험용 열쇠로 서명해 스토어에 올릴 수 없습니다',
        '휴대폰에서 돌려 보는 데는 문제가 없지만, Play 스토어는 받아 주지 않습니다. 프로젝트의 배포용 서명 설정에 내 열쇠를 넣어 주세요.',
      ];
    case 'devServer':
      return [
        '컴퓨터에서 개발 서버를 켜 두어야 열립니다',
        '프로젝트 폴더에서 개발 서버(npm start)를 켜고 휴대폰을 같은 네트워크나 USB로 연결해 주세요. 휴대폰에서 따로 쓰려면 배포용 APK를 만들어 주세요.',
      ];
  }
}

/** 빌드가 실패한 까닭과 어떻게 하면 되는지 */
export function explainTrouble(trouble: BuildTrouble | null): string {
  switch (trouble) {
    case 'code':
      return '코드에 고칠 곳이 있습니다. 어디인지 아래에 적혀 있습니다.';
    case 'network':
      return '필요한 것을 인터넷에서 내려받지 못했습니다. 연결을 확인하고 다시 시도해 주세요.';
    case 'license':
      return 'Android SDK의 사용 조건에 아직 동의하지 않았습니다. Android 스튜디오에서 이 프로젝트를 한 번 열면 필요한 것을 설치하면서 동의할 수 있습니다.';
    case 'androidSdk':
      return '필요한 Android SDK가 깔려 있지 않습니다. Android 스튜디오에서 이 프로젝트를 한 번 열면 설치됩니다.';
    case 'java':
      return '프로젝트에 맞는 JDK가 아닙니다. 필요한 버전이 아래에 적혀 있습니다.';
    case 'signing':
      return '서명 설정이 맞지 않습니다. 열쇠 파일이 있는 자리와 비밀번호를 확인해 주세요.';
    case 'diskFull':
      return '디스크에 공간이 부족합니다. 공간을 비우고 다시 시도해 주세요.';
    default:
      return '빌드 도구가 적은 것을 보고 까닭을 확인해 주세요.';
  }
}
