import { ContextMenu, DropdownMenu } from 'radix-ui';
import { Check, ChevronRight } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { cn, shortcutLabel } from '../../lib/utils';

export type MenuItem =
  | {
      type?: 'item';
      label: string;
      icon?: ReactNode;
      shortcut?: string;
      onSelect?: () => void;
      disabled?: boolean;
      danger?: boolean;
      checked?: boolean;
    }
  | { type: 'sub'; label: string; icon?: ReactNode; items: MenuItem[]; disabled?: boolean }
  | { type: 'separator' }
  | { type: 'label'; label: string };

type Namespace = typeof DropdownMenu | typeof ContextMenu;

const itemClass =
  'flex w-full cursor-default select-none items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-fg outline-none data-[highlighted]:bg-accent-soft data-[highlighted]:text-accent data-[disabled]:opacity-40 data-[disabled]:pointer-events-none';

function renderItems(N: Namespace, items: MenuItem[], onClose: () => void): ReactNode {
  return items.map((item, index) => {
    if (item.type === 'separator') return <N.Separator key={index} className="my-1 h-px bg-line" />;
    if (item.type === 'label') {
      return (
        <N.Label key={index} className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
          {item.label}
        </N.Label>
      );
    }
    if (item.type === 'sub') {
      return (
        <N.Sub key={index}>
          <N.SubTrigger className={cn(itemClass, 'data-[state=open]:bg-accent-soft data-[state=open]:text-accent')} disabled={item.disabled}>
            {item.icon && <span className="[&>svg]:h-4 [&>svg]:w-4 text-fg-muted">{item.icon}</span>}
            <span className="flex-1">{item.label}</span>
            <ChevronRight className="ml-2 h-3.5 w-3.5 text-fg-subtle" />
          </N.SubTrigger>
          <N.Portal>
            <N.SubContent className="z-50 max-h-[70vh] min-w-[180px] overflow-y-auto rounded-lg border border-line bg-surface-2 p-1 shadow-panel animate-pop-in">
              {renderItems(N, item.items, onClose)}
            </N.SubContent>
          </N.Portal>
        </N.Sub>
      );
    }
    const Item = (item.checked !== undefined ? N.CheckboxItem : N.Item) as ComponentType<Record<string, unknown>>;
    return (
      <Item
        key={index}
        className={cn(itemClass, item.danger && 'text-err data-[highlighted]:bg-err/10 data-[highlighted]:text-err')}
        disabled={item.disabled}
        onSelect={() => {
          item.onSelect?.();
          onClose();
        }}
      >
        {item.icon && <span className="[&>svg]:h-4 [&>svg]:w-4 text-fg-muted">{item.icon}</span>}
        <span className="flex-1 truncate">{item.label}</span>
        {item.checked !== undefined && (
          <span className="flex h-4 w-4 items-center justify-center">{item.checked && <Check className="h-3.5 w-3.5" />}</span>
        )}
        {item.shortcut && <span className="ml-4 text-[11px] text-fg-subtle">{shortcutLabel(item.shortcut)}</span>}
      </Item>
    );
  });
}

export function ActionMenu({
  trigger,
  items,
  align = 'end',
  contentClassName,
  onOpenChange,
}: {
  trigger: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end' | 'center';
  contentClassName?: string;
  onOpenChange?: (open: boolean) => void;
}) {
  return (
    <DropdownMenu.Root onOpenChange={onOpenChange} modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          className={cn('z-50 max-h-[70vh] min-w-[200px] overflow-y-auto rounded-lg border border-line bg-surface-2 p-1 shadow-panel animate-pop-in', contentClassName)}
        >
          {renderItems(DropdownMenu, items, () => {})}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function RowContextMenu({ children, items }: { children: ReactNode; items: MenuItem[] }) {
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="z-50 max-h-[70vh] min-w-[200px] overflow-y-auto rounded-lg border border-line bg-surface-2 p-1 shadow-panel animate-pop-in">
          {renderItems(ContextMenu, items, () => {})}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
