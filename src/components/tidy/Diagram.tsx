/** 폴더 그림. ‘지금’에서 ‘정리한 뒤’로 넘어가면 파일 아이콘이 새 폴더로 날아가, 무엇이 어디로 가는지 눈으로 따라간다. */

import { Ellipsis, Trash2 } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from 'react';
import type { TidyLook } from '../../bindings/core';
import { wasDrag, watchDrag } from '../../drag';
import { count } from '../../lib/format';
import { FolderIcon, type Icon } from '../../lib/icons';
import { kindOf } from '../../lib/kinds';
import { clashIn } from '../../lib/tidy/hand';
import { iconAt, sceneAfter, sceneNow, type Card, type Sizes } from '../../lib/tidy/scene';
import { spriteOf, Stage } from '../../lib/tidy/stage';
import { grow, useScale } from '../../state/scale';
import { shownList } from '../../state/shown';
import { focusPane, setSelection, type Pane } from '../../state/tabs';
import { lookTidy, type Tidying } from '../../state/tidy';
import { closeMenu } from '../../state/ui';
import { namePlace, openPlaceMenu, openRowMenu, pickPlace, type Sheet } from '../../tidy';
import { useDockRoom } from '../Dock';
import { IconButton } from '../parts';
import { useSize } from '../useSize';
import { NameField } from './NameField';

const ICON = 16;
/** 처음에 ‘지금’을 보여 주는 시간. 어질러진 모습을 알아볼 만큼만 둔다. */
const FIRST = 700;

const kinds = new WeakMap<TidyLook, { icons: Icon[]; of: Uint8Array }>();

/** 파일의 번호마다 아이콘이 몇 번째 그림인지 */
function kindsOf(look: TidyLook) {
  let found = kinds.get(look);
  if (!found) {
    const at = new Map<Icon, number>();
    const of = Uint8Array.from(look.files, ({ name }) => {
      const { icon } = kindOf({ name, isDir: false });
      if (!at.has(icon)) at.set(icon, at.size);
      return at.get(icon)!;
    });
    kinds.set(look, (found = { icons: [...at.keys()], of }));
  }
  return found;
}

interface Props {
  pane: Pane;
  tidying: Tidying;
  sheet: Sheet;
  /** 그림이 놓이는 칸의 너비 */
  width: number;
}

export function Diagram({ pane, tidying, sheet, width }: Props) {
  const { root, shown, editing } = tidying;
  const { facts, plan, rows, entries } = sheet;
  const { look } = facts;
  const scroller = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const palette = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLElement>(null);
  const stage = useRef<Stage>(null);
  const { height } = useSize(scroller);
  const below = useDockRoom();
  const scale = useScale((state) => state.value);
  const sizes = useMemo<Sizes>(() => ({ width: width - 32, head: grow(14, 20, scale), icon: ICON, pitch: 20, pad: 12, gap: 8, indent: 20, digit: 7 * scale }), [width, scale]);
  const after = shown === 'after';
  const scene = useMemo(() => (width > 0 ? (after ? sceneAfter : sceneNow)(facts, plan, sizes) : null), [after, facts, plan, sizes]);
  const { icons, of } = kindsOf(look);

  useLayoutEffect(() => {
    const made = (stage.current = new Stage(canvas.current!, board.current!, scroller.current!));
    return () => made.close();
  }, []);

  useEffect(() => {
    let live = true;
    void Promise.all([...palette.current!.children].map((svg) => spriteOf(svg as SVGSVGElement, ICON))).then((sprites) => live && stage.current!.icons(sprites, of));
    return () => void (live = false);
  }, [look]);

  const before = useRef(look);
  useLayoutEffect(() => {
    if (scene) stage.current!.show(scene, sizes, before.current === look);
    before.current = look;
  }, [scene]);
  useLayoutEffect(() => stage.current!.look(), [height]);

  const chosen = useMemo(() => new Set(rows.flatMap(({ at }, i) => (at !== null && pane.selected.has(entries[i]!.path) ? [at] : []))), [rows, entries, pane.selected]);
  useEffect(() => stage.current!.mark(chosen), [chosen]);

  const isReady = scene !== null;
  useEffect(() => {
    if (shown !== 'first' || !isReady) return;
    const timer = setTimeout(() => lookTidy(root, { shown: 'after' }), FIRST);
    return () => clearTimeout(timer);
  }, [shown, isReady, root]);

  // ── 아이콘 ───────────────────────────────────────────────────

  const fileAt = ({ clientX, clientY, target }: { clientX: number; clientY: number; target: EventTarget }) => {
    if (!scene || (target as Element).closest('button, input')) return null;
    const { left, top } = board.current!.getBoundingClientRect();
    return iconAt(scene, sizes, clientX - left, clientY - top);
  };
  /** 가리킨 아이콘 위에 보이지 않는 것을 하나 얹어, 옛 이름과 새 이름을 툴팁으로 알려 준다. */
  const point = (event: PointerEvent) => {
    const [at, element] = [event.buttons ? null : fileAt(event), tip.current!];
    element.hidden = at === null;
    if (at === null || element.dataset.at === String(at)) return;
    const [was, name] = [look.files[at]!.name, plan.changes.get(at)?.name];
    element.dataset.at = String(at);
    element.dataset.tip = name && name !== was ? `${was} → ${name}` : was;
    element.style.transform = `translate(${scene!.x[at]}px, ${scene!.y[at]}px)`;
  };
  const rowOf = (at: number) => rows.findIndex((row) => row.at === at);
  const down = (event: PointerEvent) => {
    // 끄는 동안 밑에 있는 폴더를 가리지 않게 치운다.
    tip.current!.hidden = true;
    closeMenu();
    focusPane(pane.id);
    const at = event.button === 1 ? null : fileAt(event);
    const index = at === null ? -1 : rowOf(at);
    if (index < 0) return;
    const { path } = entries[index]!;
    const held = event.ctrlKey || event.shiftKey;
    const next = new Set(held || pane.selected.has(path) ? pane.selected : []);
    if (!held || !next.delete(path)) next.add(path);
    setSelection(pane.id, next, path);
    shownList(pane.id)?.reveal(index);
    if (event.button !== 0 || !next.has(path)) return;
    const paths = rows.flatMap((row, i) => (row.at !== null && next.has(entries[i]!.path) ? [row.path] : []));
    watchDrag(event, () => ({ kind: 'tidy', root, paths, name: look.files[at!]!.name.normalize('NFC'), icon: icons[of[at!]!]! }));
  };
  const menu = (event: MouseEvent) => {
    event.preventDefault();
    if (wasDrag()) return;
    const at = { x: event.clientX, y: event.clientY };
    if (fileAt(event) !== null) return openRowMenu(pane, at);
    const key = (event.target as Element).closest<HTMLElement>('[data-drop-tidy]')?.dataset.dropTidy;
    if (key !== undefined) openPlaceMenu(pane, key, at, 'map');
  };

  const keyOf = editing && 'key' in editing && editing.at === 'map' ? editing.key : null;
  return (
    <div
      ref={scroller} className="scroller tidy-map" data-scroll tabIndex={-1} role="group" aria-label={after ? '정리한 뒤의 폴더' : '지금의 폴더'}
      style={below > 0 ? { paddingBottom: below + 8 } : undefined}
      onScroll={() => stage.current!.look()} onPointerMove={point} onPointerLeave={() => void (tip.current!.hidden = true)}
      onPointerDown={down} onContextMenu={menu}
    >
      <div ref={board} className="tidy-board">
        <canvas ref={canvas} aria-hidden />
        {scene?.cards.map((card) => <CardView key={card.id} card={card} head={sizes.head} pane={pane} sheet={sheet} root={root} editing={keyOf !== null && card.key === keyOf} />)}
        <i ref={tip} className="tidy-tip" data-tip="" data-tip-always="" hidden />
      </div>
      <div ref={palette} hidden>{icons.map((Kind, i) => <Kind key={i} size={ICON} />)}</div>
    </div>
  );
}

interface CardProps {
  card: Card;
  head: number;
  pane: Pane;
  sheet: Sheet;
  root: string;
  editing: boolean;
}

/** 상자의 글자와 버튼. 상자와 아이콘은 뒤에 있는 캔버스에 그려져 있다. */
const CardView = memo(function CardView({ card, head, pane, sheet, root, editing }: CardProps) {
  const { id, key, kind, name, fresh, count: files, note, more } = card;
  const open = (event: MouseEvent<HTMLElement>) => {
    const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
    openPlaceMenu(pane, key!, { x, y, width, height }, 'map');
  };
  const isPlace = kind === 'folder' && key !== null;
  return (
    <div
      className="tidy-card" data-card={id} data-kind={kind} style={{ width: card.w, height: card.h }} role="group"
      aria-label={`${name}${fresh ? ', 새 폴더' : ''}${files === null ? '' : `, 파일 ${count(files)}개`}`}
      {...(isPlace && { 'data-drop-tidy': key, 'data-drop-name': name })}
    >
      <div className="tidy-head" style={{ height: head }}>
        {kind === 'bin' ? <Trash2 size={16} strokeWidth={1.5} /> : <FolderIcon size={16} />}
        {editing ? (
          <NameField
            name={name} isDir label="폴더 이름" check={(next) => clashIn(sheet.plan.places, key!, next)}
            onName={(next) => namePlace(root, key!, next)} onClose={() => lookTidy(root, { editing: null })}
          />
        ) : isPlace ? (
          <button type="button" className="cut" data-tip={name} onClick={() => pickPlace(pane, sheet, key)} onDoubleClick={() => key && !card.kept && lookTidy(root, { editing: { key, at: 'map' } })}>{name}</button>
        ) : <span className="cut">{name}</span>}
        {fresh && <small className="tidy-new">새 폴더</small>}
        {files !== null && <small>{count(files)}</small>}
        {note && !editing && <small className="cut tidy-why" data-tip={note}>{note}</small>}
        {isPlace && key !== '' && <IconButton icon={Ellipsis} label="폴더 바꾸기" small aria-haspopup="menu" onClick={open} />}
      </div>
      {more > 0 && <small className="tidy-more" style={{ transform: `translate(${card.moreX}px, ${card.moreY}px)` }}>+{count(more)}</small>}
    </div>
  );
});
