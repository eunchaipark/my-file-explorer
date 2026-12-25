import { useLayoutEffect } from 'react';
import { placeLabel, setLabelElement, useDrag } from '../drag';
import { fadeAway } from '../lib/motion';

const follow = (element: HTMLElement | null) => {
  setLabelElement(element);
  const away = fadeAway(element);
  return () => {
    away?.();
    setLabelElement(null);
  };
};

/** 포인터 옆에서 놓으면 어떻게 되는지 알려 주는 표시 */
export function DragLayer() {
  const payload = useDrag((state) => state.payload);
  const label = useDrag((state) => state.label);
  const outside = useDrag((state) => state.outside);
  useLayoutEffect(placeLabel, [label]);
  if (!payload || outside) return null;
  const Icon = payload.icon;
  return (
    <div className="drag-label" ref={follow}>
      <Icon size={16} strokeWidth={1.5} />
      <span className="cut">{label}</span>
    </div>
  );
}
