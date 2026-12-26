/** 문제가 생겼을 때 보여 줄 말. 무엇이 안 되는지 한 줄로 적는다. */

import type { AppError, Job } from '../bindings/core';
import { doneText } from './clean';
import { count, quoted, toward, withAnd } from './format';
import { computerOf, isLinux, nameOf, serverOf } from './paths';

/** 파일을 옮기거나 고치다 생긴 문제 */
export function explain(error: AppError): string {
  const name = error.path ? `‘${nameOf(error.path).normalize('NFC')}’ 항목` : '항목';
  switch (error.code) {
    case 'notFound':
      return `${name}을 찾을 수 없습니다`;
    case 'accessDenied':
      return `${name}을 바꿀 권한이 없습니다`;
    case 'inUse':
      return `${error.program ? `${error.program}에서` : '다른 프로그램이'} 사용하고 있어 바꿀 수 없습니다`;
    case 'diskFull':
      return '공간이 부족해 복사를 멈췄습니다';
    case 'disconnected': {
      const computer = error.path && computerOf(error.path);
      return computer ? `${withAnd(computer)} 연결이 끊겼습니다` : '연결이 끊긴 디스크입니다';
    }
    case 'notConnected':
      return '아직 연결하지 않은 주소입니다';
    case 'loginNeeded':
    case 'wrongPassword':
      return '로그인이 필요합니다';
    case 'readOnly':
      return '보기 전용으로 연결되어 있습니다';
    case 'noRecycleBin':
      return '휴지통에 넣을 수 없는 위치입니다';
    default:
      return error.message;
  }
}

/** 미리 보여 주지 못한 까닭 */
export function explainPreview(error: AppError): string {
  switch (error.code) {
    case 'notFound':
      return '파일을 찾을 수 없습니다';
    case 'accessDenied':
      return '이 파일을 열 권한이 없습니다';
    case 'unsupported':
      return '미리보기를 지원하지 않는 형식입니다';
    case 'locked':
      return '암호가 걸린 문서입니다';
    case 'inUse':
      return `${error.program ? `${error.program}에서` : '다른 프로그램이'} 사용하고 있어 볼 수 없습니다`;
    case 'disconnected':
    case 'notConnected':
    case 'loginNeeded':
    case 'wrongPassword':
    case 'loginRefused':
    case 'loginConflict':
      return error.code === 'disconnected' ? explain(error) : explainConnect(error, error.path ?? '');
    default:
      return '파일을 읽을 수 없습니다';
  }
}

/** 주소에 연결하거나 로그인하지 못한 까닭. `path`는 연결하려던 주소다. */
export function explainConnect(error: AppError, path: string): string {
  const computer = computerOf(path) || nameOf(path);
  switch (error.code) {
    case 'wrongPassword':
      return '아이디나 비밀번호가 맞지 않습니다';
    case 'loginNeeded':
      return '아이디와 비밀번호를 입력해야 열 수 있습니다';
    case 'accessDenied':
      return '이 아이디로는 볼 수 없는 폴더입니다';
    case 'loginConflict':
      return `${computer}에 이미 다른 아이디로 접속해 있습니다. 그 연결을 끊은 다음 다시 시도해 주세요`;
    case 'notFound':
      return `${computer}에서 공유 폴더를 찾을 수 없습니다`;
    case 'disconnected':
      return `${computer}에 연결할 수 없습니다. 주소와 네트워크를 확인해 주세요`;
    case 'notConnected':
      return '아직 연결하지 않았습니다';
    default:
      return error.message || `${computer}에 연결할 수 없습니다`;
  }
}

/** 폴더를 열지 못했을 때 목록 자리에 적는 말 */
export function explainFolder(error: AppError, path: string): string {
  const computer = computerOf(path);
  if (computer !== null) {
    if (isLinux(computer) && error.code !== 'notFound') return 'Linux를 열 수 없습니다';
    if (computer === '') return '네트워크를 볼 수 없습니다';
    if (['accessDenied', 'loginNeeded', 'wrongPassword', 'loginRefused'].includes(error.code)) {
      return `‘${computer}’에 로그인해야 볼 수 있습니다`;
    }
    if (serverOf(path) !== null || error.code === 'disconnected') {
      return `‘${computer}’에 연결할 수 없습니다. 주소와 네트워크를 확인해 주세요`;
    }
  }
  switch (error.code) {
    case 'notFound':
      return '폴더를 찾을 수 없습니다';
    case 'accessDenied':
      return '이 폴더를 열 권한이 없습니다';
    case 'disconnected':
      return '연결이 끊긴 디스크입니다';
    default:
      return '폴더를 열 수 없습니다';
  }
}

const VERB: Record<Job['kind'], [doing: string, done: string]> = {
  copy: ['복사 중', '복사했습니다'],
  move: ['이동 중', '옮겼습니다'],
  trash: ['휴지통으로 이동 중', '휴지통으로 옮겼습니다'],
  delete: ['삭제 중', '완전히 삭제했습니다'],
  restore: ['복원 중', '원래 자리로 되돌렸습니다'],
  undo: ['실행 취소 중', '실행을 취소했습니다'],
  redo: ['다시 실행 중', '다시 실행했습니다'],
  build: ['만드는 중', '만들었습니다'],
  bundle: ['묶는 중', '묶었습니다'],
  unpack: ['압축 푸는 중', '압축을 풀었습니다'],
  pack: ['압축하는 중', '압축했습니다'],
  tidy: ['정리 중', '정리했습니다'],
  clean: ['비우는 중', '비웠습니다'],
};

/** 되돌리기와 다시 실행은 무엇을 했는지 이름 대신 일로 말한다. 디스크 정리는 여러 곳의 것을 한꺼번에 비워서 부를 이름이 없다. */
const isPlain = (job: Job) => job.kind === 'undo' || job.kind === 'redo' || job.kind === 'clean';

/** 진행 막대에 적는 말. ‘4개’와 ‘복사 중’. 하나뿐이면 앞의 것은 이름이라 길면 가운데를 줄인다. */
export function doing(job: Job): [what: string, doing: string] {
  const what = isPlain(job) ? '' : job.count === 1 ? job.firstName.normalize('NFC') : `${count(job.count)}개`;
  switch (job.phase) {
    case 'preparing':
      return [what, isPlain(job) ? VERB[job.kind][0] : '준비 중'];
    case 'needsDecision':
      return ['', '같은 이름의 항목이 있습니다'];
    case 'waiting':
      return [what, '차례를 기다리는 중'];
    case 'paused':
      return [what, '일시 정지'];
    case 'disconnected':
      return ['', '연결이 끊겨 기다리는 중'];
    case 'diskFull':
      return ['', job.kind === 'copy' || job.kind === 'move' ? '공간이 부족해 복사를 멈췄습니다' : '공간이 부족해 멈췄습니다'];
    case 'done':
    case 'cancelled':
      return ['', `${count(job.failures.length)}개를 처리하지 못했습니다`];
    default:
      return [what, job.verifying ? '확인 중' : VERB[job.kind][0]];
  }
}

/** 다른 곳을 가리키는 링크는 푼 자리 밖을 건드릴 수 있어 zip에 넣지도, 풀지도 않는다. */
export const linksText = (links: number) => `다른 곳을 가리키는 링크 ${count(links)}개는 뺐습니다`;

/** 끝난 뒤의 알림. ‘3개 항목을 휴지통으로 옮겼습니다’ */
export function finished(job: Job): string {
  const verb = VERB[job.kind][1];
  if (job.cleaned && (job.phase !== 'cancelled' || job.cleaned.freed || job.cleaned.moved)) return doneText(job.cleaned);
  if (isPlain(job) && job.kind !== 'clean') return verb;
  if (job.phase === 'cancelled') return '작업을 그만두었습니다';
  if (job.kind === 'tidy') return `‘${job.firstName.normalize('NFC')}’ 폴더를 ${verb}`;
  const without = job.links ? `. ${linksText(job.links)}` : '';
  if (job.kind === 'bundle' || job.kind === 'pack') return `${quoted(nameOf(job.results[0] ?? '').normalize('NFC'), toward)} ${verb}${without}`;
  const what = job.count === 1 ? `‘${job.firstName.normalize('NFC')}’` : `${count(job.count)}개`;
  if (job.kind === 'unpack') return `${what}의 ${verb}${without}`;
  return `${what} 항목을 ${verb}`;
}
