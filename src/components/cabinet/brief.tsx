'use client';

import { CalendarClock, ClipboardList, Lock, MessageCircleQuestion, Repeat2, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useBrief } from '@/client/teacher-hooks';
import type { CalendarEvent } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, Loading, Panel } from '@/components/teacher/common';
import { EventDialog, EventStatusBadge, NewEventDialog } from './event-dialogs';
import { useCabinet, type CabinetKey } from './i18n';
import { BASE } from './shell';
import { CabinetFailed, useFormat } from './ui';
import { WorkStatusBadge } from './work-ui';

/**
 * «Перед уроком» (TEACHER_SPEC §4): what changed since the last lesson that took place, so the
 * teacher can prepare in a minute. Teacher only: the private note never leaves the cabinet.
 */
export function BriefTab({ studentId }: { studentId: string }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const brief = useBrief(studentId);
  const [creating, setCreating] = useState<Date | null>(null);
  const [open, setOpen] = useState<CalendarEvent | null>(null);
  const [now] = useState(() => Date.now());

  if (brief.isPending) return <Loading rows={3} height="h-24" />;
  if (brief.isError) return <CabinetFailed error={brief.error} onRetry={() => void brief.refetch()} />;
  const b = brief.data;
  const words = b.words.map((w) => w.en);
  const reviewHref =
    `${BASE}/assignments/new?` +
    new URLSearchParams({ studentId, title: t('brief.reviewTitle'), instructions: words.length ? t('brief.reviewText', { words: words.join(', ') }) : '' }).toString();
  const nextSlot = () => {
    const d = new Date(now);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d;
  };

  return (
    <div className="space-y-5" data-testid="brief">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4">
        <CalendarClock className="size-5 text-primary" />
        <div className="mr-auto min-w-0">
          <p className="text-xs text-muted-foreground">{t('brief.next')}</p>
          {b.nextEvent ? (
            <button type="button" className="text-left font-medium hover:underline" onClick={() => setOpen(b.nextEvent!)}>
              {fmt.dateTime(b.nextEvent.startsAt)} · {b.nextEvent.title}
            </button>
          ) : (
            <p className="font-medium">{t('brief.noNext')}</p>
          )}
        </div>
        {b.nextEvent ? <EventStatusBadge event={b.nextEvent} /> : (
          <Button size="sm" variant="outline" onClick={() => setCreating(nextSlot())}>
            {t('brief.plan')}
          </Button>
        )}
        <Button asChild size="sm" data-testid="brief-review">
          <Link href={reviewHref}>
            <Repeat2 className="size-4" /> {t('brief.review')}
          </Link>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {b.since ? t('brief.since', { date: fmt.dateTime(b.since) }) : t('brief.sinceNever')} · {t('brief.practice', { n: b.practiceDays })}
      </p>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title={t('brief.open')} action={b.submitted ? <Link href={`${BASE}/assignments?tab=review`} className="text-xs font-medium text-primary hover:underline">{t('brief.submitted', { n: b.submitted })}</Link> : undefined}>
          {b.open.length === 0 ? (
            <Empty icon={ClipboardList} title={t('brief.openNone')} />
          ) : (
            <ul className="space-y-2 text-sm">
              {b.open.slice(0, 8).map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2">
                  <span className="mr-auto font-medium">{a.task.title}</span>
                  {a.task.dueAt && <span className="text-xs text-muted-foreground">{fmt.date(a.task.dueAt)}</span>}
                  <WorkStatusBadge status={a.status ?? 'assigned'} overdue={Boolean(a.task.dueAt && new Date(a.task.dueAt).getTime() < now)} />
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={t('brief.words')}>
          {b.words.length === 0 ? (
            <Empty icon={Sparkles} title={t('brief.wordsNone')} />
          ) : (
            <ul className="space-y-2 text-sm" data-testid="brief-words">
              {b.words.map((w) => (
                <li key={w.wordId} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{w.en}</span>
                  <span className="mr-auto text-muted-foreground">{w.translation}</span>
                  <Badge variant={w.reason === 'check' ? 'warning' : w.reason === 'mistakes' ? 'danger' : 'muted'}>{t(`brief.reason.${w.reason}` as CabinetKey)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={t('brief.questions')}>
          {b.questions.length === 0 ? (
            <Empty icon={MessageCircleQuestion} title={t('brief.questionsNone')} />
          ) : (
            <ul className="space-y-2 text-sm">
              {b.questions.map((q) => (
                <li key={q.id}>
                  <Link href={`${BASE}/messages?thread=${q.id}`} className="block truncate hover:underline">
                    {q.contextTitle ? <span className="text-muted-foreground">{q.contextTitle}: </span> : null}
                    {q.messages.findLast((m) => m.author === 'student')?.payload.text ?? ''}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={t('brief.note')} action={<Lock className="size-4 text-muted-foreground" />}>
          {b.note ? (
            <p className="text-sm whitespace-pre-wrap">{b.note}</p>
          ) : (
            <Link href="?tab=notes" className="text-sm text-primary hover:underline">
              {t('profile.tab.notes')}
            </Link>
          )}
        </Panel>
      </div>

      <NewEventDialog start={creating} onClose={() => setCreating(null)} />
      <EventDialog event={open} onClose={() => setOpen(null)} />
    </div>
  );
}
