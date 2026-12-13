'use client';

import { useSearchParams } from 'next/navigation';
import type { Draft } from '@/client/types';
import { Loading, PageTitle, TZ, useIsClient } from '@/components/teacher/common';
import { blankContent, LessonEditor, NEW_LESSON_KEY } from '@/components/teacher/lesson-editor';
import { localDate } from '@/domain/time';

function readStart(fromAi: boolean): { draft: Draft; notes?: string } {
  try {
    const raw = fromAi ? sessionStorage.getItem(NEW_LESSON_KEY) : null;
    if (raw) return JSON.parse(raw) as { draft: Draft; notes?: string };
  } catch {
    /* fall through to a blank lesson */
  }
  return { draft: { studentIds: [], content: blankContent(localDate(new Date(), TZ)) } };
}

/** A new, unsaved lesson: blank, or prepared by the AI assistant (passed through sessionStorage). */
export default function NewLessonPage() {
  const client = useIsClient();
  return (
    <>
      <PageTitle title="New lesson" subtitle="Nothing is visible to students until you publish." back={{ href: '/admin/lessons', label: 'Lessons' }} />
      {client ? <Editor /> : <Loading rows={4} height="h-24" />}
    </>
  );
}

function Editor() {
  const start = readStart(useSearchParams().get('from') === 'ai');
  return <LessonEditor initial={start.draft} {...(start.notes ? { initialNotes: start.notes } : {})} />;
}
