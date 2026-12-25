/** 폴더 정리. 정리한 뒤의 모습을 먼저 보여 주고, 누르기 전에는 아무것도 바꾸지 않는다. */

import { ChevronDown } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type Ref } from 'react';
import type { Untidy } from '../../bindings/core';
import { count } from '../../lib/format';
import type { MenuEntry } from '../../lib/menu';
import { explainFolder } from '../../lib/messages';
import { PANEL, play } from '../../lib/motion';
import { SCOPE_SAYS, SPLIT_SAYS } from '../../lib/tidy/ask';
import type { Scope } from '../../lib/tidy/plan';
import type { Split } from '../../lib/tidy/place';
import { isIdle, sayPlan } from '../../lib/tidy/rows';
import { grow, useScale } from '../../state/scale';
import { registerList, type ShownList } from '../../state/shown';
import { endTidy, setQuery, useTabs, type Pane } from '../../state/tabs';
import { applyTidy, followTidying, lookAgain, lookTidy, tidyingAt, useTidy, wishFor, type Tidying } from '../../state/tidy';
import { openMenu, type At } from '../../state/ui';
import { sheetOf, type Sheet } from '../../tidy';
import { useLift } from '../Dock';
import { Waiting } from '../Pane';
import { Button, Segmented } from '../parts';
import { useMenuButton } from '../Toolbar';
import { useRoom, useSize } from '../useSize';
import { AskBar } from './AskBar';
import { Changes, type ChangeList } from './Changes';
import { Diagram } from './Diagram';
import { NameRules, sampleOf } from './NameRules';

const REFUSED: Record<Untidy, string> = {
  system: 'Windows가 쓰는 폴더라 정리하지 않습니다', program: '프로그램이 쓰는 폴더라 정리하지 않습니다',
  project: '프로젝트에 든 폴더라 정리하지 않습니다. 파일의 자리나 이름이 바뀌면 만들어지지 않습니다',
  home: '여기에는 Windows가 정해 둔 폴더가 모여 있어 정리하지 않습니다. 안에 든 폴더를 열어 정리해 주세요',
};

/** 이보다 좁으면 그림과 이름을 번갈아 본다. */
const NARROW = 760;
/** 그림이 차지하는 몫. 이름이 길어서 이름 쪽을 조금 더 넓게 둔다. */
const MAP = 0.45;

const ACTIVE = 'input:not(.typed), [role="menu"], [role="dialog"] *';

/** 보이는 칸에서 키보드가 있을 곳. 이름이 보이면 이름 목록이다. */
function focusIn(body: HTMLElement | null) {
  const inside = (name: string) => body?.querySelector<HTMLElement>(`.tidy-side:not([inert]) .${name}`);
  (inside('tidy-list') ?? inside('tidy-map'))?.focus({ preventScroll: true });
}

export function Tidy({ pane, root }: { pane: Pane; root: string }) {
  const tidying = useTidy((all) => tidyingAt(all, root));
  useEffect(() => followTidying(root), [root]);
  const body = useRef<HTMLDivElement>(null);
  const { width } = useRoom(body, true);
  const scale = useScale((state) => state.value);
  const narrow = width > 0 && width < NARROW * scale;
  const sheet = tidying ? sheetOf(tidying, pane.query) : null;

  const list = useRef<ChangeList>(null);
  const isAway = narrow && tidying?.side !== 'names';
  const latest = useRef({ entries: sheet?.entries ?? [], isAway });
  latest.current = { entries: sheet?.entries ?? [], isAway };
  useEffect(() => {
    const inside = (index: number) => Math.min(Math.max(index, 0), latest.current.entries.length - 1);
    const shown: ShownList = {
      get entries() {
        return latest.current.entries;
      },
      step: (index, _, dy) => inside(index + dy),
      page: (index, direction) => inside(index + direction * (list.current?.page() ?? 10)),
      reveal: (index) => list.current?.reveal(index),
      focus: () => focusIn(body.current),
      pointOf: (index) => {
        const { left, top } = body.current!.getBoundingClientRect();
        return latest.current.isAway || !list.current ? { x: left + 40, y: top + 80 } : list.current.pointOf(index);
      },
    };
    return registerList(pane.id, shown);
  }, [pane.id]);

  const ready = Boolean(sheet);
  const active = useTabs((state) => state.tabs.find((tab) => tab.id === state.active)?.focus === pane.id);
  useEffect(() => {
    if (active && !document.activeElement?.matches(ACTIVE)) focusIn(body.current);
  }, [active, ready]);

  const leave = <Button onClick={() => endTidy(pane.id)}>목록으로</Button>;
  return (
    <div className="tidy" data-tidy={root}>
      {tidying && !tidying.refused && <AskBar pane={pane} tidying={tidying} sheet={sheet} turns={narrow} />}
      <div ref={body} className="tidy-body">
        {!tidying ? null
          : tidying.refused ? <div className="empty" role="alert"><p>{REFUSED[tidying.refused]}</p><div>{leave}</div></div>
          : tidying.error ? (
            <div className="empty" role="alert">
              <p>{explainFolder(tidying.error, root)}</p>
              <div><Button onClick={() => lookAgain(root)}>다시 시도</Button>{leave}</div>
            </div>
          )
          : !sheet ? <Waiting text="둘러보는 중" onCancel={() => endTidy(pane.id)} />
          : width > 0 && <Views ref={list} pane={pane} tidying={tidying} sheet={sheet} width={width} narrow={narrow} />}
      </div>
      {tidying && sheet && !tidying.error && <Foot pane={pane} tidying={tidying} sheet={sheet} />}
    </div>
  );
}

interface ViewsProps {
  ref: Ref<ChangeList>;
  pane: Pane;
  tidying: Tidying;
  sheet: Sheet;
  width: number;
  narrow: boolean;
}

/**
 * 넓으면 나란히 놓고, 좁으면 이름이 그림 위로 미끄러져 와서 덮는다. 그림만 볼 때 이름은 오른쪽 밖에 나가 있다.
 * 둘 다 늘 살아 있어서 스크롤한 자리가 남고, 패널을 여닫을 때도 있던 데에서 움직인다.
 */
function Views({ ref, pane, tidying, sheet, width, narrow }: ViewsProps) {
  const { root, wish, side, shown } = tidying;
  const { facts, plan } = sheet;
  const inner = useMemo(() => facts.look.files.some(({ folder, hidden }) => folder > 0 && !hidden), [facts.look]);
  const choices = <T extends string>(says: Record<T, string>, now: T, change: (value: T) => void): MenuEntry[] =>
    (Object.entries(says) as [T, string][]).map(([value, label]) => ({ label, checked: value === now, run: () => change(value) }));

  const splits = (
    <Drop pane={pane} label="폴더 나누는 방법" onOpen={(at) => openMenu(at, choices<Split>(SPLIT_SAYS, wish.split, (split) => wishFor(root, (now) => ({ ...now, split }))))}>
      {SPLIT_SAYS[wish.split]}
    </Drop>
  );
  const scopes = (inner || wish.scope !== 'here') && (
    <Drop pane={pane} label="어디까지 정리할지" onOpen={(at) => openMenu(at, choices<Scope>(SCOPE_SAYS, wish.scope, (scope) => wishFor(root, (now) => ({ ...now, scope }))))}>
      {SHORT[wish.scope]}
    </Drop>
  );
  const turn = (
    <Segmented
      label="그림" value={shown === 'after' ? 'after' : 'now'} onChange={(next) => lookTidy(root, { shown: next })}
      options={[{ value: 'now', label: '지금' }, { value: 'after', label: '정리한 뒤' }]}
    />
  );

  const [onMap, onNames] = [!narrow || side === 'map', !narrow || side === 'names'];
  const share = narrow ? width : Math.round(width * MAP);
  /** 이름이 시작하는 자리 */
  const from = !narrow ? share : onNames ? 0 : width;
  const names = useRef<HTMLElement>(null);
  const before = useRef({ from, narrow, side });
  const sliding = useRef<Animation>(null);
  useLayoutEffect(() => {
    const [was, element] = [before.current, names.current!];
    before.current = { from, narrow, side };
    // 너비만 바뀐 것이면 바로 따라가고, 패널을 여닫는 중이면 패널과 함께 움직인다. lib/passage.ts
    if (was.from === from || (was.narrow === narrow && was.side === side) || element.closest('[data-moving]')) return;
    const x = was.from - from + new DOMMatrix(getComputedStyle(element).transform).e;
    sliding.current?.cancel();
    sliding.current = play(element, [{ transform: `translateX(${x}px)` }, { transform: 'none' }], PANEL);
  }, [from, narrow, side]);
  return (
    <>
      <section className="tidy-side" aria-label="폴더 그림" style={{ left: 0, width: share }} inert={!onMap} data-edge={!onNames || undefined}>
        <header className="tidy-tools">{splits}{scopes}{turn}</header>
        <Diagram pane={pane} tidying={tidying} sheet={sheet} width={share} />
      </section>
      <section
        ref={names} className="tidy-side" aria-label="바뀌는 이름" style={{ left: from, width: narrow ? width : width - share }}
        inert={!onNames} data-edge={onNames || undefined}
      >
        <header className="tidy-tools"><NameRules tidying={tidying} plan={plan} /><small className="cut tidy-sample">{sampleOf(plan.style)}</small></header>
        <div className="tidy-pane">
          <Changes ref={ref} pane={pane} tidying={tidying} sheet={sheet} />
          {!sheet.sections.length && <NoChange pane={pane} tidying={tidying} />}
        </div>
      </section>
    </>
  );
}

const SHORT: Record<Scope, string> = { here: '흩어진 파일만', names: '하위 폴더 이름까지', all: '하위 폴더까지 모두' };

function Drop({ pane, label, onOpen, children }: { pane: Pane; label: string; onOpen: (at: At) => void; children: ReactNode }) {
  const button = useMenuButton(pane, onOpen, true);
  return <button type="button" className="tidy-drop" aria-label={`${label}, ${children}`} {...button}>{children}<ChevronDown size={14} strokeWidth={1.5} /></button>;
}

/** 바뀌는 것이 하나도 없거나, 찾은 것이 없을 때 */
function NoChange({ pane, tidying: { root, wish, facts } }: { pane: Pane; tidying: Tidying }) {
  const searching = pane.query.trim() !== '';
  const deeper = wish.scope === 'here' && facts!.look.files.some(({ folder }) => folder > 0);
  return (
    <div className="empty">
      <p>{searching ? '일치하는 항목이 없습니다' : '이미 가지런합니다. 바꿀 것이 없습니다'}</p>
      <div>
        {searching && <Button onClick={() => setQuery(pane.id, '')}>검색 지우기</Button>}
        {!searching && deeper && <Button onClick={() => wishFor(root, (now) => ({ ...now, scope: 'names' }))}>하위 폴더까지 보기</Button>}
      </div>
    </div>
  );
}

function Foot({ pane, tidying: { root, read }, sheet: { plan, facts } }: { pane: Pane; tidying: Tidying; sheet: Sheet }) {
  const [main, more] = sayPlan(plan);
  const idle = isIdle(plan);
  const reading = read < 1;
  // 진행 상황이나 모아 둔 것의 막대가 이 줄을 가리지 않게 그 위로 올린다.
  const foot = useRef<HTMLElement>(null);
  const { height } = useSize(foot);
  useLift(Math.max(height + 12 - grow(16, 20, useScale((state) => state.value)), 0), 'foot');
  return (
    <footer ref={foot} className="tidy-foot">
      <p role="status">
        <strong>{main || (reading ? '파일을 읽어 보는 중입니다' : '이미 가지런합니다. 바꿀 것이 없습니다')}</strong>
        {more && <small>{more}</small>}
        {facts.look.cut && <small>파일이 많아 {count(facts.look.files.length)}개까지만 봅니다</small>}
      </p>
      {idle && !reading ? <Button onClick={() => endTidy(pane.id)}>목록으로</Button> : (
        <Button kind="primary" disabled={reading} data-tip={reading ? undefined : 'Ctrl+Enter'} onClick={() => void applyTidy(pane.id, root)}>
          {reading ? `읽는 중 ${Math.floor(read * 100)}%` : '이대로 정리하기'}
        </Button>
      )}
    </footer>
  );
}
