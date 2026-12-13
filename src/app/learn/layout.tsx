'use client';

import { AppProvider } from '@/components/student/app-provider';
import { StudentShell } from '@/components/student/shell';
import { ToastProvider } from '@/components/student/toast';

export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <ToastProvider>
        <StudentShell>{children}</StudentShell>
      </ToastProvider>
    </AppProvider>
  );
}
