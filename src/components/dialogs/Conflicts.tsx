import { useState } from 'react';
import type { Conflict, ConflictChoice, FileBrief, Job } from '../../bindings/core';
import { count, fileSize, fullDate } from '../../lib/format';
import { host } from '../../lib/host';
import { nameOf } from '../../lib/paths';
import { report } from '../../state/ui';
import { Button, Name, Segmented } from '../parts';
import { Dialog } from './Dialog';

const CHOICES: { value: ConflictChoice; label: string }[] = [
  { value: 'keepBoth', label: '둘 다 보관' }, { value: 'replace', label: '바꾸기' }, { value: 'skip', label: '건너뛰기' },
];

/** 한 번에 그리는 수. 나머지는 위에서 고른 대로 한다. */
const MOST = 100;

/** 같은 이름이 있을 때. 조용히 덮어쓰지 않고 크기와 날짜를 견주어 보고 고르게 한다. */
export function Conflicts({ job }: { job: Job }) {
  const { conflicts } = job;
  const [all, setAll] = useState<ConflictChoice>('keepBoth');
  const [each, setEach] = useState<Record<number, ConflictChoice>>({});
  const allowed = (conflict: Conflict, choice: ConflictChoice) => (choice === 'replace' && !conflict.canReplace ? 'keepBoth' : choice);
  const choiceOf = (conflict: Conflict) => allowed(conflict, each[conflict.id] ?? all);
  const answer = (choose: (conflict: Conflict) => ConflictChoice) =>
    void host.decide(job.id, conflicts.map((conflict) => ({ id: conflict.id, choice: choose(conflict) }))).catch(report);
  const cancel = () => void host.cancelJob(job.id).catch(report);
  const [only] = conflicts;

  if (conflicts.length === 1 && only) {
    return (
      <Dialog
        title="같은 이름이 이미 있습니다" onClose={cancel}
        footer={
          <>
            <span data-start=""><Button onClick={cancel}>취소</Button></span>
            <Button onClick={() => answer(() => 'skip')}>건너뛰기</Button>
            {only.canReplace && <Button onClick={() => answer(() => 'replace')}>바꾸기</Button>}
            <Button kind="primary" autoFocus onClick={() => answer(() => 'keepBoth')}>둘 다 보관</Button>
          </>
        }
      >
        <div className="clash"><header><Name text={only.source.name} isDir={only.source.isDir} /></header><Compare conflict={only} /></div>
      </Dialog>
    );
  }
  return (
    <Dialog
      title={`같은 이름이 ${count(conflicts.length)}개 있습니다`} onClose={cancel} onSubmit={() => answer(choiceOf)}
      footer={<><Button onClick={cancel}>취소</Button><Button type="submit" kind="primary">계속</Button></>}
    >
      <div className="clash-all">
        모두
        <Segmented label="모두에 적용" value={all} options={CHOICES} onChange={(choice) => { setAll(choice); setEach({}); }} />
      </div>
      {conflicts.slice(0, MOST).map((conflict) => (
        <div key={conflict.id} className="clash">
          <header>
            <Name text={conflict.source.name} isDir={conflict.source.isDir} />
            <Segmented
              label={`${conflict.source.name} 처리 방법`} value={choiceOf(conflict)}
              options={CHOICES.filter(({ value }) => value !== 'replace' || conflict.canReplace)}
              onChange={(choice) => setEach((before) => ({ ...before, [conflict.id]: choice }))}
            />
          </header>
          <Compare conflict={conflict} />
        </div>
      ))}
      {conflicts.length > MOST && <p className="preview-names">나머지 {count(conflicts.length - MOST)}개는 ‘모두’에서 고른 대로 합니다</p>}
    </Dialog>
  );
}

function Compare({ conflict: { source, target } }: { conflict: Conflict }) {
  const side = (title: string, mine: FileBrief, other: FileBrief) => (
    <div>
      <small>{title}</small>
      <b className="cut" data-tip={mine.path}>{nameOf(mine.path.slice(0, -mine.name.length - 1)) || mine.path}</b>
      <small>{fullDate(mine.modified)} {mine.modified > other.modified && <i>최신</i>}</small>
      {!mine.isDir && <small>{fileSize(mine.size)} {!other.isDir && mine.size > other.size && <i>더 큼</i>}</small>}
    </div>
  );
  return <div className="compare">{side('가져올 항목', source, target)}{side('이미 있는 항목', target, source)}</div>;
}
