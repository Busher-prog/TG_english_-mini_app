'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { motion } from 'motion/react';
import { CalendarClock, ChevronRight, ClipboardCheck } from 'lucide-react';
import { Suspense, useState } from 'react';
import { useAssignments } from '@/client/hooks';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { useApp } from '@/components/student/app-provider';
import { bucketOf, HomeworkStatus, type HomeworkBucket } from '@/components/student/homework-status';
import { PageHeader } from '@/components/student/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/student/states';
import { formatInstantDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const TABS: HomeworkBucket[] = ['todo', 'submitted', 'checked', 'overdue'];

export default function HomeworkListPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <HomeworkList />
    </Suspense>
  );
}

function HomeworkList() {
  const { t, dateLocale, timeZone } = useApp();
  const initial = useSearchParams().get('tab') as HomeworkBucket | null;
  const [tab, setTab] = useState<HomeworkBucket>(initial && TABS.includes(initial) ? initial : 'todo');
  const list = useAssignments();

  const counts = new Map<HomeworkBucket, number>();
  for (const a of list.data ?? []) counts.set(bucketOf(a), (counts.get(bucketOf(a)) ?? 0) + 1);
  const shown = (list.data ?? [])
    .filter((a) => bucketOf(a) === tab)
    .sort((a, b) => (a.task.dueAt ?? '9999').localeCompare(b.task.dueAt ?? '9999'));

  return (
    <div>
      <PageHeader title={t('hw.title')} back="/learn/home" />
      <Segmented
        ariaLabel={t('hw.title')}
        value={tab}
        onChange={setTab}
        className="mb-5"
        options={TABS.map((b) => ({
          value: b,
          label: (
            <span className="flex items-center gap-1.5">
              {t(`hw.${b}`)}
              {(counts.get(b) ?? 0) > 0 && (
                <span className={cn('grid min-w-5 place-items-center rounded-full px-1 text-xs', b === 'overdue' ? 'bg-danger text-white' : 'bg-muted-foreground/15')}>{counts.get(b)}</span>
              )}
            </span>
          ),
        }))}
      />
      {list.isPending ? (
        <ListSkeleton rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : shown.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title={t('hw.empty')} />
      ) : (
        <ul className="space-y-3">
          {shown.map((a, i) => {
            const last = a.submissions[a.submissions.length - 1];
            return (
              <motion.li key={a.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                <Link href={`/learn/homework/${a.id}`} className="block" data-testid="homework-card">
                  <Card className="flex items-center gap-4 p-4 transition-colors hover:bg-muted/40">
                    <span className={cn('grid size-12 shrink-0 place-items-center rounded-2xl', a.overdue ? 'bg-danger-soft text-danger' : 'bg-warning-soft text-warning')}>
                      <CalendarClock className="size-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate font-semibold">{a.task.title}</h2>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        <HomeworkStatus assignment={a} />
                        <span>{a.task.dueAt ? t('hw.due', { date: formatInstantDate(a.task.dueAt, dateLocale, timeZone, { day: 'numeric', month: 'short' }) }) : t('hw.noDue')}</span>
                        {last?.review?.grade && <span className="font-semibold text-success">{t('hw.grade', { grade: last.review.grade })}</span>}
                      </div>
                    </div>
                    <ChevronRight className="size-5 text-muted-foreground" />
                  </Card>
                </Link>
              </motion.li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
