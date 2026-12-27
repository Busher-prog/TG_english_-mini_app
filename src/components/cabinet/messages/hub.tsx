'use client';

import { CalendarClock, FileText, History, Pencil, Plus, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useGroups, useMessageLog, useScheduled, useStudents, useTeacherWrite, useTemplates } from '@/client/teacher-hooks';
import type { MessageLogItem, MessageTemplate, ScheduledMessage } from '@/client/types';
import { render, unknownMarkers, VARIABLES, type TemplateKind } from '@/domain/template';
import { Empty, Field, Loading, Panel, Select, TextArea, TextInput, td, th } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { cn } from '@/lib/utils';
import { REASONS } from '../contacts';
import { useCabinet, type CabinetKey } from '../i18n';
import { BASE } from '../shell';
import { CabinetFailed, useErrorText, useFormat } from '../ui';

const STATUS_TONE: Record<MessageLogItem['status'], 'success' | 'warning' | 'danger' | 'muted' | 'info'> = {
  sent: 'success',
  scheduled: 'info',
  skipped: 'warning',
  failed: 'danger',
  unknown: 'muted',
};

function useAudience() {
  const { t } = useCabinet();
  const students = useStudents();
  const groups = useGroups();
  const names = new Map((students.data ?? []).map((s) => [s.id, s.profile.firstName]));
  return (m: ScheduledMessage) => {
    const picked = m.studentIds.map((id) => names.get(id) ?? '—');
    const base = t(`rf.audience.${m.audience}` as CabinetKey);
    if (m.audience === 'group') return `${base}: ${groups.data?.find((g) => g.id === m.groupId)?.name ?? '—'}`;
    return picked.length ? `${base}: ${picked.slice(0, 3).join(', ')}${picked.length > 3 ? ` +${picked.length - 3}` : ''}` : base;
  };
}

/** Planned messages: the next send, the repeat, edit and cancel. Done and cancelled ones below. */
export function ScheduledView() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useScheduled();
  const cancel = useTeacherWrite('delete_teacher_messages_scheduled_id');
  const audience = useAudience();
  if (list.isPending) return <Loading rows={3} />;
  if (list.isError) return <CabinetFailed error={list.error} onRetry={() => void list.refetch()} />;
  const active = list.data.filter((m) => m.status === 'active');
  const past = list.data.filter((m) => m.status !== 'active');
  if (!list.data.length)
    return (
      <Empty
        icon={CalendarClock}
        title={t('hub.scheduledEmpty')}
        hint={t('hub.scheduledEmptyHint')}
        action={
          <Button asChild size="sm">
            <Link href={`${BASE}/messages/new`}>
              <Plus className="size-4" /> {t('rf.title')}
            </Link>
          </Button>
        }
      />
    );
  const row = (m: ScheduledMessage) => (
    <tr key={m.id} className="hover:bg-muted/40" data-testid="scheduled-row">
      <td className={cn(td, 'whitespace-nowrap')}>
        {m.nextAt ? fmt.dateTime(m.nextAt) : m.lastRunAt ? fmt.dateTime(m.lastRunAt) : '—'}
        <span className="block text-xs text-muted-foreground">
          {t(`rf.repeat.${m.repeat}` as CabinetKey)} · {m.timezone}
        </span>
      </td>
      <td className={td}>
        <Badge variant={m.kind === 'payment' ? 'warning' : 'muted'}>{t(`rf.kind.${m.kind}` as CabinetKey)}</Badge>
        <span className="mt-1 block text-xs text-muted-foreground">{audience(m)}</span>
      </td>
      <td className={cn(td, 'max-w-md')}>
        <p className="line-clamp-2 text-sm">{m.body}</p>
      </td>
      <td className={td}>
        <Badge variant={m.status === 'active' ? 'info' : m.status === 'done' ? 'success' : 'muted'}>{t(`hub.status.${m.status}` as CabinetKey)}</Badge>
        {m.runs > 0 && (
          <Link href={`${BASE}/messages?view=log&schedule=${m.id}`} className="mt-1 block text-xs text-primary hover:underline">
            {t('hub.runs', { n: m.runs })}
          </Link>
        )}
      </td>
      <td className={cn(td, 'text-right whitespace-nowrap')}>
        {m.status === 'active' && (
          <>
            <Button asChild size="icon" variant="ghost" aria-label={t('common.edit')}>
              <Link href={`${BASE}/messages/new?edit=${m.id}`}>
                <Pencil className="size-4" />
              </Link>
            </Button>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t('hub.cancel')}
              data-testid="scheduled-cancel"
              disabled={cancel.isPending}
              onClick={() => {
                if (window.confirm(t('hub.cancelConfirm'))) cancel.mutate({ path: { id: m.id } }, { onSuccess: () => toast(t('hub.cancelled')), onError: (e) => toast(errorText(e), 'error') });
              }}
            >
              <X className="size-4" />
            </Button>
          </>
        )}
      </td>
    </tr>
  );
  const table = (rows: ScheduledMessage[]) => (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="border-b border-border">
          <tr>
            <th className={th}>{t('hub.col.when')}</th>
            <th className={th}>{t('hub.col.to')}</th>
            <th className={th}>{t('hub.col.text')}</th>
            <th className={th}>{t('col.status')}</th>
            <th className={th} />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{rows.map(row)}</tbody>
      </table>
    </div>
  );
  return (
    <div className="space-y-6" data-testid="scheduled-list">
      {active.length ? table(active) : <p className="text-sm text-muted-foreground">{t('hub.noActive')}</p>}
      {past.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-muted-foreground">{t('hub.past', { n: past.length })}</summary>
          <div className="mt-3">{table(past)}</div>
        </details>
      )}
    </div>
  );
}

/** What was sent to students and parents, when, and why something was not. */
export function LogView({ scheduleId }: { scheduleId?: string }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const log = useMessageLog();
  const [status, setStatus] = useState<'all' | MessageLogItem['status']>('all');
  if (log.isPending) return <Loading rows={4} />;
  if (log.isError) return <CabinetFailed error={log.error} onRetry={() => void log.refetch()} />;
  const rows = log.data.filter((r) => (!scheduleId || r.scheduleId === scheduleId) && (status === 'all' || r.status === status));
  return (
    <div className="space-y-4" data-testid="message-log">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          ariaLabel={t('col.status')}
          className="mx-0 px-0"
          value={status}
          onChange={setStatus}
          options={(['all', 'sent', 'scheduled', 'skipped', 'failed'] as const).map((s) => ({ value: s, label: s === 'all' ? t('common.all') : t(`hub.log.${s}` as CabinetKey) }))}
        />
        {scheduleId && (
          <Link href={`${BASE}/messages?view=log`} className="text-xs text-primary hover:underline">
            {t('hub.logAll')}
          </Link>
        )}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void log.refetch()}>
          {t('hub.refresh')}
        </Button>
      </div>
      {rows.length === 0 ? (
        <Empty icon={History} title={t('hub.logEmpty')} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-border">
              <tr>
                <th className={th}>{t('hub.col.time')}</th>
                <th className={th}>{t('hub.col.recipient')}</th>
                <th className={th}>{t('hub.col.kind')}</th>
                <th className={th}>{t('col.status')}</th>
                <th className={th}>{t('hub.col.error')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id} data-testid="log-row">
                  <td className={cn(td, 'whitespace-nowrap')}>{fmt.dateTime(r.at)}</td>
                  <td className={td}>
                    {r.recipient}
                    <span className="block text-xs text-muted-foreground">{t(`rf.to.${r.recipientKind}` as CabinetKey)}</span>
                  </td>
                  <td className={td}>{t(`hub.kind.${r.kind}` as CabinetKey)}</td>
                  <td className={td}>
                    <Badge variant={STATUS_TONE[r.status]}>{t(`hub.log.${r.status}` as CabinetKey)}</Badge>
                  </td>
                  <td className={cn(td, 'text-xs text-muted-foreground')}>{r.error ? (REASONS.includes(r.error) ? t(`reason.${r.error}` as CabinetKey) : r.error) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const SAMPLE: Record<string, CabinetKey> = {
  name: 'tpl.sample.name',
  teacher: 'tpl.sample.teacher',
  nextLesson: 'tpl.sample.nextLesson',
  lessonLink: 'tpl.sample.lessonLink',
  balance: 'tpl.sample.balance',
  currency: 'tpl.sample.currency',
  dueDate: 'tpl.sample.dueDate',
  period: 'tpl.sample.period',
};

/** Templates: name, type, language, text with the service's real variables, and a labelled example. */
export function TemplatesView() {
  const { t } = useCabinet();
  const list = useTemplates();
  const [editing, setEditing] = useState<MessageTemplate | 'new' | null>(null);
  if (list.isPending) return <Loading rows={3} />;
  if (list.isError) return <CabinetFailed error={list.error} onRetry={() => void list.refetch()} />;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" data-testid="templates">
      <div className="space-y-3">
        <Button size="sm" onClick={() => setEditing('new')} data-testid="template-new">
          <Plus className="size-4" /> {t('tpl.new')}
        </Button>
        {list.data.length === 0 ? (
          <Empty icon={FileText} title={t('tpl.empty')} hint={t('tpl.emptyHint')} />
        ) : (
          <ul className="space-y-2">
            {list.data.map((x) => (
              <li key={x.id}>
                <button
                  type="button"
                  onClick={() => setEditing(x)}
                  className={cn('w-full rounded-xl border border-border bg-card p-3 text-left hover:bg-muted/40', editing !== 'new' && editing?.id === x.id && 'ring-2 ring-primary')}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-medium">{x.name}</span>
                    <Badge variant={x.kind === 'payment' ? 'warning' : 'muted'}>{t(`rf.kind.${x.kind}` as CabinetKey)}</Badge>
                    <Badge variant="muted">{x.locale.toUpperCase()}</Badge>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm text-muted-foreground">{x.body}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && <TemplateEditor key={editing === 'new' ? 'new' : editing.id} template={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
    </div>
  );
}

function TemplateEditor({ template, onDone }: { template: MessageTemplate | null; onDone: () => void }) {
  const { t, locale } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useTeacherWrite('post_teacher_templates');
  const update = useTeacherWrite('put_teacher_templates_id');
  const remove = useTeacherWrite('delete_teacher_templates_id');
  const [name, setName] = useState(template?.name ?? '');
  const [kind, setKind] = useState<TemplateKind>(template?.kind ?? 'general');
  const [lang, setLang] = useState<MessageTemplate['locale']>(template?.locale ?? locale);
  const [body, setBody] = useState(template?.body ?? '');
  const unknown = unknownMarkers(body, kind);
  const example = render(body, Object.fromEntries(VARIABLES[kind].map((v) => [v, t(SAMPLE[v]!)])));
  const save = () => {
    const input = { name: name.trim(), kind, locale: lang, body };
    const done = () => {
      toast(t('tpl.saved'));
      onDone();
    };
    const onError = (e: Error) => toast(errorText(e), 'error');
    if (template) update.mutate({ path: { id: template.id }, body: input }, { onSuccess: done, onError });
    else create.mutate({ body: input }, { onSuccess: done, onError });
  };
  return (
    <Panel title={t(template ? 'tpl.edit' : 'tpl.new')}>
      <div className="space-y-4">
        <Field label={t('tpl.name')} htmlFor="tpl-name">
          <TextInput id="tpl-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="template-name" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('rf.kind')} htmlFor="tpl-kind">
            <Select id="tpl-kind" value={kind} onChange={(e) => setKind(e.target.value as TemplateKind)}>
              <option value="general">{t('rf.kind.general')}</option>
              <option value="payment">{t('rf.kind.payment')}</option>
            </Select>
          </Field>
          <Field label={t('tpl.language')} htmlFor="tpl-lang">
            <Select id="tpl-lang" value={lang} onChange={(e) => setLang(e.target.value as MessageTemplate['locale'])}>
              <option value="ru">RU</option>
              <option value="uk">UK</option>
              <option value="en">EN</option>
            </Select>
          </Field>
        </div>
        <Field label={t('rf.text')} htmlFor="tpl-body">
          <TextArea id="tpl-body" maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} className="min-h-32" data-testid="template-body" />
        </Field>
        <div className="flex flex-wrap gap-2">
          {VARIABLES[kind].map((v) => (
            <button key={v} type="button" onClick={() => setBody((b) => `${b}{{${v}}}`)} className="rounded-full border border-border px-2.5 py-1 font-mono text-xs hover:bg-muted" title={t(`var.${v}` as CabinetKey)}>
              {`{{${v}}}`}
            </button>
          ))}
        </div>
        {unknown.length > 0 && <p className="text-sm text-danger">{t('tpl.unknown', { list: unknown.map((x) => `{{${x}}}`).join(', ') })}</p>}
        {body.trim() && unknown.length === 0 && example && (
          <div className="rounded-xl bg-muted p-3">
            <p className="mb-1 text-xs font-medium text-muted-foreground">{t('tpl.example')}</p>
            <p className="text-sm whitespace-pre-wrap" data-testid="template-example">
              {example}
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={save} disabled={!name.trim() || !body.trim() || unknown.length > 0 || create.isPending || update.isPending} data-testid="template-save">
            {t('common.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone}>
            {t('common.cancel')}
          </Button>
          {template && (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-danger"
              onClick={() => window.confirm(t('tpl.deleteConfirm')) && remove.mutate({ path: { id: template.id } }, { onSuccess: onDone, onError: (e) => toast(errorText(e), 'error') })}
            >
              <Trash2 className="size-4" /> {t('common.delete')}
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}

