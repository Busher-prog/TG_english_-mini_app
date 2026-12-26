'use client';

import { AlertTriangle, Check, Copy, Link2, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { usePayers, useRecipients, useStudentReport, useTeacherWrite } from '@/client/teacher-hooks';
import type { Invite, Payer, Recipient, Student } from '@/client/types';
import { Field, Loading, Panel, Select, TextArea, TextInput } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCabinet, type CabinetKey } from './i18n';
import { useErrorText, useFormat } from './ui';

export const REASONS = ['unknown_age', 'no_parent', 'parent_pending', 'parent_not_linked', 'student_not_linked', 'minor_self_payer', 'no_payer', 'paused', 'report_off', 'archived', 'already_today', 'no_debt', 'claim_pending', 'missing_value'];

/**
 * «Получатель отчёта» and «Плательщик» (Lumy redesign §6): two separate roles. The age on the day
 * of sending decides who gets reports; the tariff decides who pays. Each problem comes with what
 * the teacher can do about it.
 */
export function ContactsPanel({ student: s }: { student: Student }) {
  const { t } = useCabinet();
  const r = useRecipients(s.id);
  const payers = usePayers();
  const pathname = usePathname();
  if (r.isPending || payers.isPending)
    return (
      <Panel title={t('contacts.title')}>
        <Loading rows={2} height="h-8" />
      </Panel>
    );
  if (r.isError || payers.isError) return null;
  const data = r.data;
  const byId = new Map(payers.data.map((p) => [p.id, p]));
  const reportParent = data.reportParentId ? byId.get(data.reportParentId) : undefined;
  const ageLine =
    data.adult === 'unknown' ? t('contacts.ageUnknown') : t(data.adult === 'yes' ? 'contacts.ageAdult' : 'contacts.ageMinor', { n: data.age ?? 0 });

  return (
    <Panel title={t('contacts.title')}>
      <div className="space-y-5" data-testid="contacts">
        <p className="text-xs text-muted-foreground" data-testid="contacts-age">
          {ageLine}
        </p>
        <section className="space-y-2" data-testid="contacts-report">
          <h3 className="text-sm font-semibold">{t('contacts.report')}</h3>
          <RecipientLine r={data.report} />
          {data.adult !== 'yes' && (
            <ParentFlow student={s} parent={reportParent} parents={payers.data.filter((p) => p.kind === 'parent')} reportOff={data.reportMode === 'off'} />
          )}
          <ReportMode studentId={s.id} mode={data.reportMode} />
        </section>
        <section className="space-y-2 border-t border-border pt-4" data-testid="contacts-payer">
          <h3 className="text-sm font-semibold">{t('contacts.payer')}</h3>
          <RecipientLine r={data.payer} />
          <p className="text-xs text-muted-foreground">{t('contacts.payerHint')}</p>
          <Button asChild size="sm" variant="outline">
            <Link href={`${pathname}?tab=payments`}>{t('contacts.changePayer')}</Link>
          </Button>
        </section>
      </div>
    </Panel>
  );
}

function RecipientLine({ r }: { r: Recipient }) {
  const { t } = useCabinet();
  const who = r.name ? `${r.name} · ${t(r.to === 'parent' ? 'contacts.parent' : 'contacts.studentSelf')}` : '';
  if (r.ok)
    return (
      <div className="space-y-1">
        <p className="flex items-center gap-2 text-sm font-medium text-success">
          <Check className="size-4 shrink-0" /> {who}
        </p>
        {r.reason && <p className="text-xs text-warning">{t(`reason.${r.reason}.hint` as CabinetKey)}</p>}
      </div>
    );
  return (
    <div className="space-y-1" data-testid="recipient-problem">
      {who && <p className="text-sm">{who}</p>}
      <p className="flex items-start gap-2 text-sm text-warning">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <span>
          <span className="font-medium">{t(`reason.${r.reason ?? 'no_payer'}` as CabinetKey)}</span>
          <span className="block text-xs text-muted-foreground">{t(`reason.${r.reason ?? 'no_payer'}.hint` as CabinetKey)}</span>
        </span>
      </p>
    </div>
  );
}

function ReportMode({ studentId, mode }: { studentId: string; mode: 'auto' | 'off' }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const put = useTeacherWrite('put_teacher_students_id_recipients');
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">
      <input
        type="checkbox"
        checked={mode === 'off'}
        disabled={put.isPending}
        data-testid="report-off"
        onChange={(e) => put.mutate({ path: { id: studentId }, body: { reportMode: e.target.checked ? 'off' : 'auto' } }, { onError: (x) => toast(errorText(x), 'error') })}
      />
      {t('contacts.reportOff')}
    </label>
  );
}

/** «Подключить родителя» → personal one-time link → the parent opens the bot → the teacher confirms. */
function ParentFlow({ student: s, parent, parents, reportOff }: { student: Student; parent?: Payer; parents: Payer[]; reportOff: boolean }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const add = useTeacherWrite('post_teacher_students_id_parent');
  const invite = useTeacherWrite('post_teacher_payers_id_invite');
  const confirm = useTeacherWrite('post_teacher_payers_id_confirm');
  const disconnect = useTeacherWrite('post_teacher_payers_id_disconnect');
  const choose = useTeacherWrite('put_teacher_students_id_recipients');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [link, setLink] = useState<Invite | null>(null);
  const [copied, setCopied] = useState(false);
  if (reportOff) return null;
  const onError = (e: Error) => toast(errorText(e), 'error');
  const sendLink = (id: string) => invite.mutate({ path: { id } }, { onSuccess: setLink, onError });
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the link stays visible to copy by hand */
    }
  };
  const others = parents.filter((p) => p.id !== parent?.id);

  if (!parent)
    return adding ? (
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(
            { path: { id: s.id }, body: { name: name.trim() } },
            {
              onSuccess: (p) => {
                setAdding(false);
                sendLink(p.id);
              },
              onError,
            },
          );
        }}
      >
        <Field label={t('contacts.parentName')} htmlFor="parent-name">
          <TextInput id="parent-name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('contacts.parentNameHint')} data-testid="parent-name" />
        </Field>
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={!name.trim() || add.isPending} data-testid="parent-create">
            {t('contacts.createLink')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    ) : (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setAdding(true)} data-testid="parent-connect">
          <UserPlus className="size-4" /> {t('contacts.connectParent')}
        </Button>
        {others.length > 0 && (
          <Select
            aria-label={t('contacts.pickParent')}
            className="h-9 w-auto text-sm"
            value=""
            onChange={(e) => e.target.value && choose.mutate({ path: { id: s.id }, body: { reportParentId: e.target.value } }, { onError })}
          >
            <option value="">{t('contacts.pickParent')}</option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        )}
      </div>
    );

  return (
    <div className="space-y-2 rounded-xl bg-muted/50 p-3" data-testid="parent-flow">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{parent.name}</span>
        <Badge variant={parent.linked ? 'success' : parent.pending ? 'warning' : 'muted'} data-testid="parent-state">
          {t(parent.linked ? 'contacts.state.linked' : parent.pending ? 'contacts.state.pending' : link || parent.inviteExpiresAt ? 'contacts.state.waiting' : 'contacts.state.none')}
        </Badge>
      </div>
      {parent.pending && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t('contacts.pendingHint')}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => confirm.mutate({ path: { id: parent.id }, body: { decision: 'confirm' } }, { onError })} disabled={confirm.isPending} data-testid="parent-confirm">
              {t('contacts.confirm')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => confirm.mutate({ path: { id: parent.id }, body: { decision: 'reject' } }, { onError })} disabled={confirm.isPending}>
              {t('contacts.reject')}
            </Button>
          </div>
        </div>
      )}
      {!parent.linked && !parent.pending && (
        <div className="space-y-2">
          {link ? (
            <>
              <div className="flex gap-2">
                <TextInput readOnly value={link.url} aria-label={t('contacts.link')} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" data-testid="parent-link" />
                <Button variant="outline" size="icon" onClick={copy} aria-label={t('common.copy')}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('contacts.linkHint', { date: fmt.dateTime(link.expiresAt) })}</p>
            </>
          ) : (
            parent.inviteExpiresAt && (
              <p className="text-xs text-muted-foreground">
                {new Date(parent.inviteExpiresAt) > new Date() ? t('contacts.linkValid', { date: fmt.dateTime(parent.inviteExpiresAt) }) : t('contacts.linkExpired')}
              </p>
            )
          )}
          <Button size="sm" variant="outline" onClick={() => sendLink(parent.id)} disabled={invite.isPending} data-testid="parent-invite">
            <Link2 className="size-4" /> {t(link || parent.inviteExpiresAt ? 'contacts.newLink' : 'contacts.createLink')}
          </Button>
        </div>
      )}
      {(parent.linked || parent.pending) && (
        <Button size="sm" variant="ghost" className="text-danger" onClick={() => disconnect.mutate({ path: { id: parent.id } }, { onError })} disabled={disconnect.isPending} data-testid="parent-disconnect">
          {t('contacts.disconnect')}
        </Button>
      )}
      <button type="button" className="block text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => choose.mutate({ path: { id: s.id }, body: { reportParentId: '' } }, { onError })}>
        {t('contacts.otherParent')}
      </button>
    </div>
  );
}

/** Monthly report: when, to whom, the optional teacher comment and how the last one went. */
export function ReportPanel({ student: s }: { student: Student }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const report = useStudentReport(s.id);
  const save = useTeacherWrite('put_teacher_students_id_report');
  const [draft, setDraft] = useState<string | null>(null);
  if (report.isPending || report.isError) return null;
  const r = report.data;
  const text = draft ?? r.comment;
  return (
    <Panel title={t('report.title')}>
      <div className="space-y-3" data-testid="report-panel">
        {!r.enabled ? (
          <p className="text-sm text-muted-foreground">
            {t('report.off')}{' '}
            <Link href="/teacher/settings#automation" className="text-primary hover:underline">
              {t('report.turnOn')}
            </Link>
          </p>
        ) : (
          <p className="text-sm">{t('report.next', { date: fmt.date(r.sendOn) })}</p>
        )}
        <RecipientLine r={r.recipient} />
        {r.last && (
          <p className="text-xs text-muted-foreground" data-testid="report-last">
            {t('report.last', { month: r.last.month.slice(5, 7) + '.' + r.last.month.slice(0, 4) })}: {t(`report.status.${r.last.status}` as CabinetKey)}
            {r.last.reason ? ` — ${REASONS.includes(r.last.reason) ? t(`reason.${r.last.reason}` as CabinetKey) : r.last.reason}` : ''}
          </p>
        )}
        <Field label={t('report.comment')} hint={t('report.commentHint')} htmlFor="report-comment">
          <TextArea id="report-comment" maxLength={1000} value={text} onChange={(e) => setDraft(e.target.value)} className="min-h-20" data-testid="report-comment" />
        </Field>
        <Button
          size="sm"
          variant="outline"
          disabled={draft === null || draft === r.comment || save.isPending}
          onClick={() =>
            save.mutate(
              { path: { id: s.id }, body: { comment: text } },
              {
                onSuccess: () => {
                  setDraft(null);
                  toast(t('report.saved'));
                },
                onError: (e) => toast(errorText(e), 'error'),
              },
            )
          }
          data-testid="report-save"
        >
          {t('common.save')}
        </Button>
      </div>
    </Panel>
  );
}
