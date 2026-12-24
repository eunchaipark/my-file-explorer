/** 글자의 너비. 화면에 그려 보지 않고 잰다. */

let pen: CanvasRenderingContext2D | null = null;

/** `font`는 CSS의 `font`와 같은 꼴이다. */
export function widthOf(text: string, font: string): number {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = font;
  return pen.measureText(text).width;
}

export const fontOf = (element: Element): string => {
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(element);
  return `${fontWeight} ${fontSize} ${fontFamily}`;
};
