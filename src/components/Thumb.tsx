import { useEffect, useReducer, useRef } from 'react';
import type { Entry } from '../bindings/core';
import { kindOf } from '../lib/kinds';
import { fitIn, sideOf } from '../lib/thumbs';
import { mayHaveThumb, thumbOf, wantThumb } from '../state/thumbs';
import { FileIcon } from './parts';

interface Props {
  entry: Entry;
  /** 그림이 놓이는 네모의 한 변 */
  box: number;
  /** 축소판이 없을 때 그 가운데에 놓는 아이콘의 크기 */
  icon: number;
}

/** 아이콘 보기에서 파일을 나타내는 그림. 축소판이 있으면 축소판을, 없으면 종류 아이콘을 보여 준다. */
export function Picture({ entry, box, icon }: Props) {
  const side = sideOf(box, window.devicePixelRatio);
  const [, again] = useReducer((n: number) => n + 1, 0);
  const may = mayHaveThumb(entry);
  const { thumb, known } = may ? thumbOf(entry, side) : { thumb: undefined, known: true };
  // 처음부터 있던 것은 바로 보이고, 나중에 나온 것은 아이콘과 부드럽게 바뀐다.
  const late = useRef(thumb === undefined);

  useEffect(() => (known ? undefined : wantThumb(entry, side, again)), [entry.path, entry.modified, entry.size, side, known]);

  // 그림이 아닌 것은 작은 아이콘을 붙여 무슨 파일인지 알아보게 한다.
  const marked = thumb && kindOf(entry).label !== '이미지';
  return (
    <span className="pic" data-grip data-thumb={thumb ? '' : undefined} style={{ width: box, height: box }}>
      <FileIcon entry={entry} size={icon} />
      {thumb && (
        <span className="miniature" data-late={late.current || undefined} data-clear={thumb.clear || undefined} style={fitIn(box, thumb)}>
          <img src={thumb.url} alt="" draggable={false} decoding="sync" />
          {marked && <FileIcon entry={entry} size={box > 100 ? 24 : 16} />}
        </span>
      )}
    </span>
  );
}
