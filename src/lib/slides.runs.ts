/** PPT 엔진이 알려 준 글을, 이어서 읽을 수 있는 조각으로 바꾼다. */

import type { PptxTextRunInfo } from '@silurus/ooxml/pptx';
import { isBeside, type Run } from './runs';

type Info = Omit<PptxTextRunInfo, 'origin' | 'hyperlink' | 'renderElementIndex' | 'elementIndex' | 'font'>;

export function runsOf(infos: Info[]): Run[] {
  const written = infos.filter(({ text }) => text);
  return written.map((info, i) => {
    const { text, w: width, h: height, fontSize: size } = info;
    return { text, width, height, size, ...placed(info), end: i + 1 < written.length ? endOf(info, written[i + 1]!) : '\n' };
  });
}

/** 글은 도형의 가운데를 축으로 도형과 함께 돌거나 뒤집힌다. */
function placed({ inShapeX, inShapeY, w, h, shapeX, shapeY, shapeW, shapeH, rotation, textBodyRotation = 0, shapeFlipH, shapeFlipV }: Info): Pick<Run, 'x' | 'y' | 'angle'> {
  const [middle, center] = [shapeW / 2, shapeH / 2];
  if (!rotation && !textBodyRotation && !shapeFlipH && !shapeFlipV) return { x: shapeX + inShapeX, y: shapeY + inShapeY };
  const turn = new DOMMatrix().rotate(rotation).scale(shapeFlipH ? -1 : 1, shapeFlipV ? -1 : 1).rotate(textBodyRotation);
  const at = (x: number, y: number) => {
    const point = turn.transformPoint({ x: x - middle, y: y - center });
    return { x: shapeX + middle + point.x, y: shapeY + center + point.y };
  };
  const corner = at(inShapeX, inShapeY);
  if (turn.a * turn.d - turn.b * turn.c > 0) return { ...corner, angle: (Math.atan2(turn.b, turn.a) * 180) / Math.PI };
  // 거울처럼 뒤집힌 글은 자리만 맞춘다.
  const opposite = at(inShapeX + w, inShapeY + h);
  return { x: Math.min(corner.x, opposite.x), y: Math.min(corner.y, opposite.y) };
}

const FRAME = ['shapeId', 'shapeX', 'shapeY', 'shapeW', 'shapeH'] as const;
const boxOf = ({ inShapeX: x, inShapeY: y, w: width, h: height }: Info) => ({ x, y, width, height });

function endOf(a: Info, b: Info): Run['end'] {
  if (FRAME.some((key) => a[key] !== b[key])) {
    // 표에서 옆 칸으로 가면 탭이고, 그 밖에는 서로 다른 도형이라 이어지지 않는 글이다.
    return a.shapeId === b.shapeId && a.tableCell && a.tableCell.row === b.tableCell?.row ? '\t' : '\n';
  }
  const gap = b.inShapeX - a.inShapeX - a.w;
  if (isBeside(boxOf(a), boxOf(b))) return Math.abs(gap) <= 1 ? '' : '\t';
  return wraps(a, b) ? '' : '\n';
}

/** 엔진은 문단이 어디에서 끝나는지 알려 주지 않는다. 다음 낱말이 들어갈 자리가 없던 줄이면 한 문단이 이어진 것이다. */
function wraps(a: Info, b: Info): boolean {
  const { shapeW, shapeH, textBodyRotation = 0 } = a;
  const long = textBodyRotation % 180 === 0 ? shapeW : shapeH;
  const start = (shapeW - long) / 2;
  const spaced = /\s$/.test(a.text);
  // 띄어 쓰지 않은 곳에서 줄이 바뀌는 것은 한글, 한자, 가나와 붙임표뿐이다.
  if (!spaced && !/[-\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7a3\uff00-\uffef]$/.test(a.text)) return false;
  const first = spaced ? /^\s*\S+/.exec(b.text)?.[0] ?? b.text : Array.from(b.text)[0]!;
  const needs = (b.w * first.length) / b.text.length;
  // 도형의 안쪽 여백은 왼쪽에 둔 만큼 오른쪽에도 있다고 본다.
  const inset = Math.max(0, Math.min(a.inShapeX, b.inShapeX) - start);
  return a.inShapeX + a.w + needs > start + long - Math.min(inset, a.fontSize) - 1;
}
