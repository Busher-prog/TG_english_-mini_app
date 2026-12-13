'use client';

import { useRouter } from 'next/navigation';
import { useTeacherWrite } from '@/client/teacher-hooks';
import { useToast } from '@/components/student/toast';
import { errorText, PageTitle, Panel } from '@/components/teacher/common';
import { EMPTY_PROFILE, StudentForm } from '@/components/teacher/student-form';

export default function NewStudentPage() {
  const router = useRouter();
  const toast = useToast();
  const create = useTeacherWrite('post_teacher_students');
  const saveNotes = useTeacherWrite('put_teacher_students_id_notes');

  return (
    <>
      <PageTitle title="New student" subtitle="After saving you get a one-time Telegram invite link." back={{ href: '/admin/students', label: 'Students' }} />
      <Panel>
        <StudentForm
          initial={EMPTY_PROFILE}
          withNotes
          submitLabel="Create student"
          busy={create.isPending}
          onSubmit={async (profile, notes) => {
            try {
              const s = await create.mutateAsync({ body: profile });
              if (notes.trim()) await saveNotes.mutateAsync({ path: { id: s.id }, body: { text: notes } });
              toast(`${s.profile.firstName} added`);
              router.push(`/admin/students/${s.id}?tab=settings&invite=1`);
            } catch (e) {
              toast(errorText(e), 'error');
            }
          }}
        />
      </Panel>
    </>
  );
}
