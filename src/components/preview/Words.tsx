import { useLayoutEffect, useState } from 'react';
import type { WordsPart } from '../../bindings/core';
import { placeIn } from '../../state/preview';
import { Facts } from './Facts';
import { useReading } from './reading';
import type { ViewerProps } from './viewer';

interface Props extends Pick<ViewerProps, 'on' | 'onReady'> {
  path: string;
  parts: WordsPart[];
}

/** 모양을 그릴 수 없는 워드와 PPT 문서. 글만 꺼내 보여 준다. */
export function Words({ path, parts, on, onReady }: Props) {
  const [place] = useState(() => placeIn<{ at: number }>(path));
  const { box, page, zoom, onScroll } = useReading(on, true, place);
  useLayoutEffect(onReady, []);
  return (
    <>
      <Facts><span className="cut">모양은 보여 줄 수 없어 글만 보입니다</span></Facts>
      <div ref={box} className="doc words" onScroll={onScroll}>
        <article ref={page} style={{ zoom }}>
          {parts.map(({ title, lines }, i) => (
            <section key={i}>
              {title && <h2>{title}</h2>}
              {lines.map((line, j) => <p key={j}>{line}</p>)}
            </section>
          ))}
        </article>
      </div>
    </>
  );
}
