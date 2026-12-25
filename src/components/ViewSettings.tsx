/** 보기 설정. 메뉴와 달리 하나 고를 때마다 닫히지 않아, 뒤에서 바뀌는 목록을 보며 고른다. */

import { ArrowDown, ChevronDown, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useRef, type ReactNode } from 'react';
import * as act from '../actions';
import type { FolderView, SortKey } from '../bindings/core';
import { host } from '../lib/host';
import { useLeave, useSoftChange } from '../lib/motion';
import { samePath } from '../lib/paths';
import { directionOf, FAMILIES, familyOf, SHAPES, SORT_KEYS } from '../lib/views';
import { changeSettings, habitOf, placeName, useCore, viewFrom } from '../state/core';
import { returnFocus } from '../state/shown';
import { changeFamily, changeMode, changeOrder, folderOf, isFlat, paneView, resetView, showFlat, sortBy, unfolded, viewShown, type Pane } from '../state/tabs';
import { report, useUi } from '../state/ui';
import { Button, CheckRow, Segmented } from './parts';

/** 찾은 것은 여러 폴더에 흩어져 있어 트리나 단으로 볼 수 없다. 한꺼번에 보던 중이면 그것을 풀고 바꾼다. */
const familiesFor = (pane: Pane) =>
  FAMILIES.map((family) => ({ ...family, disabled: Boolean(pane.found?.text) && (family.value === 'tree' || family.value === 'columns') }));

/** 네 갈래를 바로 오가는 버튼 */
export function ViewToggle({ pane }: { pane: Pane }) {
  const family = useCore((state) => familyOf(viewShown(state, pane).mode));
  return (
    <Segmented
      label="보기 전환" className="view-toggle" value={family} onChange={(next) => changeFamily(pane.id, next)}
      options={familiesFor(pane).map(({ value, label, icon, disabled }) => ({ value, label, icon, disabled }))}
    />
  );
}

export function ViewButton({ pane }: { pane: Pane }) {
  const open = useUi((state) => state.viewing === pane.id);
  const family = useCore((state) => familyOf(viewShown(state, pane).mode));
  const Icon = FAMILIES.find((item) => item.value === family)!.icon;
  const show = (on: boolean) => useUi.setState((state) => (on ? { viewing: pane.id } : state.viewing === pane.id ? { viewing: null } : state));
  // 홈으로 가서 버튼이 없어졌다가 돌아왔을 때 저절로 열리지 않게 한다.
  useEffect(() => () => show(false), [pane.id]);
  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger asChild>
        <button type="button" className="icon-button view-open" aria-label="보기 설정" data-tip="보기 설정 (Alt+V)">
          <Icon size={16} strokeWidth={1.5} />
          <ChevronDown size={14} strokeWidth={1.5} />
        </button>
      </Popover.Trigger>
      <Popover.Portal><Sheet pane={pane} /></Popover.Portal>
    </Popover.Root>
  );
}

function Sheet({ pane }: { pane: Pane }) {
  const box = useLeave<HTMLDivElement>('roll');
  const view = useCore((state) => viewShown(state, pane));
  const settings = useCore((state) => state.settings);
  const family = familyOf(view.mode);
  const toggle = (label: string, key: 'compact' | 'showHidden' | 'showExtensions' | 'showCheckboxes') => (
    <CheckRow label={label} checked={settings[key]} onChange={(on) => void changeSettings({ [key]: on }).catch(report)} />
  );
  return (
    <Popover.Content
      ref={box} className="menu view-sheet" aria-label="보기 설정" align="end" sideOffset={4} collisionPadding={8}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
    >
      <Segmented
        label="보기" className="kinds" value={family} onChange={(next) => changeFamily(pane.id, next)}
        options={familiesFor(pane).map(({ value, text, icon, disabled }) => ({ value, label: text, text, icon, disabled }))}
      />
      <Shape pane={pane} view={view} />
      <CheckRow
        label="하위 폴더까지 한꺼번에 보기" hint="안에 든 파일을 한 목록에 모읍니다. 다른 폴더로 가면 풀립니다"
        checked={isFlat(pane)} onChange={(on) => showFlat(pane.id, on)}
      />
      <Choices
        label="정렬" value={view.sort} options={SORT_KEYS} onChange={(sort) => view.sort === sort || sortBy(pane.id, sort)}
        side={(
          <button type="button" className="turn" onClick={() => changeOrder(pane.id, { descending: !view.descending })}>
            {directionOf(view.sort, view.descending)}
            <ArrowDown size={14} strokeWidth={1.5} data-up={!view.descending || undefined} />
          </button>
        )}
      />
      <Choices
        label="묶기" value={view.group ?? 'none'} options={[['none', '안 묶음'], ...SORT_KEYS]}
        onChange={(group) => changeOrder(pane.id, { group: group === 'none' ? null : group })}
      />
      <div className="view-checks">
        {toggle('간단히 보기', 'compact')}{toggle('숨긴 항목', 'showHidden')}
        {toggle('파일 확장자', 'showExtensions')}{toggle('선택 확인란', 'showCheckboxes')}
      </div>
      <Source pane={pane} />
    </Popover.Content>
  );
}

/** 고른 갈래에서만 쓰는 것. 갈래를 바꿔도 판의 높이는 그대로다. */
function Shape({ pane, view }: { pane: Pane; view: FolderView }) {
  const family = familyOf(view.mode);
  const row = useRef<HTMLDivElement>(null);
  useSoftChange(row, family);
  const any = unfolded(pane).length > 0;
  return (
    <div ref={row} className="view-shape">
      {family === 'tree' ? (
        <Button icon={any ? ChevronsDownUp : ChevronsUpDown} onClick={() => act.toggleAll(pane.id)}>{any ? '모두 접기' : '모두 펼치기'}</Button>
      ) : family === 'columns' ? <p>폴더를 고르면 그 안이 옆에 이어서 나옵니다</p>
        : <Segmented label="모양" value={view.mode} options={SHAPES[family]} onChange={(mode) => changeMode(pane.id, mode)} />}
    </div>
  );
}

interface ChoicesProps<T extends string> {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  side?: ReactNode;
}

function Choices<T extends SortKey | 'none'>({ label, value, options, onChange, side }: ChoicesProps<T>) {
  return (
    <section>
      <header><h4>{label}</h4>{side}</header>
      <div className="choices" role="radiogroup" aria-label={label}>
        {options.map(([option, text]) => (
          <button key={option} type="button" role="radio" aria-checked={option === value} onClick={() => onChange(option)}>{text}</button>
        ))}
      </div>
    </section>
  );
}

/** 이 보기가 어디서 왔는지. 위 폴더에서 바꾼 것이 여기까지 이어진다는 것을 알려 준다. */
function Source({ pane }: { pane: Pane }) {
  const path = folderOf(pane)!;
  const view = useCore((state) => paneView(state, pane));
  const from = useCore((state) => viewFrom(state, path));
  const name = useCore((state) => (from === null ? '' : placeName(state, from)));
  const habit = useCore((state) => habitOf(state, path));
  const own = from !== null && samePath(from, path);
  return (
    <footer>
      <p>
        {own ? '이 폴더에서 정한 보기입니다. 하위 폴더도 이렇게 보입니다'
          : from !== null ? `‘${name}’에서 정한 보기를 따릅니다`
          : habit === 'album' ? '사진과 동영상 폴더는 그림이 보이게 시작합니다'
          : habit === 'newest' ? '다운로드 폴더는 최근에 받은 것부터 보여 줍니다'
          : '따로 정하지 않은 폴더의 기본 보기입니다'}
      </p>
      <div>
        {own && <Button onClick={() => resetView(pane.id)}>되돌리기</Button>}
        {from !== null && <Button onClick={() => void host.setEveryView(view).catch(report)}>모든 폴더에 쓰기</Button>}
      </div>
    </footer>
  );
}
