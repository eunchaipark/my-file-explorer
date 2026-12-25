/** 워드 엔진이 알려 준 글을, 이어서 읽을 수 있는 조각으로 바꾼다. */

import type { DocxTextRunInfo } from '@silurus/ooxml/docx';
import { between, isBeside, type Run } from './runs';

type Info = Pick<DocxTextRunInfo, 'text' | 'x' | 'y' | 'w' | 'h' | 'highlightBounds' | 'fontSize' | 'transform' | 'inlineContent' | 'source' | 'sourceRunIndex'>;

const paragraphOf = ({ source }: Info) => `${source?.story} ${source?.storyInstance} ${source?.path.join()}`;

export function runsOf(infos: Info[]): Run[] {
  const runs: Run[] = [];
  let last: { run: Run; info: Info } | null = null;
  let tabbed = false;
  for (const info of infos) {
    // 탭이나 글 사이에 낀 그림은 글이 없다.
    if (info.inlineContent || !info.text) {
      tabbed ||= info.inlineContent === 'tab';
      continue;
    }
    const { text, x, y, w: width, h, highlightBounds, fontSize: size, transform } = info;
    const run: Run = { text, x, y, width, height: highlightBounds?.height ?? h, size, end: '\n' };
    if (transform) {
      const { a, b } = new DOMMatrix(transform);
      run.angle = (Math.atan2(b, a) * 180) / Math.PI;
    }
    if (last) last.run.end = endOf(last, { run, info }, tabbed);
    runs.push(run);
    last = { run, info };
    tabbed = false;
  }
  return runs;
}

function endOf(a: { run: Run; info: Info }, b: { run: Run; info: Info }, tabbed: boolean): Run['end'] {
  if (paragraphOf(a.info) !== paragraphOf(b.info)) return between(a.run, b.run);
  if (tabbed) return '\t';
  // 자리가 모자라 넘어간 줄은 앞 조각에서 바로 이어진다. 일부러 줄을 바꾼 곳은 그 줄바꿈도 한 조각으로 세어 번호가 건너뛴다.
  const skips = (b.info.sourceRunIndex ?? 0) - (a.info.sourceRunIndex ?? 0) > 1;
  return skips && !a.run.angle && !isBeside(a.run, b.run) ? '\n' : '';
}
