'use client';

import { Copy, Send } from 'lucide-react';
import { useState } from 'react';
import { usePayers, useTeacherWrite } from '@/client/teacher-hooks';
import type { BillingPlan, Charge, Claim, Currency, MissedPolicy, PlanKind, Remindable } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Field, Select, TextInput } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useCabinet, type CabinetKey } from './i18n';
import { parseMinor, toInput, useMoney } from './money';
import { useErrorText } from './ui';

export const CURRENCIES: Currency[] = ['EUR', 'UAH', 'USD'];
const METHODS = ['transfer', 'card', 'cash', 'other'] as const;
const today = () => new Date().toLocaleDateString('sv-SE');

function Actions({ onCancel, onSave, pending, testId, label }: { onCancel: () => void; onSave: () => void; pending: boolean; testId?: string; label?: string }) {
  const { t } = useCabinet();
  return (
    <div className="flex justify-end gap-2 pt-1">
      <Button variant="ghost" size="sm" onClick={onCancel}>
        {t('common.cancel')}
      </Button>
      <Button size="sm" onClick={onSave} disabled={pending} data-testid={testId}>
        {label ?? t('common.save')}
      </Button>
    </div>
  );
}

function AmountField({ value, onChange, currency, onCurrency, id = 'amount' }: { value: string; onChange: (v: string) => void; currency: Currency; onCurrency?: (c: Currency) => void; id?: string }) {
  const { t } = useCabinet();
  return (
    <Field label={t('pay.amount')} htmlFor={id}>
      <div className="flex gap-2">
        <TextInput id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className="flex-1" data-testid="pay-amount" />
        {onCurrency ? (
          <Select value={currency} onChange={(e) => onCurrency(e.target.value as Currency)} className="w-24" aria-label={t('pay.currency')}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        ) : (
          <span className="grid w-16 place-items-center rounded-xl border border-border text-sm">{currency}</span>
        )}
      </div>
    </Field>
  );
}

/** «Отметить оплату» / «Частичная оплата» / refund: the amount due is filled in, the teacher checks it. */
export function PaymentDialog({
  open,
  onClose,
  studentId,
  currency: initialCurrency,
  dueMinor,
  chargeIds,
  refund,
}: {
  open: boolean;
  onClose: () => void;
  studentId: string;
  currency: Currency;
  dueMinor: number;
  chargeIds?: string[];
  refund?: boolean;
}) {
  const { t } = useCabinet();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={refund ? t('pay.refundTitle') : t('pay.title')} description={refund ? t('pay.refundHint') : t('pay.hint')}>
        {open && <PaymentForm studentId={studentId} currency={initialCurrency} dueMinor={dueMinor} {...(chargeIds ? { chargeIds } : {})} refund={Boolean(refund)} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function PaymentForm({ studentId, currency: c0, dueMinor, chargeIds, refund, onDone }: { studentId: string; currency: Currency; dueMinor: number; chargeIds?: string[]; refund: boolean; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const money = useMoney();
  const pay = useTeacherWrite('post_teacher_payments');
  const [currency, setCurrency] = useState(c0);
  const [value, setValue] = useState(dueMinor > 0 ? toInput(dueMinor) : '');
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<(typeof METHODS)[number]>('transfer');
  const [note, setNote] = useState('');
  const minor = parseMinor(value);
  const save = () => {
    if (!minor) return toast(t('pay.badAmount'), 'error');
    pay.mutate(
      { body: { studentId, currency, amountMinor: minor, paidOn, method, ...(note.trim() ? { note: note.trim() } : {}), ...(refund ? { kind: 'refund' as const } : {}), ...(chargeIds?.length ? { chargeIds } : {}) } },
      { onSuccess: () => (toast(refund ? t('pay.refunded') : t('pay.saved')), onDone()), onError: (e) => toast(errorText(e), 'error') },
    );
  };
  return (
    <div className="space-y-4">
      <AmountField value={value} onChange={setValue} currency={currency} onCurrency={chargeIds?.length ? undefined : setCurrency} />
      {!refund && dueMinor > 0 && minor !== null && minor !== dueMinor && (
        <p className="text-xs text-muted-foreground" data-testid="pay-diff">
          {minor < dueMinor ? t('pay.partial', { left: money(dueMinor - minor, currency, true) }) : t('pay.advance', { extra: money(minor - dueMinor, currency, true) })}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('pay.date')} htmlFor="pay-date">
          <TextInput id="pay-date" type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label={t('pay.method')} htmlFor="pay-method">
          <Select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`pay.method.${m}` as CabinetKey)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={t('pay.note')} htmlFor="pay-note">
        <TextInput id="pay-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Actions onCancel={onDone} onSave={save} pending={pay.isPending} testId="pay-save" label={refund ? t('pay.refund') : t('pay.confirm', { amount: minor ? money(minor, currency, true) : '' })} />
    </div>
  );
}

/** «Добавить пакет»: active after payment; an opening package (moved from Notion) is active at once. */
export function PackageDialog({ open, onClose, studentId, plan }: { open: boolean; onClose: () => void; studentId: string; plan?: BillingPlan }) {
  const { t } = useCabinet();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('pkg.title')}>{open && <PackageForm studentId={studentId} {...(plan ? { plan } : {})} onDone={onClose} />}</DialogContent>
    </Dialog>
  );
}

function PackageForm({ studentId, plan, onDone }: { studentId: string; plan?: BillingPlan; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useTeacherWrite('post_teacher_packages');
  const [size, setSize] = useState(plan?.packageSize ?? 8);
  const [currency, setCurrency] = useState<Currency>(plan?.currency ?? 'EUR');
  const [price, setPrice] = useState(plan?.kind === 'package' ? toInput(plan.priceMinor) : '');
  const [expires, setExpires] = useState('');
  const [opening, setOpening] = useState(false);
  const [used, setUsed] = useState(0);
  const save = () => {
    const minor = parseMinor(price || '0');
    if (minor === null) return toast(t('pay.badAmount'), 'error');
    create.mutate(
      { body: { studentId, size, priceMinor: minor, currency, ...(expires ? { expiresOn: expires } : {}), ...(opening ? { opening: true, usedBefore: used } : {}) } },
      { onSuccess: (k) => (toast(k.state === 'active' ? t('pkg.active') : t('pkg.pending')), onDone()), onError: (e) => toast(errorText(e), 'error') },
    );
  };
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('pkg.size')} htmlFor="pkg-size">
          <TextInput id="pkg-size" type="number" min={1} max={200} value={size} onChange={(e) => setSize(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} />
        </Field>
        <Field label={t('pkg.expires')} htmlFor="pkg-exp">
          <TextInput id="pkg-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
        </Field>
      </div>
      <AmountField id="pkg-price" value={price} onChange={setPrice} currency={currency} onCurrency={setCurrency} />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={opening} onChange={(e) => setOpening(e.target.checked)} className="size-4 accent-primary" data-testid="pkg-opening" />
        {t('pkg.opening')}
      </label>
      {opening && (
        <Field label={t('pkg.used')} htmlFor="pkg-used" hint={t('pkg.openingHint')}>
          <TextInput id="pkg-used" type="number" min={0} max={size} value={used} onChange={(e) => setUsed(Math.max(0, Math.min(size, Number(e.target.value) || 0)))} />
        </Field>
      )}
      {!opening && <p className="text-xs text-muted-foreground">{t('pkg.hint')}</p>}
      <Actions onCancel={onDone} onSave={save} pending={create.isPending} testId="pkg-save" />
    </div>
  );
}

/** Tariff and payer. A new tariff applies to future charges only. */
export function PlanDialog({ open, onClose, studentId, studentName, plan }: { open: boolean; onClose: () => void; studentId: string; studentName: string; plan?: BillingPlan }) {
  const { t } = useCabinet();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('plan.title')} description={t('plan.hint')} className="max-w-xl">
        {open && <PlanForm studentId={studentId} studentName={studentName} {...(plan ? { plan } : {})} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function PlanForm({ studentId, studentName, plan, onDone }: { studentId: string; studentName: string; plan?: BillingPlan; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const payers = usePayers();
  const createPayer = useTeacherWrite('post_teacher_payers');
  const save = useTeacherWrite('put_teacher_students_id_plan');
  const parents = (payers.data ?? []).filter((p) => p.kind === 'parent');
  const self = (payers.data ?? []).find((p) => p.studentId === studentId);
  const [payer, setPayer] = useState<string>(plan?.payerId ?? 'self');
  const [parentName, setParentName] = useState('');
  const [kind, setKind] = useState<PlanKind>(plan?.kind ?? 'lesson');
  const [currency, setCurrency] = useState<Currency>(plan?.currency ?? 'EUR');
  const [price, setPrice] = useState(plan ? toInput(plan.priceMinor) : '');
  const [size, setSize] = useState(plan?.packageSize ?? 8);
  const [monthDay, setMonthDay] = useState(plan?.monthDay ?? 1);
  const [dueDays, setDueDays] = useState(plan?.dueDays ?? 3);
  const [missed, setMissed] = useState<MissedPolicy>(plan?.missed ?? 'ask');
  const [startsOn, setStartsOn] = useState(today());

  const submit = async () => {
    const minor = parseMinor(price || '0');
    if (minor === null) return toast(t('pay.badAmount'), 'error');
    try {
      let payerId = payer === self?.id ? payer : payer;
      if (payer === 'self') payerId = (await createPayer.mutateAsync({ body: { kind: 'student', name: studentName, studentId } })).id;
      if (payer === 'new') {
        if (!parentName.trim()) return toast(t('plan.parentName'), 'error');
        payerId = (await createPayer.mutateAsync({ body: { kind: 'parent', name: parentName.trim(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } })).id;
      }
      await save.mutateAsync({
        path: { id: studentId },
        body: { payerId, kind, currency, priceMinor: minor, dueDays, missed, startsOn, ...(kind === 'package' ? { packageSize: size } : {}), ...(kind === 'month' ? { monthDay } : {}) },
      });
      toast(t('plan.saved'));
      onDone();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="space-y-4">
      <Field label={t('plan.payer')} htmlFor="plan-payer">
        <Select id="plan-payer" value={payer === self?.id ? 'self' : payer} onChange={(e) => setPayer(e.target.value)} data-testid="plan-payer">
          <option value="self">{t('plan.payerSelf', { name: studentName })}</option>
          {parents.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          <option value="new">{t('plan.payerNew')}</option>
        </Select>
      </Field>
      {payer === 'new' && (
        <Field label={t('plan.parentName')} htmlFor="plan-parent">
          <TextInput id="plan-parent" value={parentName} maxLength={120} onChange={(e) => setParentName(e.target.value)} data-testid="plan-parent" />
        </Field>
      )}
      <Field label={t('plan.kind')} htmlFor="plan-kind">
        <Select id="plan-kind" value={kind} onChange={(e) => setKind(e.target.value as PlanKind)} data-testid="plan-kind">
          {(['lesson', 'package', 'month'] as PlanKind[]).map((k) => (
            <option key={k} value={k}>
              {t(`plan.kind.${k}` as CabinetKey)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <AmountField id="plan-price" value={price} onChange={setPrice} currency={currency} onCurrency={setCurrency} />
        {kind === 'package' && (
          <Field label={t('pkg.size')} htmlFor="plan-size">
            <TextInput id="plan-size" type="number" min={1} max={200} value={size} onChange={(e) => setSize(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} />
          </Field>
        )}
        {kind === 'month' && (
          <Field label={t('plan.monthDay')} htmlFor="plan-day">
            <TextInput id="plan-day" type="number" min={1} max={28} value={monthDay} onChange={(e) => setMonthDay(Math.max(1, Math.min(28, Number(e.target.value) || 1)))} />
          </Field>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('plan.dueDays')} htmlFor="plan-due">
          <TextInput id="plan-due" type="number" min={0} max={60} value={dueDays} onChange={(e) => setDueDays(Math.max(0, Math.min(60, Number(e.target.value) || 0)))} />
        </Field>
        <Field label={t('plan.missed')} htmlFor="plan-missed">
          <Select id="plan-missed" value={missed} onChange={(e) => setMissed(e.target.value as MissedPolicy)}>
            {(['ask', 'free', 'charge'] as MissedPolicy[]).map((m) => (
              <option key={m} value={m}>
                {t(`plan.missed.${m}` as CabinetKey)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('plan.startsOn')} htmlFor="plan-start">
          <TextInput id="plan-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
        </Field>
      </div>
      <Actions onCancel={onDone} onSave={() => void submit()} pending={save.isPending || createPayer.isPending} testId="plan-save" />
    </div>
  );
}

/** «Перенести срок». */
export function DueDialog({ charge, onClose }: { charge: Charge | null; onClose: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const move = useTeacherWrite('put_teacher_charges_id');
  const [dueOn, setDueOn] = useState('');
  return (
    <Dialog open={Boolean(charge)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('charge.move')}>
        {charge && (
          <div className="space-y-4">
            <Field label={t('charge.dueOn')} htmlFor="due-on">
              <TextInput id="due-on" type="date" defaultValue={charge.dueOn} onChange={(e) => setDueOn(e.target.value)} />
            </Field>
            <Actions
              onCancel={onClose}
              pending={move.isPending}
              onSave={() =>
                move.mutate({ path: { id: charge.id }, body: { dueOn: dueOn || charge.dueOn } }, { onSuccess: () => (toast(t('common.saved')), onClose()), onError: (e) => toast(errorText(e), 'error') })
              }
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Cancel a charge or a payment with a reason (correction as a separate operation). */
export function VoidDialog({ target, onClose }: { target: { kind: 'charge' | 'payment'; id: string } | null; onClose: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const voidCharge = useTeacherWrite('post_teacher_charges_id_void');
  const voidPayment = useTeacherWrite('post_teacher_payments_id_void');
  const [reason, setReason] = useState('');
  const save = () => {
    if (!target || !reason.trim()) return toast(t('void.reasonRequired'), 'error');
    const opts = { onSuccess: () => (toast(t('void.done')), setReason(''), onClose()), onError: (e: Error) => toast(errorText(e), 'error') };
    if (target.kind === 'charge') voidCharge.mutate({ path: { id: target.id }, body: { reason: reason.trim() } }, opts);
    else voidPayment.mutate({ path: { id: target.id }, body: { reason: reason.trim() } }, opts);
  };
  return (
    <Dialog open={Boolean(target)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={target?.kind === 'payment' ? t('void.payment') : t('void.charge')} description={target?.kind === 'payment' ? t('void.paymentHint') : t('void.chargeHint')}>
        <div className="space-y-4">
          <Field label={t('void.reason')} htmlFor="void-reason">
            <TextInput id="void-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} data-testid="void-reason" />
          </Field>
          <Actions onCancel={onClose} onSave={save} pending={voidCharge.isPending || voidPayment.isPending} testId="void-save" />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** «Подтвердить перевод» or reject a «Я оплатил» with a reason the payer receives. */
export function ClaimDialog({ claim, onClose }: { claim: Claim | null; onClose: () => void }) {
  const { t } = useCabinet();
  const money = useMoney();
  const toast = useToast();
  const errorText = useErrorText();
  const resolve = useTeacherWrite('post_teacher_payment_claims_id_resolve');
  const [value, setValue] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [nextDue, setNextDue] = useState('');
  const done = () => {
    setValue('');
    setRejecting(false);
    setReason('');
    setNextDue('');
    onClose();
  };
  if (!claim) return <Dialog open={false} />;
  const confirm = () => {
    const minor = parseMinor(value || toInput(claim.amountMinor));
    if (!minor) return toast(t('pay.badAmount'), 'error');
    resolve.mutate({ path: { id: claim.id }, body: { decision: 'confirm', amountMinor: minor, paidOn, method: 'transfer' } }, { onSuccess: () => (toast(t('claim.confirmed')), done()), onError: (e) => toast(errorText(e), 'error') });
  };
  const reject = () => {
    if (!reason.trim()) return toast(t('void.reasonRequired'), 'error');
    resolve.mutate({ path: { id: claim.id }, body: { decision: 'reject', reason: reason.trim(), ...(nextDue ? { dueOn: nextDue } : {}) } }, { onSuccess: () => (toast(t('claim.rejected')), done()), onError: (e) => toast(errorText(e), 'error') });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && done()}>
      <DialogContent title={t('claim.title')} description={t('claim.hint')}>
        <div className="space-y-4">
          <p className="text-sm">
            <span className="font-medium">{claim.payerName}</span> · {claim.studentNames.join(', ')} · {money(claim.amountMinor, claim.currency, true)}
          </p>
          {!rejecting ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <AmountField id="claim-amount" value={value || toInput(claim.amountMinor)} onChange={setValue} currency={claim.currency} />
                <Field label={t('pay.date')} htmlFor="claim-date">
                  <TextInput id="claim-date" type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} />
                </Field>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setRejecting(true)}>
                  {t('claim.reject')}
                </Button>
                <Button size="sm" onClick={confirm} disabled={resolve.isPending} data-testid="claim-confirm">
                  {t('claim.confirm')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <Field label={t('claim.reason')} htmlFor="claim-reason" hint={t('claim.reasonHint')}>
                <TextInput id="claim-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <Field label={t('claim.nextDue')} htmlFor="claim-next" hint={t('claim.nextDueHint')}>
                <TextInput id="claim-next" type="date" value={nextDue} min={today()} onChange={(e) => setNextDue(e.target.value)} />
              </Field>
              <Actions onCancel={() => setRejecting(false)} onSave={reject} pending={resolve.isPending} label={t('claim.reject')} />
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** «Напомнить»: sends when it can; otherwise says why and offers the text to copy. */
export function RemindButton({ payerId, currency, remind, size = 'sm' }: { payerId: string | undefined; currency: Currency | undefined; remind: Remindable | undefined; size?: 'sm' | 'icon' }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const send = useTeacherWrite('post_teacher_payers_id_remind');
  const [copyOpen, setCopyOpen] = useState<Remindable | null>(null);
  const click = () => {
    if (!payerId || !currency) return toast(t('remind.no_payer'), 'error');
    if (remind && !remind.ok) return setCopyOpen(remind);
    send.mutate(
      { path: { id: payerId }, query: { currency } },
      { onSuccess: (r) => (r.ok ? toast(t('remind.queued')) : setCopyOpen(r)), onError: (e) => toast(errorText(e), 'error') },
    );
  };
  return (
    <>
      <Button size={size === 'icon' ? 'icon' : 'sm'} variant="outline" onClick={click} disabled={send.isPending} aria-label={t('remind.button')} data-testid="remind">
        <Send className="size-4" /> {size === 'icon' ? null : t('remind.button')}
      </Button>
      <Dialog open={Boolean(copyOpen)} onOpenChange={(o) => !o && setCopyOpen(null)}>
        <DialogContent title={t('remind.button')} description={copyOpen?.reason ? t(`remind.${copyOpen.reason}` as CabinetKey) : undefined}>
          {copyOpen?.text ? (
            <div className="space-y-3">
              <pre className="rounded-xl bg-muted p-3 text-sm whitespace-pre-wrap" data-testid="remind-text">
                {copyOpen.text}
              </pre>
              <div className="flex justify-end">
                <Button size="sm" onClick={() => void navigator.clipboard?.writeText(copyOpen.text!).then(() => toast(t('common.copied')))}>
                  <Copy className="size-4" /> {t('remind.copy')}
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
