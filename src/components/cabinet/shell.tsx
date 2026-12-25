'use client';

import {
  BookOpen,
  CalendarDays,
  ClipboardCheck,
  GraduationCap,
  Layers,
  LayoutDashboard,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useStudents } from '@/client/teacher-hooks';
import { Avatar, Loading, fullName } from '@/components/teacher/common';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { StatusBadge } from './ui';

export const BASE = '/teacher';

const NAV: { href: string; key: CabinetKey; icon: LucideIcon; exact?: boolean }[] = [
  { href: BASE, key: 'nav.overview', icon: LayoutDashboard, exact: true },
  { href: `${BASE}/students`, key: 'nav.students', icon: Users },
  { href: `${BASE}/lessons`, key: 'nav.lessons', icon: BookOpen },
  { href: `${BASE}/cards`, key: 'nav.cards', icon: Layers },
  { href: `${BASE}/assignments`, key: 'nav.assignments', icon: ClipboardCheck },
  { href: `${BASE}/calendar`, key: 'nav.calendar', icon: CalendarDays },
  { href: `${BASE}/payments`, key: 'nav.payments', icon: Wallet },
  { href: `${BASE}/messages`, key: 'nav.messages', icon: MessageSquare },
  { href: `${BASE}/settings`, key: 'nav.settings', icon: Settings },
];

export function CabinetShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { t } = useCabinet();

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="sticky top-0 flex h-dvh w-60 shrink-0 flex-col border-r border-border bg-card px-3 py-5 max-md:w-[72px]">
        <Link href={BASE} className="mb-6 flex items-center gap-2.5 px-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <GraduationCap className="size-5" />
          </span>
          <span className="leading-tight max-md:hidden">
            <span className="block text-[15px] font-semibold">Lumi Teacher</span>
            <span className="block text-xs text-muted-foreground">{t('brand.sub')}</span>
          </span>
        </Link>
        <nav aria-label={t('nav.main')} className="flex flex-1 flex-col gap-1">
          {NAV.map((item) => {
            const active = item.exact ? path === item.href : path.startsWith(item.href);
            const label = t(item.key);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                title={label}
                className={cn(
                  'flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors',
                  active ? 'bg-primary-soft text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <item.icon className="size-[18px] shrink-0" />
                <span className="max-md:sr-only">{label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-background/85 px-8 py-3 backdrop-blur max-md:px-5">
          <StudentSearch />
          <CreateMenu />
        </header>
        <main className="mx-auto w-full max-w-6xl px-8 py-8 max-md:px-5">
          <Suspense fallback={<Loading rows={5} height="h-16" />}>{children}</Suspense>
        </main>
      </div>
    </div>
  );
}

function StudentSearch() {
  const { t } = useCabinet();
  const router = useRouter();
  const students = useStudents();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);

  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return [];
    return (students.data ?? []).filter((s) => fullName(s.profile).toLowerCase().includes(needle)).slice(0, 8);
  }, [q, students.data]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const go = (id: string) => {
    setOpen(false);
    setQ('');
    router.push(`${BASE}/students/${id}`);
  };

  return (
    <div ref={box} className="relative min-w-0 flex-1 max-w-md">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        role="combobox"
        aria-expanded={open && q.trim() !== ''}
        aria-controls={listId}
        aria-label={t('top.search')}
        placeholder={t('top.search')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, hits.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && hits[active]) {
            e.preventDefault();
            go(hits[active].id);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-10 w-full rounded-xl border border-input bg-card pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15"
      />
      {open && q.trim() !== '' && (
        <ul id={listId} role="listbox" className="absolute top-12 right-0 left-0 z-40 overflow-hidden rounded-2xl border border-border bg-card py-1 shadow-xl">
          {hits.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">{t('top.searchEmpty')}</li>}
          {hits.map((s, i) => (
            <li key={s.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => go(s.id)}
                className={cn('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', i === active && 'bg-muted')}
              >
                <Avatar name={fullName(s.profile)} className="size-8" />
                <span className="min-w-0 flex-1 truncate font-medium">{fullName(s.profile)}</span>
                <StatusBadge status={s.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const CREATE: { key: CabinetKey; href?: string }[] = [
  { key: 'create.student', href: `${BASE}/students/new` },
  { key: 'create.group', href: `${BASE}/students?group=new` },
  { key: 'create.lesson', href: `${BASE}/lessons` },
  { key: 'create.deck', href: `${BASE}/cards/new` },
  { key: 'create.assignment', href: `${BASE}/assignments/new` },
  { key: 'create.event', href: `${BASE}/calendar` },
  { key: 'create.payment', href: `${BASE}/payments` },
];

function CreateMenu() {
  const { t } = useCabinet();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={box} className="relative ml-auto">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-95"
      >
        <Plus className="size-4" />
        <span className="max-sm:sr-only">{t('top.create')}</span>
      </button>
      {open && (
        <div id={menuId} role="menu" className="absolute top-12 right-0 z-40 w-60 overflow-hidden rounded-2xl border border-border bg-card py-1 shadow-xl">
          {CREATE.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={!item.href}
              onClick={() => {
                if (!item.href) return;
                setOpen(false);
                router.push(item.href);
              }}
              className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:text-muted-foreground disabled:hover:bg-transparent"
            >
              {t(item.key)}
              {!item.href && <span className="text-xs">{t('common.soon')}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
