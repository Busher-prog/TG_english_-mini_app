'use client';

import { BookOpen, ClipboardCheck, Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useTeacherAssignments, useTeacherLessons } from '@/client/teacher-hooks';
import { Empty, Loading, td, th } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useCabinet } from './i18n';
import { LessonBadge } from './lesson-editor';
import { BASE } from './shell';
import { CabinetFailed, useFormat } from './ui';
import { ReviewDialog } from './work-review';
import { WorkKindIcon, WorkStatusBadge } from './work-ui';

export function StudentLessonsTab({ studentId }: { studentId: string }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const lessons = useTeacherLessons({ studentId });
  if (lessons.isPending) return <Loading rows={3} />;
  if (lessons.isError) return <CabinetFailed error={lessons.error} onRetry={() => void lessons.refetch()} />;
  if (!lessons.data.length) return <Empty icon={BookOpen} title={t('lesson.empty')} hint={t('lesson.emptyHint')} />;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full text-sm" data-testid="student-lessons">
        <tbody className="divide-y divide-border">
          {lessons.data.map((l) => (
            <tr key={l.id} className="hover:bg-muted/40">
              <td className={cn(td, 'w-36 text-muted-foreground')}>{fmt.date(l.draft.content.date)}</td>
              <td className={td}>
                <Link href={`${BASE}/lessons/${l.id}`} className="font-medium hover:underline">
                  {l.draft.content.title || t('lesson.untitled')}
                </Link>
              </td>
              <td className={cn(td, 'text-right')}>
                <LessonBadge lesson={l} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StudentAssignmentsTab({ studentId, name }: { studentId: string; name: string }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const rows = useTeacherAssignments({ studentId });
  const [open, setOpen] = useState<string | null>(null);
  if (rows.isPending) return <Loading rows={3} />;
  if (rows.isError) return <CabinetFailed error={rows.error} onRetry={() => void rows.refetch()} />;
  const add = (
    <Button asChild size="sm">
      <Link href={`${BASE}/assignments/new`}>
        <Plus className="size-4" /> {t('work.new')}
      </Link>
    </Button>
  );
  if (!rows.data.length) return <Empty icon={ClipboardCheck} title={t('work.empty.active')} action={add} />;
  const current = rows.data.find((a) => a.id === open) ?? null;
  return (
    <>
      <div className="overflow-x-auto rounded-2xl border border-border bg-card">
        <table className="w-full min-w-[600px] text-sm" data-testid="student-assignments">
          <thead className="border-b border-border">
            <tr>
              <th className={th}>{t('work.col.title')}</th>
              <th className={th}>{t('col.status')}</th>
              <th className={th}>{t('work.col.due')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.data.map((a) => (
              <tr key={a.id} className="hover:bg-muted/40">
                <td className={td}>
                  <Link href={a.workId ? `${BASE}/assignments/${a.workId}` : '#'} className="flex items-center gap-2 font-medium hover:underline">
                    {a.kind && <WorkKindIcon kind={a.kind} />}
                    {a.task.title}
                  </Link>
                </td>
                <td className={td}>{a.status && <WorkStatusBadge status={a.status} overdue={a.overdue} />}</td>
                <td className={cn(td, 'text-muted-foreground')}>{a.task.dueAt ? fmt.date(a.task.dueAt) : '—'}</td>
                <td className={cn(td, 'text-right')}>
                  {a.submissions.length > 0 && (
                    <Button size="sm" variant={a.state === 'submitted' ? 'default' : 'ghost'} onClick={() => setOpen(a.id)}>
                      {a.state === 'submitted' ? t('review.open') : t('review.history')}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ReviewDialog assignment={current} studentName={name} onClose={() => setOpen(null)} />
    </>
  );
}
