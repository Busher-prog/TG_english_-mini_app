'use client';

import { useParams } from 'next/navigation';
import { useTeacherLesson } from '@/client/teacher-hooks';
import { Failed, Loading, PageTitle } from '@/components/teacher/common';
import { LessonEditor } from '@/components/teacher/lesson-editor';

export default function LessonPage() {
  const { id } = useParams<{ id: string }>();
  const lesson = useTeacherLesson(id);
  return (
    <>
      <PageTitle title={lesson.data?.draft.content.title || 'Lesson'} back={{ href: '/admin/lessons', label: 'Lessons' }} />
      {lesson.isPending ? <Loading rows={5} height="h-24" /> : lesson.isError ? <Failed error={lesson.error} onRetry={() => void lesson.refetch()} /> : <LessonEditor key={lesson.data.id} editor={lesson.data} initial={lesson.data.draft} />}
    </>
  );
}
