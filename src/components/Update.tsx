/** 새 버전 알림. 한 번 누르면 받아서 설치하고 앱이 다시 켜지는 것까지 이어진다. */

import { X } from 'lucide-react';
import { useState } from 'react';
import type { UpdateState } from '../bindings/core';
import { host, toAppError } from '../lib/host';
import { changeSettings, useCore } from '../state/core';
import { report } from '../state/ui';
import { Dialog } from './dialogs/Dialog';
import { Fold } from './Fold';
import { Bar, Button, CheckRow, IconButton } from './parts';

const install = () => void host.installUpdate().catch(report);
const cancel = () => void host.cancelUpdate().catch(report);

const isWorking = ({ phase }: UpdateState) => phase !== 'idle' && phase !== 'checking';

function doing({ phase, progress }: UpdateState): string {
  switch (phase) {
    case 'downloading':
      return progress ? `내려받는 중 ${Math.round(progress * 100)}%` : '내려받는 중';
    case 'waiting':
      return '하던 작업이 끝나면 설치합니다';
    default:
      return '설치하는 중';
  }
}

/** 사이드바 맨 아래. 새 버전이 나왔을 때만 보인다. */
export function UpdateCard() {
  const update = useCore((state) => state.update);
  const working = isWorking(update);
  return (
    <Fold open={update.found !== null}>
      <div className="side-update">
        <div>
          <span role="status">{working ? doing(update) : `새 버전 ${update.found?.version}`}</span>
          {!working && <Button kind="primary" onClick={install}>업데이트</Button>}
          {working && update.phase !== 'installing' && <IconButton icon={X} label="업데이트 취소" small onClick={cancel} />}
        </div>
        <Fold open={update.phase === 'downloading'}><Bar value={update.progress} label="내려받기" /></Fold>
      </div>
    </Fold>
  );
}

/** 설치 프로그램이 앱을 끄기 직전에 모든 창에 나온다. 새 일을 시작하지 못하게 막기도 한다. */
export function Installing() {
  return <Dialog title="새 버전을 설치합니다" body="앱이 잠깐 꺼졌다가, 지금 열어 둔 창과 탭 그대로 다시 켜집니다." top onClose={() => {}} />;
}

/** 설정 창의 한 구역 */
export function UpdateSettings() {
  const update = useCore((state) => state.update);
  const automatic = useCore((state) => state.settings.checkUpdates);
  const [answer, setAnswer] = useState('');
  const { found, phase } = update;
  const check = async () => {
    setAnswer('');
    try {
      await host.checkUpdate();
      setAnswer('최신 버전입니다');
    } catch (error) {
      setAnswer(toAppError(error).message);
    }
  };
  const status = !update.supported ? '직접 빌드한 앱이라 새 버전을 확인하지 않습니다'
    : phase === 'checking' ? '확인하는 중'
    : isWorking(update) ? doing(update)
    : found ? `${found.version} 버전이 나왔습니다`
    : answer;
  const changes = (found?.notes ?? '').split('\n').map((line) => line.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean);
  return (
    <>
      <div className="setting">
        <div>버전 {update.version}{status && <small role="status">{status}</small>}</div>
        {update.supported && (isWorking(update) ? phase !== 'installing' && <Button onClick={cancel}>취소</Button>
          : found ? <Button kind="primary" onClick={install}>업데이트</Button>
          : <Button disabled={phase === 'checking'} onClick={() => void check()}>업데이트 확인</Button>)}
      </div>
      <Fold open={changes.length > 0}>
        <ul className="changes" aria-label="바뀐 점">{changes.map((line, index) => <li key={index}>{line}</li>)}</ul>
      </Fold>
      {update.supported && (
        <CheckRow
          checked={automatic} label="새 버전 자동으로 확인" hint="GitHub에 새 버전이 있는지만 물어봅니다."
          onChange={(on) => {
            changeSettings({ checkUpdates: on });
            if (on && !found) void check();
          }}
        />
      )}
    </>
  );
}
