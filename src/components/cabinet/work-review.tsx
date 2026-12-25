'use client';

import { Check, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTeacherWrite } from '@/client/teacher-hooks';
import type { Assignment } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Field, TextArea, TextInput } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { Attachments } from './attachments';
import { useCabinet } from './i18n';
import { useErrorText, useFormat } from './ui';
import { WorkStatusBadge } from './work-ui';

/**
 * Review (TEACHER_SPEC §7): the task, the answer and earlier attempts side by side; «Принять» or
 * «Вернуть с комментарием». The student gets a short notice without the comment text.
 */
export function ReviewDialog({ assignment, studentName, onClose }: { assignment: Assignment | null; studentName: string; onClose: () => void }) {
  const { t } = useCabinet();
  return (
    <Dialog open={Boolean(assignment)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={assignment ? t('review.title', { name: studentName }) : ''} className="max-w-3xl">
        {assignment && <Review key={assignment.id} a={assignment} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function Review({ a, onDone }: { a: Assignment; onDone: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const review = useTeacherWrite('put_teacher_submissions_id_review');
  const [comment, setComment] = useState('');
  const [grade, setGrade] = useState('');
  const last = a.submissions.at(-1);
  const reviewable = a.state === 'submitted' && last && !last.review;

  const decide = (decision: 'checked' | 'returned') => {
    if (!last) return;
    if (decision === 'returned' && !comment.trim()) return toast(t('review.needComment'), 'error');
    review.mutate(
      { path: { id: last.id }, body: { decision, ...(comment.trim() ? { comment: comment.trim() } : {}), ...(grade.trim() ? { grade: grade.trim() } : {}) } },
      {
        onSuccess: () => {
          toast(decision === 'checked' ? t('review.accepted') : t('review.returned'));
          onDone();
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  return (
    <div className="grid gap-5 md:grid-cols-2">
      <section className="min-w-0 space-y-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('review.task')}</h3>
        <p className="font-medium">{a.task.title}</p>
        {a.task.description && <p className="text-sm whitespace-pre-wrap">{a.task.description}</p>}
        <Attachments fileIds={a.task.fileIds} />
        <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
          {a.status && <WorkStatusBadge status={a.status} overdue={a.overdue} />}
          {a.task.dueAt && <span>{t('deck.until', { date: fmt.date(a.task.dueAt) })}</span>}
        </div>
      </section>
      <section className="min-w-0 space-y-3">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('review.answers')}</h3>
        {a.submissions.length === 0 && <p className="text-sm text-muted-foreground">{t('review.none')}</p>}
        <ol className="space-y-3" data-testid="review-attempts">
          {[...a.submissions].reverse().map((s) => (
            <li key={s.id} className={cn('rounded-xl border p-3', s === last ? 'border-primary/40' : 'border-border opacity-80')}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{t('review.attempt', { n: s.attempt })}</span>
                <span>{fmt.dateTime(s.submittedAt)}</span>
                {s.review && <Badge variant={s.review.decision === 'checked' ? 'success' : 'danger'}>{t(s.review.decision === 'checked' ? 'work.status.accepted' : 'work.status.returned')}</Badge>}
                {s.review?.grade && <Badge variant="muted">{s.review.grade}</Badge>}
              </div>
              {s.payload.text && <p className="text-sm whitespace-pre-wrap">{s.payload.text}</p>}
              <Attachments fileIds={s.payload.fileIds} />
              {s.review?.comment && <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap">{s.review.comment}</p>}
            </li>
          ))}
        </ol>
        {reviewable && (
          <div className="space-y-3 border-t border-border pt-3">
            <Field label={t('review.comment')} htmlFor="review-comment">
              <TextArea id="review-comment" value={comment} maxLength={2000} onChange={(e) => setComment(e.target.value)} className="min-h-24" placeholder={t('review.commentPh')} data-testid="review-comment" />
            </Field>
            <Field label={t('review.grade')} htmlFor="review-grade" className="max-w-40">
              <TextInput id="review-grade" value={grade} maxLength={20} onChange={(e) => setGrade(e.target.value)} />
            </Field>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" size="sm" disabled={review.isPending} onClick={() => decide('returned')} data-testid="review-return">
                <RotateCcw className="size-4" /> {t('review.return')}
              </Button>
              <Button size="sm" disabled={review.isPending} onClick={() => decide('checked')} data-testid="review-accept">
                <Check className="size-4" /> {t('review.accept')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('review.notifyHint')}</p>
          </div>
        )}
      </section>
    </div>
  );
}
