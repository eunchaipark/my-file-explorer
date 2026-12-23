import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type Ref } from 'react';
import { host, nextId } from '../../lib/host';
import { Fold } from '../Fold';
import { IconButton } from '../parts';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** 안 되는 까닭. 바로 아래에 적는다. */
  problem?: string | null;
  /** 문제가 없을 때 아래에 적는 안내 */
  note?: string | null;
  /** 비밀번호처럼 가리고 적는 칸 */
  secret?: boolean;
  ref?: Ref<HTMLInputElement>;
}

/** 이름이 위에 붙은 입력칸 하나 */
export function Field({ label, value, onChange, problem = null, note = null, secret, ...rest }: Props) {
  const id = useId();
  const [seen, setSeen] = useState(false);
  const [capital, setCapital] = useState(false);
  const watchCapital = (event: KeyboardEvent) => secret && setCapital(event.getModifierState('CapsLock'));
  const below = problem ?? (capital ? 'Caps Lock이 켜져 있습니다' : note);
  return (
    <div className="entry">
      <label htmlFor={id}>{label}</label>
      <div data-secret={secret ? '' : undefined}>
        <input
          id={id} className="field" type={secret && !seen ? 'password' : 'text'} value={value} spellCheck={false} autoComplete="off"
          aria-invalid={problem !== null} aria-describedby={below === null ? undefined : `${id}-note`}
          onChange={(event) => onChange(event.target.value)} onKeyDown={watchCapital} onKeyUp={watchCapital} {...rest}
        />
        {secret && (
          <IconButton
            icon={seen ? EyeOff : Eye} label={seen ? '비밀번호 가리기' : '비밀번호 보기'} small
            onMouseDown={(event) => event.preventDefault()} onClick={() => setSeen(!seen)}
          />
        )}
      </div>
      <Fold open={below !== null}>
        <p id={`${id}-note`} className={problem === null ? 'note' : 'problem'} role={problem === null ? undefined : 'alert'}>{below}</p>
      </Fold>
    </div>
  );
}

/** 주소에 접속해 보는 일. 답이 없는 서버는 오래 걸리므로 기다리다가 그만둘 수 있다. 창을 닫아도 그만둔 것이다. */
export function useAttempt() {
  const [busy, setBusy] = useState(false);
  const task = useRef(0);
  const stop = () => {
    if (task.current) void host.cancel(task.current);
    task.current = 0;
  };
  useEffect(() => stop, []);
  const run = async <T,>(work: (task: number) => Promise<T>): Promise<T> => {
    const mine = (task.current = nextId());
    setBusy(true);
    try {
      return await work(mine);
    } finally {
      if (task.current === mine) task.current = 0;
      setBusy(false);
    }
  };
  return { busy, run };
}
