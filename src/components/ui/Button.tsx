import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle' | 'outline';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'icon' | 'icon-sm' | 'icon-xs';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-fg shadow-soft hover:bg-accent-strong active:scale-[0.98]',
  secondary: 'bg-surface-2 text-fg border border-line hover:bg-surface-3 hover:border-line-strong',
  outline: 'bg-transparent text-fg border border-line-strong hover:bg-surface-hover',
  ghost: 'text-fg-muted hover:text-fg hover:bg-surface-hover',
  subtle: 'bg-accent-soft text-accent hover:bg-accent-soft-strong',
  danger: 'bg-err/10 text-err hover:bg-err/20',
};

const sizes: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-xs gap-1.5 rounded-md',
  sm: 'h-8 px-2.5 text-[13px] gap-1.5 rounded-lg',
  md: 'h-9 px-3.5 text-sm gap-2 rounded-lg',
  icon: 'h-8 w-8 rounded-lg',
  'icon-sm': 'h-7 w-7 rounded-md',
  'icon-xs': 'h-6 w-6 rounded-md',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  children?: ReactNode;
  active?: boolean;
}

export function Button({ variant = 'secondary', size = 'sm', icon, children, className, active, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cn(
        'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-medium transition-all duration-150 focus-ring disabled:opacity-40 disabled:pointer-events-none',
        variants[variant],
        sizes[size],
        active && 'bg-accent-soft text-accent',
        className,
      )}
      {...rest}
    >
      {icon && <span className={cn('shrink-0 [&>svg]:h-4 [&>svg]:w-4', size === 'xs' && '[&>svg]:h-3.5 [&>svg]:w-3.5')}>{icon}</span>}
      {children}
    </button>
  );
}

export const IconButton = Button;

export function ButtonGroup({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex items-center gap-1', className)}>{children}</div>;
}
