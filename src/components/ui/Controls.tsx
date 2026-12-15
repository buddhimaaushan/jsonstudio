import { Switch } from 'radix-ui';
import { Check, ChevronDown, Loader2 } from 'lucide-react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { ActionMenu, type MenuItem } from './Menu';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-8 w-full rounded-lg border border-line bg-bg px-2.5 text-sm text-fg placeholder:text-fg-subtle transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50',
        className,
      )}
      {...rest}
    />
  );
}

export function Textarea({ className, ref, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: React.Ref<HTMLTextAreaElement> }) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'w-full rounded-lg border border-line bg-bg px-2.5 py-2 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50',
        className,
      )}
      {...rest}
    />
  );
}

export interface SelectOption {
  value: string;
  label: ReactNode;
  description?: string;
}

export function Select({
  value,
  onChange,
  options,
  className,
  size = 'sm',
  placeholder = 'Select…',
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
  size?: 'xs' | 'sm';
  placeholder?: string;
}) {
  const current = options.find((option) => option.value === value);
  const items: MenuItem[] = options.map((option) => ({
    label: option.description ?? option.label as string,
    checked: option.value === value,
    onSelect: () => onChange(option.value),
  }));
  return (
    <ActionMenu
      items={items}
      trigger={
        <button
          type="button"
          className={cn(
            'inline-flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 text-fg transition-colors hover:border-line-strong focus-ring',
            size === 'xs' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-[13px]',
            className,
          )}
        >
          <span className="truncate">{current ? current.label : placeholder}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
        </button>
      }
    />
  );
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <Switch.Root
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors focus-ring data-[state=checked]:bg-accent data-[state=unchecked]:bg-surface-3 data-[state=unchecked]:border-line-strong',
      )}
    >
      <Switch.Thumb className="block h-5 w-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-accent-fg" />
    </Switch.Root>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = 'sm',
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode; icon?: ReactNode; title?: string }[];
  size?: 'sm' | 'xs';
  className?: string;
}) {
  const index = Math.max(0, options.findIndex((option) => option.value === value));
  return (
    <div
      role="tablist"
      className={cn('relative inline-grid rounded-lg bg-surface-3/80 p-0.5 border border-line', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden
        className={cn('absolute top-0.5 bottom-0.5 rounded-md bg-surface-2 shadow-soft border border-line transition-transform duration-200 ease-out', size === 'xs' ? 'w-[calc((100%-4px)/' + options.length + ')]' : 'w-[calc((100%-4px)/' + options.length + ')]')}
        style={{ transform: `translateX(${index * 100}%)` }}
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          title={option.title}
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}
          className={cn(
            'relative z-10 inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors focus-ring',
            size === 'xs' ? 'h-6 px-2 text-xs' : 'h-7 px-3 text-[13px]',
            option.value === value ? 'text-fg' : 'text-fg-muted hover:text-fg',
          )}
        >
          {option.icon && <span className="[&>svg]:h-3.5 [&>svg]:w-3.5">{option.icon}</span>}
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin text-accent', className)} />;
}

export function Badge({ children, tone = 'muted', className }: { children: ReactNode; tone?: 'muted' | 'accent' | 'ok' | 'warn' | 'err'; className?: string }) {
  const tones = {
    muted: 'bg-surface-3 text-fg-muted',
    accent: 'bg-accent-soft text-accent',
    ok: 'bg-ok/10 text-ok',
    warn: 'bg-warn/10 text-warn',
    err: 'bg-err/10 text-err',
  };
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-4', tones[tone], className)}>
      {children}
    </span>
  );
}

export function EmptyState({ icon, title, description, children }: { icon: ReactNode; title: string; description?: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent [&>svg]:h-6 [&>svg]:w-6">{icon}</div>
      <div className="text-sm font-medium text-fg">{title}</div>
      {description && <div className="max-w-sm text-xs text-fg-muted">{description}</div>}
      {children && <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{children}</div>}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-fg-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-fg-subtle">{hint}</span>}
    </label>
  );
}

export function CheckIcon({ className }: { className?: string }) {
  return <Check className={cn('h-3.5 w-3.5', className)} />;
}
