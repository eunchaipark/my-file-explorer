import { CircleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { count } from '../../lib/format';
import { host } from '../../lib/host';
import { explain } from '../../lib/messages';
import { core, isRemote, useCore } from '../../state/core';
import { closeDialog, report } from '../../state/ui';
import { Button, Name } from '../parts';
import { Dialog } from './Dialog';

const MOST = 200;

/** 다 하지 못한 일. 끝난 것과 실패한 것을 나누어 알리고, 실패한 것만 다시 시도한다. */
export function Failures({ id }: { id: number }) {
  const job = useCore((state) => state.jobs.find((other) => other.id === id));
  useEffect(() => {
    if (!job) closeDialog();
  }, [job]);
  if (!job) return null;
  const { failures } = job;
  const has = (code: string) => failures.some((failure) => failure.error.code === code);
  const run = (work: () => Promise<void>) => () => {
    closeDialog();
    void work().catch(report);
  };
  const dismiss = () => host.dismissJob(id);
  const deleteForever = async () => {
    const paths = failures.filter((failure) => failure.error.code === 'noRecycleBin').map((failure) => failure.path);
    await dismiss();
    await host.delete(paths);
  };
  const done = job.filesDone;
  return (
    <Dialog
      title={`${count(failures.length)}개를 처리하지 못했습니다`}
      body={has('noRecycleBin') ? '휴지통에 넣을 수 없는 위치입니다. 완전히 삭제하면 되돌릴 수 없습니다.' : done > 0 ? `${count(done)}개는 끝났습니다.` : undefined}
      onClose={closeDialog}
      footer={
        <>
          <Button onClick={run(dismiss)}>건너뛰기</Button>
          {has('noRecycleBin') ? <Button kind="danger" onClick={run(deleteForever)}>완전히 삭제</Button>
            : has('accessDenied') && core().onWindows && !failures.some((failure) => isRemote(failure.path)) ? (
              <>
                <Button onClick={run(() => host.retryJob(id))}>다시 시도</Button>
                <Button kind="primary" autoFocus onClick={run(() => host.elevateJob(id))}>관리자 권한으로 계속</Button>
              </>
            ) : <Button kind="primary" autoFocus onClick={run(() => host.retryJob(id))}>다시 시도</Button>}
        </>
      }
    >
      {failures.slice(0, MOST).map((failure, i) => (
        <div key={i} className="failure">
          <CircleAlert size={16} strokeWidth={1.5} />
          <div>
            <Name text={failure.name.normalize('NFC')} />
            <small>{explain(failure.error)}</small>
          </div>
        </div>
      ))}
      {failures.length > MOST && <p className="preview-names">외 {count(failures.length - MOST)}개</p>}
    </Dialog>
  );
}
