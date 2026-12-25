'use client';

import { CheckCircle2, ChevronRight, Layers } from 'lucide-react';
import Link from 'next/link';
import { useDecks } from '@/client/hooks';
import type { StudentDeck } from '@/client/types';
import { formatDay } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useApp } from './app-provider';
import { SectionTitle } from './page-header';

/** Sets the teacher sent; finished ones go after the rest. Hidden when there are none. */
export function DeckList({ limit, className }: { limit?: number; className?: string }) {
  const { t } = useApp();
  const decks = useDecks();
  if (!decks.data?.length) return null;
  const list = [...decks.data].sort((a, b) => Number(a.passed) - Number(b.passed)).slice(0, limit);
  return (
    <section className={className} data-testid="decks">
      <SectionTitle>{t('decks.title')}</SectionTitle>
      <div className="space-y-3">
        {list.map((d) => (
          <DeckLink key={d.id} deck={d} />
        ))}
      </div>
    </section>
  );
}

function DeckLink({ deck: d }: { deck: StudentDeck }) {
  const { t, dateLocale, timeZone } = useApp();
  return (
    <Link href={`/learn/decks/${d.id}`} className="flex items-center gap-4 rounded-3xl border border-border/70 bg-card p-4 transition-transform active:scale-[0.98]">
      <span className={cn('grid size-12 shrink-0 place-items-center rounded-2xl', d.passed ? 'bg-success-soft text-success' : 'bg-primary-soft text-primary')}>
        {d.passed ? <CheckCircle2 className="size-6" /> : <Layers className="size-6" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{d.title}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {t(`decks.mode.${d.mode}`)} · {d.passed ? t('decks.done') : t('decks.progress', { done: d.practiced, total: d.total })}
          {d.dueAt && !d.passed ? ` · ${t('decks.due', { date: formatDay(d.dueAt, t, dateLocale, timeZone) })}` : ''}
        </span>
      </span>
      <ChevronRight className="size-5 text-muted-foreground" />
    </Link>
  );
}
