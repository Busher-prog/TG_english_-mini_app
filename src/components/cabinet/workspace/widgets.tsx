'use client';

import {
  ArrowUpRight,
  BarChart3,
  BellRing,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardList,
  FileText,
  Inbox,
  Layers,
  ListChecks,
  MessageCircle,
  Mic,
  Plus,
  Sparkles,
  Trash2,
  Wallet,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  useBilling,
  useEvents,
  useMonthlyReceived,
  useStudents,
  useStudentsProgress,
  useTasks,
  useTeacherAssignments,
  useTeacherThreads,
  useTeacherWrite,
} from '@/client/teacher-hooks';
import type { CalendarEvent as Event, Currency, Student } from '@/client/types';
import type { WidgetId } from '@/domain/workspace';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { HideMoneyToggle, useHideMoney, useMoney } from '@/components/cabinet/money';
import { AiUsage } from '@/components/cabinet/plan';
import { BASE } from '@/components/cabinet/shell';
import { useErrorText, useFormat } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { Avatar, fullName } from '@/components/teacher/common';
import { cn } from '@/lib/utils';

export const WIDGET_META: Record<WidgetId, { key: CabinetKey; icon: LucideIcon }> = {
  next: { key: 'ws.next', icon: CalendarDays },
  schedule: { key: 'ws.schedule', icon: CalendarDays },
  inbox: { key: 'ws.inbox', icon: Inbox },
  practice: { key: 'ws.practice', icon: BarChart3 },
  finance: { key: 'ws.finance', icon: Wallet },
  tasks: { key: 'ws.tasks', icon: ListChecks },
  quick: { key: 'ws.quick', icon: Zap },
  ai: { key: 'ws.ai', icon: Sparkles },
};

/** A day as local midnight-to-midnight instants for the events query. */
export function dayRange(d = new Date(), days = 1) {
  return { from: new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString(), to: new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).toISOString() };
}
const ymd = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');
export const eventHref = (e: Pick<Event, 'id' | 'startsAt'>) => `${BASE}/calendar?date=${ymd(e.startsAt)}&event=${e.id}`;

export function WidgetFrame({ id, count, action, children, className }: { id: WidgetId; count?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const { t } = useCabinet();
  const meta = WIDGET_META[id];
  return (
    <section aria-labelledby={`w-${id}`} className={cn('flex h-full min-h-[340px] flex-col rounded-[18px] border border-border bg-card p-5', className)} data-testid={`widget-${id}`}>
      <header className="mb-3 flex items-center gap-2.5">
        <meta.icon className="size-[18px] text-muted-foreground" aria-hidden />
        <h2 id={`w-${id}`} className="text-lg font-semibold tracking-tight">
          {t(meta.key)}
        </h2>
        {count !== undefined && <span className="rounded-md bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary">{count}</span>}
        <span className="ml-auto">{action}</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

function State({ loading, error, onRetry }: { loading?: boolean; error?: boolean; onRetry?: () => void }) {
  const { t } = useCabinet();
  if (loading)
    return (
      <div className="space-y-3" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-12 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    );
  if (error)
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        {t('common.error')}
        {onRetry && (
          <button type="button" onClick={onRetry} className="font-medium text-primary hover:underline">
            {t('common.retry')}
          </button>
        )}
      </div>
    );
  return null;
}

function Calm({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center text-sm text-muted-foreground">
      <p>{text}</p>
      {action}
    </div>
  );
}

const linkCls = 'inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline focus-visible:underline focus-visible:outline-none';

function who(e: Event) {
  return e.groupName ?? (e.attendees.map((a) => a.name).join(', ') || e.title);
}

// --- 1. Next lesson -----------------------------------------------------------------------------

export function NextLessonWidget({ wide }: { wide?: boolean }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const [range] = useState(() => ({ from: new Date(Date.now() - 3 * 3600_000).toISOString(), to: new Date(Date.now() + 14 * 86400_000).toISOString() }));
  const events = useEvents(range);
  const students = useStudents();
  const [now] = useState(() => Date.now());
  const next = (events.data ?? [])
    .filter((e) => e.status === 'scheduled' && new Date(e.endsAt).getTime() > now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  const level = next ? (students.data ?? []).find((s) => s.id === next.attendees[0]?.studentId)?.profile.level : undefined;
  const sameDay = next && new Date(next.startsAt).toDateString() === new Date(now).toDateString();

  return (
    <section
      aria-labelledby="w-next"
      className="relative flex h-full min-h-[340px] overflow-hidden rounded-[18px] border border-primary/40 bg-[#2a1f55] text-white"
      data-testid="widget-next"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/lumi/writing-720.webp" alt="" className={cn('absolute inset-y-0 right-0 h-full object-cover', wide ? 'w-[60%] object-[50%_30%]' : 'w-[78%] object-[58%_30%]')} />
      {/* Keeps the text readable over the illustration. */}
      <div className={cn('absolute inset-y-0 left-0 bg-gradient-to-r from-[#2a1f55] from-40% via-[#2a1f55]/80 via-60% to-transparent', wide ? 'w-[70%]' : 'w-full')} aria-hidden />
      <div className={cn('relative flex flex-col p-6', wide ? 'max-w-[45%]' : 'max-w-[58%]')}>
        <h2 id="w-next" className="text-xs font-semibold tracking-[0.12em] text-white/80 uppercase">
          {t('ws.next')}
        </h2>
        {events.isPending ? (
          <div className="mt-6 h-16 w-40 animate-pulse rounded-xl bg-white/10" />
        ) : events.isError ? (
          <p className="mt-6 text-sm text-white/80">{t('common.error')}</p>
        ) : !next ? (
          <>
            <p className="mt-6 text-xl font-semibold">{t('ws.noLessons')}</p>
            <Link href={`${BASE}/calendar?new=1`} className="mt-5 inline-flex h-11 w-fit items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-[#1c1640] hover:bg-white/90">
              <Plus className="size-4" /> {t('ws.planLesson')}
            </Link>
          </>
        ) : (
          <>
            <p className="mt-6 text-[28px] leading-tight font-bold [text-shadow:0_1px_8px_rgba(0,0,0,.35)]">{who(next)}</p>
            <p className="mt-2 text-sm text-white/85">{[next.lessonTitle ?? next.title, level].filter(Boolean).join(' · ')}</p>
            <p className="mt-4 w-fit rounded-lg bg-black/30 px-2.5 py-1 text-sm whitespace-nowrap">
              {sameDay ? '' : `${fmt.day(new Date(next.startsAt))} · `}
              {fmt.time(next.startsAt)} · {t('ws.minutes', { n: next.durationMin })}
            </p>
            <Link href={eventHref(next)} className="mt-6 inline-flex h-11 w-fit items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-[#1c1640] hover:bg-white/90" data-testid="to-lesson">
              <ArrowUpRight className="size-4" /> {t('ws.toLesson')}
            </Link>
          </>
        )}
      </div>
    </section>
  );
}

// --- 2. Schedule --------------------------------------------------------------------------------

export function ScheduleWidget() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const [range] = useState(() => dayRange());
  const events = useEvents(range);
  const list = (events.data ?? []).filter((e) => e.status !== 'cancelled').sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const done = list.filter((e) => e.status === 'done').length;
  return (
    <WidgetFrame id="schedule" count={list.length ? t('ws.doneOf', { done, total: list.length }) : undefined}>
      <State loading={events.isPending} error={events.isError} onRetry={() => void events.refetch()} />
      {events.isSuccess &&
        (list.length === 0 ? (
          <Calm
            text={t('ws.noLessonsToday')}
            action={
              <Link href={`${BASE}/calendar?new=1`} className={linkCls}>
                <Plus className="size-4" /> {t('ws.planLesson')}
              </Link>
            }
          />
        ) : (
          <ul className="-mx-1 flex-1 divide-y divide-border overflow-y-auto">
            {list.map((e) => (
              <li key={e.id}>
                <Link href={eventHref(e)} className="flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-muted/60">
                  <span className="w-12 shrink-0 text-sm text-muted-foreground tabular-nums">{fmt.time(e.startsAt)}</span>
                  <Avatar name={who(e)} className="size-9" />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-sm font-medium', e.status === 'done' && 'text-muted-foreground')}>{who(e)}</span>
                    <span className="block truncate text-xs text-muted-foreground">{e.lessonTitle ?? e.title}</span>
                  </span>
                  {e.status === 'done' ? (
                    <span className="flex items-center gap-1 text-xs text-success">
                      <Check className="size-3.5" /> {t('ws.held')}
                    </span>
                  ) : (
                    <ChevronRight className="size-4 text-muted-foreground" />
                  )}
                </Link>
              </li>
            ))}
          </ul>
        ))}
      <Link href={`${BASE}/calendar`} className={cn(linkCls, 'mt-3 self-start')}>
        {t('ws.fullCalendar')} <ChevronRight className="size-4" />
      </Link>
    </WidgetFrame>
  );
}

// --- 3. Inbox -----------------------------------------------------------------------------------

const KIND_ICON: Record<string, LucideIcon> = { text: FileText, audio: Mic, file: FileText, cards: Layers, test: ClipboardList };

export function InboxWidget() {
  const { t } = useCabinet();
  const works = useTeacherAssignments({ state: 'submitted' });
  const threads = useTeacherThreads();
  const students = useStudents();
  const nameOf = useMemo(() => new Map((students.data ?? []).map((s) => [s.id, fullName(s.profile)])), [students.data]);
  const items = [
    ...(works.data ?? []).map((a) => ({
      id: `a:${a.id}`,
      at: a.submissions[a.submissions.length - 1]?.submittedAt ?? a.assignedAt ?? '',
      icon: KIND_ICON[a.kind ?? 'text'] ?? FileText,
      title: t(a.kind === 'audio' ? 'ws.inbox.audio' : a.kind === 'file' ? 'ws.inbox.file' : 'ws.inbox.text'),
      sub: [nameOf.get(a.studentId), a.task.title].filter(Boolean).join(' · '),
      href: `${BASE}/assignments?review=${a.id}`,
      tone: 'bg-primary-soft text-primary',
    })),
    ...(threads.data ?? [])
      .filter((x) => x.messages[x.messages.length - 1]?.author === 'student')
      .map((x) => ({
        id: `q:${x.id}`,
        at: x.messages[x.messages.length - 1]!.sentAt,
        icon: MessageCircle,
        title: t('ws.inbox.question'),
        sub: [nameOf.get(x.studentId), x.contextTitle].filter(Boolean).join(' · '),
        href: `${BASE}/messages?thread=${x.id}`,
        tone: 'bg-danger-soft text-danger',
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const pending = works.isPending || threads.isPending;
  return (
    <WidgetFrame id="inbox" count={items.length || undefined}>
      <State loading={pending} error={works.isError || threads.isError} onRetry={() => void Promise.all([works.refetch(), threads.refetch()])} />
      {!pending &&
        !works.isError &&
        !threads.isError &&
        (items.length === 0 ? (
          <Calm text={t('ws.allChecked')} />
        ) : (
          <ul className="-mx-1 flex-1 divide-y divide-border overflow-y-auto">
            {items.map((i) => (
              <li key={i.id}>
                <Link href={i.href} className="flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-muted/60">
                  <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', i.tone)}>
                    <i.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{i.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{i.sub}</span>
                  </span>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </WidgetFrame>
  );
}

// --- 4. Practice --------------------------------------------------------------------------------

const PRACTICE_DAYS = 7;
const BAR = ['bg-primary', 'bg-success', 'bg-danger', 'bg-warning'];

export function PracticeWidget() {
  const { t } = useCabinet();
  const students = useStudents();
  const active = (students.data ?? []).filter((s) => s.status === 'connected').slice(0, 6);
  const progress = useStudentsProgress(
    active.map((s) => s.id),
    PRACTICE_DAYS,
  );
  return (
    <WidgetFrame id="practice" action={<span className="text-xs text-muted-foreground">{t('ws.practiceUnit', { n: PRACTICE_DAYS })}</span>}>
      <State loading={students.isPending} error={students.isError} onRetry={() => void students.refetch()} />
      {students.isSuccess &&
        (active.length === 0 ? (
          <Calm
            text={t('ws.noActive')}
            action={
              <Link href={`${BASE}/students`} className={linkCls}>
                {t('nav.students')} <ChevronRight className="size-4" />
              </Link>
            }
          />
        ) : (
          <ul className="-mx-1 flex-1 divide-y divide-border overflow-y-auto">
            {active.map((s: Student, i) => {
              const p = progress[i];
              const days = p?.data ? p.data.days.slice(-PRACTICE_DAYS).filter((d) => d.qualified).length : null;
              return (
                <li key={s.id}>
                  <Link href={`${BASE}/students/${s.id}?tab=words`} className="flex items-center gap-3 rounded-xl px-1 py-2.5 hover:bg-muted/60">
                    <Avatar name={fullName(s.profile)} className="size-9" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{fullName(s.profile)}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {s.profile.level}
                        {p?.data?.difficult ? ` · ${t('ws.difficult', { n: p.data.difficult })}` : ''}
                      </span>
                    </span>
                    <span className="w-24 shrink-0">
                      {days === null ? (
                        <span className="block h-4 animate-pulse rounded bg-muted" />
                      ) : (
                        <>
                          <span className="mb-1 block text-xs tabular-nums" aria-label={t('ws.practiceDays', { n: days, of: PRACTICE_DAYS })}>
                            {days} / {PRACTICE_DAYS}
                          </span>
                          <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
                            <span className={cn('block h-full rounded-full', BAR[i % BAR.length])} style={{ width: `${(days / PRACTICE_DAYS) * 100}%` }} />
                          </span>
                        </>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ))}
    </WidgetFrame>
  );
}

// --- 5. Finance ---------------------------------------------------------------------------------

export function FinanceWidget() {
  const { t, locale } = useCabinet();
  const billing = useBilling();
  const monthly = useMonthlyReceived(12);
  const money = useMoney();
  const [hidden] = useHideMoney();
  const currencies = [...new Set([...(billing.data?.totals ?? []).map((x) => x.currency), ...(monthly.data?.months ?? []).map((m) => m.currency)])] as Currency[];
  const [pick, setPick] = useState<Currency | null>(null);
  const currency = pick && currencies.includes(pick) ? pick : currencies[0];
  const total = billing.data?.totals.find((x) => x.currency === currency);
  const months = useMemo(() => {
    if (!monthly.data) return [];
    const out: { month: string; n: number }[] = [];
    const [y, m] = monthly.data.from.split('-').map(Number) as [number, number];
    for (let i = 0; i < 12; i++) {
      const key = new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7);
      if (key > monthly.data.to) break;
      out.push({ month: key, n: monthly.data.months.find((x) => x.month === key && x.currency === currency)?.receivedMinor ?? 0 });
    }
    return out;
  }, [monthly.data, currency]);
  const withData = months.filter((m) => m.n > 0).length;
  const max = Math.max(1, ...months.map((m) => m.n));
  const monthName = (key: string, style: 'long' | 'short') => new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(new Date(`${key}-15T00:00:00Z`));
  const claims = billing.data?.claims.length ?? 0;
  const overdue = (billing.data?.rows ?? []).filter((r) => r.overdueMinor > 0).length;
  // After the last automatic reminder the teacher decides what to do next.
  const escalated = (billing.data?.rows ?? []).filter((r) => r.escalated).length;

  return (
    <WidgetFrame
      id="finance"
      action={
        <span className="flex items-center gap-1">
          {currencies.length > 1 && (
            <select aria-label={t('ws.currency')} value={currency} onChange={(e) => setPick(e.target.value as Currency)} className="h-8 rounded-lg border border-border bg-card px-2 text-xs">
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          <HideMoneyToggle compact />
        </span>
      }
    >
      <State loading={billing.isPending} error={billing.isError} onRetry={() => void billing.refetch()} />
      {billing.isSuccess &&
        (!currency ? (
          <Calm
            text={t('ws.noMoney')}
            action={
              <Link href={`${BASE}/payments`} className={linkCls}>
                {t('ws.openFinance')} <ChevronRight className="size-4" />
              </Link>
            }
          />
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{t('ws.receivedIn', { month: monthName(billing.data.from.slice(0, 7), 'long') })}</p>
            <p className="mt-1 text-[32px] leading-tight font-bold tabular-nums" data-testid="ws-received">
              {money(total?.receivedMinor ?? 0, currency)}
            </p>
            {withData >= 2 && !hidden ? (
              <figure className="mt-4 flex-1">
                <div className="flex h-24 items-end gap-1.5" role="img" aria-label={t('ws.chart', { currency })}>
                  {months.map((m, i) => (
                    <span
                      key={m.month}
                      title={`${monthName(m.month, 'long')}: ${money(m.n, currency)}`}
                      className={cn('flex-1 rounded-t-md', i === months.length - 1 ? 'bg-primary' : 'bg-primary/45')}
                      style={{ height: `${Math.max(4, (m.n / max) * 100)}%` }}
                    />
                  ))}
                </div>
                <figcaption className="mt-2 text-xs text-muted-foreground">
                  {t('ws.chartCaption', { from: monthName(months[0]!.month, 'short'), to: monthName(months[months.length - 1]!.month, 'short') })}
                </figcaption>
              </figure>
            ) : (
              <p className="mt-4 flex-1 text-xs text-muted-foreground">{hidden ? t('ws.chartHidden') : t('ws.chartSoon')}</p>
            )}
            {(claims > 0 || overdue > 0 || escalated > 0) && (
              <p className="mt-3 flex flex-wrap gap-2 text-xs">
                {claims > 0 && <span className="rounded-md bg-warning-soft px-2 py-1 text-warning">{t('ws.claims', { n: claims })}</span>}
                {overdue > 0 && <span className="rounded-md bg-danger-soft px-2 py-1 text-danger">{t('ws.overdue', { n: overdue })}</span>}
                {escalated > 0 && (
                  <span className="rounded-md bg-danger-soft px-2 py-1 font-semibold text-danger" data-testid="ws-escalated">
                    {t('ws.escalated', { n: escalated })}
                  </span>
                )}
              </p>
            )}
          </>
        ))}
      <Link href={`${BASE}/payments`} className={cn(linkCls, 'mt-3 self-center')}>
        {t('ws.openFinance')} <ChevronRight className="size-4" />
      </Link>
    </WidgetFrame>
  );
}

// --- 6. Tasks -----------------------------------------------------------------------------------

export function TasksWidget() {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const tasks = useTasks();
  const create = useTeacherWrite('post_teacher_tasks');
  const update = useTeacherWrite('put_teacher_tasks_id');
  const remove = useTeacherWrite('delete_teacher_tasks_id');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const submit = () => {
    const v = title.trim();
    if (!v || create.isPending) return;
    // The text stays in the field until the server has it.
    create.mutate({ body: { title: v } }, { onSuccess: () => setTitle(''), onError: (e) => toast(errorText(e), 'error') });
  };
  return (
    <WidgetFrame
      id="tasks"
      action={
        <button type="button" onClick={() => setAdding(true)} aria-label={t('ws.addTask')} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
          <Plus className="size-4" />
        </button>
      }
    >
      <State loading={tasks.isPending} error={tasks.isError} onRetry={() => void tasks.refetch()} />
      {tasks.isSuccess && (
        <ul className="flex-1 space-y-1 overflow-y-auto" data-testid="tasks">
          {tasks.data.length === 0 && !adding && <li className="py-4 text-sm text-muted-foreground">{t('ws.noTasks')}</li>}
          {tasks.data.map((x) => (
            <li key={x.id} className="group flex items-center gap-3 rounded-lg px-1 py-1.5">
              <input
                type="checkbox"
                className="size-[18px] shrink-0 accent-primary"
                checked={x.done}
                disabled={update.isPending}
                aria-label={x.done ? t('ws.taskReopen', { title: x.title }) : t('ws.taskDone', { title: x.title })}
                onChange={(e) => update.mutate({ path: { id: x.id }, body: { done: e.target.checked } }, { onError: (err) => toast(errorText(err), 'error') })}
              />
              <span className={cn('min-w-0 flex-1 text-sm', x.done && 'text-success line-through')}>{x.title}</span>
              <button
                type="button"
                aria-label={t('ws.taskDelete', { title: x.title })}
                disabled={remove.isPending}
                onClick={() => remove.mutate({ path: { id: x.id } }, { onError: (err) => toast(errorText(err), 'error') })}
                className="grid size-7 place-items-center rounded-md text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-muted hover:text-danger"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding || (tasks.isSuccess && tasks.data.length === 0) ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            autoFocus={adding}
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (setAdding(false), setTitle(''))}
            placeholder={t('ws.taskPlaceholder')}
            aria-label={t('ws.taskPlaceholder')}
            className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-primary"
            data-testid="task-input"
          />
          <button type="submit" disabled={!title.trim() || create.isPending} className="h-9 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {t('common.add')}
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className={cn(linkCls, 'mt-2 self-start')}>
          <Plus className="size-4" /> {t('ws.addTask')}
        </button>
      )}
    </WidgetFrame>
  );
}

// --- 7. Quick actions ---------------------------------------------------------------------------

const QUICK: { key: CabinetKey; href: string; icon: LucideIcon }[] = [
  { key: 'ws.q.lesson', href: `${BASE}/calendar?new=1`, icon: CalendarDays },
  { key: 'ws.q.words', href: `${BASE}/cards`, icon: Layers },
  { key: 'ws.q.work', href: `${BASE}/assignments/new`, icon: ClipboardList },
  { key: 'ws.q.remind', href: `${BASE}/payments`, icon: BellRing },
];

export function QuickWidget() {
  const { t } = useCabinet();
  return (
    <WidgetFrame id="quick">
      <div className="grid flex-1 grid-cols-2 gap-3">
        {QUICK.map((q) => (
          <Link key={q.key} href={q.href} className="flex flex-col justify-between gap-3 rounded-2xl border border-border p-4 hover:border-primary/50 hover:bg-muted/40">
            <q.icon className="size-5 text-primary" />
            <span className="text-sm font-medium">{t(q.key)}</span>
          </Link>
        ))}
      </div>
    </WidgetFrame>
  );
}

// --- 8. Lumi AI ---------------------------------------------------------------------------------

export function AiWidget() {
  return (
    <WidgetFrame id="ai">
      <AiUsage />
    </WidgetFrame>
  );
}
