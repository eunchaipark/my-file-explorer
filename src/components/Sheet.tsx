import { Popover } from 'radix-ui';
import type { ComponentProps } from 'react';
import { useLeave } from '../lib/motion';
import { returnFocus } from '../state/shown';
import { useOutside, useWindowLeft } from './useOutside';

/** 지금 떠 있는 판을 연 버튼. 다시 누르면 그 버튼이 닫는다. */
const OPENER = '[aria-haspopup="dialog"][data-state="open"]';

/** 버튼에 붙어 나오는 판. 안에서 이것저것 고르는 동안에는 그대로 있고, 바깥을 누르면 닫힌다. */
export function Sheet({ shut, className, ...content }: { shut: () => void } & ComponentProps<typeof Popover.Content>) {
  const box = useLeave<HTMLDivElement>('roll');
  useOutside(box, shut, OPENER);
  useWindowLeft(shut);
  return (
    <Popover.Content
      ref={box} className={`menu ${className}`} sideOffset={4} collisionPadding={8}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
      {...content}
    />
  );
}
