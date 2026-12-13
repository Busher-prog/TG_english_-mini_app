'use client';

import { ChevronLeft } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useApp } from './app-provider';

export function PageHeader({ title, subtitle, back, action, className }: { title: React.ReactNode; subtitle?: React.ReactNode; back?: string | true; action?: React.ReactNode; className?: string }) {
  const router = useRouter();
  const { t } = useApp();
  return (
    <header className={cn('mb-5', className)}>
      {back && (
        <button
          onClick={() => (back === true ? router.back() : router.push(back))}
          className="-ml-2 mb-2 inline-flex h-9 items-center gap-0.5 rounded-xl pr-3 pl-1 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-5" />
          {t('common.back')}
        </button>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] leading-tight font-bold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-[15px] text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
    </header>
  );
}

export function SectionTitle({ children, action, className }: { children: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('mb-3 flex items-center justify-between', className)}>
      <h2 className="text-[17px] font-semibold tracking-tight">{children}</h2>
      {action}
    </div>
  );
}
