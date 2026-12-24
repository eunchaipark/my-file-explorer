import { useEffect, useState } from 'react';
import { isAppError } from '../../lib/host';
import type { Paged } from '../../lib/paged';
import { LockedError, openPdf } from '../../lib/pdf';
import { Pages } from './Pages';
import { BROKEN, LOCKED, type ViewerProps } from './viewer';

export default function Pdf({ entry, on, onReady, onTrouble }: ViewerProps) {
  const [doc, setDoc] = useState<Paged | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    const fail = (error: unknown) => {
      if (stop.signal.aborted) return;
      onTrouble(error instanceof LockedError ? LOCKED : isAppError(error) ? error : BROKEN);
    };
    openPdf(entry.path, entry.size, stop.signal, fail).then((opened) => (opened.count ? setDoc(opened) : fail(null)), fail);
    return () => stop.abort();
  }, []);
  return doc && <Pages doc={doc} path={entry.path} on={on} onReady={onReady} />;
}
