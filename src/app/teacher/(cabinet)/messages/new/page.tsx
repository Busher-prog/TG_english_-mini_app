'use client';

import { useSearchParams } from 'next/navigation';
import { useScheduled } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { ReminderForm } from '@/components/cabinet/messages/reminder-form';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useInBrowser } from '@/components/cabinet/ui';
import { Loading, PageTitle } from '@/components/teacher/common';

/** «Создать напоминание»: ?kind=payment&student=<id> fills the form from a finance row; ?edit=<id> changes a planned message. */
export default function NewReminderPage() {
  const { t } = useCabinet();
  const params = useSearchParams();
  const inBrowser = useInBrowser();
  const editId = params.get('edit');
  const scheduled = useScheduled();
  const kind = params.get('kind') === 'payment' ? 'payment' : 'general';
  const student = params.get('student');
  if (!inBrowser || (editId && scheduled.isPending)) return <Loading rows={4} height="h-24" />;
  if (editId && scheduled.isError) return <CabinetFailed error={scheduled.error} onRetry={() => void scheduled.refetch()} />;
  const edit = editId ? scheduled.data?.find((m) => m.id === editId && m.status === 'active') : undefined;
  return (
    <>
      <PageTitle title={t(edit ? 'rf.editTitle' : 'rf.title')} subtitle={t('rf.subtitle')} back={{ href: `${BASE}/messages`, label: t('nav.messages') }} />
      <ReminderForm key={edit?.id ?? 'new'} initial={{ kind, ...(student ? { studentIds: [student] } : {}), ...(edit ? { edit } : {}) }} />
    </>
  );
}
