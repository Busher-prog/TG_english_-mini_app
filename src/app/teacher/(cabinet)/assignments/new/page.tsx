'use client';

import { useSearchParams } from 'next/navigation';
import { useTeacherLesson, useWork } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed } from '@/components/cabinet/ui';
import { WorkBuilder, emptyStart, type BuilderStart } from '@/components/cabinet/work-builder';
import { Loading, PageTitle } from '@/components/teacher/common';

/**
 * ?from=<work> duplicates an assignment or uses a template; ?lessonId= links it to a lesson and its students;
 * ?studentId=&title=&instructions= prefill a review from «Перед уроком».
 */
export default function NewWorkPage() {
  const { t } = useCabinet();
  const params = useSearchParams();
  const from = params.get('from') ?? '';
  const lessonId = params.get('lessonId') ?? '';
  const source = useWork(from, Boolean(from));
  const lesson = useTeacherLesson(lessonId);
  const waiting = (from && source.isPending) || (lessonId && lesson.isPending);
  const failed = from ? source.error : lessonId ? lesson.error : null;

  let start: BuilderStart = emptyStart();
  if (source.data) {
    const w = source.data;
    start = {
      ...start,
      kind: w.kind,
      title: w.title,
      instructions: w.instructions,
      fileIds: w.fileIds,
      deckId: w.deckId ?? '',
      passPercent: w.passPercent ?? 80,
      lessonId: w.lessonId ?? '',
      studentIds: w.template ? [] : w.groupIds.length ? [] : w.students.map((s) => s.studentId),
      groupIds: w.template ? [] : w.groupIds,
    };
  }
  const studentId = params.get('studentId');
  if (!source.data && studentId) start = { ...start, studentIds: [studentId], title: (params.get('title') ?? '').slice(0, 200), instructions: (params.get('instructions') ?? '').slice(0, 4000) };
  if (lessonId && lesson.data) start = { ...start, lessonId, studentIds: start.studentIds.length ? start.studentIds : lesson.data.draft.studentIds };

  return (
    <>
      <PageTitle back={{ href: `${BASE}/assignments`, label: t('nav.assignments') }} title={source.data ? (source.data.template ? t('work.fromTemplate') : t('work.duplicateTitle')) : t('work.new')} />
      {waiting ? <Loading rows={3} height="h-24" /> : failed ? <CabinetFailed error={failed} /> : <WorkBuilder key={`${from}:${lessonId}:${studentId ?? ''}`} start={start} />}
    </>
  );
}
