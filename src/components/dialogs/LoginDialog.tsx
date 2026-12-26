import { Network } from 'lucide-react';
import { useRef, useState } from 'react';
import type { AppError, Connection } from '../../bindings/core';
import { brief } from '../../lib/format';
import { host, toAppError } from '../../lib/host';
import { explainConnect } from '../../lib/messages';
import { Button, CheckRow } from '../parts';
import { Dialog } from './Dialog';
import { Field, useAttempt } from './Field';

interface Props {
  connection: Connection;
  /** 로그인이 필요해진 까닭 */
  error: AppError;
  answer: (yes: boolean) => void;
}

/** 로그인이 필요할 때 보던 화면 위에 뜨는 창. 틀려도 닫지 않고, 들어가면 하려던 일이 이어진다. */
export function LoginDialog({ connection, error, answer }: Props) {
  const { path, name } = connection;
  const [typed, setTyped] = useState(false);
  const [user, setUser] = useState(connection.user ?? '');
  const [password, setPassword] = useState('');
  // 지난번에 저장하지 않기로 했으면 이번에도 그대로 둔다.
  const [save, setSave] = useState(connection.user === null || connection.saved);
  const [problem, setProblem] = useState(error.code === 'loginNeeded' ? null : explainConnect(error, path));
  const { busy, run } = useAttempt();
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);

  const enter = async (guest: boolean) => {
    if (busy) return;
    if (!guest && !user.trim()) return first.current?.focus();
    try {
      await run((task) => host.logIn(task, path, guest ? { guest, user: '', password: null, save: false } : { guest, user: user.trim(), password, save }));
      answer(true);
    } catch (failed) {
      setProblem(explainConnect(toAppError(failed), path));
      second.current?.focus();
      second.current?.select();
    }
  };
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    setTyped(true);
    setProblem(null);
  };

  return (
    <Dialog
      title={`${brief(name)}에 로그인`} body={path} icon={Network} start={user && error.code !== 'accessDenied' ? second : first} keep={typed || busy} top
      onClose={() => answer(false)} onSubmit={() => void enter(false)}
      footer={
        <>
          <span data-start=""><Button kind="plain" disabled={busy} onClick={() => void enter(true)}>손님으로 접속</Button></span>
          <Button onClick={() => answer(false)}>취소</Button>
          <Button type="submit" kind="primary" disabled={busy}>{busy ? '로그인 중' : '로그인'}</Button>
        </>
      }
    >
      <Field ref={first} label="아이디" value={user} onChange={edit(setUser)} />
      <Field ref={second} label="비밀번호" secret value={password} problem={problem} onChange={edit(setPassword)} />
      <div className="checks"><CheckRow checked={save} label="비밀번호 저장" onChange={setSave} /></div>
    </Dialog>
  );
}
