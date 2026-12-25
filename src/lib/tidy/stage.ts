/**
 * 폴더 그림을 그리는 캔버스. 파일이 수천 개여도 끊기지 않게 상자와 아이콘은 그림으로 그리고, 글자와 버튼만 화면 요소로 얹는다.
 *
 * 그림이 바뀌면 지금 있는 자리에서 새 자리로 날아간다. 날아가는 중에 또 바뀌어도 그 자리에서 이어 간다.
 */

import { easeAt, PANEL, still } from '../motion';
import type { Card, Scene, Sizes } from './scene';

/** 날아가는 시간과, 차례로 출발하느라 늦어지는 만큼 */
const FLY = 480;
const LATE = 120;
/** 한꺼번에 이보다 많이 넓어지거나 좁아지면 패널을 여닫은 것이다. 끌어서 조금씩 바꾸는 것은 바로 따라간다. */
const LEAP = 48;
/** 보이는 높이의 몇 배를 그려 둘지. 스크롤하는 동안에는 그려 둔 것이 저절로 움직인다. */
const SPARE = 2.4;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  alpha: number;
}

interface Moving {
  card: Card;
  from: Box;
  to: Box;
}

interface Colors {
  line: string;
  box: string;
  accent: string;
  text: string;
}

const between = (a: number, b: number, part: number) => a + (b - a) * part;

export class Stage {
  private readonly pen: CanvasRenderingContext2D;
  private sizes: Sizes | null = null;
  private scene: Scene | null = null;
  private boxes = new Map<string, Moving>();
  /** 상자의 글자와 버튼 */
  private labels: [HTMLElement, string][] = [];
  private spots = { count: 0, moving: [] as number[], x: new Float32Array(), y: new Float32Array(), alpha: new Float32Array() };
  private startedAt = -Infinity;
  private takes = FLY;
  private late = LATE;
  private frame = 0;
  /** 그려 두는 너비. 좁아지는 동안에는 좁아지기 전의 너비다. */
  private wide = 0;
  /** 그려 둔 것이 시작하는 높이와 그 길이 */
  private top = 0;
  private tall = 0;
  private height = 0;
  private sprites: readonly CanvasImageSource[] = [];
  private kinds: ArrayLike<number> = [];
  private chosen: ReadonlySet<number> = new Set();
  private readonly colors: Colors;
  private readonly font: string;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly board: HTMLElement, private readonly scroller: HTMLElement) {
    this.pen = canvas.getContext('2d')!;
    const style = getComputedStyle(board);
    const color = (name: string) => style.getPropertyValue(name).trim();
    this.colors = { line: color('--border'), box: color('--bg-subtle'), accent: color('--accent'), text: style.color };
    this.font = style.fontFamily;
  }

  /** 새 그림을 보여 준다. `same`은 같은 폴더의 그림인지. 그러면 지금 자리에서 움직여 간다. */
  show(scene: Scene, sizes: Sizes, same: boolean) {
    const [before, now] = [this.scene, performance.now()];
    const slides = before !== null && before.width !== scene.width;
    const moves = same && !still() && before !== null && before.x.length === scene.x.length && this.sizes!.head === sizes.head
      && (!slides || Math.abs(before.width - scene.width) > LEAP);
    const past = this.boxes;
    const places = new Map(scene.cards.map((card) => [card.id, card]));
    const boxOf = ({ x, y, w, h }: Card, alpha = 1): Box => ({ x, y, w, h, alpha });
    this.boxes = new Map(scene.cards.map((card) => {
      const before = past.get(card.id);
      const to = boxOf(card);
      return [card.id, { card, to, from: !moves ? to : before ? this.boxAt(before, now) : { ...to, h: sizes.head, alpha: 0 } }];
    }));
    // 없어지는 상자는 들어갈 상자로 가면서 흐려진다.
    if (moves) {
      for (const [id, moving] of past) {
        if (places.has(id)) continue;
        const from = this.boxAt(moving, now);
        const into = places.get(moving.card.into) ?? scene.cards[0]!;
        if (from.alpha > 0.01) this.boxes.set(id, { card: moving.card, from, to: { ...from, x: into.x, y: into.y, h: sizes.head, alpha: 0 } });
      }
    }

    const count = scene.x.length;
    const [x, y, alpha] = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];
    const moving: number[] = [];
    for (let at = 0; at < count; at += 1) {
      if (moves) [x[at], y[at], alpha[at]] = this.spotAt(at, now);
      else [x[at], y[at], alpha[at]] = [scene.x[at]!, scene.y[at]!, scene.shown[at]!];
      if (scene.shown[at] || alpha[at]! > 0.01) moving.push(at);
    }
    this.spots = { count, moving, x, y, alpha };
    this.sizes = sizes;
    this.scene = scene;
    this.startedAt = moves ? now : -Infinity;
    // 패널을 따라 넓어지거나 좁아지는 것은 패널과 함께 끝난다.
    [this.takes, this.late] = slides ? [PANEL, 0] : [FLY, LATE];
    this.wide = moves ? Math.max(this.wide, scene.width) : scene.width;
    this.labels = [...this.board.querySelectorAll<HTMLElement>('[data-card]')].map((element) => [element, element.dataset.card!]);
    // 날아가는 동안에는 둘 가운데 긴 쪽만큼 자리를 둔다.
    this.setHeight(moves ? Math.max(this.height, scene.height) : scene.height);
    this.look(true);
  }

  icons(sprites: readonly CanvasImageSource[], kinds: ArrayLike<number>) {
    this.sprites = sprites;
    this.kinds = kinds;
    this.draw();
  }

  /** 고른 파일의 아이콘에 테두리를 두른다. */
  mark(chosen: ReadonlySet<number>) {
    if (!chosen.size && !this.chosen.size) return;
    this.chosen = chosen;
    this.draw();
  }

  /** 스크롤했거나 칸의 크기가 바뀌었을 때. 그려 둔 데를 벗어나려고 하면 옮겨서 다시 그린다. */
  look(again = false) {
    if (!this.scene) return;
    const { clientHeight: room, scrollTop } = this.scroller;
    const tall = Math.min(Math.ceil(room * SPARE), Math.ceil(this.height));
    const [from, to] = [Math.max(scrollTop - this.board.offsetTop, 0), Math.min(scrollTop - this.board.offsetTop + room, this.height)];
    const near = room * 0.25;
    const holds = tall === this.tall && (from - near >= this.top || this.top <= 0) && (to + near <= this.top + tall || this.top + tall >= this.height - 1);
    if (holds && !again) return;
    this.tall = tall;
    const ratio = window.devicePixelRatio;
    // 화면의 점에 맞춰 놓아야 아이콘이 흐려지지 않는다.
    if (!holds) this.top = Math.round(Math.min(Math.max((from + to - tall) / 2, 0), Math.max(this.height - tall, 0)) * ratio) / ratio;
    this.fit();
    this.draw();
  }

  private fit() {
    const ratio = window.devicePixelRatio;
    const [width, height] = [Math.round(this.wide * ratio), Math.round(this.tall * ratio)];
    if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
    Object.assign(this.canvas.style, { width: `${this.wide}px`, height: `${this.tall}px`, transform: `translateY(${this.top}px)` });
    this.scroller.style.setProperty('--spill', `${this.wide - this.scene!.width}px`);
  }

  close() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private setHeight(height: number) {
    this.height = height;
    this.board.style.height = `${height}px`;
  }

  private boxAt({ from, to }: Moving, now: number): Box {
    const part = easeAt((now - this.startedAt) / this.takes);
    return { x: between(from.x, to.x, part), y: between(from.y, to.y, part), w: between(from.w, to.w, part), h: between(from.h, to.h, part), alpha: between(from.alpha, to.alpha, part) };
  }

  /** 앞에 있는 파일부터 조금씩 늦게 떠난다. 한꺼번에 움직이면 무엇이 어디로 가는지 놓친다. */
  private spotAt(at: number, now: number): [x: number, y: number, alpha: number] {
    const { count, x, y, alpha } = this.spots;
    const { x: toX, y: toY, shown } = this.scene!;
    const part = easeAt((now - this.startedAt - (this.late * at) / count) / this.takes);
    return [between(x[at]!, toX[at]!, part), between(y[at]!, toY[at]!, part), between(alpha[at]!, shown[at]!, part)];
  }

  private draw() {
    if (!this.scene || !this.sizes || this.frame) return;
    this.paint();
  }

  private paint = () => {
    this.frame = 0;
    const now = performance.now();
    const { pen, sizes, scene, boxes, colors, top, tall } = this;
    const { head, icon, pad, indent } = sizes!;
    const flying = now - this.startedAt < this.takes + this.late;
    if (!flying && this.startedAt > 0) {
      this.startedAt = -Infinity;
      for (const [id, { to }] of boxes) if (!to.alpha) boxes.delete(id);
      this.setHeight(scene!.height);
      this.wide = scene!.width;
      this.fit();
    }

    const ratio = window.devicePixelRatio;
    pen.setTransform(ratio, 0, 0, ratio, 0, -top * ratio);
    pen.clearRect(0, top, this.wide, tall);
    const shown = new Map([...boxes].map(([id, moving]) => [id, this.boxAt(moving, now)]));
    const isSeen = (y: number, h: number) => y + h > top && y < top + tall;

    // 가지. 겹쳐 그으면 짙어지므로, 내려오는 선은 폴더마다 가장 아래에 있는 것까지 한 번만 긋는다.
    const snap = (length: number) => Math.round(length * ratio) / ratio;
    const thin = Math.max(Math.round(ratio), 1) / ratio;
    const trunks = new Map<string, number>();
    pen.fillStyle = colors.line;
    for (const [id, { card }] of boxes) {
      const [box, over] = [shown.get(id)!, card.parent === null ? undefined : shown.get(card.parent)];
      if (!over || box.alpha < 0.5) continue;
      const [x, y] = [snap(over.x + indent / 2), snap(box.y + head / 2)];
      pen.fillRect(x + thin, y, box.x - x - thin, thin);
      trunks.set(card.parent!, Math.max(trunks.get(card.parent!) ?? 0, y + thin));
    }
    for (const [id, to] of trunks) {
      const { x, y, h } = shown.get(id)!;
      if (to > y + h) pen.fillRect(snap(x + indent / 2), y + h, thin, to - y - h);
    }

    for (const [id, { card, to }] of boxes) {
      const { x, y, w, h, alpha } = shown.get(id)!;
      if (alpha < 0.01 || !isSeen(y, h)) continue;
      pen.globalAlpha = alpha;
      // 그대로 두는 폴더는 상자가 아니라 한 줄의 글이다.
      if (card.kind !== 'rest') {
        pen.beginPath();
        pen.roundRect(x, y, w, h, 10);
        pen.fillStyle = colors.box;
        pen.fill();
      }
      if (to.alpha) continue;
      // 없어지는 상자에는 글자가 없으므로 여기에서 적는다.
      pen.globalAlpha = alpha;
      pen.fillStyle = colors.text;
      pen.font = `500 ${Math.round(head * 0.36)}px ${this.font}`;
      pen.textBaseline = 'middle';
      pen.fillText(card.name, x + pad + 24, y + head / 2, w - pad * 2 - 24);
    }

    const { moving } = this.spots;
    for (const at of moving) {
      const [x, y, alpha] = this.spotAt(at, now);
      if (alpha < 0.01 || !isSeen(y, icon)) continue;
      const sprite = this.sprites[this.kinds[at]!];
      if (!sprite) continue;
      pen.globalAlpha = alpha;
      pen.drawImage(sprite, x, y, icon, icon);
      if (!this.chosen.has(at)) continue;
      pen.strokeStyle = colors.accent;
      pen.lineWidth = 1.5;
      pen.beginPath();
      pen.roundRect(x - 2, y - 2, icon + 4, icon + 4, 5);
      pen.stroke();
    }
    pen.globalAlpha = 1;

    for (const [element, id] of this.labels) {
      const box = shown.get(id);
      if (!box) continue;
      element.style.transform = `translate(${box.x}px, ${box.y}px)`;
      element.style.opacity = box.alpha === 1 ? '' : String(box.alpha);
    }
    if (flying) this.frame = requestAnimationFrame(this.paint);
  };
}

const drawn = new Map<string, Promise<HTMLCanvasElement>>();

/** 화면에 있는 아이콘을 한 번만 그림으로 떠 둔다. */
export function spriteOf(svg: SVGSVGElement, size: number): Promise<HTMLCanvasElement> {
  const across = Math.round(size * window.devicePixelRatio);
  const root = getComputedStyle(document.documentElement);
  const markup = svg.innerHTML.replace(/var\((--[\w-]+)\)/g, (_, name: string) => root.getPropertyValue(name).trim());
  const text = `<svg xmlns="http://www.w3.org/2000/svg" width="${across}" height="${across}" viewBox="${svg.getAttribute('viewBox')}">${markup}</svg>`;
  let sprite = drawn.get(text);
  if (!sprite) {
    drawn.set(text, (sprite = (async () => {
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(text)}`;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: across, height: across });
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      return canvas;
    })()));
  }
  return sprite;
}
