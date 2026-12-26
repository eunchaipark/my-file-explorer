/** 잠긴 zip의 비밀번호를 묻는 창과, 고른 것을 zip으로 만드는 창 */

import { useRef, useState } from 'react';
import { count, object, quoted } from '../../lib/format';
import { host, toAppError } from '../../lib/host';
import { nameOf, splitName } from '../../lib/paths';
import { core, placeName } from '../../state/core';
import { closeDialog, openDialog, report, useUi, type Dialog as Open } from '../../state/ui';
import { isClosed, unpack } from '../../zip';
import { Fold } from '../Fold';
import { Button, CheckRow } from '../parts';
import { Cancel, Dialog } from './Dialog';
import { Field } from './Field';

/** 틀려도 닫지 않고 그 자리에서 다시 적게 한다. */
export function UnlockDialog({ zip, paths, dest, passwords }: Open & { kind: 'unlock' }) {
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const submit = async () => {
    if (busy) return;
    if (password) {
      setBusy(true);
      if (await unpack(paths, dest, [...passwords, password], zip)) return;
      setBusy(false);
      setProblem('비밀번호가 맞지 않습니다');
    }
    input.current?.focus();
    input.current?.select();
  };
  return (
    <Dialog
      title="비밀번호가 필요합니다" body={`${quoted(nameOf(zip).normalize('NFC'), object)} 풀 비밀번호를 적어 주세요.`}
      start={input} keep={password !== '' || busy} onSubmit={() => void submit()}
      footer={<><Cancel /><Button type="submit" kind="primary" disabled={busy}>압축 풀기</Button></>}
    >
      <Field ref={input} label="비밀번호" secret value={password} problem={problem} onChange={(value) => { setPassword(value); setProblem(null); }} />
    </Dialog>
  );
}

/** 다른 프로그램마다 한글 비밀번호를 다르게 적어서, 받은 사람이 맞게 적어도 열리지 않을 수 있다. */
const isPlain = (password: string) => /^[ -~]*$/.test(password);

type Problem = { at: 'name' | 'dest' | 'password'; text: string };

/** 이름과 만들 곳은 이미 적혀 있어서 Enter만 눌러도 된다. */
export function PackDialog(dialog: Open & { kind: 'pack' }) {
  const { paths, plan } = dialog;
  const [typed, setTyped] = useState(dialog.name);
  const [locks, setLocks] = useState(dialog.password !== null);
  const [password, setPassword] = useState(dialog.password ?? '');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [first, second] = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  const name = typed ?? plan.name;
  const at = (place: Problem['at']) => (problem?.at === place ? problem.text : null);
  const edit = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setProblem(null);
  };
  const refuse = (found: Problem) => {
    setProblem(found);
    (found.at === 'name' ? first : found.at === 'password' ? second : null)?.current?.focus();
  };

  const submit = async () => {
    if (busy) return;
    if (locks && !password) return refuse({ at: 'password', text: '비밀번호를 적어 주세요' });
    if (locks && !isPlain(password)) return second.current?.focus();
    setBusy(true);
    try {
      await host.pack(paths, plan.dest, name, locks ? password : null);
      closeDialog();
    } catch (error) {
      setBusy(false);
      const failed = toAppError(error);
      if (failed.code === 'invalidName' || failed.code === 'alreadyExists') refuse({ at: 'name', text: failed.message });
      else if (isClosed(failed.code)) refuse({ at: 'dest', text: '이 폴더에는 쓸 수 없습니다. 다른 폴더를 골라 주세요' });
      else {
        closeDialog();
        report(failed);
      }
    }
  };
  const move = () => {
    const back = (dest: string) => openDialog({ ...dialog, name: typed, password: locks ? password : null, plan: { ...plan, dest } });
    openDialog({
      kind: 'pickFolder', title: '어디에 만들까요?', action: '선택', start: plan.dest, back: () => back(plan.dest),
      done: (dest) => {
        back(dest);
        // 고치지 않은 이름은 그 폴더에서 쓸 수 있는 것으로 바꾼다.
        void host.planPack(paths, dest).then(
          (found) => useUi.setState(({ dialog: now }) => (now?.kind === 'pack' && now.paths === paths ? { dialog: { ...now, plan: found } } : {})),
          report,
        );
      },
    });
  };

  const what = paths.length > 1 ? `${count(paths.length)}개` : `‘${nameOf(paths[0]!).normalize('NFC')}’`;
  return (
    <Dialog
      title={`${what} 압축하기`} body="zip 파일 하나로 만듭니다. 고른 것은 그대로 남습니다."
      start={first} keep={typed !== null || password !== '' || busy} onSubmit={() => void submit()}
      footer={<><Cancel /><Button type="submit" kind="primary" disabled={busy}>압축하기</Button></>}
    >
      <Field
        ref={first} label="이름" value={name} problem={at('name')} onChange={edit(setTyped)}
        onFocus={(event) => event.target.setSelectionRange(0, splitName(name, false)[0].length)}
      />
      <h3>만들 곳</h3>
      <div className="setting">
        <div>
          <span className="cut" data-tip={plan.dest}>{placeName(core(), plan.dest)}</span>
          <small className="cut" data-tip={plan.dest}>{plan.dest}</small>
        </div>
        <Button onClick={move}>바꾸기</Button>
      </div>
      <Fold open={at('dest') !== null}><p className="problem" role="alert">{at('dest')}</p></Fold>
      <CheckRow checked={locks} label="비밀번호 걸기" hint="비밀번호를 아는 사람만 풀 수 있습니다." onChange={edit(setLocks)} />
      <Fold open={locks}>
        <div className="under">
          <Field
            ref={second} label="비밀번호" secret value={password} autoFocus={dialog.password === null}
            problem={at('password') ?? (isPlain(password) ? null : '영문, 숫자, 기호로 적어 주세요. 한글 비밀번호는 다른 프로그램에서 열리지 않을 수 있습니다')}
            onChange={edit(setPassword)}
          />
          <p className="note">잊으면 풀 방법이 없습니다.</p>
          <p className="note">안에 든 파일의 이름은 비밀번호 없이도 보입니다.</p>
          <p className="note">Windows에 들어 있는 압축 폴더로는 풀리지 않습니다. 이 앱이나 다른 압축 프로그램으로 풉니다.</p>
        </div>
      </Fold>
    </Dialog>
  );
}
