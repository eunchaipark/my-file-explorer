/** 빌드하기 전에 띄우는 창. 갖춰야 하는 것을 알리고, 처음 실행하는 명령을 보여 주며 묻는다. */

import { ExternalLink, FolderOpen, SquareTerminal, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { chooseFolder, openTerminal } from '../../actions';
import { agree, build } from '../../build';
import { host } from '../../lib/host';
import { GOALS, remedyFor, useOf } from '../../lib/projects';
import { core } from '../../state/core';
import { report, type Dialog as Open } from '../../state/ui';
import { Fold } from '../Fold';
import { Button, CopyButton } from '../parts';
import { Cancel, Dialog } from './Dialog';

/** 실행할 명령을 적힌 그대로 보여 주는 칸 */
const Command = ({ text, copies }: { text: string; copies?: boolean }) => (
  <div className="command"><code>{text}</code>{copies && <CopyButton text={() => text} />}</div>
);

/** 이 프로젝트에서 처음 실행하는 명령이다. 무엇을 어디서 실행하는지 보여 주고 묻는다. */
export function AskBuild({ plan }: Open & { kind: 'askBuild' }) {
  const { project, goal, folder, command, downloaded } = plan;
  const safe = useRef<HTMLButtonElement>(null);
  const run = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title={`‘${project.name.normalize('NFC')}’에서 빌드를 실행할까요?`}
      body="프로젝트에 든 빌드 스크립트가 이 컴퓨터에서 실행됩니다. 직접 만들었거나 믿을 수 있는 프로젝트일 때만 실행해 주세요."
      // 받은 프로젝트는 Enter를 잘못 눌러 실행하지 않게 한다.
      start={downloaded ? safe : run} onSubmit={() => agree(plan)}
      footer={<><Cancel ref={safe} /><Button ref={run} type="submit" kind="primary">빌드 실행</Button></>}
    >
      {downloaded && (
        <p className="caution"><TriangleAlert size={16} strokeWidth={1.5} /><span>인터넷에서 받은 프로젝트입니다. 누가 만들었는지 먼저 확인해 주세요.</span></p>
      )}
      <Command text={command} />
      <dl className="terms">
        <dt>만드는 것</dt><dd>{GOALS[goal].name}. {useOf(goal, project.kind)}</dd>
        <dt>실행할 폴더</dt><dd>{folder}</dd>
      </dl>
      <p className="note">처음에는 필요한 것을 인터넷에서 내려받느라 오래 걸릴 수 있습니다. 이 프로젝트에서 같은 명령은 다음부터 묻지 않습니다.</p>
    </Dialog>
  );
}

/** 아직 만들 수 없는 까닭과, 어떻게 하면 되는지 */
export function ObstacleDialog({ project, goal, obstacle, tries }: Open & { kind: 'obstacle' }) {
  const { title, body, command, site, carry } = remedyFor(obstacle, project);
  const [checking, setChecking] = useState(false);
  const still = tries > 0 && !checking;
  const main = useRef<HTMLButtonElement>(null);
  const again = async () => {
    setChecking(true);
    await build(project.path, goal, { kind: obstacle.kind, tries });
    setChecking(false);
  };
  return (
    <Dialog
      title={title} body={body} start={main} onSubmit={() => (carry ? chooseFolder(carry, [project.path]) : void again())}
      footer={
        <>
          <Cancel />
          {carry
            ? <Button ref={main} type="submit" kind="primary" icon={FolderOpen}>{carry === 'move' ? '옮길 폴더 고르기' : '복사할 폴더 고르기'}</Button>
            : <Button ref={main} type="submit" kind="primary" disabled={checking}>다시 확인</Button>}
        </>
      }
    >
      {!carry && (
        <>
          {command && <Command text={command} copies />}
          {command && core().onWindows && (
            <div className="helps"><Button icon={SquareTerminal} onClick={() => openTerminal(project.path)}>터미널에서 열기</Button></div>
          )}
          {site && (
            <div className="helps"><Button icon={ExternalLink} onClick={() => void host.openWebsite(site.url).catch(report)}>{site.label}</Button></div>
          )}
          <Fold open={still}><p className="problem" role="alert">아직 찾지 못했습니다</p></Fold>
        </>
      )}
    </Dialog>
  );
}
