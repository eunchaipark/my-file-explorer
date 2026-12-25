/** 용량 살펴보기의 줄. 위쪽 막대 바로 아래에서, 보고 있는 폴더의 전체 크기와 얼마나 셌는지 알려 준다. */

import { Pause, Play, RotateCw, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { SurveyView } from '../bindings/core';
import { count, fileSize } from '../lib/format';
import { useLeave } from '../lib/motion';
import { pathKey, samePath } from '../lib/paths';
import { useCore } from '../state/core';
import { useDirs } from '../state/dirs';
import { countAgain, followSurvey, pauseSurvey, seenBy, useSurvey } from '../state/survey';
import { endSurvey, folderOf, showLargest, type Pane, type Survey } from '../state/tabs';
import { Bar, IconButton, Segmented } from './parts';

export function SurveyBar({ pane, survey }: { pane: Pane; survey: Survey }) {
  const bar = useLeave<HTMLDivElement>('fade');
  const dir = folderOf(pane)!;
  const largest = survey.largest === true;
  // 다른 폴더로 막 들어왔으면 그 폴더의 것이 올 때까지 앞의 것을 둔다.
  const last = useRef<SurveyView>(undefined);
  const view = useSurvey((state) => seenBy(state, pane)) ?? last.current;
  last.current = view;
  const used = useCore((state) => {
    const disk = state.disks.find((item) => samePath(item.path, survey.root));
    return disk ? disk.total - disk.free : 0;
  });
  // 폴더를 연 다음에 센다. 로그인이나 접속은 폴더를 열 때 끝난다.
  const listed = useDirs((state) => state[pathKey(dir)]?.listed === true);
  useEffect(() => (listed ? followSurvey(pane.id, survey.root, dir, largest) : undefined), [pane.id, survey.root, dir, largest, listed]);

  const counting = view !== undefined && !view.done;
  // 디스크를 세는 중이면 쓰고 있는 자리에서 얼마나 셌는지 안다. 다 세기 전에는 100%라고 하지 않는다.
  const part = view && used ? Math.min(view.counted / used, 0.99) : null;
  return (
    <div ref={bar} className="survey" role="group" aria-label="용량 살펴보기">
      <Segmented
        label="볼 것" value={largest ? 'files' : 'folders'} onChange={(value) => showLargest(pane.id, value === 'files')}
        options={[{ value: 'folders', label: '폴더별' }, { value: 'files', label: '큰 파일' }]}
      />
      {view && (
        <p className="cut">
          <strong>{fileSize(view.bytes)}</strong>
          <small>파일 {count(view.files)}개</small>
        </p>
      )}
      {counting && (
        <div className="survey-part">
          <small>{view.paused ? '멈춤' : '세는 중'}{part !== null && ` ${Math.floor(part * 100)}%`}</small>
          {part !== null && <Bar value={part} label="센 정도" />}
        </div>
      )}
      <div>
        {counting
          ? <IconButton icon={view.paused ? Play : Pause} label={view.paused ? '이어서 세기' : '멈추기'} onClick={() => pauseSurvey(survey.root, !view.paused)} />
          : <IconButton icon={RotateCw} label="처음부터 다시 세기" disabled={!view} onClick={() => countAgain(survey.root)} />}
        <IconButton icon={X} label="용량 그만 보기" onClick={() => endSurvey(pane.id)} />
      </div>
    </div>
  );
}
