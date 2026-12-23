import { Dialog as Radix } from 'radix-ui';
import type { FormEvent, ReactNode } from 'react';
import { focusList } from '../../state/shown';
import { closeDialog } from '../../state/ui';

interface Props {
  title: string;
  body?: string;
  children?: ReactNode;
  footer: ReactNode;
  onClose?: () => void;
  /** Enter를 누르거나 주요 버튼을 눌렀을 때 */
  onSubmit?: () => void;
}

export function Dialog({ title, body, children, footer, onClose = closeDialog, onSubmit }: Props) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit?.();
  };
  return (
    <Radix.Root open onOpenChange={(open) => !open && onClose()}>
      <Radix.Portal>
        <Radix.Overlay className="scrim" />
        <Radix.Content
          asChild
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusList();
          }}
        >
          <form className="dialog" onSubmit={submit}>
            <header>
              <Radix.Title>{title}</Radix.Title>
              {body && <p>{body}</p>}
            </header>
            {children && <div className="dialog-body">{children}</div>}
            <footer>{footer}</footer>
          </form>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
