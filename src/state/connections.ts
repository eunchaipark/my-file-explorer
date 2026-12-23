/** 등록한 주소. 로그인이나 수정 허용이 필요하면 여기서 묻고, 하려던 일을 그대로 이어서 하게 한다. */

import type { AppError, Connection, ErrorCode } from '../bindings/core';
import { host, recoverWith } from '../lib/host';
import { isInside, samePath } from '../lib/paths';
import { connectionOf, core, useCore } from './core';
import { readAgain } from './dirs';
import { followMoved, leavePlace } from './tabs';
import { useUi, type Asking } from './ui';

/** 로그인 창에서 풀 수 있는 문제 */
const LOGIN: ErrorCode[] = ['loginNeeded', 'wrongPassword', 'loginRefused'];
/** 접속이 끊긴 것과 같아서, 보던 목록은 두고 다시 이으면 되는 문제 */
const BROKEN: ErrorCode[] = [...LOGIN, 'loginConflict', 'disconnected', 'notConnected'];

export const needsLogin = (error: AppError) => LOGIN.includes(error.code);
export const isBroken = (error: AppError) => BROKEN.includes(error.code);

const asked = new Map<string, Promise<boolean>>();
let turn: Promise<unknown> = Promise.resolve();

/** 여러 곳에서 같은 것을 기다리면 한 번만 묻고, 서로 다른 것은 차례로 묻는다. */
function ask(about: Asking): Promise<boolean> {
  const key = `${about.kind} ${about.connection.id}`;
  const before = asked.get(key);
  if (before) return before;
  const show = () => new Promise<boolean>((answer) => useUi.setState({ question: { ...about, answer }, menu: null }));
  const answered = turn.then(show).finally(() => {
    asked.delete(key);
    useUi.setState({ question: null });
  });
  asked.set(key, answered);
  turn = answered;
  return answered;
}

/** 로그인 창을 띄운다. 로그인했으면 참이고, 그때는 이미 접속해 있다. */
export const askLogin = (connection: Connection, error: AppError) => ask({ kind: 'login', connection, error });

/** 바꾸거나 지우기 전에 부른다. 보기 전용으로 연결한 곳이면 수정을 허용할지 묻는다. */
export async function mayChange(paths: string[]): Promise<boolean> {
  for (const path of paths) {
    const connection = connectionOf(core(), path);
    if (!connection?.readOnly) continue;
    if (!(await ask({ kind: 'allow', connection }))) return false;
    await host.setReadOnly(connection.id, false);
    useCore.setState({ connections: core().connections.map((item) => (item.id === connection.id ? { ...item, readOnly: false } : item)) });
  }
  return true;
}

recoverWith(async (error) => {
  const connection = error.path === null ? undefined : connectionOf(core(), error.path);
  if (!connection) return 'pass';
  if (needsLogin(error)) return (await askLogin(connection, error)) ? 'again' : 'declined';
  if (error.code === 'readOnly') return (await mayChange([error.path!])) ? 'again' : 'declined';
  return 'pass';
});

/** 등록한 주소가 달라졌다. 보고 있던 탭과 묻고 있던 창도 함께 맞춘다. */
export function onConnections(next: Connection[]) {
  const before = core().connections;
  useCore.setState({ connections: next });
  for (const old of before) {
    const now = next.find((item) => item.id === old.id);
    if (!now) leavePlace(old.path);
    else if (!samePath(old.path, now.path)) followMoved([[old.path, now.path]]);
    if (now?.live && !old.live) readAgain((path) => isInside(path, now.path));
  }
  const { question } = useUi.getState();
  const now = next.find((item) => item.id === question?.connection.id);
  // 다른 창에서 먼저 답했거나 목록에서 뺐으면 더 묻지 않는다.
  if (question && !now) question.answer(false);
  else if (question?.kind === 'login' && now?.live && !question.connection.live) question.answer(true);
}
