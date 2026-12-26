/** 압축 풀기와 압축하기. 무엇을 어디에 할지, 비밀번호는 무엇인지 정해서 핵심에 시킨다. */

import { isLocked } from './actions';
import { host, toAppError } from './lib/host';
import { closeDialog, openDialog, report, useUi } from './state/ui';

/** 고른 폴더에는 쓸 수 없다는 뜻의 문제 */
export const isClosed = (code: string) => code === 'accessDenied' || code === 'readOnly';

/**
 * zip을 저마다 제 옆에 푼다. `dest`를 골랐으면 모두 그 폴더에 푼다. 비밀번호나 다른 폴더를 물어야 하면, 맞는 답을 받을 때까지 아무것도
 * 풀지 않는다. `asked`는 방금 적은 비밀번호로 열려던 zip이다. 그래도 열리지 않으면 `false`를 돌려준다.
 */
export async function unpack(paths: string[], dest: string | null = null, passwords: string[] = [], asked?: string): Promise<boolean> {
  const askFolder = () => openDialog({
    kind: 'pickFolder', title: '이 폴더에는 쓸 수 없습니다', body: '압축을 풀 폴더를 골라 주세요.', action: '압축 풀기', start: null,
    done: (to) => void unpack(paths, to, passwords),
  });
  // 보기 전용으로 연결한 곳에는 풀 수 없다. 고치게 할지 묻는 대신 풀 곳을 묻는다.
  if (dest === null && paths.some((path) => isLocked(path))) return askFolder(), true;
  try {
    await host.unpack(paths, dest, passwords);
    if (useUi.getState().dialog?.kind === 'unlock') closeDialog();
  } catch (error) {
    const { code, path } = toAppError(error);
    if (code === 'locked' && path) {
      if (path === asked) return false;
      openDialog({ kind: 'unlock', zip: path, paths, dest, passwords });
    } else if (isClosed(code)) askFolder();
    else {
      if (asked) closeDialog();
      report(error);
    }
  }
  return true;
}

export const chooseWhereToUnpack = (paths: string[], start: string | null) => openDialog({
  kind: 'pickFolder', title: '어디에 풀까요?', action: '압축 풀기', start, done: (dest) => void unpack(paths, dest),
});

/** 이름과 만들 곳을 미리 적은 창을 띄운다. */
export async function askPack(paths: string[]) {
  try {
    openDialog({ kind: 'pack', paths, plan: await host.planPack(paths, null), name: null, password: null });
  } catch (error) {
    report(error);
  }
}
