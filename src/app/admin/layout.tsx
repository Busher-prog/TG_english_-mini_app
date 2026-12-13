'use client';

import { TeacherProvider } from '@/components/teacher/provider';
import { TeacherShell } from '@/components/teacher/shell';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <TeacherProvider>
      <TeacherShell>{children}</TeacherShell>
    </TeacherProvider>
  );
}
