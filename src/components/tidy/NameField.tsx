import { useEffect, useRef, useState } from 'react';
import { splitName } from '../../lib/paths';
import { problemIn } from '../../lib/tidy/hand';

interface Props {
  name: string;
  isDir: boolean;
  label: string;
  /** 그 이름을 쓸 수 없으면 그 까닭 */
  check?: (name: string) => string | null;
  /** 고친 이름. 비우면 처음 제안으로 돌아간다는 뜻으로 빈 글자를 준다. 그대로 두었으면 부르지 않는다. */
  onName: (name: string) => void;
  /** 다 고쳤을 때. Tab으로 떠나면 다음 것으로 갈 방향을 준다. */
  onClose: (toward: -1 | 0 | 1) => void;
}

/** 바뀔 이름을 고치는 칸. 여기서 고친 것은 정리할 때까지 파일에 닿지 않는다. */
export function NameField({ name, isDir, label, check, onName, onClose }: Props) {
  const [text, setText] = useState(() => name.normalize('NFC'));
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const [stem, ext] = splitName(name.normalize('NFC'), isDir);

  useEffect(() => {
    input.current?.focus();
    input.current?.setSelectionRange(0, stem.length);
  }, []);

  const close = (toward: -1 | 0 | 1) => {
    done.current = true;
    onClose(toward);
  };
  const commit = (toward: -1 | 0 | 1, leaving = false) => {
    if (done.current) return;
    const typed = text.trim();
    // 확장자까지 지우고 적었으면 원래 것을 붙인다. 그대로 두면 열 수 없는 파일이 된다.
    const next = !typed || typed === ext ? '' : ext && splitName(typed, false)[1].toLowerCase() !== ext.toLowerCase() ? typed + ext : typed;
    const wrong = next ? problemIn(next) ?? check?.(next) ?? null : null;
    if (wrong && !leaving) return setProblem(wrong);
    if (!wrong && next !== name.normalize('NFC')) onName(next);
    close(toward);
  };
  return (
    <div className="tidy-field">
      <input
        ref={input} className="field" value={text} aria-label={label} aria-invalid={problem !== null} spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          setProblem(null);
        }}
        onBlur={() => commit(0, true)}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') commit(0);
          else if (event.key === 'Tab') commit(event.shiftKey ? -1 : 1);
          else if (event.key === 'Escape') close(0);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {problem && <small role="alert">{problem}</small>}
    </div>
  );
}
