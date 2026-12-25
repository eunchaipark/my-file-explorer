/** 이름을 맞추는 규칙. 하나 고칠 때마다 닫히지 않아, 뒤에서 바뀌는 이름을 보며 고른다. */

import { ChevronDown } from 'lucide-react';
import { Popover } from 'radix-ui';
import { count } from '../../lib/format';
import { useLeave } from '../../lib/motion';
import { RULE_SAYS, SHAPE_SAYS } from '../../lib/tidy/ask';
import { writeName, type Style } from '../../lib/tidy/names';
import type { Plan } from '../../lib/tidy/plan';
import type { Rule } from '../../lib/tidy/rename';
import { returnFocus } from '../../state/shown';
import { wishFor, type Tidying } from '../../state/tidy';
import { CheckRow, Segmented } from '../parts';
import { Choices } from '../ViewSettings';

const DAY = { year: 2026, month: 12, day: 3 };
/** 고른 모양으로 지은 이름의 예 */
export const sampleOf = (style: Style) => writeName({ title: `회의${style.gap}기록`, day: DAY, version: 'v2' }, style);

const SHAPES = Object.entries(SHAPE_SAYS) as [Style['shape'], string][];
const RULES = Object.entries(RULE_SAYS) as [Rule, string][];

export function NameRules({ tidying, plan }: { tidying: Tidying; plan: Plan }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="tidy-drop">이름 규칙<ChevronDown size={14} strokeWidth={1.5} /></button>
      </Popover.Trigger>
      <Popover.Portal><Sheet tidying={tidying} plan={plan} /></Popover.Portal>
    </Popover.Root>
  );
}

function Sheet({ tidying: { root, wish }, plan: { style, counts } }: { tidying: Tidying; plan: Plan }) {
  const box = useLeave<HTMLDivElement>('roll');
  const choose = (part: Partial<Style>) => wishFor(root, (now) => ({ ...now, style: { ...now.style, ...part } }));
  // 바뀔 것이 없는 규칙은 나오지 않는다. 꺼서 없어진 것은 다시 켤 수 있게 둔다.
  const rules = RULES.filter(([rule]) => counts[rule] || wish.off.includes(rule));
  return (
    <Popover.Content
      ref={box} className="menu view-sheet tidy-sheet" aria-label="이름 규칙" align="start" sideOffset={4} collisionPadding={8}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
    >
      <p className="tidy-sample cut" data-tip={sampleOf(style)}>{sampleOf(style)}</p>
      <Choices label="날짜 모양" value={style.shape} options={SHAPES} onChange={(shape) => choose({ shape })} />
      <div className="tidy-pair">
        <Segmented label="날짜 자리" value={style.place} onChange={(place) => choose({ place })} options={[{ value: 'front', label: '날짜 먼저' }, { value: 'back', label: '날짜는 뒤에' }]} />
        <Segmented label="낱말 사이" value={style.gap} onChange={(gap) => choose({ gap })} options={[{ value: ' ', label: '빈칸' }, { value: '_', label: '밑줄 _' }, { value: '-', label: '붙임표 -' }]} />
      </div>
      <CheckRow
        label="날짜가 없는 이름에도 붙이기" hint="파일을 고친 날을 붙입니다" checked={wish.stamp}
        onChange={(stamp) => wishFor(root, (now) => ({ ...now, stamp }))}
      />
      {rules.length > 0 && (
        <section className="tidy-rules" aria-label="고치는 것">
          <header><h4>고치는 것</h4></header>
          {rules.map(([rule, says]) => (
            <CheckRow
              key={rule} label={says} hint={wish.off.includes(rule) ? '그대로 둡니다' : `${count(counts[rule]!)}개`} checked={!wish.off.includes(rule)}
              onChange={(on) => wishFor(root, (now) => ({ ...now, off: on ? now.off.filter((one) => one !== rule) : [...now.off, rule] }))}
            />
          ))}
        </section>
      )}
    </Popover.Content>
  );
}
