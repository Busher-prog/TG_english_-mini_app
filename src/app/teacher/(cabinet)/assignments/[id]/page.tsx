'use client';

import { Copy, Pencil, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useTeacherAssignments, useTeacherWrite, useWork } from '@/client/teacher-hooks';
import type { Work } from '@/client/types';
import { Attachments, FilePicker } from '@/components/cabinet/attachments';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { ReviewDialog } from '@/components/cabinet/work-review';
import { WorkKindIcon, WorkStatusBadge } from '@/components/cabinet/work-ui';
import { useToast } from '@/components/student/toast';
import { Field, Loading, PageTitle, Panel, TextArea, TextInput, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export default function WorkPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const work = useWork(id);
  const rows = useTeacherAssignments({ workId: id }, Boolean(work.data));
  const revoke = useTeacherWrite('delete_teacher_works_id');
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);

  if (work.isPending) return <Loading rows={4} height="h-20" />;
  if (work.isError) return <CabinetFailed error={work.error} onRetry={() => void work.refetch()} />;
  const w = work.data;
  const current = rows.data?.find((a) => a.id === reviewing) ?? null;
  const nameOf = (assignmentId: string) => w.students.find((s) => s.assignmentId === assignmentId)?.name ?? '';
  const deckKind = w.kind === 'cards' || w.kind === 'test';

  return (
    <>
      <PageTitle
        back={{ href: `${BASE}/assignments`, label: t('nav.assignments') }}
        title={
          <span className="flex items-center gap-2">
            <WorkKindIcon kind={w.kind} className="size-5" />
            {w.title}
          </span>
        }
        subtitle={[
          t(`work.kind.${w.kind}` as CabinetKey),
          w.deckTitle,
          w.kind === 'test' ? t('work.passShort', { n: w.passPercent ?? 80 }) : null,
          w.dueAt ? t('deck.until', { date: fmt.date(w.dueAt) }) : null,
          w.opensAt ? t('work.opensOn', { date: fmt.dateTime(w.opensAt) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`${BASE}/assignments/new?from=${w.id}`}>
                <Copy className="size-4" /> {w.template ? t('work.use') : t('work.duplicate')}
              </Link>
            </Button>
            {!w.revokedAt && (
              <Button
                variant="ghost"
                size="sm"
                className="text-danger"
                disabled={revoke.isPending}
                data-testid="work-revoke"
                onClick={() => {
                  if (!window.confirm(w.template ? t('work.deleteTemplateConfirm') : t('work.revokeConfirm'))) return;
                  revoke.mutate({ path: { id: w.id } }, { onSuccess: () => toast(t('work.revoked')), onError: (e) => toast(errorText(e), 'error') });
                }}
              >
                <Undo2 className="size-4" /> {w.template ? t('common.delete') : t('work.revoke')}
              </Button>
            )}
          </div>
        }
      />
      {w.revokedAt && <p className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">{t('work.revokedAt', { date: fmt.dateTime(w.revokedAt) })}</p>}

      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Panel title={t('work.students', { n: w.students.length })} bodyClassName="p-0">
          {w.students.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">{w.template ? t('work.templateNote') : '—'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-sm" data-testid="work-students">
                <thead className="border-b border-border">
                  <tr>
                    <th className={th}>{t('col.student')}</th>
                    <th className={th}>{t('col.status')}</th>
                    <th className={th}>{deckKind ? t('deck.col.progress') : t('work.col.attempts')}</th>
                    <th className={th}>{t('work.col.when')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {w.students.map((s) => (
                    <tr key={s.studentId} data-testid={`work-row-${s.name}`}>
                      <td className={td}>
                        <Link href={`${BASE}/students/${s.studentId}?tab=assignments`} className="font-medium hover:underline">
                          {s.name}
                        </Link>
                      </td>
                      <td className={td}>
                        <WorkStatusBadge status={s.status} overdue={s.overdue} />
                      </td>
                      <td className={cn(td, 'tabular-nums')}>
                        {deckKind ? `${s.practiced ?? 0} / ${s.total ?? 0}${s.bestScore !== undefined ? ` · ${s.bestScore}%` : ''}` : s.attempts || '—'}
                      </td>
                      <td className={cn(td, 'text-xs text-muted-foreground')}>
                        {s.submittedAt ? t('work.submittedAt', { date: fmt.dateTime(s.submittedAt) }) : s.openedAt ? t('work.openedAt', { date: fmt.dateTime(s.openedAt) }) : '—'}
                      </td>
                      <td className={cn(td, 'text-right')}>
                        {!deckKind && s.attempts > 0 && (
                          <Button size="sm" variant={s.status === 'submitted' ? 'default' : 'ghost'} onClick={() => setReviewing(s.assignmentId)} data-testid={`work-review-${s.name}`}>
                            {s.status === 'submitted' ? t('review.open') : t('review.history')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel
          title={t('work.taskText')}
          action={
            !w.revokedAt && !editing ? (
              <Button variant="ghost" size="sm" onClick={() => setEditing(true)} data-testid="work-edit">
                <Pencil className="size-4" /> {t('common.edit')}
              </Button>
            ) : undefined
          }
        >
          {editing ? (
            <EditWork work={w} onDone={() => setEditing(false)} />
          ) : (
            <div className="space-y-2">
              {w.lessonTitle && (
                <p className="text-sm">
                  {t('work.lesson')}:{' '}
                  <Link href={`${BASE}/lessons/${w.lessonId}`} className="text-primary hover:underline">
                    {w.lessonTitle}
                  </Link>
                </p>
              )}
              {w.instructions ? <p className="text-sm whitespace-pre-wrap">{w.instructions}</p> : <p className="text-sm text-muted-foreground">—</p>}
              <Attachments fileIds={w.fileIds} />
              {w.toReview > 0 && <Badge variant="warning">{t('work.toReview', { n: w.toReview })}</Badge>}
            </div>
          )}
        </Panel>
      </div>
      <ReviewDialog assignment={current} studentName={current ? nameOf(current.id) : ''} onClose={() => setReviewing(null)} />
    </>
  );
}

/** Text, materials and the due date change for every student; kind, set and recipients stay. */
function EditWork({ work: w, onDone }: { work: Work; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const update = useTeacherWrite('put_teacher_works_id');
  const [title, setTitle] = useState(w.title);
  const [instructions, setInstructions] = useState(w.instructions);
  const [fileIds, setFileIds] = useState(w.fileIds);
  const [due, setDue] = useState(w.dueAt ? new Date(w.dueAt).toLocaleDateString('sv-SE') : '');
  const save = () => {
    const dueAt = due ? new Date(`${due}T23:59:00`).toISOString() : undefined;
    update.mutate(
      { path: { id: w.id }, body: { title, instructions, fileIds, ...(dueAt ? { dueAt } : {}) } },
      {
        onSuccess: () => {
          toast(t('common.saved'));
          onDone();
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };
  return (
    <div className="space-y-3">
      <Field label={t('work.title')} htmlFor="edit-title">
        <TextInput id="edit-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t('work.instructions')} htmlFor="edit-text">
        <TextArea id="edit-text" value={instructions} maxLength={5000} onChange={(e) => setInstructions(e.target.value)} className="min-h-28" />
      </Field>
      <FilePicker fileIds={fileIds} onChange={setFileIds} />
      {!w.template && (
        <Field label={t('work.due')} htmlFor="edit-due">
          <TextInput id="edit-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      )}
      <p className="text-xs text-muted-foreground">{t('work.editHint')}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" disabled={update.isPending || !title.trim()} onClick={save}>
          {t('common.save')}
        </Button>
      </div>
    </div>
  );
}
