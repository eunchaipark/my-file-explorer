/** 디스크 정리. 비울 수 있는 크기를 맨 위에 크게 보이고, 그 아래에 무엇을 왜 지워도 되는지 갈래마다 한 줄씩 놓는다. */

import {
  AppWindow, Archive, Bug, ChevronRight, Copy, Download, ExternalLink, FileClock, FolderClock, Globe, Hammer, HardDriveDownload, MessageCircle, Trash2,
} from 'lucide-react';
import {
  memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode,
} from 'react';
import type { CleanItem, CleanKind } from '../bindings/core';
import { entryOf, folderText, HEADS, openCleanMenu, openFinding, openKind, turnKind, turnRows } from '../clean';
import { wasDrag, watchDrag } from '../drag';
import {
  blocksOf, busyNote, headKey, isMark, isOwn, KINDS, lacking, SECTIONS, sumText, tally, titleOf, type Block, type Group, type SectionKey,
} from '../lib/clean';
import { count, diskSize, fileSize, fullDate, when } from '../lib/format';
import { host } from '../lib/host';
import type { Icon } from '../lib/icons';
import { kindOf } from '../lib/kinds';
import { explain } from '../lib/messages';
import { outermost, parentOf, samePath } from '../lib/paths';
import { cleaningAt, followCleaning, isCleaning, searchAgain, startClean, useClean, type Cleaning } from '../state/clean';
import { core, shortPlace, useCore } from '../state/core';
import { grow, useScale } from '../state/scale';
import { registerList } from '../state/shown';
import { focusPane, rememberScroll, scrollOf, setSelection, useTabs, type Pane } from '../state/tabs';
import { closeMenu, report } from '../state/ui';
import { useDockRoom } from './Dock';
import { Button, CheckBox, FileIcon, Name } from './parts';
import { useCurtain } from './useCurtain';
import { scrollToSee, useInView, type Long } from './useInView';
import { useSize } from './useSize';
import { useSteady } from './useSteady';

const ICONS: Record<CleanKind, Icon> = {
  trash: Trash2, temp: FileClock, browser: Globe, app: AppWindow, report: Bug, tool: Hammer,
  copy: Copy, installer: Download, archive: Archive, large: HardDriveDownload, received: MessageCircle, project: FolderClock,
};

const ACTIVE = 'input:not(.typed), [role="menu"], [role="dialog"] *';

export function Clean({ pane, root }: { pane: Pane; root: string }) {
  const cleaning = useClean((all) => cleaningAt(all, root));
  useLayoutEffect(() => followCleaning(root), [root]);
  if (!cleaning) return null;
  return (
    <>
      <Overview cleaning={cleaning} />
      <div className="pane-body">
        {cleaning.error ? (
          <div className="empty" role="alert">
            <p>{explain(cleaning.error)}</p>
            <div><Button onClick={() => searchAgain(root)}>다시 찾기</Button></div>
          </div>
        ) : <Findings pane={pane} cleaning={cleaning} />}
      </div>
    </>
  );
}

// ── 비울 크기 ─────────────────────────────────────────────────

/** 디스크 하나를 한 줄로. 이미 쓰는 자리 가운데 얼마가 비는지 보인다. */
function Overview({ cleaning: { root, groups, searching, seen } }: { cleaning: Cleaning }) {
  const disk = useCore((state) => state.disks.find((one) => samePath(one.path, root)));
  const busy = useCore(isCleaning);
  const { junk, own } = tally(groups);
  const total = disk?.total ?? 0;
  const used = Math.max(total - (disk?.free ?? 0) - junk.bytes - own.bytes, 0);
  const parts = [
    { key: 'used', label: '계속 쓰는 자리', bytes: used, text: diskSize(used) },
    { key: 'junk', label: '바로 비울 자리', bytes: junk.bytes, text: fileSize(junk.bytes) },
    { key: 'own', label: '휴지통으로 옮길 자리', bytes: own.bytes, text: fileSize(own.bytes) },
    { key: 'free', label: '남은 자리', bytes: disk?.free ?? 0, text: diskSize(disk?.free ?? 0) },
  ];
  const nothing = !junk.count && !own.count;
  return (
    <header className="clean-over" role="region" aria-label="비울 자리">
      <p className="cut">비울 자리{searching.length > 0 && <span role="status"> · {seen ? `찾는 중, 내 파일 ${count(seen)}개를 살펴봤습니다` : '찾는 중'}</span>}</p>
      <strong>{fileSize(junk.bytes + own.bytes)}</strong>
      <Button kind="primary" disabled={busy || nothing} onClick={() => void startClean(root)}>
        {busy ? '비우는 중' : own.count && !junk.count ? '휴지통으로 옮기기' : '비우기'}
      </Button>
      {total > 0 && (
        <>
          <div className="clean-bar" role="img" aria-label={parts.map(({ label, text }) => `${label} ${text}`).join(', ')}>
            {parts.map(({ key, label, bytes, text }) => (
              <i key={key} data-part={key} data-none={bytes === 0 || undefined} data-tip={`${label} ${text}`} style={{ flexGrow: bytes / total }} />
            ))}
          </div>
          <ul className="clean-legend">
            {parts.map(({ key, label, bytes, text }) => (key !== 'own' || bytes > 0) && (
              <li key={key}><i data-part={key} /><span className="cut">{label}</span> <b>{text}</b></li>
            ))}
          </ul>
        </>
      )}
    </header>
  );
}

// ── 찾은 것 ───────────────────────────────────────────────────

const CHORES = [
  { title: 'Windows 업데이트가 남긴 것', note: '업데이트 파일과 이전 Windows는 Windows의 저장소 설정에서 지웁니다', open: host.openStorageSettings },
  { title: '드라이브 최적화', note: '흩어진 조각을 모으는 일은 Windows에 맡깁니다', open: host.openDriveOptimizer },
];

/** 스크롤되는 줄 하나 */
type Line =
  | { type: 'title'; title: string; note: string }
  | { type: 'head'; block: Block }
  | { type: 'item'; item: CleanItem; group: Group }
  | { type: 'note'; text: string }
  | { type: 'chore'; chore: (typeof CHORES)[number] };

const SECTION_KEYS = Object.keys(SECTIONS) as SectionKey[];
const idOf = ({ id }: CleanItem) => id;
/** 마우스가 이만큼 멈춰 있어야 줄을 치운다. 목록 위에 있으면 누르려던 참일 수 있어 더 기다린다. */
const [CALM, CALM_ON_ROWS] = [700, 2500];

/** 다 찾은 자리. 그때부터는 없는 갈래를 줄로 두지 않는다. */
function useTidied(searching: readonly CleanKind[], isCalm: () => boolean): Record<SectionKey, boolean> {
  const over = (key: SectionKey) => !SECTIONS[key].kinds.some((kind) => searching.includes(kind));
  const [tidied, setTidied] = useState(() => ({ junk: over('junk'), own: over('own') }));
  const now = { junk: tidied.junk && over('junk'), own: tidied.own && over('own') };
  const waiting = SECTION_KEYS.filter((key) => over(key) && !now[key]).join();
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => isCalm() && setTidied((before) => ({ ...before, ...Object.fromEntries(waiting.split(',').map((key) => [key, true])) })), CALM / 2);
    return () => clearInterval(timer);
  }, [waiting]);
  // 처음부터 다시 찾기 시작했으면 갈래를 모두 되돌려 놓는다.
  if (tidied.junk !== now.junk || tidied.own !== now.own) setTidied(now);
  return now;
}

const BOTTOM = 16;

function Findings({ pane, cleaning }: { pane: Pane; cleaning: Cleaning }) {
  const { groups, choice, searching, open } = cleaning;
  const [scroller, rows] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const { height } = useSize(scroller);
  const scale = useScale((state) => state.value);
  const onWindows = useCore((state) => state.onWindows);
  const below = Math.max(useDockRoom(), BOTTOM);
  const { query } = pane;
  const filters = query.trim() !== '';

  const lastMove = useRef(-CALM);
  const tidied = useTidied(searching, () => performance.now() - lastMove.current > (scroller.current?.matches(':hover') ? CALM_ON_ROWS : CALM));
  const sections = useMemo(
    () => SECTION_KEYS.map((key) => ({ key, blocks: blocksOf(groups, key, { choice, open, searching, query, where: folderText }, tidied[key]) })),
    [groups, choice, open, searching, query, tidied.junk, tidied.own],
  );
  const sorted = useMemo(() => sections.flatMap(({ blocks }) => blocks.flatMap(({ group, open: wide }) => (wide ? group.items : []))), [sections]);
  const { entries: items, moved } = useSteady(sorted, true, searching.length > 0, query, idOf);

  /** 줄과, 줄마다 시작하는 자리. `heads`는 갈래의 제목이 몇 번째 줄부터 몇 번째 앞까지 위에 붙어 있을지 */
  const { lines, starts, heads, entries, lineOf, rowOf, strips } = useMemo(() => {
    const [title, tall, line, note] = [grow(28, 36, scale), grow(16, 36, scale), grow(8, 36, scale), grow(16, 20, scale)];
    const [lines, starts] = [[] as Line[], [0]];
    const heads: { from: number; to: number }[] = [];
    const add = (one: Line, size: number) => {
      lines.push(one);
      starts.push(starts.at(-1)! + size);
    };
    const byKind = Map.groupBy(items, ({ kind }) => kind);
    for (const { key, blocks } of sections) {
      if (filters && !blocks.length) continue;
      add({ type: 'title', title: SECTIONS[key].title, note: SECTIONS[key].note }, title);
      for (const block of blocks) {
        const from = lines.length;
        add({ type: 'head', block }, tall);
        if (block.open) for (const item of byKind.get(block.group.kind) ?? []) add({ type: 'item', item, group: block.group }, line);
        heads.push({ from, to: lines.length });
      }
      const text = filters ? '' : lacking(key, blocks);
      if (text) add({ type: 'note', text }, note);
    }
    if (onWindows && !filters) {
      add({ type: 'title', title: 'Windows에서 할 일', note: '관리자 권한이 드는 일은 Windows의 화면을 엽니다' }, title);
      for (const chore of CHORES) add({ type: 'chore', chore }, tall);
    }
    const lineOf = lines.flatMap((one, at) => (one.type === 'head' || one.type === 'item' ? [at] : []));
    const entries = lineOf.map((at) => {
      const one = lines[at]!;
      return one.type === 'item' ? entryOf(one.item) : HEADS[(one as Line & { type: 'head' }).block.group.kind];
    });
    const rowOf = new Map(lineOf.map((at, index) => [at, index]));
    let next = 0;
    const strips = lines.map((one) => (one.type === 'item' ? { label: null, from: next++, count: 1 } : { label: labelOf(one), from: next, count: 0 }));
    return { lines, starts, heads, entries, lineOf, rowOf, strips };
  }, [sections, items, filters, onWindows, scale]);
  const findings = useMemo(() => items.map(entryOf), [items]);

  const all = starts.at(-1)!;
  const long: Long = { starts, lead: 0, room: height, most: Math.max(all + below - height, 0) };
  const [begin] = useState(() => scrollOf(pane.id));
  const [[first, last], look] = useInView(long, { from: begin });
  useLayoutEffect(() => {
    if (height > 0) scroller.current!.scrollTop = begin;
  }, [height > 0]);

  const jumped = useRef(0);
  const layout = { mode: 'clean', sideways: false, row: grow(8, 36, scale), strips, starts };
  // 다 찾은 다음에 줄이 줄면 지웠거나 없어진 것이다. 그때도 접을 때처럼 아래의 것이 올라온다.
  const inside = ({ group, open: wide }: Block) => (wide ? `+${searching.length ? '' : group.items.length}` : '');
  const shown = sections.flatMap(({ blocks }) => blocks.map((block) => `${block.group.kind}${inside(block)}`)).join(' ');
  useCurtain(rows, scroller, 0, { layout, entries: findings, open: shown, shape: `${query}|${scale}` }, jumped);

  // ── 단축키가 찾아보는 것 ─────────────────────────────────────

  /** 펼친 갈래의 안이면, 그동안 위에 붙어 있는 제목의 높이 */
  const roofOf = (at: number) => {
    const head = heads.find(({ from, to }) => at > from && at < to);
    return head ? starts[head.from + 1]! - starts[head.from]! : 0;
  };
  const latest = useRef({ entries, lineOf, starts, long, lines, roofOf, look });
  latest.current = { entries, lineOf, starts, long, lines, roofOf, look };
  useEffect(() => {
    const now = () => latest.current;
    const inside = (index: number) => Math.min(Math.max(index, 0), now().entries.length - 1);
    return registerList(pane.id, {
      get entries() {
        return now().entries;
      },
      step: (index, _, dy) => inside(index + dy),
      page: (index, direction) => {
        const { lineOf, starts } = now();
        const from = starts[lineOf[index]!]!;
        const room = Math.max(scroller.current!.clientHeight * 0.8, 1);
        let to = inside(index + direction);
        while (to !== inside(to + direction) && Math.abs(starts[lineOf[to]!]! - from) < room) to += direction;
        return to;
      },
      reveal: (index) => {
        const { lineOf, starts, long, lines, roofOf } = now();
        const [view, at] = [scroller.current!, lineOf[index]];
        if (at === undefined) return;
        // 묶음의 첫 줄이면 제목까지 함께 보인다.
        const top = lines[at - 1]?.type === 'title' ? starts[at - 1]! : starts[at]! - roofOf(at);
        view.scrollTop = top < view.scrollTop ? top : scrollToSee({ ...long, room: view.clientHeight }, at, view.scrollTop, BOTTOM);
      },
      // 위에 붙어 있는 제목을 눌러 접으면, 그 제목이 있던 자리로 먼저 돌아간다.
      comeBack: ([key]) => {
        const { entries, lineOf, starts, look } = now();
        const home = starts[lineOf[entries.findIndex(({ path }) => path === key)]!];
        const view = scroller.current!;
        if (home === undefined || home >= view.scrollTop) return;
        jumped.current = home - view.scrollTop;
        view.scrollTop = home;
        look(home, true);
      },
      focus: () => scroller.current?.focus({ preventScroll: true }),
      pointOf: (index) => {
        const { lineOf, starts } = now();
        const [view, box] = [scroller.current!, scroller.current!.getBoundingClientRect()];
        const at = lineOf[index]!;
        return { x: box.left + 56, y: Math.max(box.top + starts[at + 1]! - view.scrollTop - 12, box.top + 12) };
      },
    });
  }, [pane.id]);
  const active = useTabs((state) => state.tabs.find((tab) => tab.id === state.active)?.focus === pane.id);
  useEffect(() => {
    if (active && !document.activeElement?.matches(ACTIVE)) scroller.current?.focus({ preventScroll: true });
  }, [active]);

  // ── 마우스 ───────────────────────────────────────────────────

  const [byKeys, setByKeys] = useState(false);
  const live = () => useTabs.getState().panes[pane.id]!;
  const again = useRef(false);
  const partOf = (event: { target: EventTarget }) => {
    const target = event.target as Element;
    const index = Number(target.closest('[data-i]')?.getAttribute('data-i') ?? -1);
    return { entry: entries[index], index, onCheck: target.closest('[data-check]') !== null };
  };
  const choose = (index: number, { ctrlKey, shiftKey }: { ctrlKey: boolean; shiftKey: boolean }) => {
    const { path } = entries[index]!;
    const { selected, anchor } = live();
    if (shiftKey) {
      const from = Math.max(entries.findIndex((entry) => entry.path === anchor), 0);
      const range = entries.slice(Math.min(from, index), Math.max(from, index) + 1).map((entry) => entry.path);
      setSelection(pane.id, ctrlKey ? [...selected, ...range] : range, path, anchor ?? entries[0]!.path);
    } else if (ctrlKey) {
      const next = new Set(selected);
      if (!next.delete(path)) next.add(path);
      setSelection(pane.id, next, path);
    } else setSelection(pane.id, [path], path);
  };
  const down = (event: PointerEvent) => {
    if ((event.target as Element).closest('button')) return;
    closeMenu();
    focusPane(pane.id);
    scroller.current!.focus({ preventScroll: true });
    const { entry, index, onCheck } = partOf(event);
    again.current = false;
    if (!entry) return void (event.ctrlKey || event.shiftKey || setSelection(pane.id, []));
    const isSelected = live().selected.has(entry.path);
    if (event.button === 2) return void (isSelected || choose(index, { ctrlKey: false, shiftKey: false }));
    if (event.button !== 0 || onCheck) return;
    // 갈래는 누르면 펼쳐진다. 골라 둔 것은 그대로 두고 키보드만 옮긴다.
    if (entry.path in KIND_AT && !event.ctrlKey && !event.shiftKey) return setSelection(pane.id, live().selected, entry.path);
    if (!isSelected || event.shiftKey || event.ctrlKey) choose(index, event);
    else again.current = true;
    if (isMark(entry.path)) return;
    watchDrag(event, () => {
      const chosen = entries.filter(({ path }) => !isMark(path) && live().selected.has(path));
      const [one] = chosen;
      return one ? {
        kind: 'files', paths: outermost(chosen.map(({ path }) => path)), allFolders: chosen.every(({ isDir }) => isDir), name: one.name.normalize('NFC'), icon: kindOf(one).icon,
        byRight: false,
      } : null;
    });
  };
  const click = (event: MouseEvent) => {
    const { entry, index, onCheck } = partOf(event);
    if (!entry || wasDrag()) return;
    const now = live();
    const kind = KIND_AT[entry.path];
    // 고른 줄 가운데 하나의 확인란을 누르면 고른 줄을 모두 바꾼다.
    if (onCheck) return void (now.selected.size > 1 && now.selected.has(entry.path) ? turnRows(now, now.selected) : kind ? turnKind(now, kind) : turnRows(now, [entry.path]));
    if (kind && !event.ctrlKey && !event.shiftKey) openKind(now, kind);
    else if (again.current) choose(index, event);
  };
  const nothing = filters && !entries.length;

  const nameRow = (key: string) => `${pane.id} ${key}`.replace(/\s/g, '-');
  const lineAt = (at: number, style: CSSProperties, strip?: number): ReactNode => {
    const one = lines[at]!;
    const props = { className: 'strip', style, 'data-strip': strip };
    if (one.type === 'title') return <div key={one.title} {...props} role="none"><Title {...one} /></div>;
    if (one.type === 'note') return <p key={one.text} {...props} className="strip clean-none">{one.text}</p>;
    if (one.type === 'chore') return <div key={one.chore.title} {...props} role="none"><Chore {...one.chore} /></div>;
    const index = rowOf.get(at)!;
    const entry = entries[index]!;
    const common = { id: nameRow(entry.path), index, selected: pane.selected.has(entry.path), cursor: pane.cursor === entry.path };
    return one.type === 'head'
      ? <div key={entry.path} {...props} role="none" data-pin={one.block.open ? '' : undefined}><Head {...common} group={one.block.group} open={one.block.open} searching={searching.includes(one.block.group.kind)} /></div>
      : <div key={entry.path} {...props} role="none"><Item {...common} item={one.item} picked={one.group.picked.has(one.item.id)} /></div>;
  };
  const drawn: ReactNode[] = [];
  const held = new Map(heads.map((head) => [head.from, head]));
  const pinned = heads.find(({ from, to }) => from < first && first < to);
  for (const at of [...(pinned ? [pinned.from] : []), ...Array.from({ length: Math.max(last - first, 0) }, (_, i) => first + i)]) {
    const [head, top, size] = [held.get(at), starts[at]!, starts[at + 1]! - starts[at]!];
    drawn.push(head ? (
      <div key={`hold ${labelOf(lines[at] as Line & { type: 'head' })}`} className="hold" style={{ top, height: starts[head.to]! - top }} data-strip={at}>
        {lineAt(at, { top: 0, height: size, zIndex: 1 })}
      </div>
    ) : lineAt(at, { top, height: size }, at));
  }

  return (
    <div
      className="list" data-mode="clean" data-keys={byKeys || undefined} onKeyDown={() => setByKeys(true)} onPointerDown={() => setByKeys(false)}
      onPointerMove={() => {
        moved();
        lastMove.current = performance.now();
      }}
    >
      <div
        ref={scroller} className="scroller" data-scroll tabIndex={0} role="tree" aria-multiselectable aria-label="지울 수 있는 것"
        aria-activedescendant={pane.cursor === null ? undefined : nameRow(pane.cursor)}
        onScroll={({ currentTarget }) => {
          look(currentTarget.scrollTop);
          rememberScroll(pane.id, currentTarget.scrollTop);
        }}
        onPointerDown={down} onClick={click}
        onDoubleClick={(event) => {
          const { entry, onCheck } = partOf(event);
          if (entry && !onCheck && !(entry.path in KIND_AT)) openFinding(live());
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          if (partOf(event).entry && !wasDrag()) void openCleanMenu(live(), { x: event.clientX, y: event.clientY });
        }}
      >
        <div ref={rows} className="rows" style={{ height: all, marginBottom: below }}>{height > 0 && drawn}</div>
      </div>
      {nothing && <div className="empty" style={{ pointerEvents: 'none' }}><p>‘{query.trim()}’에 맞는 것이 없습니다</p></div>}
    </div>
  );
}

const KIND_AT = Object.fromEntries(Object.keys(KINDS).map((kind) => [headKey(kind as CleanKind), kind as CleanKind])) as Record<string, CleanKind | undefined>;

const labelOf = (line: Exclude<Line, { type: 'item' }>) =>
  line.type === 'head' ? headKey(line.block.group.kind) : line.type === 'title' ? line.title : line.type === 'note' ? line.text : line.chore.title;

// ── 줄 ────────────────────────────────────────────────────────

const Title = ({ title, note }: { title: string; note: string }) => (
  <div className="clean-title"><h3>{title}</h3><small className="cut" data-tip={note}>{note}</small></div>
);

function Chore({ title, note, open }: (typeof CHORES)[number]) {
  return (
    <button type="button" className="row clean-line" onClick={() => void open().catch(report)}>
      <span className="clean-lead"><ExternalLink size={20} strokeWidth={1.5} /></span>
      <span className="clean-text"><span className="cut">{title}</span><small className="cut" data-tip={note}>{note}</small></span>
    </button>
  );
}

interface RowProps {
  id: string;
  index: number;
  selected: boolean;
  cursor: boolean;
}

const Head = memo(function Head({ id, index, selected, cursor, group, open, searching }: RowProps & { group: Group; open: boolean; searching: boolean }) {
  const { kind, items, state, off } = group;
  const { title, note } = KINDS[kind];
  const Mark = ICONS[kind];
  const { many, size } = sumText(group, searching);
  const says = busyNote(kind, items) || note;
  const isEmpty = !items.length;
  return (
    <div
      className="row clean-line" id={id} data-i={index} data-cursor={cursor || undefined} data-empty={isEmpty || undefined} role="treeitem" aria-level={1}
      aria-selected={selected} aria-expanded={isEmpty ? undefined : open} aria-checked={isEmpty ? undefined : state === 'indeterminate' ? 'mixed' : state} aria-label={title}
    >
      <span className="clean-lead">
        <span className="clean-check" data-check data-off={off || undefined}>{!isEmpty && <CheckBox checked={state} />}</span>
        <ChevronRight className="clean-turn" size={16} strokeWidth={1.5} />
        <Mark size={20} strokeWidth={1.5} />
      </span>
      <span className="clean-text"><b className="cut">{title}</b><small className="cut" data-tip={says === note ? note : `${note}\n${says}`}>{says}</small></span>
      <span className="clean-end"><small>{many}</small><b>{size}</b></span>
    </div>
  );
});

/** 줄에 적는, 어디에 있는 무엇인지 */
function noteOf(item: CleanItem): string {
  const { kind, inUse, files, modified, keep, isDir } = item;
  if (inUse) return busyNote(kind, [item]);
  if (kind === 'trash') return `버린 것 ${count(files)}개`;
  if (keep !== null) return `${folderText(item)} · 남겨 둘 것은 ${shortPlace(core(), parentOf(keep) ?? keep)}에 있습니다`;
  const date = modified === null ? '' : when(modified);
  if (isOwn(kind)) return [folderText(item), date].filter(Boolean).join(' · ');
  return [isDir || files > 1 ? `파일 ${count(files)}개` : '', date].filter(Boolean).join(' · ');
}

const Item = memo(function Item({ id, index, selected, cursor, item, picked }: RowProps & { item: CleanItem; picked: boolean }) {
  const { kind, path, isDir, bytes, inUse, modified } = item;
  const [entry, Mark] = [entryOf(item), ICONS[kind]];
  const note = noteOf(item);
  const tip = [path, modified === null ? '' : fullDate(modified)].filter(Boolean).join('\n');
  return (
    <div
      className="row clean-line" id={id} data-i={index} data-cursor={cursor || undefined} role="treeitem" aria-level={2}
      aria-selected={selected} aria-checked={picked} aria-label={titleOf(item)}
    >
      <span className="clean-lead" data-inner>
        <span className="clean-check" data-check data-off={inUse || undefined}><CheckBox checked={picked} /></span>
        {isOwn(kind) || kind === 'temp' ? <FileIcon entry={entry} size={20} /> : <Mark size={20} strokeWidth={1.5} />}
      </span>
      <span className="clean-text" data-tip={tip || undefined}><Name text={titleOf(item)} isDir={isDir} /><small className="cut">{note}</small></span>
      <span className="clean-end"><span>{fileSize(bytes)}</span></span>
    </div>
  );
});
