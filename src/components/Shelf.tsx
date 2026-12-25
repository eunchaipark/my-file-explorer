/** 모아 둔 것. 여러 폴더를 다니며 담아 두었다가 한 번에 복사하거나 옮긴다. */

import { ArrowDownToLine, ChevronUp, Copy, Inbox, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useRef, type ReactNode } from 'react';
import * as act from '../actions';
import type { Entry, TransferMode } from '../bindings/core';
import { wasDrag, watchDrag } from '../drag';
import { fadeAway, play, sinkAway, useLeave } from '../lib/motion';
import { parentOf } from '../lib/paths';
import { placeName, useCore } from '../state/core';
import { returnFocus } from '../state/shown';
import { activePane, useTabs } from '../state/tabs';
import { Button, EntryName, FileIcon, IconButton } from './parts';

/** 펼쳤을 때 보여 주는 수 */
const MOST = 200;

/** 옆으로 접히는 자리. 접는 동안 안의 글자는 줄지 않고 잘려 나간다. */
const Slip = ({ open, children }: { open: boolean; children: ReactNode }) => (
  <span className="slip" data-shut={open ? undefined : ''} inert={!open}><span><span>{children}</span></span></span>
);

/** 화면 아래의 막대. 넣을 수 있는 폴더를 보고 있지 않거나 `small`이면 수만 보인다. */
export function Shelf({ small }: { small: boolean }) {
  const shelf = useCore((state) => state.shelf);
  const dir = useTabs((state) => act.insideOf(activePane(state)));
  const name = useCore((state) => (dir === null ? '' : placeName(state, dir)));
  const locked = useCore((state) => dir !== null && act.isLocked(dir, state));
  const wide = !small && dir !== null && !locked;
  const count = useRef<HTMLElement>(null);
  const last = useRef(shelf.length);
  useEffect(() => {
    if (shelf.length > last.current) play(count.current, [{ scale: 1 }, { scale: 1.35 }, { scale: 1 }]);
    last.current = shelf.length;
  }, [shelf.length]);

  const paths = shelf.map((entry) => entry.path);
  const send = (mode: TransferMode, label: string, Icon: typeof Copy) => (
    <button
      type="button" className="button" aria-label={label} data-tip={`‘${name}’ 폴더로 ${mode === 'copy' ? '복사' : '옮기기'}`}
      disabled={dir === null || !act.canDrop(paths, dir, mode)} onClick={() => dir !== null && act.sendShelf(mode, dir)}
    >
      <Icon size={16} strokeWidth={1.5} /><span>{label}</span>
    </button>
  );
  return (
    <Popover.Root>
      <div ref={sinkAway} className="pill shelf" role="group" aria-label="모아 둔 것">
        <Popover.Trigger asChild>
          <button
            type="button" className="button shelf-open" aria-label={`모아 둔 것 ${shelf.length}개`} data-tip="누르면 펼치고, 끌면 모두 옮깁니다"
            onPointerDown={(event) => event.button === 0 && watchDrag(event, () => (
              { kind: 'files', paths, allFolders: false, name: `모아 둔 것 ${paths.length}개`, icon: Inbox, byRight: false, shelf: true }
            ))}
            // 끌고 난 뒤에 따라오는 클릭으로는 펼치지 않는다.
            onClick={(event) => wasDrag() && event.preventDefault()}
          >
            <Inbox size={16} strokeWidth={1.5} />
            <Slip open={wide}>모아 둔 것</Slip>
            <b ref={count}>{shelf.length}</b>
            <ChevronUp size={14} strokeWidth={1.5} />
          </button>
        </Popover.Trigger>
        <Slip open={wide}>
          {send('copy', '여기로 복사', Copy)}
          {send('move', '여기로 옮기기', ArrowDownToLine)}
          <IconButton icon={X} label="비우기" onClick={() => void act.clearShelf()} />
        </Slip>
      </div>
      <Popover.Portal><Sheet shelf={shelf} /></Popover.Portal>
    </Popover.Root>
  );
}

function Sheet({ shelf }: { shelf: Entry[] }) {
  const box = useLeave<HTMLDivElement>('roll');
  // 앱 밖에서 지운 것이 남아 있지 않게 한다.
  useEffect(() => act.checkShelf(), []);
  return (
    <Popover.Content
      ref={box} className="menu shelf-sheet" aria-label="모아 둔 것" side="top" sideOffset={8} collisionPadding={8}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
    >
      <ul>
        {shelf.slice(0, MOST).map((entry) => <Line key={entry.path} entry={entry} />)}
        {shelf.length > MOST && <li className="shelf-rest">그 밖에 {(shelf.length - MOST).toLocaleString()}개</li>}
      </ul>
      <footer>
        <Popover.Close asChild><Button onClick={() => act.chooseForShelf('copy')}>폴더 골라 복사</Button></Popover.Close>
        <Popover.Close asChild><Button onClick={() => act.chooseForShelf('move')}>폴더 골라 옮기기</Button></Popover.Close>
        <Button kind="plain" onClick={() => void act.clearShelf()}>모두 비우기</Button>
      </footer>
    </Popover.Content>
  );
}

function Line({ entry }: { entry: Entry }) {
  const dir = parentOf(entry.path) ?? '';
  const where = useCore((state) => placeName(state, dir));
  return (
    <li>
      <Popover.Close asChild>
        <button type="button" className="shelf-line" onClick={() => act.revealIn(activePane().id, entry.path)}>
          <FileIcon entry={entry} />
          <EntryName entry={entry} />
          <small className="cut" data-tip={dir}>{where}</small>
        </button>
      </Popover.Close>
      <IconButton icon={X} label="빼기" small onClick={() => act.unshelve([entry.path])} />
    </li>
  );
}

/** 파일을 끄는 동안 나오는, 담을 자리 */
export function ShelfZone() {
  const count = useCore((state) => state.shelf.length);
  return (
    <div ref={fadeAway} className="pill shelf-zone" data-drop-shelf="">
      <Inbox size={16} strokeWidth={1.5} />
      <span>모아 두기</span>
      {count > 0 && <b>{count}</b>}
    </div>
  );
}
