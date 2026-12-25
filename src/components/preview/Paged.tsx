import { useEffect, useState } from 'react';
import type { WordsPart } from '../../bindings/core';
import { host } from '../../lib/host';
import { reaching, type Paged } from '../../lib/paged';
import { mayHaveWords, openPaper, type PaperKind } from '../../lib/papers';
import { viewerOf } from '../../lib/preview';
import { placeIn } from '../../state/preview';
import { Pages, type Place } from './Pages';
import { BROKEN, type ViewerProps } from './viewer';
import { Words } from './Words';

/** 쪽으로 나뉜 문서. 형식마다 엔진만 다르고 화면은 같다. */
export default function PagedView({ entry, on, onReady, onTrouble }: ViewerProps) {
  const kind = viewerOf(entry.name) as PaperKind;
  const [doc, setDoc] = useState<Paged | null>(null);
  const [parts, setParts] = useState<WordsPart[] | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    const fail = (error: unknown) => stop.signal.aborted || onTrouble(error);
    const open = async () => {
      const opened = await openPaper(kind)(entry.path, entry.size, stop.signal, fail);
      // 전에 보던 쪽이 아직 놓이지 않았으면, 거기까지 놓은 다음에 보여 준다.
      await reaching(opened, placeIn<Place>(entry.path).last ?? 0);
      if (stop.signal.aborted) return;
      if (opened.progress.count) setDoc(opened);
      else fail(BROKEN);
    };
    /** 엔진이 열지 못한 워드와 PPT 문서에서는 글만 꺼낸다. */
    const readWords = async (error: unknown) => {
      if (stop.signal.aborted || !mayHaveWords(kind, error)) return fail(error);
      const found = await host.readWords(entry.path);
      if (stop.signal.aborted) return;
      if (found.some((part) => part.lines.length)) setParts(found);
      else fail(BROKEN);
    };
    open().catch(readWords).catch(fail);
    return () => stop.abort();
  }, []);
  if (parts) return <Words {...{ parts, on, onReady }} path={entry.path} />;
  return doc && <Pages doc={doc} path={entry.path} on={on} slides={kind === 'slides'} onReady={onReady} />;
}
