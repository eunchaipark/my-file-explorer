import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { previewUrl } from '../../lib/host';
import { viewerOf } from '../../lib/preview';
import { placeIn, useAsViewer } from '../../state/preview';
import { focusList } from '../../state/shown';
import { previewed, useTabs } from '../../state/tabs';
import { IconButton } from '../parts';
import { About } from './About';
import { Facts } from './Facts';
import { Pill } from './Pill';
import type { ViewerProps } from './viewer';

/** 소리를 끈 것은 다음에 볼 때도 그대로다. */
let silent = false;

const CANNOT = { text: '이 컴퓨터에서 재생할 수 없는 형식입니다', next: 'open' } as const;

/** 1:02:03 */
export function duration(seconds: number): string {
  const whole = Math.floor(seconds);
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  const two = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** 영상과 음악. 스스로 재생하지 않는다. */
export default function Media({ entry, on, onReady, onTrouble }: ViewerProps) {
  const moves = viewerOf(entry.name) === 'video';
  const [place] = useState(() => placeIn<{ time: number }>(entry.path));
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [length, setLength] = useState(0);
  const [size, setSize] = useState('');
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(silent);

  // 다음 파일로 넘어가거나 닫으면 사라지는 모습이 끝나기 전에 소리부터 멈춘다.
  const watched = useTabs((state) => previewed(state) === entry.path);
  useEffect(() => {
    if (!on || !watched) media.current?.pause();
  }, [on, watched]);

  const toggle = () => {
    const element = media.current!;
    if (element.paused) void element.play().catch(() => {});
    else element.pause();
  };
  useAsViewer(on, {});

  const common = {
    ref: media, src: previewUrl(entry.path, entry.modified), preload: 'metadata', muted,
    onLoadedMetadata: () => {
      const element = media.current!;
      // 소리만 풀 수 있는 영상은 까만 화면이 된다.
      if (moves && !element.videoWidth) return onTrouble(CANNOT);
      if (moves) setSize(`${element.videoWidth} × ${element.videoHeight}`);
      if (Number.isFinite(element.duration)) setLength(element.duration);
      if (place.time) element.currentTime = place.time;
      if (!moves) onReady();
    },
    // 첫 장면이 나온 다음에 보여 준다.
    onLoadedData: onReady,
    onDurationChange: () => Number.isFinite(media.current!.duration) && setLength(media.current!.duration),
    onTimeUpdate: () => (place.time = media.current!.ended ? 0 : media.current!.currentTime),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onError: () => onTrouble(CANNOT),
  };
  return (
    <>
      {moves && <Facts><span className="cut">{[size, length > 0 && duration(length)].filter(Boolean).join(' · ')}</span></Facts>}
      <div className="media">
        {moves ? <video {...common} playsInline disablePictureInPicture onClick={toggle} /> : (
          <>
            <audio {...common} />
            <About entry={entry} more={length > 0 ? duration(length) : undefined} />
          </>
        )}
      </div>
      {on && (
        <Pill label="재생">
          <IconButton icon={playing ? Pause : Play} label={playing ? '멈춤' : '재생'} onClick={toggle} />
          <Seek media={media} length={length} playing={playing} />
          <hr />
          <IconButton
            icon={muted ? VolumeX : Volume2} label={muted ? '소리 켜기' : '소리 끄기'}
            onClick={() => {
              silent = !muted;
              setMuted(silent);
            }}
          />
        </Pill>
      )}
    </>
  );
}

/** 지금 어디를 보고 있는지. 끌면 그 장면으로 간다. */
function Seek({ media, length, playing }: { media: React.RefObject<HTMLMediaElement | null>; length: number; playing: boolean }) {
  const [time, setTime] = useState(0);
  /** 찾아가는 중에 또 끌면 마지막 것만 찾아간다. */
  const wanted = useRef<number | null>(null);

  useEffect(() => {
    const element = media.current!;
    const seen = () => wanted.current === null && setTime(element.currentTime);
    const arrived = () => {
      const next = wanted.current;
      if (next !== null && Math.abs(element.currentTime - next) > 0.05) element.currentTime = next;
      else wanted.current = null;
      seen();
    };
    seen();
    element.addEventListener('seeked', arrived);
    element.addEventListener('timeupdate', seen);
    return () => {
      element.removeEventListener('seeked', arrived);
      element.removeEventListener('timeupdate', seen);
    };
  }, []);

  // 재생하는 동안에는 막대가 끊기지 않고 흐른다.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function flow() {
      if (wanted.current === null) setTime(media.current!.currentTime);
      frame = requestAnimationFrame(flow);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <>
      {length > 0 && (
        <input
          type="range" className="seek" aria-label="재생 위치" aria-valuetext={duration(time)} min={0} max={length} step="any" value={Math.min(time, length)}
          style={{ '--at': `${(Math.min(time, length) / length) * 100}%` } as React.CSSProperties}
          onChange={(event) => {
            const to = Number(event.target.value);
            const element = media.current!;
            setTime(to);
            wanted.current = to;
            if (!element.seeking) element.currentTime = to;
          }}
          // 끌고 난 다음의 화살표는 다시 앞뒤 파일로 넘긴다.
          onPointerUp={focusList}
        />
      )}
      <span className="pill-text">{length > 0 ? `${duration(time)} / ${duration(length)}` : duration(time)}</span>
    </>
  );
}
