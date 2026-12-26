'use client';

import { BellRing, Download, FileUp, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { downloadExport, useBilling, useGroups } from '@/client/teacher-hooks';
import type { BillingRow, Claim, Currency } from '@/client/types';
import { CURRENCIES, ClaimDialog, PackageDialog, PaymentDialog, RemindButton } from '@/components/cabinet/billing-dialogs';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { HideMoneyToggle, Money, useMoney } from '@/components/cabinet/money';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { Empty, Loading, PageTitle, Panel, Select, TextInput, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

type Status = 'all' | 'due' | 'overdue' | 'claims' | 'advance' | 'escalated';
const firstOfMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('sv-SE');
};

/** «Оплаты» (TEACHER_SPEC §8): sums per currency, rows per student, claims to check. */
export default function PaymentsPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const money = useMoney();
  const groups = useGroups();
  const toast = useToast();
  const errorText = useErrorText();
  const exportCsv = (kind: 'students' | 'progress' | 'payments') => void downloadExport(kind).catch((e: unknown) => toast(errorText(e), 'error'));
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [currency, setCurrency] = useState<Currency | ''>('');
  const [groupId, setGroupId] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const billing = useBilling({ from, to, ...(currency ? { currency } : {}), ...(groupId ? { groupId } : {}) });
  const [pay, setPay] = useState<BillingRow | null>(null);
  const [pkg, setPkg] = useState<BillingRow | null>(null);
  const [claim, setClaim] = useState<Claim | null>(null);

  const rows = (billing.data?.rows ?? []).filter((r) =>
    status === 'due' ? r.dueMinor > 0 : status === 'overdue' ? r.overdueMinor > 0 : status === 'claims' ? r.claims > 0 : status === 'advance' ? r.advanceMinor > 0 : status === 'escalated' ? Boolean(r.escalated) : true,
  );

  return (
    <>
      <PageTitle
        title={t('nav.payments')}
        subtitle={t('bill.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href={`${BASE}/payments/reminders`} data-testid="to-reminders">
                <BellRing className="size-4" /> {t('rem.title')}
              </Link>
            </Button>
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

      {billing.isPending ? (
        <Loading rows={4} height="h-16" />
      ) : billing.isError ? (
        <CabinetFailed error={billing.error} onRetry={() => void billing.refetch()} />
      ) : (
        <>
          <section className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="totals">
            {billing.data.totals.length === 0 && <p className="text-sm text-muted-foreground">{t('bill.noTotals')}</p>}
            {billing.data.totals.map((x) => (
              <div key={x.currency} className="rounded-2xl border border-border bg-card p-4">
                <p className="text-sm font-semibold">{x.currency}</p>
                <dl className="mt-2 grid grid-cols-2 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t('bill.received')}</dt>
                  <dd className="text-right">
                    <Money minor={x.receivedMinor} currency={x.currency} />
                  </dd>
                  <dt className="text-muted-foreground">{t('bill.due')}</dt>
                  <dd className="text-right">
                    <Money minor={x.dueMinor} currency={x.currency} />
                  </dd>
                  <dt className="text-muted-foreground">{t('bill.overdue')}</dt>
                  <dd className={`text-right ${x.overdueMinor ? 'text-danger' : ''}`}>
                    <Money minor={x.overdueMinor} currency={x.currency} />
                  </dd>
                  <dt className="text-muted-foreground">{t('bill.claims')}</dt>
                  <dd className="text-right">{x.claims}</dd>
                </dl>
              </div>
            ))}
          </section>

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

          <div className="mb-4 flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted-foreground">
              {t('bill.from')}
              <TextInput type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="mt-1 w-auto" />
            </label>
            <label className="text-xs text-muted-foreground">
              {t('bill.to')}
              <TextInput type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className="mt-1 w-auto" />
            </label>
            <Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency | '')} className="w-auto" aria-label={t('pay.currency')}>
              <option value="">{t('bill.allCurrencies')}</option>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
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
              {(['all', 'due', 'overdue', 'claims', 'advance', 'escalated'] as Status[]).map((s) => (
                <option key={s} value={s}>
                  {t(`bill.filter.${s}` as CabinetKey)}
                </option>
              ))}
            </Select>
          </div>

          {rows.length === 0 ? (
            <Empty icon={Wallet} title={t('bill.empty')} hint={t('bill.emptyHint')} />
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-border bg-card">
              <table className="w-full min-w-[1080px] text-sm" data-testid="bill-rows">
                <thead className="border-b border-border">
                  <tr>
                    <th className={th}>{t('col.student')}</th>
                    <th className={th}>{t('payer.title')}</th>
                    <th className={th}>{t('plan.title')}</th>
                    <th className={th}>{t('pkg.remaining')}</th>
                    <th className={th}>{t('bill.col.charged')}</th>
                    <th className={th}>{t('bill.col.confirmed')}</th>
                    <th className={th}>{t('bill.due')}</th>
                    <th className={th}>{t('bill.col.due')}</th>
                    <th className={th}>{t('bill.col.reminder')}</th>
                    <th className={th} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r) => (
                    <tr key={`${r.studentId}:${r.currency ?? ''}`} className="hover:bg-muted/40" data-testid="bill-row">
                      <td className={td}>
                        <Link href={`${BASE}/students/${r.studentId}?tab=payments`} className="font-medium hover:underline">
                          {r.name}
                        </Link>
                      </td>
                      <td className={td}>
                        {r.payerName ?? <span className="text-muted-foreground">—</span>}
                        {r.payerId && !r.payerLinked && <span className="block text-xs text-muted-foreground">{t('payer.notLinked')}</span>}
                      </td>
                      <td className={td}>
                        {r.plan ? (
                          <>
                            {t(`plan.kind.${r.plan.kind}` as CabinetKey)} · <Money minor={r.plan.priceMinor} currency={r.plan.currency} />
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={td}>
                        {r.packageRemaining !== undefined ? <span className={r.packageRemaining <= 1 ? 'font-semibold text-warning' : ''}>{r.packageRemaining}</span> : '—'}
                        {r.unbilledLessons > 0 && <span className="block text-xs text-danger">{t('pkg.unbilled', { n: r.unbilledLessons })}</span>}
                      </td>
                      <td className={td}>
                        <Money minor={r.chargedMinor} currency={r.currency} />
                      </td>
                      <td className={td}>
                        <Money minor={r.paidMinor} currency={r.currency} />
                      </td>
                      <td className={td}>
                        <span className={r.overdueMinor > 0 ? 'font-semibold text-danger' : r.dueMinor > 0 ? 'font-semibold' : ''}>
                          <Money minor={r.dueMinor} currency={r.currency} />
                        </span>
                        {r.advanceMinor > 0 && <span className="block text-xs text-success">{t('bill.advance', { amount: money(r.advanceMinor, r.currency) })}</span>}
                        {r.claims > 0 && <Badge variant="warning">{t('bill.claimShort')}</Badge>}
                        {r.escalated && (
                          <Badge variant="danger" data-testid="escalated">
                            {t('bill.escalated')}
                          </Badge>
                        )}
                      </td>
                      <td className={td}>{r.nextDueOn ? fmt.date(r.nextDueOn) : '—'}</td>
                      <td className={`${td} text-xs text-muted-foreground`}>
                        {r.lastReminderAt ? fmt.dateTime(r.lastReminderAt) : '—'}
                        {r.nextReminderOn && <span className="block text-foreground">{t('bill.nextReminder', { date: fmt.date(r.nextReminderOn) })}</span>}
                      </td>
                      <td className={`${td} text-right whitespace-nowrap`}>
                        <Button size="sm" variant="ghost" onClick={() => setPay(r)} data-testid="row-pay">
                          {t('pay.short')}
                        </Button>
                        {r.plan?.kind === 'package' && (
                          <Button size="sm" variant="ghost" onClick={() => setPkg(r)}>
                            {t('pkg.addShort')}
                          </Button>
                        )}
                        {r.dueMinor > 0 && <RemindButton payerId={r.payerId} currency={r.currency} remind={undefined} size="icon" />}
                        <Button asChild size="sm" variant="ghost">
                          <Link href={`${BASE}/students/${r.studentId}?tab=payments`}>{t('bill.history')}</Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {pay && <PaymentDialog open onClose={() => setPay(null)} studentId={pay.studentId} currency={pay.currency ?? pay.plan?.currency ?? 'EUR'} dueMinor={pay.dueMinor} />}
      {pkg && <PackageDialog open onClose={() => setPkg(null)} studentId={pkg.studentId} {...(pkg.plan ? { plan: pkg.plan } : {})} />}
      <ClaimDialog claim={claim} onClose={() => setClaim(null)} />
    </>
  );
}
