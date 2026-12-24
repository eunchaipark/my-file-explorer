import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRelay } from '../../lib/motion';
import { useDockSlot } from '../Dock';

interface Props {
  label: string;
  children: ReactNode;
}

/** 아래에 떠 있는 도구막대. 쪽, 배율, 재생처럼 보는 동안 쓰는 것을 담는다. 진행 상황과 알림의 아래에 놓인다. */
export function Pill(props: Props) {
  const slot = useDockSlot((state) => state.element);
  return slot && createPortal(<Box {...props} />, slot);
}

function Box({ label, children }: Props) {
  const box = useRelay<HTMLDivElement>('viewer');
  return <div ref={box} className="pill" data-viewer="" role="toolbar" aria-label={label}>{children}</div>;
}
