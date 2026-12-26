'use client';

import { BellRing, Download, FileUp, Search, Send, Settings2, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { downloadExport, useBilling, useGroups, useReminderRules } from '@/client/teacher-hooks';
import type { BillingRow, Claim, Currency, CurrencyTotal } from '@/client/types';
import { CURRENCIES, ClaimDialog, PackageDialog, PaymentDialog } from '@/components/cabinet/billing-dialogs';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { HideMoneyToggle, Money, useMoney } from '@/components/cabinet/money';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { StudentBillingTab } from '@/components/cabinet/student-billing';
import { useToast } from '@/components/student/toast';
import { Empty, Loading, PageTitle, Panel, Select, TextInput, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DrawerContent, Sheet } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

type Status = 'all' | 'due' | 'overdue' | 'claims' | 'advance' | 'escalated' | 'noTelegram';
/** The five figures at the top; a click filters the table, a second click clears it. */
type Metric = 'charged' | 'received' | 'upcoming' | 'overdue' | 'claims';
const METRICS: { id: Metric; amount: (x: CurrencyTotal) => number; tone: string }[] = [
  { id: 'charged', amount: (x) => x.chargedMinor, tone: '' },
  { id: 'received', amount: (x) => x.receivedMinor, tone: 'text-success' },
  { id: 'upcoming', amount: (x) => x.upcomingMinor, tone: '' },
  { id: 'overdue', amount: (x) => x.overdueOpenMinor, tone: 'text-danger' },
  { id: 'claims', amount: (x) => x.claimsMinor, tone: 'text-warning' },
];
const byMetric: Record<Metric, (r: BillingRow) => boolean> = {
  charged: (r) => r.chargedMinor > 0,
  received: (r) => r.paidMinor > 0,
  upcoming: (r) => r.dueMinor > 0 && r.overdueMinor === 0 && r.claims === 0,
  overdue: (r) => r.overdueMinor > 0 && r.claims === 0,
  claims: (r) => r.claims > 0,
};
const firstOfMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('sv-SE');
};

/** «Финансы» (Lumy redesign §5; TEACHER_SPEC §8): five figures per currency, reminders, rows per student, details on the side. */
export default function PaymentsPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const money = useMoney();
  const groups = useGroups();
  const rules = useReminderRules();
  const toast = useToast();
  const errorText = useErrorText();
  const exportCsv = (kind: 'students' | 'progress' | 'payments') => void downloadExport(kind).catch((e: unknown) => toast(errorText(e), 'error'));
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [currency, setCurrency] = useState<Currency | ''>('');
  const [groupId, setGroupId] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const [metric, setMetric] = useState<Metric | null>(null);
  const [query, setQuery] = useState('');
  const billing = useBilling({ from, to, ...(currency ? { currency } : {}), ...(groupId ? { groupId } : {}) });
  const [pay, setPay] = useState<BillingRow | null>(null);
  const [pkg, setPkg] = useState<BillingRow | null>(null);
  const [claim, setClaim] = useState<Claim | null>(null);
  const [open, setOpen] = useState<BillingRow | null>(null);

  const q = query.trim().toLowerCase();
  const rows = (billing.data?.rows ?? []).filter(
    (r) =>
      (!metric || byMetric[metric](r)) &&
      (!q || r.name.toLowerCase().includes(q) || (r.payerName ?? '').toLowerCase().includes(q)) &&
      (status === 'due'
        ? r.dueMinor > 0
        : status === 'overdue'
          ? r.overdueMinor > 0
          : status === 'claims'
            ? r.claims > 0
            : status === 'advance'
              ? r.advanceMinor > 0
              : status === 'escalated'
                ? Boolean(r.escalated)
                : status === 'noTelegram'
                  ? !r.payerLinked
                  : true),
  );
  // The nearest automatic reminder across students, as the server plans it.
  const nextReminder = useMemo(() => (billing.data?.rows ?? []).map((r) => r.nextReminderOn).filter((x): x is string => Boolean(x)).sort()[0], [billing.data]);
  const totals = billing.data?.totals ?? [];

  return (
    <>
      <PageTitle
        title={t('nav.payments')}
        subtitle={t('bill.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href={`${BASE}/payments/import`} data-testid="to-import">
                <FileUp className="size-4" /> {t('imp.short')}
              </Link>
            </Button>
            <details className="relative">
              <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-sm font-semibold hover:bg-muted" data-testid="export">
                <Download className="size-4" /> {t('exp.button')}
              </summary>
              <div className="absolute right-0 z-30 mt-1 w-48 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-xl">
                {(['students', 'progress', 'payments'] as const).map((k) => (
                  <button key={k} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => exportCsv(k)} data-testid={`export-${k}`}>
                    {t(`exp.${k}` as CabinetKey)}
                  </button>
                ))}
              </div>
            </details>
            <HideMoneyToggle />
          </div>
        }
      />

      <div className="mb-5 flex flex-wrap items-end gap-2">
        <label className="flex flex-col text-xs text-muted-foreground">
          {t('bill.from')}
          <TextInput type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="mt-1 w-auto" />
        </label>
        <label className="flex flex-col text-xs text-muted-foreground">
          {t('bill.to')}
          <TextInput type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className="mt-1 w-auto" />
        </label>
        <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency | '')} className="w-auto" aria-label={t('pay.currency')} data-testid="bill-currency">
          <option value="">{t('bill.allCurrencies')}</option>
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
        {billing.data && <p className="ml-auto text-xs text-muted-foreground">{t('fin.asOf', { date: fmt.date(billing.data.asOf) })}</p>}
      </div>

      {billing.isPending ? (
        <Loading rows={4} height="h-16" />
      ) : billing.isError ? (
        <CabinetFailed error={billing.error} onRetry={() => void billing.refetch()} />
      ) : (
        <>
          <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5" data-testid="totals" aria-label={t('fin.metrics')}>
            {METRICS.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={metric === m.id}
                onClick={() => setMetric(metric === m.id ? null : m.id)}
                data-testid={`metric-${m.id}`}
                className={cn(
                  'rounded-2xl border bg-card p-4 text-left transition-colors last:max-lg:col-span-2 hover:border-primary/60 max-sm:p-3',
                  metric === m.id ? 'border-primary ring-1 ring-primary' : 'border-border',
                )}
              >
                <p className="text-sm text-muted-foreground">{t(`fin.m.${m.id}` as CabinetKey)}</p>
                {totals.length === 0 ? (
                  <p className="mt-1 text-2xl font-bold text-muted-foreground">—</p>
                ) : (
                  // Each currency on its own line: amounts in different currencies are never added up.
                  totals.map((x) => (
                    <p key={x.currency} className={cn('mt-1 text-2xl font-bold tabular-nums max-sm:text-lg', m.amount(x) ? m.tone : '')}>
                      <Money minor={m.amount(x)} currency={x.currency} className="tabular-nums" />
                    </p>
                  ))
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  {m.id === 'claims' ? t('fin.claimsCount', { n: totals.reduce((n, x) => n + x.claims, 0) }) : t(`fin.h.${m.id}` as CabinetKey)}
                </p>
              </button>
            ))}
          </section>
          {totals.length === 0 && <p className="mb-4 text-sm text-muted-foreground">{t('bill.noTotals')}</p>}

          <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 text-sm" data-testid="reminder-strip">
            <BellRing className={cn('size-4', rules.data?.enabled ? 'text-primary' : 'text-muted-foreground')} />
            <span className="font-medium">{rules.data ? t(rules.data.enabled ? 'fin.auto.on' : 'fin.auto.off') : t('fin.auto.title')}</span>
            {rules.data?.enabled && (
              <span className="text-muted-foreground">
                {nextReminder ? t('fin.auto.next', { date: fmt.date(nextReminder) }) : t('fin.auto.none')}
                {rules.data.excludedStudentIds.length > 0 && ` · ${t('fin.auto.excluded', { n: rules.data.excludedStudentIds.length })}`}
              </span>
            )}
            <span className="text-muted-foreground max-md:hidden">· {t('fin.auto.claimPause')}</span>
            <Button asChild size="sm" variant="outline" className="ml-auto">
              <Link href={`${BASE}/payments/reminders`} data-testid="to-reminders">
                <Settings2 className="size-4" /> {t('fin.auto.settings')}
              </Link>
            </Button>
          </div>

          {billing.data.claims.length > 0 && (
            <Panel title={t('bill.toCheck')} className="mb-6">
              <ul className="space-y-2" data-testid="claims">
                {billing.data.claims.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="mr-auto">
                      <span className="font-medium">{c.payerName}</span> · {c.studentNames.join(', ')} · {money(c.amountMinor, c.currency)}
                      <span className="ml-2 text-xs text-muted-foreground">{fmt.dateTime(c.createdAt)}</span>
                    </span>
                    <Button size="sm" onClick={() => setClaim(c)} data-testid="claim-open">
                      {t('claim.check')}
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="mr-2 text-lg font-semibold">{t('fin.payments')}</h2>
            <label className="relative max-sm:w-full">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('fin.search')} aria-label={t('fin.search')} className="w-64 pl-9 max-sm:w-full" data-testid="bill-search" />
            </label>
            {(groups.data?.length ?? 0) > 0 && (
              <Select value={groupId} onChange={(e) => setGroupId(e.target.value)} className="w-auto" aria-label={t('event.group')}>
                <option value="">{t('students.allGroups')}</option>
                {groups.data!.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            )}
            <Select value={status} onChange={(e) => setStatus(e.target.value as Status)} className="w-auto" aria-label={t('bill.col.status')} data-testid="bill-status">
              {(['all', 'due', 'overdue', 'claims', 'advance', 'escalated', 'noTelegram'] as Status[]).map((s) => (
                <option key={s} value={s}>
                  {t(`bill.filter.${s}` as CabinetKey)}
                </option>
              ))}
            </Select>
            {metric && (
              <button type="button" className="rounded-full bg-primary-soft px-3 py-1 text-xs font-medium text-primary" onClick={() => setMetric(null)} data-testid="metric-clear">
                {t(`fin.m.${metric}` as CabinetKey)} ✕
              </button>
            )}
          </div>

          {rows.length === 0 ? (
            <Empty icon={Wallet} title={t('bill.empty')} hint={t('bill.emptyHint')} />
          ) : (
            <div className="rounded-2xl border border-border bg-card">
              <table className="w-full text-sm" data-testid="bill-rows">
                <thead className="border-b border-border max-md:hidden">
                  <tr>
                    <th className={th}>{t('col.student')}</th>
                    <th className={th}>{t('payer.title')}</th>
                    <th className={th}>{t('fin.balance')}</th>
                    <th className={th}>{t('bill.col.due')}</th>
                    <th className={th}>{t('bill.col.status')}</th>
                    <th className={th}>{t('fin.nextReminder')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => (
                    <tr key={`${r.studentId}:${r.currency ?? ''}`} className="cursor-pointer hover:bg-muted/40 max-md:grid max-md:grid-cols-2 max-md:gap-1 max-md:py-2" data-testid="bill-row" onClick={() => setOpen(r)}>
                      <td className={cn(td, 'max-md:col-span-2 max-md:py-1')}>
                        <button type="button" className="text-left font-medium hover:underline" onClick={(e) => (e.stopPropagation(), setOpen(r))} data-testid="row-open">
                          {r.name}
                        </button>
                        {r.plan && (
                          <span className="block text-xs text-muted-foreground">
                            {t(`plan.kind.${r.plan.kind}` as CabinetKey)} · <Money minor={r.plan.priceMinor} currency={r.plan.currency} />
                            {r.packageRemaining !== undefined && ` · ${t('pkg.remaining')}: ${r.packageRemaining}`}
                          </span>
                        )}
                        {r.unbilledLessons > 0 && <span className="block text-xs text-danger">{t('pkg.unbilled', { n: r.unbilledLessons })}</span>}
                      </td>
                      <td className={cn(td, 'max-md:py-1')}>
                        {r.payerName ?? <span className="text-muted-foreground">—</span>}
                        {r.payerId && (
                          <span className={cn('block text-xs', r.payerLinked ? 'text-success' : 'text-muted-foreground')}>
                            <Send className="mr-1 inline size-3" />
                            {r.payerLinked ? t('fin.tgLinked') : t('payer.notLinked')}
                          </span>
                        )}
                      </td>
                      <td className={cn(td, 'max-md:py-1 max-md:text-right')}>
                        {r.dueMinor > 0 ? (
                          <span className={cn('font-semibold', r.overdueMinor > 0 && r.claims === 0 && 'text-danger')}>
                            <Money minor={r.dueMinor} currency={r.currency} />
                          </span>
                        ) : r.advanceMinor > 0 ? (
                          <span className="text-success">{t('bill.advance', { amount: money(r.advanceMinor, r.currency) })}</span>
                        ) : r.currency ? (
                          <Money minor={0} currency={r.currency} />
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {r.currency && r.chargedMinor > 0 && (
                          <span className="block text-xs text-muted-foreground">
                            {t('bill.paidOf', { paid: money(r.paidMinor, r.currency), charged: money(r.chargedMinor, r.currency) })}
                          </span>
                        )}
                      </td>
                      <td className={cn(td, 'max-md:py-1')}>{r.nextDueOn ? fmt.date(r.nextDueOn) : '—'}</td>
                      <td className={cn(td, 'max-md:py-1 max-md:text-right')}>
                        <RowStatus r={r} />
                      </td>
                      <td className={cn(td, 'text-xs text-muted-foreground max-md:hidden')}>
                        {r.claims > 0 ? t('fin.paused') : r.nextReminderOn ? fmt.date(r.nextReminderOn) : '—'}
                        {r.lastReminderAt && <span className="block">{t('fin.lastSent', { date: fmt.dateTime(r.lastReminderAt) })}</span>}
                      </td>
                      <td className={cn(td, 'text-right whitespace-nowrap max-md:col-span-2 max-md:py-1')} onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="ghost" onClick={() => setPay(r)} data-testid="row-pay">
                          {t('pay.short')}
                        </Button>
                        {r.plan?.kind === 'package' && (
                          <Button size="sm" variant="ghost" onClick={() => setPkg(r)}>
                            {t('pkg.addShort')}
                          </Button>
                        )}
                        {r.dueMinor > 0 && (
                          <Button asChild size="sm" variant="ghost" data-testid="row-remind">
                            <Link href={`${BASE}/messages/new?kind=payment&student=${r.studentId}`}>
                              <BellRing className="size-4" /> <span className="max-xl:sr-only">{t('fin.remindNow')}</span>
                            </Link>
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <Sheet open={Boolean(open)} onOpenChange={(o) => !o && setOpen(null)}>
        {open && (
          <DrawerContent title={open.name} description={open.payerName ? `${t('payer.title')}: ${open.payerName}` : t('fin.noPayer')} data-testid="bill-drawer">
            <StudentBillingTab studentId={open.studentId} name={open.name} />
            <Link href={`${BASE}/students/${open.studentId}?tab=payments`} className="mt-5 inline-block text-sm text-primary hover:underline">
              {t('fin.openProfile')}
            </Link>
          </DrawerContent>
        )}
      </Sheet>
      {pay && <PaymentDialog open onClose={() => setPay(null)} studentId={pay.studentId} currency={pay.currency ?? pay.plan?.currency ?? 'EUR'} dueMinor={pay.dueMinor} />}
      {pkg && <PackageDialog open onClose={() => setPkg(null)} studentId={pkg.studentId} {...(pkg.plan ? { plan: pkg.plan } : {})} />}
      <ClaimDialog claim={claim} onClose={() => setClaim(null)} />
    </>
  );
}

/** One status per row, always in words as well as colour. */
function RowStatus({ r }: { r: BillingRow }) {
  const { t } = useCabinet();
  if (r.escalated)
    return (
      <Badge variant="danger" data-testid="escalated">
        {t('bill.escalated')}
      </Badge>
    );
  if (r.claims > 0) return <Badge variant="warning">{t('fin.s.claim')}</Badge>;
  if (r.overdueMinor > 0) return <Badge variant="danger">{t('fin.s.overdue')}</Badge>;
  if (r.dueMinor > 0) return <Badge variant="default">{t('fin.s.due')}</Badge>;
  if (r.advanceMinor > 0) return <Badge variant="success">{t('fin.s.advance')}</Badge>;
  if (r.chargedMinor > 0) return <Badge variant="success">{t('fin.s.paid')}</Badge>;
  return <Badge variant="muted">{t('fin.s.none')}</Badge>;
}
