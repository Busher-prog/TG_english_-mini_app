'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BookOpenText, GraduationCap, House, Layers, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useApp } from './app-provider';
import { haptic } from '@/lib/telegram';

const tabs = [
  { href: '/learn/home', key: 'nav.home', icon: House },
  { href: '/learn/words', key: 'nav.dictionary', icon: BookOpenText },
  { href: '/learn/practice', key: 'nav.practice', icon: Layers, center: true },
  { href: '/learn/lessons', key: 'nav.lessons', icon: GraduationCap },
  { href: '/learn/settings', key: 'nav.profile', icon: UserRound },
] as const;

/** Paths where the bottom navigation is hidden (focus modes). */
const FOCUS = [/^\/learn\/practice\/[^/]+$/];

export function StudentShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useApp();
  const focus = FOCUS.some((r) => r.test(pathname));

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <main className={cn('flex-1 px-5 pt-[max(env(safe-area-inset-top),1rem)]', focus ? 'pb-6' : 'pb-28')}>{children}</main>
      {!focus && (
        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-md border-t border-border/60 bg-card/85 px-3 pt-2 pb-safe backdrop-blur-xl">
          <ul className="grid grid-cols-5 items-end">
            {tabs.map((tab) => {
              const active = pathname.startsWith(tab.href) || (tab.href === '/learn/settings' && /^\/learn\/(progress|homework|questions)/.test(pathname));
              const Icon = tab.icon;
              if ('center' in tab) {
                return (
                  <li key={tab.href} className="flex justify-center">
                    <Link
                      href={tab.href}
                      onClick={() => haptic.tap()}
                      aria-current={active ? 'page' : undefined}
                      className="-mt-6 flex flex-col items-center gap-1 text-[11px] font-semibold"
                    >
                      <span className={cn('grid size-14 place-items-center rounded-2xl bg-primary text-white shadow-[0_10px_24px_-8px_var(--primary)] transition-transform active:scale-95', active && 'ring-4 ring-primary/20')}>
                        <Icon className="size-6" />
                      </span>
                      <span className={active ? 'text-primary' : 'text-muted-foreground'}>{t(tab.key)}</span>
                    </Link>
                  </li>
                );
              }
              return (
                <li key={tab.href}>
                  <Link
                    href={tab.href}
                    onClick={() => haptic.select()}
                    aria-current={active ? 'page' : undefined}
                    className={cn('flex flex-col items-center gap-1 py-1 text-[11px] font-medium transition-colors', active ? 'text-primary' : 'text-muted-foreground')}
                  >
                    <Icon className="size-[22px]" strokeWidth={active ? 2.4 : 2} />
                    {t(tab.key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}
