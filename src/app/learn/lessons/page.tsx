'use client';

import Link from 'next/link';
import { motion } from 'motion/react';
import { ArrowRight, CalendarDays, GraduationCap, Search, X } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { useLessons } from '@/client/hooks';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { useApp } from '@/components/student/app-provider';
import { HomeworkStatus } from '@/components/student/homework-status';
import { PageHeader } from '@/components/student/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/student/states';
import { useLessonNumbers } from '@/components/student/use-lesson-numbers';
import { useAssignments } from '@/client/hooks';
import { formatDate } from '@/lib/format';

export default function LessonsPage() {
  const { t, dateLocale } = useApp();
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = useDeferredValue(q.trim());
  const lessons = useLessons({ limit: 100, ...(query && { q: query }), ...(from && { from }), ...(to && { to }) });
  const numbers = useLessonNumbers();
  const assignments = useAssignments();
  const hasFilters = Boolean(q || from || to);

  return (
    <div>
      <PageHeader title={t('lessons.title')} />
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('lessons.search')} aria-label={t('lessons.search')} className="pl-11" />
      </div>
      <div className="mb-5 flex items-end gap-2">
        <div className="flex-1">
          <Label htmlFor="from" className="mb-1 text-xs">{t('lessons.from')}</Label>
          <Input id="from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-11" />
        </div>
        <div className="flex-1">
          <Label htmlFor="to" className="mb-1 text-xs">{t('lessons.to')}</Label>
          <Input id="to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-11" />
        </div>
        {hasFilters && (
          <button
            type="button"
            aria-label={t('lessons.clear')}
            onClick={() => {
              setQ('');
              setFrom('');
              setTo('');
            }}
            className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted text-muted-foreground hover:text-foreground"
          >
            <X className="size-5" />
          </button>
        )}
      </div>

      {lessons.isPending ? (
        <ListSkeleton rows={4} height="h-32" />
      ) : lessons.isError ? (
        <ErrorState error={lessons.error} onRetry={() => void lessons.refetch()} />
      ) : lessons.data.length === 0 ? (
        <EmptyState icon={GraduationCap} title={t('lessons.empty')} />
      ) : (
        <ul className="space-y-3">
          {lessons.data.map((l, i) => {
            const firstId = l.assignmentIds?.[0] ?? l.assignmentId;
            const hw = firstId ? assignments.data?.find((a) => a.id === firstId) : undefined;
            return (
              <motion.li key={l.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 6) * 0.04 }}>
                <Link href={`/learn/lessons/${l.id}`} className="block" data-testid="lesson-card">
                  <Card className="p-5 transition-colors hover:bg-muted/40">
                    <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase">
                      <span>{t('lessons.lesson', { n: numbers.get(l.id) ?? '' })}</span>
                      <span aria-hidden>·</span>
                      <CalendarDays className="size-3.5" />
                      <span>{formatDate(l.content.date, dateLocale)}</span>
                    </div>
                    <h2 className="mt-1.5 text-lg font-semibold tracking-tight">{l.content.title}</h2>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Badge>{t('common.newWords', { n: l.wordIds.length })}</Badge>
                      {l.content.terms[0]?.topic && <Badge variant="muted">{l.content.terms[0].topic}</Badge>}
                      {hw && <HomeworkStatus assignment={hw} />}
                    </div>
                    <div className="mt-4 flex items-center gap-1 text-sm font-semibold text-primary">
                      {t('lessons.view')} <ArrowRight className="size-4" />
                    </div>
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
