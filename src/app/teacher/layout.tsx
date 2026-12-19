'use client';

import { CabinetI18n } from '@/components/cabinet/i18n';
import { TeacherProvider } from '@/components/teacher/provider';

/** Lumi Teacher: the real cabinet (Supabase sign-in, PostgreSQL). /admin stays the demo. */
export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  return (
    <TeacherProvider mode="live">
      <CabinetI18n>{children}</CabinetI18n>
    </TeacherProvider>
  );
}
