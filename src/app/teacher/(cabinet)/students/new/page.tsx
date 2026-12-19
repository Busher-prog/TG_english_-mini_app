'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTeacherWrite } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { ProfileForm, emptyProfile } from '@/components/cabinet/profile-form';
import { BASE } from '@/components/cabinet/shell';
import { useErrorText } from '@/components/cabinet/ui';
import { PageTitle, Panel } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';

export default function NewStudentPage() {
  const { t } = useCabinet();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useTeacherWrite('post_teacher_students');
  const [initial] = useState(emptyProfile);

  return (
    <>
      <PageTitle title={t('new.title')} subtitle={t('new.subtitle')} back={{ href: `${BASE}/students`, label: t('nav.students') }} />
      <Panel className="max-w-3xl">
        <ProfileForm
          initial={initial}
          submitLabel={t('students.add')}
          busy={create.isPending}
          onSubmit={(profile) =>
            create.mutate(
              { body: profile },
              {
                onSuccess: (s) => {
                  toast(t('new.created'));
                  router.push(`${BASE}/students/${s.id}`);
                },
                onError: (e) => toast(errorText(e), 'error'),
              },
            )
          }
        />
      </Panel>
    </>
  );
}
