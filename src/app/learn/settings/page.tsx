'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { BarChart3, BellRing, ChevronRight, ClipboardList, FlaskConical, Globe, Layers, MessageCircleQuestion, Moon, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useMe, useSaveSettings } from '@/client/hooks';
import type { Settings } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { useApp, useStudentMode } from '@/components/student/app-provider';
import { PageHeader } from '@/components/student/page-header';
import { ErrorState } from '@/components/student/states';
import { useToast } from '@/components/student/toast';
import { getDirection, setDirection, type Direction } from '@/components/student/use-launch';
import { isValidTime } from '@/domain/time';
import { LOCALE_NAMES } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export default function SettingsPage() {
  const { t, nativeName } = useApp();
  const mode = useStudentMode();
  const me = useMe();
  const save = useSaveSettings();
  const toast = useToast();
  const [direction, setDir] = useState<Direction>(getDirection);

  if (me.isPending) return <Skeleton className="h-96 rounded-3xl" />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;

  const { profile, settings } = me.data;
  const update = (patch: Partial<Settings>) =>
    save.mutate({ ...settings, ...patch }, { onSuccess: () => toast(t('profile.saved')), onError: (e) => toast(e.message, 'error') });

  return (
    <div className="space-y-6">
      <PageHeader title={t('profile.title')} className="mb-0" />

      <Card className="flex items-center gap-4 p-5">
        <div className="grid size-16 shrink-0 place-items-center rounded-3xl bg-gradient-to-br from-primary to-[#8b85ff] text-2xl font-bold text-white">
          {profile.firstName.slice(0, 1)}
          {profile.lastName?.slice(0, 1)}
        </div>
        <div className="min-w-0">
          <h2 className="truncate text-xl font-bold tracking-tight">
            {profile.firstName} {profile.lastName}
          </h2>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <Badge>{t('home.level', { level: profile.level })}</Badge>
            <Badge variant="muted">{nativeName}</Badge>
          </div>
        </div>
      </Card>

      <Card className="divide-y divide-border/60 p-1.5">
        <NavRow href="/learn/progress" icon={BarChart3} tone="bg-primary-soft text-primary" label={t('profile.myProgress')} />
        <NavRow href="/learn/homework" icon={ClipboardList} tone="bg-warning-soft text-warning" label={t('profile.myHomework')} />
        <NavRow href="/learn/questions" icon={MessageCircleQuestion} tone="bg-danger-soft text-danger" label={t('profile.myQuestions')} />
      </Card>

      <Group icon={Globe} title={t('profile.settings')}>
        <Field label={t('profile.language')}>
          <Segmented
            ariaLabel={t('profile.language')}
            value={settings.ui}
            onChange={(ui) => update({ ui })}
            className="mx-0 px-0"
            options={(['en', 'uk', 'ru'] as const).map((l) => ({ value: l, label: <span data-testid={`lang-${l}`}>{LOCALE_NAMES[l]}</span> }))}
          />
        </Field>
        <Field label={t('profile.theme')} icon={Moon}>
          <Segmented
            ariaLabel={t('profile.theme')}
            value={settings.theme}
            onChange={(theme) => update({ theme })}
            className="mx-0 px-0"
            options={(['auto', 'light', 'dark'] as const).map((v) => ({ value: v, label: t(`profile.theme.${v}`) }))}
          />
        </Field>
        <ReadOnly label={t('profile.timezone')} value={profile.timezone} />
        <ReadOnly label={t('profile.dailyLimit')} value={String(profile.dailyLimit)} />
      </Group>

      <Group icon={BellRing} title={t('profile.reminders')}>
        <label className="flex items-center justify-between gap-4 py-1">
          <span className="font-medium">{t('profile.reminder')}</span>
          <Switch checked={settings.reminder} onCheckedChange={(reminder) => update({ reminder })} disabled={save.isPending} data-testid="reminder-switch" />
        </label>
        <TimeField key={settings.localTime} label={t('profile.reminderTime')} value={settings.localTime} disabled={!settings.reminder} onSave={(localTime) => update({ localTime })} />
        <div>
          <p className="mb-2 text-sm font-medium text-muted-foreground">{t('profile.quiet')}</p>
          <div className="flex items-center gap-2">
            <TimeField key={settings.quietStart} label={`${t('profile.quiet')} start`} value={settings.quietStart} onSave={(quietStart) => update({ quietStart })} bare />
            <span className="text-muted-foreground">—</span>
            <TimeField key={settings.quietEnd} label={`${t('profile.quiet')} end`} value={settings.quietEnd} onSave={(quietEnd) => update({ quietEnd })} bare />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t('profile.quietHint', { from: settings.quietStart, to: settings.quietEnd })}</p>
        </div>
      </Group>

      <Group icon={Layers} title={t('profile.cards')}>
        <Field label={t('practice.direction')}>
          <Segmented
            ariaLabel={t('practice.direction')}
            value={direction}
            onChange={(d) => {
              setDir(d);
              setDirection(d);
              toast(t('profile.saved'));
            }}
            className="mx-0 px-0"
            options={[
              { value: 'en', label: t('practice.dir.en', { native: nativeName }) },
              { value: 'native', label: t('practice.dir.native', { native: nativeName }) },
              { value: 'mixed', label: t('practice.dir.mixed') },
            ]}
          />
        </Field>
        <label className="flex items-center justify-between gap-4 py-1">
          <span className="font-medium">{t('practice.autoplay')}</span>
          <Switch checked={settings.autoplay} onCheckedChange={(autoplay) => update({ autoplay })} disabled={save.isPending} />
        </label>
        <label className="flex items-center justify-between gap-4 py-1">
          <span className="font-medium">{t('practice.hideExample')}</span>
          <Switch checked={settings.hideExample} onCheckedChange={(hideExample) => update({ hideExample })} disabled={save.isPending} />
        </label>
      </Group>

      {mode === 'mock' && <DemoTools />}
    </div>
  );
}

function NavRow({ href, icon: Icon, tone, label }: { href: string; icon: typeof Globe; tone: string; label: string }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-2xl p-3 transition-colors hover:bg-muted/50">
      <span className={cn('grid size-10 place-items-center rounded-xl', tone)}>
        <Icon className="size-5" />
      </span>
      <span className="flex-1 font-medium">{label}</span>
      <ChevronRight className="size-5 text-muted-foreground" />
    </Link>
  );
}

function Group({ icon: Icon, title, children }: { icon: typeof Globe; title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-[17px] font-semibold tracking-tight">
        <Icon className="size-5 text-muted-foreground" />
        {title}
      </h2>
      <Card className="space-y-5 p-5">{children}</Card>
    </section>
  );
}

function Field({ label, children }: { label: string; icon?: typeof Globe; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-sm font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function ReadOnly({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 text-[15px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

/** HH:MM input that saves only valid values (TECH_SPEC: local time, 24h). */
function TimeField({ label, value, onSave, disabled, bare }: { label: string; value: string; onSave: (v: string) => void; disabled?: boolean; bare?: boolean }) {
  const [v, setV] = useState(value);
  const commit = () => {
    if (v !== value && isValidTime(v)) onSave(v);
    else setV(value);
  };
  const input = (
    <Input
      type="time"
      value={v}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="h-11 w-36 text-center"
    />
  );
  if (bare) return input;
  return (
    <label className={cn('flex items-center justify-between gap-4', disabled && 'opacity-50')}>
      <span className="font-medium">{label}</span>
      {input}
    </label>
  );
}

/** Stage 1 has no teacher app: these buttons play the teacher's part against the mock API. */
function DemoTools() {
  const { t } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function run(action: (s: import('@/client/mock/server').MockServer) => boolean | Promise<boolean>) {
    setBusy(true);
    try {
      const { getMockServer, mockFiles } = await import('@/client/mock');
      const server = getMockServer();
      const done = await action(server);
      if (action === reset) await mockFiles.clear();
      await qc.invalidateQueries();
      toast(done ? '✓' : t('profile.demoNothing'), done ? 'success' : 'info');
    } finally {
      setBusy(false);
    }
  }
  const reset = (s: import('@/client/mock/server').MockServer) => {
    s.resetDemo();
    return true;
  };

  return (
    <section>
      <h2 className="mb-1 flex items-center gap-2 text-[17px] font-semibold tracking-tight">
        <FlaskConical className="size-5 text-muted-foreground" />
        {t('profile.demo')}
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">{t('profile.demoHint')}</p>
      <Card className="grid gap-2 p-4">
        <Button variant="soft" disabled={busy} onClick={() => void run((s) => s.demoReview('checked'))} data-testid="demo-check">
          {t('profile.demoCheck')}
        </Button>
        <Button variant="soft" disabled={busy} onClick={() => void run((s) => s.demoReview('returned'))} data-testid="demo-return">
          {t('profile.demoReturn')}
        </Button>
        <Button variant="soft" disabled={busy} onClick={() => void run((s) => s.demoReply())} data-testid="demo-reply">
          {t('profile.demoReply')}
        </Button>
        <Button
          variant="ghost"
          className="text-danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`${t('profile.demoReset')}?`)) void run(reset);
          }}
          data-testid="demo-reset"
        >
          <RotateCcw /> {t('profile.demoReset')}
        </Button>
      </Card>
    </section>
  );
}
