import { Minus, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { PictureInfo } from '../../bindings/core';
import { fullDate } from '../../lib/format';
import { host, previewUrl } from '../../lib/host';
import { menu } from '../../lib/menu';
import { extOf } from '../../lib/paths';
import { nextZoom } from '../../lib/preview';
import { placeIn, useAsViewer } from '../../state/preview';
import { openMenu } from '../../state/ui';
import { IconButton } from '../parts';
import { useSize } from '../useSize';
import { Facts } from './Facts';
import { Pill } from './Pill';
import { BROKEN, type ViewerProps } from './viewer';

/** 배율과, 이미지의 가운데가 자리의 가운데에서 벗어난 만큼 */
interface View {
  scale: number;
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

const MOST = 16;
const LEAST = 0.05;
/** 화면에 맞출 때 둘레에 남기는 자리 */
const EDGE = 24;
/** 아래에 뜬 도구막대에 가리지 않게 더 올릴 수 있는 만큼 */
const UNDER = 72;

const within = (value: number, most: number) => Math.min(Math.max(value, -most), most);

export function Picture({ entry, on, onReady, onTrouble }: ViewerProps) {
  const [place] = useState(() => placeIn<{ view: View | null }>(entry.path));
  const frame = useRef<HTMLDivElement>(null);
  const room = useSize(frame);
  const [size, setSize] = useState<Size | null>(null);
  /** 없으면 화면에 맞춘다. */
  const [view, setView] = useState<View | null>(place.view ?? null);
  /** 배율을 바꿀 때만 부드럽게 움직인다. 끌 때는 손을 바로 따라간다. */
  const [glides, setGlides] = useState(false);
  const info = usePictureInfo(entry.path);
  place.view = view;

  // 크기가 정해져 있지 않은 그림은 얼마든지 키워도 또렷하다.
  const vector = extOf(entry.name) === 'svg';
  const fit = size && room.width
    ? Math.min((room.width - EDGE * 2) / size.width, (room.height - EDGE * 2) / size.height, vector ? Infinity : 1)
    : 1;
  const now = view ?? { scale: fit, x: 0, y: 0 };

  /** 끝이 안쪽으로 들어오지 않을 만큼만 옮긴다. */
  const keep = ({ scale, x, y }: View): View => {
    const [wide, tall] = [size!.width * scale - room.width, size!.height * scale - room.height];
    return { scale, x: within(x, Math.max(0, wide / 2)), y: tall > 0 ? Math.min(Math.max(y, -tall / 2 - UNDER), tall / 2) : 0 };
  };
  /** `at`에 있는 것이 그 자리에 남도록 확대한다. 자리의 가운데가 (0, 0)이다. */
  const zoomTo = (wanted: number, at = { x: 0, y: 0 }) => {
    if (!size) return;
    const scale = Math.min(Math.max(wanted, Math.min(LEAST, fit)), MOST);
    const grown = scale / now.scale;
    setGlides(true);
    setView(keep({ scale, x: at.x - (at.x - now.x) * grown, y: at.y - (at.y - now.y) * grown }));
  };
  const reset = () => {
    setGlides(true);
    setView(null);
  };
  const step = (by: 1 | -1) => zoomTo(nextZoom(now.scale, by, MOST, Math.min(LEAST, fit)));
  const from = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const box = frame.current!.getBoundingClientRect();
    return { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 };
  };

  const wheel = (event: WheelEvent) => zoomTo(now.scale * Math.exp(-event.deltaY * (event.deltaMode ? 0.06 : 0.002)), from(event));
  const latest = useRef(wheel);
  latest.current = wheel;
  useEffect(() => {
    const element = frame.current!;
    const roll = (event: WheelEvent) => {
      // Ctrl을 누른 것은 창 전체의 단축키가 받아 넘겨준다.
      if (event.ctrlKey) return;
      event.preventDefault();
      latest.current(event);
    };
    element.addEventListener('wheel', roll, { passive: false });
    return () => element.removeEventListener('wheel', roll);
  }, []);
  useAsViewer(on, { zoom: (by) => (by ? step(by) : reset()), wheel });

  // 창의 크기가 바뀌면 벗어난 만큼 당겨 온다.
  useLayoutEffect(() => {
    if (!view || !size || !room.width) return;
    const kept = keep(view);
    if (kept.x !== view.x || kept.y !== view.y) setView(kept);
  }, [room.width, room.height, size]);
  useLayoutEffect(() => {
    if (size && room.width) onReady();
  }, [size !== null && room.width > 0]);

  const drag = (event: PointerEvent) => {
    if (event.button !== 0 || !size) return;
    const element = frame.current!;
    const start = { x: event.clientX - now.x, y: event.clientY - now.y };
    const { scale } = now;
    if (size.width * scale <= room.width && size.height * scale <= room.height) return;
    setGlides(false);
    element.setPointerCapture(event.pointerId);
    element.dataset.held = '';
    const move = (e: globalThis.PointerEvent) => setView(keep({ scale, x: e.clientX - start.x, y: e.clientY - start.y }));
    const stop = () => {
      delete element.dataset.held;
      element.removeEventListener('pointermove', move);
      element.removeEventListener('lostpointercapture', stop);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('lostpointercapture', stop);
  };

  const label = view ? `${Math.round(now.scale * 100)}%` : '화면에 맞춤';
  return (
    <>
      <Facts><span className="cut" data-tip={factsOf(size, vector, info)}>{factsOf(size, vector, info)}</span></Facts>
      <div
        ref={frame} className="picture" data-pans={(size && (size.width * now.scale > room.width || size.height * now.scale > room.height)) || undefined}
        onPointerDown={drag}
        onDoubleClick={(event) => (view ? reset() : zoomTo(Math.abs(fit - 1) < 0.01 ? 2 : 1, from(event)))}
      >
        <img
          src={previewUrl(entry.path, entry.modified)} alt={entry.name} draggable={false} data-glides={glides || undefined}
          style={size ? {
            width: size.width, height: size.height, margin: `${-size.height / 2}px 0 0 ${-size.width / 2}px`,
            transform: `translate(${now.x}px, ${now.y}px) scale(${now.scale})`, '--scale': now.scale,
          } as React.CSSProperties : { visibility: 'hidden' }}
          onLoad={({ currentTarget: image }) => {
            const { naturalWidth, naturalHeight } = image;
            const sized = { width: naturalWidth || 300, height: naturalHeight || 150 };
            // 다 풀린 다음에 보여 주어야 위에서부터 채워지는 모습이 보이지 않는다.
            void image.decode().catch(() => {}).then(() => setSize(sized));
          }}
          onError={() => onTrouble(['heic', 'heif'].includes(extOf(entry.name)) ? NO_HEIC : BROKEN)}
        />
      </div>
      {on && size && (
        <Pill label="배율">
          <IconButton icon={Minus} label="축소" keys="−" onClick={() => step(-1)} />
          <button
            type="button" className="pill-label" aria-haspopup="menu" data-wide={view ? undefined : ''}
            onClick={(event) => {
              const { x, y, width, height } = event.currentTarget.getBoundingClientRect();
              openMenu({ x, y, width, height }, menu(
                { label: '화면에 맞춤', checked: view === null, keys: 'Ctrl+0', run: reset },
                '-',
                ...[0.5, 1, 2, 4].map((scale) => ({ label: `${scale * 100}%`, checked: view?.scale === scale, run: () => zoomTo(scale) })),
              ));
            }}
          >
            {label}
          </button>
          <IconButton icon={Plus} label="확대" keys="+" onClick={() => step(1)} />
        </Pill>
      )}
    </>
  );
}

/** 겉은 HEIF, 속은 HEVC로 되어 있어 둘 다 있어야 풀린다. */
const NO_HEIC = { text: 'HEIC 사진을 보려면 Microsoft Store의 ‘HEIF 이미지 확장’과 ‘HEVC 비디오 확장’이 필요합니다', next: 'open' } as const;

function usePictureInfo(path: string): PictureInfo | null {
  const [info, setInfo] = useState<PictureInfo | null>(null);
  useEffect(() => {
    let live = true;
    void host.pictureInfo(path).then((found) => live && setInfo(found), () => {});
    return () => void (live = false);
  }, [path]);
  return info;
}

/** 4032 × 3024 · 2026년 10월 18일 14:13 · Galaxy S24 · f/1.8 · 1/120초 · ISO 50 */
function factsOf(size: Size | null, vector: boolean, info: PictureInfo | null): string {
  const taken = info?.taken ? Date.parse(info.taken) : NaN;
  const { camera, lens, aperture, exposure, iso } = info ?? {};
  return [
    size && !vector && `${size.width} × ${size.height}`,
    !Number.isNaN(taken) && fullDate(taken),
    camera, lens,
    aperture && `f/${Number(aperture.toFixed(1))}`,
    exposure && (exposure < 0.4 ? `1/${Math.round(1 / exposure)}초` : `${Number(exposure.toFixed(1))}초`),
    iso && `ISO ${iso}`,
  ].filter(Boolean).join(' · ');
}
