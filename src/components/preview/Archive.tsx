import { Lock } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Archive as Contents } from '../../bindings/core';
import { flatten, type Leaf } from '../../lib/archive';
import { count, fileSize, when } from '../../lib/format';
import { host } from '../../lib/host';
import { kindOf } from '../../lib/kinds';
import { nameOf } from '../../lib/paths';
import { fold, forms } from '../../lib/search';
import { placeIn, useAsViewer } from '../../state/preview';
import { grow, useScale } from '../../state/scale';
import { unpack } from '../../zip';
import { Button, Name } from '../parts';
import { evenly, scrollToSee, useInView } from '../useInView';
import { useSize } from '../useSize';
import { Facts } from './Facts';
import type { ViewerProps } from './viewer';

/** 압축 파일에 무엇이 들었는지. 풀지 않고 목록만 읽는다. */
export default function Archive({ entry, on, onReady, onTrouble }: ViewerProps) {
  const [place] = useState(() => placeIn<{ top: number }>(entry.path));
  const [contents, setContents] = useState<Contents | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => flatten(contents?.entries ?? []), [contents]);
  const height = grow(12, 20, useScale((state) => state.value));

  useEffect(() => {
    let live = true;
    host.listArchive(entry.path).then((found) => live && setContents(found), (error) => live && onTrouble(error));
    return () => void (live = false);
  }, []);
  useEffect(() => {
    if (contents) onReady();
  }, [contents]);

  const starts = useMemo(() => evenly(rows.length, height), [rows, height]);
  const total = starts.at(-1)! + 48;
  const room = useSize(box).height;
  const long = { starts, lead: 0, room, most: Math.max(total - room, 0) };
  const [[from, to], look] = useInView(long);
  const [back] = useState(place.top ?? 0);
  useLayoutEffect(() => {
    if (contents && back) box.current!.scrollTop = back;
  }, [contents]);
  const reveal = (row: number) => void (box.current!.scrollTop = scrollToSee(long, row, box.current!.scrollTop));

  const [hits, setHits] = useState<number[]>([]);
  const [now, setNow] = useState(-1);
  useAsViewer(on && contents !== null, {
    scroller: () => box.current,
    finder: {
      find: (text, found) => {
        const words = forms(text);
        const matched = rows.flatMap((row, i) => (words.some((word) => fold(row.name).includes(word)) ? [i] : []));
        const nearest = Math.max(0, matched.findIndex((i) => i >= Math.floor(box.current!.scrollTop / height)));
        setHits(matched);
        setNow(matched[nearest] ?? -1);
        if (matched.length) reveal(matched[nearest]!);
        found({ count: matched.length, at: nearest });
      },
      show: (at) => {
        setNow(hits[at]!);
        reveal(hits[at]!);
      },
      clear: () => {
        setHits([]);
        setNow(-1);
      },
    },
  });
  const marked = useMemo(() => new Set(hits), [hits]);

  const listed = contents?.entries.reduce((sum, { isDir }) => sum + (isDir ? 0 : 1), 0) ?? 0;
  return (
    <>
      <Facts>
        {contents && (
          <span className="cut">
            {[
              `파일 ${count(contents.files)}개`, `풀면 ${fileSize(contents.size)}`, contents.locked && '비밀번호가 걸려 있습니다',
              listed < contents.files && `앞의 ${count(listed)}개만 보입니다`,
            ].filter(Boolean).join(' · ')}
          </span>
        )}
        {contents && rows.length > 0 && <Button kind="primary" onClick={() => void unpack([entry.path])}>압축 풀기</Button>}
      </Facts>
      <div
        ref={box} className="zip" role="list" aria-label={nameOf(entry.path)}
        onScroll={({ currentTarget }) => look((place.top = currentTarget.scrollTop))}
      >
        <div className="zip-body" style={{ height: total }}>
          {rows.slice(from, to).map((leaf, i) => {
            const at = from + i;
            return <Row key={at} leaf={leaf} y={starts[at]!} mark={at === now ? 'now' : marked.has(at) ? 'found' : undefined} />;
          })}
        </div>
      </div>
      {contents && !rows.length && <div className="empty"><p>비어 있는 압축 파일입니다</p></div>}
    </>
  );
}

function Row({ leaf, y, mark }: { leaf: Leaf; y: number; mark: 'now' | 'found' | undefined }) {
  const { icon: Icon } = kindOf(leaf);
  return (
    <div className="zip-row" role="listitem" style={{ top: y, '--depth': leaf.depth } as React.CSSProperties} data-mark={mark}>
      <Icon size={16} strokeWidth={1.5} />
      <Name text={leaf.name} isDir={leaf.isDir} />
      {leaf.locked && <Lock size={12} strokeWidth={1.5} aria-label="잠김" />}
      <span className="zip-when">{leaf.modified ? when(Date.parse(leaf.modified)) : ''}</span>
      <span className="zip-size">{leaf.isDir ? '' : fileSize(leaf.size)}</span>
    </div>
  );
}
