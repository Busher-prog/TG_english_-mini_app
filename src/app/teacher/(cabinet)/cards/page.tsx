'use client';

import { Layers, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useDecks } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useFormat } from '@/components/cabinet/ui';
import { MaterialsTabs } from '@/components/cabinet/materials-tabs';
import { Empty, Loading, PageTitle, TextInput } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

/** The card library (TEACHER_SPEC §5): sets by topic and level, reused across students. */
export default function CardsPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const [q, setQ] = useState('');
  const decks = useDecks(q.trim());

  const create = (
    <Button asChild size="sm">
      <Link href={`${BASE}/cards/new`}>
        <Plus className="size-4" /> {t('deck.new')}
      </Link>
    </Button>
  );

  return (
    <>
      <MaterialsTabs />
      <PageTitle title={t('nav.cards')} subtitle={t('deck.subtitle')} actions={create} />
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('deck.search')} aria-label={t('deck.search')} className="pl-9" />
      </div>
      {decks.isPending ? (
        <Loading rows={4} height="h-20" />
      ) : decks.isError ? (
        <CabinetFailed error={decks.error} onRetry={() => void decks.refetch()} />
      ) : decks.data.length === 0 ? (
        <Empty icon={Layers} title={q ? t('cards.emptyFilter') : t('deck.empty')} hint={q ? undefined : t('deck.emptyHint')} action={q ? undefined : create} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="deck-list">
          {decks.data.map((d) => (
            <li key={d.id}>
              <Link href={`${BASE}/cards/${d.id}`} className="block h-full rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40">
                <span className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{d.title}</span>
                  {d.level && <Badge variant="muted">{d.level}</Badge>}
                </span>
                {d.topic && <span className="mt-0.5 block text-sm text-muted-foreground">{d.topic}</span>}
                <span className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>{t('deck.count', { n: d.itemCount })}</span>
                  <span>{t('deck.studentsCount', { n: d.studentCount })}</span>
                  <span>{t('deck.updated', { date: fmt.date(d.updatedAt) })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
