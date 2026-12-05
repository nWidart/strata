// The context menu, on Base UI's Menu (docs/ui-components.md): opened at the pointer by whatever
// was right-clicked, with submenus, typeahead and arrow keys from Base UI. A scroll or leaving the
// window closes it.
import { Menu } from '@base-ui/react/menu';
import { useEffect, useMemo, type ReactNode } from 'react';
import { CheckIcon, ChevronRightIcon } from './icons';
import { useFinalFocus } from './overlay';

export type MenuItem =
  | { separator: true }
  | {
      label: string;
      /** Shortcut shown on the right (display only). */
      hint?: string;
      /** Icon before the label. */
      icon?: ReactNode;
      action?(): void;
      items?: MenuItem[];
      disabled?: boolean;
      checked?: boolean;
      danger?: boolean;
    };

type Entry = Exclude<MenuItem, { separator: true }>;
const isEntry = (i: MenuItem): i is Entry => !('separator' in i);

export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  title?: string;
}

/** A context menu at viewport coordinates; its owner closes it by unmounting it. */
export function ContextMenu({ x, y, items, title, onClose }: MenuState & { onClose(): void }) {
  const anchor = useMemo(() => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }), [x, y]);
  const { closed, finalFocus } = useFinalFocus();
  useEffect(() => {
    addEventListener('wheel', onClose, { passive: true });
    addEventListener('blur', onClose);
    return () => {
      removeEventListener('wheel', onClose);
      removeEventListener('blur', onClose);
    };
  }, [onClose]);
  return (
    <Menu.Root open modal={false} onOpenChange={(open, e) => { if (!open) { closed(e.reason); onClose(); } }}>
      <Menu.Portal>
        <Menu.Positioner className="ctx-positioner" anchor={anchor} side="bottom" align="start" collisionPadding={4}>
          <Menu.Popup
            className="ctx-menu"
            finalFocus={finalFocus}
            onContextMenu={(e) => e.preventDefault()}
          >
            {title && <div className="ctx-title">{title}</div>}
            <Items items={items} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Items({ items }: { items: MenuItem[] }) {
  return items.map((item, i) => {
    if (!isEntry(item)) return <Menu.Separator key={i} className="ctx-sep" />;
    const className = `ctx-item${item.danger ? ' danger' : ''}`;
    const body = (
      <>
        <span className="ctx-check">{item.checked && <CheckIcon size={12} />}</span>
        {item.icon && <span className="ctx-icon">{item.icon}</span>}
        <span className="ctx-label">{item.label}</span>
        {item.hint && <kbd className="ctx-hint">{item.hint}</kbd>}
        {item.items && <span className="ctx-arrow"><ChevronRightIcon /></span>}
      </>
    );
    if (item.items) {
      return (
        <Menu.SubmenuRoot key={i}>
          <Menu.SubmenuTrigger className={className} disabled={item.disabled}>{body}</Menu.SubmenuTrigger>
          <Menu.Portal>
            <Menu.Positioner className="ctx-positioner" alignOffset={-5} collisionPadding={4}>
              <Menu.Popup className="ctx-menu"><Items items={item.items} /></Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.SubmenuRoot>
      );
    }
    if (item.checked !== undefined) {
      return <Menu.CheckboxItem key={i} className={className} checked={item.checked} disabled={item.disabled} onClick={() => item.action?.()}>{body}</Menu.CheckboxItem>;
    }
    return <Menu.Item key={i} className={className} disabled={item.disabled} onClick={() => item.action?.()}>{body}</Menu.Item>;
  });
}
