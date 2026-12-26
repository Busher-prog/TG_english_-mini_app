'use client';

import { Copy, Link2, Package as PackageIcon, Pause, Play, Plus, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useReminderRules, useStudentBilling, useTeacherWrite } from '@/client/teacher-hooks';
import type { Charge, Claim, Currency } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Empty, Loading, Panel, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ClaimDialog, DueDialog, PackageDialog, PaymentDialog, PlanDialog, RemindButton, VoidDialog } from './billing-dialogs';
import { useCabinet, type CabinetKey } from './i18n';
import { HideMoneyToggle, Money, useMoney } from './money';
import { CabinetFailed, useErrorText, useFormat } from './ui';

export function ChargeBadge({ c }: { c: Charge }) {
  const { t } = useCabinet();
  if (c.status === 'voided') return <Badge variant="muted">{t('charge.status.voided')}</Badge>;
  if (c.overdue) return <Badge variant="danger">{t('charge.overdue')}</Badge>;
  return <Badge variant={c.status === 'paid' ? 'success' : c.status === 'partial' ? 'warning' : 'default'}>{t(`charge.status.${c.status}` as CabinetKey)}</Badge>;
}

/** The student's money (TEACHER_SPEC §8): tariff, payer, balances by currency, history. */
export function StudentBillingTab({ studentId, name }: { studentId: string; name: string }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const b = useStudentBilling(studentId);
  const invite = useTeacherWrite('post_teacher_payers_id_invite');
  const pause = useTeacherWrite('put_teacher_payers_id');
  const rules = useReminderRules();
  const saveRules = useTeacherWrite('put_teacher_reminders_rules');
  const excluded = rules.data?.excludedStudentIds.includes(studentId) ?? false;
  const [plan, setPlan] = useState(false);
  const [pay, setPay] = useState<{ currency: Currency; due: number; refund?: boolean; chargeIds?: string[] } | null>(null);
  const [pkg, setPkg] = useState(false);
  const [due, setDue] = useState<Charge | null>(null);
  const [voiding, setVoiding] = useState<{ kind: 'charge' | 'payment'; id: string } | null>(null);
  const [claim, setClaim] = useState<Claim | null>(null);
  const [link, setLink] = useState<string | null>(null);

  if (b.isPending) return <Loading rows={3} height="h-24" />;
  if (b.isError) return <CabinetFailed error={b.error} onRetry={() => void b.refetch()} />;
  const d = b.data;
  const mainCurrency: Currency = d.balances.find((x) => x.dueMinor > 0)?.currency ?? d.plan?.currency ?? 'EUR';
  const mainDue = d.balances.find((x) => x.currency === mainCurrency)?.dueMinor ?? 0;
  const active = d.packages.filter((k) => k.state === 'active');
  const remaining = active.reduce((n, k) => n + k.remaining, 0);
  const pending = d.claims.filter((c) => c.status === 'pending');

  return (
    <div className="@container min-w-0 space-y-5" data-testid="student-billing">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setPay({ currency: mainCurrency, due: mainDue })} data-testid="pay-open">
          <Wallet className="size-4" /> {t('pay.mark')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setPkg(true)} data-testid="pkg-open">
          <PackageIcon className="size-4" /> {t('pkg.add')}
        </Button>
        <RemindButton payerId={d.payer?.id} currency={mainCurrency} remind={d.remind} />
        <span className="ml-auto" />
        <HideMoneyToggle />
      </div>

      {pending.length > 0 && (
        <div className="rounded-2xl border border-warning/40 bg-warning-soft p-4">
          {pending.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="mr-auto">{t('claim.line', { payer: c.payerName, amount: money(c.amountMinor, c.currency), date: fmt.dateTime(c.createdAt) })}</span>
              <Button size="sm" onClick={() => setClaim(c)} data-testid="claim-open">
                {t('claim.check')}
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="grid items-start gap-5 @3xl:grid-cols-2">
        <Panel
          title={t('plan.title')}
          action={
            <Button size="sm" variant="ghost" onClick={() => setPlan(true)} data-testid="plan-open">
              {d.plan ? t('common.edit') : t('plan.set')}
            </Button>
          }
        >
          {d.plan ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm" data-testid="plan">
              <dt className="text-muted-foreground">{t('plan.kind')}</dt>
              <dd>{t(`plan.kind.${d.plan.kind}` as CabinetKey)}</dd>
              <dt className="text-muted-foreground">{t('plan.price')}</dt>
              <dd>
                <Money minor={d.plan.priceMinor} currency={d.plan.currency} />
                {d.plan.kind === 'package' ? ` · ${t('pkg.lessons', { n: d.plan.packageSize ?? 0 })}` : ''}
              </dd>
              <dt className="text-muted-foreground">{t('plan.missed')}</dt>
              <dd>{t(`plan.missed.${d.plan.missed}` as CabinetKey)}</dd>
              <dt className="text-muted-foreground">{t('plan.dueDays')}</dt>
              <dd>{d.plan.dueDays}</dd>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">{t('plan.none')}</p>
          )}
        </Panel>

        <Panel title={t('payer.title')}>
          {d.payer ? (
            <div className="space-y-3 text-sm" data-testid="payer">
              <p className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.payer.kind === 'student' ? t('plan.payerSelf', { name }) : d.payer.name}</span>
                <Badge variant={d.payer.linked ? 'success' : 'muted'}>{d.payer.linked ? t('payer.linked') : t('payer.notLinked')}</Badge>
                {d.payer.paused && <Badge variant="warning">{t('payer.paused')}</Badge>}
              </p>
              {d.lastReminderAt && <p className="text-xs text-muted-foreground">{t('payer.lastReminder', { date: fmt.dateTime(d.lastReminderAt) })}</p>}
              {rules.data && (
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={!excluded}
                    disabled={saveRules.isPending}
                    data-testid="auto-reminders"
                    onChange={(e) => {
                      const ids = rules.data!.excludedStudentIds.filter((x) => x !== studentId);
                      saveRules.mutate({ body: { excludedStudentIds: e.target.checked ? ids : [...ids, studentId] } }, { onError: (err) => toast(errorText(err), 'error') });
                    }}
                  />
                  {rules.data.enabled ? t('payer.auto') : t('payer.autoOff')}
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {d.payer.kind === 'parent' && !d.payer.linked && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={invite.isPending}
                    data-testid="payer-invite"
                    onClick={() => invite.mutate({ path: { id: d.payer!.id } }, { onSuccess: (r) => setLink(r.url), onError: (e) => toast(errorText(e), 'error') })}
                  >
                    <Link2 className="size-4" /> {t('payer.invite')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pause.isPending}
                  onClick={() => pause.mutate({ path: { id: d.payer!.id }, body: { paused: !d.payer!.paused } }, { onError: (e) => toast(errorText(e), 'error') })}
                >
                  {d.payer.paused ? <Play className="size-4" /> : <Pause className="size-4" />} {d.payer.paused ? t('payer.resume') : t('payer.pause')}
                </Button>
              </div>
              {link && (
                <div className="flex items-center gap-2 rounded-xl bg-muted p-2">
                  <code className="min-w-0 flex-1 truncate text-xs" data-testid="payer-link">
                    {link}
                  </code>
                  <Button size="icon" variant="ghost" aria-label={t('common.copy')} onClick={() => void navigator.clipboard?.writeText(link).then(() => toast(t('common.copied')))}>
                    <Copy className="size-4" />
                  </Button>
                </div>
              )}
              {d.payer.kind === 'parent' && !d.payer.linked && <p className="text-xs text-muted-foreground">{t('payer.inviteHint')}</p>}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('payer.none')}</p>
          )}
        </Panel>
      </div>

      <div className="grid gap-3 @lg:grid-cols-2 @4xl:grid-cols-3" data-testid="balances">
        {d.balances.map((x) => (
          <div key={x.currency} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{t('bill.due')}</p>
            <p className="text-2xl font-semibold">
              <Money minor={x.dueMinor} currency={x.currency} />
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t('bill.paidOf', { paid: money(x.paidMinor, x.currency), charged: money(x.chargedMinor, x.currency) })}
              {x.overdueMinor > 0 && <span className="text-danger"> · {t('bill.overdueAmount', { amount: money(x.overdueMinor, x.currency) })}</span>}
              {x.advanceMinor > 0 && <span className="text-success"> · {t('bill.advance', { amount: money(x.advanceMinor, x.currency) })}</span>}
            </p>
            {x.advanceMinor > 0 && (
              <button type="button" className="mt-1 text-xs text-primary hover:underline" onClick={() => setPay({ currency: x.currency, due: x.advanceMinor, refund: true })}>
                {t('pay.refund')}
              </button>
            )}
          </div>
        ))}
        {(d.plan?.kind === 'package' || d.packages.length > 0) && (
          <div className="rounded-2xl border border-border bg-card p-4" data-testid="package-left">
            <p className="text-xs text-muted-foreground">{t('pkg.remaining')}</p>
            <p className={`text-2xl font-semibold ${remaining <= 1 ? 'text-warning' : ''}`}>{remaining}</p>
            {remaining <= 1 && <p className="text-xs text-warning">{remaining === 0 ? t('pkg.empty') : t('pkg.lastOne')}</p>}
            {d.unbilledLessons > 0 && <p className="text-xs text-danger">{t('pkg.unbilled', { n: d.unbilledLessons })}</p>}
          </div>
        )}
      </div>

      {d.packages.length > 0 && (
        <Panel title={t('pkg.list')} bodyClassName="p-0">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border">
              {d.packages.map((k) => (
                <tr key={k.id}>
                  <td className={td}>{t('pkg.lessons', { n: k.size })}</td>
                  <td className={td}>{t('pkg.usedOf', { used: k.used, size: k.size })}</td>
                  <td className={td}>
                    <Money minor={k.priceMinor} currency={k.currency} />
                  </td>
                  <td className={td}>
                    <Badge variant={k.state === 'active' ? 'success' : k.state === 'pending' ? 'warning' : 'muted'}>{t(`pkg.state.${k.state}` as CabinetKey)}</Badge>
                    {k.opening && <span className="ml-2 text-xs text-muted-foreground">{t('pkg.openingShort')}</span>}
                  </td>
                  <td className={td}>{k.expiresOn ? fmt.date(k.expiresOn) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      <Panel title={t('bill.charges')} bodyClassName="p-0">
        {d.charges.length === 0 ? (
          <div className="p-5">
            <Empty icon={Plus} title={t('bill.noCharges')} hint={t('bill.noChargesHint')} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm" data-testid="charges">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>{t('bill.col.what')}</th>
                  <th className={th}>{t('bill.col.amount')}</th>
                  <th className={th}>{t('bill.col.paid')}</th>
                  <th className={th}>{t('bill.col.due')}</th>
                  <th className={th}>{t('bill.col.status')}</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.charges.map((c) => (
                  <tr key={c.id} className={c.status === 'voided' ? 'text-muted-foreground' : ''}>
                    <td className={td}>
                      {t(`charge.kind.${c.kind}` as CabinetKey)}
                      {c.title ? <span className="ml-1 text-xs text-muted-foreground">{c.title}</span> : null}
                      {c.voidReason && <span className="block text-xs">{c.voidReason}</span>}
                    </td>
                    <td className={td}>
                      <Money minor={c.amountMinor} currency={c.currency} />
                    </td>
                    <td className={td}>
                      <Money minor={c.paidMinor} currency={c.currency} />
                    </td>
                    <td className={td}>{fmt.date(c.dueOn)}</td>
                    <td className={td}>
                      <ChargeBadge c={c} />
                    </td>
                    <td className={`${td} text-right whitespace-nowrap`}>
                      {(c.status === 'open' || c.status === 'partial') && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setPay({ currency: c.currency, due: c.amountMinor - c.paidMinor, chargeIds: [c.id] })}>
                            {t('pay.short')}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setDue(c)}>
                            {t('charge.move')}
                          </Button>
                        </>
                      )}
                      {c.status !== 'voided' && !c.eventId && (
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => setVoiding({ kind: 'charge', id: c.id })}>
                          {t('void.short')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title={t('bill.payments')} bodyClassName="p-0">
        {d.payments.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">{t('bill.noPayments')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm" data-testid="payments">
              <tbody className="divide-y divide-border">
                {d.payments.map((p) => (
                  <tr key={p.id} className={p.voidedAt ? 'text-muted-foreground line-through' : ''}>
                    <td className={td}>{fmt.date(p.paidOn)}</td>
                    <td className={td}>
                      {p.kind === 'refund' ? '−' : ''}
                      <Money minor={p.amountMinor} currency={p.currency} />
                    </td>
                    <td className={td}>
                      {t(`pay.method.${p.method}` as CabinetKey)}
                      {p.claimId ? ` · ${t('claim.short')}` : ''}
                      {p.note ? <span className="block text-xs text-muted-foreground">{p.note}</span> : null}
                      {p.voidReason && <span className="block text-xs no-underline">{p.voidReason}</span>}
                    </td>
                    <td className={`${td} text-xs text-muted-foreground`}>{t('bill.enteredAt', { date: fmt.dateTime(p.createdAt) })}</td>
                    <td className={`${td} text-right`}>
                      {!p.voidedAt && (
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => setVoiding({ kind: 'payment', id: p.id })}>
                          {t('void.correct')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <PlanDialog open={plan} onClose={() => setPlan(false)} studentId={studentId} studentName={name} {...(d.plan ? { plan: d.plan } : {})} />
      {pay && (
        <PaymentDialog
          open
          onClose={() => setPay(null)}
          studentId={studentId}
          currency={pay.currency}
          dueMinor={pay.due}
          {...(pay.chargeIds ? { chargeIds: pay.chargeIds } : {})}
          {...(pay.refund ? { refund: true } : {})}
        />
      )}
      <PackageDialog open={pkg} onClose={() => setPkg(false)} studentId={studentId} {...(d.plan ? { plan: d.plan } : {})} />
      <DueDialog charge={due} onClose={() => setDue(null)} />
      <VoidDialog target={voiding} onClose={() => setVoiding(null)} />
      <ClaimDialog claim={claim} onClose={() => setClaim(null)} />
    </div>
  );
}
