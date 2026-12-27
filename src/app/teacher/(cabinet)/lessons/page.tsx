'use client';

import { BookOpen, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useStudents, useTeacherLessons, useTeacherWrite } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { LessonBadge } from '@/components/cabinet/lesson-editor';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { MaterialsTabs } from '@/components/cabinet/materials-tabs';
import { Empty, Loading, PageTitle, TextInput, fullName, td, th } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';

/** Lesson notes (TEACHER_SPEC §7): a draft saves itself, students see it after «Опубликовать». */
export default function LessonsPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const [q, setQ] = useState('');
  const lessons = useTeacherLessons(q.trim() ? { q: q.trim() } : {});
  const students = useStudents();
  const create = useTeacherWrite('post_teacher_lessons');
  const names = new Map((students.data ?? []).map((s) => [s.id, fullName(s.profile)]));

  const start = () =>
    create.mutate(
      { body: { studentIds: [], content: { title: '', date: new Date().toLocaleDateString('sv-SE'), blocks: [], terms: [], fileIds: [] } } },
      { onSuccess: (l) => router.push(`${BASE}/lessons/${l.id}`), onError: (e) => toast(errorText(e), 'error') },
    );
  const button = (
    <Button size="sm" onClick={start} disabled={create.isPending} data-testid="lesson-new">
      <Plus className="size-4" /> {t('lesson.new')}
    </Button>
  );

  return (
    <>
      <MaterialsTabs />
      <PageTitle title={t('nav.lessons')} subtitle={t('lesson.subtitle')} actions={button} />
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('lesson.search')} aria-label={t('lesson.search')} className="pl-9" />
      </div>
      {lessons.isPending ? (
        <Loading rows={4} height="h-14" />
      ) : lessons.isError ? (
        <CabinetFailed error={lessons.error} onRetry={() => void lessons.refetch()} />
      ) : lessons.data.length === 0 ? (
        <Empty icon={BookOpen} title={q ? t('cards.emptyFilter') : t('lesson.empty')} hint={q ? undefined : t('lesson.emptyHint')} action={q ? undefined : button} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[640px] text-sm" data-testid="lesson-list">
            <thead className="border-b border-border">
              <tr>
                <th className={th}>{t('lesson.col.date')}</th>
                <th className={th}>{t('lesson.col.title')}</th>
                <th className={th}>{t('lesson.col.students')}</th>
                <th className={th}>{t('col.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lessons.data.map((l) => (
                <tr key={l.id} className="hover:bg-muted/40">
                  <td className={td}>{fmt.date(l.draft.content.date)}</td>
                  <td className={td}>
                    <Link href={`${BASE}/lessons/${l.id}`} className="font-medium hover:underline">
                      {l.draft.content.title || t('lesson.untitled')}
                    </Link>
                  </td>
                  <td className={td}>
                    <span className="line-clamp-1 text-muted-foreground">{l.draft.studentIds.map((id) => names.get(id) ?? '…').join(', ') || '—'}</span>
                  </td>
                  <td className={td}>
                    <LessonBadge lesson={l} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
