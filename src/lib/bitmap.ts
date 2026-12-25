/** 작업자가 그린 그림을 화면에 옮긴다. */

/** 문서에 든 그림 하나를 어디에 어떻게 놓는지. 한글 엔진이 정한 꼴이다. */
export interface Placement {
  width: number;
  height: number;
  left: number;
  top: number;
  matrix: [number, number, number, number, number, number];
  dst: [number, number, number, number];
  src: [number, number, number, number] | null;
  smoothing: boolean;
  quality: ImageSmoothingQuality;
}

export function place(picture: CanvasImageSource, { width, height, left, top, matrix, dst, src, smoothing, quality }: Placement): Promise<ImageBitmap> {
  const canvas = new OffscreenCanvas(left + width, top + height);
  const context = canvas.getContext('2d')!;
  context.imageSmoothingEnabled = smoothing;
  context.imageSmoothingQuality = quality;
  context.setTransform(...matrix);
  if (src) context.drawImage(picture, ...src, ...dst);
  else context.drawImage(picture, ...dst);
  return createImageBitmap(canvas, left, top, width, height);
}

/** 베끼지 않고 그대로 넘겨 화면이 멈칫하지 않는다. 그사이 그만두었으면 버린다. */
export function show(picture: ImageBitmap, canvas: HTMLCanvasElement, signal: AbortSignal) {
  if (signal.aborted) picture.close();
  signal.throwIfAborted();
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(picture);
}
