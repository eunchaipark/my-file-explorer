import { useEffect, useRef, useState } from 'react';
import { undo } from '../../actions';
import { host, toAppError } from '../../lib/host';
import { explain } from '../../lib/messages';
import { splitName } from '../../lib/paths';
import { useCore } from '../../state/core';
import { activePane, folder, go } from '../../state/tabs';
import { closeDialog, notify, report, useUi, type Dialog as Open } from '../../state/ui';
import { AskBuild, ObstacleDialog } from './BuildDialogs';
import { BuildRecord } from './BuildRecord';
import { BundleDialog } from './BundleDialog';
import { Conflicts } from './Conflicts';
import { ConnectDialog } from './ConnectDialog';
import { Cancel, Dialog, Scrim } from './Dialog';
import { Failures } from './Failures';
import { checkFolder, FolderPicker } from './FolderPicker';
import { LoginDialog } from './LoginDialog';
import { Notices } from './Notices';
import { SettingsDialog } from './SettingsDialog';
import { PackDialog, UnlockDialog } from './ZipDialogs';
import { Fold } from '../Fold';
import { Installing } from '../Update';
import { Button, splitMiddle } from '../parts';

/** 지금 떠 있는 입력 창. 같은 이름을 묻는 창은 작업이 멈춰 있는 동안 늘 나온다. */
export function Dialogs() {
  const dialog = useUi((state) => state.dialog);
  const question = useUi((state) => state.question);
  const clash = useCore((state) => state.jobs.find((job) => job.phase === 'needsDecision' && job.window === state.window));
  const installing = useCore((state) => state.update.phase === 'installing');
  return (
    <>
      {(clash || dialog) && <Scrim />}
      {clash && <Conflicts key={clash.id} job={clash} />}
      {dialog && <One dialog={dialog} />}
      {(question || installing) && <Scrim top />}
      {question?.kind === 'login' && <LoginDialog key={question.connection.id} {...question} />}
      {question?.kind === 'allow' && <Allow name={question.connection.name} answer={question.answer} />}
      {installing && <Installing />}
    </>
  );
}

/** 보기 전용으로 연결한 곳을 바꾸려 할 때 */
function Allow({ name, answer }: { name: string; answer: (yes: boolean) => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title="보기 전용으로 연결되어 있습니다" top start={yes} onClose={() => answer(false)} onSubmit={() => answer(true)}
      body={`‘${name}’에 있는 파일을 올리고, 이름을 바꾸고, 지울 수 있게 할까요?`}
      footer={<><Cancel onClick={() => answer(false)} /><Button ref={yes} type="submit" kind="primary">수정 허용</Button></>}
    />
  );
}

function One({ dialog }: { dialog: Open }) {
  switch (dialog.kind) {
    case 'confirm':
      return <Confirm {...dialog} />;
    case 'addFavorite':
      return <AddFavorite path={dialog.path} />;
    case 'label':
      return <Label {...dialog} />;
    case 'connect':
      return <ConnectDialog address={dialog.address} pane={dialog.pane} />;
    case 'editConnection':
      return <ConnectDialog address={null} pane={null} connection={dialog.connection} />;
    case 'relocate':
      return <Relocate path={dialog.path} />;
    case 'pickFolder':
      return <PickFolder {...dialog} />;
    case 'renameMany':
      return <RenameMany paths={dialog.paths} name={dialog.name} />;
    case 'failures':
      return <Failures id={dialog.job} />;
    case 'askBuild':
      return <AskBuild {...dialog} />;
    case 'obstacle':
      return <ObstacleDialog {...dialog} />;
    case 'notices':
      return <Notices />;
    case 'record':
      return <BuildRecord id={dialog.job} />;
    case 'bundle':
      return <BundleDialog {...dialog} />;
    case 'unlock':
      return <UnlockDialog key={dialog.zip} {...dialog} />;
    case 'pack':
      return <PackDialog {...dialog} />;
    case 'settings':
      return <SettingsDialog />;
    case 'closing':
      return <Closing />;
  }
}

function Confirm({ title, body, action, danger, answer }: Open & { kind: 'confirm' }) {
  return (
    <Dialog
      title={title} body={body} onClose={() => answer(false)} onSubmit={() => answer(true)}
      footer={<><Cancel onClick={() => answer(false)} /><Button type="submit" kind={danger ? 'danger' : 'primary'} autoFocus>{action}</Button></>}
    />
  );
}

function AddFavorite({ path }: { path: string | null }) {
  const [value, setValue] = useState(path ?? '');
  const [label, setLabel] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    const checked = await checkFolder(value);
    if ('problem' in checked) return setProblem(checked.problem);
    try {
      if (!(await host.addFavorite(checked.path, label.trim() || null))) return setProblem('이미 등록한 폴더입니다');
      closeDialog();
      notify('즐겨찾기에 등록했습니다');
    } catch (error) {
      setProblem(explain(toAppError(error)));
    }
  };
  return (
    <Dialog title="폴더 등록" onSubmit={() => void submit()} footer={<><Cancel /><Button type="submit" kind="primary">등록</Button></>}>
      <FolderPicker value={value} problem={problem} onChange={(next) => { setValue(next); setProblem(null); }} />
      <label>
        <span>표시 이름</span>
        <input className="field" value={label} placeholder="비워 두면 폴더 이름을 씁니다" spellCheck={false} onChange={(event) => setLabel(event.target.value)} />
      </label>
    </Dialog>
  );
}

/** 즐겨찾기와 연결의 표시 이름을 바꾼다. */
function Label({ name, body, hint, done }: Open & { kind: 'label' }) {
  const [label, setLabel] = useState(name);
  const submit = () => {
    closeDialog();
    void done(label.trim()).catch(report);
  };
  return (
    <Dialog
      title="표시 이름 변경" body={body} onSubmit={submit}
      footer={<><Cancel /><Button type="submit" kind="primary">변경</Button></>}
    >
      <label>
        <span>표시 이름</span>
        <input
          className="field" value={label} placeholder={hint} spellCheck={false} autoFocus
          onFocus={(event) => event.target.select()} onChange={(event) => setLabel(event.target.value)}
        />
      </label>
    </Dialog>
  );
}

function PickFolder({ title, body, action, start, done, back = closeDialog }: Open & { kind: 'pickFolder' }) {
  const [value, setValue] = useState(start ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    const checked = await checkFolder(value);
    if ('problem' in checked) return setProblem(checked.problem);
    closeDialog();
    done(checked.path);
  };
  return (
    <Dialog
      title={title} body={body} onClose={back} onSubmit={() => void submit()}
      footer={<><Cancel onClick={back} /><Button type="submit" kind="primary">{action}</Button></>}
    >
      <FolderPicker value={value} problem={problem} onChange={(next) => { setValue(next); setProblem(null); }} />
    </Dialog>
  );
}

/** 사라진 폴더의 즐겨찾기를 새 자리로 바꾼다. */
function Relocate({ path }: { path: string }) {
  return (
    <PickFolder
      kind="pickFolder" title="위치 다시 지정" action="지정" start={null}
      done={(to) => void host.relocateFavorite(path, to).then(() => go(activePane().id, folder(to)), report)}
    />
  );
}

function RenameMany({ paths, name }: { paths: string[]; name: string }) {
  const [base, setBase] = useState(() => splitName(name.normalize('NFC'), false)[0]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ext = splitName(name, false)[1];
  const submit = async () => {
    setBusy(true);
    try {
      await host.renameMany(paths, base.trim());
      closeDialog();
      notify(`${paths.length}개의 이름을 바꿨습니다`, { label: '실행 취소', run: undo });
    } catch (error) {
      setProblem(explain(toAppError(error)));
      setBusy(false);
    }
  };
  const example = (n: number) => splitMiddle(`${base.trim()} (${n})${ext}`).join('');
  return (
    <Dialog
      title={`${paths.length}개의 이름을 한꺼번에 변경`} body="뒤에 번호가 붙고, 확장자는 그대로입니다." onSubmit={() => void submit()}
      footer={<><Cancel /><Button type="submit" kind="primary" disabled={busy || !base.trim()}>변경</Button></>}
    >
      <label>
        <span>새 이름</span>
        <input
          className="field" value={base} spellCheck={false} autoFocus aria-invalid={problem !== null}
          onFocus={(event) => event.target.select()} onChange={(event) => { setBase(event.target.value); setProblem(null); }}
        />
      </label>
      <Fold open={problem !== null}><p className="problem" role="alert">{problem}</p></Fold>
      <Fold open={problem === null && base.trim() !== ''}>
        <p className="preview-names">{example(1)}, {example(2)}{paths.length > 2 && ', …'}</p>
      </Fold>
    </Dialog>
  );
}

function Closing() {
  const jobs = useCore((state) => state.jobs);
  const left = jobs.filter((job) => job.phase !== 'done' && job.phase !== 'cancelled');
  const count = left.length;
  const failed = jobs.some((job) => job.failures.length > 0);
  const leave = (finish: boolean) => {
    closeDialog();
    void host.leave(finish).catch(report);
  };
  // 묻는 동안 모두 끝났으면 처음에 누른 대로 닫는다. 옮기지 못한 파일이 있으면 그것부터 보여 준다.
  useEffect(() => {
    if (count > 0) return;
    if (failed) closeDialog();
    else leave(true);
  }, [count, failed]);
  return (
    <Dialog
      title="아직 끝나지 않은 작업이 있습니다"
      body={left.every((job) => job.build)
        ? '빌드를 마저 끝내고 닫을까요? 그만두면 앱이 만들어지지 않습니다.'
        : `${count}개 작업을 마저 끝내고 닫을까요? 그만두면 이미 끝난 파일은 그대로 두고, 남은 파일은 원래 자리에 남습니다.`}
      footer={
        <>
          <span data-start=""><Cancel /></span>
          <Button onClick={() => leave(false)}>그만두고 닫기</Button>
          <Button kind="primary" autoFocus onClick={() => leave(true)}>끝내고 닫기</Button>
        </>
      }
    />
  );
}

