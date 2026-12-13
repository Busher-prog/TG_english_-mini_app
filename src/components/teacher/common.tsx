'use client';

import { AlertCircle, Check, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { isApiError } from '@/client';
import type { Assignment, Profile, Student } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { addDays, localDate } from '@/domain/time';
import { cn } from '@/lib/utils';

const noop = () => () => {};
/** True after hydration: for values that exist only in the browser (storage). */
export function useIsClient(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

// --- Formatting (the teacher's own browser locale and time zone) -----------------------------

export const TZ = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';

export function fullName(p: Pick<Profile, 'firstName' | 'lastName'>): string {
  return [p.firstName, p.lastName].filter(Boolean).join(' ');
}

export function fmtDate(date: string, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }): string {
  return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
}

export function fmtDateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
}

/** Today / Yesterday / 4 days ago / 12 Nov. */
export function ago(iso: string | undefined, now = new Date()): string {
  if (!iso) return 'Never';
  const day = localDate(new Date(iso), TZ);
  const today = localDate(now, TZ);
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  if (days > 0 && days < 30) return `${days} days ago`;
  return fmtDate(day);
}

export function daysSince(iso: string | undefined, now = new Date()): number {
  if (!iso) return Infinity;
  return (now.getTime() - Date.parse(iso)) / 86_400_000;
}

export function errorText(e: unknown): string {
  if (isApiError(e)) return e.message;
  return e instanceof Error ? e.message : 'Something went wrong';
}

export const LANGUAGE: Record<string, string> = { uk: 'Ukrainian', ru: 'Russian', en: 'English' };

// --- Layout ------------------------------------------------------------------------------------

export function PageTitle({ title, subtitle, actions, back }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="mb-7">
      {back && (
        <Link href={back.href} className="mb-2 inline-block text-sm font-medium text-muted-foreground hover:text-foreground">
          ← {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function Panel({ title, action, children, className, bodyClassName }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cn('rounded-2xl border border-border bg-card', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      <div className={cn('p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'default', href }: { label: string; value: React.ReactNode; hint?: string; icon: LucideIcon; tone?: 'default' | 'success' | 'warning' | 'danger' | 'info'; href?: string }) {
  const tones = {
    default: 'bg-primary-soft text-primary',
    success: 'bg-success-soft text-success',
    warning: 'bg-warning-soft text-warning',
    danger: 'bg-danger-soft text-danger',
    info: 'bg-info-soft text-info',
  };
  const body = (
    <div className="flex h-full items-start gap-4 rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/30">
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', tones[tone])}>
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</p>
        {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
      {body}
    </Link>
  ) : (
    body
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return <span className={cn('grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary', className)}>{initials}</span>;
}

export function StudentCell({ student }: { student: Student }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar name={fullName(student.profile)} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{fullName(student.profile)}</span>
        <span className="block text-xs text-muted-foreground">
          {student.profile.age ? `${student.profile.age} y.o. · ` : ''}
          {LANGUAGE[student.profile.native]}
        </span>
      </span>
    </span>
  );
}

export function StudentStatus({ student }: { student: Student }) {
  if (!student.profile.active) return <Badge variant="muted">Paused</Badge>;
  if (!student.linked) return <Badge variant="warning">Invite pending</Badge>;
  return <Badge variant="success">Active</Badge>;
}

export function HomeworkBadge({ assignment }: { assignment: Pick<Assignment, 'state' | 'overdue'> }) {
  if (assignment.overdue) return <Badge variant="danger">Overdue</Badge>;
  switch (assignment.state) {
    case 'todo':
      return <Badge variant="muted">To do</Badge>;
    case 'submitted':
      return <Badge variant="warning">To review</Badge>;
    case 'returned':
      return <Badge variant="info">Returned</Badge>;
    case 'checked':
      return <Badge variant="success">Checked</Badge>;
  }
}

// --- Forms ------------------------------------------------------------------------------------

export function Field({ label, hint, children, className, htmlFor }: { label: string; hint?: string; children: React.ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-muted-foreground">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export const inputClass =
  'h-10 w-full rounded-xl border border-input bg-card px-3 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15 disabled:opacity-50';

export function TextInput({ className, ...props }: React.ComponentProps<'input'>) {
  return <input className={cn(inputClass, className)} {...props} />;
}

export function TextArea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea className={cn(inputClass, 'h-auto min-h-24 resize-y py-2.5 leading-relaxed', className)} {...props} />;
}

export function Select({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    <select className={cn(inputClass, 'appearance-none bg-[length:16px] bg-[right_0.6rem_center] bg-no-repeat pr-8', className)} style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%2371717a%27 stroke-width=%272%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")' }} {...props}>
      {children}
    </select>
  );
}

/** Multi-select of students as toggle chips. */
export function StudentPicker({
  students,
  value,
  onChange,
  disabled,
  locked,
}: {
  students: Student[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  /** Recipients of a published lesson cannot change. */
  locked?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Students">
      {[...students].sort((a, b) => fullName(a.profile).localeCompare(fullName(b.profile))).map((s) => {
        const on = value.includes(s.id);
        return (
          <button
            key={s.id}
            type="button"
            aria-pressed={on}
            disabled={disabled || locked}
            data-testid={`pick-${s.profile.firstName}`}
            onClick={() => onChange(on ? value.filter((x) => x !== s.id) : [...value, s.id])}
            className={cn(
              'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed',
              on ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground',
              locked && !on && 'opacity-40',
            )}
          >
            {on && <Check className="size-3.5" />}
            {fullName(s.profile)}
            <span className="text-xs opacity-70">{s.profile.level}</span>
          </button>
        );
      })}
    </div>
  );
}

// --- States -----------------------------------------------------------------------------------

export function Loading({ rows = 4, height = 'h-14' }: { rows?: number; height?: string }) {
  return (
    <div className="space-y-2" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn('w-full rounded-xl', height)} />
      ))}
    </div>
  );
}

export function Failed({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center rounded-2xl border border-danger/20 bg-danger-soft/60 px-6 py-10 text-center">
      <AlertCircle className="mb-3 size-7 text-danger" />
      <p className="font-semibold">Could not load</p>
      <p className="mt-1 text-sm text-muted-foreground">{errorText(error)}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Empty({ icon: Icon, title, hint, action }: { icon: LucideIcon; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
      <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary">
        <Icon className="size-6" />
      </span>
      <p className="font-semibold">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export const th = 'px-4 py-2.5 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase';
export const td = 'px-4 py-3 align-middle';
