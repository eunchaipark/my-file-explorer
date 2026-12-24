import type { Entry } from '../../bindings/core';
import { fileSize, when } from '../../lib/format';
import { kindOf } from '../../lib/kinds';
import { shownName, useCore } from '../../state/core';
import { FileIcon } from '../parts';

/** 내용 대신 보여 주는 아이콘과 이름, 크기, 고친 때 */
export function About({ entry, more }: { entry: Entry; more?: string }) {
  const showExtensions = useCore((state) => state.settings.showExtensions);
  return (
    <div className="about">
      <FileIcon entry={entry} size={64} />
      <h3>{shownName(entry, showExtensions)}</h3>
      <small>{[kindOf(entry).label, more, fileSize(entry.size), when(entry.modified)].filter(Boolean).join(' · ')}</small>
    </div>
  );
}
