import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { still } from '../lib/motion';
import { follow, look, type Scene } from '../lib/passage';
import { isNarrow } from '../state/widths';

interface Props {
  /** 오른쪽 패널이 목록 옆에 나와 있는지 */
  open: boolean;
  /** 창이 좁아서 패널을 목록 위에 띄웠는지 */
  over: boolean;
  /** 크게 미리 보느라 잠깐 접은 것이라 곧 다시 나올지 */
  keeps: boolean;
  /** 보고 있는 목록들. 이것까지 함께 바뀌면 패널만 움직인다. */
  panes: string;
  children: ReactNode;
}

/** 왼쪽 목록, 작업 영역, 오른쪽 패널이 놓이는 바탕 */
export function Shell({ open, over, keeps, panes, children }: Props) {
  const shell = useRef<HTMLDivElement>(null);
  const moving = usePassage(shell, open, panes);
  return (
    <div
      ref={shell} className="shell" data-panel={open || undefined} data-moving={moving ?? undefined}
      data-over-panel={over || undefined} data-keeps-panel={keeps || undefined}
    >
      {children}
    </div>
  );
}

/** 패널이 나오는 중(`in`)인지, 들어가는 중(`out`)인지. 다 움직였거나 움직이지 않으면 없다. */
function usePassage(shell: RefObject<HTMLElement | null>, open: boolean, panes: string): 'in' | 'out' | null {
  const [way, setWay] = useState<'in' | 'out' | null>(null);
  const last = useRef({ open, panes });
  const before = useRef<Scene | null>(null);
  const running = useRef<Animation[]>([]);
  if (last.current.open !== open) {
    const moves = shell.current && !still() && !isNarrow() && document.visibilityState === 'visible';
    before.current = moves ? look(shell.current!, last.current.panes === panes) : null;
    setWay(moves ? (open ? 'in' : 'out') : null);
  }
  last.current = { open, panes };

  useLayoutEffect(() => {
    const scene = before.current;
    before.current = null;
    for (const move of running.current) move.cancel();
    running.current = [];
    if (!scene) return;
    let live = true;
    // 경로처럼 놓인 다음에 한 번 더 맞추는 것이 있어, 그것까지 끝난 다음에 잰다. 화면에 그려지기 전이다.
    queueMicrotask(() => {
      if (!live) return;
      running.current = follow(shell.current!, scene);
      void Promise.allSettled(running.current.map((move) => move.finished)).then(() => live && setWay(null));
    });
    return () => void (live = false);
  }, [open]);
  return way;
}
