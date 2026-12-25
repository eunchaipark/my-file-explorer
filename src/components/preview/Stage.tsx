import { memo, useEffect, useRef, useState, type ComponentType } from 'react';
import type { Entry } from '../../bindings/core';
import * as act from '../../actions';
import { fileSize } from '../../lib/format';
import { host, nextId, toAppError } from '../../lib/host';
import { nameOf } from '../../lib/paths';
import { isTooBig, viewerOf, type ViewerKind } from '../../lib/preview';
import { connectionOf, core, isRemote } from '../../state/core';
import { closePreview, lastStep, useViewer } from '../../state/preview';
import { activePane } from '../../state/tabs';
import { Button } from '../parts';
import { About } from './About';
import { Picture } from './Picture';
import { troubleOf, UNSUPPORTED, type Trouble, type ViewerProps } from './viewer';

type Shown = Exclude<ViewerKind, 'none'>;

/** 크고 드물게 쓰는 것은 처음 볼 때 읽어 온다. */
const LATER: Record<Exclude<Shown, 'picture'>, () => Promise<{ default: ComponentType<ViewerProps> }>> = {
  video: () => import('./Media'),
  audio: () => import('./Media'),
  text: () => import('./TextFile'),
  markdown: () => import('./Markdown'),
  table: () => import('./Table'),
  pdf: () => import('./Paged'),
  hwp: () => import('./Paged'),
  word: () => import('./Paged'),
  slides: () => import('./Paged'),
  sheets: () => import('./Book'),
  archive: () => import('./Archive'),
};
const VIEWERS: Partial<Record<Shown, ComponentType<ViewerProps>>> = { picture: Picture };
const fetchViewer = async (kind: Shown) => {
  if (kind !== 'picture') VIEWERS[kind] ??= (await LATER[kind]()).default;
};

/** 한 파일을 한 번 여는 것 */
interface Take {
  id: number;
  path: string;
  /** 어느 쪽에서 들어올지. 같은 파일을 새로 읽은 것이면 제자리에서 바뀐다. */
  motion?: 'forward' | 'back';
  entry: Entry | null;
  trouble: Trouble | null;
  /** 커서 읽지 않고 물어보는 중인지 */
  asks: boolean;
  ready: boolean;
}

/** 앞의 것이 보이는 채로 다음 것을 기다리는 시간. 이 안에 열리면 빈 화면을 거치지 않는다. */
const PATIENCE = 150;
/** 저장하는 동안에는 파일이 잠깐 없거나 잠겨 있을 수 있다. */
const SAVING = [100, 200, 300, 500];

/**
 * 파일의 내용이 나오는 자리. 앞의 것은 다음 것이 준비될 때까지 남아 있다가 한 번에 바뀐다.
 * `seen`은 파일이 바뀌면 달라지는 값이다.
 */
export function Stage({ path, seen }: { path: string; seen: string }) {
  const [takes, setTakes] = useState<Take[]>([]);
  /** 크다고 알렸는데도 보겠다고 한 파일 */
  const wanted = useRef<string | null>(null);
  const now = useRef({ path, id: 0, at: 0, hiding: 0 });
  const reloads = useViewer((state) => state.reloads);

  const change = (id: number, next: Partial<Take>) =>
    setTakes((all) => {
      const after = all.map((take) => (take.id === id ? { ...take, ...next } : take));
      const last = after.at(-1);
      return last && (last.ready || last.trouble || last.asks) ? [last] : after;
    });

  const open = async (id: number, again: boolean) => {
    for (let tries = 0; ; tries++) {
      try {
        const entry = await host.previewFile(path);
        if (now.current.id !== id) return;
        const viewer = viewerOf(entry.name);
        if (viewer === 'none') return change(id, { entry, trouble: UNSUPPORTED });
        await fetchViewer(viewer);
        if (now.current.id !== id) return;
        return change(id, { entry, asks: wanted.current !== path && isTooBig(viewer, entry.size, isRemote(path)) });
      } catch (error) {
        if (now.current.id !== id) return;
        const { code } = toAppError(error);
        if (code === 'cancelled') return closePreview();
        const saving = again && ['notFound', 'inUse', 'accessDenied'].includes(code) && SAVING[tries];
        if (!saving) return change(id, { trouble: troubleOf(error) });
        await new Promise((done) => setTimeout(done, saving));
        if (now.current.id !== id) return;
      }
    }
  };

  const begin = (again: boolean) => {
    const id = (now.current.id = nextId());
    setTakes((all) => {
      const motion = again || !all.length ? undefined : lastStep() > 0 ? 'forward' : 'back';
      return [...all.slice(0, 1), { id, path, motion, entry: null, trouble: null, asks: false, ready: false }];
    });
    void open(id, again);
  };

  useEffect(() => {
    const state = now.current;
    const quick = performance.now() - state.at < 200;
    state.at = performance.now();
    state.path = path;
    // 넘기기를 누르고 있으면 멈춘 다음에 연다.
    const timer = setTimeout(() => begin(false), quick ? 120 : 0);
    if (!state.hiding) {
      state.hiding = window.setTimeout(() => {
        state.hiding = 0;
        setTakes((all) => all.filter((take) => take.path === state.path));
      }, PATIENCE);
    }
    return () => {
      clearTimeout(timer);
      state.id = 0;
    };
  }, [path]);
  useEffect(() => () => clearTimeout(now.current.hiding), []);

  // 고쳐서 저장했거나 새로 고침을 눌렀으면 보던 것을 둔 채로 새로 읽는다.
  const before = useRef({ path, seen, reloads });
  useEffect(() => {
    const old = before.current;
    const now = (before.current = { path, seen: seen || (old.path === path ? old.seen : ''), reloads });
    if (old.path !== path) return;
    if (old.reloads !== reloads || (old.seen && old.seen !== now.seen)) return begin(true);
    if (seen || !now.seen || now.seen === 'gone') return;
    // 목록에서 빠졌다. 저장하느라 잠깐 없는 것일 수도 있어, 조금 기다려 보고 정말 없으면 그렇게 알린다.
    const timer = setTimeout(() => {
      now.seen = 'gone';
      begin(true);
    }, 400);
    return () => clearTimeout(timer);
  }, [path, seen, reloads]);

  const shut = Boolean(takes[0]?.trouble ?? takes[0]?.asks);
  useEffect(() => useViewer.setState({ shut }), [shut]);
  useEffect(() => () => useViewer.setState({ shut: false }), []);

  return (
    <div className="stage-view">
      {takes.map((take, i) => (
        <TakeView
          key={take.id} take={take} on={i === 0}
          onReady={() => change(take.id, { ready: true })}
          onTrouble={(error) => {
            // 읽는 동안 파일이 바뀌었으면 잠깐 뒤에 처음부터 다시 읽는다.
            if (toAppError(error).code === 'changed') setTimeout(() => now.current.id === take.id && begin(true), 300);
            else change(take.id, { trouble: troubleOf(error) });
          }}
          onLoad={() => {
            wanted.current = path;
            change(take.id, { asks: false });
          }}
          onRetry={() => {
            setTakes([]);
            begin(true);
          }}
        />
      ))}
    </div>
  );
}

interface TakeProps {
  take: Take;
  on: boolean;
  onReady: () => void;
  onTrouble: (error: unknown) => void;
  onLoad: () => void;
  onRetry: () => void;
}

const TakeView = memo(
  function TakeView({ take, on, onReady, onTrouble, onLoad, onRetry }: TakeProps) {
    const { entry, trouble, asks, ready } = take;
    const kind = viewerOf(nameOf(take.path));
    const View = kind === 'none' ? undefined : VIEWERS[kind];
    return (
      <div className="take" data-on={on || undefined} data-motion={on ? take.motion : undefined} data-wait={ready ? undefined : ''} inert={!on}>
        {trouble ? <Failed path={take.path} entry={entry} trouble={trouble} onRetry={onRetry} />
          : entry && asks ? <Ask entry={entry} onLoad={onLoad} />
          : (
            <>
              {entry && View && <View entry={entry} on={on} onReady={onReady} onTrouble={onTrouble} />}
              {!ready && <Opening />}
            </>
          )}
      </div>
    );
  },
  (before, after) => before.take === after.take && before.on === after.on,
);

/** 금방 열리면 아무것도 보이지 않는다. 0.15초에 회색 줄, 1초에 그만두는 버튼, 10초에 더 기다릴지 묻는 말이 나온다. */
function Opening() {
  const [rounds, setRounds] = useState(0);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), 10_000);
    return () => clearTimeout(timer);
  }, [rounds]);
  return (
    <>
      <div className="opening skeleton" aria-hidden>
        {[34, 62, 58, 64, 40, 60, 52].map((width) => <i key={width} style={{ '--w': `${width}%` } as React.CSSProperties} />)}
      </div>
      <div className="empty slow" role="status">
        <p>{long ? '불러오는 데 시간이 걸리고 있습니다' : '여는 중'}</p>
        <div>
          {long && (
            <Button
              onClick={() => {
                setLong(false);
                setRounds((n) => n + 1);
              }}
            >
              계속 기다리기
            </Button>
          )}
          <Button onClick={closePreview}>{long ? '그만두기' : '취소'}</Button>
        </div>
      </div>
    </>
  );
}

const originalProgram = (path: string) => void act.openEntry(activePane().id, { path, name: nameOf(path), isDir: false });

function Failed({ path, entry, trouble, onRetry }: { path: string; entry: Entry | null; trouble: Trouble; onRetry: () => void }) {
  return (
    <div className="empty" role="alert">
      {entry && <About entry={entry} />}
      <p>{trouble.text}</p>
      <div>
        {trouble.next === 'open' && <Button onClick={() => originalProgram(path)}>원래 프로그램으로 열기</Button>}
        {trouble.next === 'retry' && <Button onClick={onRetry}>다시 시도</Button>}
        {trouble.next !== 'open' && <Button onClick={closePreview}>목록으로</Button>}
      </div>
    </div>
  );
}

/** 큰 파일은 스스로 읽지 않는다. */
function Ask({ entry, onLoad }: { entry: Entry; onLoad: () => void }) {
  const connection = connectionOf(core(), entry.path);
  return (
    <div className="empty">
      <About entry={entry} />
      <p>{connection ? `‘${connection.name}’에서 ${fileSize(entry.size)}를 내려받아야 볼 수 있습니다` : '큰 파일이라 불러오는 데 시간이 걸릴 수 있습니다'}</p>
      <div><Button onClick={onLoad}>미리보기 불러오기</Button></div>
    </div>
  );
}
