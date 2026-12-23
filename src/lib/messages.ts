/** 문제가 생겼을 때 보여 줄 말. 무엇이 안 되는지 한 줄로 적는다. */

import type { AppError, Job } from '../bindings/core';
import { count } from './format';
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
    case 'disconnected':
      return '연결이 끊긴 디스크입니다';
    case 'noRecycleBin':
      return '휴지통에 넣을 수 없는 위치입니다';
    default:
      return error.message;
  }
}

/** 폴더를 열지 못했을 때 목록 자리에 적는 말 */
export function explainFolder(error: AppError, path: string): string {
  const computer = computerOf(path);
  if (computer !== null) {
    if (isLinux(computer) && error.code !== 'notFound') return 'Linux를 열 수 없습니다';
    if (computer === '') return '네트워크를 볼 수 없습니다';
    if (error.code === 'accessDenied') {
      return `‘${computer}’에서 볼 권한이 없습니다. 로그인이 필요하면 기본 탐색기로 열어 로그인해 주세요`;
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
};

/** 되돌리기와 다시 실행은 무엇을 했는지 이름 대신 일로 말한다. */
const isPlain = (job: Job) => job.kind === 'undo' || job.kind === 'redo';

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
      return ['', '연결이 끊긴 디스크를 기다리는 중'];
    case 'diskFull':
      return ['', '공간이 부족해 복사를 멈췄습니다'];
    case 'done':
    case 'cancelled':
      return ['', `${count(job.failures.length)}개를 처리하지 못했습니다`];
    default:
      return [what, job.verifying ? '확인 중' : VERB[job.kind][0]];
  }
}

/** 끝난 뒤의 알림. ‘3개 항목을 휴지통으로 옮겼습니다’ */
export function finished(job: Job): string {
  const verb = VERB[job.kind][1];
  if (isPlain(job)) return verb;
  const what = job.count === 1 ? `‘${job.firstName.normalize('NFC')}’` : `${count(job.count)}개`;
  return job.phase === 'cancelled' ? '작업을 그만두었습니다' : `${what} 항목을 ${verb}`;
}
