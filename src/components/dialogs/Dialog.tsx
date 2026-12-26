import { Dialog as Radix } from 'radix-ui';
import type { LucideIcon } from 'lucide-react';
import type { FormEvent, ReactNode, Ref, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { fadeAway, play, useLeave } from '../../lib/motion';
import { returnFocus } from '../../state/shown';
import { closeDialog, useUi } from '../../state/ui';
import { Button } from '../parts';

interface Props {
  title: string;
  body?: string;
  icon?: LucideIcon;
  children?: ReactNode;
  footer?: ReactNode;
  onClose?: () => void;
  /** Enter를 누르거나 주요 버튼을 눌렀을 때 */
  onSubmit?: () => void;
  /** 열리면 커서를 둘 곳. 없으면 `autoFocus`가 붙은 것이나 맨 처음 것 */
  start?: RefObject<HTMLElement | null>;
  /** 적던 것이 있으므로 바깥을 잘못 눌러도 닫지 않고, 살짝 움직여 기다리고 있다고 알린다. */
  keep?: boolean;
  /** 다른 입력 창 위에 뜨는 창. 닫히면 포커스가 아래 창으로 돌아간다. */
  top?: boolean;
  /** 긴 줄을 읽어야 하는 창 */
  wide?: boolean;
}

const NUDGE = [{ scale: 1 }, { scale: 1.02 }, { scale: 1 }];

export function Dialog({ title, body, icon: Icon, children, footer, onClose = closeDialog, onSubmit, start, keep, top, wide }: Props) {
  const box = useLeave<HTMLFormElement>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // 겹쳐 뜬 창에서 누른 것이 아래 창까지 올라가지 않게 한다.
    event.stopPropagation();
    onSubmit?.();
  };
  return (
    <Radix.Root open onOpenChange={(open) => !open && onClose()}>
      <Radix.Portal>
        <Radix.Content
          asChild
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            if (!start?.current) return;
            event.preventDefault();
            start.current.focus();
          }}
          onPointerDownOutside={(event) => {
            if (!keep) return;
            event.preventDefault();
            play(box.current, NUDGE);
          }}
          onCloseAutoFocus={(event) => {
            // 아래에 창이 있으면 거기서 쓰던 칸으로 돌아간다.
            if (top && useUi.getState().dialog) return;
            event.preventDefault();
            returnFocus();
          }}
        >
          <form ref={box} className="dialog" data-top={top ? '' : undefined} data-wide={wide ? '' : undefined} onSubmit={submit}>
            <header data-icon={Icon ? '' : undefined}>
              {Icon && <Icon size={20} strokeWidth={1.5} />}
              <div>
                <Radix.Title>{title}</Radix.Title>
                {body && <p>{body}</p>}
              </div>
            </header>
            {children && <div className="dialog-body">{children}</div>}
            {footer && <footer>{footer}</footer>}
          </form>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

export const Cancel = ({ onClick = closeDialog, ref }: { onClick?: () => void; ref?: Ref<HTMLButtonElement> }) =>
  <Button ref={ref} onClick={onClick}>취소</Button>;

/** 입력 창 뒤를 어둡게 덮는 막. 창이 다른 창으로 바뀌어도 막은 그대로 남아 깜빡이지 않는다. */
export const Scrim = ({ top }: { top?: boolean }) =>
  createPortal(<div ref={fadeAway} className="scrim" data-top={top ? '' : undefined} />, document.body);
