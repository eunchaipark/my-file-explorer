import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import * as act from '../../actions';
import { nameOf, parentOf, pathKey, samePath } from '../../lib/paths';
import { openPreviewMenu } from '../../menus';
import { placeName, shownName, useCore } from '../../state/core';
import { readDir, useDirs } from '../../state/dirs';
import { closePreview } from '../../state/preview';
import { coverList, focusList } from '../../state/shown';
import { activePane, folderOf, previewed, step, useTabs } from '../../state/tabs';
import { IconButton, Name } from '../parts';
import { useEntry } from '../useEntry';
import { FindField } from './FindField';
import { OpenWith } from './OpenWith';
import { Stage } from './Stage';

/** 작업 영역을 덮는 큰 미리보기. 아래의 목록은 그대로 있어서, 닫으면 보던 자리다. */
export function Preview() {
  const now = useTabs(useShallow((state) => ({ pane: state.tabs.length ? activePane(state).id : '', path: previewed(state) })));
  const [shown, setShown] = useState({ ...now, rises: false });
  const box = useRef<HTMLElement>(null);
  // 닫히는 동안에는 보던 것을 그대로 둔다. 탭을 바꾼 것이면 움직이지 않고 바로 바뀐다.
  const same = now.pane === shown.pane;
  const closing = same && now.path === null && shown.path !== null;
  if (!closing && !(same && now.path === shown.path)) {
    setShown({ ...now, rises: same && (shown.path === null || shown.rises) });
  }

  useLayoutEffect(() => {
    if (!closing) return;
    let live = true;
    const moves = box.current!.getAnimations();
    void Promise.allSettled(moves.map((move) => move.finished)).then(() => live && setShown({ ...now, rises: false }));
    return () => void (live = false);
  }, [closing]);

  const open = now.path !== null;
  useEffect(() => {
    if (!open) return;
    const focus = () => box.current?.focus({ preventScroll: true });
    const uncover = coverList(focus);
    focus();
    return () => {
      uncover();
      focusList();
    };
  }, [open, now.pane]);

  const { pane, path } = closing ? shown : now;
  if (path === null) return null;
  return (
    <section
      key={pane} ref={box} className="preview" aria-label="미리보기" tabIndex={-1} inert={closing}
      data-closing={closing || undefined} data-rises={shown.rises || undefined}
      onContextMenu={(event) => {
        const target = event.target as Element;
        if (target.matches('input')) return;
        event.preventDefault();
        openPreviewMenu({ x: event.clientX, y: event.clientY }, target);
      }}
    >
      <Frame path={path} />
    </section>
  );
}

function Frame({ path }: { path: string }) {
  const entry = useEntry(path);
  const parent = parentOf(path);
  // 홈이나 찾은 결과에서 연 것도 고치면 알 수 있게, 들어 있는 폴더를 읽어 둔다.
  const known = useDirs((state) => parent === null || state[pathKey(parent)] !== undefined);
  useEffect(() => {
    if (!known) void readDir(parent!);
  }, [known, parent]);
  return (
    <>
      <Bar path={path} parent={parent} />
      <Stage path={path} seen={entry ? `${entry.modified} ${entry.size}` : ''} />
    </>
  );
}

function Bar({ path, parent }: { path: string; parent: string | null }) {
  const pane = useTabs((state) => activePane(state));
  const state = useCore();
  const name = nameOf(path);
  const here = folderOf(pane);
  const leave = () => (here !== null && parent !== null && samePath(here, parent) ? closePreview() : act.revealIn(pane.id, path));
  return (
    <div className="toolbar">
      <IconButton icon={ChevronLeft} label="목록으로" keys="Space" onClick={closePreview} />
      <IconButton
        icon={ChevronRight} label="앞으로" keys="Alt+→" disabled={pane.at === pane.visits.length - 1} data-wide="" onClick={() => step(pane.id, 1)}
      />
      <div className="path">
        <nav className="crumbs" aria-label="경로">
          {parent !== null && (
            <>
              <button type="button" className="cut" data-tip={parent} onClick={leave}>{placeName(state, parent)}</button>
              <ChevronRight size={16} strokeWidth={1.5} />
            </>
          )}
          <h1><Name text={shownName({ name, isDir: false }, state.settings.showExtensions)} /></h1>
        </nav>
      </div>
      <FindField path={path} />
      <IconButton
        icon={Ellipsis} label="더보기"
        onClick={(event) => {
          const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
          openPreviewMenu({ x, y, width, height });
        }}
      />
      <OpenWith path={path} />
    </div>
  );
}
