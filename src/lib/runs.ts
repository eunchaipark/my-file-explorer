/** 엔진이 알려 준 글 조각으로, 그림 위에서 찾고 고를 수 있는 투명한 글을 만든다. */

import { widthOf } from './measure';
import type { Letters, PageSize } from './paged';

/** 한 줄 안에서 모양이 같은 글. 자리와 크기는 100%일 때의 픽셀이다. */
export interface Run {
  text: string;
  /** 왼쪽 위 */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 글자의 크기 */
  size: number;
  /** 왼쪽 위를 중심으로 돌린 각도 */
  angle?: number;
  /** 다음 조각과의 사이에 넣을 것. 문단이 끝나면 줄바꿈, 표의 옆 칸으로 가면 탭이다. 줄만 바뀌었으면 아무것도 넣지 않는다. */
  end: '' | ' ' | '\t' | '\n';
}

type Box = Pick<Run, 'x' | 'y' | 'width' | 'height'>;

/** 같은 줄에 나란히 있는지 */
export const isBeside = (a: Box, b: Box) => Math.abs(a.y + a.height / 2 - b.y - b.height / 2) < Math.max(a.height, b.height) / 2;

/** 서로 다른 문단이나 칸 사이에 넣을 것 */
export const between = (a: Box, b: Box): Run['end'] => (isBeside(a, b) && b.x >= a.x + a.width - 1 ? '\t' : '\n');

export function lettersOf(runs: Run[], { height }: PageSize): Letters {
  const made: Letters = { text: '', starts: [], tops: [] };
  for (const { text, y, end } of runs) {
    made.starts.push(made.text.length);
    made.tops.push(y / height);
    made.text += text + end;
  }
  return made;
}

/** 글의 모양은 보이지 않으므로 글꼴은 하나로 두고, 너비만 그림에 맞춘다. */
const FAMILY = 'sans-serif';

/** `layer`를 채우고, `runs`의 차례대로 조각마다의 요소를 돌려준다. */
export function coverWith(runs: Run[], { width, height }: PageSize, layer: HTMLElement): HTMLElement[] {
  const all = document.createDocumentFragment();
  const spans = runs.map((run) => {
    const span = document.createElement('span');
    span.textContent = run.text;
    const natural = widthOf(run.text, `${run.size}px ${FAMILY}`);
    Object.assign(span.style, {
      left: `${(run.x / width) * 100}%`, top: `${(run.y / height) * 100}%`, fontFamily: FAMILY, lineHeight: String(run.height / run.size),
    });
    // 덮는 글의 크기는 PDF의 단위(1/72인치)로 적게 되어 있다.
    span.style.setProperty('--font-height', `${run.size * 0.75}px`);
    if (natural > 0) span.style.setProperty('--scale-x', String(run.width / natural));
    if (run.angle) span.style.setProperty('--rotate', `${run.angle}deg`);
    all.append(span);
    if (run.end === '\n') all.append(Object.assign(document.createElement('br'), { role: 'presentation' }));
    else if (run.end) {
      const gap = Object.assign(document.createElement('span'), { role: 'presentation', textContent: run.end });
      gap.style.setProperty('--font-height', '0px');
      all.append(gap);
    }
    return span;
  });
  Object.assign(layer.style, { width: '100%', height: '100%' });
  layer.append(all);
  return spans;
}
