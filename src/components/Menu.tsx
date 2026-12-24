import { Check } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Fragment } from 'react';
import type { MenuEntry, MenuItem } from '../lib/menu';
import { useLeave } from '../lib/motion';
import { returnFocus } from '../state/shown';
import { closeMenu, useUi, type OpenMenu } from '../state/ui';

const Arrow = () => (
  <svg width="5" height="6" viewBox="0 0 5 6" fill="currentColor"><path d="M0 0 5 3 0 6z" /></svg>
);

function Inside({ item, icons }: { item: MenuItem; icons: boolean }) {
  const Icon = item.checked ? Check : item.icon;
  return (
    <>
      {icons && (Icon ? <Icon size={16} strokeWidth={1.5} /> : <svg width="16" height="16" />)}
      <span className="cut">{item.label}</span>
      {item.items ? <Arrow /> : item.keys && <small>{item.keys}</small>}
    </>
  );
}

function Items({ items }: { items: MenuEntry[] }) {
  const icons = items.some((item) => item !== '-' && (item.icon || item.checked !== undefined));
  return items.map((item, i) => {
    if (item === '-') return <DropdownMenu.Separator key={i} className="menu-line" />;
    if (item.items) {
      return (
        <DropdownMenu.Sub key={i}>
          <DropdownMenu.SubTrigger className="menu-item" disabled={item.disabled}>
            <Inside item={item} icons={icons} />
          </DropdownMenu.SubTrigger>
          <DropdownMenu.Portal><SubPopup items={item.items} /></DropdownMenu.Portal>
        </DropdownMenu.Sub>
      );
    }
    const inside = <Inside item={item} icons={icons} />;
    return (
      <Fragment key={i}>
        {item.checked === undefined ? (
          <DropdownMenu.Item className="menu-item" disabled={item.disabled} onSelect={item.run}>{inside}</DropdownMenu.Item>
        ) : (
          <DropdownMenu.CheckboxItem className="menu-item" checked={item.checked} disabled={item.disabled} onSelect={item.run}>
            {inside}
          </DropdownMenu.CheckboxItem>
        )}
      </Fragment>
    );
  });
}

function SubPopup({ items }: { items: MenuEntry[] }) {
  const box = useLeave<HTMLDivElement>('roll');
  return (
    <DropdownMenu.SubContent ref={box} className="menu" collisionPadding={8} sideOffset={4} alignOffset={-5}>
      <Items items={items} />
    </DropdownMenu.SubContent>
  );
}

function Popup({ at: { width, height }, items }: OpenMenu) {
  const box = useLeave<HTMLDivElement>('roll');
  return (
    <DropdownMenu.Content
      ref={box}
      className="menu"
      // 누른 자리에서 열 때는 아래가 모자라면 위로 밀어 올린다.
      side={height ? 'bottom' : 'right'}
      align={width ? 'end' : 'start'}
      sideOffset={height ? 4 : 0}
      collisionPadding={8}
      onContextMenu={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
    >
      <Items items={items} />
    </DropdownMenu.Content>
  );
}

/** 우클릭과 더보기로 여는 메뉴. 누른 자리나 버튼에 붙어서 나온다. */
export function Menu() {
  const menu = useUi((state) => state.menu);
  if (!menu) return null;
  const { x, y, width, height } = menu.at;
  return (
    <DropdownMenu.Root key={menu.id} open modal={false} onOpenChange={(open) => !open && closeMenu()}>
      <DropdownMenu.Trigger asChild>
        <span className="menu-anchor" style={{ left: x, top: y, width, height }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal><Popup {...menu} /></DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
