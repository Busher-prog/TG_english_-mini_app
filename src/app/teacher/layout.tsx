import type { Metadata } from 'next';
import { CabinetRoot } from '@/components/cabinet/root';
import { supabasePublicKey, supabaseUrl } from '@/server/auth';

// Read the Supabase settings at request time, not at build time.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Lumy Teacher', description: 'Lumy Teacher: кабинет преподавателя' };

/** Lumy Teacher: the real cabinet (Supabase sign-in, PostgreSQL). /admin stays the demo. */
export default function TeacherLayout({ children }: { children: React.ReactNode }) {
  const url = supabaseUrl();
  const key = supabasePublicKey();
  // Only the public address and the publishable (anon) key reach the browser.
  return <CabinetRoot supabase={url && key ? { url, key } : null}>{children}</CabinetRoot>;
}
