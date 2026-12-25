'use client';

import { CheckCircle2, Layers, ListChecks } from 'lucide-react';
import { useParams } from 'next/navigation';
import { isApiError } from '@/client';
import { useDeck, useWords } from '@/client/hooks';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { useApp } from '@/components/student/app-provider';
import { PageHeader, SectionTitle } from '@/components/student/page-header';
import { ErrorState, ListSkeleton } from '@/components/student/states';
import { useLaunchPractice } from '@/components/student/use-launch';
import { WordRow } from '@/components/student/word-row';
import { formatDay } from '@/lib/format';

/** One set from the teacher: progress, the words, and the whole set to practise or test. */
export default function DeckPage() {
  const { id } = useParams<{ id: string }>();
  const { t, dateLocale, timeZone } = useApp();
  const deck = useDeck(id);
  const words = useWords({ deckId: id, limit: 100, sort: 'alpha' });
  const { launch, pending } = useLaunchPractice();

  if (deck.isPending) return <ListSkeleton rows={3} height="h-28" />;
  if (deck.isError) return <ErrorState error={deck.error} onRetry={() => void deck.refetch()} />;
  const d = deck.data;
  const percent = d.total ? Math.round((100 * d.practiced) / d.total) : 0;
  // Choice needs four different words in the dictionary; a tiny set falls back to writing.
  const test = () => launch({ mode: (words.data?.length ?? 0) >= 4 ? 'choice' : 'writing', scope: 'custom', deckId: d.id });

  return (
    <div className="space-y-7">
      <PageHeader back="/learn/practice" title={d.title} subtitle={t(`decks.mode.${d.mode}`)} className="mb-0" />

      <Card className="space-y-3 p-5" data-testid="deck-progress">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="font-medium">{t('decks.progress', { done: d.practiced, total: d.total })}</span>
          {d.passed && (
            <span className="inline-flex items-center gap-1 font-semibold text-success">
              <CheckCircle2 className="size-4" /> {t('decks.done')}
            </span>
          )}
        </div>
        <Progress value={percent} />
        {d.dueAt && <p className="text-sm text-muted-foreground">{t('decks.due', { date: formatDay(d.dueAt, t, dateLocale, timeZone) })}</p>}
        {d.mode === 'test' && <p className="text-sm text-muted-foreground">{d.bestScore !== undefined ? t('decks.best', { n: d.bestScore }) : t('decks.pass')}</p>}
      </Card>

      <div className="grid gap-3">
        {d.mode === 'test' ? (
          <Button size="lg" disabled={pending || !d.total} onClick={test} data-testid="deck-test">
            <ListChecks /> {t('decks.test')}
          </Button>
        ) : (
          <Button size="lg" disabled={pending || !d.total} onClick={() => launch({ mode: 'cards', scope: 'custom', deckId: d.id })} data-testid="deck-practise">
            <Layers /> {t('decks.practise')}
          </Button>
        )}
        {d.mode !== 'test' && (
          <Button size="lg" variant="secondary" disabled={pending || !d.total} onClick={test} data-testid="deck-check">
            <ListChecks /> {t('decks.check')}
          </Button>
        )}
      </div>

      <section>
        <SectionTitle>{t('decks.words', { n: d.total })}</SectionTitle>
        {words.isPending ? (
          <ListSkeleton rows={3} />
        ) : words.isError && !isApiError(words.error, 'NOT_FOUND') ? (
          <ErrorState error={words.error} onRetry={() => void words.refetch()} />
        ) : (
          <div className="space-y-3">{(words.data ?? []).map((w) => <WordRow key={w.id} word={w} />)}</div>
        )}
      </section>
    </div>
  );
}
