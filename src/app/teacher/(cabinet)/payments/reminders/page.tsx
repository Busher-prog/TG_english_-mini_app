'use client';

import { BellRing, Copy, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useReminderLog, useReminderPreview, useReminderRules, useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { ReminderItem, ReminderLogItem, ReminderRules } from '@/client/types';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { Money } from '@/components/cabinet/money';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { Empty, Field, Loading, PageTitle, Panel, StudentPicker, TextArea, TextInput, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const LANGS = ['ru', 'uk', 'en'] as const;

function parseOffsets(v: string): number[] | null {
  const parts = v
    .split(/[,;\s]+/)
    .map((x) => x.replace('−', '-').replace(/^\+/, ''))
    .filter(Boolean);
  if (!parts.length || parts.length > 5 || parts.some((x) => !/^-?\d{1,2}$/.test(x))) return null;
  const n = parts.map(Number);
  return n.some((x) => x < -14 || x > 30) ? null : [...new Set(n)].sort((a, b) => a - b);
}
const showOffsets = (o: number[]) => o.map((x) => (x > 0 ? `+${x}` : String(x))).join(', ');

function StepLabel({ item }: { item: Pick<ReminderItem, 'kind' | 'step'> }) {
  const { t } = useCabinet();
  if (item.kind === 'package') return <>{t('rem.step.package')}</>;
  const s = item.step ?? 0;
  return <>{s < 0 ? t('rem.step.before', { n: -s }) : s === 0 ? t('rem.step.on') : t('rem.step.after', { n: s })}</>;
}

/** «Напоминания» (TEACHER_SPEC §8): the scenario, its preview, a test to oneself and the journal. */
export default function RemindersPage() {
  const { t } = useCabinet();
  const rules = useReminderRules();
  return (
    <>
      <PageTitle title={t('rem.title')} subtitle={t('rem.subtitle')} back={{ href: `${BASE}/payments`, label: t('nav.payments') }} />
      {rules.isPending ? <Loading rows={3} height="h-24" /> : rules.isError ? <CabinetFailed error={rules.error} onRetry={() => void rules.refetch()} /> : <Editor saved={rules.data} />}
    </>
  );
}

function Editor({ saved }: { saved: ReminderRules }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const students = useStudents();
  const save = useTeacherWrite('put_teacher_reminders_rules');
  const test = useTeacherWrite('post_teacher_reminders_test');
  const [draft, setDraft] = useState<ReminderRules>(saved);
  const [offsetsText, setOffsetsText] = useState(showOffsets(saved.offsets));
  const offsets = parseOffsets(offsetsText);
  const body = offsets ? { ...draft, offsets } : null;
  // The preview follows the form after a short pause.
  const [debounced, setDebounced] = useState(body);
  const key = JSON.stringify(body);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(key === 'null' ? null : (JSON.parse(key) as ReminderRules)), 400);
    return () => clearTimeout(id);
  }, [key]);
  const preview = useReminderPreview(debounced);
  const set = (patch: Partial<ReminderRules>) => setDraft({ ...draft, ...patch });
  const dirty = JSON.stringify({ ...saved }) !== JSON.stringify(body ?? {});

  const submit = () => {
    if (!body) return toast(t('rem.badOffsets'), 'error');
    save.mutate({ body }, { onSuccess: (r) => (setDraft(r), setOffsetsText(showOffsets(r.offsets)), toast(r.enabled ? t('rem.savedOn') : t('rem.savedOff'))), onError: (e) => toast(errorText(e), 'error') });
  };

  return (
    <div className="space-y-6">
      <Panel title={t('rem.rules')}>
        <div className="space-y-5">
          <label className="flex items-start gap-3 rounded-2xl border border-border p-4">
            <input type="checkbox" className="mt-1 size-4 accent-primary" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} data-testid="rem-enabled" />
            <span>
              <span className="block font-medium">{t('rem.enable')}</span>
              <span className="text-sm text-muted-foreground">{t('rem.enableHint')}</span>
            </span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t('rem.offsets')} htmlFor="rem-offsets" hint={t('rem.offsetsHint')}>
              <TextInput id="rem-offsets" value={offsetsText} onChange={(e) => setOffsetsText(e.target.value)} aria-invalid={!offsets} data-testid="rem-offsets" />
            </Field>
            <Field label={t('rem.sendAt')} htmlFor="rem-send">
              <TextInput id="rem-send" type="time" value={draft.sendAt} onChange={(e) => e.target.value && set({ sendAt: e.target.value })} />
            </Field>
            <Field label={t('rem.quietFrom')} htmlFor="rem-qf">
              <TextInput id="rem-qf" type="time" value={draft.quietFrom} onChange={(e) => e.target.value && set({ quietFrom: e.target.value })} />
            </Field>
            <Field label={t('rem.quietTo')} htmlFor="rem-qt">
              <TextInput id="rem-qt" type="time" value={draft.quietTo} onChange={(e) => e.target.value && set({ quietTo: e.target.value })} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={draft.packageNotices} onChange={(e) => set({ packageNotices: e.target.checked })} />
            {t('rem.packageNotices')}
          </label>
          <div>
            <p className="mb-1.5 text-sm font-medium text-muted-foreground">{t('rem.templates')}</p>
            <p className="mb-3 text-xs text-muted-foreground">{t('rem.templatesHint')}</p>
            <div className="grid gap-3 lg:grid-cols-3">
              {LANGS.map((l) => (
                <Field key={l} label={t(`rem.lang.${l}` as CabinetKey)} htmlFor={`rem-tpl-${l}`}>
                  <TextArea
                    id={`rem-tpl-${l}`}
                    rows={4}
                    maxLength={1000}
                    placeholder={t('rem.templatePlaceholder')}
                    value={draft.templates[l] ?? ''}
                    onChange={(e) => set({ templates: { ...draft.templates, [l]: e.target.value } })}
                    data-testid={`rem-tpl-${l}`}
                  />
                </Field>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-muted-foreground">{t('rem.excluded')}</p>
            <p className="mb-2 text-xs text-muted-foreground">{t('rem.excludedHint')}</p>
            <StudentPicker students={students.data ?? []} value={draft.excludedStudentIds} onChange={(ids) => set({ excludedStudentIds: ids })} />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={test.isPending}
              data-testid="rem-test"
              onClick={() => test.mutate({ body: {} }, { onSuccess: (r) => toast(r.ok ? t('rem.testSent') : t('rem.testNotLinked'), r.ok ? undefined : 'error'), onError: (e) => toast(errorText(e), 'error') })}
            >
              <Send className="size-4" /> {t('rem.test')}
            </Button>
            <Button size="sm" onClick={submit} disabled={save.isPending || !dirty} data-testid="rem-save">
              {t('common.save')}
            </Button>
          </div>
        </div>
      </Panel>

      <Panel title={t('rem.preview')} action={<span className="text-xs text-muted-foreground">{t('rem.previewHint')}</span>} bodyClassName="p-0">
        {!body ? (
          <p className="p-5 text-sm text-danger">{t('rem.badOffsets')}</p>
        ) : preview.isPending ? (
          <div className="p-5">
            <Loading rows={2} height="h-10" />
          </div>
        ) : preview.isError ? (
          <p className="p-5 text-sm text-danger">{errorText(preview.error)}</p>
        ) : preview.data.items.length === 0 ? (
          <div className="p-5">
            <Empty icon={BellRing} title={t('rem.previewEmpty')} hint={t('rem.previewEmptyHint')} />
          </div>
        ) : (
          <PreviewList items={preview.data.items} enabled={draft.enabled} />
        )}
      </Panel>

      <Journal />
    </div>
  );
}

function PreviewList({ items, enabled }: { items: ReminderItem[]; enabled: boolean }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  return (
    <ul className="divide-y divide-border" data-testid="rem-preview">
      {!enabled && <li className="bg-warning-soft px-5 py-2 text-xs">{t('rem.previewOff')}</li>}
      {items.map((i) => (
        <li key={`${i.payerId}:${i.date}:${i.currency}:${i.kind}`} className="px-5 py-3" data-testid="rem-item">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="w-36 shrink-0 font-medium tabular-nums">{fmt.dateTime(i.sendAt)}</span>
            <span className="font-medium">{i.payerName}</span>
            <span className="text-muted-foreground">{i.students.join(', ')}</span>
            {i.amountMinor > 0 && <Money minor={i.amountMinor} currency={i.currency} />}
            <Badge variant="muted">
              <StepLabel item={i} />
            </Badge>
            {i.final && <Badge variant="info">{t('rem.final')}</Badge>}
            {i.blocked && <Badge variant={i.blocked === 'daily_limit' ? 'warning' : 'danger'}>{t(`rem.blocked.${i.blocked}` as CabinetKey)}</Badge>}
          </div>
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-primary">{t('rem.text')}</summary>
            <pre className="mt-2 rounded-xl bg-muted p-3 text-sm whitespace-pre-wrap">{i.text}</pre>
            {i.blocked === 'not_linked' && (
              <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard?.writeText(i.text).then(() => toast(t('common.copied')))}>
                <Copy className="size-4" /> {t('remind.copy')}
              </Button>
            )}
          </details>
        </li>
      ))}
    </ul>
  );
}

const STATE_TONE: Record<ReminderLogItem['state'], 'success' | 'danger' | 'muted' | 'info' | 'warning'> = { planned: 'info', sent: 'success', cancelled: 'muted', failed: 'danger', unknown: 'warning' };

function Journal() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const log = useReminderLog();
  return (
    <Panel title={t('rem.journal')} bodyClassName="p-0">
      {log.isPending ? (
        <div className="p-5">
          <Loading rows={2} height="h-10" />
        </div>
      ) : log.isError ? (
        <CabinetFailed error={log.error} onRetry={() => void log.refetch()} />
      ) : log.data.length === 0 ? (
        <p className="p-5 text-sm text-muted-foreground">{t('rem.journalEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm" data-testid="rem-journal">
            <thead className="border-b border-border">
              <tr>
                <th className={th}>{t('rem.col.when')}</th>
                <th className={th}>{t('payer.title')}</th>
                <th className={th}>{t('rem.col.what')}</th>
                <th className={th}>{t('bill.col.amount')}</th>
                <th className={th}>{t('bill.col.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {log.data.map((l) => (
                <tr key={l.id}>
                  <td className={`${td} tabular-nums`}>{fmt.dateTime(l.sentAt ?? l.at)}</td>
                  <td className={td}>{l.payerName}</td>
                  <td className={td}>
                    {l.kind === 'auto' ? <StepLabel item={{ kind: 'auto', step: l.step ?? 0 }} /> : t(`rem.kind.${l.kind}` as CabinetKey)}
                  </td>
                  <td className={td}>{l.amountMinor !== undefined && l.currency ? <Money minor={l.amountMinor} currency={l.currency} /> : '—'}</td>
                  <td className={td}>
                    <Badge variant={STATE_TONE[l.state]}>{t(`rem.state.${l.state}` as CabinetKey)}</Badge>
                    {l.reason && <span className="block text-xs text-muted-foreground">{l.reason}</span>}
                    {l.state === 'unknown' && <span className="block text-xs text-warning">{t('rem.unknownHint')}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
