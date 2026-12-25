/** 형식마다 따로 만든 보기가 함께 지키는 약속 */

import type { AppError, Entry } from '../../bindings/core';
import { toAppError } from '../../lib/host';
import { explainPreview } from '../../lib/messages';
import { LockedError } from '../../lib/paged';
import { notify } from '../../state/ui';

export interface ViewerProps {
  entry: Entry;
  /** 지금 보이는지. 앞의 것이 아직 보이는 동안 숨어서 준비할 때는 거짓이다. */
  on: boolean;
  /** 처음 보여 줄 것이 다 그려졌다. */
  onReady: () => void;
  /** 보여 주지 못한다. 핵심이 준 오류나 `Trouble`을 넘긴다. */
  onTrouble: (error: unknown) => void;
}

/** 보여 주지 못한 까닭과, 그때 할 수 있는 일 */
export interface Trouble {
  text: string;
  next: 'open' | 'retry' | 'leave';
}

export const BROKEN: Trouble = { text: '파일을 읽을 수 없습니다', next: 'open' };
export const UNSUPPORTED: Trouble = { text: '미리보기를 지원하지 않는 형식입니다', next: 'open' };

const LOST: AppError['code'][] = ['disconnected', 'notConnected', 'loginNeeded', 'wrongPassword', 'loginRefused', 'loginConflict', 'inUse'];

export function troubleOf(error: unknown): Trouble {
  if (typeof error === 'object' && error !== null && 'next' in error) return error as Trouble;
  const problem = error instanceof LockedError ? { ...toAppError(error), code: 'locked' as const } : toAppError(error);
  const next = problem.code === 'notFound' ? 'leave' : LOST.includes(problem.code) ? 'retry' : 'open';
  return { text: explainPreview(problem), next };
}

/** 이 컴퓨터에 없는 글꼴이 쓰였다고 한 번 알린다. 돌려준 함수를 부르면 거둔다. */
export const tellMissing = (names: string[]) =>
  notify(`‘${names[0]}’${names.length > 1 ? ` 외 ${names.length - 1}개` : ''} 글꼴이 없어 모양이 다를 수 있습니다`);
