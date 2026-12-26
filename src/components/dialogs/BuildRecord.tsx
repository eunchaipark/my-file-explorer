/** 빌드가 어디까지 되었는지와 빌드 도구가 적은 것. 실패했으면 까닭도 함께 보여 준다. */

import { ChevronDown, ExternalLink, FolderOpen, SquareTerminal, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openTerminal } from '../../actions';
import { build, showResults } from '../../build';
import type { BuildProgress, Job } from '../../bindings/core';
import { object, spent } from '../../lib/format';
import { host } from '../../lib/host';
import { explainTrouble, GOALS, SIGNING, warningFor } from '../../lib/projects';
import { nameOf } from '../../lib/paths';
import { core, useCore } from '../../state/core';
import { closeDialog, report } from '../../state/ui';
import { Fold } from '../Fold';
import { Button, CopyButton, FileIcon, Name, useElapsed } from '../parts';
import { Dialog } from './Dialog';

export function BuildRecord({ id }: { id: number }) {
  const job = useCore((state) => state.jobs.find((other) => other.id === id));
  // 그만두었거나 다시 만들기 시작하면 볼 것이 없어진다.
  useEffect(() => {
    if (!job?.build) closeDialog();
  }, [job]);
  return job?.build ? <Record job={job} build={job.build} /> : null;
}

function Record({ job, build: { project, goal, since, trouble, caution } }: { job: Job; build: BuildProgress }) {
  const over = job.phase === 'done';
  const waiting = job.phase === 'waiting';
  const failed = job.failures.length > 0;
  const [open, setOpen] = useState(!over);
  const elapsed = useElapsed(since, !over);
  const what = object(GOALS[goal].name);
  const title = waiting ? '차례를 기다리는 중' : !over ? `${what} 만드는 중` : failed ? `${what} 만들지 못했습니다` : `${what} 만들었습니다`;
  const text = async () => ((await host.buildLog(job.id, 0))?.lines ?? []).join('\r\n');
  const name = job.firstName.normalize('NFC');
  const todo = trouble && explainTrouble(trouble);
  return (
    <Dialog
      wide title={title} body={over || waiting ? name : `${name} · ${spent(elapsed)}`}
      footer={
        <>
          <span data-start=""><CopyButton text={text}>기록 복사</CopyButton></span>
          {!over && <Button onClick={() => void host.cancelJob(job.id).catch(report)}>빌드 그만두기</Button>}
          <Button kind={over ? undefined : 'primary'} autoFocus={!over} onClick={closeDialog}>닫기</Button>
          {failed && core().onWindows && <Button icon={SquareTerminal} onClick={() => openTerminal(project)}>터미널에서 열기</Button>}
          {failed && <Button kind="primary" autoFocus onClick={() => void build(project, goal)}>다시 시도</Button>}
          {over && !failed && job.results.length > 0 && (
            <Button kind="primary" icon={FolderOpen} autoFocus onClick={() => { closeDialog(); showResults(job); }}>폴더에서 보기</Button>
          )}
        </>
      }
    >
      <Fold open={failed}>
        {todo && <p>{todo}</p>}
        <pre className="reason">{job.failures[0]?.error.message}</pre>
      </Fold>
      <Fold open={over && !failed}>
        {job.results.map((path) => (
          <div key={path} className="made"><FileIcon entry={{ name: nameOf(path), path, isDir: false }} /><Name text={nameOf(path).normalize('NFC')} /></div>
        ))}
        {!job.results.length && <p>만든 파일이 어디에 있는지 아래 기록에서 확인해 주세요</p>}
        {caution && <p className="caution"><TriangleAlert size={16} strokeWidth={1.5} /><span>{warningFor(caution, goal)}</span></p>}
        {caution && caution !== 'devServer' && (
          <div className="helps"><Button icon={ExternalLink} onClick={() => void host.openWebsite(SIGNING).catch(report)}>서명하는 방법 보기</Button></div>
        )}
      </Fold>
      <Fold open={over}>
        <button type="button" className="turn" aria-expanded={open} onClick={() => setOpen(!open)}>
          기록 전체 보기<ChevronDown size={14} strokeWidth={1.5} data-up={open || undefined} />
        </button>
      </Fold>
      <Fold open={open}><Log id={job.id} live={!over} /></Fold>
    </Dialog>
  );
}

/** 이만큼 안쪽이면 맨 아래를 보고 있는 것으로 친다. */
const NEAR = 24;

/** 빌드 도구가 적은 그대로. 새로 적은 줄만 이어 붙여서, 길어져도 느려지지 않고 골라 둔 글자도 풀리지 않는다. */
function Log({ id, live }: { id: number; live: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const next = useRef(0);
  useEffect(() => {
    let wanted = true;
    let timer = 0;
    const read = async () => {
      const log = await host.buildLog(id, next.current).catch(() => null);
      const view = box.current;
      if (!wanted || !log || !view) return;
      if (log.lines.length) {
        // 위로 올려 보고 있으면 그 자리에 둔다.
        const atEnd = view.scrollHeight - view.scrollTop - view.clientHeight < NEAR;
        view.append(Object.assign(document.createElement('div'), { textContent: log.lines.map((line) => `${line}\n`).join('') }));
        next.current = log.first + log.lines.length;
        if (atEnd) view.scrollTop = view.scrollHeight;
      }
      if (live) timer = window.setTimeout(read, 500);
    };
    void read();
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
  }, [id, live]);
  return <div ref={box} className="log" role="log" aria-label="빌드 기록" tabIndex={0} />;
}
