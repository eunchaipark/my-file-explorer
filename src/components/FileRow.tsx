import { ChevronRight, Inbox } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { renameEntry, startRename } from '../actions';
import type { Entry, SortKey, ViewMode } from '../bindings/core';
import { fileSize, fullDate, when } from '../lib/format';
import { toAppError } from '../lib/host';
import { kindOf } from '../lib/kinds';
import { explain, explainFolder } from '../lib/messages';
import { widthOf } from '../lib/measure';
import { pathKey, splitName } from '../lib/paths';
import type { Node, Note } from '../lib/unfold';
import { shownName, useCore } from '../state/core';
import { useDirs } from '../state/dirs';
import { shownList } from '../state/shown';
import { notify, useUi } from '../state/ui';
import { CheckBox, EntryName, FileIcon } from './parts';
import { Picture } from './Thumb';

export interface ListColumn {
  key: SortKey | 'where';
  label: string;
  /** 글자 크기 100%일 때의 너비 */
  width: number;
  end?: boolean;
  text: (entry: Entry) => string;
  tip?: (entry: Entry) => string;
  /** 글 앞에 놓는 막대가 차는 정도. 0에서 1까지 */
  share?: (entry: Entry) => number;
}

/** 아이콘 아래에 두 줄로 적는 이름의 너비와 글꼴 */
export interface LabelFit {
  room: number;
  font: string;
}

/** 축소판을 놓는 자리와, 축소판이 없을 때 놓는 아이콘의 크기 */
const PICTURE: Partial<Record<ViewMode, [box: number, icon: number]>> = {
  extraLarge: [192, 96], large: [96, 48], medium: [48, 32], tiles: [40, 32], content: [40, 32],
};

interface Props {
  entry: Entry;
  index: number;
  pane: string;
  mode: ViewMode;
  columns: ListColumn[];
  label: LabelFit;
  selected: boolean;
  cursor: boolean;
  cut: boolean;
  /** 모아 두었는지 */
  shelved: boolean;
  renaming: boolean;
  checkbox: boolean;
  /** 트리에서의 자리. 트리가 아니거나 맨 바깥의 파일이면 없다. */
  node?: Node;
  /** 단으로 볼 때, 오른쪽 단이 이 폴더의 안인지 */
  passed?: boolean;
}

const NOTES: Record<Note, string> = { empty: '비어 있음', reading: '여는 중', failed: '열 수 없음' };

const whyClosed = (path: string) => {
  const error = useDirs.getState()[pathKey(path)]?.error;
  return error ? explainFolder(error, path) : undefined;
};

/** 줄에 아무것도 달라지지 않았으면 다시 그리지 않는다. 폴더를 펼치면 자리(`node`)는 모두 새로 적는다. */
function sameRow(before: Props, after: Props): boolean {
  const { node: one, ...rest } = before;
  const { node: other, ...now } = after;
  const [a, b] = [one ?? ({} as Partial<Node>), other ?? ({} as Partial<Node>)];
  return (Object.keys(now) as (keyof typeof now)[]).every((key) => rest[key] === now[key])
    && (['depth', 'parent', 'open', 'note', 'through'] as const).every((key) => a[key] === b[key]);
}

export const FileRow = memo(function FileRow(props: Props) {
  const { entry, index, pane, mode, columns, label, selected, cursor, cut, shelved, renaming, checkbox, node, passed } = props;
  const check = checkbox && <span data-check><CheckBox checked={selected} /></span>;
  const sizes = PICTURE[mode];
  const icon = !sizes && <FileIcon entry={entry} />;
  const picture = sizes && <Picture entry={entry} box={sizes[0]} icon={sizes[1]} />;
  const mark = shelved && <span className="shelved" data-tip="모아 둔 것"><Inbox size={14} strokeWidth={1.5} /></span>;
  const name = renaming ? <RenameField entry={entry} pane={pane} index={index} /> : <><EntryName entry={entry} />{mark}</>;
  const grip = (inside: ReactNode) => <span className="grip" data-grip={renaming ? undefined : ''}>{inside}</span>;

  const tree = mode === 'tree';
  const inside = () => {
    switch (mode) {
      case 'details':
      case 'tree':
        return (
          <>
            <span className="first">
              {tree && node && node.depth > 0 && <i className="guides" style={{ '--depth': node.depth } as CSSProperties} />}
              {tree && <Twist open={entry.isDir ? node?.open : undefined} />}
              {check}{grip(<>{icon}{name}</>)}
              {node?.note && <small className="twist-note" data-note={node.note} data-tip={node.note === 'failed' ? whyClosed(entry.path) : undefined}>{NOTES[node.note]}</small>}
            </span>
            {columns.length > 0 && (
              <span className="values">
                {columns.map((column) => (
                  <span
                    key={column.key} className="cell" data-end={column.end || undefined} data-share={column.share && ''}
                    data-tip={column.tip?.(entry)} data-tip-short={column.tip && ''}
                  >
                    {column.share && <Share value={column.share(entry)} />}
                    {column.text(entry)}
                  </span>
                ))}
              </span>
            )}
          </>
        );
      case 'list':
      case 'small':
        return <>{check}{grip(<>{icon}{name}</>)}</>;
      case 'columns':
        return <>{check}{grip(<>{icon}{name}</>)}{entry.isDir && <ChevronRight className="onward" size={16} strokeWidth={1.5} />}</>;
      case 'tiles':
        return (
          <>
            {check}{picture}
            <span className="lines">
              {grip(name)}
              <span className="cell">{kindOf(entry).label}{entry.isDir ? '' : ` · ${fileSize(entry.size)}`}</span>
            </span>
          </>
        );
      case 'content':
        return (
          <>
            {check}{picture}
            <span className="lines">{grip(name)}<span className="cell">{kindOf(entry).label}</span></span>
            <span className="lines aside">
              <span className="cell" data-tip={fullDate(entry.modified)} data-tip-short="">{when(entry.modified)}</span>
              <span className="cell">{entry.isDir ? '' : fileSize(entry.size)}</span>
            </span>
          </>
        );
      default:
        return (
          <>
            {check}{picture}
            {renaming ? name : <><GridName entry={entry} label={label} />{mark}</>}
          </>
        );
    }
  };

  return (
    <div
      className="row"
      role={tree ? 'treeitem' : 'option'}
      aria-selected={selected}
      aria-level={tree ? (node?.depth ?? 0) + 1 : undefined}
      aria-expanded={tree && entry.isDir ? node?.open === true : undefined}
      data-i={index}
      data-through={node?.through || undefined}
      data-passed={passed || undefined}
      data-cursor={cursor || undefined}
      data-cut={cut || undefined}
      data-hidden={entry.hidden || undefined}
      data-drop-dir={entry.isDir ? entry.path : (node?.parent ?? undefined)}
      data-drop-beside={!entry.isDir && node?.parent ? '' : undefined}
    >
      {inside()}
    </div>
  );
}, sameRow);

/** 아주 작은 것도 있다는 것은 보이게 한다. */
const Share = ({ value }: { value: number }) => <i className="share"><b style={{ transform: `scaleX(${value && Math.max(value, 0.02)})` }} /></i>;

/** 폴더를 그 자리에 펼치는 화살표. 파일이면 자리만 비워 이름의 줄을 맞춘다. */
function Twist({ open }: { open: boolean | undefined }) {
  if (open === undefined) return <i className="twist" />;
  return <i className="twist" data-twist data-open={open || undefined}><ChevronRight size={16} strokeWidth={1.5} /></i>;
}

/** 두 줄에 들어가도록 줄인 이름. 파일은 가운데를, 폴더는 끝을 줄인다. */
function shorten(text: string, isDir: boolean, room: number, font: string): string {
  if (widthOf(text, font) <= room) return text;
  const chars = [...text];
  const dot = text.lastIndexOf('.');
  const tail = isDir ? 0 : Math.min(3 + (dot > 0 ? Math.min(9, [...text.slice(dot)].length) : 0), chars.length);
  const end = `…${chars.slice(chars.length - tail).join('')}`;
  let [low, high] = [0, chars.length - tail];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (widthOf(chars.slice(0, middle).join('') + end, font) <= room) low = middle;
    else high = middle - 1;
  }
  return chars.slice(0, low).join('') + end;
}

function GridName({ entry, label: { room, font } }: { entry: Entry; label: LabelFit }) {
  const showExtensions = useCore((state) => state.settings.showExtensions);
  const full = shownName(entry, showExtensions);
  const text = useMemo(() => shorten(full, entry.isDir, room * 1.85, font), [full, entry.isDir, room, font]);
  return <span className="label" data-grip data-tip={full} data-tip-short={text === full ? undefined : ''}>{text}</span>;
}

const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();

/** 이만큼 기다려도 이름이 바뀌지 않으면 다음 일부터 하게 한다. 꺼진 컴퓨터에 있는 파일은 몇십 초가 걸리기도 한다. */
const PATIENCE = 400;

/** 이름을 그 자리에서 고친다. 확장자는 빼고 골라 둔다. */
function RenameField({ entry, pane, index }: { entry: Entry; pane: string; index: number }) {
  const showExtensions = useCore((state) => state.settings.showExtensions);
  const [stem, ext] = splitName(entry.name, entry.isDir);
  // 화면에 확장자가 없으면 고치는 칸에도 없고, 원래 것을 그대로 붙인다.
  const hidden = shownName(entry, showExtensions) === stem.normalize('NFC') ? ext : '';
  const [text, setText] = useState(() => (hidden ? stem : entry.name).normalize('NFC'));
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(0, stem.normalize('NFC').length);
  }, [stem]);

  const close = () => {
    done.current = true;
    // 기다리는 동안 다른 것의 이름을 고치기 시작했을 수 있다.
    if (useUi.getState().renaming?.path === entry.path) useUi.setState({ renaming: null });
  };
  const commit = async (then?: () => void) => {
    if (done.current) return;
    done.current = true;
    const name = text.trim() + hidden;
    const same = name === entry.name || name === entry.name.normalize('NFC');
    let gone = false;
    const leave = () => {
      if (!gone) then?.();
      gone = true;
    };
    const late = setTimeout(() => {
      setWaiting(true);
      if (!useUi.getState().dialog) leave();
    }, PATIENCE);
    try {
      if (!same) await renameEntry(entry, name);
      close();
      leave();
    } catch (error) {
      const failed = toAppError(error);
      if (failed.code === 'cancelled') return close();
      done.current = false;
      // 다른 곳을 누르고 떠났으면 원래 이름으로 두고 알림만 띄운다.
      if (document.activeElement === input.current) return setProblem(explain(failed));
      close();
      notify(explain(failed));
    } finally {
      clearTimeout(late);
      setWaiting(false);
    }
  };

  return (
    <>
      <input
        ref={input}
        className="field rename"
        value={text}
        aria-label="새 이름"
        aria-invalid={problem !== null}
        aria-busy={waiting}
        readOnly={waiting}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          setProblem(null);
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') void commit(() => shownList(pane)?.focus());
          else if (event.key === 'Escape') {
            close();
            shownList(pane)?.focus();
          } else if (event.key === 'Tab') {
            event.preventDefault();
            const next = shownList(pane)?.entries[index + (event.shiftKey ? -1 : 1)];
            void commit(() => next && startRename(pane, next.path));
          }
        }}
        onPointerDown={stop}
        onDoubleClick={stop}
        onContextMenu={stop}
      />
      {problem && <span className="rename-note" role="alert">{problem}</span>}
    </>
  );
}
