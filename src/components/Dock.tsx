import { Copy, FolderOpen, Pause, Pencil, Play, RotateCcw, Scissors, Trash2, X } from 'lucide-react';
import { useEffect } from 'react';
import * as act from '../actions';
import type { Job } from '../bindings/core';
import { remaining } from '../lib/format';
import { host } from '../lib/host';
import { doing } from '../lib/messages';
import { openMoveMenu } from '../menus';
import { changeSettings, useCore } from '../state/core';
import { activePane, placeOf, setSelection, useTabs, type Pane } from '../state/tabs';
import { openDialog, report, useUi } from '../state/ui';
import { useShallow } from 'zustand/react/shallow';
import { Bar, Button, IconButton, Name } from './parts';

const isOver = (job: Job) => job.phase === 'done' || job.phase === 'cancelled';

/** 이 창에서 시작한 일. 문제없이 끝난 것은 알림으로 대신한다. */
const useJobs = () =>
  useCore(useShallow((state) => state.jobs.filter((job) => job.window === state.window && (!isOver(job) || job.failures.length > 0))));

const useMany = () =>
  useTabs((state) => {
    const pane = state.tabs.length ? activePane(state) : null;
    return pane && !['home', 'network'].includes(placeOf(pane).kind) && pane.selected.size > 1 ? pane : null;
  });

/** 아래 도구막대가 떠 있는지. 목록은 그만큼 자리를 더 둔다. */
export function useDocked() {
  const jobs = useJobs().length > 0;
  const many = useMany() !== null;
  return jobs || many;
}

export function Dock() {
  const jobs = useJobs();
  const many = useMany();
  return (
    <div className="dock">
      <ToastView />
      {jobs.length > 0 && <Jobs jobs={jobs} />}
      {many && <Tools pane={many} />}
    </div>
  );
}

function Jobs({ jobs }: { jobs: Job[] }) {
  const open = useUi((state) => state.jobsOpen);
  const [first] = jobs;
  if (jobs.length === 1 || !open) {
    return (
      <div className="pill jobs" data-one="" role="status">
        <JobLine job={first!} more={jobs.length - 1} />
      </div>
    );
  }
  return (
    <div className="pill jobs" role="status">
      {jobs.map((job) => <JobLine key={job.id} job={job} more={job === first ? -1 : 0} />)}
    </div>
  );
}

/** `more`는 접혀 있는 나머지 작업 수. 음수면 펼쳐져 있다는 뜻이다. */
function JobLine({ job, more }: { job: Job; more: number }) {
  const percent = Math.floor(job.progress * 100);
  const stopped = job.phase === 'paused' || job.phase === 'diskFull';
  const moving = job.phase === 'running' || stopped;
  const [what, text] = doing(job);
  return (
    <div className="job">
      <span className="job-text">{what && <Name text={what} />}{' '}<span className="cut" data-tip={text}>{text}</span></span>
      {moving && <Bar value={job.progress} label="진행률" />}
      {moving && (
        <small>
          {percent}%{job.phase === 'running' && job.etaSecs !== null && ` · ${remaining(job.etaSecs)}`}
        </small>
      )}
      <div>
        {more !== 0 && (
          <Button kind="plain" onClick={() => useUi.setState({ jobsOpen: more > 0 })}>{more > 0 ? `외 ${more}건` : '접기'}</Button>
        )}
        {job.phase === 'diskFull' && (
          <Button kind="plain" onClick={() => (act.isNarrow() ? useUi.setState({ panelOver: true }) : changeSettings({ rightPanel: true }))}>저장 공간 보기</Button>
        )}
        {isOver(job) ? (
          <>
            <Button kind="plain" onClick={() => openDialog({ kind: 'failures', job: job.id })}>자세히</Button>
            <IconButton icon={X} label="닫기" small onClick={() => void host.dismissJob(job.id)} />
          </>
        ) : (
          <>
            {moving && (
              <IconButton
                icon={stopped ? Play : Pause} label={stopped ? '계속' : '일시 정지'} small
                onClick={() => void host.pauseJob(job.id, !stopped).catch(report)}
              />
            )}
            <IconButton icon={X} label="취소" small onClick={() => void host.cancelJob(job.id).catch(report)} />
          </>
        )}
      </div>
    </div>
  );
}

/** 두 개 이상 고르면 나오는 버튼들. 개수와 크기는 맨 아래 줄에 있다. */
function Tools({ pane }: { pane: Pane }) {
  const paths = [...pane.selected];
  const tool = (label: string, Icon: typeof Copy, run: (event: React.MouseEvent<HTMLElement>) => void) => (
    <button type="button" className="button" aria-label={label} data-tip={label} onClick={run}>
      <Icon size={16} strokeWidth={1.5} /><span>{label}</span>
    </button>
  );
  return (
    <div className="pill" data-tools="" role="toolbar" aria-label="고른 항목">
      {placeOf(pane).kind === 'trash' ? (
        <>
          {tool('복원', RotateCcw, () => void host.restore(paths).catch(report))}
          {tool('완전 삭제', Trash2, () => void act.purgeTrash(paths, paths.length))}
        </>
      ) : (
        <>
          {tool('잘라내기', Scissors, () => act.copyFiles(paths, true))}
          {tool('복사', Copy, () => act.copyFiles(paths, false))}
          {tool('다른 폴더로', FolderOpen, (event) => {
            const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
            void openMoveMenu(paths, { x, y, width, height });
          })}
          {tool('이름 변경', Pencil, () => act.renameSelected(pane))}
          {tool('휴지통으로 이동', Trash2, () => act.trashFiles(paths))}
        </>
      )}
      <IconButton icon={X} label="선택 해제" keys="Esc" onClick={() => setSelection(pane.id, [])} />
    </div>
  );
}

/** 한 줄로 3초. 되돌릴 수 있으면 6초 */
function ToastView() {
  const toast = useUi((state) => state.toast);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => useUi.setState((state) => (state.toast === toast ? { toast: null } : state)), toast.action ? 6000 : 3000);
    return () => clearTimeout(timer);
  }, [toast]);
  if (!toast) return null;
  return (
    <div key={toast.id} className="toast" role="status">
      <span>{toast.text}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action!.run();
            useUi.setState({ toast: null });
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
