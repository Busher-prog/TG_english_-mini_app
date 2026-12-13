'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { motion } from 'motion/react';
import { CalendarClock, CheckCircle2, Clock, GraduationCap, Loader2, MessageSquareText, Send } from 'lucide-react';
import { useState } from 'react';
import { payload } from '@/client';
import { useAssignments, useSubmitHomework } from '@/client/hooks';
import type { Submission } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { useApp } from '@/components/student/app-provider';
import { AskTeacherButton } from '@/components/student/ask-sheet';
import { Attachments, FilePicker, type PickedFile } from '@/components/student/attachments';
import { HomeworkStatus } from '@/components/student/homework-status';
import { PageHeader, SectionTitle } from '@/components/student/page-header';
import { ErrorState, ListSkeleton } from '@/components/student/states';
import { useToast } from '@/components/student/toast';
import { useLessonNumbers } from '@/components/student/use-lesson-numbers';
import { formatDateTime, formatInstantDate } from '@/lib/format';
import { haptic } from '@/lib/telegram';
import { cn } from '@/lib/utils';

export default function HomeworkPage() {
  const { id } = useParams<{ id: string }>();
  const { t, dateLocale, timeZone } = useApp();
  const list = useAssignments();
  const numbers = useLessonNumbers();

  if (list.isPending) return <ListSkeleton rows={3} height="h-32" />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const a = list.data.find((x) => x.id === id);
  if (!a) return <ErrorState error={new Error(t('hw.empty'))} />;

  const canSubmit = a.state === 'todo' || a.state === 'returned';
  const history = [...a.submissions].reverse();
  const lessonNo = a.lessonId ? numbers.get(a.lessonId) : undefined;

  return (
    <div className="space-y-7">
      <PageHeader back="/learn/homework" title={a.task.title} className="mb-0" />

      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <HomeworkStatus assignment={a} />
          <span className={cn('flex items-center gap-1.5 text-sm', a.overdue ? 'font-semibold text-danger' : 'text-muted-foreground')}>
            <CalendarClock className="size-4" />
            {a.task.dueAt ? t('hw.due', { date: formatInstantDate(a.task.dueAt, dateLocale, timeZone, { day: 'numeric', month: 'long' }) }) : t('hw.noDue')}
          </span>
        </div>
        <p className="text-[15px] leading-relaxed whitespace-pre-line">{a.task.description}</p>
        <Attachments fileIds={a.task.fileIds} />
        {a.lessonId && (
          <Link href={`/learn/lessons/${a.lessonId}`} className="mt-4 flex items-center gap-2 text-sm font-semibold text-primary">
            <GraduationCap className="size-4" />
            {lessonNo ? t('lessons.lesson', { n: lessonNo }) : t('hw.lesson')}
          </Link>
        )}
      </Card>

      {canSubmit && <SubmitForm id={a.id} returned={a.state === 'returned'} />}

      {history.length > 0 && (
        <section>
          <SectionTitle>{t('hw.history')}</SectionTitle>
          <ul className="space-y-3">
            {history.map((s) => (
              <SubmissionCard key={s.id} s={s} />
            ))}
          </ul>
        </section>
      )}

      <AskTeacherButton context={{ kind: 'assignment', id: a.id }} contextLabel={a.task.title} category="homework" label={t('hw.ask')} />
    </div>
  );
}

function SubmitForm({ id, returned }: { id: string; returned: boolean }) {
  const { t } = useApp();
  const toast = useToast();
  const submit = useSubmitHomework();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const canSend = (text.trim() || files.length > 0) && !submit.isPending;

  return (
    <section>
      <SectionTitle>{t('hw.yourAnswer')}</SectionTitle>
      <Card className="space-y-3 p-4">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t('hw.answerPlaceholder')} aria-label={t('hw.yourAnswer')} className="min-h-36" data-testid="hw-text" />
        <FilePicker files={files} onChange={setFiles} disabled={submit.isPending} />
        <p className="text-xs text-muted-foreground">{t('hw.voiceHint')}</p>
        <Button
          size="lg"
          className="w-full"
          disabled={!canSend}
          data-testid="hw-submit"
          onClick={() =>
            submit.mutate(
              { id, payload: payload(text, files.map((f) => f.id)) },
              {
                onSuccess: () => {
                  haptic.success();
                  toast(t('hw.sent'));
                  setText('');
                  setFiles([]);
                },
                onError: (e) => toast(e.message, 'error'),
              },
            )
          }
        >
          {submit.isPending ? <Loader2 className="animate-spin" /> : <Send />}
          {returned ? t('hw.resubmit') : t('hw.submit')}
        </Button>
      </Card>
    </section>
  );
}

function SubmissionCard({ s }: { s: Submission }) {
  const { t, dateLocale, timeZone } = useApp();
  return (
    <motion.li initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <Card className="p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{t('hw.attempt', { n: s.attempt })}</span>
          <span className="text-xs text-muted-foreground">{formatDateTime(s.submittedAt, dateLocale, timeZone)}</span>
        </div>
        {s.payload.text && <p className="text-[15px] whitespace-pre-line">{s.payload.text}</p>}
        <Attachments fileIds={s.payload.fileIds} />
        {s.review ? (
          <div className={cn('mt-3 rounded-2xl p-3.5', s.review.decision === 'checked' ? 'bg-success-soft' : 'bg-warning-soft')}>
            <div className="flex flex-wrap items-center gap-2">
              {s.review.decision === 'checked' ? (
                <Badge variant="success">
                  <CheckCircle2 className="size-3.5" /> {t('hw.checked')}
                </Badge>
              ) : (
                <Badge variant="warning">{t('hw.returned')}</Badge>
              )}
              {s.review.grade && <span className="text-sm font-bold">{t('hw.grade', { grade: s.review.grade })}</span>}
            </div>
            {s.review.comment && (
              <div className="mt-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground uppercase">
                  <MessageSquareText className="size-3.5" /> {t('hw.teacherComment')}
                </p>
                <p className="mt-1 text-[15px] whitespace-pre-line">{s.review.comment}</p>
              </div>
            )}
          </div>
        ) : (
          <p className="mt-3 flex items-center gap-1.5 text-sm text-info">
            <Clock className="size-4" /> {t('hw.waiting')}
          </p>
        )}
      </Card>
    </motion.li>
  );
}
