import { useEffect, useRef, useState } from 'react';
import type { Address, AppError, Connection } from '../../bindings/core';
import { NOT_A_FOLDER } from '../../actions';
import { host, toAppError } from '../../lib/host';
import { explainConnect } from '../../lib/messages';
import { activePane, folder, go } from '../../state/tabs';
import { closeDialog, report } from '../../state/ui';
import { Fold } from '../Fold';
import { Button, CheckRow } from '../parts';
import { Dialog } from './Dialog';
import { Field, useAttempt } from './Field';

const EXAMPLE = '\\\\192.168.0.10\\자료';

/** 아이디나 비밀번호를 고치면 풀리는 문제 */
const isAboutLogin = ({ code }: AppError) =>
  ['loginNeeded', 'wrongPassword', 'loginRefused', 'loginConflict', 'accessDenied'].includes(code);

const NOTES: Record<Address['kind'], string> = {
  share: '공유 폴더(SMB)로 연결합니다', sftp: 'SFTP 주소는 아직 연결할 수 없습니다', ftp: 'FTP 주소는 아직 연결할 수 없습니다', website: NOT_A_FOLDER,
};

interface Props {
  /** 미리 적어 둘 주소 */
  address: Address | null;
  /** 연결한 다음 그 폴더를 열 쪽 */
  pane: string | null;
  /** 이미 등록한 것을 고칠 때 */
  connection?: Connection;
}

/** 주소 연결과 주소 편집. 실제로 연결해 보고 되면 저장한다. */
export function ConnectDialog({ address, pane, connection }: Props) {
  const [typed, setTyped] = useState(false);
  const [text, setText] = useState(connection?.path ?? address?.path ?? '');
  const [found, setFound] = useState<Address | null>(connection ? { kind: 'share', path: connection.path, name: '', user: null } : address);
  const [user, setUser] = useState(connection?.user ?? address?.user ?? '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState(connection?.renamed ? connection.name : '');
  const [save, setSave] = useState(connection?.user ? connection.saved : true);
  const [readOnly, setReadOnly] = useState(connection?.readOnly ?? true);
  const [guestToo, setGuestToo] = useState(connection?.guest ?? false);
  const [problem, setProblem] = useState<{ about: 'address' | 'login'; text: string } | null>(null);
  const { busy, run } = useAttempt();
  const fields = { address: useRef<HTMLInputElement>(null), user: useRef<HTMLInputElement>(null), password: useRef<HTMLInputElement>(null) };

  // 적는 대로 어떤 주소인지 알아본다. 접속하지는 않는다.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(async () => {
      const next = await host.readAddress(text).catch(() => null);
      if (!live) return;
      setFound(next);
      if (next?.user) setUser((before) => before || next.user!);
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text]);

  const kept = connection?.user != null && user.trim() === connection.user && password === '';
  const connect = async (guest: boolean) => {
    if (busy) return;
    const now = await host.readAddress(text).catch(() => null);
    setFound(now);
    if (now?.kind !== 'share') {
      if (!now) setProblem({ about: 'address', text: `${EXAMPLE}처럼 적어 주세요` });
      return fields.address.current?.focus();
    }
    const login = { guest, user: guest ? '' : user.trim(), password: guest || kept ? null : password, save };
    const draft = { address: text, name: name.trim(), login, readOnly };
    try {
      const made = await run((task) => (connection ? host.editConnection(task, connection.id, draft) : host.addConnection(task, draft)));
      closeDialog();
      if (!connection) go(pane ?? activePane().id, folder(made.path));
    } catch (failed) {
      const error = toAppError(failed);
      const about = isAboutLogin(error) ? 'login' : 'address';
      setProblem({ about, text: explainConnect(error, now.path) });
      if (about === 'login') setGuestToo(true);
      const wrong = about === 'address' ? fields.address : user.trim() ? fields.password : fields.user;
      wrong.current?.focus();
      wrong.current?.select();
    }
  };
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    setTyped(true);
    setProblem(null);
  };

  const web = found?.kind === 'website';
  return (
    <Dialog
      title={connection ? '주소 편집' : '주소 연결'} start={address && !connection ? fields.user : fields.address} keep={typed || busy}
      onSubmit={() => void connect(connection?.guest === true && !user.trim())}
      footer={
        <>
          {guestToo && !web && (
            <span data-start=""><Button kind="plain" disabled={busy} onClick={() => void connect(true)}>손님으로 접속</Button></span>
          )}
          <Button onClick={closeDialog}>취소</Button>
          {web ? <Button kind="primary" onClick={() => void host.openWebsite(found.path).then(closeDialog, report)}>브라우저에서 열기</Button> : (
            <Button type="submit" kind="primary" disabled={busy || (found !== null && found.kind !== 'share')}>
              {busy ? '연결하는 중' : connection ? '저장' : '연결'}
            </Button>
          )}
        </>
      }
    >
      <Field
        ref={fields.address} label="주소" value={text} placeholder={EXAMPLE} onChange={edit(setText)}
        problem={problem?.about === 'address' ? problem.text : null} note={found && NOTES[found.kind]}
      />
      <Fold open={found?.kind === 'share'}>
        <div className="entry-pair">
          <Field ref={fields.user} label="아이디" value={user} placeholder="비우면 Windows 계정" onChange={edit(setUser)} aria-invalid={problem?.about === 'login'} />
          <Field
            ref={fields.password} label="비밀번호" secret value={password} placeholder={kept && connection?.saved ? '저장한 비밀번호' : undefined}
            onChange={edit(setPassword)} aria-invalid={problem?.about === 'login'}
          />
        </div>
        <Fold open={problem?.about === 'login'}><p className="problem" role="alert">{problem?.text}</p></Fold>
        <Field label="표시 이름" value={name} placeholder={found?.name} onChange={edit(setName)} />
        <div className="checks">
          <CheckRow checked={save} label="비밀번호 저장" onChange={setSave} />
          <CheckRow checked={readOnly} label="보기 전용" onChange={setReadOnly} />
        </div>
      </Fold>
    </Dialog>
  );
}
