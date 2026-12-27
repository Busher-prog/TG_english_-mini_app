'use client';

import Link from 'next/link';
import { useAutomation, useTeacherWrite } from '@/client/teacher-hooks';
import type { AutomationSettings, AutomationStatus } from '@/client/types';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { useErrorText, useFormat } from '@/components/cabinet/ui';
import { Loading, Panel, Select, TextInput } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Switch } from '@/components/ui/switch';

type Key = AutomationStatus['items'][number]['key'];

/** «Уведомления и автоматизация» (Lumy §7): what goes out automatically, when next, and why it is paused. */
export function AutomationPanel() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const status = useAutomation();
  const save = useTeacherWrite('put_teacher_automation');
  if (status.isPending)
    return (
      <Panel title={t('auto.title')}>
        <Loading rows={3} height="h-10" />
      </Panel>
    );
  if (status.isError)
    return (
      <Panel title={t('auto.title')}>
        <p className="text-sm text-danger">{errorText(status.error)}</p>
      </Panel>
    );
  const s = status.data.settings;
  const put = (body: Partial<{ [K in keyof AutomationSettings]: Partial<AutomationSettings[K]> }>) =>
    save.mutate({ body: body as never }, { onSuccess: () => toast(t('auto.saved')), onError: (e) => toast(errorText(e), 'error') });

  const row = (key: Key, extra?: React.ReactNode) => {
    const item = status.data.items.find((i) => i.key === key)!;
    const enabled = item.enabled;
    return (
      <li key={key} className="flex flex-wrap items-start gap-3 py-3" data-testid={`auto-${key}`}>
        {key === 'payments' ? (
          <span className={enabled ? 'mt-1 size-2.5 rounded-full bg-success' : 'mt-1 size-2.5 rounded-full bg-muted-foreground/40'} aria-hidden />
        ) : (
          <Switch checked={enabled} disabled={save.isPending} onCheckedChange={(v) => put({ [key]: { enabled: v } })} aria-label={t(`auto.${key}` as CabinetKey)} />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t(`auto.${key}` as CabinetKey)}</p>
          <p className="text-xs text-muted-foreground">{t(`auto.${key}.hint` as CabinetKey)}</p>
          <p className="mt-1 text-xs" data-testid={`auto-${key}-state`}>
            {item.nextAt ? (
              <span className="text-foreground">{t('auto.next', { date: fmt.dateTime(item.nextAt) })}</span>
            ) : item.pause ? (
              <span className="text-warning">{t(`auto.pause.${item.pause}` as CabinetKey)}</span>
            ) : enabled ? (
              <span className="text-muted-foreground">{t('auto.onEvent')}</span>
            ) : null}
          </p>
        </div>
        {extra}
      </li>
    );
  };

  return (
    <Panel title={t('auto.title')}>
      <div id="automation" className="scroll-mt-24">
        <p className="text-sm text-muted-foreground">{t('auto.subtitle')}</p>
        <ul className="divide-y divide-border">
          {row(
            'lessonReminder',
            <Select
              aria-label={t('auto.minutes')}
              className="h-9 w-auto text-sm"
              value={s.lessonReminder.minutesBefore}
              onChange={(e) => put({ lessonReminder: { minutesBefore: Number(e.target.value) as AutomationSettings['lessonReminder']['minutesBefore'] } })}
            >
              {([15, 30, 60, 120, 180, 1440] as const).map((m) => (
                <option key={m} value={m}>
                  {m === 1440 ? t('auto.day') : m >= 60 ? t('auto.hours', { n: m / 60 }) : t('auto.minutesN', { n: m })}
                </option>
              ))}
            </Select>,
          )}
          {row('homeworkNew')}
          {row('homeworkDue')}
          {row('homeworkOverdue')}
          {row(
            'noPractice',
            <Select aria-label={t('auto.days')} className="h-9 w-auto text-sm" value={s.noPractice.days} onChange={(e) => put({ noPractice: { days: Number(e.target.value) } })}>
              {[2, 3, 4, 5, 7, 10, 14].map((d) => (
                <option key={d} value={d}>
                  {t('auto.daysN', { n: d })}
                </option>
              ))}
            </Select>,
          )}
          {row(
            'payments',
            <Link href={`${BASE}/payments/reminders`} className="text-sm text-primary hover:underline">
              {t('auto.paymentsOpen')}
            </Link>,
          )}
          {row(
            'monthlyReport',
            <TextInput
              type="time"
              aria-label={t('auto.time')}
              className="h-9 w-28"
              defaultValue={s.monthlyReport.time}
              onBlur={(e) => e.target.value && e.target.value !== s.monthlyReport.time && put({ monthlyReport: { time: e.target.value } })}
            />,
          )}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">{t('auto.manualNote')}</p>
      </div>
    </Panel>
  );
}
