'use client';

import { AlertTriangle, CalendarClock, Check, Eye, Send } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { useGroups, useMessagePreview, useStudents, useTeacherWrite, useTemplates } from '@/client/teacher-hooks';
import type { MessageRecipient, ScheduledMessage, ScheduledMessageInput } from '@/client/types';
import { VARIABLES } from '@/domain/template';
import { Field, Panel, Select, StudentPicker, TextArea, TextInput } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { REASONS } from '../contacts';
import { useCabinet, type CabinetKey } from '../i18n';
import { BASE } from '../shell';
import { useErrorText, useFormat } from '../ui';

type Kind = ScheduledMessageInput['kind'];
type Audience = ScheduledMessageInput['audience'];
type Repeat = NonNullable<ScheduledMessageInput['repeat']>;

const ZONES = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'Europe/Prague', 'Europe/Vilnius', 'Europe/Chisinau', 'Europe/Riga', 'Europe/Tallinn', 'Asia/Tbilisi', 'America/New_York', 'America/Toronto'];

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv';
  } catch {
    return 'Europe/Kyiv';
  }
}

/** Local date and time in a zone, as the form shows them. */
function localParts(at: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export interface ReminderInitial {
  kind?: Kind;
  studentIds?: string[];
  edit?: ScheduledMessage;
}

export function ReminderForm({ initial }: { initial: ReminderInitial }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const students = useStudents();
  const groups = useGroups();
  const templates = useTemplates();
  const create = useTeacherWrite('post_teacher_messages_scheduled');
  const update = useTeacherWrite('put_teacher_messages_scheduled_id');
  const e = initial.edit;
  const [now] = useState(() => Date.now());
  const zone = e?.timezone ?? browserZone();
  const start = e?.nextAt ? localParts(new Date(e.nextAt), zone) : localParts(new Date(now + 3_600_000), zone);

  const [kind, setKind] = useState<Kind>(e?.kind ?? initial.kind ?? 'general');
  const [audience, setAudience] = useState<Audience>(e?.audience ?? 'students');
  const [studentIds, setStudentIds] = useState<string[]>(e?.studentIds ?? initial.studentIds ?? []);
  const [groupId, setGroupId] = useState(e?.groupId ?? '');
  const [templateId, setTemplateId] = useState(e?.templateId ?? '');
  const [body, setBody] = useState(e?.body ?? (initial.kind === 'payment' ? t('rf.defaultPayment') : ''));
  const [when, setWhen] = useState<'now' | 'later'>(e ? 'later' : 'now');
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [timezone, setTimezone] = useState(zone);
  const [repeat, setRepeat] = useState<Repeat>(e?.repeat ?? 'none');
  const [checked, setChecked] = useState<string | null>(null);
  const text = useRef<HTMLTextAreaElement>(null);

  const input: ScheduledMessageInput = useMemo(
    () => ({
      kind,
      audience,
      studentIds: audience === 'students' || audience === 'parents' ? studentIds : [],
      ...(audience === 'group' && groupId ? { groupId } : {}),
      body,
      ...(templateId ? { templateId } : {}),
      timezone,
      when,
      ...(when === 'later' ? { date, localTime: time, repeat } : { repeat: 'none' as const }),
    }),
    [kind, audience, studentIds, groupId, body, templateId, timezone, when, date, time, repeat],
  );
  const key = JSON.stringify(input);
  const checkedBody = useMemo(() => (checked ? (JSON.parse(checked) as ScheduledMessageInput) : null), [checked]);
  const preview = useMessagePreview(checkedBody);
  const fresh = checked !== null && checked === key;
  const ready = body.trim().length > 0 && (audience !== 'students' || studentIds.length > 0) && (audience !== 'group' || Boolean(groupId));
  const zones = ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES];
  const list = (templates.data ?? []).filter((x) => x.kind === kind);
  const busy = create.isPending || update.isPending;

  const insert = (v: string) => {
    const el = text.current;
    const marker = `{{${v}}}`;
    if (!el) return setBody((b) => b + marker);
    const [a, b] = [el.selectionStart, el.selectionEnd];
    setBody((x) => x.slice(0, a) + marker + x.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + marker.length, a + marker.length);
    });
  };

  const submit = () => {
    const done = (m: ScheduledMessage) => {
      toast(t(when === 'now' ? 'rf.sentToast' : 'rf.plannedToast'));
      router.push(when === 'now' ? `${BASE}/messages?view=log&schedule=${m.id}` : `${BASE}/messages?view=scheduled`);
    };
    const onError = (x: Error) => toast(errorText(x), 'error');
    if (e) update.mutate({ path: { id: e.id }, body: input }, { onSuccess: done, onError });
    else create.mutate({ body: input }, { onSuccess: done, onError });
  };

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-6">
        <Panel title={t('rf.step.audience')}>
          <div className="space-y-4">
            <Segmented
              ariaLabel={t('rf.kind')}
              className="mx-0 px-0"
              value={kind}
              onChange={(v) => {
                setKind(v);
                setTemplateId('');
              }}
              options={[
                { value: 'general', label: t('rf.kind.general') },
                { value: 'payment', label: t('rf.kind.payment') },
              ]}
            />
            <Segmented
              ariaLabel={t('rf.audience')}
              className="mx-0 px-0"
              value={audience}
              onChange={setAudience}
              options={(['students', 'group', 'parents', 'all'] as const).map((a) => ({ value: a, label: t(`rf.audience.${a}` as CabinetKey) }))}
            />
            {kind === 'payment' && <p className="text-xs text-muted-foreground">{t('rf.paymentRules')}</p>}
            {kind === 'general' && audience !== 'parents' && <p className="text-xs text-muted-foreground">{t('rf.studentsInApp')}</p>}
            {(audience === 'students' || audience === 'parents') && (
              <div className="space-y-2">
                {audience === 'parents' && <p className="text-xs text-muted-foreground">{t('rf.parentsHint')}</p>}
                <StudentPicker students={(students.data ?? []).filter((s) => s.status !== 'archived')} value={studentIds} onChange={setStudentIds} />
              </div>
            )}
            {audience === 'group' && (
              <Select aria-label={t('rf.audience.group')} value={groupId} onChange={(x) => setGroupId(x.target.value)} data-testid="rem-group">
                <option value="">{t('rf.pickGroup')}</option>
                {(groups.data ?? []).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        </Panel>

        <Panel title={t('rf.step.text')}>
          <div className="space-y-3">
            {list.length > 0 && (
              <Field label={t('rf.template')} htmlFor="rem-template" hint={templateId ? t('rf.templateCopy') : undefined}>
                <Select
                  id="rem-template"
                  value={templateId}
                  onChange={(x) => {
                    setTemplateId(x.target.value);
                    const tpl = list.find((y) => y.id === x.target.value);
                    if (tpl) setBody(tpl.body);
                  }}
                >
                  <option value="">{t('rf.ownText')}</option>
                  {list.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} · {x.locale.toUpperCase()}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <TextArea ref={text} value={body} onChange={(x) => setBody(x.target.value)} maxLength={1000} className="min-h-32" aria-label={t('rf.text')} data-testid="rem-text" />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{t('rf.insert')}</span>
              {VARIABLES[kind].map((v) => (
                <button key={v} type="button" onClick={() => insert(v)} className="rounded-full border border-border px-2.5 py-1 font-mono text-xs hover:bg-muted" title={t(`var.${v}` as CabinetKey)}>
                  {`{{${v}}}`}
                </button>
              ))}
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">{body.length} / 1000</span>
            </div>
          </div>
        </Panel>

        <Panel title={t('rf.step.when')}>
          <div className="space-y-4">
            <Segmented
              ariaLabel={t('rf.when')}
              className="mx-0 px-0"
              value={when}
              onChange={setWhen}
              options={[
                { value: 'now', label: t('rf.now') },
                { value: 'later', label: t('rf.later') },
              ]}
            />
            {when === 'later' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('rf.date')} htmlFor="rem-date">
                  <TextInput id="rem-date" type="date" value={date} onChange={(x) => setDate(x.target.value)} data-testid="rem-date" />
                </Field>
                <Field label={t('rf.time')} htmlFor="rem-time">
                  <TextInput id="rem-time" type="time" value={time} onChange={(x) => setTime(x.target.value)} data-testid="rem-time" />
                </Field>
                <Field label={t('rf.timezone')} htmlFor="rem-tz">
                  <Select id="rem-tz" value={timezone} onChange={(x) => setTimezone(x.target.value)}>
                    {zones.map((z) => (
                      <option key={z}>{z}</option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('rf.repeat')} htmlFor="rem-repeat">
                  <Select id="rem-repeat" value={repeat} onChange={(x) => setRepeat(x.target.value as Repeat)} data-testid="rem-repeat">
                    {(['none', 'daily', 'weekly', 'monthly'] as const).map((r) => (
                      <option key={r} value={r}>
                        {t(`rf.repeat.${r}` as CabinetKey)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}
          </div>
        </Panel>
      </div>

      <div className="space-y-4 xl:sticky xl:top-24">
        <Panel title={t('rf.step.preview')}>
          <div className="space-y-4" data-testid="rem-preview">
            <Button variant="outline" size="sm" disabled={!ready || preview.isFetching} onClick={() => setChecked(key)} data-testid="rem-check">
              <Eye className="size-4" /> {t(checked && !fresh ? 'rf.recheck' : 'rf.check')}
            </Button>
            {preview.isError && <p className="text-sm text-danger">{errorText(preview.error)}</p>}
            {preview.data && fresh && (
              <>
                <p className="text-sm" data-testid="rem-count">
                  {t('rf.count', { n: preview.data.count })}
                  {preview.data.skipped > 0 && <span className="text-warning"> · {t('rf.skipped', { n: preview.data.skipped })}</span>}
                </p>
                {preview.data.firstAt && <p className="text-xs text-muted-foreground">{t('rf.firstAt', { date: fmt.dateTime(preview.data.firstAt) })}</p>}
                {preview.data.recipients.some((r) => r.recentAt) && (
                  <p className="flex items-start gap-2 rounded-lg bg-warning-soft p-2 text-xs text-warning">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {t('rf.recent')}
                  </p>
                )}
                <ul className="max-h-[420px] space-y-2 overflow-y-auto">
                  {preview.data.recipients.map((r) => (
                    <PreviewRow key={r.key} r={r} />
                  ))}
                </ul>
              </>
            )}
          </div>
        </Panel>
        <Panel title={t('rf.step.confirm')}>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">{t(fresh ? (when === 'now' ? 'rf.confirmNow' : 'rf.confirmLater') : 'rf.checkFirst')}</p>
            <Button className="w-full" disabled={!fresh || !preview.data || preview.data.count === 0 || busy} onClick={submit} data-testid="rem-submit">
              {when === 'now' ? <Send className="size-4" /> : <CalendarClock className="size-4" />}
              {when === 'now' ? t('rf.sendN', { n: preview.data && fresh ? preview.data.count : 0 }) : t(e ? 'rf.saveChanges' : 'rf.plan')}
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function PreviewRow({ r }: { r: MessageRecipient }) {
  const { t } = useCabinet();
  const [open, setOpen] = useState(false);
  return (
    <li className="rounded-xl border border-border p-2.5 text-sm" data-testid="rem-recipient">
      <div className="flex items-center gap-2">
        {r.ok ? <Check className="size-4 shrink-0 text-success" /> : <AlertTriangle className="size-4 shrink-0 text-warning" />}
        <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
        <Badge variant="muted">{t(`rf.to.${r.kind}` as CabinetKey)}</Badge>
      </div>
      {r.kind !== 'student' && r.studentNames.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{r.studentNames.join(', ')}</p>}
      {!r.ok && r.reason && <p className="mt-1 text-xs text-warning">{REASONS.includes(r.reason) ? t(`reason.${r.reason}` as CabinetKey) : r.reason}</p>}
      {r.recentAt && <p className="mt-1 text-xs text-muted-foreground">{t('rf.recentOne')}</p>}
      {r.text && (
        <>
          <button type="button" className="mt-1 text-xs text-primary hover:underline" onClick={() => setOpen((x) => !x)}>
            {t(open ? 'rf.hideText' : 'rf.showText')}
          </button>
          {open && <p className="mt-1 whitespace-pre-wrap rounded-lg bg-muted p-2 text-xs">{r.text}</p>}
        </>
      )}
    </li>
  );
}
