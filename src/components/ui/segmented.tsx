'use client';

import { cn } from '@/lib/utils';

/** Horizontal pill selector (filters, tabs). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode }[];
  className?: string;
  ariaLabel: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn('no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-9 shrink-0 rounded-full px-4 text-sm font-medium transition-colors',
            value === o.value ? 'bg-foreground text-background' : 'bg-card text-muted-foreground ring-1 ring-border ring-inset hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
