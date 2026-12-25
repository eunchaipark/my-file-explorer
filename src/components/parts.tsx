/** 여러 화면에서 함께 쓰는 작은 부품 */

import { Check, Copy, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { putText } from '../actions';
import type { Disk, Entry } from '../bindings/core';
import { iconUrl } from '../lib/host';
import { hasOwnIcon, kindOf } from '../lib/kinds';
import { useMark } from '../lib/motion';
import { core, shownName, useCore } from '../state/core';
import { report } from '../state/ui';

type ButtonProps = ComponentProps<'button'>;

interface IconButtonProps extends ButtonProps {
  icon: LucideIcon;
  label: string;
  /** 툴팁에 함께 적는 단축키 */
  keys?: string;
  small?: boolean;
}

export function IconButton({ icon: Icon, label, keys, small, className = '', ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      data-small={small || undefined}
      aria-label={label}
      data-tip={keys ? `${label} (${keys})` : label}
      {...rest}
    >
      <Icon size={small ? 14 : 16} strokeWidth={1.5} />
    </button>
  );
}

interface TextButtonProps extends ButtonProps {
  kind?: 'primary' | 'danger' | 'plain';
  icon?: LucideIcon;
}

export function Button({ kind, icon: Icon, children, ...rest }: TextButtonProps) {
  return (
    <button type="button" className="button" data-kind={kind} {...rest}>
      {Icon && <Icon size={16} strokeWidth={1.5} />}
      <span className="cut">{children}</span>
    </button>
  );
}

/**
 * 글자를 복사하는 버튼. 알림은 입력 창에 가려지므로, 복사했다는 것을 버튼에 잠깐 적는다.
 * `children`이 없으면 아이콘만 있는 버튼이다.
 */
export function CopyButton({ text, children }: { text: () => string | Promise<string>; children?: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 2000);
    return () => clearTimeout(timer);
  }, [done]);
  const copy = () => void Promise.resolve(text()).then(putText).then(() => setDone(true), report);
  const icon = done ? Check : Copy;
  const label = done ? '복사했습니다' : (children ?? '복사');
  return children ? <Button icon={icon} onClick={copy}>{label}</Button> : <IconButton icon={icon} label={label} onClick={copy} />;
}

interface CheckProps {
  checked: boolean | 'indeterminate';
  onChange: (checked: boolean) => void;
  label: string;
  hint?: ReactNode;
}

export function CheckBox({ checked }: { checked: boolean | 'indeterminate' }) {
  return (
    <i className="check" data-state={checked === true ? 'checked' : checked || 'unchecked'}>
      <Check size={12} strokeWidth={3} />
    </i>
  );
}

/** 확인란 한 줄. 스페이스바로 켜고 끄며, Enter는 창의 주요 버튼을 누른 것이다. */
export function CheckRow({ checked, onChange, label, hint }: CheckProps) {
  return (
    <button
      type="button" role="checkbox" aria-checked={checked === true} className="setting" onClick={() => onChange(checked !== true)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }}
    >
      <CheckBox checked={checked} />
      <div>
        {label}
        {hint && <small>{hint}</small>}
      </div>
    </button>
  );
}

const TAIL = 3;

/** 줄일 때 남길 끝부분. 이름의 마지막 세 글자와 확장자 */
export function splitMiddle(text: string): [string, string] {
  const chars = [...text];
  const dot = text.lastIndexOf('.');
  const ext = dot > 0 ? [...text.slice(dot)].length : 0;
  const keep = Math.min((ext <= 9 ? ext : 0) + TAIL, chars.length);
  return [chars.slice(0, -keep).join(''), chars.slice(-keep).join('')];
}

/** 자리가 모자라면 …로 줄이는 이름. 파일은 가운데를 줄여 확장자를 남긴다. */
export function Name({ text, isDir = false }: { text: string; isDir?: boolean }) {
  if (isDir) return <span className="cut" data-tip={text}>{text}</span>;
  const [head, tail] = splitMiddle(text);
  return (
    <span className="name" data-tip={text}>
      <span className="name-head">{head}</span>
      <span className="name-tail">{tail}</span>
    </span>
  );
}

export function EntryName({ entry }: { entry: Pick<Entry, 'name' | 'isDir'> }) {
  const showExtensions = useCore((state) => state.settings.showExtensions);
  return <Name text={shownName(entry, showExtensions)} isDir={entry.isDir} />;
}

type IconEntry = Pick<Entry, 'name' | 'isDir' | 'path'> & { modified?: number; isLink?: boolean };

/** 종류를 나타내는 아이콘. 실행 파일과 바로 가기는 그 프로그램의 아이콘을 쓴다. */
export function FileIcon({ entry, size = 16 }: { entry: IconEntry; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (!broken && !entry.isDir && hasOwnIcon(entry.name) && core().onWindows) {
    return (
      <img src={iconUrl(entry.path, entry.modified ?? 0)} width={size} height={size} alt="" draggable={false} onError={() => setBroken(true)} />
    );
  }
  const Icon = kindOf(entry).icon;
  return <Icon size={size} strokeWidth={size > 24 ? 1 : 1.5} />;
}

interface SegmentedProps<T extends string> {
  value: T;
  /** `text`는 아이콘 아래에 함께 적는 말. 없으면 가리킬 때 `label`이 나온다. */
  options: { value: T; label: string; icon?: LucideIcon; text?: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}

/** 하나만 고르는 버튼 묶음 */
export function Segmented<T extends string>({ value, options, onChange, label, className = '' }: SegmentedProps<T>) {
  const group = useRef<HTMLDivElement>(null);
  const mark = useMark(group, '[aria-pressed="true"]', [value]);
  return (
    <div ref={group} role="group" aria-label={label} className={`segmented ${className}`}>
      {mark && <i className="segmented-mark" {...mark} />}
      {options.map(({ value: option, label: name, icon: Icon, text, disabled }) => (
        <button
          key={option} type="button" aria-pressed={option === value} disabled={disabled} onClick={() => onChange(option)}
          aria-label={Icon && !text ? name : undefined} data-tip={Icon && !text ? name : undefined}
        >
          {Icon && <Icon size={16} strokeWidth={1.5} />}
          {Icon ? text : name}
        </button>
      ))}
    </div>
  );
}

export type Level = 'low' | 'full' | undefined;
export const LEVELS = { low: '여유 적음', full: '공간 부족' };

/** 사용률 80%부터 ‘여유 적음’, 90%부터 ‘공간 부족’ */
export function levelOf(disk: Pick<Disk, 'total' | 'free'>): Level {
  const used = disk.total ? 1 - disk.free / disk.total : 0;
  return used >= 0.9 ? 'full' : used >= 0.8 ? 'low' : undefined;
}

/** `on`이 1초 넘게 이어지면 참이다. 금방 끝나는 일에는 기다리라는 말을 보이지 않는다. */
export function useLate(on: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLate(true), 1000);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [on]);
  return on && late;
}

/** `since`부터 지난 초. `on`인 동안 1초마다 바뀐다. */
export function useElapsed(since: number, on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since, on]);
  return Math.max(0, Math.floor((now - since) / 1000));
}

export function LevelText({ level }: { level: Level }) {
  return level ? <span className="level" data-level={level}>{LEVELS[level]}</span> : null;
}

export function Bar({ value, level, label }: { value: number; level?: Level; label: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 1000) / 10;
  return (
    <div className="bar" data-level={level} role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${percent}%` }} />
    </div>
  );
}
