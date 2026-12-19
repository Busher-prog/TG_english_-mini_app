'use client';

import { configureSupabase, type SupabasePublicConfig } from '@/lib/supabase-browser';
import { TeacherProvider } from '@/components/teacher/provider';
import { CabinetI18n } from './i18n';

export function CabinetRoot({ supabase, children }: { supabase: SupabasePublicConfig | null; children: React.ReactNode }) {
  // During render, before any child: the sign-in form sees the configuration on its first render.
  configureSupabase(supabase);
  return (
    <TeacherProvider mode="live">
      <CabinetI18n>{children}</CabinetI18n>
    </TeacherProvider>
  );
}
