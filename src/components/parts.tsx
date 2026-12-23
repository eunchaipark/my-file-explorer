/** 여러 화면에서 함께 쓰는 작은 부품 */

import { Check, type LucideIcon } from 'lucide-react';
import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Disk, Entry } from '../bindings/core';
import { iconUrl } from '../lib/host';
import { hasOwnIcon, kindOf } from '../lib/kinds';
import { core, shownName, useCore } from '../state/core';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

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

/** 확인란 한 줄 */
export function CheckRow({ checked, onChange, label, hint }: CheckProps) {
  return (
    <button type="button" role="checkbox" aria-checked={checked === true} className="setting" onClick={() => onChange(checked !== true)}>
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
  options: { value: T; label: string; icon?: LucideIcon }[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
}

/** 하나만 고르는 버튼 묶음 */
export function Segmented<T extends string>({ value, options, onChange, label, className = '' }: SegmentedProps<T>) {
  return (
    <div role="group" aria-label={label} className={`segmented ${className}`}>
      {options.map(({ value: option, label: text, icon: Icon }) => (
        <button
          key={option} type="button" aria-pressed={option === value} onClick={() => onChange(option)}
          aria-label={Icon && text} data-tip={Icon && text}
        >
          {Icon ? <Icon size={16} strokeWidth={1.5} /> : text}
        </button>
      ))}
    </div>
  );
}

export type Level = 'low' | 'full' | undefined;

/** 사용률 80%부터 ‘여유 적음’, 90%부터 ‘공간 부족’ */
export function levelOf(disk: Disk): Level {
  const used = disk.total ? 1 - disk.free / disk.total : 0;
  return used >= 0.9 ? 'full' : used >= 0.8 ? 'low' : undefined;
}

export function LevelText({ level }: { level: Level }) {
  return level ? <span className="level" data-level={level}>{level === 'full' ? '공간 부족' : '여유 적음'}</span> : null;
}

export function Bar({ value, level, label }: { value: number; level?: Level; label: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 1000) / 10;
  return (
    <div className="bar" data-level={level} role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${percent}%` }} />
    </div>
  );
}
