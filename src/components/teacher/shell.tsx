'use client';

import { BookOpen, ClipboardCheck, GraduationCap, LayoutDashboard, Library, MessageSquare, Settings, Smartphone, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense } from 'react';
import { Loading } from './common';
import { API_MODE } from '@/client';
import { useDashboard } from '@/client/teacher-hooks';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { href: '/admin/students', label: 'Students', icon: Users },
  { href: '/admin/lessons', label: 'Lessons', icon: BookOpen },
  { href: '/admin/words', label: 'Vocabulary', icon: Library },
  { href: '/admin/homework', label: 'Homework', icon: ClipboardCheck, badge: 'reviews' as const },
  { href: '/admin/messages', label: 'Messages', icon: MessageSquare, badge: 'unanswered' as const },
  { href: '/admin/ai', label: 'AI Assistant', icon: Sparkles },
  { href: '/admin/settings', label: 'Settings', icon: Settings },
];

export function TeacherShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const dashboard = useDashboard();
  const counts = { reviews: dashboard.data?.pendingReviews ?? 0, unanswered: dashboard.data?.unanswered ?? 0 };

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="sticky top-0 flex h-dvh w-60 shrink-0 flex-col border-r border-border bg-card px-3 py-5 max-md:w-[72px]">
        <Link href="/admin" className="mb-6 flex items-center gap-2.5 px-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <GraduationCap className="size-5" />
          </span>
          <span className="leading-tight max-md:hidden">
            <span className="block text-[15px] font-semibold">Lumy</span>
            <span className="block text-xs text-muted-foreground">Teacher panel</span>
          </span>
        </Link>
        <nav aria-label="Main" className="flex flex-1 flex-col gap-1">
          {NAV.map((item) => {
            const active = item.exact ? path === item.href : path.startsWith(item.href);
            const n = item.badge ? counts[item.badge] : 0;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors',
                  active ? 'bg-primary-soft text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <item.icon className="size-[18px] shrink-0" />
                <span className="max-md:hidden">{item.label}</span>
                {n > 0 && (
                  <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1.5 text-[11px] font-semibold text-white max-md:absolute max-md:top-1 max-md:right-1 max-md:ml-0" aria-label={`${n} waiting`}>
                    {n}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        <Link href="/learn/home" target="_blank" className="flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
          <Smartphone className="size-[18px] shrink-0" />
          <span className="max-md:hidden">Student app</span>
        </Link>
      </aside>
      <div className="min-w-0 flex-1">
        {API_MODE === 'mock' && (
          <div className="border-b border-warning/20 bg-warning-soft px-8 py-2 text-center text-xs font-medium text-warning">
            Demo mode: synthetic data stored in this browser. Sign-in and the real database arrive in stage 3.
          </div>
        )}
        <main className="mx-auto w-full max-w-6xl px-8 py-8 max-md:px-5">
          <Suspense fallback={<Loading rows={5} height="h-16" />}>{children}</Suspense>
        </main>
      </div>
    </div>
  );
}
