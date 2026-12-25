import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Settings, SidebarSectionId } from '../../bindings/core';
import { host } from '../../lib/host';
import { changeSettings, core, placeName, useCore } from '../../state/core';
import { activePane, paneView } from '../../state/tabs';
import { closeDialog, confirm, notify, openDialog, report } from '../../state/ui';
import { Fold } from '../Fold';
import { Button, CheckRow, IconButton } from '../parts';
import { UpdateSettings } from '../Update';
import { Dialog } from './Dialog';

type Toggle = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

const SECTIONS: Record<SidebarSectionId, string> = { favorites: '즐겨찾기', connections: '연결', places: '위치' };

/** 폴더를 고르거나 다시 묻고 나면 설정으로 돌아온다. */
const back = () => openDialog({ kind: 'settings' });

export function SettingsDialog() {
  const state = useCore();
  const { settings } = state;
  const [excluded, setExcluded] = useState<string[]>([]);
  const [allowed, setAllowed] = useState(0);
  const [isDefault, setDefault] = useState(false);
  const reload = () => void host.excludedFolders().then(setExcluded, () => {});
  const recount = () => void host.allowedBuilds().then((projects) => setAllowed(projects.length), () => {});
  const askDefault = () => void host.defaultExplorer().then(setDefault, () => {});
  useEffect(() => {
    reload();
    recount();
    askDefault();
  }, []);
  const makeDefault = (on: boolean) => {
    setDefault(on);
    // 바꾸지 못했으면 스위치도 있던 대로 돌아간다.
    host.setDefaultExplorer(on).catch(report).finally(askDefault);
  };

  const toggle = (key: Toggle, label: string, hint?: string) => (
    <CheckRow checked={settings[key]} label={label} hint={hint} onChange={(on) => changeSettings({ [key]: on })} />
  );
  const pick = (title: string, action: string, done: (path: string) => void | Promise<void>) =>
    openDialog({
      kind: 'pickFolder', title, action, start: null, back,
      done: (path) => void Promise.resolve(done(path)).catch(report).then(back),
    });
  const ask = async (question: Parameters<typeof confirm>[0], work: () => Promise<void> | void, done: string) => {
    if (await confirm(question)) {
      try {
        await work();
        notify(done);
      } catch (error) {
        report(error);
      }
    }
    back();
  };
  const applyToAll = () => {
    const view = paneView(core(), activePane());
    return ask(
      { title: '모든 폴더에 지금 폴더의 보기를 적용합니다', body: '폴더마다 정해 둔 보기는 지워집니다.', action: '적용' },
      () => host.setEveryView(view), '모든 폴더에 적용했습니다',
    );
  };
  const reset = () => ask(
    { title: '설정과 폴더 보기를 처음 상태로 되돌립니다', body: '즐겨찾기와 최근 기록은 그대로 둡니다.', action: '되돌리기' },
    async () => {
      await changeSettings(core().defaults);
      await host.setEveryView(core().defaults.defaultView);
      if (isDefault) await host.setDefaultExplorer(false);
    },
    '처음 상태로 되돌렸습니다',
  );

  return (
    <Dialog title="설정" footer={<><span data-start=""><Button onClick={() => void reset()}>기본값으로 되돌리기</Button></span><Button onClick={closeDialog}>닫기</Button></>}>
      <h3>표시</h3>
      {toggle('showExtensions', '파일 확장자 보기')}
      {toggle('showHidden', '숨긴 항목 보기')}
      <Fold open={settings.showHidden}>
        {toggle('showProtected', '보호된 시스템 파일 보기', 'Windows가 쓰는 파일입니다. 지우거나 바꾸면 컴퓨터가 켜지지 않을 수 있습니다.')}
      </Fold>
      {toggle('showCheckboxes', '선택 확인란')}
      {toggle('compact', '간단히 보기', '목록의 줄 사이를 좁힙니다.')}
      {toggle('motion', '부드럽게 움직이기', '끄면 메뉴와 창이 움직임 없이 바로 열리고 닫힙니다.')}
      {toggle('panelPreview', '오른쪽 패널에 파일 미리보기')}
      {toggle('panelInfo', '오른쪽 패널에 파일 정보')}

      <h3>열기</h3>
      {state.onWindows && (
        <CheckRow
          checked={isDefault} label="기본 탐색기로 지정" onChange={makeDefault}
          hint="Win+E와 바탕화면의 폴더를 이 앱으로 엽니다. 끄거나 앱을 지우면 원래대로 돌아갑니다."
        />
      )}
      {toggle('singleClick', '한 번 눌러 열기')}
      {toggle('restoreWindows', '앱을 켤 때 지난번 창과 탭 되살리기')}
      <div className="setting">
        <div>
          새 창에서 먼저 보일 위치
          <small className="cut" data-tip={settings.startFolder ?? undefined}>{settings.startFolder ? placeName(state, settings.startFolder) : '홈'}</small>
        </div>
        {settings.startFolder && <Button onClick={() => changeSettings({ startFolder: null })}>홈으로</Button>}
        <Button onClick={() => pick('새 창에서 먼저 보일 위치', '지정', (path) => changeSettings({ startFolder: path }))}>폴더 고르기</Button>
      </div>

      <h3>사이드바</h3>
      {settings.sidebar.map((section) => (
        <CheckRow
          key={section.id} checked={!section.hidden} label={`${SECTIONS[section.id]} 구역`}
          onChange={(on) => changeSettings({ sidebar: settings.sidebar.map((other) => (other === section ? { ...other, hidden: !on } : other)) })}
        />
      ))}

      <h3>폴더 보기</h3>
      <div className="setting">
        <div>모든 폴더에 같은 보기 적용<small>지금 폴더의 보기, 정렬, 열을 다른 폴더에도 씁니다.</small></div>
        <Button onClick={() => void applyToAll()}>적용</Button>
      </div>

      <h3>최근 파일</h3>
      <div className="setting">
        <div>기록하지 않을 폴더<small>{excluded.length ? '이 폴더 안의 파일은 홈에 나타나지 않습니다.' : '지정한 폴더가 없습니다.'}</small></div>
        <Button onClick={() => pick('기록하지 않을 폴더', '추가', (path) => host.excludeFolder(path, true))}>추가</Button>
      </div>
      {excluded.map((path) => (
        <div key={path} className="setting">
          <span className="cut" data-tip={path}>{path}</span>
          <IconButton icon={X} label="다시 기록하기" small onClick={() => void host.excludeFolder(path, false).then(reload, report)} />
        </div>
      ))}
      <div className="setting">
        <div>최근 기록<small>파일 자체는 지워지지 않습니다.</small></div>
        <Button
          onClick={() => void ask(
            { title: '최근 파일 기록을 모두 지웁니다', body: '파일 자체는 지워지지 않습니다.', action: '기록 지우기' },
            () => host.hideRecent(null), '최근 기록을 지웠습니다',
          )}
        >
          모두 지우기
        </Button>
      </div>

      <h3>프로젝트</h3>
      <div className="setting">
        <div>
          빌드 허락
          <small>{allowed ? `프로젝트 ${allowed}개에서 앱을 만들 때 묻지 않고 바로 실행합니다.` : '앱을 만들 때 프로젝트마다 처음 한 번은 실행할 명령을 보여 주고 묻습니다.'}</small>
        </div>
        <Button disabled={!allowed} onClick={() => void host.forgetBuilds().then(recount, report)}>모두 다시 묻기</Button>
      </div>

      <h3>업데이트</h3>
      <UpdateSettings />

      <h3>앱 정보</h3>
      <div className="setting">
        <div>오픈 소스 고지<small>이 앱에 들어 있는 공개 프로그램과 글꼴의 사용 조건입니다.</small></div>
        <Button onClick={() => openDialog({ kind: 'notices' })}>보기</Button>
      </div>
    </Dialog>
  );
}
