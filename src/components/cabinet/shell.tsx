'use client';

import { BellPlus, CalendarDays, LayoutDashboard, Library, LogOut, Menu, MessageSquare, Plus, Search, Settings, ShieldCheck, Users, Wallet, X, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useBilling, usePlan, useStudents, useTeacherThreads } from '@/client/teacher-hooks';
import { Avatar, Loading, fullName } from '@/components/teacher/common';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { LinkedWatcher } from './linked';
import { UpgradeHost } from './plan';
import { StatusBadge } from './ui';

export const BASE = '/teacher';
export const BRAND = 'Lumy Teacher';

type NavItem = { href: string; key: CabinetKey; icon: LucideIcon; match: (path: string) => boolean; count?: 'messages' | 'claims' };

const starts = (p: string, ...prefixes: string[]) => prefixes.some((x) => p === `${BASE}${x}` || p.startsWith(`${BASE}${x}/`));

/** One top menu for every page (Lumy redesign §2). Materials gather lessons, cards and assignments. */
export const NAV: NavItem[] = [
  { href: BASE, key: 'nav.overview', icon: LayoutDashboard, match: (p) => p === BASE },
  { href: `${BASE}/students`, key: 'nav.students', icon: Users, match: (p) => starts(p, '/students') },
  { href: `${BASE}/calendar`, key: 'nav.calendar', icon: CalendarDays, match: (p) => starts(p, '/calendar') },
  { href: `${BASE}/lessons`, key: 'nav.materials', icon: Library, match: (p) => starts(p, '/lessons', '/cards', '/assignments', '/materials') },
  { href: `${BASE}/payments`, key: 'nav.payments', icon: Wallet, match: (p) => starts(p, '/payments', '/finance'), count: 'claims' },
  { href: `${BASE}/messages`, key: 'nav.messages', icon: MessageSquare, match: (p) => starts(p, '/messages'), count: 'messages' },
];

/** The calendar takes the whole width; other pages keep ~92% up to 1550 px. */
const fullWidth = (path: string) => starts(path, '/calendar');

export function CabinetShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { t } = useCabinet();
  // The mobile menu is open for the page it was opened on: moving elsewhere closes it.
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const menu = menuAt === path;
  const active = NAV.find((n) => n.match(path));

  useEffect(() => {
    const label = active ? t(active.key) : starts(path, '/settings') ? t('nav.settings') : null;
    document.title = label ? `${label} · ${BRAND}` : BRAND;
  }, [active, path, t]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className={cn('mx-auto flex h-16 items-center gap-2', fullWidth(path) ? 'px-5' : 'w-[92%] max-w-[1550px] max-sm:w-full max-sm:px-4')}>
          <button
            type="button"
            className="grid size-10 place-items-center rounded-xl text-muted-foreground hover:bg-muted lg:hidden"
            aria-label={t('nav.main')}
            aria-expanded={menu}
            onClick={() => setMenuAt(menu ? null : path)}
          >
            {menu ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <Link href={BASE} className="mr-4 flex shrink-0 items-center gap-2.5" aria-label={BRAND}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/lumi/mark.webp" alt="" width={36} height={36} className="size-9 rounded-xl object-cover" />
            <span className="flex items-baseline gap-1.5 leading-none max-sm:hidden">
              <span className="text-lg font-bold tracking-tight">Lumy</span>
              <span className="text-sm text-muted-foreground">Teacher</span>
            </span>
          </Link>
          <nav aria-label={t('nav.main')} className="flex min-w-0 items-center gap-1 max-lg:hidden">
            {NAV.map((item) => (
              <NavLink key={item.href} item={item} active={item === active} />
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <SearchButton />
            <PrimaryAction path={path} />
            <AccountMenu />
          </div>
        </div>
        {menu && (
          <nav aria-label={t('nav.main')} className="border-t border-border px-4 py-3 lg:hidden">
            <div className="grid gap-1 sm:grid-cols-2">
              {NAV.map((item) => (
                <NavLink key={item.href} item={item} active={item === active} wide />
              ))}
              <NavLink item={{ href: `${BASE}/settings`, key: 'nav.settings', icon: Settings, match: () => false }} active={starts(path, '/settings')} wide />
            </div>
          </nav>
        )}
      </header>
      <main className={cn('mx-auto w-full flex-1', fullWidth(path) ? '' : 'w-[92%] max-w-[1550px] py-8 max-sm:w-full max-sm:px-4 max-sm:py-5')}>
        <Suspense fallback={<Loading rows={5} height="h-16" />}>{children}</Suspense>
        <UpgradeHost />
        <LinkedWatcher />
      </main>
    </div>
  );
}

/** Counters only for real things waiting for the teacher: unanswered questions, transfers to check. */
function useCount(kind: NavItem['count']) {
  const threads = useTeacherThreads();
  const billing = useBilling();
  if (kind === 'messages') return unansweredCount(threads.data);
  if (kind === 'claims') return billing.data?.claims.length ?? 0;
  return 0;
}

/** Questions whose last message is the student's: the teacher has not answered yet. */
export function unansweredCount(threads: { messages: { author: string }[] }[] | undefined) {
  return (threads ?? []).filter((x) => x.messages[x.messages.length - 1]?.author === 'student').length;
}

function NavLink({ item, active, wide }: { item: NavItem; active: boolean; wide?: boolean }) {
  const { t } = useCabinet();
  const count = useCount(item.count);
  const label = t(item.key);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      title={wide ? undefined : label}
      className={cn(
        'flex h-10 items-center gap-2 rounded-xl px-3.5 max-xl:px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active ? 'bg-primary-soft text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        wide && 'w-full',
      )}
    >
      <item.icon className={cn('size-[18px] shrink-0', active ? 'text-primary' : '')} />
      {/* Between 1024 and 1280 px only the icons fit; the name stays for screen readers and as a tooltip. */}
      <span className={wide ? undefined : 'max-xl:sr-only'}>{label}</span>
      {count > 0 && (
        <span className="ml-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[11px] leading-none font-semibold text-primary-foreground" aria-label={t('nav.count', { n: count })}>
          {count}
        </span>
      )}
    </Link>
  );
}

function SearchButton() {
  const { t } = useCabinet();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('top.search')}
        title={`${t('top.search')} (Ctrl K)`}
        className="grid size-10 place-items-center rounded-xl border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
        data-testid="search-open"
      >
        <Search className="size-[18px]" />
      </button>
      {open && <SearchDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function SearchDialog({ onClose }: { onClose: () => void }) {
  const { t } = useCabinet();
  const router = useRouter();
  const students = useStudents();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const hits = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = students.data ?? [];
    return (needle ? all.filter((s) => fullName(s.profile).toLowerCase().includes(needle)) : all).slice(0, 8);
  }, [q, students.data]);

  const go = (id: string) => {
    onClose();
    router.push(`${BASE}/students/${id}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={t('top.search')} className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <div className="relative border-b border-border">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={input}
            type="search"
            role="combobox"
            aria-expanded
            aria-controls={listId}
            aria-label={t('top.search')}
            placeholder={t('top.search')}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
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
                onClose();
              }
            }}
            className="h-14 w-full bg-transparent pr-4 pl-11 text-base outline-none placeholder:text-muted-foreground"
            data-testid="search-input"
          />
        </div>
        <ul id={listId} role="listbox" className="max-h-80 overflow-y-auto py-1">
          {students.isPending && <li className="px-4 py-3 text-sm text-muted-foreground">…</li>}
          {!students.isPending && hits.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">{t('top.searchEmpty')}</li>}
          {hits.map((s, i) => (
            <li key={s.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseEnter={() => setActive(i)}
                onClick={() => go(s.id)}
                className={cn('flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm', i === active && 'bg-muted')}
              >
                <Avatar name={fullName(s.profile)} className="size-8" />
                <span className="min-w-0 flex-1 truncate font-medium">{fullName(s.profile)}</span>
                <span className="text-xs text-muted-foreground">{s.profile.level}</span>
                <StatusBadge status={s.status} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The main action follows the page: a new lesson in the calendar, a student among students, otherwise the create menu. */
function PrimaryAction({ path }: { path: string }) {
  const { t } = useCabinet();
  const cls = 'inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm hover:opacity-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none';
  if (starts(path, '/calendar'))
    return (
      <Link href={`${BASE}/calendar?new=1`} className={cls} data-testid="primary-action">
        <Plus className="size-4" />
        <span className="max-sm:sr-only">{t('cal.new')}</span>
      </Link>
    );
  if (starts(path, '/messages'))
    return (
      <Link href={`${BASE}/messages/new`} className={cls} data-testid="primary-action">
        <BellPlus className="size-4" />
        <span className="max-sm:sr-only">{t('rf.title')}</span>
      </Link>
    );
  if (path === `${BASE}/students`)
    return (
      <Link href={`${BASE}/students/new`} className={cls} data-testid="primary-action">
        <Plus className="size-4" />
        <span className="max-sm:sr-only">{t('students.add')}</span>
      </Link>
    );
  return <CreateMenu className={cls} />;
}

const CREATE: { key: CabinetKey; href: string }[] = [
  { key: 'create.student', href: `${BASE}/students/new` },
  { key: 'create.group', href: `${BASE}/students?group=new` },
  { key: 'create.event', href: `${BASE}/calendar?new=1` },
  { key: 'create.lesson', href: `${BASE}/lessons` },
  { key: 'create.deck', href: `${BASE}/cards/new` },
  { key: 'create.assignment', href: `${BASE}/assignments/new` },
  { key: 'create.payment', href: `${BASE}/payments` },
];

function usePopover() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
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
  return { open, setOpen, box };
}

function CreateMenu({ className }: { className: string }) {
  const { t } = useCabinet();
  const router = useRouter();
  const { open, setOpen, box } = usePopover();
  const menuId = useId();
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((o) => !o)} className={className} data-testid="primary-action">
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
              onClick={() => {
                setOpen(false);
                router.push(item.href);
              }}
              className="flex w-full items-center px-4 py-2.5 text-left text-sm hover:bg-muted"
            >
              {t(item.key)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function AccountMenu() {
  const { t } = useCabinet();
  const { open, setOpen, box } = usePopover();
  const [email, setEmail] = useState<string | null>(null);
  const menuId = useId();
  const plan = usePlan();
  useEffect(() => {
    void supabaseBrowser()
      ?.auth.getUser()
      .then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);
  const name = (email ?? '').split('@')[0]?.replace(/[._-]+/g, ' ') || 'Lumy';
  return (
    <div ref={box} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} aria-label={t('top.account')} onClick={() => setOpen((o) => !o)} className="rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <Avatar name={name} className="size-10 bg-muted text-foreground" />
      </button>
      {open && (
        <div id={menuId} role="menu" className="absolute top-12 right-0 z-40 w-64 overflow-hidden rounded-2xl border border-border bg-card py-1 shadow-xl">
          {email && <p className="truncate border-b border-border px-4 py-3 text-sm text-muted-foreground">{email}</p>}
          <Link role="menuitem" href={`${BASE}/settings`} onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted">
            <Settings className="size-4" /> {t('nav.settings')}
          </Link>
          {plan.data?.owner && (
            <Link role="menuitem" href={`${BASE}/owner`} onClick={() => setOpen(false)} className="flex items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted" data-testid="owner-link">
              <ShieldCheck className="size-4" /> {t('owner.title')}
            </Link>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={async () => {
              await fetch('/api/auth/teacher/logout', { method: 'POST' }).catch(() => undefined);
    await supabaseBrowser()?.auth.signOut();
              // A full load drops every cached answer of the previous session.
              // eslint-disable-next-line @next/next/no-location-assign-relative-destination
              window.location.href = '/teacher/login';
            }}
            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm hover:bg-muted"
          >
            <LogOut className="size-4" /> {t('settings.signOut')}
          </button>
        </div>
      )}
    </div>
  );
}
