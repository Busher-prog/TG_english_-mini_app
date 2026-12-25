'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarCheck2, ChevronRight, Flame, GraduationCap, Keyboard, ListChecks, Loader2, Puzzle, Settings2, SlidersHorizontal, Sparkles, Star } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '@/client';
import { useHome, useLessons, useProgress, useSaveSettings } from '@/client/hooks';
import type { Start } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { useApp } from '@/components/student/app-provider';
import { DeckList } from '@/components/student/deck-list';
import { PageHeader, SectionTitle } from '@/components/student/page-header';
import { useToast } from '@/components/student/toast';
import { getDirection, setDirection, useLaunchPractice, type Direction } from '@/components/student/use-launch';
import { cn } from '@/lib/utils';

type Scope = Start['scope'];
type Mode = Start['mode'];

export default function PracticePage() {
  const { t } = useApp();
  const home = useHome();
  const stats = useProgress(30);
  const favorites = useQuery({ queryKey: ['words', 'count', 'favorites'], queryFn: () => api().call('get_words', { query: { filter: 'favorites', limit: 100 } }) });
  const { launch, pending, variables } = useLaunchPractice();
  const [customOpen, setCustomOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const busy = (scope: Scope, mode: Mode = 'cards') => pending && variables?.scope === scope && variables.mode === mode;
  const daily = home.data ? home.data.due + home.data.new : undefined;

  const scopes: { scope: Scope; icon: typeof Flame; tone: string; count?: number }[] = [
    { scope: 'daily', icon: CalendarCheck2, tone: 'bg-primary-soft text-primary', count: daily },
    { scope: 'new', icon: Sparkles, tone: 'bg-info-soft text-info', count: home.data?.new },
    { scope: 'difficult', icon: Flame, tone: 'bg-danger-soft text-danger', count: stats.data?.difficult },
    { scope: 'favorites', icon: Star, tone: 'bg-warning-soft text-warning', count: favorites.data?.length },
    { scope: 'last', icon: GraduationCap, tone: 'bg-success-soft text-success', count: home.data?.latest?.wordIds.length },
  ];

  const tests: { mode: Mode; icon: typeof Flame; tone: string }[] = [
    { mode: 'choice', icon: ListChecks, tone: 'bg-primary-soft text-primary' },
    { mode: 'writing', icon: Keyboard, tone: 'bg-info-soft text-info' },
    { mode: 'match', icon: Puzzle, tone: 'bg-success-soft text-success' },
  ];

  return (
    <div className="space-y-7">
      <PageHeader
        title={t('practice.title')}
        subtitle={t('practice.subtitle')}
        action={
          <Button variant="secondary" size="icon" aria-label={t('practice.settings')} onClick={() => setSettingsOpen(true)}>
            <Settings2 />
          </Button>
        }
        className="mb-0"
      />

      <DeckList />

      <section>
        <SectionTitle>{t('practice.modes')}</SectionTitle>
        <div className="space-y-3">
          {scopes.map(({ scope, icon, tone, count }) => (
            <ModeRow
              key={scope}
              icon={icon}
              tone={tone}
              title={t(`practice.scope.${scope}`)}
              hint={t(`practice.scope.${scope}.d`)}
              count={count}
              busy={busy(scope)}
              disabled={pending || count === 0}
              onClick={() => launch({ mode: 'cards', scope })}
              testId={`scope-${scope}`}
            />
          ))}
          <ModeRow
            icon={SlidersHorizontal}
            tone="bg-muted text-foreground"
            title={t('practice.scope.custom')}
            hint={t('practice.scope.custom.d')}
            disabled={pending}
            onClick={() => setCustomOpen(true)}
            testId="scope-custom"
          />
        </div>
      </section>

      <section>
        <SectionTitle>{t('practice.tests')}</SectionTitle>
        <div className="grid grid-cols-3 gap-3">
          {tests.map(({ mode, icon: Icon, tone }) => (
            <button
              key={mode}
              type="button"
              data-testid={`test-${mode}`}
              disabled={pending}
              onClick={() => launch({ mode, scope: 'custom', limit: 10 })}
              className="flex flex-col items-center gap-2 rounded-3xl border border-border/70 bg-card px-2 py-4 text-center transition-transform active:scale-95 disabled:opacity-60"
            >
              <span className={cn('grid size-11 place-items-center rounded-2xl', tone)}>{busy('custom', mode) ? <Loader2 className="size-5 animate-spin" /> : <Icon className="size-[22px]" />}</span>
              <span className="text-[13px] leading-tight font-semibold">{t(`practice.mode.${mode}`)}</span>
              <span className="text-[11px] leading-tight text-muted-foreground">{t(`practice.mode.${mode}.d`)}</span>
            </button>
          ))}
        </div>
      </section>

      <CustomSheet open={customOpen} onOpenChange={setCustomOpen} onStart={(s) => launch(s)} pending={pending} />
      <CardSettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

function ModeRow({ icon: Icon, tone, title, hint, count, busy, disabled, onClick, testId }: { icon: typeof Flame; tone: string; title: string; hint: string; count?: number; busy?: boolean; disabled?: boolean; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-3xl border border-border/70 bg-card p-4 text-left transition-transform active:scale-[0.98] disabled:opacity-50"
    >
      <span className={cn('grid size-12 shrink-0 place-items-center rounded-2xl', tone)}>{busy ? <Loader2 className="size-5 animate-spin" /> : <Icon className="size-6" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block truncate text-sm text-muted-foreground">{hint}</span>
      </span>
      {count !== undefined && <span className="rounded-full bg-muted px-2.5 py-0.5 text-sm font-semibold tabular-nums">{count}</span>}
      <ChevronRight className="size-5 text-muted-foreground" />
    </button>
  );
}

function Pills<T extends string | number>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('h-9 rounded-full px-4 text-sm font-medium', value === o.value ? 'bg-primary text-white' : 'bg-muted text-muted-foreground')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function CustomSheet({ open, onOpenChange, onStart, pending }: { open: boolean; onOpenChange: (o: boolean) => void; onStart: (s: Omit<Start, 'direction'>) => void; pending: boolean }) {
  const { t } = useApp();
  const lessons = useLessons({ limit: 100 });
  const [mode, setMode] = useState<Mode>('cards');
  const [lessonId, setLessonId] = useState('');
  const [topic, setTopic] = useState('');
  const [limit, setLimit] = useState(10);
  const topics = useMemo(() => [...new Set((lessons.data ?? []).flatMap((l) => l.content.terms.map((x) => x.topic).filter(Boolean) as string[]))], [lessons.data]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title={t('practice.customTitle')}>
        <div className="space-y-5 pb-2">
          <div>
            <p className="mb-2 text-sm font-medium text-muted-foreground">{t('practice.mode')}</p>
            <Pills
              value={mode}
              onChange={setMode}
              options={[
                { value: 'cards', label: t('practice.modes') },
                { value: 'choice', label: t('practice.mode.choice') },
                { value: 'writing', label: t('practice.mode.writing') },
                { value: 'match', label: t('practice.mode.match') },
              ]}
            />
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-muted-foreground">{t('practice.lesson')}</p>
            <Pills value={lessonId} onChange={setLessonId} options={[{ value: '', label: t('words.allLessons') }, ...(lessons.data ?? []).map((l) => ({ value: l.id, label: l.content.title }))]} />
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-muted-foreground">{t('practice.topic')}</p>
            <Pills value={topic} onChange={setTopic} options={[{ value: '', label: t('words.allTopics') }, ...topics.map((x) => ({ value: x, label: x }))]} />
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-muted-foreground">{t('practice.count')}</p>
            <Pills value={limit} onChange={setLimit} options={[5, 10, 15, 20, 30].map((n) => ({ value: n, label: String(n) }))} />
          </div>
          <Button
            size="lg"
            className="w-full"
            disabled={pending}
            onClick={() => {
              onOpenChange(false);
              onStart({ mode, scope: 'custom', limit, ...(lessonId ? { lessonId } : {}), ...(topic ? { topic } : {}) });
            }}
          >
            {pending && <Loader2 className="animate-spin" />}
            {t('practice.go')}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CardSettingsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, nativeName, settings } = useApp();
  const save = useSaveSettings();
  const toast = useToast();
  const [direction, setDir] = useState<Direction>(getDirection);

  const update = (patch: Partial<NonNullable<typeof settings>>) => {
    if (!settings) return;
    save.mutate({ ...settings, ...patch }, { onError: (e) => toast(e.message, 'error') });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title={t('practice.settings')}>
        <div className="space-y-5 pb-4">
          <div>
            <p className="mb-2 text-sm font-medium text-muted-foreground">{t('practice.direction')}</p>
            <Pills
              value={direction}
              onChange={(d) => {
                setDir(d);
                setDirection(d);
              }}
              options={[
                { value: 'en', label: t('practice.dir.en', { native: nativeName }) },
                { value: 'native', label: t('practice.dir.native', { native: nativeName }) },
                { value: 'mixed', label: t('practice.dir.mixed') },
              ]}
            />
          </div>
          <label className="flex items-center justify-between gap-4">
            <span className="font-medium">{t('practice.autoplay')}</span>
            <Switch checked={settings?.autoplay ?? false} onCheckedChange={(v) => update({ autoplay: v })} disabled={!settings || save.isPending} />
          </label>
          <label className="flex items-center justify-between gap-4">
            <span className="font-medium">{t('practice.hideExample')}</span>
            <Switch checked={settings?.hideExample ?? false} onCheckedChange={(v) => update({ hideExample: v })} disabled={!settings || save.isPending} />
          </label>
        </div>
      </SheetContent>
    </Sheet>
  );
}
