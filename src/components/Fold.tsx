import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** 펼치고 접는 자리. 접는 동안에는 보던 것을 그대로 보여 주고, 다 접히면 치운다. 처음부터 펼쳐져 있으면 움직이지 않는다. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open);
  const element = useRef<HTMLDivElement>(null);
  const last = useRef(children);
  const wasClosed = useRef(!open);
  if (open) last.current = children;
  if (open && !shown) setShown(true);

  useLayoutEffect(() => {
    if (open || !shown) return;
    wasClosed.current = true;
    let live = true;
    // 움직임을 꺼 두었으면 기다릴 것이 없다.
    const moves = element.current!.getAnimations();
    void Promise.allSettled(moves.map((move) => move.finished)).then(() => live && setShown(false));
    return () => void (live = false);
  }, [open, shown]);

  if (!open && !shown) return null;
  return (
    <div ref={element} className="fold" data-closed={open ? undefined : ''} data-enter={wasClosed.current ? '' : undefined} inert={!open}>
      <div>{last.current}</div>
    </div>
  );
}
