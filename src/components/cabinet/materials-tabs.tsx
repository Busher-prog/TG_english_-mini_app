'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { BASE } from './shell';

const TABS: { href: string; key: CabinetKey }[] = [
  { href: `${BASE}/lessons`, key: 'nav.lessons' },
  { href: `${BASE}/cards`, key: 'nav.cards' },
  { href: `${BASE}/assignments`, key: 'nav.assignments' },
];

/** «Материалы»: one section with tabs over the existing lessons, cards and assignments pages. */
export function MaterialsTabs() {
  const { t } = useCabinet();
  const path = usePathname();
  return (
    <div className="mb-6">
      <p className="mb-3 text-sm font-medium text-muted-foreground">{t('nav.materials')}</p>
      <nav aria-label={t('nav.materials')} className="inline-flex gap-1 rounded-2xl border border-border bg-card p-1">
        {TABS.map((tab) => {
          const active = path === tab.href || path.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={cn('rounded-xl px-4 py-2 text-sm font-medium', active ? 'bg-primary-soft text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {t(tab.key)}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
