import { Tooltip } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

interface TipProps {
  content: ReactNode;
  children: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
  delay?: number;
  asChild?: boolean;
}

/** Lightweight tooltip wrapper. Wrap any element; text is muted and compact. */
export function Tip({ content, children, side = 'bottom', className, delay = 400, asChild = true }: TipProps) {
  if (!content) return <>{children}</>;
  return (
    <Tooltip.Root delayDuration={delay}>
      <Tooltip.Trigger asChild={asChild}>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={6}
          className={cn(
            'z-50 rounded-md border border-line-strong bg-surface-2 px-2.5 py-1.5 text-xs text-fg shadow-panel animate-pop-in',
            className,
          )}
        >
          {content}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function TooltipProvider({ children }: { children: ReactNode }) {
  return <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>{children}</Tooltip.Provider>;
}
