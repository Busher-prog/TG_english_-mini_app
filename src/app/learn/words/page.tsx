'use client';

import Link from 'next/link';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { BookOpenText, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/client';
import { useLessons, useProgress } from '@/client/hooks';
import type { QueryParams } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { useApp } from '@/components/student/app-provider';
import { PageHeader } from '@/components/student/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/student/states';
import { WordRow } from '@/components/student/word-row';
import { cn } from '@/lib/utils';

type Filter = 'all' | NonNullable<QueryParams<'get_words'>['filter']>;
type Sort = NonNullable<QueryParams<'get_words'>['sort']>;
const PAGE = 30;

export default function WordsPage() {
  const { t } = useApp();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('date');
  const [lessonId, setLessonId] = useState('');
  const [topic, setTopic] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);

  const query = useMemo<QueryParams<'get_words'>>(
    () => ({
      ...(filter !== 'all' ? { filter } : {}),
      ...(search ? { q: search } : {}),
      ...(lessonId ? { lessonId } : {}),
      ...(topic ? { topic } : {}),
      sort,
    }),
    [filter, search, lessonId, topic, sort],
  );

  const words = useInfiniteQuery({
    queryKey: ['words', 'list', query],
    queryFn: ({ pageParam }) => api().call('get_words', { query: { ...query, offset: pageParam, limit: PAGE } }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length < PAGE ? undefined : pages.length * PAGE),
  });

  const stats = useProgress(30);
  const learning = useQuery({ queryKey: ['words', 'count', 'learning'], queryFn: () => api().call('get_words', { query: { filter: 'learning', limit: 100 } }) });
  const lessons = useLessons({ limit: 100 });
  const topics = useMemo(() => [...new Set((lessons.data ?? []).flatMap((l) => l.content.terms.map((x) => x.topic).filter(Boolean) as string[]))], [lessons.data]);
  const extra = Boolean(lessonId || topic || sort !== 'date');
  const list = words.data?.pages.flat() ?? [];

  return (
    <div>
      <PageHeader
        title={t('words.title')}
        action={
          <Button asChild size="sm" className="mt-1">
            <Link href="/learn/words/new">
              <Plus /> {t('words.add')}
            </Link>
          </Button>
        }
      />

      <div className="mb-5 grid grid-cols-3 gap-3">
        <Stat label={t('words.total')} value={stats.data?.total} />
        <Stat label={t('words.learned')} value={stats.data?.learned} tone="text-success" />
        <Stat label={t('words.learning')} value={learning.data ? (learning.data.length >= 100 ? '100+' : learning.data.length) : undefined} tone="text-primary" />
      </div>

      <div className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('words.search')} aria-label={t('words.search')} className="pl-11" type="search" />
        </div>
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon" className={cn('size-12 rounded-2xl', extra && 'border-primary text-primary')} aria-label="Filters">
              <SlidersHorizontal />
            </Button>
          </SheetTrigger>
          <SheetContent title="Filters">
            <div className="space-y-5 pb-4">
              <Choice label="Sort" value={sort} onChange={(v) => setSort(v as Sort)} options={[{ value: 'date', label: t('words.sort.date') }, { value: 'alpha', label: t('words.sort.alpha') }]} />
              <Choice
                label={t('practice.lesson')}
                value={lessonId}
                onChange={setLessonId}
                options={[{ value: '', label: t('words.allLessons') }, ...(lessons.data ?? []).map((l) => ({ value: l.id, label: l.content.title }))]}
              />
              <Choice label={t('words.topic')} value={topic} onChange={setTopic} options={[{ value: '', label: t('words.allTopics') }, ...topics.map((x) => ({ value: x, label: x }))]} />
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setSort('date');
                  setLessonId('');
                  setTopic('');
                }}
              >
                {t('lessons.clear')}
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </div>

      <Segmented
        ariaLabel="Filter"
        value={filter}
        onChange={setFilter}
        className="mb-5"
        options={(['all', 'new', 'learning', 'learned', 'difficult', 'favorites'] as const).map((f) => ({ value: f, label: t(`words.filter.${f}`) }))}
      />

      {words.isPending ? (
        <ListSkeleton rows={6} height="h-[104px]" />
      ) : words.isError ? (
        <ErrorState error={words.error} onRetry={() => void words.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState
          icon={BookOpenText}
          title={t('words.empty')}
          hint={t('words.emptyHint')}
          action={
            <Button asChild variant="soft">
              <Link href="/learn/words/new">
                <Plus /> {t('words.add')}
              </Link>
            </Button>
          }
        />
      ) : (
        <ul className={cn('space-y-3 transition-opacity', words.isFetching && !words.isFetchingNextPage && 'opacity-60')} data-testid="word-list">
          {list.map((w) => (
            <li key={w.id}>
              <WordRow word={w} />
            </li>
          ))}
        </ul>
      )}
      {words.hasNextPage && (
        <Button variant="secondary" className="mt-4 w-full" disabled={words.isFetchingNextPage} onClick={() => void words.fetchNextPage()}>
          {t('common.loadMore')}
        </Button>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string | undefined; tone?: string }) {
  return (
    <div className="rounded-3xl border border-border/70 bg-card px-4 py-3">
      <p className={cn('text-2xl font-bold tracking-tight', tone)}>{value ?? '–'}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function Choice({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.value || 'all'}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn('h-9 rounded-full px-4 text-sm font-medium', value === o.value ? 'bg-primary text-white' : 'bg-muted text-muted-foreground')}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
