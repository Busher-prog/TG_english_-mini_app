'use client';

import { AlertCircle, BadgeCheck, BellRing, CalendarClock, CircleSlash, ClipboardCheck, Link2Off, MessageCircleQuestion, Pause, UserPlus, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useBilling, useEvents, useGroups, useStudents, useTeacherAssignments, useTeacherThreads } from '@/client/teacher-hooks';
import type { BillingRow } from '@/client/types';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, StatusBadge, byName, useFormat } from '@/components/cabinet/ui';
import { useState } from 'react';
import { HideMoneyToggle, useMoney } from '@/components/cabinet/money';
import { Avatar, Empty, Loading, PageTitle, Panel, fullName, td, th } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Later-stage queues: shown so the teacher sees what is coming, without fake numbers. */
const LATER: { key: CabinetKey; stage: string; group: 'learning' | 'money' }[] = [
  { key: 'overview.inactive', stage: 'T3', group: 'learning' },
];

function QueueItem({ icon: Icon, label, hint, value, href, tone }: { icon: LucideIcon; label: string; hint: string; value: number; href: string; tone: 'warning' | 'info' }) {
  return (
    <Link href={href} className="flex items-center gap-4 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/30">
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', tone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-info-soft text-info')}>
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block truncate text-xs text-muted-foreground">{hint}</span>
      </span>
      <span className="text-2xl font-semibold tabular-nums">{value}</span>
    </Link>
  );
}

function PaymentCell({ rows, money, none }: { rows: BillingRow[]; money: ReturnType<typeof useMoney>; none: React.ReactNode }) {
  const { t } = useCabinet();
  const due = rows.filter((r) => r.dueMinor > 0);
  if (!rows.some((r) => r.plan || r.chargedMinor)) return <>{none}</>;
  if (!due.length) return <span className="text-success">{t('bill.paid')}</span>;
  return (
    <span className="flex flex-col">
      {due.map((r) => (
        <span key={r.currency} className={r.overdueMinor > 0 ? 'font-medium text-danger' : ''}>
          {money(r.dueMinor, r.currency)}
        </span>
      ))}
    </span>
  );
}

export default function OverviewPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const students = useStudents();
  const groups = useGroups();
  const threads = useTeacherThreads();
  const toReview = useTeacherAssignments({ state: 'submitted' });
  const [day] = useState(() => {
    const d = new Date();
    return { from: new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString(), to: new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).toISOString() };
  });
  const today = useEvents(day);
  const billing = useBilling();
  const money = useMoney();
  const overdueStudents = new Set((billing.data?.rows ?? []).filter((r) => r.overdueMinor > 0).map((r) => r.studentId)).size;
  const escalated = new Set((billing.data?.rows ?? []).filter((r) => r.escalated).map((r) => r.studentId)).size;
  const todayPlanned = (today.data ?? []).filter((e) => e.status !== 'cancelled');

  if (students.isPending) return <Loading rows={5} height="h-16" />;
  if (students.isError) return <CabinetFailed error={students.error} onRetry={() => void students.refetch()} />;

  const current = students.data.filter((s) => s.status !== 'archived').sort(byName);
  const notConnected = current.filter((s) => s.status === 'not_invited' || s.status === 'invited').length;
  const paused = current.filter((s) => s.status === 'paused').length;
  const unanswered = (threads.data ?? []).filter((x) => x.messages[x.messages.length - 1]?.author === 'student').length;
  const groupName = new Map((groups.data ?? []).map((g) => [g.id, g.name]));
  const none = <span className="text-muted-foreground">—</span>;

  return (
    <>
      <PageTitle title={t('overview.title')} subtitle={t('overview.subtitle')} />

      <section aria-labelledby="queue" className="mb-8">
        <h2 id="queue" className="mb-3 text-[15px] font-semibold">
          {t('overview.queue')}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <QueueItem icon={Link2Off} tone="info" label={t('overview.notConnected')} hint={t('overview.notConnectedHint')} value={notConnected} href={`${BASE}/students?status=not_connected`} />
          <QueueItem icon={Pause} tone="warning" label={t('overview.paused')} hint={t('overview.pausedHint')} value={paused} href={`${BASE}/students?status=paused`} />
          <QueueItem icon={MessageCircleQuestion} tone="warning" label={t('overview.questions')} hint={t('overview.questionsHint')} value={unanswered} href={`${BASE}/messages`} />
          <QueueItem
            icon={CalendarClock}
            tone="info"
            label={t('overview.lessonsToday')}
            hint={todayPlanned.length ? todayPlanned.map((e) => `${fmt.time(e.startsAt)} ${e.title}`).join(' · ') : t('overview.noLessonsToday')}
            value={todayPlanned.length}
            href={`${BASE}/calendar?view=day`}
          />
          <QueueItem icon={ClipboardCheck} tone="warning" label={t('overview.reviews')} hint={t('overview.reviewsHint')} value={toReview.data?.length ?? 0} href={`${BASE}/assignments?tab=review`} />
        </div>
        <h3 className="mt-5 mb-3 flex items-center justify-between text-sm font-semibold text-muted-foreground">
          {t('overview.money')}
          <HideMoneyToggle />
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <QueueItem icon={BadgeCheck} tone="warning" label={t('overview.claims')} hint={t('overview.claimsHint')} value={billing.data?.claims.length ?? 0} href={`${BASE}/payments`} />
          <QueueItem icon={AlertCircle} tone="warning" label={t('overview.overdue')} hint={t('overview.overdueHint')} value={overdueStudents} href={`${BASE}/payments`} />
          <QueueItem icon={BellRing} tone="warning" label={t('overview.escalated')} hint={t('overview.escalatedHint')} value={escalated} href={`${BASE}/payments`} />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LATER.map((q) => (
            <div key={q.key} className="flex items-center gap-3 rounded-2xl border border-dashed border-border p-4 text-muted-foreground" aria-disabled="true">
              <CircleSlash className="size-4 shrink-0" />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block">{t(q.key)}</span>
                <span className="block text-xs">{t('overview.stage', { stage: q.stage })}</span>
              </span>
            </div>
          ))}
        </div>
      </section>

      <Panel title={t('overview.table')} bodyClassName="p-0">
        {current.length === 0 ? (
          <div className="p-5">
            <Empty
              icon={UserPlus}
              title={t('overview.empty')}
              hint={t('overview.emptyHint')}
              action={
                <Button asChild size="sm">
                  <Link href={`${BASE}/students/new`}>{t('students.add')}</Link>
                </Button>
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>{t('col.student')}</th>
                  <th className={th}>{t('col.lastPractice')}</th>
                  <th className={th}>{t('col.cards')}</th>
                  <th className={th}>{t('col.difficult')}</th>
                  <th className={th}>{t('col.test')}</th>
                  <th className={th}>{t('col.homework')}</th>
                  <th className={th}>{t('col.payment')}</th>
                  <th className={th}>{t('col.status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {current.map((s) => (
                  <tr key={s.id} className="hover:bg-muted/40">
                    <td className={td}>
                      <Link href={`${BASE}/students/${s.id}`} className="flex min-w-0 items-center gap-3 font-medium hover:underline">
                        <Avatar name={fullName(s.profile)} />
                        <span className="min-w-0">
                          <span className="block truncate">{fullName(s.profile)}</span>
                          <span className="block truncate text-xs font-normal text-muted-foreground">
                            {[s.profile.level, ...s.groupIds.map((g) => groupName.get(g)).filter(Boolean)].join(' · ')}
                          </span>
                        </span>
                      </Link>
                    </td>
                    {/* Practice, cards, tests, homework and payments arrive in T2–T6: no invented numbers. */}
                    <td className={td} title={t('common.noData')}>
                      {none}
                    </td>
                    <td className={td}>{none}</td>
                    <td className={td}>{none}</td>
                    <td className={td}>{none}</td>
                    <td className={td}>{none}</td>
                    <td className={td}>
                      <PaymentCell rows={(billing.data?.rows ?? []).filter((r) => r.studentId === s.id)} money={money} none={none} />
                    </td>
                    <td className={td}>
                      <StatusBadge status={s.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
