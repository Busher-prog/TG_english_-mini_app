'use client';

import { useParams } from 'next/navigation';
import { useTeacherLesson } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { LessonEditor } from '@/components/cabinet/lesson-editor';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed } from '@/components/cabinet/ui';
import { Loading, PageTitle } from '@/components/teacher/common';

export default function LessonPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useCabinet();
  const lesson = useTeacherLesson(id);
  if (lesson.isPending) return <Loading rows={4} height="h-24" />;
  if (lesson.isError) return <CabinetFailed error={lesson.error} onRetry={() => void lesson.refetch()} />;
  return (
    <>
      <PageTitle back={{ href: `${BASE}/lessons`, label: t('nav.lessons') }} title={lesson.data.draft.content.title || t('lesson.untitled')} />
      {/* The editor keeps its own copy after the first load: refreshes must not reset typing. */}
      <LessonEditor key={lesson.data.id} initial={lesson.data} />
    </>
  );
}
